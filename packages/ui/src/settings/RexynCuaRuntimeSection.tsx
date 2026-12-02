/**
 * 设置页「电脑控制」里的 Rexyn 运行时权限卡。
 *
 * 为什么需要单独一张卡：上面的权限行属于 ZCode Computer Use（zcode-cua Helper），
 * 而 Rexyn 的部署与验证码流程实际调用 `@rexynops/cua` + `cua-driver`
 * （`REXYN_CUA_MODE=driver` 默认值）。macOS 按「负责进程」记录 TCC，两者不能互相代表；
 * 启动自检与这里读的是同一份 driver 真值，用户拒绝授权后能在这里重新尝试。
 */
import { useCallback, type ReactElement } from "react";
import { Button } from "@/components/ui/button.js";
import { useRexynCuaPermissions } from "@/hooks/useRexynCuaPermissions.js";
import { missingRexynCuaPermissions } from "@/rexyn/startupPermission.js";
import { SettingsBadge, SettingsGroupCard, SettingsRow } from "@/settings/SettingsPageParts.js";
import { StatusDot, type StatusDotTone } from "@/settings/StatusDot.js";

const SETTINGS_PATH = "设置 → 基础设置 → 电脑控制";

interface RexynCuaRuntimeSectionProps {
  isMacDesktop?: boolean;
  /** 远端 workspace 不展示本机运行时；与 ComputerUseSection 的本地判定保持一致。 */
  isLocalWorkspace?: boolean;
}

export function RexynCuaRuntimeSection({
  isMacDesktop = false,
  isLocalWorkspace = true,
}: RexynCuaRuntimeSectionProps): ReactElement | null {
  const supported = isMacDesktop && isLocalWorkspace;
  const { status, checking, granting, refresh, grant } = useRexynCuaPermissions({
    enabled: supported,
  });

  const onGrant = useCallback((): void => {
    void grant();
  }, [grant]);

  if (!supported) return null;

  const available = status?.available ?? false;
  const missing = status ? missingRexynCuaPermissions(status) : [];
  const ready = available && missing.length === 0;
  const driverMissing = status?.reason === "driver-missing";

  const runtimeBadge = ((): { tone: StatusDotTone; text: string } => {
    if (!status) return { tone: "muted", text: checking ? "检查中…" : "待检查" };
    if (ready) return { tone: "green", text: "已就绪" };
    if (driverMissing) return { tone: "amber", text: "运行时未安装" };
    if (!available) return { tone: "muted", text: "无法确认" };
    return { tone: "red", text: "缺少系统权限" };
  })();

  const permissionBadge = (granted: boolean): { tone: StatusDotTone; text: string } =>
    available
      ? granted
        ? { tone: "green", text: "已授权" }
        : { tone: "red", text: "未授权" }
      : { tone: "muted", text: "待确认" };

  const renderBadge = (view: { tone: StatusDotTone; text: string }): ReactElement => (
    <SettingsBadge>
      <span className="inline-flex items-center gap-1.5">
        <StatusDot tone={view.tone} />
        {view.text}
      </span>
    </SettingsBadge>
  );

  const canGrant = available && missing.length > 0;

  return (
    <SettingsGroupCard>
      <SettingsRow
        label="Rexyn 电脑控制运行时"
        description={
          driverMissing
            ? (status?.nextStep ??
              `没有找到 cua-driver；安装后回到「${SETTINGS_PATH}」点重新检查。`)
            : "部署、接管云与验证码流程实际调用的桌面运行时（cua-driver）。它与上面的 ZCode 电脑控制是两套独立授权，互不代替。"
        }
        control={renderBadge(runtimeBadge)}
        detail={
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto p-0 text-sky-500 hover:text-sky-600 dark:text-sky-400 dark:hover:text-sky-300"
              disabled={checking}
              onClick={() => void refresh()}
            >
              {checking ? "检查中…" : "重新检查"}
            </Button>
            {canGrant ? (
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0 text-sky-500 hover:text-sky-600 dark:text-sky-400 dark:hover:text-sky-300"
                disabled={granting}
                onClick={onGrant}
              >
                {granting ? "等待系统授权…" : "去授权"}
              </Button>
            ) : null}
          </div>
        }
      />
      <SettingsRow
        controlLayout="wide"
        label="辅助功能 (Accessibility)"
        description="读取界面元素并代你点击、输入"
        control={renderBadge(permissionBadge(status?.accessibility ?? false))}
      />
      <SettingsRow
        controlLayout="wide"
        label="屏幕录制 (Screen Recording)"
        description="截取屏幕画面用于识别界面"
        control={renderBadge(permissionBadge(status?.screenRecording ?? false))}
      />
    </SettingsGroupCard>
  );
}
