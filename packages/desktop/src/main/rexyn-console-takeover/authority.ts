import type { BrowserWindow, WebContents } from "electron";
import type { BrowserGuestManager } from "../browserView/browserGuestManager.js";
import { ticketLocation } from "./browserIdentity.js";
import { parseReviewTicket } from "../consoleWorkflows.js";
import { createBrowserStepDriver, createInPageComputerDriver } from "../consolePorts.js";
import {
  foregroundOperator,
  operatorState,
  passiveInspection,
  roleEvidence,
  validDirectory,
  allowsPassive,
} from "./webOperator.js";
import { drivers } from "./vendors/registry.js";
import { consoleWindowFocused } from "../consoleSurface.js";

import type {
  AuthorityObservation,
  AuthorityTicket,
  AuthorityReport,
  AuthorityPort,
} from "./authorityContract.js";
export type { AuthorityTicket } from "./authorityContract.js";

export function parseAuthorityTicket(input: unknown): AuthorityTicket | undefined {
  if (!input || typeof input !== "object") return;
  const t = input as AuthorityTicket;
  const {
    job,
    id,
    version,
    digest,
    step,
    expiresAt,
    session,
    vendor,
    identity,
    region,
    start,
    target,
    label,
    login,
    policy,
    owned,
    deploymentId,
  } = t;
  if (
    !policy ||
    (t.closing !== undefined && typeof t.closing !== "boolean") ||
    (t.trigger !== undefined && typeof t.trigger !== "string") ||
    (t.closing && ["create", "attach"].includes(step)) ||
    !owned ||
    !validDirectory(t) ||
    typeof deploymentId !== "string" ||
    !/^[\w:@.-]{1,128}$/.test(deploymentId) ||
    !session ||
    !["inspect", "create", "attach", "detach", "delete"].includes(step) ||
    typeof policy.document !== "string" ||
    policy.document.length > 8192 ||
    typeof policy.until !== "string" ||
    !Number.isFinite(Date.parse(policy.until)) ||
    !Number.isFinite(Date.parse(expiresAt)) ||
    Date.parse(expiresAt) - Date.now() > 120000 ||
    Date.parse(expiresAt) <= Date.now() ||
    (["create", "attach"].includes(step) && Date.parse(policy.until) < Date.parse(expiresAt)) ||
    !drivers.some((d) => d.id === t.driver && d.accepts(t))
  )
    return;
  const account = policy.account,
    subject = policy.role;
  const parsed = parseReviewTicket({
    job,
    id,
    version,
    digest,
    step,
    session,
    vendor,
    identity,
    region,
    start,
    target,
    label,
    account,
    subject,
    ...(login ? { login } : {}),
    expiresAt: new Date(Math.min(Date.now() + 74000, Date.parse(expiresAt))).toISOString(),
  });
  if (!parsed) return;
  return { ...t, ...parsed, expiresAt };
}
// 受管委托/收尾授权已有用户签署的时间盒授权：主窗口只要可见且未最小化，
// 即使 macOS 未把系统焦点给它（用户在其他应用、锁屏边缘），也按可执行前台
// 处理。页面证据、独占租约、操作人证明与写入回滚仍全部保留；交互式未委托
// 授权继续要求真实前台焦点。
export function authorityWindowReady(t: AuthorityTicket, win: BrowserWindow): boolean {
  if (win.isDestroyed()) return false;
  if (consoleWindowFocused(win)) return true;
  return !!(t.delegated || t.closing) && win.isVisible() && !win.isMinimized();
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// 只在受信任的原标签验证页面。登录站点不读取任何字段，只返回需要本人验证。
export async function authorityPageReady(
  t: AuthorityTicket,
  guest: WebContents,
  requireProof = false,
) {
  return (await authorityPageStatus(t, guest, requireProof)) === "ready";
}
export async function authorityPageStatus(
  t: AuthorityTicket,
  guest: WebContents,
  requireProof: boolean,
  valid: () => boolean = () => true,
): Promise<string> {
  const driver = drivers.find((d) => d.id === t.driver && d.accepts(t));
  if (!driver || guest.isDestroyed() || !valid()) return "changed";
  const url = guest.getURL();
  const state = await operatorState(t, guest, valid);
  if (guest.isDestroyed() || guest.getURL() !== url || !valid()) return "changed";
  if (state.issue === "login_required") return "login";
  if (state.issue === "verification_required") return "verification_required";
  // 同一控制台源内的任意页面都只作为“可以重新回到目标 CAM 页”的中转态，
  // 不能因为用户登录后落在总览之外（如 /cam/user）就永久停在 changed。
  if (
    state.issue === "navigation_changed" ||
    ticketLocation(t.start, url, t.login, t.vendor) !== "same"
  )
    return "changed";
  if (state.issue === "account_changed") return "mismatch";
  if (
    ["page_loading", "permission_denied", "operator_changed", "tab_inactive"].includes(state.issue)
  )
    return state.issue;
  // 本人登录后只交还一次读取机会。账号菜单若需展开，必须等前台重新取得独占控制。
  if (!requireProof) return "ready";
  // 账号/操作人菜单读不到时由前台执行器自动降级为会话级证明；这里不能
  // 提前返回 verify_account/verify_operator 把任务交给人工。
  if (state.issue && state.issue !== "account_unverified" && state.issue !== "operator_unverified")
    return state.issue;
  // 不在角色/策略详情页时，交给下一次 Recheck 重新导航，不在错误页套用角色证明。
  if (!driver.site(url)) return "ready";
  const problem = await roleEvidence(t, guest, driver, url);
  return problem || "ready";
}

// Waiting observes the original page only. This lease never exposes any focus,
// browser or input command to the owner of the notification.
export async function observeAuthorityReturn(
  t: AuthorityTicket,
  win: BrowserWindow,
  guest: WebContents,
  manager: BrowserGuestManager,
  evidence: string | undefined,
  valid: () => boolean,
) {
  const lease = manager.reserveConsoleGuest(guest.id, win.id, t.session, valid);
  if (!lease) return "busy";
  let changed = false;
  const invalidate = () => {
    changed = true;
  };
  guest.on("did-start-navigation", invalidate);
  const current = () => !changed && lease.current();
  try {
    const driver = drivers.find((d) => d.id === t.driver && d.accepts(t));
    const pageURL = guest.getURL();
    const status = await authorityPageStatus(t, guest, evidence === "role_unverified", current);
    if (!current()) return "busy";
    if (status !== "ready") return status;
    // 同源但非 CAM 执行页只触发一次重新导航；账号菜单证据应在导航后的
    // 目标页重新读取，不能拿登录前中转页/总览页缺少头像当作人工阻塞。
    if (!driver?.site(pageURL)) return "ready";
    if (evidence || !authorityWindowReady(t, win)) {
      const state = await operatorState(t, guest, current);
      if (!current()) return "busy";
      if (state.issue) {
        const unverified =
          state.issue === "account_unverified" || state.issue === "operator_unverified";
        if (!unverified) return state.issue;
        // 菜单证据读不到是可自动降级的缺口：前台执行器会走会话级证明，
        // 失焦时由自动前台化处理，不把用户挡在人工核对上。
        if (!authorityWindowReady(t, win) && !allowsPassive(t)) return "window_inactive";
      }
    }
    return authorityWindowReady(t, win) || allowsPassive(t) ? "ready" : "window_inactive";
  } finally {
    if (!guest.isDestroyed()) guest.off("did-start-navigation", invalidate);
    lease.release();
  }
}

export async function executeAuthority(
  t: AuthorityTicket,
  win: BrowserWindow,
  guest: WebContents,
  manager: BrowserGuestManager,
  begin: (x: AuthorityObservation) => Promise<boolean>,
  live: () => boolean,
): Promise<AuthorityReport> {
  const driver = drivers.find((d) => d.id === t.driver && d.accepts(t));
  if (!driver || !validDirectory(t)) return { result: "navigation_changed" };
  if (win.isDestroyed() || guest.isDestroyed() || !live()) return { result: "navigation_changed" };
  if (!authorityWindowReady(t, win) || allowsPassive(t)) {
    const active = () =>
      live() &&
      !win.isDestroyed() &&
      win.isVisible() &&
      !win.isMinimized() &&
      !guest.isDestroyed() &&
      guest.getType() === "webview" &&
      guest.hostWebContents === win.webContents &&
      Date.now() < Date.parse(t.expiresAt);
    if (!active()) return { result: "window_inactive" };
    const passive = manager.reserveConsoleGuest(guest.id, win.id, t.session, active);
    if (!passive) return { result: "control_held" };
    let changed = false;
    const invalidate = () => {
      changed = true;
    };
    guest.on("did-start-navigation", invalidate);
    try {
      const observed = await passiveInspection(
        t,
        driver,
        guest,
        () => !changed && passive.current(),
      );
      // In the foreground only, a hidden account menu can require an extra check.
      if (
        observed.result !== "window_inactive" ||
        !passive.current() ||
        changed ||
        !authorityWindowReady(t, win)
      )
        return observed;
    } finally {
      if (!guest.isDestroyed()) guest.off("did-start-navigation", invalidate);
      passive.release();
    }
  }
  if (win.isDestroyed() || !authorityWindowReady(t, win)) return { result: "window_inactive" };
  let lost = false,
    sent = false;
  const cancel = () => {
    lost = true;
  };
  const valid = () =>
    !lost &&
    live() &&
    !win.isDestroyed() &&
    authorityWindowReady(t, win) &&
    win.isVisible() &&
    !win.isMinimized() &&
    !guest.isDestroyed() &&
    guest.getType() === "webview" &&
    guest.hostWebContents === win.webContents &&
    Date.now() < Date.parse(t.expiresAt);
  const held = manager.reserveConsoleGuest(guest.id, win.id, t.session, valid);
  if (!held) return { result: "control_held" };
  // 控制台运行在用户主窗口的右侧「浏览器」标签里：失去前台焦点即中止写入，
  // 之后由桌面自动前台化与重新核对继续，避免在用户已离开的页面上派发输入。
  const strictFocus = !(t.delegated || t.closing);
  if (strictFocus) win.on("blur", cancel);
  win.on("hide", cancel);
  function checkLive() {
    if (
      lost ||
      win.isDestroyed() ||
      !win.isVisible() ||
      win.isMinimized() ||
      !authorityWindowReady(t, win)
    )
      throw new Error("window_inactive");
    if (!live() || guest.isDestroyed() || Date.now() >= Date.parse(t.expiresAt))
      throw new Error("navigation_changed");
    // 会话或标签切走不能误报为控制台未打开。
    if (!held?.current()) throw new Error("tab_inactive");
  }
  function check() {
    checkLive();
    const location = ticketLocation(t.start, guest.getURL(), t.login, t.vendor);
    if (location === "login") throw new Error("login_required");
    if (
      location !== "same" ||
      !driver ||
      (!driver.site(guest.getURL()) && !driver.landing(guest.getURL()))
    )
      throw new Error("navigation_changed");
  }
  // A timeout never repeats an input. The isolated script checks the deadline
  // in the page too, including after Chromium renderer scheduling delays.
  async function bounded<T>(p: Promise<T>) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        p,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("navigation_changed")), 8500);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  const operator = foregroundOperator(t, guest, check);
  const port: AuthorityPort = {
    check,
    async navigate(url) {
      // 登录/人工查看后可能停在同源任意页面；只有目标 URL 必须是指定站点。
      // 先校验窗口、独占与同源，再导航回目标，不放宽后续动作的 check()。
      checkLive();
      const current = ticketLocation(t.start, guest.getURL(), t.login, t.vendor);
      if (current === "login") throw new Error("login_required");
      if (current !== "same") throw new Error("navigation_changed");
      if (!driver.site(url)) throw new Error("navigation_changed");
      // 未授权的初次盘点在原文档内等待，不因证据迟到而反复重载。
      // 创建、关联、回收前及提交后仍强制独立回读。
      if (
        t.step === "inspect" &&
        guest.getURL() === url &&
        !t.closing &&
        t.initial !== false &&
        !guest.isLoadingMainFrame()
      ) {
        check();
        await operator.verify(!sent);
        return;
      }
      await bounded(guest.loadURL(url));
      check();
      if (guest.getURL() !== url) throw new Error("navigation_changed");
      await operator.verify(true);
    },
    async evaluate<T>(code: string, readinessOnly = false) {
      check();
      const url = guest.getURL();
      let changed = false;
      const invalidate = () => {
        changed = true;
      };
      guest.on("did-start-navigation", invalidate);
      try {
        const until = Date.now() + 400;
        for (;;) {
          check();
          if (changed || guest.getURL() !== url || guest.isLoadingMainFrame())
            throw new Error("navigation_changed");
          const result = await bounded(
            guest.executeJavaScriptInIsolatedWorld(1801, [{ code: operator.guard(code) }]),
          );
          check();
          // Only a passive readiness probe whose isolated guard did not enter
          // the driver may be deferred. No input path is retried here.
          if (
            !readinessOnly ||
            result?.commandStarted !== false ||
            result?.error !== "tab_inactive" ||
            Date.now() >= until
          )
            return result as T;
          await wait(65);
        }
      } finally {
        if (!guest.isDestroyed()) guest.off("did-start-navigation", invalidate);
      }
    },
    async readOnlyTab(point, verify) {
      check();
      if (
        !Number.isSafeInteger(point.x) ||
        !Number.isSafeInteger(point.y) ||
        point.x <= 0 ||
        point.y <= 0
      )
        throw new Error("navigation_changed");
      const url = guest.getURL();
      const captured = await bounded(
        createBrowserStepDriver(held.view).run({ method: "screenshot" }),
      );
      check();
      if (!captured.ok || guest.getURL() !== url || !(await verify()))
        throw new Error("navigation_changed");
      check();
      if (guest.isLoadingMainFrame() || guest.getURL() !== url)
        throw new Error("navigation_changed");
      await bounded(createInPageComputerDriver(held.view).click(point));
      check();
    },
    async readEditor() {
      check();
      await operator.verify(false);
      const before = guest.getURL();
      const raw: unknown = await bounded(guest.executeJavaScript(driver.readEditor));
      check();
      if (guest.getURL() !== before || typeof raw !== "string" || !raw || raw.length > 24000)
        throw new Error("editor_unverified");
      return raw;
    },
    async enter() {
      check();
      await operator.verify(false);
      check();
      guest.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
      guest.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
      await wait(180);
      check();
    },
    async replace(text) {
      check();
      await operator.verify(false);
      check();
      const write = driver.writeEditor;
      let applied = false;
      if (write) {
        // 受管编辑器（Monaco）优先直接写完整模型，避免 selectAll/insertText
        // 在虚拟化编辑器上留下空内容；不可用时退回原生输入，再由 readEditor 核对。
        try {
          applied = (await bounded(guest.executeJavaScript(write(text)))) === true;
        } catch {
          applied = false;
        }
        check();
      }
      if (!applied) {
        guest.selectAll();
        await bounded(guest.insertText(text));
      }
      await wait(180);
      check();
    },
    async dispatch(x) {
      check();
      await operator.verify(false, true);
      if (sent || !(await begin(operator.bind(x)))) throw new Error("control_held");
      sent = true;
      check();
      await operator.verify(false);
      check();
    },
  };
  try {
    const observation = await driver.run(t, port);
    check();
    await operator.verify(false);
    check();
    return { result: "observed", observation: operator.bind(observation) };
  } catch (e) {
    const reason = e instanceof Error ? e.message : "";
    const issue = [
      "login_required",
      "verification_required",
      "window_inactive",
      "account_changed",
      "account_unverified",
      "role_unverified",
      "operator_unverified",
      "operator_changed",
      "role_mismatch",
      "page_loading",
      "permission_denied",
      "tab_inactive",
      "control_held",
      "inventory_incomplete",
      "editor_unverified",
    ].includes(reason)
      ? reason
      : "navigation_changed";
    // Once dispatch was reserved the outcome is unknown until independently read back.
    return sent ? { result: "submission_unknown", readbackIssue: issue } : { result: issue };
  } finally {
    held.release();
    if (strictFocus) win.off("blur", cancel);
    win.off("hide", cancel);
  }
}
