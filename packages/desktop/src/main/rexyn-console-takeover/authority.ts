import type { BrowserWindow, WebContents } from "electron";
import type { BrowserGuestManager } from "../browserView/browserGuestManager.js";
import { consoleLocation, parseReviewTicket } from "../consoleWorkflows.js";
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
    if (!valid() || !held?.current()) throw new Error("window_inactive");
    const location = consoleLocation(t.start, guest.getURL(), t.login);
    if (location === "login") throw new Error("login_required");
    if (location !== "same" || !driver?.site(guest.getURL())) throw new Error("navigation_changed");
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
