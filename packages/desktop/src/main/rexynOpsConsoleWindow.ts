import { BrowserWindow, app, ipcMain, net } from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const CONSOLE_CHANNEL = "rexyn:console:request";
const CONSOLE_HTML = "rexyn-console.html";
const DEFAULT_BRIDGE_ORIGIN = "http://127.0.0.1:8787";
const MAX_RESPONSE_BYTES = 2 << 20;

/**
 * Only the local console shell may be loaded into the operator window. The
 * page has no remote navigation: API access is proxied by main.
 */
export function isAllowedRexynConsoleURL(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.username !== "" || url.password !== "") return false;
    if (url.protocol === "file:") {
      return url.pathname.endsWith(`/${CONSOLE_HTML}`) || url.pathname.endsWith(CONSOLE_HTML);
    }
    return (
      url.protocol === "http:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost") &&
      url.port === "5174" &&
      url.pathname === `/${CONSOLE_HTML}`
    );
  } catch {
    return false;
  }
}

interface ConsoleRequest {
  path: string;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
}

let ipcRegistered = false;

export function registerRexynConsoleIpc(): void {
  if (ipcRegistered) return;
  ipcRegistered = true;
  ipcMain.handle(CONSOLE_CHANNEL, async (_event, raw: unknown) => {
    const request = parseConsoleRequest(raw);
    if ("error" in request) {
      return { status: 0, body: "", error: request.error };
    }
    const origin = (process.env["REXYN_BRIDGE_URL"] || DEFAULT_BRIDGE_ORIGIN).replace(/\/+$/, "");
    const url = `${origin}${request.path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const headers: Record<string, string> = { Accept: "application/json" };
      if (request.method !== "GET") headers["Content-Type"] = "application/json";
      const token = process.env["REXYN_BRIDGE_TOKEN"];
      if (token) headers["Authorization"] = `Bearer ${token}`;
      const response = await net.fetch(url, {
        method: request.method,
        headers,
        body: request.method !== "GET" ? JSON.stringify(request.body ?? {}) : undefined,
        signal: controller.signal,
      });
      const body = await response.text();
      if (Buffer.byteLength(body, "utf8") > MAX_RESPONSE_BYTES) {
        return { status: 0, body: "", error: "Bridge response exceeds 2 MiB" };
      }
      return { status: response.status, body };
    } catch (error) {
      return { status: 0, body: "", error: error instanceof Error ? error.message : String(error) };
    } finally {
      clearTimeout(timer);
    }
  });
}

function parseConsoleRequest(raw: unknown): ConsoleRequest | { error: string } {
  if (!raw || typeof raw !== "object") return { error: "request must be an object" };
  const input = raw as Record<string, unknown>;
  const path = typeof input["path"] === "string" ? input["path"] : "";
  const method = input["method"] === "POST" || input["method"] === "PATCH" || input["method"] === "DELETE"
    ? input["method"]
    : "GET";
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("..") || path.includes("\\")) {
    return { error: "invalid Bridge path" };
  }
  // `/local/` covers the device-local surface: project vault, server session and
  // knowledge proxy. All of it is token-guarded on the Bridge side; this list is
  // about blast radius, not authentication.
  if (
    !(
      path === "/healthz" ||
      path.startsWith("/api/") ||
      path.startsWith("/v1/") ||
      path.startsWith("/local/")
    )
  ) {
    return { error: "Bridge path is not allowed" };
  }
  return { path, method, body: input["body"] };
}

function errorPage(message: string): string {
  const safe = message.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char] ?? char);
  return `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>RexynOps 控制台</title><style>body{font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#0b1220;color:#e5edf7;padding:48px}h1{font-size:20px}code{color:#67e8f9}p{color:#9fb0c7}</style><h1>RexynOps 控制台未连接</h1><p>${safe}</p><p>请先启动 <code>rexyn-bridge</code>，然后关闭此窗口重新打开。</p></body></html>`)}`;
}

/**
 * Focuses the existing ZCode workbench and asks its renderer to switch to the
 * integrated RexynOps view. The standalone console remains a fallback when no
 * workbench window exists.
 */
export function openRexynOpsWorkbench(): void {
  const windows = BrowserWindow.getAllWindows().filter(
    (win) => !win.isDestroyed() && win.webContents.getURL().includes("/renderer/index.html"),
  );
  const target = windows[0];
  if (!target) {
    openRexynOpsConsoleWindow();
    return;
  }
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
  target.webContents.send("rexyn:navigate", "rexyn");
}

let consoleWindow: BrowserWindow | null = null;

/**
 * Opens the native RexynOps console. The renderer is a local, sandboxed React
 * page; all Bridge access goes through the preload/main allowlist.
 */
export function openRexynOpsConsoleWindow(parent?: BrowserWindow | null): BrowserWindow {
  registerRexynConsoleIpc();
  if (consoleWindow && !consoleWindow.isDestroyed()) {
    if (consoleWindow.isMinimized()) consoleWindow.restore();
    consoleWindow.show();
    consoleWindow.focus();
    return consoleWindow;
  }
  consoleWindow = new BrowserWindow({
    ...(parent && !parent.isDestroyed() ? { parent } : {}),
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    title: "RexynOps 控制台",
    backgroundColor: "#0b1220",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/rexynConsole.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  const win = consoleWindow;
  win.once("ready-to-show", () => win.show());
  win.on("closed", () => {
    if (consoleWindow === win) consoleWindow = null;
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    void win.loadURL(errorPage(`加载失败 (${errorCode}): ${errorDescription} ${validatedURL}`));
  });
  const devServer = process.env["ELECTRON_RENDERER_URL"];
  const target = !app.isPackaged && devServer
    ? `${devServer.replace(/\/+$/, "")}/${CONSOLE_HTML}`
    : pathToFileURL(join(import.meta.dirname, "../renderer", CONSOLE_HTML)).toString();
  if (!isAllowedRexynConsoleURL(target)) {
    void win.loadURL(errorPage("控制台资源路径未通过白名单校验"));
    return win;
  }
  void win.loadURL(target).catch((error: unknown) => {
    void win.loadURL(errorPage(error instanceof Error ? error.message : String(error)));
  });
  return win;
}
