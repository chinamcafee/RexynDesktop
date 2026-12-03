/**
 * RexynDesktop 内置电脑控制引擎（RexynDesktop-CUA）的 macOS 权限查询与授权辅助。
 *
 * 产品定位：cua-driver 是 RexynDesktop 的内置组件，不是独立产品。对外只暴露
 * 「RexynDesktop-CUA」这一个名字与 Rexyn 图标，授权也按它来记录。仓库里的
 * `@zcode/zcode-cua` 是开源占位包，Rexyn 的桌面操作由品牌化后的内置引擎提供。
 *
 * 为什么仍以独立 app bundle 存在：macOS TCC 按「负责进程」记录授权，独立 bundle
 * 才能获得稳定的授权主体；把它做成 RexynDesktop 的 helper app（RexynDesktop-CUA.app）
 * 既满足系统要求，又不让用户在授权列表里看到上游名称。
 *
 * 约定：
 * - 只读查询，从不触发系统弹窗；
 * - `permissions status` 在未授权时返回 unknown，此时再用 `check_permissions`
 *   区分「等待授权」与「真的不可用」，让启动卡能进入缺权引导而不是静默；
 * - 授权引导由 RexynDesktop 自己的中文弹窗完成，不调用上游的英文 grant 流程。
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import { ipcMain, nativeImage, shell } from "electron";
import { PlatformChannels, type RexynCuaPermissionStatus } from "@zcode/shared";

const execFileAsync = promisify(execFile);

/** 品牌化运行时：显示名 RexynDesktop-CUA，bundle 路径保持上游 local 变体以复用其稳定身份。 */
const BRANDED_APP_PATH = "/Applications/CuaDriverLocal.app";
const BRANDED_DRIVER_PATH = `${BRANDED_APP_PATH}/Contents/MacOS/cua-driver`;

const STATUS_TIMEOUT_MS = 8_000;
const PROBE_TIMEOUT_MS = 5_000;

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
 * 3. PATH 中的 cua-driver（兼容用户已有安装）。
 */
function resolveDriverCommand(): string {
  const configured = process.env.REXYN_CUA_DRIVER?.trim();
  if (configured) return configured;
  if (existsSync(BRANDED_DRIVER_PATH)) return BRANDED_DRIVER_PATH;
  return "cua-driver";
}

function brandedAppPath(driver: string): string | undefined {
  if (driver === BRANDED_DRIVER_PATH) return BRANDED_APP_PATH;
  const match = /^(.+\.app)\/Contents\/MacOS\//u.exec(driver);
  return match?.[1];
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

function parseDriverStatus(stdout: string, driver: string): RexynCuaPermissionStatus {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return unavailable(driver, "driver-status-unparsable");
  }
  if (!parsed || typeof parsed !== "object") {
    return unavailable(driver, "driver-status-unparsable");
  }
  const record = parsed as Record<string, unknown>;
  const accessibility = record.accessibility;
  const screenRecording = record.screen_recording ?? record.screenRecording;
  if (typeof accessibility === "boolean" && typeof screenRecording === "boolean") {
    return { available: true, driver, accessibility, screenRecording };
  }
  return unavailable(
    driver,
    typeof record.reason === "string" ? record.reason : "driver-status-unknown",
    typeof record.next_step === "string"
      ? record.next_step
      : typeof record.nextStep === "string"
        ? record.nextStep
        : undefined,
  );
}

/**
 * `permissions status` 在「引擎已就位但还没授权」时只给 unknown。用一次只读的
 * `check_permissions` 区分 pending：pending 代表确实缺权，应引导用户授权。
 *
 * 注意：driver 把 `permissions_pending` 写到 stderr 并以非零码退出，必须同时检查两者。
 */
async function probePermissionsPending(driver: string): Promise<boolean> {
  try {
    const { stdout, stderr } = await execFileAsync(
      driver,
      ["call", "check_permissions", '{"prompt":false}'],
      { encoding: "utf8", timeout: PROBE_TIMEOUT_MS, maxBuffer: 1024 * 1024 },
    );
    return `${stdout}${stderr}`.includes("permissions_pending");
  } catch (error) {
    const stderr =
      typeof error === "object" && error !== null && "stderr" in error
        ? String((error as { stderr?: unknown }).stderr ?? "")
        : "";
    return stderr.includes("permissions_pending");
  }
}

/** 只读查询。任何失败都折叠成 available:false，不抛给渲染层。 */
export async function readRexynCuaPermissions(): Promise<RexynCuaPermissionStatus> {
  const driver = resolveDriverCommand();
  if (process.platform !== "darwin") {
    return unavailable(driver, "not-macos");
  }
  try {
    const { stdout } = await execFileAsync(driver, ["permissions", "status", "--json"], {
      encoding: "utf8",
      timeout: STATUS_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
    });
    const parsed = parseDriverStatus(stdout, driver);
    if (parsed.available) return parsed;
    // 引擎在，但读取被「尚未授权」挡住：这是确定的缺权，不是不可用。
    if (await probePermissionsPending(driver)) {
      return { available: true, driver, accessibility: false, screenRecording: false };
    }
    return parsed;
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code?: unknown }).code ?? "")
        : "";
    if (code === "ENOENT") {
      return unavailable(
        driver,
        "driver-missing",
        "内置电脑控制引擎未就绪；请重新安装 RexynDesktop，或回到设置 → 基础设置 → 电脑控制重新检查。",
      );
    }
    if (code === "ETIMEDOUT") {
      return unavailable(driver, "driver-status-timeout");
    }
    return unavailable(driver, "driver-status-failed");
  }
}

/**
 * 打开 macOS 隐私与安全性面板。授权引导由 RexynDesktop 的中文弹窗承担，
 * 这里只负责把用户送到正确的系统页面。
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

function resolveAppIcon(): Electron.NativeImage {
  const candidates = [
    "/Applications/RexynDesktop.app/Contents/Resources/icon.png",
    "/Applications/CuaDriverLocal.app/Contents/Resources/icon.icns",
  ];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    const image = nativeImage.createFromPath(candidate);
    if (!image.isEmpty()) return image;
  }
  return nativeImage.createEmpty();
}

/**
 * 从授权弹窗把内置引擎拖进系统设置列表。
 *
 * Electron 的原生拖拽必须在 dragstart 事件链路里同步发起，因此走 send（不是 invoke）。
 * 目标文件是 app bundle 本身，macOS 辅助功能列表接受 .app 拖入。
 */
function startRexynCuaAppDrag(sender: Electron.WebContents): void {
  const driver = resolveDriverCommand();
  const appPath = brandedAppPath(driver);
  if (!appPath || !existsSync(appPath)) return;
  try {
    sender.startDrag({ file: appPath, icon: resolveAppIcon() });
  } catch {
    // 拖拽失败不阻塞：弹窗同时提供「打开系统设置」与手动添加说明。
  }
}

export function registerRexynCuaPermissionIpcHandlers(logger: DriverLogger): void {
  ipcMain.handle(PlatformChannels.RexynCuaPermissions, () => readRexynCuaPermissions());
  // 兼容旧调用：返回当前真值，真正的授权引导在渲染层弹窗完成。
  ipcMain.handle(PlatformChannels.GrantRexynCuaPermissions, () => readRexynCuaPermissions());
  ipcMain.handle(
    PlatformChannels.RexynCuaOpenPermissionSettings,
    (_event, kind: "accessibility" | "screen_recording") =>
      openRexynCuaPermissionSettings(kind),
  );
  ipcMain.on(PlatformChannels.RexynCuaStartAppDrag, (event) => {
    startRexynCuaAppDrag(event.sender);
  });
  logger.info("[rexyn-cua] 权限通道已注册", {
    driver: resolveDriverCommand(),
    platform: process.platform,
  });
}
