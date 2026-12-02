/**
 * Rexyn 电脑控制运行时（cua-driver）的权限状态与授权流程。
 *
 * 启动自检卡与设置页「电脑控制」共用这一份逻辑：
 * - 只读查询走 `platform.rexynCuaPermissions()`（main 执行
 *   `cua-driver permissions status --json`，从不弹系统窗）；
 * - 授权走 `platform.grantRexynCuaPermissions()`（拉起 driver 自己的引导窗口，
 *   立即返回），随后轮询真值直到两项就绪或超时。
 *
 * 不在渲染层缓存"已授权"结论：TCC 可能被用户在系统设置里随时撤销，
 * 每次 refresh 都是一次真实查询。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { RexynCuaPermissionStatus } from "@zcode/shared";
import { usePlatform } from "@/hooks/usePlatform.js";
import { logger } from "@/logger.js";
import { missingRexynCuaPermissions } from "@/rexyn/startupPermission.js";

export const REXYN_CUA_GRANT_POLL_INTERVAL_MS = 2_000;
export const REXYN_CUA_GRANT_POLL_MAX_ATTEMPTS = 30;

export interface RexynCuaPermissionsState {
  status: RexynCuaPermissionStatus | null;
  checking: boolean;
  granting: boolean;
  /** 真实查询一次并更新状态；返回本次结果（失败/不可用返回 null）。 */
  refresh: () => Promise<RexynCuaPermissionStatus | null>;
  /** 拉起 driver 授权引导并轮询；返回最后一次真值（可能仍缺权）。 */
  grant: () => Promise<RexynCuaPermissionStatus | null>;
}

export function useRexynCuaPermissions(options: {
  enabled: boolean;
  /** 挂载即查询。启动自检需要延迟到首帧后，由调用方显式 refresh。 */
  refreshOnMount?: boolean;
  /** 窗口重新获得焦点时自动复查（用户可能刚从系统设置授权回来）。 */
  refreshOnFocus?: boolean;
}): RexynCuaPermissionsState {
  const { enabled, refreshOnMount = true, refreshOnFocus = true } = options;
  const platform = usePlatform();
  const platformRef = useRef(platform);
  platformRef.current = platform;
  const [status, setStatus] = useState<RexynCuaPermissionStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [granting, setGranting] = useState(false);
  const disposedRef = useRef(false);
  const inFlightRef = useRef<Promise<RexynCuaPermissionStatus | null> | null>(null);
  const supported = Boolean(enabled && platform.rexynCuaPermissions);

  const readStatus = useCallback(async (): Promise<RexynCuaPermissionStatus | null> => {
    const api = platformRef.current.rexynCuaPermissions;
    if (!api) return null;
    try {
      return await api();
    } catch (error) {
      logger.warn("[rexyn-cua] 读取运行时权限失败", { error });
      return null;
    }
  }, []);

  const refresh = useCallback(async (): Promise<RexynCuaPermissionStatus | null> => {
    if (!supported) return null;
    if (inFlightRef.current) return inFlightRef.current;
    setChecking(true);
    const operation = readStatus()
      .then((next) => {
        if (next && !disposedRef.current) setStatus(next);
        return next;
      })
      .finally(() => {
        inFlightRef.current = null;
        if (!disposedRef.current) setChecking(false);
      });
    inFlightRef.current = operation;
    return operation;
  }, [readStatus, supported]);

  const grant = useCallback(async (): Promise<RexynCuaPermissionStatus | null> => {
    if (!supported || granting) return status;
    setGranting(true);
    try {
      await platformRef.current.grantRexynCuaPermissions?.();
      let latest = status;
      for (let attempt = 0; attempt < REXYN_CUA_GRANT_POLL_MAX_ATTEMPTS; attempt += 1) {
        await new Promise<void>((resolve) =>
          setTimeout(resolve, REXYN_CUA_GRANT_POLL_INTERVAL_MS),
        );
        if (disposedRef.current) return latest;
        const next = await readStatus();
        if (!next) continue;
        latest = next;
        setStatus(next);
        if (next.available && missingRexynCuaPermissions(next).length === 0) {
          return next;
        }
      }
      return latest;
    } catch (error) {
      logger.warn("[rexyn-cua] 拉起运行时权限引导失败", { error });
      return status;
    } finally {
      if (!disposedRef.current) setGranting(false);
    }
  }, [granting, readStatus, status, supported]);

  useEffect(() => {
    if (!supported) return;
    disposedRef.current = false;
    if (refreshOnMount) void refresh();
    if (!refreshOnFocus) {
      return () => {
        disposedRef.current = true;
      };
    }
    const onFocus = (): void => {
      void refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      disposedRef.current = true;
      window.removeEventListener("focus", onFocus);
    };
  }, [supported, refreshOnMount, refreshOnFocus, refresh]);

  return { status, checking, granting, refresh, grant };
}
