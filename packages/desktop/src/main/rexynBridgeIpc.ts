import { app, session, BrowserWindow, dialog, ipcMain, net, shell } from "electron";
import fs from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import {
  type RexynBridgeSupervisor,
  resolveBridgeDataDir,
  resolveBridgeOrigin,
} from "./rexynBridgeSupervisor.js";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { resolveBridgeToken } from "./desktopRexynAuth.js";
import { mainProcessOnly } from "./consoleWorkflows.js";
import type { RexynConsoleOpenPayload, captureConsoleCheck } from "./rexynConsoleExecutor.js";
import {
  readPrepackagedSkillsStatus,
  restorePrepackagedSkills,
  type PrepackagedSkillsResult,
} from "./prepackagedSkills.js";

const CONSOLE_CHANNEL = "rexyn:console:request";
const OPEN_OPS_CHANNEL = "rexyn:open-ops";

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

let registeredWindow: ((id: number, url: string) => boolean) | undefined;

export function registerRexynBridgeIpc(
  supervisor: RexynBridgeSupervisor,
  isMainApplicationWindow: (id: number) => boolean,
  rendererFile: string,
  drainPendingConsoleOpens: (owner: number, sessionId?: unknown) => RexynConsoleOpenPayload[],
  captureCheck: (owner: BrowserWindow) => ReturnType<typeof captureConsoleCheck>,
): void {
  if (registeredWindow) return;
  // Use the same lifecycle registry and load target as the actual workspace.
  // The URL alone cannot distinguish two different windows or web contents.
  const devServer = app.isPackaged ? undefined : process.env["ELECTRON_RENDERER_URL"];
  const trusted = (id: number, url: string) =>
    isMainApplicationWindow(id) && isMainWindowURL(url, rendererFile, devServer);
  registeredWindow = trusted;
  // 渲染层挂载后主动取一次：窗口刚起时广播可能早于 React 的监听。
  ipcMain.handle("rexyn:console:drain", (event, sessionId: unknown) =>
    event.senderFrame === event.sender.mainFrame &&
    event.sender.session === session.defaultSession &&
    trusted(event.sender.id, event.sender.getURL())
      ? drainPendingConsoleOpens(event.sender.id, sessionId)
      : [],
  );
  ipcMain.handle(CONSOLE_CHANNEL, async (event, raw: unknown) => {
    const request = parseConsoleRequest(raw);
    if ("error" in request) {
      return { status: 0, body: "", error: request.error };
    }
    const origin = resolveBridgeOrigin();
    const url = `${origin}${request.path}`;
    let route: string;
    try {
      route = decodeURIComponent(request.path.split("?")[0] ?? "");
    } catch {
      return { status: 400, body: "" };
    }
    if (mainProcessOnly(request.path)) return { status: 403, body: "" };
    const access =
      route === "/api/cloud/compute/approve/decide" ||
      route === "/local/kubeconfig/toggle" ||
      (route.startsWith("/api/v2/") && route.includes("/access/"));
    if (
      access &&
      (!BrowserWindow.fromWebContents(event.sender) ||
        event.sender.session !== session.defaultSession ||
        event.senderFrame !== event.sender.mainFrame ||
        !trusted(event.sender.id, event.sender.getURL()) ||
        process.env["REXYN_BRIDGE_URL"]?.trim())
    ) {
      return { status: 403, body: JSON.stringify({ error: { code: "desktop_required" } }) };
    }
    if (route === "/api/v2/access/workspace/worker") {
      const parent = BrowserWindow.fromWebContents(event.sender);
      if (
        !parent ||
        request.method !== "POST" ||
        request.path !== route ||
        Object.keys(request.body ?? {}).length
      ) {
        return { status: 403, body: "" };
      }
      const choice = await dialog.showOpenDialog(parent, {
        title: "选择已获授权的独立执行器客户端配置",
        filters: [{ name: "客户端配置", extensions: ["json"] }],
        properties: ["openFile", "dontAddToRecent"],
      });
      if (
        choice.canceled ||
        !choice.filePaths[0] ||
        parent.isDestroyed() ||
        event.sender.isDestroyed() ||
        !trusted(event.sender.id, event.sender.getURL())
      ) {
        return {
          status: 409,
          body: JSON.stringify({ error: { code: "cancelled", message: "未登记执行器" } }),
        };
      }
      request.body = { profilePath: choice.filePaths[0] };
    }
    const diagnostic = route === "/api/v2/access/workspace/identity-check";
    const parent = diagnostic ? BrowserWindow.fromWebContents(event.sender) : null;
    const frame = event.senderFrame;
    const service = diagnostic ? supervisor.status() : undefined;
    const pid = service?.mode === "managed" && service.running ? service.pid : undefined;
    if (diagnostic && (!parent || !pid || request.path !== route || request.method !== "POST"))
      return { status: 403, body: "" };
    const captured = parent ? captureCheck(parent) : undefined;
    const live = () =>
      !!parent &&
      !!pid &&
      !parent.isDestroyed() &&
      !event.sender.isDestroyed() &&
      event.sender.mainFrame === frame &&
      parent.webContents === event.sender &&
      trusted(event.sender.id, event.sender.getURL()) &&
      supervisor.status().pid === pid &&
      supervisor.status().running;
    const controller = new AbortController();
    // 机器探活先核对实例（最多 8 秒），再执行只读 SSH（最多 15 秒），保留读取失败报告的时间。
    const slowPost = request.method === "POST" && (access || route === "/api/machines/probe");
    // 退役预览和批准前都需要在同一身份下完成逐项云端回读。
    const retirement =
      request.method === "POST" &&
      (route === "/api/v2/access/workspace/retirements" ||
        route === "/api/v2/access/workspace/retirements/decide");
    const timeout = retirement
      ? 95_000
      : route === "/api/v2/access/workspace/recovery/decide"
        ? 90_000
        : slowPost
          ? 30_000
          : 15_000;
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const headers: Record<string, string> = { Accept: "application/json" };
      if (request.method !== "GET") headers["Content-Type"] = "application/json";
      // Same discovery order as the auth flow: env, then the bridge data dir,
      // then the two conventional install locations. Without this fallback the
      // page can only talk to the Bridge if the launcher exported a token.
      const token = resolveBridgeToken();
      if (token) headers["Authorization"] = `Bearer ${token}`;
      const wire = request.method !== "GET" ? JSON.stringify(request.body ?? {}) : undefined;
      if (access) {
        const proof = supervisor.sign(request.method, request.path, wire);
        if (!proof)
          return { status: 403, body: JSON.stringify({ error: { code: "desktop_required" } }) };
        headers["X-Rexyn-Access"] = proof;
      }
      const response = await net.fetch(url, {
        redirect: "error",
        method: request.method,
        headers,
        body: wire,
        signal: controller.signal,
      });
      const body = await response.text();
      if (Buffer.byteLength(body, "utf8") > MAX_RESPONSE_BYTES) {
        return { status: 0, body: "", error: "Bridge response exceeds 2 MiB" };
      }
      if (diagnostic) {
        if (!response.ok) return { status: response.status, body: "" };
        if (!captured || !live()) return { status: 409, body: "" };
        const source = JSON.parse(body);
        const vendor = (request.body as { vendor?: string })?.vendor;
        if (!vendor || vendor !== source?.vendor) return { status: 409, body: "" };
        const account =
          typeof source.targetAccount === "string" && source.targetAccount.length <= 128
            ? source.targetAccount
            : "";
        const {
          page,
          login,
          account: owner,
          operator,
          focus,
        } = await captured.check(vendor, account, live);
        if (!live() || controller.signal.aborted) return { status: 409, body: "" };
        // Only enumerated values and counts may leave the main process.
        const checked = Date.parse(source.checkedAt);
        const state = (v: unknown) =>
          typeof v === "string" &&
          [
            "verified",
            "permission_denied",
            "credential_unavailable",
            "role_mismatch",
            "principal_changed",
            "unsupported",
            "sdk_unavailable",
            "inventory_incomplete",
          ].includes(v)
            ? v
            : "unknown";
        const permission = state(source.permission);
        const count = source.policyCount;
        const policyCount =
          permission === "verified" && Number.isSafeInteger(count) && count >= 0 && count <= 512
            ? count
            : undefined;
        return {
          status: 200,
          body: JSON.stringify({
            role: state(source.role),
            permission,
            policyCount,
            checkedAt: Number.isFinite(checked) ? new Date(checked).toISOString() : undefined,
            browser: { page, login, account: owner, operator, focus },
          }),
        };
      }
      if (access && request.path === "/api/v2/access/capabilities" && response.ok) {
        const runtime = await availableClients();
        return {
          status: 200,
          body: JSON.stringify({ ...JSON.parse(body), desktopClients: runtime }),
        };
      }
      if (
        access &&
        response.ok &&
        (decodeURIComponent(request.path.split("?")[0] ?? "").endsWith("/launch") ||
          body.includes('"browserProof"'))
      ) {
        try {
          const receipt = JSON.parse(body);
          if (!request.path.endsWith("/bindings/" + receipt.bindingId + "/launch"))
            throw Error("invalid_launch");
          const bindingPath = request.path.slice(0, -7);
          const verify = async () => {
            const signed = supervisor.sign("GET", bindingPath);
            if (!signed || !token) return false;
            const res = await net.fetch(origin + bindingPath, {
              redirect: "error",
              headers: { Authorization: "Bearer " + token, "X-Rexyn-Access": signed },
              signal: AbortSignal.timeout(2500),
            });
            if (!res.ok) {
              await res.body?.cancel();
              return false;
            }
            const b = (await res.json()) as { bindingId?: string; launched?: boolean };
            return b.bindingId === receipt.bindingId && b.launched === true;
          };
          const detach = async () => {
            const uri = bindingPath + "/detach";
            const payload = JSON.stringify({
              requestId: randomUUID(),
              confirm: true,
              generation: receipt.generation,
              expectedVersion: receipt.bindingVersion,
            });
            const signed = supervisor.sign("POST", uri, payload);
            if (!signed || !token) return;
            const res = await net.fetch(origin + uri, {
              redirect: "error",
              method: "POST",
              headers: {
                Authorization: "Bearer " + token,
                "X-Rexyn-Access": signed,
                "Content-Type": "application/json",
              },
              body: payload,
              signal: AbortSignal.timeout(2500),
            });
            await res.body?.cancel();
          };
          await launchAccessClient(receipt, verify, detach);
          return { status: 200, body: '{"launched":true}' };
        } catch {
          return {
            status: 409,
            body: JSON.stringify({
              error: { code: "launch_failed", nextStep: "检查受控客户端是否可用，或使用只读检查" },
            }),
          };
        }
      }
      return { status: response.status, body };
    } catch (error) {
      if (diagnostic) return { status: 0, body: "", error: "identity_check_unavailable" };
      return { status: 0, body: "", error: error instanceof Error ? error.message : String(error) };
    } finally {
      captured?.dispose();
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
  if (
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.includes("..") ||
    path.includes("\\")
  ) {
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
    (win) => !win.isDestroyed() && registeredWindow?.(win.webContents.id, win.webContents.getURL()),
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
function isMainWindowURL(raw: string, rendererFile: string, devServer?: string): boolean {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    url.search = "";
    url.hash = "";
    if (!devServer) return url.href === pathToFileURL(rendererFile).href;
    const expected = new URL(devServer);
    expected.search = "";
    expected.hash = "";
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      url.href === expected.href
    );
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
  ipcMain.handle("rexyn:prepackaged-skills:status", () =>
    readPrepackagedSkillsStatus(paths.statePath),
  );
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
  ipcMain.handle("rexyn:debug-log:append", async (event, payload: unknown) => {
    if (
      event.senderFrame !== event.sender.mainFrame ||
      event.sender.session !== session.defaultSession ||
      !registeredWindow?.(event.sender.id, event.sender.getURL())
    )
      return { ok: false, reason: "untrusted" };

    try {
      const { appendRendererDebugEntries } = await import("./desktopSessionDebugLog.js");
      return await appendRendererDebugEntries(options, (payload ?? {}) as Record<string, unknown>);
    } catch {
      return { ok: false, reason: "journal_unavailable" };
    }
  });
}

const accessWindows = new WeakSet<BrowserWindow>();
export function isAccessWindow(win: BrowserWindow) {
  return accessWindows.has(win);
}
const macApps = {
  terminal: "/System/Applications/Utilities/Terminal.app",
  ide: "/Applications/Visual Studio Code.app",
  database: "/Applications/DBeaver.app",
};
async function availableClients() {
  const kinds = ["browser"];
  if (process.platform === "darwin") {
    for (const [kind, location] of Object.entries(macApps)) {
      const stat = await fs.promises.lstat(location).catch(() => undefined);
      if (stat?.isDirectory()) kinds.push(kind);
    }
  }
  return kinds;
}

// 只接受受管 Bridge 的绑定回执。渲染器不能提供命令、路径、端口或目标网址。
async function launchAccessClient(
  input: {
    leaseId: string;
    bindingId: string;
    browserProof?: string;
    configHash?: string;
    port: number;
    kind: string;
    protocol: string;
    expiresAt: string;
  },
  verify: () => Promise<boolean>,
  detach: () => Promise<void>,
) {
  if (
    !/^bind_[a-z0-9]+$/.test(input.bindingId) ||
    !/^lease_[a-z0-9]+$/.test(input.leaseId) ||
    !Number.isInteger(input.port) ||
    input.port < 1024 ||
    input.port > 65535 ||
    !(Date.parse(input.expiresAt) > Date.now())
  )
    throw Error("invalid lease");
  if (!(await availableClients()).includes(input.kind) || !(await verify()))
    throw Error("unavailable");
  const endpoint = "http://127.0.0.1:" + input.port;
  if (input.kind === "browser") {
    const proof = input.browserProof;
    if (!proof || !/^[a-zA-Z0-9]{32,128}$/.test(proof)) throw Error("invalid proof");
    const win = new BrowserWindow({
      width: 1060,
      height: 760,
      show: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        partition: "access-" + randomUUID(),
        devTools: false,
      },
    });
    accessWindows.add(win);
    const allowed = (url: string) => {
      try {
        const u = new URL(url);
        return (
          !u.username &&
          !u.password &&
          (u.origin === endpoint || u.origin === endpoint.replace("http:", "ws:"))
        );
      } catch {
        return false;
      }
    };
    const isolated = win.webContents.session;
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event, url) => {
      if (!allowed(url)) event.preventDefault();
    });
    isolated.on("will-download", (event) => event.preventDefault());
    isolated.setPermissionRequestHandler((_, __, callback) => callback(false));
    isolated.setPermissionCheckHandler(() => false);
    isolated.webRequest.onBeforeRequest((details, callback) =>
      callback({ cancel: !allowed(details.url) }),
    );
    isolated.webRequest.onBeforeSendHeaders((details, callback) => {
      if (!allowed(details.url) || Date.now() >= Date.parse(input.expiresAt)) {
        callback({ cancel: true });
        return;
      }
      const headers = details.requestHeaders;
      for (const k of Object.keys(headers)) {
        if (k.toLowerCase().startsWith("x-rexyn-")) delete headers[k];
      }
      headers["X-Rexyn-Browser"] = proof;
      callback({ requestHeaders: headers });
    });
    let closed = false;
    const destroy = () => {
      if (!win.isDestroyed()) win.destroy();
    };
    const timer = setTimeout(destroy, Math.max(0, Date.parse(input.expiresAt) - Date.now()));
    let checking = false;
    const monitor = setInterval(async () => {
      if (checking || closed) return;
      checking = true;
      try {
        if (!(await verify())) destroy();
      } catch {
        destroy();
      } finally {
        checking = false;
      }
    }, 1500);
    win.on("closed", () => {
      closed = true;
      clearTimeout(timer);
      clearInterval(monitor);
      isolated.webRequest.onBeforeSendHeaders(null);
      void isolated.closeAllConnections().catch(() => undefined);
      void isolated.clearStorageData().catch(() => undefined);
      void detach().catch(() => undefined);
    });
    try {
      await win.loadURL(endpoint);
      if (closed || !(await verify())) throw Error("revoked");
      win.showInactive();
    } catch (e) {
      destroy();
      throw e;
    }
    return;
  }
  if (process.platform !== "darwin") throw Error("unsupported");
  const open = promisify(execFile);
  if (input.kind === "database") {
    if (input.protocol !== "mysql" && input.protocol !== "postgres") throw Error("unsupported");
    const driver = input.protocol === "mysql" ? "mysql" : "postgresql";
    await open("/usr/bin/open", [
      "-na",
      macApps.database,
      "--args",
      "-con",
      "driver=" + driver + "|host=127.0.0.1|port=" + input.port + "|savePassword=false",
    ]);
    return;
  }
  if (input.protocol !== "kubernetes") throw Error("unsupported");
  const config = path.resolve(
    resolveBridgeDataDir(),
    "access",
    "clients",
    input.bindingId + ".yaml",
  );
  const info = await fs.promises.lstat(config);
  if (
    !info.isFile() ||
    info.size > 1048576 ||
    (info.mode & 0o077) !== 0 ||
    createHash("sha256")
      .update(await fs.promises.readFile(config))
      .digest("hex") !== input.configHash
  )
    throw Error("invalid material");
  if (input.kind === "ide") {
    await open("/usr/bin/open", [
      "-na",
      macApps.ide,
      "--env",
      "KUBECONFIG=" + config,
      "--args",
      "--new-window",
    ]);
    return;
  }
  if (input.kind !== "terminal") throw Error("unsupported");
  const cmd = config + "." + randomUUID() + ".command";
  const safe = "'" + config.replaceAll("'", "'\\''") + "'";
  await fs.promises.writeFile(
    cmd,
    "#!/bin/sh\nexport KUBECONFIG=" + safe + "\nexec /bin/zsh -f\n",
    {
      mode: 0o700,
      flag: "wx",
    },
  );
  try {
    await open("/usr/bin/open", ["-a", macApps.terminal, cmd]);
  } finally {
    setTimeout(() => void fs.promises.unlink(cmd).catch(() => undefined), 15000).unref();
  }
}
