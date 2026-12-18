import type { BrowserWindow } from "electron";

/**
 * 应用自有受管控制台窗口登记。它们由主进程创建、使用内置浏览器持久分区
 * 的登录态，是执行已签署授权回收/自动恢复的通用执行面（与具体公有云无关）。
 * 记录仅保存 window 的 webContents id；不保存任何页面或凭据内容。
 */
const managedWindows = new Set<number>();

export function registerManagedConsoleWindow(webContentsId: number): void {
  managedWindows.add(webContentsId);
}

export function unregisterManagedConsoleWindow(webContentsId: number): void {
  managedWindows.delete(webContentsId);
}

export function isManagedConsoleWindow(webContentsId: number): boolean {
  return managedWindows.has(webContentsId);
}

/**
 * 受管控制台的前台判定：普通主窗口仍要求真实 OS 焦点；应用自有的受管
 * 控制台窗口只要可见且未最小化即可执行，因为：
 * - 它不与用户日常窗口共享标签/会话，且受 consoleWindow 独占租约保护；
 * - 页面输入通过 WebContents/CDP 直接派发，不依赖 OS 键焦；
 * - 本机桌面被用户切到其他应用时（例如从项目页发起退役），自动化不应因
 *   操作员没有切回而停在 window_inactive。
 */
export function consoleWindowFocused(win: BrowserWindow): boolean {
  if (win.isDestroyed()) return false;
  if (win.isFocused()) return true;
  return (
    managedWindows.has(win.webContents.id) && win.isVisible() && !win.isMinimized()
  );
}
