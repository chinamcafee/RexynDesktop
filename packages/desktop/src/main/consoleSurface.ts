import type { BrowserWindow } from "electron";

/**
 * 控制台执行面的前台判定。授权/回收复用主窗口右侧「浏览器」面板里的内置浏览器
 * 标签（`persist:zcode-embedded-browser` 分区），与用户日常页面共享同一个窗口：
 * 写入与收尾要求该窗口真实在前台（可见、未最小化、有 OS 焦点）。自动前台化由
 * 桌面自行完成（`rexynConsoleForeground.ts`），不要求用户手动切回。
 */
export function consoleWindowFocused(win: BrowserWindow): boolean {
  return !win.isDestroyed() && win.isFocused();
}
