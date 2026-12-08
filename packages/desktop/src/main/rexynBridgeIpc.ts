import { BrowserWindow, ipcMain, net, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { resolveBridgeToken } from "./desktopRexynAuth.js";
import { drainPendingConsoleOpens } from "./rexynConsoleExecutor.js";
import {
  readPrepackagedSkillsStatus,
  restorePrepackagedSkills,
  type PrepackagedSkillsResult,
} from "./prepackagedSkills.js";

const CONSOLE_CHANNEL = "rexyn:console:request";
const OPEN_OPS_CHANNEL = "rexyn:open-ops";
const DEFAULT_BRIDGE_ORIGIN = "http://127.0.0.1:8787";
const MAX_RESPONSE_BYTES = 2 << 20;

/**
 * Loopback Bridge proxy for the RexynOps page in the main window.
 *
 * The renderer never holds the Bridge token and cannot open arbitrary URLs: this
 * handler only forwards paths under /healthz, /api/, /v1/ and /local/, and it
 * attaches the token after discovery. Every RexynOps panel (including the vault,
 * knowledge and handoff panels that used to live in a separate window) goes
 * through here.
 */
interface ConsoleRequest {
  path: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
}

let ipcRegistered = false;

export function registerRexynBridgeIpc(): void {
  if (ipcRegistered) return;
  ipcRegistered = true;
  // 渲染层挂载后主动取一次：窗口刚起时广播可能早于 React 的监听。
  ipcMain.handle("rexyn:console:drain", () => drainPendingConsoleOpens());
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
      // Same discovery order as the auth flow: env, then the bridge data dir,
      // then the two conventional install locations. Without this fallback the
      // page can only talk to the Bridge if the launcher exported a token.
      const token = resolveBridgeToken();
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
  const method =
    input["method"] === "POST" ||
    input["method"] === "PUT" ||
    input["method"] === "PATCH" ||
    input["method"] === "DELETE"
      ? input["method"]
      : "GET";
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("..") || path.includes("\\")) {
    return { error: "invalid Bridge path" };
  }
  // `/local/` covers the device-local surface: project vault, server session,
  // knowledge proxy and cross-device handoff. All of it is token-guarded on the
  // Bridge side; this list is about blast radius, not authentication.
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

/**
 * Brings the main window forward and asks its renderer to switch to RexynOps.
 *
 * There is no separate console window any more: vault, knowledge and handoff are
 * tabs on the project's ops page, so the menu only has to move focus and send one
 * event the renderer already listens for.
 */
export function openRexynOpsView(): void {
  const target = BrowserWindow.getAllWindows().find(
    (win) => !win.isDestroyed() && isMainWindowURL(win.webContents.getURL()),
  );
  if (!target) return;
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
  target.webContents.send(OPEN_OPS_CHANNEL);
}

/**
 * Dev loads the Vite root (`http://localhost:5174/`), production loads
 * `.../renderer/index.html`. Matching only the production shape would make the
 * menu do nothing in dev — which is exactly the bug this function replaces.
 */
function isMainWindowURL(raw: string): boolean {
  if (!raw) return false;
  if (raw.includes("/renderer/index.html")) return true;
  try {
    const url = new URL(raw);
    if (url.protocol === "file:") return url.pathname.endsWith("/index.html");
    const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    return loopback && (url.pathname === "/" || url.pathname === "/index.html");
  } catch {
    return false;
  }
}

/**
 * 设置页「恢复预装技能」的桥。
 *
 * 安装器本身在启动时跑过一次；这里只提供两个动作：查状态（有哪些被移除）、
 * 恢复（清空移除记录后重装）。渲染层拿不到文件系统，也不该知道路径。
 */
export function registerPrepackagedSkillsIpc(paths: {
  packRoot: string | null;
  statePath: string;
}): void {
  ipcMain.handle("rexyn:prepackaged-skills:status", () => readPrepackagedSkillsStatus(paths.statePath));
  ipcMain.handle(
    "rexyn:prepackaged-skills:restore",
    async (): Promise<{ result: PrepackagedSkillsResult; removed: string[] }> => {
      const result = await restorePrepackagedSkills({
        packRoot: paths.packRoot,
        statePath: paths.statePath,
      });
      const status = await readPrepackagedSkillsStatus(paths.statePath);
      return { result, removed: status.removed };
    },
  );
}

let shellIpcRegistered = false;

/**
 * 在系统文件管理器中定位一个文件或目录。
 *
 * 凭据保险箱的「打开目录」需要它：渲染层拿不到文件系统，也不该为了一次
 * reveal 去开一个新窗口。只接受绝对路径，且不做任何递归或参数透传。
 */
export function registerRexynShellIpc(): void {
  if (shellIpcRegistered) return;
  shellIpcRegistered = true;
  ipcMain.handle("rexyn:shell:reveal", async (_event, target: unknown) => {
    const raw = typeof target === "string" ? target.trim() : "";
    if (!raw || !path.isAbsolute(raw)) {
      return { ok: false, error: "需要一个绝对路径" };
    }
    try {
      // 目录 → 直接打开；文件 → 在父目录里高亮。
      // 文件不在时退到父目录：外部引用（bridge/credentials/...）会随版本迁移失效，
      // 此时"打开所在目录"比"报错什么都不发生"有用。
      if (!fs.existsSync(raw)) {
        const parent = path.dirname(raw);
        if (fs.existsSync(parent)) {
          const failure = await shell.openPath(parent);
          return failure ? { ok: false, error: failure } : { ok: true, revealed: "parent" };
        }
        return { ok: false, error: "文件所在目录不存在" };
      }
      if (fs.statSync(raw).isDirectory()) {
        const failure = await shell.openPath(raw);
        return failure ? { ok: false, error: failure } : { ok: true };
      }
      shell.showItemInFolder(raw);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
}

let bridgeSupervisorIpcRegistered = false;

/**
 * Bridge 生命周期 IPC。Agent 或设置页可以主动重启 Bridge，
 * 不需要用户回到终端 Ctrl-C。
 */
export function registerRexynBridgeSupervisorIpc(supervisor: {
  status(): unknown;
  restart(reason?: string): Promise<unknown>;
}): void {
  if (bridgeSupervisorIpcRegistered) return;
  bridgeSupervisorIpcRegistered = true;
  ipcMain.handle("rexyn:bridge:status", () => supervisor.status());
  ipcMain.handle("rexyn:bridge:restart", async (_event, reason: unknown) => {
    const why = typeof reason === "string" && reason.trim() ? reason.trim() : "ipc";
    return await supervisor.restart(why);
  });
}

let debugLogIpcRegistered = false;

/**
 * 日志调试模式的写入通道。
 *
 * 渲染层拿不到文件系统，只把"已经排好版的一段 Markdown + 结构化条目"交过来；
 * 开关判断、目录创建、去重与落盘都在主进程做。
 */
export function registerRexynDebugLogIpc(options: {
  rexynRoot: string;
  settingsFile: string;
}): void {
  if (debugLogIpcRegistered) return;
  debugLogIpcRegistered = true;
  ipcMain.handle("rexyn:debug-log:append", async (_event, payload: unknown) => {
    try {
      const { appendRendererDebugEntries } = await import("./desktopSessionDebugLog.js");
      return await appendRendererDebugEntries(options, (payload ?? {}) as Record<string, unknown>);
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  });
}
