import { BrowserWindow, type WebContents } from "electron";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { BrowserGuestManager } from "./browserView/browserGuestManager.js";
import { EMBEDDED_BROWSER_PARTITION } from "./browserDataManager.js";
import {
  isManagedConsoleWindow,
  registerManagedConsoleWindow,
  unregisterManagedConsoleWindow,
} from "./consoleSurface.js";

/**
 * 通用受管控制台通道（公有云无关）。
 *
 * 内置浏览器分区（persist:zcode-embedded-browser）保存了各公有云 Web 控制台的
 * 登录态（含会话级 Cookie 快照）。受管授权的回收/自动恢复不应依赖发起它的
 * AI 会话窗口是否仍在前台或仍被打开：只要授权已签署（退役清理或有委托的自动
 * 恢复），RexynDesktop 就在这里创建一个应用自有的受管控制台窗口，用同一个
 * 分区加载对应控制台，再交给既有厂商驱动（身份/页面证据、策略读写）执行。
 *
 * 该层不包含任何厂商特有逻辑，也不读取或暴露 Cookie；窗口可见可聚焦，满足
 * 既有前台写入与独占租约的证据要求。原会话窗口存在时仍优先使用原会话标签。
 */
export type ManagedConsole = {
  window: BrowserWindow;
  guest: WebContents;
  tabId: string;
};

type StoredManagedConsole = ManagedConsole & {
  manager: BrowserGuestManager;
  session: string;
  onClosed?: (windowId: number) => void;
};

const HOST_HTML = `<!doctype html>
<html><head><meta charset="utf-8">
<style>html,body{margin:0;height:100%;overflow:hidden;background:#fff}webview{position:absolute;inset:0;width:100%;height:100%}</style>
</head><body><webview id="console" partition="${EMBEDDED_BROWSER_PARTITION}" src="about:blank"></webview></body></html>`;
const HOST_URL = "data:text/html;charset=utf-8," + encodeURIComponent(HOST_HTML);
const DIALOG_PRELOAD = join(import.meta.dirname, "../preload/embeddedBrowserJavaScriptDialog.cjs");

let current: StoredManagedConsole | undefined;

export { isManagedConsoleWindow };

export function activeManagedConsole(): ManagedConsole | undefined {
  if (!current || current.window.isDestroyed() || current.guest.isDestroyed()) return undefined;
  return { window: current.window, guest: current.guest, tabId: current.tabId };
}

export function closeManagedConsole(): void {
  const item = current;
  if (!item) return;
  current = undefined;
  const windowId = item.window.isDestroyed() ? 0 : item.window.webContents.id;
  if (windowId) unregisterManagedConsoleWindow(windowId);
  try {
    item.manager.closeWindow(item.window.id);
  } catch {
    // 窗口可能已销毁；管理器清理失败不阻断应用退出/切换。
  }
  try {
    if (!item.window.isDestroyed()) item.window.destroy();
  } catch {
    // ignore
  }
  if (windowId) item.onClosed?.(windowId);
}

export function closeAllManagedConsoles(): void {
  closeManagedConsole();
}

/**
 * 复用或创建通用受管控制台窗口。`session` 只用作业主标识，让既有的
 * localSessions/租约校验看到同一归属；窗口实际由主进程持有，不依赖 React 视图。
 */
export async function ensureManagedConsole(
  manager: BrowserGuestManager,
  session: string,
  url: string,
  onClosed?: (windowId: number) => void,
): Promise<ManagedConsole> {
  if (
    current &&
    !current.window.isDestroyed() &&
    !current.guest.isDestroyed() &&
    current.session === session
  ) {
    if (current.guest.getURL() === "about:blank") {
      await current.guest.loadURL(url).catch(() => undefined);
    }
    return { window: current.window, guest: current.guest, tabId: current.tabId };
  }
  if (current) closeManagedConsole();

  const win = new BrowserWindow({
    width: 1280,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    show: true,
    title: "Rexyn Ops · 受管控制台",
    autoHideMenuBar: true,
    backgroundColor: "#ffffff",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
    },
  });
  const windowId = win.webContents.id;
  registerManagedConsoleWindow(windowId);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-attach-webview", (event, webPreferences, params) => {
    // 只允许使用内置浏览器分区；强制隔离世界与无 Node 的 guest 配置，避免
    // 任意页面继承宿主能力。
    if (params.partition !== EMBEDDED_BROWSER_PARTITION) {
      event.preventDefault();
      return;
    }
    webPreferences.preload = DIALOG_PRELOAD;
    webPreferences.contextIsolation = true;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = true;
    webPreferences.sandbox = true;
    delete (params as Record<string, unknown>)["preload"];
    delete (params as Record<string, unknown>)["nodeintegration"];
    params["nodeintegrationinsubframes"] = "true";
    params["allowpopups"] = "true";
  });

  let guest: WebContents | undefined;
  const attached = new Promise<WebContents>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("console_window_timeout")), 9000);
    win.webContents.once("did-attach-webview", (_event, attachedGuest) => {
      clearTimeout(timer);
      attachedGuest.setWindowOpenHandler(() => ({ action: "deny" }));
      resolve(attachedGuest);
    });
    win.once("closed", () => {
      clearTimeout(timer);
      reject(new Error("console_window_closed"));
    });
  });
  try {
    await win.loadURL(HOST_URL);
    guest = await attached;
  } catch (error) {
    if (!win.isDestroyed()) win.destroy();
    unregisterManagedConsoleWindow(windowId);
    throw error;
  }

  const tabId = "browser:" + randomUUID();
  const result = manager.attachGuest(tabId, guest.id, {
    windowId: win.id,
    workspaceKey: "rexyn-managed-console",
    sessionId: session,
    active: true,
    transient: true,
  });
  if (!result.ok) {
    if (!win.isDestroyed()) win.destroy();
    unregisterManagedConsoleWindow(windowId);
    throw new Error("console_attach_failed");
  }
  const managed: StoredManagedConsole = {
    window: win,
    guest,
    tabId,
    manager,
    session,
    onClosed,
  };
  current = managed;
  win.on("closed", () => {
    if (current?.window !== win) return;
    current = undefined;
    unregisterManagedConsoleWindow(windowId);
    try {
      manager.closeWindow(win.id);
    } catch {
      // ignore
    }
    onClosed?.(windowId);
  });
  await guest.loadURL(url).catch(() => undefined);
  return { window: win, guest, tabId };
}

