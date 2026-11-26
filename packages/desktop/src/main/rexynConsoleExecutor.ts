import { BrowserWindow, app, net } from "electron";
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
 * 任务状态仍然是两层：第一次领取 = 打开页面并停在等人工；Advance 之后第二次领取
 * = 用户已确认，直接标记完成。剧本步骤保留在任务里当证据，不再由桌面执行。
 */

const DEFAULT_BRIDGE_ORIGIN = "http://127.0.0.1:8787";
const POLL_INTERVAL_MS = 3_000;
const MAX_MESSAGE_BYTES = 4 << 20;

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

  await report(task.id, {
    ok: false,
    error:
      "AWAITING_OPERATOR: 已在右侧「浏览器」面板打开控制台。请完成登录与授权，然后在对话里点「已完成授权」，或回 RexynOps 点「我已完成」",
    current_url: url,
    title: task.title,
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
