/**
 * 启动期系统权限自检的纯逻辑。
 *
 * 权限主体是 Rexyn 实际使用的电脑控制运行时（cua-driver），不是 zcode-cua Helper：
 * 后者在本仓库是开源占位包，两者 TCC 主体不同，不能互相代替。
 *
 * 产品规则（docs/cua/2026-12-02-cua-startup-permission-check.md）：
 * - 只读真值，不维护第二份权限状态；
 * - `available: false` 不推断缺权：driver 未安装单独成态，其它不可用一律静默；
 * - "稍后" 是合法选择：记录缺口签名，短周期内不再弹大卡，但保留胶囊入口。
 */
import type { RexynCuaPermissionStatus } from "@zcode/shared";

/** 与 workspace 无关：TCC 授权属于运行时自身，全局只应有一份提醒记录。 */
export const SYSTEM_PERMISSION_GUIDE_STORAGE_KEY = "rexyn-system-permission-guide-v1";

/** 同一缺口签名的重复提醒间隔。超过后重新弹一次展开卡，避免长期静默漏报。 */
export const SYSTEM_PERMISSION_GUIDE_RECHECK_MS = 24 * 60 * 60 * 1000;

export type RexynCuaPermissionKey = "accessibility" | "screen_recording";

export interface SystemPermissionDismissal {
  /** 缺口签名：缺失项集合的稳定序列化。 */
  signature: string;
  dismissedAt: number;
}

export type SystemPermissionViewKind =
  | "satisfied"
  | "gated"
  /** driver 不可执行：能提示"运行时未安装"，但不能说"缺权限"。 */
  | "runtime-missing"
  /** 其它不可用（超时/无法可靠读取）：静默，不打扰。 */
  | "unavailable";

export interface SystemPermissionView {
  kind: SystemPermissionViewKind;
  missing: RexynCuaPermissionKey[];
  /** 仅不可用态有值，用于日志与调试。 */
  reason?: string;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getBrowserStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 缺失项集合的稳定签名：顺序固定为 accessibility → screen_recording。 */
export function permissionGapSignature(missing: readonly RexynCuaPermissionKey[]): string {
  const ordered: RexynCuaPermissionKey[] = [];
  if (missing.includes("accessibility")) ordered.push("accessibility");
  if (missing.includes("screen_recording")) ordered.push("screen_recording");
  return ordered.join("+");
}

function parseDismissal(raw: string | null): SystemPermissionDismissal | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as SystemPermissionDismissal).signature === "string" &&
      typeof (parsed as SystemPermissionDismissal).dismissedAt === "number" &&
      Number.isFinite((parsed as SystemPermissionDismissal).dismissedAt)
    ) {
      return {
        signature: (parsed as SystemPermissionDismissal).signature,
        dismissedAt: (parsed as SystemPermissionDismissal).dismissedAt,
      };
    }
  } catch {
    // 损坏的记录按"没有记录"处理：宁可多提醒一次，也不能永久静默。
  }
  return null;
}

export function readSystemPermissionDismissal(
  storage: StorageLike | null = getBrowserStorage(),
): SystemPermissionDismissal | null {
  if (!storage) return null;
  try {
    return parseDismissal(storage.getItem(SYSTEM_PERMISSION_GUIDE_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function writeSystemPermissionDismissal(
  signature: string,
  now: number = Date.now(),
  storage: StorageLike | null = getBrowserStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(
      SYSTEM_PERMISSION_GUIDE_STORAGE_KEY,
      JSON.stringify({ signature, dismissedAt: now } satisfies SystemPermissionDismissal),
    );
  } catch {
    // localStorage 不可用（隐私模式/配额满）时只影响"少打扰"，不影响授权入口。
  }
}

export function clearSystemPermissionDismissal(
  storage: StorageLike | null = getBrowserStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(SYSTEM_PERMISSION_GUIDE_STORAGE_KEY);
  } catch {
    // 同上：清理失败不阻塞授权完成后的静默。
  }
}

/**
 * 同一缺口签名且仍在提醒周期内 → 启动时直接收成胶囊，不再弹展开卡。
 * 缺口变化（例如从"仅辅助功能"变成"辅助功能 + 屏幕录制"）必须重新提示。
 */
export function shouldCollapseGuideOnStartup(
  dismissal: SystemPermissionDismissal | null,
  signature: string,
  now: number = Date.now(),
): boolean {
  if (!dismissal) return false;
  if (dismissal.signature !== signature) return false;
  return now - dismissal.dismissedAt < SYSTEM_PERMISSION_GUIDE_RECHECK_MS;
}

/** 从 driver 真值里挑出确定缺失项；available:false 时返回空。 */
export function missingRexynCuaPermissions(
  status: RexynCuaPermissionStatus,
): RexynCuaPermissionKey[] {
  if (!status.available) return [];
  const missing: RexynCuaPermissionKey[] = [];
  if (!status.accessibility) missing.push("accessibility");
  if (!status.screenRecording) missing.push("screen_recording");
  return missing;
}

/**
 * 把一次 driver 查询映射成启动自检视图。
 *
 * 关键点：`available: false` 必须分两类——`driver-missing` 是"运行时没装"，
 * 值得提示并给安装路径；其余（超时、无法可靠读取、非 macOS）是"无法确认"，
 * 静默处理，绝不产生"去授权"动作。
 */
export function resolveSystemPermissionView(
  status: RexynCuaPermissionStatus,
): SystemPermissionView {
  if (!status.available) {
    const kind =
      status.reason === "driver-missing" ? ("runtime-missing" as const) : ("unavailable" as const);
    return {
      kind,
      missing: [],
      ...(status.reason ? { reason: status.reason } : {}),
    };
  }
  const missing = missingRexynCuaPermissions(status);
  return missing.length === 0
    ? { kind: "satisfied", missing }
    : { kind: "gated", missing };
}
