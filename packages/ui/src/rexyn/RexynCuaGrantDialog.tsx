/**
 * RexynDesktop 电脑控制授权弹窗。
 *
 * 产品要求：cua-driver 是 RexynDesktop 的内置引擎，授权引导必须是 RexynDesktop
 * 自己的弹窗与语言，而不是上游的英文原生窗口。这里用应用内 Dialog 完成：
 * - 文案跟随设置语言；
 * - 两项权限各自展示状态；
 * - 「打开设置」直达对应隐私面板；
 * - 未授权行可直接拖进系统设置列表（macOS 接受 .app 拖入）；
 * - 两项都授权后自动关闭。
 */
import { useCallback, useEffect, type ReactElement } from "react";
import { Accessibility, Check, ExternalLink, GripVertical, ScreenShare } from "lucide-react";
import { usePlatform } from "@/hooks/usePlatform.js";
import { useRexynCuaPermissions } from "@/hooks/useRexynCuaPermissions.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { Button } from "@/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import { cn } from "@/components/lib/utils.js";
import type { RexynCuaPermissionKey } from "@/rexyn/startupPermission.js";

const PERMISSION_ROWS: Array<{
  key: RexynCuaPermissionKey;
  settingsKey: "accessibility" | "screen_recording";
  labelId: string;
  purposeId: string;
  icon: typeof Accessibility;
}> = [
  {
    key: "accessibility",
    settingsKey: "accessibility",
    labelId: "rexyn.cuaGrant.accessibility",
    purposeId: "rexyn.cuaGrant.accessibility.purpose",
    icon: Accessibility,
  },
  {
    key: "screen_recording",
    settingsKey: "screen_recording",
    labelId: "rexyn.cuaGrant.screenRecording",
    purposeId: "rexyn.cuaGrant.screenRecording.purpose",
    icon: ScreenShare,
  },
];

/** RexynDesktop 字标：授权弹窗里作为可拖拽对象，避免依赖外部图片路径。 */
function RexynMark({ size = 36 }: { size?: number }): ReactElement {
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-[10px] bg-neutral-950 text-white shadow-sm ring-1 ring-white/10"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <span className="font-black leading-none" style={{ fontSize: size * 0.52 }}>
        R
      </span>
    </div>
  );
}

interface RexynCuaGrantDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 授权完成后的回调（两项都已授权）。 */
  onGranted?: () => void;
}

export function RexynCuaGrantDialog({
  open,
  onOpenChange,
  onGranted,
}: RexynCuaGrantDialogProps): ReactElement {
  const { intl } = useZCodeIntl();
  const platform = usePlatform();
  const { status, checking, refresh } = useRexynCuaPermissions({ enabled: open });

  const granted = useCallback(
    (key: RexynCuaPermissionKey): boolean =>
      Boolean(
        status?.available &&
          (key === "accessibility" ? status.accessibility : status.screenRecording),
      ),
    [status],
  );

  const allGranted = granted("accessibility") && granted("screen_recording");

  useEffect(() => {
    if (!open || !allGranted) return;
    onGranted?.();
    onOpenChange(false);
  }, [allGranted, onGranted, onOpenChange, open]);

  const openSettings = useCallback(
    (kind: "accessibility" | "screen_recording"): void => {
      void platform.openRexynCuaPermissionSettings?.(kind);
    },
    [platform],
  );

  const startDrag = useCallback((): void => {
    platform.startRexynCuaAppDrag?.();
  }, [platform]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[560px] gap-0 overflow-hidden p-0">
        <DialogHeader className="gap-3 border-b border-border px-6 pb-5 pt-6">
          <div className="flex items-start gap-3">
            <RexynMark size={44} />
            <div className="min-w-0 flex-1">
              <DialogTitle className="text-ui-lg font-semibold leading-tight">
                {intl.formatMessage({ id: "rexyn.cuaGrant.title" })}
              </DialogTitle>
              <DialogDescription className="mt-1 text-ui-sm text-foreground-subtle">
                {intl.formatMessage({ id: "rexyn.cuaGrant.description" })}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-2.5 px-6 py-5">
          {PERMISSION_ROWS.map((row) => {
            const ok = granted(row.key);
            const Icon = row.icon;
            return (
              <div
                key={row.key}
                className={cn(
                  "flex items-center gap-3 rounded-xl border px-3.5 py-3 transition-colors",
                  ok
                    ? "border-emerald-500/30 bg-emerald-500/[0.06]"
                    : "border-border bg-background hover:border-foreground/20",
                )}
              >
                {/* 未授权时整块可拖：把 app 直接拖进系统设置列表，比"点 + 找路径"自然。 */}
                <div
                  draggable={!ok}
                  onDragStart={(event) => {
                    if (ok) {
                      event.preventDefault();
                      return;
                    }
                    startDrag();
                  }}
                  className={cn(
                    "flex items-center gap-2.5 rounded-lg",
                    ok ? "cursor-default" : "cursor-grab active:cursor-grabbing",
                  )}
                  title={ok ? undefined : intl.formatMessage({ id: "rexyn.cuaGrant.dragHint" })}
                >
                  <RexynMark size={32} />
                  {!ok ? (
                    <GripVertical
                      className="size-4 text-foreground-subtle/50"
                      aria-hidden="true"
                    />
                  ) : null}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-ui-base font-medium">
                    <Icon className="size-3.5 text-foreground-subtle" aria-hidden="true" />
                    {intl.formatMessage({ id: row.labelId })}
                  </div>
                  <div className="mt-0.5 truncate text-ui-sm text-foreground-subtle">
                    {intl.formatMessage({ id: row.purposeId })}
                  </div>
                </div>

                {ok ? (
                  <span className="inline-flex items-center gap-1 text-ui-sm font-medium text-emerald-600 dark:text-emerald-400">
                    <Check className="size-3.5" aria-hidden="true" />
                    {intl.formatMessage({ id: "rexyn.cuaGrant.granted" })}
                  </span>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0 gap-1.5"
                    onClick={() => openSettings(row.settingsKey)}
                  >
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                    {intl.formatMessage({ id: "rexyn.cuaGrant.openSettings" })}
                  </Button>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-between border-t border-border bg-surface/40 px-6 py-3.5">
          <span className="inline-flex items-center gap-1.5 text-ui-xs text-foreground-subtle">
            <span
              className={cn(
                "size-1.5 rounded-full",
                allGranted
                  ? "bg-emerald-500"
                  : checking
                    ? "animate-pulse bg-amber-500"
                    : "bg-foreground-subtle/50",
              )}
              aria-hidden="true"
            />
            {intl.formatMessage({
              id: allGranted
                ? "rexyn.cuaGrant.ready"
                : checking
                  ? "rexyn.cuaGrant.checking"
                  : "rexyn.cuaGrant.waiting",
            })}
          </span>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              {intl.formatMessage({ id: "rexyn.cuaGrant.later" })}
            </Button>
            <Button type="button" size="sm" disabled={checking} onClick={() => void refresh()}>
              {intl.formatMessage({ id: "rexyn.cuaGrant.recheck" })}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
