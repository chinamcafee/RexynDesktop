import type { BrowserWindow, WebContents } from "electron";
import type { BrowserGuestManager } from "../browserView/browserGuestManager.js";
import { consoleLocation, parseReviewTicket } from "../consoleWorkflows.js";
import { createBrowserStepDriver, createInPageComputerDriver } from "../consolePorts.js";
import { camAuthority } from "./camAuthority.js";

import type {
  AuthorityObservation,
  AuthorityTicket,
  AuthorityReport,
  AuthorityPort,
} from "./authorityContract.js";
export type { AuthorityTicket } from "./authorityContract.js";

const drivers = [camAuthority];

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
    (t.closing && ["create", "attach"].includes(step)) ||
    !owned ||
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
): Promise<"login" | "ready" | "waiting" | "changed" | "mismatch"> {
  const driver = drivers.find((d) => d.id === t.driver && d.accepts(t));
  const url = guest.getURL();
  const where = consoleLocation(t.start, url, t.login);
  if (!driver || where === "other") return "changed";
  if (where === "login") return "login";
  if (!driver.site(url) && !driver.landing(url)) return "changed";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const ready = await Promise.race([
      guest.executeJavaScriptInIsolatedWorld(1801, [
        {
          code: `(()=>{
    if(window!==window.top || document.visibilityState!=="visible" || !document.body || document.readyState==="loading")return false;
    if([...document.querySelectorAll('input[type=password],input[autocomplete=one-time-code],iframe[src*="captcha"],[data-mfa-challenge]')].some(e=>e.getClientRects().length>0))return "login";
    const text=document.body.innerText.slice(0,30000);
    return /请扫码登录|登录验证|请输入验证码|完成安全验证|二次身份验证|微信扫码验证/.test(text)?"login":!!text.trim()
   })()`,
        },
      ]),
      new Promise<boolean>((r) => {
        timer = setTimeout(() => r(false), 1500);
      }),
    ]);
    if (guest.isDestroyed() || guest.getURL() !== url || guest.isLoadingMainFrame())
      return "waiting";
    if (ready === "login") return "login";
    if (ready !== true) return "waiting";
    if (!requireProof) return "ready";
    // 登录回跳与身份回读分开。缺少账号或角色时，页面真实补齐证据前不得重新排队。
    if (!driver.site(url)) return "changed";
    clearTimeout(timer);
    const proof = await Promise.race([
      guest.executeJavaScriptInIsolatedWorld(1801, [{ code: driver.proofScript(t, url) }]),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 1500);
      }),
    ]);
    if (guest.isDestroyed() || guest.getURL() !== url || guest.isLoadingMainFrame())
      return "waiting";
    if (proof?.error === "account_changed") return "mismatch";
    if (proof?.error === "login_required") return "login";
    return proof?.value === true ? "ready" : "waiting";
  } catch {
    return "waiting";
  } finally {
    clearTimeout(timer);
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
  if (!driver) return { result: "navigation_changed" };
  let lost = false,
    sent = false;
  const cancel = () => {
    lost = true;
  };
  const valid = () =>
    !lost &&
    live() &&
    !win.isDestroyed() &&
    win.isFocused() &&
    win.isVisible() &&
    !win.isMinimized() &&
    !guest.isDestroyed() &&
    guest.getType() === "webview" &&
    guest.hostWebContents === win.webContents &&
    Date.now() < Date.parse(t.expiresAt);
  const held = manager.reserveConsoleGuest(guest.id, win.id, t.session, valid);
  if (!held) return { result: "control_held" };
  win.on("blur", cancel);
  win.on("hide", cancel);
  function check() {
    if (lost || win.isDestroyed() || !win.isVisible() || win.isMinimized() || !win.isFocused())
      throw new Error("window_inactive");
    if (!live() || guest.isDestroyed() || Date.now() >= Date.parse(t.expiresAt))
      throw new Error("navigation_changed");
    // 会话或标签切走不能误报为控制台未打开。
    if (!held?.current()) throw new Error("tab_inactive");
    const location = consoleLocation(t.start, guest.getURL(), t.login);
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
  const port: AuthorityPort = {
    check,
    async navigate(url) {
      check();
      if (!driver.site(url)) throw new Error("navigation_changed");
      // 盘点恢复时保留已经就绪的角色页面，避免每次恢复都重载慢页面而丢失已出现的证据。
      // 创建、关联、回收前及提交后仍强制独立回读。
      if (
        t.step === "inspect" &&
        guest.getURL() === url &&
        (await authorityPageReady(t, guest, true))
      ) {
        check();
        return;
      }
      await bounded(guest.loadURL(url));
      check();
      if (guest.getURL() !== url) throw new Error("navigation_changed");
    },
    async evaluate<T>(code: string) {
      check();
      const result = (await bounded(guest.executeJavaScriptInIsolatedWorld(1801, [{ code }]))) as T;
      check();
      return result;
    },
    async hoverAccount(point, verify) {
      check();
      const url = guest.getURL();
      if (
        !Number.isSafeInteger(point.x) ||
        !Number.isSafeInteger(point.y) ||
        point.x <= 0 ||
        point.y <= 0 ||
        guest.isLoadingMainFrame() ||
        !driver.site(url) ||
        !(await verify())
      )
        throw new Error("navigation_changed");
      check();
      if (guest.getURL() !== url || guest.isLoadingMainFrame())
        throw new Error("navigation_changed");
      // 只在已绑定的前台网页内移动鼠标，不占用系统鼠标，也不点击头像。
      guest.sendInputEvent({ type: "mouseMove", x: point.x, y: point.y });
      check();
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
      const before = guest.getURL();
      const raw: unknown = await bounded(guest.executeJavaScript(driver.readEditor));
      check();
      if (guest.getURL() !== before || typeof raw !== "string" || !raw || raw.length > 24000)
        throw new Error("editor_unverified");
      return raw;
    },
    async enter() {
      check();
      guest.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
      guest.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
      await wait(180);
      check();
    },
    async replace(text) {
      check();
      guest.selectAll();
      await bounded(guest.insertText(text));
      await wait(180);
      check();
    },
    async dispatch(x) {
      check();
      if (sent || !(await begin(x))) throw new Error("control_held");
      sent = true;
      check();
    },
  };
  try {
    return { result: "observed", observation: await driver.run(t, port) };
  } catch (e) {
    const reason = e instanceof Error ? e.message : "";
    if (reason === "login_required") return { result: reason };
    return {
      result: sent
        ? "submission_unknown"
        : [
              "window_inactive",
              "account_changed",
              "account_unverified",
              "role_unverified",
              "tab_inactive",
              "control_held",
              "inventory_incomplete",
              "editor_unverified",
            ].includes(reason)
          ? reason
          : "navigation_changed",
    };
  } finally {
    held.release();
    win.off("blur", cancel);
    win.off("hide", cancel);
  }
}
