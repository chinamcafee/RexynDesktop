/* oxlint-disable eslint(max-lines) -- 受管控制台执行器单循环持有返回监听、授权领取与遗留任务，拆分会引入跨模块状态竞态。 */
import { BrowserWindow, net, webContents, type WebContents } from "electron";
import { randomUUID } from "node:crypto";
import { resolveBridgeToken } from "./desktopRexynAuth.js";
import { resolveBridgeOrigin, type RexynBridgeSupervisor } from "./rexynBridgeSupervisor.js";
import {
  registerConsoleHostWindow,
  resetConsoleHostWindows,
  unregisterConsoleHostWindow,
} from "./consoleSurface.js";
import {
  bringConsoleWindowFront,
  foregroundConsoleWindow,
  FOREGROUND_COOLDOWN_MS,
} from "./rexynConsoleForeground.js";
import type { BrowserGuestManager } from "./browserView/browserGuestManager.js";
import {
  captureIdentityPage,
  ticketLocation,
  existingReview,
  initialLocation,
  initialSession,
  waitForConsoleChange,
  executeAuthority,
  observeAuthorityReturn,
  allowsPassive,
  parseAuthorityTicket,
  type AuthorityTicket,
  executeManagedReview,
  guestIsVisible,
} from "./rexyn-console-takeover/review.js";
import { authorityWindowReady } from "./rexyn-console-takeover/authority.js";
import { parseReviewTicket, type ReviewTicket } from "./consoleWorkflows.js";
import type { ReviewReport } from "./consoleWiring.js";

const POLL_INTERVAL_MS = 3000;
const MAX_MESSAGE_BYTES = 4 << 20;
export const REXYN_CONSOLE_OPEN_CHANNEL = "rexyn:console:open";
interface Executor {
  supervisor: Pick<RexynBridgeSupervisor, "status" | "sign">;
  manager: BrowserGuestManager;
  main(id: number): boolean;
  /** Any agent session currently running (host reports active task count). */
  sessionRunning?: () => boolean;
  /** Whether the ticket's session is the currently active running session. */
  sessionActive?: (sessionId: string) => boolean;
}
export interface RexynConsoleOpenPayload {
  tab_id?: string;
  session_id?: string;
  expires_at?: string;
  task_id: string;
  vendor_id: string;
  url: string;
  title: string;
}
interface ConsoleTask {
  id: string;
  vendor_id: string;
  title: string;
  current_step: number;
  console_url?: string;
}
let started = false;
let stopping = false;
const localSessions = new Map<number, string>();
const pending = new Map<string, { owner: number; payload: RexynConsoleOpenPayload }>();

// 渲染层尚未挂载时只允许原窗口补取自己的开页通知。
export function drainPendingConsoleOpens(id: number, session?: unknown): RexynConsoleOpenPayload[] {
  if (stopping) return [];
  // 焦点可能仍在别的应用。只登记已验证主窗口内的本机会话，不以焦点替代会话归属。
  if (typeof session === "string" && /^[\w:@.-]{1,180}$/.test(session))
    localSessions.set(id, session);
  else localSessions.delete(id);
  const items: RexynConsoleOpenPayload[] = [];
  for (const [key, entry] of pending) {
    if (entry.owner !== id) continue;
    if (entry.payload.session_id) {
      // 目标会话尚未成为当前任务时保留待取，等渲染层切到该会话后再投递；
      // 过期票据直接丢弃，绝不投给其他会话。
      if (Date.parse(entry.payload.expires_at ?? "") <= Date.now()) {
        pending.delete(key);
        continue;
      }
      if (entry.payload.session_id !== session) continue;
    }
    pending.delete(key);
    items.push(entry.payload);
  }
  return items;
}

export function captureConsoleCheck(win: BrowserWindow, manager: BrowserGuestManager) {
  const id = win.webContents.id;
  const session = localSessions.get(id);
  return captureIdentityPage(
    win,
    manager,
    session,
    () => !stopping && localSessions.get(id) === session,
  );
}

export function startRexynConsoleExecutor(executor: Executor): void {
  if (started) return;
  started = true;
  void pollLoop(executor);
}

// 退出确认被取消时继续使用同一执行器。仅由主进程在正式退出时调用。
export function stopRexynConsoleExecutor(): void {
  stopping = true;
  pending.clear();
  localSessions.clear();
  boundTabs.clear();
  returns.clear();
  resetConsoleHostWindows();
}

// A console automation task may only run while a session turn is active.
// Stopping the session clears the host's running-task count immediately, so
// in-flight tickets abort and nothing is reclaimed on app restart until the
// session is explicitly resumed by the user.
function sessionAllowed(ex: Executor, session: string | undefined): boolean {
  if (!ex.sessionRunning || !ex.sessionActive) return true;
  if (!ex.sessionRunning()) return false;
  return !session || ex.sessionActive(session);
}

// 退役权限专用票据由操作员在退役对话框直接点选确认（一次性、有界、可审计），
// 不依赖某个 Agent 回合持续运行：没有会话回合时由受管控制台执行器自动完成
// 权限核对/策略绑定/清理，避免应用重启后卡在“等待会话”。若此时恰有会话正在
// 运行，仍复用会话停止同步规则。
function authorityAllowed(ex: Executor, t: AuthorityTicket): boolean {
  if (t.trigger === "retirement" && ex.sessionRunning && !ex.sessionRunning()) return true;
  return sessionAllowed(ex, t.session);
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface BridgeCall {
  ok: boolean;
  status: number;
  data?: unknown;
}

async function bridgeCall(
  path: string,
  body?: unknown,
  supervisor?: Executor["supervisor"],
): Promise<BridgeCall> {
  const method = body === undefined ? "GET" : "POST";
  const wire = body === undefined ? undefined : JSON.stringify(body);
  const token = resolveBridgeToken();
  if (!token) return { ok: false, status: 0 };
  const headers: Record<string, string> = {
    Accept: "application/json",
    Authorization: "Bearer " + token,
  };
  if (wire) headers["Content-Type"] = "application/json";
  if (supervisor) {
    const signature = supervisor.sign(method, path, wire);
    if (!signature || process.env["REXYN_BRIDGE_URL"]?.trim()) return { ok: false, status: 0 };
    headers["X-Rexyn-Access"] = signature;
  }
  let response: Response;
  try {
    response = await net.fetch(resolveBridgeOrigin() + path, {
      method,
      headers,
      body: wire,
      redirect: "error",
      signal: AbortSignal.timeout(
        path.startsWith("/api/v2/access/workspace/console/") ? 20000 : 6000,
      ),
    });
  } catch {
    return { ok: false, status: 0 };
  }
  if (!response.ok || response.status === 204) {
    await response.body?.cancel();
    return { ok: response.ok, status: response.status };
  }
  const raw = await response.text();
  if (!raw || Buffer.byteLength(raw) > MAX_MESSAGE_BYTES) return { ok: true, status: response.status };
  try {
    return { ok: true, status: response.status, data: JSON.parse(raw) };
  } catch {
    return { ok: false, status: response.status };
  }
}

async function bridge(
  path: string,
  body?: unknown,
  supervisor?: Executor["supervisor"],
): Promise<unknown> {
  const r = await bridgeCall(path, body, supervisor);
  return r.ok ? r.data : undefined;
}

async function pollLoop(ex: Executor): Promise<void> {
  while (!stopping) {
    try {
      const status = ex.supervisor.status();
      const sessionLive = ex.sessionRunning ? ex.sessionRunning() : true;
      if (!sessionLive) {
        // No agent turn is running: drop any pending return watches and do
        // not claim any console ticket. This is what makes Stop stop browser
        // work and keeps a restarted app from resuming previously stopped
        // sessions.
        returns.clear();
      }
      if (status.mode === "managed" && status.running && status.pid) {
        if (sessionLive) {
          await checkReturns(ex, status.pid);
          const ticket = parseReviewTicket(
            await bridge("/api/v2/access/workspace/console/claim", {}, ex.supervisor),
          );
          if (stopping) return;
          if (ticket && sessionAllowed(ex, ticket.session)) {
            await review(ex, ticket, status.pid);
            continue;
          }
        }
        const task = parseAuthorityTicket(
          await bridge(
            authorityPath + "claim",
            {
              sessions: [...new Set(localSessions.values())],
              // 本机桌面可在当前任务不是票据会话时自动切到该会话，并在主窗口
              // 右侧「浏览器」面板打开受控标签（共享内置浏览器登录态）。
              detached: true,
            },
            ex.supervisor,
          ),
        );
        if (task && !stopping && authorityAllowed(ex, task)) {
          await authority(ex, task, status.pid);
          continue;
        }
      }
      const row = (await bridge("/api/desktop-tasks?claim=1")) as
        | { task?: ConsoleTask }
        | undefined;
      if (stopping) return;
      if (row?.task) {
        await runTask(ex, row.task);
        continue;
      }
    } catch {
      // Bridge 启停、窗口销毁或回执丢失都不重放。由原任务保留未决状态。
    }
    await waitForConsoleChange(returns, POLL_INTERVAL_MS);
  }
}

function open(
  ex: Executor,
  payload: RexynConsoleOpenPayload,
  owner?: BrowserWindow,
): BrowserWindow | undefined {
  const focused = BrowserWindow.getFocusedWindow();
  const current =
    focused && !focused.isDestroyed() && ex.main(focused.webContents.id) ? focused : undefined;
  const target =
    owner ??
    current ??
    BrowserWindow.getAllWindows().find(
      (win) => !win.isDestroyed() && win.isVisible() && ex.main(win.webContents.id),
    );
  if (!target || target.isDestroyed() || !target.isVisible()) return;
  if (payload.session_id && !/^[\w:@.-]{1,180}$/.test(payload.session_id)) return;
  // 不在发送时要求窗口已有焦点或当前任务就是票据会话：渲染层收到通知后会自行
  // 切到票据会话并在右侧「浏览器」面板打开标签，自动前台化另行进行。
  pending.set(payload.task_id, { owner: target.webContents.id, payload });
  const send = () => {
    if (target.isDestroyed() || pending.get(payload.task_id)?.payload !== payload) return;
    if (payload.session_id && Date.parse(payload.expires_at ?? "") <= Date.now()) return;
    target.webContents.send(REXYN_CONSOLE_OPEN_CHANNEL, payload);
  };
  if (target.webContents.isLoadingMainFrame()) target.webContents.once("did-finish-load", send);
  else send();
  return target;
}

async function openReview(ex: Executor, t: ReviewTicket, live: () => boolean, tabId?: string) {
  if (!t.session) return;
  // 先在原会话展示，不抢系统焦点。没有唯一匹配窗口时绝不投给其它主窗口。
  const deadline = Math.min(Date.parse(t.expiresAt), Date.now() + 7000);
  while (live() && Date.now() < deadline) {
    const windows = BrowserWindow.getAllWindows().filter(
      (w) =>
        !w.isDestroyed() &&
        w.isVisible() &&
        !w.isMinimized() &&
        ex.main(w.webContents.id) &&
        localSessions.get(w.webContents.id) === t.session,
    );
    if (windows.length === 1) {
      const solo = windows[0];
      if (!solo) return;
      // 先尝试自动前台化；即使焦点暂未取得也照常下发开页通知，让渲染层先打开
      // 右侧面板与标签，后续由前台检查/自动前台化推进，不把打开面板这一步卡在焦点上。
      if (!solo.isFocused()) await foregroundConsoleWindow(solo, t.session);
      return open(
        ex,
        {
          task_id: t.id,
          ...(tabId ? { tab_id: tabId } : {}),
          vendor_id: t.vendor,
          url: t.start,
          title: t.label,
          session_id: t.session,
          expires_at: t.expiresAt,
        },
        windows[0],
      );
    }
    await delay(120);
  }
}

async function waitForGuest(
  ex: Executor,
  win: BrowserWindow,
  url: string,
  ticket?: ReviewTicket,
  tabId?: string,
  initialCloud?: string,
): Promise<WebContents | undefined> {
  const { session, expiresAt: expires, login, target } = ticket ?? {};
  // 右侧面板复用需要渲染层先切到票据会话、展开面板并挂载 webview，给足等待窗口；
  // 期间不因会话登记短暂滞后而提前退出，最终仍以 tab 归属与可见性为准。
  const deadline = expires ? Math.min(Date.parse(expires), Date.now() + 20000) : Date.now() + 12000;
  while (!stopping && Date.now() < deadline && !win.isDestroyed() && ex.main(win.webContents.id)) {
    const found = webContents
      .getAllWebContents()
      .filter(
        (guest) =>
          (guestIsVisible(win, guest) ||
            (session &&
              win.isVisible() &&
              !win.isMinimized() &&
              !guest.isDestroyed() &&
              guest.getType() === "webview" &&
              guest.hostWebContents === win.webContents)) &&
          !guest.isLoadingMainFrame() &&
          ex.manager.isActiveLocalGuest(guest.id, win.id, session) &&
          (!tabId || ex.manager.getTabOwnerByWebContentsId(guest.id)?.tabId === tabId) &&
          (ticketLocation(url, guest.getURL(), login, ticket?.vendor) !== "other" ||
            (!!initialCloud && initialLocation(initialCloud, guest.getURL(), true))) &&
          (tabId ||
            !session ||
            guest.getURL() === url ||
            guest.getURL() === target ||
            ticketLocation(url, guest.getURL(), login, ticket?.vendor) === "login"),
      );
    if (found.length > 1) return;
    if (found.length === 1) return found[0];
    await delay(150);
  }
}

async function review(ex: Executor, t: ReviewTicket, pid: number): Promise<void> {
  const live = () =>
    !stopping &&
    sessionAllowed(ex, t.session) &&
    ex.supervisor.status().pid === pid &&
    ex.supervisor.status().running;
  if (!live()) return;
  const path = "/api/v2/access/workspace/console/";
  const ref = {
    job: t.job,
    id: t.id,
    step: t.step,
    digest: t.digest,
    version: t.version,
    window: 0,
    guest: 0,
  };
  try {
    const original = existingReview(
      t,
      ex.manager,
      (id) => ex.main(id) && localSessions.get(id) === t.session,
    );
    const win = original?.win ?? (await openReview(ex, t, live));
    await foregroundConsoleWindow(
      win,
      t.session,
      original?.guest && !original.guest.isDestroyed()
        ? () => ex.manager.ensureConsoleVisible(original.guest!.id, win!.id, t.session)
        : undefined,
    );
    const guest = original
      ? original.guest
      : win && !win.isDestroyed() && win.isFocused()
        ? await waitForGuest(ex, win, t.start, t)
        : undefined;
    let result: ReviewReport = {
      result: "panel_unavailable",
      browser: 0,
      computer: 0,
    };
    if (win && !win.isDestroyed() && ((original && !guest) || (!original && !win.isFocused())))
      result.result = "window_inactive";
    else if (
      win &&
      guest &&
      live() &&
      !win.isDestroyed() &&
      (original || guestIsVisible(win, guest)) &&
      localSessions.get(win.webContents.id) === t.session
    ) {
      result = await executeManagedReview(
        t,
        win,
        guest,
        ex.manager,
        async (window, guestId) => {
          const next = (await bridge(
            path + "begin",
            { ...ref, window, guest: guestId },
            ex.supervisor,
          )) as { version: number } | undefined;
          if (!next || !Number.isSafeInteger(next.version) || next.version !== t.version + 1)
            return false;
          Object.assign(ref, { window, guest: guestId, version: next.version });
          return true;
        },
        () =>
          live() &&
          !win.isDestroyed() &&
          ex.main(win.webContents.id) &&
          localSessions.get(win.webContents.id) === t.session,
      );
    }
    if (live()) await bridge(path + "report", { ...ref, ...result }, ex.supervisor);
  } finally {
    pending.delete(t.id);
  }
}

const authorityPath = "/api/v2/access/workspace/console/authority/";
type BoundTab = {
  tabId: string;
  pid: number;
  owner?: number;
  guest?: number;
  proofFor?: string;
  observed?: Set<string>;
};
const boundTabs = new Map<string, BoundTab>();
type ConsoleReturn = {
  tab: BoundTab;
  ticket: AuthorityTicket;
  version: number;
  until: number;
  issue: string;
  evidence?: string;
  page?: string;
  loadingSince?: number;
  foregroundTries?: number;
  nextForegroundAt?: number;
};
const returns = new Map<string, ConsoleReturn>();

// 同一受管会话从本人登录、角色详情到策略详情以及后续回收都使用同一标签。
// 不按标题、同域名或标签顺序猜测，也不复用另一窗口的页面；作业结束不主动关闭
// 侧栏标签，下一作业在同一会话/厂商/身份下继续复用该标签。
function authorityTab(ex: Executor, t: AuthorityTicket, pid: number) {
  const key = JSON.stringify([t.session, t.vendor, t.identity]);
  const prior = boundTabs.get(key);
  if (
    prior &&
    prior.pid === pid &&
    prior.guest &&
    prior.owner &&
    ex.manager.getTabOwnerByWebContentsId(prior.guest)?.tabId === prior.tabId &&
    localSessions.get(prior.owner) === t.session
  )
    return prior;
  const tab: BoundTab = { pid, tabId: "browser:" + randomUUID() };
  boundTabs.set(key, tab);
  for (const [other, value] of boundTabs) {
    if (
      value !== tab &&
      (value.pid !== pid || !value.guest || !ex.manager.getTabOwnerByWebContentsId(value.guest))
    )
      boundTabs.delete(other);
  }
  return tab;
}

function returnRef({ ticket: t, version }: ConsoleReturn) {
  return { deploymentId: t.deploymentId, id: t.id, digest: t.digest, session: t.session, version };
}

// 等待过程中用户可能切换应用、标签或关闭网页。只报告观察到的变化，绝不据此重开页面。
async function showWaiting(ex: Executor, entry: ConsoleReturn, waitFor: string) {
  const id = entry.ticket.id;
  if (
    stopping ||
    returns.get(id) !== entry ||
    ex.supervisor.status().pid !== entry.tab.pid ||
    entry.issue === waitFor ||
    Date.now() >= entry.until
  )
    return;
  const ack = (await bridge(
    authorityPath + "returned",
    { ...returnRef(entry), waitFor },
    ex.supervisor,
  )) as
    | {
        state: string;
        version: number;
        issue: string;
      }
    | undefined;
  if (returns.get(id) !== entry) return;
  if (
    ack?.state !== "attention" ||
    ack.issue !== waitFor ||
    ack.version !== entry.version + 1 ||
    ![
      "window_inactive",
      "tab_inactive",
      "login_required",
      "verification_required",
      "role_unverified",
      "operator_unverified",
      "account_unverified",
      "page_loading",
      "navigation_changed",
    ].includes(waitFor)
  ) {
    returns.delete(id);
    return;
  }
  entry.loadingSince = waitFor === "page_loading" ? Date.now() : undefined;
  entry.issue = waitFor;
  entry.version = ack.version;
}

async function checkReturns(ex: Executor, pid: number) {
  for (const [id, entry] of returns) {
    const { tab, ticket: t } = entry;
    if (tab.pid !== pid || tab.proofFor !== id || Date.now() >= entry.until) {
      returns.delete(id);
      continue;
    }
    const guest = tab.guest ? webContents.fromId(tab.guest) : undefined;
    const host = tab.owner ? webContents.fromId(tab.owner) : undefined;
    const win = host && !host.isDestroyed() ? BrowserWindow.fromWebContents(host) : undefined;
    if (
      !win ||
      win.isDestroyed() ||
      !ex.main(win.webContents.id) ||
      (tab.guest &&
        (!guest ||
          guest.isDestroyed() ||
          guest.hostWebContents !== win.webContents ||
          ex.manager.getTabOwnerByWebContentsId(guest.id)?.tabId !== tab.tabId))
    ) {
      await showWaiting(ex, entry, "panel_unavailable");
      continue;
    }
    if (!sessionAllowed(ex, t.session)) {
      returns.delete(id);
      continue;
    }
    const live = () =>
      !stopping &&
      sessionAllowed(ex, t.session) &&
      ex.supervisor.status().pid === pid &&
      ex.supervisor.status().running &&
      returns.get(id) === entry &&
      Date.now() < entry.until;
    const visibility = () => {
      if (
        win.isDestroyed() ||
        !ex.main(win.webContents.id) ||
        !win.isVisible() ||
        win.isMinimized() ||
        localSessions.get(win.webContents.id) !== t.session
      )
        return "window_inactive";
      if (!guest) return authorityWindowReady(t, win) ? "" : "window_inactive";
      if (
        guest.isDestroyed() ||
        guest.hostWebContents !== win.webContents ||
        ex.manager.getTabOwnerByWebContentsId(guest.id)?.tabId !== tab.tabId
      )
        return "panel_unavailable";
      if (!ex.manager.isActiveLocalGuest(guest.id, win.id, t.session)) return "tab_inactive";
      // 侧栏浏览器属于用户主窗口：写入/收尾要求窗口真实在前台，由下方自动前台化取得。
      if (!authorityWindowReady(t, win) && !allowsPassive(t)) return "window_inactive";
      return "";
    };
    let hidden = visibility();
    if (
      (hidden === "window_inactive" || hidden === "tab_inactive") &&
      !win.isDestroyed() &&
      ex.main(win.webContents.id) &&
      localSessions.get(win.webContents.id) === t.session
    ) {
      const tries = entry.foregroundTries ?? 0;
      if (tries < 3 && Date.now() >= (entry.nextForegroundAt ?? 0)) {
        entry.foregroundTries = tries + 1;
        entry.nextForegroundAt = Date.now() + FOREGROUND_COOLDOWN_MS + 200;
        const focused = await bringConsoleWindowFront(win, t.session);
        if (focused && guest && !guest.isDestroyed())
          await ex.manager.ensureConsoleVisible(guest.id, win.id, t.session);
        if (returns.get(id) === entry && Date.now() < entry.until) hidden = visibility();
      }
    }
    if (hidden) {
      if (hidden !== entry.issue) {
        await delay(140);
        if (visibility() === hidden) await showWaiting(ex, entry, hidden);
      }
      continue;
    }
    const page = guest?.getURL();
    const valid = () => live() && !visibility() && guest?.getURL() === page;
    if (guest) {
      const status = guest.isLoadingMainFrame()
        ? "page_loading"
        : await observeAuthorityReturn(t, win, guest, ex.manager, entry.evidence, valid);
      if (!valid() || status === "busy") continue;
      if (status === "page_loading") {
        if (entry.loadingSince && Date.now() - entry.loadingSince >= 20000)
          await showWaiting(ex, entry, "page_timeout");
        else if (!guest.isLoadingMainFrame() || entry.issue !== "login_required")
          await showWaiting(ex, entry, "page_loading");
        continue;
      }
      if (status === "login") {
        await showWaiting(ex, entry, "login_required");
        continue;
      }
      if (status === "verification_required") {
        // 控制台安全验证（图形码/滑块/短信）：保持等待并交给会话代理在原标签
        // 用 Browser Use/Computer Use 处理；页面通过后本循环自动交还复验。
        await showWaiting(ex, entry, "verification_required");
        continue;
      }
      if (
        status === "changed" ||
        status === "mismatch" ||
        (entry.evidence && entry.page !== page)
      ) {
        await showWaiting(
          ex,
          entry,
          status === "mismatch" ? "account_changed" : "navigation_changed",
        );
        continue;
      }
      if (status !== "ready") {
        await showWaiting(ex, entry, status);
        continue;
      }
    }
    // 切回只交还只读核验机会。真正的前台写入需重新领取并独立核对。
    await delay(140);
    if (!valid() || guest?.isLoadingMainFrame()) continue;
    if (!authorityWindowReady(t, win) && !allowsPassive(t)) {
      // 页面证据正常但原窗口失焦时必须报告 focus_console，不能静默等到
      // 控制面按超时判成 page_timeout 后误停整个授权流程。
      await showWaiting(ex, entry, "window_inactive");
      continue;
    }
    const ack = await bridgeCall(
      authorityPath + "returned",
      returnRef(entry),
      ex.supervisor,
    );
    if (!ack.ok) {
      // 网络/超时可重试；409 表示服务端状态或版本已变化，不再重发。
      if (ack.status === 409) returns.delete(id);
      continue;
    }
    if (returns.get(id) !== entry) continue;
    if (entry.evidence) tab.observed?.add([t.step, entry.evidence].join("/"));
    returns.delete(id);
  }
}

async function authority(ex: Executor, t: AuthorityTicket, pid: number) {
  const live = () =>
    !stopping &&
    authorityAllowed(ex, t) &&
    ex.supervisor.status().pid === pid &&
    ex.supervisor.status().running;
  const ref = {
    deploymentId: t.deploymentId,
    id: t.id,
    version: t.version,
    digest: t.digest,
    step: t.step,
  };
  let hostWindowId = 0;
  try {
    returns.delete(t.id);
    const sessionOwners = () =>
      BrowserWindow.getAllWindows().filter(
        (w) =>
          !w.isDestroyed() &&
          ex.main(w.webContents.id) &&
          localSessions.get(w.webContents.id) === t.session,
      );
    const tab = authorityTab(ex, t, pid);
    if (tab.proofFor !== t.id) {
      tab.proofFor = t.id;
      tab.observed = new Set();
    }
    // 原标签已在眼前时不发第二次打开通知，避免导航和渲染器的面板切换互相打断。
    const host = tab.owner ? webContents.fromId(tab.owner) : undefined;
    const bound = host && !host.isDestroyed() ? BrowserWindow.fromWebContents(host) : undefined;
    const isSelected = () =>
      !!(
        bound &&
        !bound.isDestroyed() &&
        bound.isVisible() &&
        !bound.isMinimized() &&
        ex.main(bound.webContents.id) &&
        localSessions.get(bound.webContents.id) === t.session &&
        tab.guest &&
        ex.manager.isActiveLocalGuest(tab.guest, bound.id, t.session)
      );
    const owners = sessionOwners();
    const origin = owners.length === 1 ? owners[0] : undefined;
    // 需要打开控制台时优先使用票据会话所在窗口；尚未绑定该会话（例如当前任务
    // 不是发起授权的会话）时，用唯一可见主窗口下发通知，由渲染层切到票据会话
    // 并在右侧「浏览器」面板打开受管标签（不另开独立窗口）。
    const dispatcher =
      origin ??
      (owners.length === 0
        ? BrowserWindow.getAllWindows().find(
            (w) =>
              !w.isDestroyed() && w.isVisible() && !w.isMinimized() && ex.main(w.webContents.id),
          )
        : undefined);
    if (origin) {
      const guestId = tab.guest;
      const tabBound =
        !!guestId &&
        ex.manager.getTabOwnerByWebContentsId(guestId)?.tabId === tab.tabId &&
        ex.manager.isActiveLocalGuest(guestId, origin.id, t.session);
      const needWindow =
        !authorityWindowReady(t, origin) || origin.isMinimized() || !origin.isVisible();
      if (needWindow || (guestId && !tabBound)) {
        const focused = await bringConsoleWindowFront(origin, t.session);
        if (focused && guestId && !tabBound)
          await ex.manager.ensureConsoleVisible(guestId, origin.id, t.session);
      }
    }
    const selected = isSelected();
    const win =
      selected && bound === origin
        ? bound
        : dispatcher
          ? open(
              ex,
              {
                task_id: t.id,
                tab_id: tab.tabId,
                session_id: t.session,
                expires_at: t.expiresAt,
                vendor_id: t.vendor,
                url: t.start,
                title: t.label,
              },
              dispatcher,
            )
          : undefined;
    const guest = win ? await waitForGuest(ex, win, t.start, t, tab.tabId) : undefined;
    if (win && guest) {
      if (tab.guest && (tab.guest !== guest.id || tab.owner !== win.webContents.id)) {
        if (live())
          await bridge(
            authorityPath + "report",
            { ...ref, result: "navigation_changed" },
            ex.supervisor,
          );
        return;
      }
      tab.guest = guest.id;
      tab.owner = win.webContents.id;
      // 控制台标签已绑定到该窗口：执行期间允许可见即视为前台（锁屏/切走时
      // 不再停在 window_inactive）；输入仍走页面探针、租约与独占校验。
      hostWindowId = win.webContents.id;
      registerConsoleHostWindow(hostWindowId);
      // 渲染层切到票据会话后才会把该窗口登记为 localSessions；等登记完成再进入执行。
      const ownerUntil = Math.min(Date.parse(t.expiresAt), Date.now() + 2000);
      while (
        live() &&
        !win.isDestroyed() &&
        localSessions.get(win.webContents.id) !== t.session &&
        Date.now() < ownerUntil
      )
        await delay(80);
      // 等待窗口稳定。自动前台化由外层轮询继续，写入仍需独占证明。
      const until = Math.min(Date.parse(t.expiresAt), Date.now() + 1200);
      while (
        live() &&
        !win.isDestroyed() &&
        !guest.isDestroyed() &&
        !authorityWindowReady(t, win) &&
        !allowsPassive(t) &&
        Date.now() < until
      )
        await delay(80);
    }
    const result =
      win &&
      guest &&
      !win.isDestroyed() &&
      !guest.isDestroyed() &&
      ex.manager.isActiveLocalGuest(guest.id, win.id, t.session)
        ? await executeAuthority(
            t,
            win,
            guest,
            ex.manager,
            async (observation) => {
              const v = (await bridge(
                authorityPath + "begin",
                { ...ref, observation },
                ex.supervisor,
              )) as { version: number } | undefined;
              if (v?.version !== t.version + 1) return false;
              ref.version = v.version;
              return true;
            },
            () =>
              live() &&
              !win.isDestroyed() &&
              ex.main(win.webContents.id) &&
              localSessions.get(win.webContents.id) === t.session,
          )
        : { result: guest ? "tab_inactive" : "panel_unavailable" };
    if (live()) {
      const reply = (await bridge(
        authorityPath + "report",
        { ...ref, ...result },
        ex.supervisor,
      )) as { state?: string; version?: number; issue?: string } | undefined;
      // 单一任务、步骤及证据缺口至多自动交还一次。不同账号、未知写入与人工接管不触发重试。
      const evidence = ["account_unverified", "operator_unverified", "role_unverified"].includes(
        result.result,
      )
        ? result.result
        : undefined;
      if (
        win &&
        guest &&
        !guest.isDestroyed() &&
        ([
          "login_required",
          "verification_required",
          "window_inactive",
          "tab_inactive",
          "page_loading",
          "navigation_changed",
        ].includes(result.result) ||
          (evidence && !tab.observed?.has([t.step, evidence].join("/")))) &&
        reply?.state === "attention" &&
        reply.issue === result.result &&
        reply.version === ref.version + 1 &&
        live()
      ) {
        returns.set(t.id, {
          tab,
          ticket: t,
          version: reply.version,
          issue: result.result,
          // 过期的前向票据不能因切回窗口续期。已到期的回收仍需允许只读交还。
          until: Math.min(
            Date.now() + 15 * 60 * 1000,
            t.closing ? Number.POSITIVE_INFINITY : Date.parse(t.policy.until),
          ),
          ...(evidence && guest ? { evidence, page: guest.getURL() } : {}),
          ...(result.result === "page_loading" ? { loadingSince: Date.now() } : {}),
        });
      }
    }
  } finally {
    if (hostWindowId) unregisterConsoleHostWindow(hostWindowId);
    pending.delete(t.id);
  }
}

// 旧接管只负责打开并观察网页。原实现沿用整个主域下的任意页，Advance 后还跳过复核。
// 现在每次都核对可见页，不把标题、登录参数或浏览器地址中的临时令牌带进回执。
async function runTask(ex: Executor, task: ConsoleTask): Promise<void> {
  const start = task.console_url?.trim() ?? "";
  let ready = false;
  const valid = initialLocation(task.vendor_id, start);
  let reason = "panel_unavailable";
  try {
    const win =
      valid && BrowserWindow.getFocusedWindow()
        ? open(ex, {
            task_id: task.id,
            vendor_id: task.vendor_id,
            url: start,
            title: task.title,
          })
        : undefined;
    const guest = win
      ? await waitForGuest(ex, win, start, undefined, undefined, task.vendor_id)
      : undefined;
    if (win && guest) {
      reason = await initialSession(task.vendor_id, win, guest, ex.manager);
      ready = reason === "ready";
    } else if (!BrowserWindow.getFocusedWindow()) reason = "window_inactive";
  } catch {
    ready = false;
  } finally {
    pending.delete(task.id);
  }
  await bridge("/api/desktop-tasks/report", {
    task_id: task.id,
    result: {
      ok: ready,
      error: ready
        ? undefined
        : valid
          ? reason === "login_required"
            ? "AWAITING_OPERATOR: 请在原窗口的内置浏览器完成本人登录验证。"
            : "AWAITING_OPERATOR: 请核对原控制台页面 · " + reason
          : "控制台地址未登记或不受信任",
      current_url: valid ? new URL(start).origin : undefined,
      artifacts: ready ? { console_state: "CONSOLE_READY" } : undefined,
      finished_at: new Date().toISOString(),
    },
  });
}
