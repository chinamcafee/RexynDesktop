/**
 * Rexyn 电脑控制运行时（cua-driver）的 macOS 权限查询与授权引导。
 *
 * 为什么不在渲染层直接读 zcode-cua Helper：仓库里的 `@zcode/zcode-cua` 是开源
 * 占位包，Rexyn 的桌面操作由 `@rexynops/cua` + `vendor/cua-driver` 提供
 * （`REXYN_CUA_MODE=driver` 是默认值）。TCC 授权按「负责进程」记录，只有
 * cua-driver 自己（或它的 daemon）能给出它自己的真实授权，因此这里通过
 * `cua-driver permissions status --json` 查询，而不是复用 Helper 的状态。
 *
 * 约定：
 * - 只读查询，从不触发系统弹窗（status 子命令自己也承诺 "Never raises a prompt"）。
 * - driver 不可执行时返回 available:false + reason=driver-missing，绝不推断为"缺权"。
 * - grant 只负责拉起 driver 自己的引导窗口，立即返回；调用方轮询 status 观察结果。
 */
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { ipcMain } from "electron";
import { PlatformChannels, type RexynCuaPermissionStatus } from "@zcode/shared";

const execFileAsync = promisify(execFile);

/** 与 @rexynops/cua 的解析口径保持一致：显式 env 优先，否则走 PATH。 */
function resolveDriverCommand(): string {
  return process.env.REXYN_CUA_DRIVER?.trim() || "cua-driver";
}

const STATUS_TIMEOUT_MS = 8_000;

interface DriverLogger {
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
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
  // driver 的 JSON 用 snake_case；兼容未来可能的 camelCase，避免字段改名后静默失效。
  const screenRecording = record.screen_recording ?? record.screenRecording;
  if (typeof accessibility === "boolean" && typeof screenRecording === "boolean") {
    return {
      available: true,
      driver,
      accessibility,
      screenRecording,
    };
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
    return parseDriverStatus(stdout, driver);
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code?: unknown }).code ?? "")
        : "";
    if (code === "ENOENT") {
      return unavailable(
        driver,
        "driver-missing",
        "Rexyn 电脑控制运行时（cua-driver）未安装；安装后回到设置 → 基础设置 → 电脑控制重新检查。",
      );
    }
    if (code === "ETIMEDOUT") {
      return unavailable(driver, "driver-status-timeout");
    }
    return unavailable(driver, "driver-status-failed");
  }
}

/**
 * 拉起 driver 自己的授权引导。`permissions grant` 会打开 CuaDriver 的引导窗口并
 * 等待用户操作（最长 180s），所以这里 detached 启动、立即返回，由调用方轮询
 * status 观察真实结果；阻塞 main 进程只会让整个窗口失去响应。
 */
export async function grantRexynCuaPermissions(logger: DriverLogger): Promise<void> {
  const driver = resolveDriverCommand();
  if (process.platform !== "darwin") return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      resolve();
    };
    try {
      const child = spawn(driver, ["permissions", "grant"], {
        stdio: "ignore",
        detached: true,
      });
      child.once("error", (error) => {
        logger.warn("[rexyn-cua] 无法启动权限引导", {
          driver,
          error: error instanceof Error ? error.message : String(error),
        });
        finish();
      });
      child.once("spawn", () => {
        child.unref();
        logger.info("[rexyn-cua] 已拉起权限引导", { driver, pid: child.pid });
        finish();
      });
    } catch (error) {
      logger.warn("[rexyn-cua] 权限引导启动异常", {
        driver,
        error: error instanceof Error ? error.message : String(error),
      });
      finish();
    }
  });
}

export function registerRexynCuaPermissionIpcHandlers(logger: DriverLogger): void {
  ipcMain.handle(PlatformChannels.RexynCuaPermissions, () => readRexynCuaPermissions());
  ipcMain.handle(PlatformChannels.GrantRexynCuaPermissions, async () => {
    await grantRexynCuaPermissions(logger);
    // 引导窗口刚拉起时状态通常仍是旧值；渲染层按固定节奏轮询，这里只回当前真值。
    return readRexynCuaPermissions();
  });
}
