import { BrowserWindow, app, net, webContents, type WebContents } from "electron";
import { resolveBridgeToken } from "./desktopRexynAuth.js";

/**
 * Desktop executor for layer 2's console tasks.
 *
 * 这里只做一件事：把「需要人去登录/授权」这件事变成界面上的一次开页。
 *
 * 过去的实现自己 new 一个 BrowserWindow，用 executeJavaScript 驱动页面。那条路
 * 把控制台关在了主进程里：用户在侧栏看不到它，Browser Use 也接不上，后续任何
 * 网页操作都要再写一套。现在统一改成——主进程只发一条 IPC，把 URL 交给渲染层，
 * 由内置浏览器面板（右侧可切换面板里的「浏览器」）开一个前台标签页：
 *
 *   - 用户看得见、能扫码、能点授权；
 *   - 登录态留在面板里，后面的 Browser Use 可以直接接管这个标签页；
 *   - 主进程不再持有任何页面句柄，也就不存在「窗口关了就失联」的问题。
 *
 * 任务状态不再默认「等人工」：开页后读内置浏览器里腾讯云标签的 URL，落在
 * console.cloud.tencent.com 且不是 /login 时直接报完成；只有确实停在登录页才报
 * AWAITING_OPERATOR。Advance 之后第二次领取仍直接收尾。剧本步骤保留在任务里当证据，
 * 不再由桌面执行。
 */

const DEFAULT_BRIDGE_ORIGIN = "http://127.0.0.1:8787";
const POLL_INTERVAL_MS = 3_000;
const MAX_MESSAGE_BYTES = 4 << 20;
/** 控制台首屏可能先落 about:blank 再跳登录页/首页；给一次加载留出窗口。 */
const CONSOLE_READY_TIMEOUT_MS = 15_000;
const CONSOLE_READY_POLL_MS = 500;
/** 登录页可能先出现再被 SSO 自动带回控制台；给它一个跳转窗口，别急着报等人工。 */
const LOGIN_REDIRECT_GRACE_MS = 4_000;


/** 渲染层监听这个通道，把 URL 开进内置浏览器面板的前台标签。 */
export const REXYN_CONSOLE_OPEN_CHANNEL = "rexyn:console:open";

interface ConsoleTask {
  id: string;
  kind: string;
  vendor_id: string;
  title: string;
  status: string;
  current_step: number;
  steps?: unknown[];
  console_url?: string;
}

export interface RexynConsoleOpenPayload {
  task_id: string;
  vendor_id: string;
  url: string;
  title: string;
}

let started = false;
let stopping = false;
/**
 * 已发给渲染层、但还没被取走的「打开控制台」请求。
 *
 * 事件是单向广播：窗口刚起、React 还没挂监听时发出去的那一条会直接丢。任务已经
 * 报成等人工，用户却看不到页面——所以这里留一份待取队列，渲染层挂载后 drain。
 */
const pendingConsoleOpens = new Map<string, RexynConsoleOpenPayload>();

export function drainPendingConsoleOpens(): RexynConsoleOpenPayload[] {
  const pending = [...pendingConsoleOpens.values()];
  pendingConsoleOpens.clear();
  return pending;
}

export function startRexynConsoleExecutor(): void {
  if (started) return;
  started = true;
  app.on("before-quit", () => {
    stopping = true;
  });
  void pollLoop();
}

async function pollLoop(): Promise<void> {
  while (!stopping) {
    try {
      const task = await claimTask();
      if (task) {
        await runTask(task);
        // A finished task usually means more are queued; loop immediately.
        continue;
      }
    } catch (error) {
      // The Bridge may not be running yet. Stay quiet: this loop is a background
      // service, not a user-facing feature.
      void error;
    }
    await delay(POLL_INTERVAL_MS);
  }
}

function origin(): string {
  return (process.env["REXYN_BRIDGE_URL"] || DEFAULT_BRIDGE_ORIGIN).replace(/\/+$/, "");
}

async function bridgeFetch(
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<Response> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (init?.body !== undefined) headers["Content-Type"] = "application/json";
  const token = resolveBridgeToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    return await net.fetch(`${origin()}${path}`, {
      method: init?.method || "GET",
      headers,
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function claimTask(): Promise<ConsoleTask | null> {
  const response = await bridgeFetch("/api/desktop-tasks?claim=1");
  if (response.status === 204) return null;
  if (!response.ok) return null;
  const raw = await response.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_MESSAGE_BYTES) return null;
  const payload = JSON.parse(raw) as { task?: ConsoleTask };
  return payload.task || null;
}

interface ConsoleGuestState {
  contents: WebContents;
  url: string;
  title: string;
  loggedIn: boolean;
}

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/**
 * 登录态判定的通用规则。
 *
 * 之前这里写死了腾讯云的两个域名，阿里云无论如何都匹配不到，于是每次 attach
 * 都落到 AWAITING_OPERATOR——不管用户其实已经在控制台里登录了。
 *
 * 现在按**任务自己的控制台地址**推导，不认厂商：
 *   - 同一站点：标签页域名等于控制台域名，或落在同一个主域下（xxx.aliyun.com）
 *   - 未登录：域名/路径出现 signin / login / passport 这类登录入口
 * 这样新增一朵云不需要改这段代码，只要描述符里的 console.home 是对的。
 */
const LOGIN_URL_HINTS = ["login", "signin", "passport", "sso"];

function baseDomain(hostname: string): string {
  const parts = hostname.split(".");
  return parts.length >= 2 ? parts.slice(-2).join(".") : hostname;
}

function looksLikeLoginUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  const path = url.pathname.toLowerCase();
  return LOGIN_URL_HINTS.some((hint) => host.startsWith(`${hint}.`) || host === hint) ||
    LOGIN_URL_HINTS.some((hint) => path.includes(hint));
}

interface ConsoleSiteMatcher {
  /** 控制台自身域名。 */
  host: string;
  /** 主域（aliyun.com / tencent.com），用于认同一站点的其它子域。 */
  domain: string;
}

function consoleSiteMatcher(consoleURL: string): ConsoleSiteMatcher | null {
  const url = parseUrl(consoleURL);
  if (!url) return null;
  return { host: url.hostname.toLowerCase(), domain: baseDomain(url.hostname.toLowerCase()) };
}

function matchesConsoleSite(raw: string, site: ConsoleSiteMatcher): boolean {
  const url = parseUrl(raw);
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  return host === site.host || host.endsWith(`.${site.domain}`) || host === site.domain;
}

function isLoggedInConsoleUrl(raw: string, site: ConsoleSiteMatcher): boolean {
  const url = parseUrl(raw);
  if (!url) return false;
  if (!matchesConsoleSite(raw, site)) return false;
  return !looksLikeLoginUrl(url);
}

/**
 * 读内置浏览器里属于这次任务的标签页。
 *
 * 优先返回已登录的那一个：用户可能还留着上一次的登录页，而另一个标签已经进了
 * 控制台，不能因为先遍历到登录页就再弹一次登录确认。
 */
function readConsoleGuestState(consoleURL: string): ConsoleGuestState | null {
  const site = consoleSiteMatcher(consoleURL);
  // 控制台地址不可解析时退回到"任意标签页"：宁可多认，也不要直接判成未登录。
  let loginCandidate: ConsoleGuestState | null = null;
  for (const contents of webContents.getAllWebContents()) {
    if (contents.isDestroyed()) continue;
    if (contents.getType() !== "webview") continue;
    const url = contents.getURL();
    if (site && !matchesConsoleSite(url, site)) continue;
    if (!site && !parseUrl(url)) continue;
    const loggedIn = site ? isLoggedInConsoleUrl(url, site) : !looksLikeLoginUrl(new URL(url));
    if (loggedIn) {
      return { contents, url, title: contents.getTitle(), loggedIn: true };
    }
    loginCandidate ??= { contents, url, title: contents.getTitle(), loggedIn: false };
  }
  return loginCandidate;
}

async function waitForConsoleGuestState(consoleURL: string): Promise<ConsoleGuestState | null> {
  const deadline = Date.now() + CONSOLE_READY_TIMEOUT_MS;
  let loginCandidate: ConsoleGuestState | null = null;
  let loginSeenAt = 0;
  while (Date.now() < deadline) {
    const state = readConsoleGuestState(consoleURL);
    if (state?.loggedIn) return state;
    if (state) {
      loginCandidate = state;
      loginSeenAt ||= Date.now();
      // 登录页停留超过宽限期仍没回到 console，才认定确实需要人登录。
      if (Date.now() - loginSeenAt >= LOGIN_REDIRECT_GRACE_MS) return loginCandidate;
    }
    await delay(CONSOLE_READY_POLL_MS);
  }
  return loginCandidate;
}

async function runTask(task: ConsoleTask): Promise<void> {
  const url = task.console_url?.trim() ?? "";
  // 第二次领取（Advance 之后）：用户已经确认完成，这里只收尾，不再动浏览器。
  if (task.current_step > 0) {
    await report(task.id, { ok: true, current_url: url, title: task.title });
    return;
  }

  if (!url) {
    await report(task.id, {
      ok: false,
      error: "任务没有控制台地址：厂商描述符里的 console.home 为空",
    });
    return;
  }

  const opened = openInBrowserPanel({
    task_id: task.id,
    vendor_id: task.vendor_id,
    url,
    title: task.title,
  });
  if (!opened) {
    await report(task.id, {
      ok: false,
      error: "无法打开内置浏览器面板：没有可用窗口",
    });
    return;
  }

  // 登录态由页面事实决定，不由「有没有调用过 attach」决定。
  // 用户已经登录过时，控制台会直接落在 console.cloud.tencent.com 首页；
  // 此时再把任务报成 AWAITING_OPERATOR，模型就会无脑弹一次登录确认。
  const state = await waitForConsoleGuestState(url);
  if (state?.loggedIn) {
    await report(task.id, {
      ok: true,
      current_url: state.url,
      title: state.title,
      artifacts: { console_state: "LOGGED_IN" },
    });
    return;
  }

  await report(task.id, {
    ok: false,
    error:
      "AWAITING_OPERATOR: 已在右侧「浏览器」面板打开控制台。请完成登录与授权，然后在对话里点「已完成授权」，或回 RexynOps 点「我已完成」",
    current_url: state?.url ?? url,
    title: state?.title ?? task.title,
  });
}

/**
 * 把控制台交给渲染层的内置浏览器面板。
 *
 * 选窗口时优先可见窗口：桌面上可能还有开发工具或隐藏窗口，往第一个窗口发等于
 * 把页面开到一个用户看不见的地方。
 */
function openInBrowserPanel(payload: RexynConsoleOpenPayload): boolean {
  const windows = BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed());
  if (windows.length === 0) return false;
  const target = windows.find((win) => win.isVisible()) ?? windows[0];
  if (!target) return false;
  pendingConsoleOpens.set(payload.task_id, payload);
  const send = () => {
    if (target.isDestroyed()) return;
    target.webContents.send(REXYN_CONSOLE_OPEN_CHANNEL, payload);
  };
  if (target.webContents.isLoadingMainFrame()) {
    target.webContents.once("did-finish-load", send);
  } else {
    send();
  }
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
  return true;
}

async function report(
  taskId: string,
  payload: {
    ok: boolean;
    error?: string;
    current_url?: string;
    title?: string;
    artifacts?: Record<string, string>;
  },
): Promise<void> {
  try {
    await bridgeFetch("/api/desktop-tasks/report", {
      method: "POST",
      body: {
        task_id: taskId,
        result: {
          ok: payload.ok,
          error: payload.error,
          current_url: payload.current_url,
          title: payload.title,
          artifacts: payload.artifacts,
          finished_at: new Date().toISOString(),
        },
      },
    });
  } catch {
    // If the report fails the task expires on the Bridge side; the operator can
    // retry from the UI. Retrying here would double-run a playbook.
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
