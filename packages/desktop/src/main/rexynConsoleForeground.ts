import { app, type BrowserWindow } from "electron";

// 受管控制台的窗口/标签由本应用自己持有。自动化需要前台证据时先自行
// 恢复并激活原窗口，不把“切回前台”变成用户的手工步骤。冷却避免每轮
// 轮询都抢焦点。
const foregroundAt = new Map<string, number>();
export const FOREGROUND_COOLDOWN_MS = 5000;
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function bringConsoleWindowFront(
  win: BrowserWindow,
  session: string,
): Promise<boolean> {
  if (win.isDestroyed()) return false;
  if (win.isFocused() && win.isVisible() && !win.isMinimized()) return true;
  const key = `${win.webContents.id}:${session}`;
  const now = Date.now();
  if (now - (foregroundAt.get(key) ?? 0) < FOREGROUND_COOLDOWN_MS) return false;
  foregroundAt.set(key, now);
  try {
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    if (process.platform === "darwin") {
      app.dock?.show();
      app.show();
      app.focus({ steal: true });
    }
    win.show();
    win.moveTop();
    win.focus();
  } catch {
    return false;
  }
  const until = Date.now() + 700;
  while (Date.now() < until) {
    if (!win.isDestroyed() && win.isFocused() && win.isVisible() && !win.isMinimized()) return true;
    await delay(40);
  }
  return !win.isDestroyed() && win.isFocused() && win.isVisible() && !win.isMinimized();
}

export async function foregroundConsoleWindow(
  win: BrowserWindow | undefined,
  session: string,
  ensureTab?: () => Promise<unknown>,
): Promise<void> {
  if (!win || win.isDestroyed()) return;
  if (!win.isFocused() || win.isMinimized() || !win.isVisible()) {
    await bringConsoleWindowFront(win, session);
  }
  await ensureTab?.();
}
