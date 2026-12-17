import { BrowserWindow, webContents, type WebContents } from "electron";
import type { BrowserGuestManager } from "../browserView/browserGuestManager.js";
import type { ReviewTicket } from "../consoleWorkflows.js";
import { identityRules } from "./vendors/registry.js";
import { browserEvidence, sessionLocation } from "./browserIdentity.js";

export function existingReview(
  ticket: ReviewTicket,
  manager: BrowserGuestManager,
  owns: (id: number) => boolean,
) {
  if (!identityRules(ticket.vendor)) return;
  const hosts = BrowserWindow.getAllWindows().filter(
    (w) => !w.isDestroyed() && owns(w.webContents.id),
  );
  const win = hosts[0];
  if (hosts.length !== 1 || !win) return;
  const matches = webContents
    .getAllWebContents()
    .filter(
      (g) =>
        !g.isDestroyed() &&
        g.getType() === "webview" &&
        g.hostWebContents === win.webContents &&
        manager.isActiveLocalGuest(g.id, win.id, ticket.session) &&
        g.getURL() === ticket.target,
    );
  if (matches.length === 1 && win.isVisible() && !win.isMinimized())
    return { win, guest: matches[0] };
  if (!win.isFocused() || !win.isVisible() || win.isMinimized()) return { win, guest: undefined };
  return;
}

// The first onboarding task checks sign-in only. There is no bound role yet.
export async function initialSession(
  cloud: string,
  win: BrowserWindow,
  guest: WebContents,
  manager: BrowserGuestManager,
) {
  const url = guest.getURL();
  const active = () =>
    !win.isDestroyed() &&
    win.isVisible() &&
    win.isFocused() &&
    !win.isMinimized() &&
    !guest.isDestroyed() &&
    guest.hostWebContents === win.webContents &&
    guest.getURL() === url &&
    manager.isActiveLocalGuest(guest.id, win.id);
  if (!active()) return "window_inactive";
  const result = await browserEvidence(guest, cloud, "", active);
  if (!active()) return "window_inactive";
  if (result.page !== "ready") return result.page;
  if (result.login === "login_required") return "login_required";
  // 首次接管只判断登录态：页面已离开登录挑战即视为已登录。账号/操作人
  // 在受管授权阶段单独取证，不在这里因菜单读不到反复阻塞。
  return "ready";
}

export function initialLocation(cloud: string, url: string, login = false) {
  return sessionLocation(cloud, url) === (login ? "login" : "same");
}

// 登录回跳和切回原窗口直接唤醒原来的领取循环，避免在下次轮询前丢掉很短的前台窗口。
// 事件只负责唤醒，不能用作已经登录或已批准的证据。
export function waitForConsoleChange(
  returns: ReadonlyMap<string, { tab: { guest?: number; owner?: number } }>,
  interval: number,
): Promise<void> {
  if (!returns.size) return new Promise((resolve) => setTimeout(resolve, interval));
  return new Promise((resolve) => {
    const clear: Array<() => void> = [];
    const done = () => {
      clearTimeout(timer);
      clear.forEach((f) => f());
      resolve();
    };
    const timer = setTimeout(done, interval);
    for (const { tab } of returns.values()) {
      const guest = tab.guest ? webContents.fromId(tab.guest) : undefined;
      const host = tab.owner ? webContents.fromId(tab.owner) : undefined;
      const win = host && !host.isDestroyed() ? BrowserWindow.fromWebContents(host) : undefined;
      if (win && !win.isDestroyed()) {
        win.once("focus", done);
        win.once("blur", done);
        win.once("show", done);
        win.once("hide", done);
        clear.push(() => {
          win.off("focus", done);
          win.off("blur", done);
          win.off("show", done);
          win.off("hide", done);
        });
      }
      if (guest && !guest.isDestroyed()) {
        guest.once("destroyed", done);
        guest.once("did-stop-loading", done);
        guest.once("did-navigate-in-page", done);
        clear.push(() => {
          guest.off("destroyed", done);
          guest.off("did-stop-loading", done);
          guest.off("did-navigate-in-page", done);
        });
      }
    }
  });
}
