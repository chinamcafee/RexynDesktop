import type { BrowserWindow } from "electron";

/**
 * 控制台执行面的前台判定。授权/回收复用主窗口右侧「浏览器」面板里的内置浏览器
 * 标签（`persist:zcode-embedded-browser` 分区）。
 *
 * 普通情况下要求主窗口真实在前台（`isFocused`）。但已绑定到授权控制台标签的主
 * 窗口由应用独占控制台标签与独占租约保护：页面输入直接经 WebContents 派发，
 * 不依赖 OS 键焦；锁屏或用户切到其它应用时，已签的核验/清理不应停在
 * `window_inactive`。因此在执行器登记该窗口正在承载控制台标签期间，只要窗口
 * 可见且未最小化，就视为可执行的前台（仍由页面探针、账户/操作人证据与租约
 * 防止误操作）。
 */
const consoleHosts = new Set<number>();

export function registerConsoleHostWindow(webContentsId: number): void {
  consoleHosts.add(webContentsId);
}

export function unregisterConsoleHostWindow(webContentsId: number): void {
  consoleHosts.delete(webContentsId);
}

export function isConsoleHostWindow(webContentsId: number): boolean {
  return consoleHosts.has(webContentsId);
}

export function resetConsoleHostWindows(): void {
  consoleHosts.clear();
}

export function consoleWindowFocused(win: BrowserWindow): boolean {
  if (win.isDestroyed()) return false;
  if (win.isFocused()) return true;
  return consoleHosts.has(win.webContents.id) && win.isVisible() && !win.isMinimized();
}
