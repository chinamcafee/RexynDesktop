/**
 * 设置页「电脑控制」里的内置引擎状态卡。
 *
 * 产品定位：电脑控制是 RexynDesktop 的内置能力（引擎为 RexynDesktop-CUA），
 * 不再区分「ZCode 的电脑控制」和「Rexyn 的电脑控制」。这张卡是唯一的权限入口：
 * - 展示引擎是否就绪、两项系统权限是否已授权；
 * - 「去授权」打开 Rexyn 风格的中文弹窗（应用内 Dialog），不弹上游英文引导；
 * - 与启动自检读同一份真值。
 */
import { useCallback, useState, type ReactElement } from "react";
import { Check, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { useRexynCuaPermissions } from "@/hooks/useRexynCuaPermissions.js";
import { missingRexynCuaPermissions } from "@/rexyn/startupPermission.js";
import { RexynCuaGrantDialog } from "@/rexyn/RexynCuaGrantDialog.js";
import { SettingsBadge, SettingsGroupCard, SettingsRow } from "@/settings/SettingsPageParts.js";
import { StatusDot, type StatusDotTone } from "@/settings/StatusDot.js";

interface RexynCuaRuntimeSectionProps {
  isMacDesktop?: boolean;
  /** 远端 workspace 不展示本机运行时；与父分区的本地判定保持一致。 */
  isLocalWorkspace?: boolean;
}

export function RexynCuaRuntimeSection({
  isMacDesktop = false,
  isLocalWorkspace = true,
}: RexynCuaRuntimeSectionProps): ReactElement | null {
  const supported = isMacDesktop && isLocalWorkspace;
  const { status, checking, refresh } = useRexynCuaPermissions({ enabled: supported });
  const [grantDialogOpen, setGrantDialogOpen] = useState(false);

  const handleGranted = useCallback((): void => {
    void refresh();
  }, [refresh]);

  if (!supported) return null;

  const available = status?.available ?? false;
  const missing = status ? missingRexynCuaPermissions(status) : [];
  const ready = available && missing.length === 0;

  const runtimeBadge = ((): { tone: StatusDotTone; text: string } => {
    if (!status) return { tone: "muted", text: checking ? "检查中…" : "待检查" };
    if (ready) return { tone: "green", text: "已就绪" };
    if (!available) return { tone: "amber", text: "未就绪" };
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
        {view.tone === "green" ? (
          <Check className="size-3 text-emerald-500" aria-hidden="true" />
        ) : (
          <StatusDot tone={view.tone} />
        )}
        {view.text}
      </span>
    </SettingsBadge>
  );

  return (
    <>
      <SettingsGroupCard>
        <SettingsRow
          label="电脑控制引擎"
          description="RexynDesktop 内置，负责桌面操作、接管云与验证码识别。两项系统权限在这里统一管理。"
          control={renderBadge(runtimeBadge)}
          detail={
            <div className="mt-1.5 flex flex-wrap items-center gap-3">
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
              {!ready ? (
                <Button
                  type="button"
                  size="sm"
                  className="h-7 gap-1 px-2.5 text-ui-xs"
                  onClick={() => setGrantDialogOpen(true)}
                >
                  <ExternalLink className="size-3" aria-hidden="true" />
                  去授权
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
      <RexynCuaGrantDialog
        open={grantDialogOpen}
        onOpenChange={setGrantDialogOpen}
        onGranted={handleGranted}
      />
    </>
  );
}
