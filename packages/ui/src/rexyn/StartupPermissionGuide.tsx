/**
 * 启动期系统权限自检。
 *
 * 权限主体是 Rexyn 实际使用的电脑控制运行时（cua-driver）：`REXYN_CUA_MODE=driver`
 * 是默认值，仓库里的 `@zcode/zcode-cua` 只是开源占位包，两者 TCC 主体不同。
 *
 * 产品规则（docs/cua/2026-12-02-cua-startup-permission-check.md）：
 * - macOS 桌面端启动后静默查一次 driver 真值；
 * - 只有确定缺权（available 且某项 false）才出现非模态引导卡；
 * - 用户点「稍后」也是合法选择：收起成一行胶囊，并明确给出
 *   「设置 → 基础设置 → 电脑控制」这条可再次到达的恢复路径；
 * - 授权动作复用 driver 自己的 `permissions grant` 引导，不新增 modal 体系。
 */
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { Accessibility, Monitor, ScreenShare, ShieldAlert, X } from "lucide-react";
import type { RexynCuaPermissionStatus } from "@zcode/shared";
import { Button } from "@/components/ui/button.js";
import { toast } from "@/components/ui/toast.js";
import { usePlatform } from "@/hooks/usePlatform.js";
import { useRexynCuaPermissions } from "@/hooks/useRexynCuaPermissions.js";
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
/** 运行时未安装是"能力缺口"而非"缺权"，用独立签名参与同一套 24h 去重。 */
const DRIVER_MISSING_SIGNATURE = "cua-driver-missing";

const PERMISSION_ROWS: Array<{
  key: RexynCuaPermissionKey;
  label: string;
  purpose: string;
  icon: typeof Accessibility;
}> = [
  {
    key: "accessibility",
    label: "辅助功能 (Accessibility)",
    purpose: "读取界面元素并代你点击、输入",
    icon: Accessibility,
  },
  {
    key: "screen_recording",
    label: "屏幕录制 (Screen Recording)",
    purpose: "截取屏幕画面用于识别界面",
    icon: ScreenShare,
  },
];

type GuidePhase =
  | { kind: "idle" }
  | { kind: "gated"; status: RexynCuaPermissionStatus; missing: RexynCuaPermissionKey[] }
  | { kind: "granting"; status: RexynCuaPermissionStatus; missing: RexynCuaPermissionKey[] }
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
  const platform = usePlatform();
  const supported = Boolean(isDesktop && isMacDesktop && platform.rexynCuaPermissions);
  const { status, granting, refresh, grant } = useRexynCuaPermissions({
    enabled: supported,
    // 启动卡要求首帧后 1.2s 再查，避免与启动资源竞争；挂载即查会重复一次。
    refreshOnMount: false,
  });

  const [phase, setPhase] = useState<GuidePhase>({ kind: "idle" });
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
        // 未安装同样按签名去重：否则每次启动都弹同一张卡，用户会当成噪音。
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

  // 真值变化 → 界面状态。granting 期间的中间值由 handleGrant 收尾，避免卡片在中途闪回。
  useEffect(() => {
    if (!status) return;
    if (phaseRef.current.kind === "granting") return;
    applyFreshStatus(status, {
      allowCollapsedEntry: phaseRef.current.kind !== "gated",
      attemptReturned: false,
    });
  }, [status, applyFreshStatus]);

  const handleLater = useCallback((): void => {
    const current = phaseRef.current;
    if (current.kind !== "gated") return;
    writeSystemPermissionDismissal(permissionGapSignature(current.missing));
    setPhase({ kind: "collapsed", status: current.status, missing: current.missing });
    setLastAttemptWithoutPermission(false);
    toast(`之后可在「${SETTINGS_PATH}」重新授权。`, {
      durationMs: 8_000,
      position: "top-center",
      dismissible: true,
      actionLabel: "打开设置",
      onAction: onOpenSettings,
    });
  }, [onOpenSettings]);

  const handleGrant = useCallback(async (): Promise<void> => {
    const current = phaseRef.current;
    if (current.kind !== "gated" && current.kind !== "collapsed") return;
    const pendingStatus = current.status;
    const pendingMissing = current.missing;
    setPhase({ kind: "granting", status: pendingStatus, missing: pendingMissing });
    setLastAttemptWithoutPermission(false);
    const finalStatus = await grant();
    if (!finalStatus) {
      // main 没有给出结果：回到缺权态，不把卡片卡在 loading。
      setPhase({ kind: "gated", status: pendingStatus, missing: pendingMissing });
      return;
    }
    if (resolveSystemPermissionView(finalStatus).kind === "satisfied") {
      toast("系统权限已就绪，电脑控制可以用了。", { durationMs: 4_000 });
    }
    applyFreshStatus(finalStatus, { allowCollapsedEntry: false, attemptReturned: true });
  }, [applyFreshStatus, grant]);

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

  if (!supported) return null;

  if (phase.kind === "collapsed") {
    return (
      <div className="fixed bottom-4 right-4 z-[60] flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-full border border-amber-500/40 bg-card px-3 py-1.5 text-ui-sm text-foreground shadow-lg">
        <ShieldAlert className="size-3.5 shrink-0 text-amber-600" aria-hidden="true" />
        <span className="whitespace-nowrap">系统权限未授权</span>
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
          aria-label="暂时隐藏权限提醒"
          className="cursor-pointer rounded-full p-0.5 text-foreground-subtle outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring"
          onClick={handleDismissCollapsed}
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </div>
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
            <h2 className="text-ui-base font-semibold">电脑控制运行时还没有安装</h2>
            <p className="mt-1 text-ui-sm leading-relaxed text-foreground-subtle">
              当前机器上找不到 cua-driver（{phase.status.driver}），所以还无法代你操作桌面。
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
            {phase.status.nextStep ?? `也可以在「${SETTINGS_PATH}」里重新检查。`}
          </p>
          <Button type="button" size="sm" onClick={onOpenSettings}>
            打开设置
          </Button>
        </div>
      </section>
    );
  }

  if (phase.kind !== "gated" && phase.kind !== "granting") return null;

  const busy = granting || phase.kind === "granting";

  return (
    <section
      aria-label="系统权限自检"
      className="fixed bottom-4 right-4 z-[60] w-[380px] max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-card p-4 text-foreground shadow-lg"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) {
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
          <h2 className="text-ui-base font-semibold">电脑控制还没有系统权限</h2>
          <p className="mt-1 text-ui-sm leading-relaxed text-foreground-subtle">
            代你操作桌面需要下面两项授权。授权一次后长期有效，随时可在设置里收回。
          </p>
        </div>
        <button
          type="button"
          aria-label="稍后处理"
          className="cursor-pointer rounded-md p-1 text-foreground-subtle outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring"
          onClick={handleLater}
          disabled={busy}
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
                <div className="truncate text-ui-sm font-medium">{row.label}</div>
                <div className="truncate text-ui-xs text-foreground-subtle">{row.purpose}</div>
              </div>
              <StatusPill tone={tone} dot>
                {granted ? "已授权" : "未授权"}
              </StatusPill>
            </div>
          );
        })}
      </div>

      {lastAttemptWithoutPermission && !busy ? (
        <p
          role="status"
          className="mt-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 text-ui-xs leading-relaxed text-amber-700 dark:text-amber-400"
        >
          仍未看到授权。可在 <span className="font-medium">{SETTINGS_PATH}</span>{" "}
          里重新检查，或再试一次。
        </p>
      ) : (
        <p className="mt-2.5 text-ui-xs leading-relaxed text-foreground-subtle">
          也可以稍后处理：之后在{" "}
          <span className="font-medium text-foreground-subtle">{SETTINGS_PATH}</span> 中重新授权。
        </p>
      )}

      <div className="mt-3 flex items-center justify-between gap-2">
        <button
          type="button"
          className="cursor-pointer rounded-md px-1 py-0.5 text-ui-xs text-foreground-subtle underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          onClick={onOpenSettings}
        >
          打开设置中的电脑控制
        </button>
        <div className="flex shrink-0 items-center gap-2">
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={handleLater}>
            稍后
          </Button>
          <Button type="button" size="sm" disabled={busy} onClick={() => void handleGrant()}>
            {busy ? "等待系统授权…" : "去授权"}
          </Button>
        </div>
      </div>
    </section>
  );
}
