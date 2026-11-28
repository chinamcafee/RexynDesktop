import { app, ipcMain, net, shell } from "electron";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Rexyn desktop sign-in and the `rexyn://` deep link.
 *
 * Design rule (DevDocs 21/08 §4): the desktop never holds a token. It asks the
 * Bridge to start a PKCE flow, opens the system browser, and forwards the
 * callback URL back to the Bridge, which validates the state and exchanges the
 * code. That keeps exactly one process able to rotate the refresh token — the
 * process that stays alive when this window closes.
 */

const REXYN_SCHEME = "rexyn";
const REXYN_HOST = "oauth";
const REXYN_PATH = "/callback";
const AUTH_CHANNEL_START = "rexyn:auth:start";
const AUTH_CHANNEL_LOGOUT = "rexyn:auth:logout";
const AUTH_CHANNEL_STATUS = "rexyn:auth:status";

interface RexynLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
}

const noopLogger: RexynLogger = { info: () => {}, warn: () => {} };

/** True only for `rexyn://oauth/callback?...`, with no trick variation. */
export function isRexynAuthCallback(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== `${REXYN_SCHEME}:`) return false;
  // `rexyn://oauth/callback` parses host=oauth, pathname=/callback.
  if (url.hostname !== REXYN_HOST) return false;
  if (url.pathname !== REXYN_PATH) return false;
  if (url.username !== "" || url.password !== "" || url.port !== "") return false;
  return true;
}

/** Registers this build as a handler for `rexyn://`. Safe to call repeatedly. */
export function registerRexynProtocol(logger: RexynLogger = noopLogger): void {
  const scriptPath = process.argv[1];
  if (process.defaultApp && scriptPath) {
    // Dev mode: Electron needs the script path so the OS can relaunch us.
    if (!app.setAsDefaultProtocolClient(REXYN_SCHEME, process.execPath, [scriptPath])) {
      logger.warn("[rexyn-auth] 注册 rexyn 协议失败（dev）");
    }
    return;
  }
  if (!app.setAsDefaultProtocolClient(REXYN_SCHEME)) {
    logger.warn("[rexyn-auth] 注册 rexyn 协议失败");
  }
}

/**
 * Finds the Bridge's loopback token.
 *
 * The token is a 0600 file owned by the same user; reading it is the whole
 * authentication story between the two processes. Candidates are checked in
 * order so both a repo-local bridge and an installed one work.
 */
export function resolveBridgeToken(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = env["REXYN_BRIDGE_TOKEN"]?.trim();
  if (explicit) return explicit;

  const dataDir = env["REXYN_BRIDGE_DATA_DIR"]?.trim();
  const candidates = [
    dataDir ? join(dataDir, "bridge.token") : null,
    // 本机 Bridge 的默认数据目录（Bridge supervisor 也用它启动）。
    join(homedir(), ".RexynDesktop", "bridge", "bridge.token"),
    join(process.cwd(), "data", "bridge.token"),
    join(homedir(), ".rexyn", "bridge", "bridge.token"),
    join(homedir(), "Library", "Application Support", "RexynBridge", "bridge.token"),
  ].filter((value): value is string => Boolean(value));

  for (const path of candidates) {
    try {
      if (!existsSync(path)) continue;
      const token = readFileSync(path, "utf8").trim();
      if (token.length >= 32) return token;
    } catch {
      // A permission error on one candidate should not block the others.
    }
  }
  return null;
}

function bridgeOrigin(env: NodeJS.ProcessEnv = process.env): string {
  return (env["REXYN_BRIDGE_URL"]?.trim() || "http://127.0.0.1:8787").replace(/\/+$/, "");
}

async function bridgeRequest<T>(
  path: string,
  init: { method: "GET" | "POST"; body?: unknown } = { method: "GET" },
): Promise<T> {
  const token = resolveBridgeToken();
  if (!token) {
    throw new Error("未找到本机 Bridge 令牌：请先启动 rexyn-bridge");
  }
  const headers: Record<string, string> = { Accept: "application/json" };
  if (init.method !== "GET") headers["Content-Type"] = "application/json";
  headers["X-Rexyn-Local-Token"] = token;

  const response = await net.fetch(`${bridgeOrigin()}${path}`, {
    method: init.method,
    headers,
    body: init.method === "GET" ? undefined : JSON.stringify(init.body ?? {}),
  });
  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    // Leave parsed null; the status code still tells the caller what happened.
  }
  if (response.status < 200 || response.status >= 300) {
    const detail =
      parsed && typeof parsed === "object" && "message" in parsed
        ? String((parsed as { message?: unknown }).message ?? "")
        : text.slice(0, 200);
    throw new Error(detail || `Bridge 返回 ${response.status}`);
  }
  return (parsed ?? {}) as T;
}

export interface RexynAuthResult {
  ok: boolean;
  email?: string;
  team?: string;
  deviceId?: string;
  serverUrl?: string;
  error?: string;
}

/**
 * Forwards the deep link to the Bridge, which owns state validation and the code
 * exchange. The renderer is not involved: a web page must not decide whether a
 * login succeeded.
 */
export async function handleRexynAuthCallback(
  raw: string,
  logger: RexynLogger = noopLogger,
): Promise<RexynAuthResult> {
  if (!isRexynAuthCallback(raw)) {
    return { ok: false, error: "回调地址格式不合法" };
  }
  try {
    const result = await bridgeRequest<RexynAuthResult>("/local/auth/callback", {
      method: "POST",
      body: { url: raw },
    });
    logger.info("[rexyn-auth] 登录回调已交由 Bridge 处理", {
      email: result.email,
      team: result.team,
    });
    // Spread first: the Bridge already answers with `ok`, and the explicit
    // literal afterwards would silently override a failure.
    return { ...result, ok: result.ok ?? true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn("[rexyn-auth] 登录回调失败", { error: message });
    return { ok: false, error: message };
  }
}

/** Starts a login: asks the Bridge for a PKCE challenge, then opens the browser. */
export async function startRexynLogin(options: {
  serverUrl?: string;
  deviceName?: string;
} = {}): Promise<{ ok: boolean; authorizeUrl?: string; error?: string }> {
  try {
    const started = await bridgeRequest<{ authorizeUrl: string }>("/local/auth/login/start", {
      method: "POST",
      body: {
        serverUrl: options.serverUrl ?? process.env["REXYN_SERVER_URL"],
        deviceName: options.deviceName ?? app.getName(),
      },
    });
    await shell.openExternal(started.authorizeUrl);
    return { ok: true, authorizeUrl: started.authorizeUrl };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export interface RexynSessionState {
  loggedIn: boolean;
  deviceId?: string;
  email?: string;
  team?: string;
  serverUrl?: string;
}

/** Reads the Bridge's session state. Tokens never cross this boundary. */
export async function fetchRexynSession(): Promise<RexynSessionState> {
  try {
    return await bridgeRequest<RexynSessionState>("/local/session");
  } catch {
    return { loggedIn: false };
  }
}

/** Registers the IPC surface the console window uses. */
export function registerRexynAuthIpc(): void {
  ipcMain.handle(AUTH_CHANNEL_START, async (_event, raw: unknown) => {
    const input = (raw ?? {}) as { serverUrl?: unknown; deviceName?: unknown };
    return startRexynLogin({
      serverUrl: typeof input.serverUrl === "string" ? input.serverUrl : undefined,
      deviceName: typeof input.deviceName === "string" ? input.deviceName : undefined,
    });
  });
  ipcMain.handle(AUTH_CHANNEL_STATUS, async () => fetchRexynSession());
  ipcMain.handle(AUTH_CHANNEL_LOGOUT, async () => {
    try {
      await bridgeRequest("/local/auth/logout", { method: "POST" });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
}
