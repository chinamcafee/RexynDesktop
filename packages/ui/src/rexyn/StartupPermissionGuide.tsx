/**
 * 启动期系统权限自检。
 *
 * 电脑控制是 RexynDesktop 的内置能力（引擎为 RexynDesktop-CUA）；startup 只做
 * 静默自检，缺权时给一张非模态引导卡，真正的授权由 Rexyn 风格的中文弹窗完成。
 *
 * 产品规则（docs/cua/2026-12-02-cua-startup-permission-check.md）：
 * - macOS 桌面端启动后静默查一次内置引擎真值；
 * - 只有确定缺权才出现引导卡；
 * - 用户点「稍后」收起为一行胶囊，并保留「设置 → 基础设置 → 电脑控制」的直达入口；
 * - 不调用上游的英文权限引导窗口。
 */
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { Accessibility, Monitor, ScreenShare, ShieldAlert, X } from "lucide-react";
import type { RexynCuaPermissionStatus } from "@zcode/shared";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { toast } from "@/components/ui/toast.js";
import { usePlatform } from "@/hooks/usePlatform.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { useRexynCuaPermissions } from "@/hooks/useRexynCuaPermissions.js";
import { RexynCuaGrantDialog } from "@/rexyn/RexynCuaGrantDialog.js";
import { StatusPill, type Tone } from "@/rexyn/workbench/cards.js";
import {
  clearSystemPermissionDismissal,
  permissionGapSignature,
  readSystemPermissionDismissal,
  resolveSystemPermissionView,
  shouldCollapseGuideOnStartup,
  writeSystemPermissionDismissal,
  type RexynCuaPermissionKey,
} from "@/rexyn/startupPermission.js";

/** 首帧渲染完成后再查，避免与启动资源竞争；用户此时已在看界面。 */
const STARTUP_CHECK_DELAY_MS = 1_200;

const SETTINGS_PATH = "设置 → 基础设置 → 电脑控制";
/**
 * 开发形态（vite dev）不内置引擎是常态：不要弹"请重新安装"的卡，
 * 也不要把开发环境配置问题当成用户的安装事故。设置页仍可手动检查。
 */
const DEV_RUNTIME = Boolean(import.meta.env.DEV);
/** 引擎刚被替换/更新时可能瞬时不可用；出现缺卡后自动复检一次。 */
const DRIVER_MISSING_RECHECK_MS = 5_000;
/** 引擎未就绪是"能力缺口"而非"缺权"，用独立签名参与同一套 24h 去重。 */
const DRIVER_MISSING_SIGNATURE = "rexyn-cua-missing";

const PERMISSION_ROWS: Array<{
  key: RexynCuaPermissionKey;
  labelId: string;
  purposeId: string;
  icon: typeof Accessibility;
}> = [
  {
    key: "accessibility",
    labelId: "rexyn.cuaGrant.accessibility",
    purposeId: "rexyn.cuaGrant.accessibility.purpose",
    icon: Accessibility,
  },
  {
    key: "screen_recording",
    labelId: "rexyn.cuaGrant.screenRecording",
    purposeId: "rexyn.cuaGrant.screenRecording.purpose",
    icon: ScreenShare,
  },
];

type GuidePhase =
  | { kind: "idle" }
  | { kind: "gated"; status: RexynCuaPermissionStatus; missing: RexynCuaPermissionKey[] }
  | { kind: "collapsed"; status: RexynCuaPermissionStatus; missing: RexynCuaPermissionKey[] }
  | { kind: "runtime-missing"; status: RexynCuaPermissionStatus };

interface StartupPermissionGuideProps {
  isDesktop?: boolean;
  isMacDesktop?: boolean;
  /** 直达设置页「电脑控制」分区。由 App 注入，保证与其它设置入口同一条路径。 */
  onOpenSettings: () => void;
}

function permissionGranted(
  status: RexynCuaPermissionStatus,
  key: RexynCuaPermissionKey,
): boolean {
  return key === "accessibility" ? status.accessibility : status.screenRecording;
}

export function StartupPermissionGuide({
  isDesktop = false,
  isMacDesktop = false,
  onOpenSettings,
}: StartupPermissionGuideProps): ReactElement | null {
  const { intl } = useZCodeIntl();
  const platform = usePlatform();
  const supported = Boolean(isDesktop && isMacDesktop && platform.rexynCuaPermissions);
  const { status, refresh } = useRexynCuaPermissions({
    enabled: supported,
    // 启动卡要求首帧后 1.2s 再查，避免与启动资源竞争；挂载即查会重复一次。
    refreshOnMount: false,
  });

  const [phase, setPhase] = useState<GuidePhase>({ kind: "idle" });
  const [grantDialogOpen, setGrantDialogOpen] = useState(false);
  const [lastAttemptWithoutPermission, setLastAttemptWithoutPermission] = useState(false);
  const phaseRef = useRef<GuidePhase>(phase);
  phaseRef.current = phase;

  /** 把一次新鲜真值应用到界面；启动时不写 dismissal，避免静默期反复弹卡。 */
  const applyFreshStatus = useCallback(
    (
      next: RexynCuaPermissionStatus,
      options: { allowCollapsedEntry: boolean; attemptReturned: boolean },
    ): void => {
      const view = resolveSystemPermissionView(next);
      if (view.kind === "satisfied") {
        clearSystemPermissionDismissal();
        setLastAttemptWithoutPermission(false);
        setPhase({ kind: "idle" });
        return;
      }
      if (view.kind === "runtime-missing") {
        setLastAttemptWithoutPermission(false);
        if (DEV_RUNTIME) {
          // 开发形态缺引擎：静默，只在设置页里体现。
          setPhase({ kind: "idle" });
          return;
        }
        // 未就绪同样按签名去重：否则每次启动都弹同一张卡，用户会当成噪音。
        setPhase(
          options.allowCollapsedEntry &&
            shouldCollapseGuideOnStartup(
              readSystemPermissionDismissal(),
              DRIVER_MISSING_SIGNATURE,
            )
            ? { kind: "idle" }
            : { kind: "runtime-missing", status: next },
        );
        return;
      }
      if (view.kind !== "gated") {
        setPhase({ kind: "idle" });
        return;
      }
      const signature = permissionGapSignature(view.missing);
      const collapse =
        options.allowCollapsedEntry &&
        shouldCollapseGuideOnStartup(readSystemPermissionDismissal(), signature);
      setLastAttemptWithoutPermission(options.attemptReturned);
      setPhase({
        kind: collapse ? "collapsed" : "gated",
        status: next,
        missing: view.missing,
      });
    },
    [],
  );

  // 启动后延迟一次；hook 自己负责 focus 复查与去重。
  useEffect(() => {
    if (!supported) return;
    const timer = window.setTimeout(() => {
      void refresh();
    }, STARTUP_CHECK_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [supported, refresh]);

  // 引擎缺卡出现后持续复检（最多 6 次 / 30s）：应用被替换或更新时路径会短暂消失，
  // 只查一次的话，恢复得晚一点卡片就永远挂在那里。
  useEffect(() => {
    if (phase.kind !== "runtime-missing" || DEV_RUNTIME) return;
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      void refresh();
      if (attempts >= 6) window.clearInterval(timer);
    }, DRIVER_MISSING_RECHECK_MS);
    return () => window.clearInterval(timer);
  }, [phase.kind, refresh]);

  // 真值变化 → 界面状态。授权弹窗打开期间的中间值不改变卡片，关闭后统一应用。
  useEffect(() => {
    if (!status) return;
    if (grantDialogOpen) return;
    applyFreshStatus(status, {
      allowCollapsedEntry: phaseRef.current.kind !== "gated",
      attemptReturned: false,
    });
  }, [status, applyFreshStatus, grantDialogOpen]);

  const handleLater = useCallback((): void => {
    const current = phaseRef.current;
    if (current.kind !== "gated") return;
    writeSystemPermissionDismissal(permissionGapSignature(current.missing));
    setPhase({ kind: "collapsed", status: current.status, missing: current.missing });
    setLastAttemptWithoutPermission(false);
    toast(intl.formatMessage({ id: "rexyn.cuaGuide.toast" }, { path: SETTINGS_PATH }), {
      durationMs: 8_000,
      position: "top-center",
      dismissible: true,
      actionLabel: "打开设置",
      onAction: onOpenSettings,
    });
  }, [intl, onOpenSettings]);

  const handleExpand = useCallback((): void => {
    const current = phaseRef.current;
    if (current.kind !== "collapsed") return;
    setPhase({ kind: "gated", status: current.status, missing: current.missing });
  }, []);

  const handleDismissCollapsed = useCallback((): void => {
    setPhase({ kind: "idle" });
  }, []);

  const handleDismissRuntimeMissing = useCallback((): void => {
    // 关闭即视为"知道了"：24h 内不再弹同一张卡，但仍可从设置页手动检查。
    writeSystemPermissionDismissal(DRIVER_MISSING_SIGNATURE);
    setPhase({ kind: "idle" });
  }, []);

  const handleGranted = useCallback((): void => {
    clearSystemPermissionDismissal();
    setLastAttemptWithoutPermission(false);
    setPhase({ kind: "idle" });
    toast(intl.formatMessage({ id: "rexyn.cuaGuide.readyToast" }), { durationMs: 3_000 });
  }, [intl]);

  const handleGrantDialogOpenChange = useCallback((open: boolean): void => {
    setGrantDialogOpen(open);
    if (open) setLastAttemptWithoutPermission(false);
  }, []);

  if (!supported) return null;

  if (phase.kind === "collapsed") {
    return (
      <>
        <div className="fixed bottom-4 right-4 z-[60] flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-full border border-amber-500/40 bg-card px-3 py-1.5 text-ui-sm text-foreground shadow-lg">
          <ShieldAlert className="size-3.5 shrink-0 text-amber-600" aria-hidden="true" />
          <span className="whitespace-nowrap">{intl.formatMessage({ id: "rexyn.cuaGuide.collapsed" })}</span>
          <button
            type="button"
            className="cursor-pointer rounded-full px-1.5 py-0.5 font-medium text-primary outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring"
            onClick={handleExpand}
          >
            查看
          </button>
          <button
            type="button"
            className="cursor-pointer rounded-full px-1.5 py-0.5 text-foreground-subtle outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring"
            onClick={onOpenSettings}
          >
            去设置
          </button>
          <button
            type="button"
            aria-label={intl.formatMessage({ id: "rexyn.cuaGuide.hide" })}
            className="cursor-pointer rounded-full p-0.5 text-foreground-subtle outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring"
            onClick={handleDismissCollapsed}
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
        <RexynCuaGrantDialog
          open={grantDialogOpen}
          onOpenChange={handleGrantDialogOpenChange}
          onGranted={handleGranted}
        />
      </>
    );
  }

  if (phase.kind === "runtime-missing") {
    return (
      <section
        aria-label="系统权限自检"
        className="fixed bottom-4 right-4 z-[60] w-[380px] max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-card p-4 text-foreground shadow-lg"
      >
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600">
            <Monitor className="size-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-ui-base font-semibold">{intl.formatMessage({ id: "rexyn.cuaGuide.runtimeMissingTitle" })}</h2>
            <p className="mt-1 text-ui-sm leading-relaxed text-foreground-subtle">
              {intl.formatMessage({ id: "rexyn.cuaGuide.runtimeMissingDescription" })}
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭"
            className="cursor-pointer rounded-md p-1 text-foreground-subtle outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring"
            onClick={handleDismissRuntimeMissing}
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="mt-3 flex items-center justify-between gap-2">
          <p className="text-ui-xs text-foreground-subtle">
            {phase.status.nextStep ?? `可在「${SETTINGS_PATH}」里重新检查。`}
          </p>
          <Button type="button" size="sm" onClick={onOpenSettings}>
            打开设置
          </Button>
        </div>
      </section>
    );
  }

  if (phase.kind !== "gated") return null;

  return (
    <>
      <section
        aria-label="系统权限自检"
        className={cn(
          "fixed bottom-4 right-4 z-[60] w-[380px] max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-card p-4 text-foreground shadow-lg",
          grantDialogOpen && "invisible",
        )}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            handleLater();
          }
        }}
      >
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600">
            <Monitor className="size-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-ui-base font-semibold">{intl.formatMessage({ id: "rexyn.cuaGuide.title" })}</h2>
            <p className="mt-1 text-ui-sm leading-relaxed text-foreground-subtle">
              {intl.formatMessage({ id: "rexyn.cuaGuide.description" })}
            </p>
          </div>
          <button
            type="button"
            aria-label="稍后处理"
            className="cursor-pointer rounded-md p-1 text-foreground-subtle outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring"
            onClick={handleLater}
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-3 space-y-2">
          {PERMISSION_ROWS.map((row) => {
            const granted = permissionGranted(phase.status, row.key);
            const Icon = row.icon;
            const tone: Tone = granted ? "success" : "danger";
            return (
              <div
                key={row.key}
                className="flex items-center gap-2.5 rounded-lg border border-border bg-background px-2.5 py-2"
              >
                <Icon className="size-3.5 shrink-0 text-foreground-subtle" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-ui-sm font-medium">
                    {intl.formatMessage({ id: row.labelId })}
                  </div>
                  <div className="truncate text-ui-xs text-foreground-subtle">
                    {intl.formatMessage({ id: row.purposeId })}
                  </div>
                </div>
                <StatusPill tone={tone} dot>
                  {intl.formatMessage({
                    id: granted ? "rexyn.cuaGrant.granted" : "rexyn.cuaGrant.notGranted",
                  })}
                </StatusPill>
              </div>
            );
          })}
        </div>

        {lastAttemptWithoutPermission ? (
          <p
            role="status"
            className="mt-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 text-ui-xs leading-relaxed text-amber-700 dark:text-amber-400"
          >
            {intl.formatMessage({ id: "rexyn.cuaGuide.retryHint" }, { path: SETTINGS_PATH })}
          </p>
        ) : (
          <p className="mt-2.5 text-ui-xs leading-relaxed text-foreground-subtle">
            {intl.formatMessage({ id: "rexyn.cuaGuide.pendingHint" }, { path: SETTINGS_PATH })}
          </p>
        )}

        <div className="mt-3 flex items-center justify-between gap-2">
          <button
            type="button"
            className="cursor-pointer rounded-md px-1 py-0.5 text-ui-xs text-foreground-subtle underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            onClick={onOpenSettings}
          >
            {intl.formatMessage({ id: "rexyn.cuaGuide.openSettings" })}
          </button>
          <div className="flex shrink-0 items-center gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={handleLater}>
              稍后
            </Button>
            <Button type="button" size="sm" onClick={() => setGrantDialogOpen(true)}>
              去授权
            </Button>
          </div>
        </div>
      </section>
      <RexynCuaGrantDialog
        open={grantDialogOpen}
        onOpenChange={handleGrantDialogOpenChange}
        onGranted={handleGranted}
      />
    </>
  );
}
