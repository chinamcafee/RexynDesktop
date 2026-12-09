/**
 * RexynDesktop 内置电脑控制引擎（RexynDesktop-CUA）的 macOS 权限查询与授权辅助。
 *
 * 产品定位：cua-driver 是 RexynDesktop 的内置组件，不是独立产品。对外只有一个主体：
 * **RexynDesktop**。用户在「系统设置 → 隐私与安全性」里只应看到 RexynDesktop 这一条，
 * 不需要（也不应该）为驱动单独授权。
 *
 * 实现机制：引擎以 **embedded 模式** 运行（`CUA_DRIVER_EMBEDDED=1`）。此时驱动不申请
 * 自己的 TCC 身份，而是作为宿主进程的子进程，权限直接继承 RexynDesktop：
 *
 *   "Embedded mode: these booleans reflect the HOST app's TCC grant (the driver is a
 *    child in the host's responsibility chain). No separate driver grant exists."
 *
 * 因此：
 * - 系统设置里只有 RexynDesktop 一条授权；
 * - 权限状态由 `check_permissions` 读宿主真值（分项 accessibility / screen_recording）；
 * - 缺权时由 RexynDesktop 自己发起系统授权请求（`AXIsProcessTrustedWithOptions`），
 *   驱动永远不会弹自己的窗口。
 */
import { execFile, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { app, desktopCapturer, ipcMain, nativeImage, shell, systemPreferences } from "electron";
import { PlatformChannels, type RexynCuaPermissionStatus } from "@zcode/shared";

const execFileAsync = promisify(execFile);

/**
 * 内置引擎的 app bundle。
 *
 * 目录名固定为 `RexynDesktopCU`：它是 14 字符，与驱动里编译期常量等长
 * （`bundle.rs` 的 `LOCAL_APP_NAME`，构建时做过等长品牌替换），所以不能被随意改名。
 * 该 bundle 只是引擎的容器；embedded 模式下它 **不** 出现在隐私授权列表里。
 */
/**
 * 内置引擎的 app bundle 位置。
 *
 * 用户可见的应用只有 `RexynDesktop` 一个；引擎是它的**私有组件**，随主 app 一起安装，
 * 放在 `Contents/Frameworks/` 里。这样 Launchpad 不会把它当成独立应用列出来
 * （`LSUIElement` 只能隐藏 Dock 与 ⌘Tab，Launchpad 会展示 /Applications 下所有 .app）。
 */
function bundledEngineAppPath(): string {
  return join(process.resourcesPath, "..", "Frameworks", "RexynDesktopCU.app");
}

/**
 * 引擎的候选路径。
 *
 * 顺序：主 app 内的私有组件 → 历史 `/Applications` 安装（旧版本或开发机）。
 * 我们只调用 `call` / `stop` / `serve`，它们都走 daemon socket，
 * 不依赖驱动内部的 `app_bundle_path()`（那是 `permissions status/grant` 才用的），
 * 所以引擎放在 app 内部不会影响权限判定。
 */
function engineAppCandidates(): string[] {
  return [
    bundledEngineAppPath(),
    "/Applications/RexynDesktopCU.app",
    // dev：`pnpm dev:desktop` 的 cwd 是仓库根，引擎在仓库内（打包时才进 Frameworks）。
    join(process.cwd(), "packages", "desktop", "resources", "rexyn-cua", "RexynDesktopCU.app"),
  ];
}

/** 历史品牌化路径，仅作已安装环境兜底。 */
const LEGACY_APP_PATHS = [
  "/Applications/RexynDesktop-CUA.app",
  "/Applications/CuaDriverLocal.app",
] as const;

const PROBE_TIMEOUT_MS = 6_000;
const DAEMON_WAIT_MS = 6_000;
/**
 * 应用正在被替换（安装/更新）时，引擎路径会瞬时不存在。一次 ENOENT 就判"没安装"
 * 会留下不会自动消失的假告警，所以先等一拍再下结论。
 */
const MISSING_RETRY_DELAY_MS = 600;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 未就绪的可执行提示：开发形态不引导"重新安装"，那是误导。 */
function driverMissingNextStep(): string {
  return app.isPackaged
    ? "内置电脑控制引擎未就绪；请重新安装 RexynDesktop，或回到设置 → 基础设置 → 电脑控制重新检查。"
    : "开发模式未找到内置电脑控制引擎；确认 packages/desktop/resources/rexyn-cua 已解压，或改用打包版本验证。";
}

const PERMISSION_SETTINGS_URLS = {
  accessibility: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
  screen_recording: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
} as const;

interface DriverLogger {
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
}

/**
 * 解析内置引擎的可执行文件：
 * 1. 显式 env（开发/测试注入）；
 * 2. 品牌化后的内置 app；
 * 3. 历史品牌路径；
 * 4. PATH 中的 cua-driver（兼容用户已有安装）。
 */
function resolveDriverCommand(): string {
  const configured = process.env.REXYN_CUA_DRIVER?.trim();
  if (configured) return configured;
  for (const appPath of [...engineAppCandidates(), ...LEGACY_APP_PATHS]) {
    for (const executable of ["cua-driver-local", "cua-driver"]) {
      const candidate = join(appPath, "Contents", "MacOS", executable);
      if (existsSync(candidate)) return candidate;
    }
  }
  return "cua-driver";
}

function unavailable(
  driver: string,
  reason: string,
  nextStep?: string,
): RexynCuaPermissionStatus {
  return {
    available: false,
    driver,
    accessibility: false,
    screenRecording: false,
    reason,
    ...(nextStep ? { nextStep } : {}),
  };
}

function driverStateDir(): string {
  return join(homedir(), "Library", "Caches", "cua-driver-local");
}

function driverSocketPath(): string {
  return join(driverStateDir(), "cua-driver-local.sock");
}

/** 从混合输出里取出第一个完整 JSON 对象（驱动可能把提示写在同一行）。 */
function extractJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function isEmbeddedSource(record: Record<string, unknown>): boolean {
  const source = record.source;
  if (!source || typeof source !== "object") return false;
  return (source as Record<string, unknown>).embedded === true;
}

/**
 * 调一次 `check_permissions`。
 *
 * 已授权时返回分项 JSON；缺权时驱动以非零码退出并把 `permissions_pending`
 * 写到 stderr。两种情况都算「引擎可用」，只是权限结果不同。
 */
async function callCheckPermissions(driver: string): Promise<{
  available: boolean;
  accessibility: boolean;
  screenRecording: boolean;
  embedded: boolean;
  reason?: string;
}> {
  const args = ["call", "check_permissions", '{"prompt":false}'];
  const options = {
    encoding: "utf8" as const,
    timeout: PROBE_TIMEOUT_MS,
    maxBuffer: 4 * 1024 * 1024,
  };
  try {
    const { stdout, stderr } = await execFileAsync(driver, args, options);
    const combined = `${stdout}${stderr}`;
    const json = extractJsonObject(combined);
    if (json && typeof json.accessibility === "boolean") {
      return {
        available: true,
        accessibility: json.accessibility,
        screenRecording:
          typeof json.screen_recording === "boolean"
            ? json.screen_recording
            : typeof json.screenRecording === "boolean"
              ? json.screenRecording
              : false,
        embedded: isEmbeddedSource(json),
      };
    }
    if (combined.includes("permissions_pending")) {
      return { available: true, accessibility: false, screenRecording: false, embedded: false };
    }
    return { available: false, accessibility: false, screenRecording: false, embedded: false };
  } catch (error) {
    const record = error as { stdout?: unknown; stderr?: unknown; code?: unknown };
    const combined = `${String(record.stdout ?? "")}${String(record.stderr ?? "")}`;
    if (combined.includes("permissions_pending")) {
      return { available: true, accessibility: false, screenRecording: false, embedded: false };
    }
    const json = extractJsonObject(combined);
    if (json && typeof json.accessibility === "boolean") {
      return {
        available: true,
        accessibility: json.accessibility,
        screenRecording:
          typeof json.screen_recording === "boolean" ? json.screen_recording : false,
        embedded: isEmbeddedSource(json),
      };
    }
    if (String(record.code ?? "") === "ENOENT") {
      return {
        available: false,
        accessibility: false,
        screenRecording: false,
        embedded: false,
        reason: "driver-missing",
      };
    }
    return { available: false, accessibility: false, screenRecording: false, embedded: false };
  }
}

/** 等 daemon socket 就绪（embedded 启动是异步的）。 */
async function waitForDaemon(driver: string): Promise<boolean> {
  const deadline = Date.now() + DAEMON_WAIT_MS;
  while (Date.now() < deadline) {
    const probe = await callCheckPermissions(driver);
    if (probe.available) return true;
    await new Promise<void>((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

let daemonReady: Promise<boolean> | null = null;

/**
 * 确保引擎以 embedded 模式运行。
 *
 * 关键：如果已有 daemon 是「独立身份」启动的（历史版本、或 `permissions grant`
 * 拉起的），它会把授权记到引擎自己名下——那正是用户在隐私列表里看到陌生条目的原因。
 * 这里先停掉它、清掉 stale socket，再以 embedded 模式重启，保证授权始终归 RexynDesktop。
 *
 * 注意：**绝不调用 `permissions grant`**。那条路径会拉起驱动自带的英文引导窗口
 * （"Set up …"），RexynDesktop 的授权引导一律走 `RexynCuaGrantDialog`。
 */
export function ensureRexynCuaDaemon(logger?: DriverLogger): Promise<boolean> {
  if (daemonReady) {
    return daemonReady.then((ready) => {
      // 上一次失败就别再缓存，下一次查询要能重新拉起。
      if (!ready) daemonReady = null;
      return ready;
    });
  }
  daemonReady = (async () => {
    if (process.platform !== "darwin") return false;
    const driver = resolveDriverCommand();
    if (!existsSync(driver) && !driver.includes("/")) {
      // 依赖 PATH；由调用方的 ENOENT 分支处理。
      return false;
    }

    const existing = await callCheckPermissions(driver);
    if (existing.available && existing.embedded) return true;

    // 停掉可能存在的独立身份 daemon（幂等，失败不阻塞）。
    await execFileAsync(driver, ["stop"], { encoding: "utf8", timeout: 5_000 }).catch(() => {});
    rmSync(driverSocketPath(), { force: true });

    try {
      const child = spawn(driver, ["serve"], {
        env: { ...process.env, CUA_DRIVER_EMBEDDED: "1" },
        detached: true,
        stdio: "ignore",
      });
      child.unref();
    } catch (error) {
      logger?.warn("[rexyn-cua] embedded daemon 启动失败", error);
      return false;
    }
    return waitForDaemon(driver);
  })();
  return daemonReady;
}

/** 只读查询。任何失败都折叠成 available:false，不抛给渲染层。 */
export async function readRexynCuaPermissions(): Promise<RexynCuaPermissionStatus> {
  let driver = resolveDriverCommand();
  if (process.platform !== "darwin") {
    return unavailable(driver, "not-macos");
  }
  if (!existsSync(driver) && driver.includes("/")) {
    await sleep(MISSING_RETRY_DELAY_MS);
    driver = resolveDriverCommand();
    if (!existsSync(driver) && driver.includes("/")) {
      return unavailable(driver, "driver-missing", driverMissingNextStep());
    }
  }

  // 首次查询前确保 daemon 以 embedded 模式运行（授权归属 RexynDesktop）。
  await ensureRexynCuaDaemon();

  let probe = await callCheckPermissions(driver);
  if (!probe.available) {
    // daemon 可能在运行期退出（崩溃、用户手动 stop、或上一次拉起失败）：
    // 清掉缓存后重启一次再读，避免界面一直停在「不可用」。
    daemonReady = null;
    await ensureRexynCuaDaemon();
    probe = await callCheckPermissions(driver);
  }
  if (probe.available) {
    return {
      available: true,
      driver,
      accessibility: probe.accessibility,
      screenRecording: probe.screenRecording,
    };
  }
  if (probe.reason === "driver-missing") {
    // 与路径检查同理：再等一拍、重解析一次路径后重试探针。
    await sleep(MISSING_RETRY_DELAY_MS);
    driver = resolveDriverCommand();
    probe = await callCheckPermissions(driver);
    if (probe.available) {
      return {
        available: true,
        driver,
        accessibility: probe.accessibility,
        screenRecording: probe.screenRecording,
      };
    }
    return unavailable(driver, "driver-missing", driverMissingNextStep());
  }
  return unavailable(driver, "driver-status-failed");
}

/**
 * 打开 macOS 隐私与安全性面板。
 *
 * 授权主体是 RexynDesktop 本身：用户可以在这里给 RexynDesktop 打开开关，
 * 不需要添加任何「驱动」条目。
 */
export async function openRexynCuaPermissionSettings(
  kind: "accessibility" | "screen_recording",
): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  try {
    await shell.openExternal(PERMISSION_SETTINGS_URLS[kind]);
    return true;
  } catch {
    return false;
  }
}

/**
 * 由 RexynDesktop 自己发起系统授权请求。
 *
 * 辅助功能：`AXIsProcessTrustedWithOptions(prompt)` 会让 macOS 弹出
 * 「RexynDesktop 想要控制这台电脑」，授权后无需重启。
 * 屏幕录制：系统没有等价的 API，只能把用户送到对应面板。
 */
export async function requestRexynCuaPermission(
  kind: "accessibility" | "screen_recording",
): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  if (kind === "accessibility") {
    // AXIsProcessTrustedWithOptions(prompt)：系统弹窗 + 把 RexynDesktop 写进列表。
    try {
      systemPreferences.isTrustedAccessibilityClient(true);
    } catch {
      // 失败时退回打开设置面板。
    }
  } else {
    // 屏幕录制没有等价的 JS API。Electron 的 desktopCapturer.getSources 只枚举源，
    // 不会把 app 登记进「录屏与系统录音」列表——这也是之前点了没反应的原因。
    // CGRequestScreenCaptureAccess() 是系统唯一入口：由随包分发的助手调用，
    // 责任链归属 RexynDesktop，登记的就是主 app。
    const triggered = await requestScreenCaptureViaHelper();
    if (!triggered) {
      try {
        await desktopCapturer.getSources({
          types: ["screen"],
          thumbnailSize: { width: 1, height: 1 },
          fetchWindowIcons: false,
        });
      } catch {
        // 不影响随后的系统引导。
      }
    }
  }
  return openRexynCuaPermissionSettings(kind);
}

/**
 * 调用 Resources/rexyn-screen-permission（CGRequestScreenCaptureAccess）。
 *
 * 返回 true 表示助手已执行（无论当前是否已授权），false 表示未打包/助手缺失，
 * 调用方需退回 desktopCapturer 兜底。
 */
function requestScreenCaptureViaHelper(): Promise<boolean> {
  const helper = join(process.resourcesPath ?? "", "rexyn-screen-permission");
  if (!existsSync(helper)) return Promise.resolve(false);
  return new Promise<boolean>((resolveTriggered) => {
    let settled = false;
    const finish = (triggered: boolean): void => {
      if (settled) return;
      settled = true;
      resolveTriggered(triggered);
    };
    const child = spawn(helper, [], { stdio: "ignore" });
    const timer = setTimeout(() => {
      child.kill();
      finish(true);
    }, 4_000);
    child.on("error", () => {
      clearTimeout(timer);
      finish(false);
    });
    child.on("exit", () => {
      clearTimeout(timer);
      finish(true);
    });
  });
}

function resolveAppIcon(): Electron.NativeImage {
  const candidates = [
    "/Applications/RexynDesktop.app/Contents/Resources/icon.png",
    join(bundledEngineAppPath(), "Contents", "Resources", "icon.icns"),
  ];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    const image = nativeImage.createFromPath(candidate);
    if (!image.isEmpty()) return image;
  }
  return nativeImage.createEmpty();
}

/**
 * 保留拖拽通道：embedded 模式下不再需要它，但旧版渲染层可能仍会触发，
 * 这里只把 app bundle 交出去，不产生副作用。
 */
function startRexynCuaAppDrag(sender: Electron.WebContents): void {
  const enginePath = bundledEngineAppPath();
  if (!existsSync(enginePath)) return;
  try {
    sender.startDrag({ file: enginePath, icon: resolveAppIcon() });
  } catch {
    // 拖拽失败不阻塞。
  }
}

export function registerRexynCuaPermissionIpcHandlers(logger: DriverLogger): void {
  ipcMain.handle(PlatformChannels.RexynCuaPermissions, () => readRexynCuaPermissions());
  // 兼容旧调用：返回当前真值，授权引导由渲染层弹窗 + 本文件的 request 完成。
  ipcMain.handle(PlatformChannels.GrantRexynCuaPermissions, () => readRexynCuaPermissions());
  ipcMain.handle(
    PlatformChannels.RexynCuaOpenPermissionSettings,
    (_event, kind: "accessibility" | "screen_recording") => requestRexynCuaPermission(kind),
  );
  ipcMain.on(PlatformChannels.RexynCuaStartAppDrag, (event) => {
    startRexynCuaAppDrag(event.sender);
  });
  logger.info("[rexyn-cua] 权限通道已注册", {
    driver: resolveDriverCommand(),
    platform: process.platform,
  });
  // 启动即把引擎拉到 embedded 模式，避免历史独立身份残留在隐私列表里。
  void ensureRexynCuaDaemon(logger).then((ready) => {
    if (!ready) logger.warn("[rexyn-cua] embedded daemon 未就绪，将在首次查询时重试");
  });
}

/**
 * 给 agent/Bash 暴露一个 PATH 级的 `cua-driver` 命令。
 *
 * 内置引擎的真实二进制叫 `cua-driver-local`（避免和用户自装的 cua-driver 撞名），
 * 但它不在 PATH 上；旧技能按 `cua-driver` 名字 spawn 时会 ENOENT，于是
 * "Browser Use 失败 → Computer Use 兜底" 这条退路有一半是断的（2026-12-09 实测）。
 *
 * 做法：在 ~/.RexynDesktop/bin 下建一个同名软链，返回该目录，由调用方前置到 PATH。
 * 不改内置 app 的二进制名——那是 TCC 授权主体的一部分，改名会带来额外风险。
 */
/** 返回内置引擎的绝对路径；不可用时返回 null。 */
export function bundledCuaDriverPath(): string | null {
  const candidate = resolveDriverCommand();
  return candidate.startsWith("/") && existsSync(candidate) ? candidate : null;
}

export function ensureCuaDriverShim(): string | null {
  const target = resolveDriverCommand();
  if (!target.startsWith("/") || !existsSync(target)) {
    return null;
  }
  const shimDir = join(homedir(), ".RexynDesktop", "bin");
  const shim = join(shimDir, "cua-driver");
  try {
    mkdirSync(shimDir, { recursive: true });
    if (existsSync(shim)) rmSync(shim, { force: true });
    symlinkSync(target, shim);
    chmodSync(shim, 0o755);
    return shimDir;
  } catch {
    return null;
  }
}
