import { OrderReconcile } from "./OrderReconcile.js";
import { UnifiedTodoPanel, type UnifiedTodoViewData } from "../delivery/UnifiedTodoPanel.js";
import { DeploymentTiming } from "../DeploymentTiming.js";
import { AUTHORITY_FOCUS, AuthorityPanel } from "../AuthorityPanel.js";
import { queueSessionPrompt } from "../sessionPromptBus.js";
import { logger } from "@/logger.js";
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ChevronRight,
  CircleCheck,
  ClipboardCheck,
  CloudOff,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { cn } from "@/components/lib/utils.js";
import { useOptionalPlatform } from "@/hooks/usePlatform.js";
import { Button } from "@/components/ui/button.js";
import { Checkbox } from "@/components/ui/checkbox.js";
import { Input } from "@/components/ui/input.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import type { DeploymentProject } from "../useDeploymentProjects.js";
import {
  retirementHelp,
  useRetirement,
  useRetirementText,
  type RetirementItem,
  type RetirementPlan,
} from "./useRetirement.js";

function PlanLine({ item }: { item: RetirementItem }) {
  const t = useRetirementText();
  const { kind, id, effect, state, reason } = item;
  const info = [item.vendor, item.region, item.identityId, item.parent].filter(Boolean).join(" · ");
  const human = [
    "already_absent",
    "adopted",
    "persistent_data",
    "existing_or_unproven",
    "no_creation_receipts",
    "verify_billing",
    "verification_required",
    "purchase_declined",
    "purchase_not_sent",
    "dependency_pending",
    "purchase_unknown",
    "execution_busy",
  ].includes(reason ?? "");
  const detail = ["sessions", "access", "ledger", "billing", "external", "workspace"].includes(kind)
    ? ""
    : id;
  return (
    <li className="flex min-w-0 items-start gap-2 py-2 text-ui-caption">
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="font-medium text-foreground">
            {t("kind." + kind)}
            {item.count ? " · " + item.count : ""}
          </span>
          {detail && (
            <span className="min-w-0 font-mono text-ui-sm break-all text-foreground-subtle">
              {detail}
            </span>
          )}
        </div>
        {item.refund ? (
          <div className="mt-1 tabular-nums">
            <span className="font-medium">
              {t("refund", {
                amount: (item.refund.amountMinor / 100).toFixed(2),
                currency: item.refund.currency,
              })}
            </span>
            <p className="text-foreground-subtle">
              {t("term", { time: new Date(item.refund.termEnd).toLocaleString() })}
            </p>
          </div>
        ) : null}
        {info && <div className="mt-0.5 break-all text-foreground-subtle">{info}</div>}
        {human && <div className="mt-0.5 text-foreground-subtle">{t("reason." + reason)}</div>}
      </div>
      <span
        className={cn(
          "flex shrink-0 items-center gap-1",
          state === "done"
            ? "text-success"
            : effect === "release"
              ? "text-destructive"
              : state === "submitted"
                ? "text-warning"
                : "text-foreground-subtle",
        )}
      >
        {state === "done" && <CircleCheck className="size-3.5" aria-hidden />}
        {kind === "order_approval"
          ? t(state === "done" ? "quoteClosed" : "closeQuote")
          : state === "submitted"
            ? t("pending")
            : state === "done"
              ? t("result." + effect)
              : t("effect." + effect)}
      </span>
    </li>
  );
}
function PlanItems({ plan, confirming }: { plan: RetirementPlan; confirming: boolean }) {
  const t = useRetirementText();
  const actions = plan.actions.filter(
    (i) => i.effect !== "retain" && (!confirming || i.effect === "release"),
  );
  const retained = plan.actions.filter((i) => i.effect === "retain");
  return (
    <>
      {(
        [
          ["steps", actions],
          ["remain", retained],
        ] as const
      ).map(([title, items]) =>
        !items.length || (confirming && title === "remain") ? null : (
          <section key={title} className="space-y-1">
            <h3 className="text-ui-sm font-medium text-foreground-subtle">
              {t(title)} · {items.length}
            </h3>
            <ul className="divide-y divide-border rounded-xl border border-border px-3">
              {items.map((i) => (
                <PlanLine item={i} key={[i.kind, i.id, i.parent].join("/")} />
              ))}
            </ul>
          </section>
        ),
      )}
    </>
  );
}

type Props = {
  finish?: () => void;
  project: DeploymentProject;
  close: () => void;
  remove: () => void;
  unifiedTodo?: UnifiedTodoViewData;
};
export function RetirementDialog({ project, close, remove, finish, unifiedTodo }: Props) {
  const t = useRetirementText();
  const { busy, failure, plan, run, retry, notice } = useRetirement(project);
  const platform = useOptionalPlatform();
  const canClearCloudLogin = typeof platform?.clearEmbeddedBrowserData === "function";
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const [checked, setChecked] = useState(false);
  const [clearCloudLogin, setClearCloudLogin] = useState(false);
  const [expired, setExpired] = useState(false);
  const [verified, setVerified] = useState(false);
  const autoReleaseRef = useRef(false);
  const autoOpenedRef = useRef("");
  useEffect(() => {
    setConfirming(false);
    setChecked(false);
    setClearCloudLogin(false);
    setTyped("");
    setVerified(false);
  }, [plan?.id, plan?.digest, plan?.version, project.id]);
  const agentRelease =
    plan?.nextAction?.kind === "console_release" && plan?.nextAction?.class === "agent_task";
  const consoleResolve =
    plan?.state === "blocked" &&
    plan?.code === "permission_required" &&
    (agentRelease || plan?.nextAction?.kind === "resume_retirement");
  const grantGate =
    plan?.code === "permission_required" && !!plan.permissionActions?.length && !consoleResolve;
  const permissionGate = grantGate || !!plan?.blockers.includes("permission_required");
  const showGrant =
    !consoleResolve && (permissionGate || plan?.code?.startsWith("authority_"));
  const review = plan?.state === "review";
  const resume = plan?.state === "blocked";
  const running = plan?.state === "running";
  const released = plan?.state === "complete";
  const conflicts = plan?.blockers ?? [];
  const hasRefund = plan?.actions.some((a) => a.refund && a.effect === "release");
  const canDecide =
    !!plan &&
    !plan.reprice &&
    conflicts.length === 0 &&
    (!grantGate || verified) &&
    ((review && plan.canApprove !== false && !expired) || resume);
  const canPause = review && plan?.canPause === true && !expired && !plan.cloudWrite;
  const challenge = confirming && canDecide;
  const failed = !!failure;
  const active = !!busy;
  const waiting = busy === "saving";
  useEffect(() => {
    if (!plan || plan.state !== "review") {
      setExpired(false);
      return;
    }
    const remaining = Date.parse(plan.expiresAt) - Date.now();
    setExpired(remaining <= 0);
    if (remaining <= 0) return;
    if (remaining > 2147483647) return;
    const timer = window.setTimeout(() => setExpired(true), remaining);
    return () => window.clearTimeout(timer);
  }, [plan]);
  const openReleaseSession = () => {
    const session = project.source_session_id;
    if (!plan || !session) {
      logger.lifecycle.warn("[rexyn-release-session] missing session or plan", {
        session: session ?? null,
        hasPlan: Boolean(plan),
      });
      return;
    }
    const targets = (plan.consoleRelease ?? []).join("、");
    logger.lifecycle.info("[rexyn-release-session] open original session", {
      session,
      deploymentId: plan.deploymentId,
      targets,
    });
    queueSessionPrompt(
      session,
      "继续完成退役回收：先调用 rexyn_retirement_status(deployment_id=\"" +
        plan.deploymentId +
        "\", project_id=\"" +
        plan.projectId +
        "\", environment_id=\"" +
        plan.environmentId +
        "\") 读取 nextAction。若为 console_release 代理任务，先 rexyn_agent_task_claim，再用 $control-browser（Browser Use；控件不可达或被遮挡时在同一右侧标签切 Computer Use）在右侧内置浏览器按清单逆序释放剩余精确资源" +
        (targets ? "（" + targets + "）" : "") +
        "，删除后 rexyn_agent_task_report 并轮询 rexyn_retirement_status 等内核只读回读验收；若控制台无法直接删除，调 rexyn_cloud_grant(vendor_id, identity_id, retirement_id, project_id, environment_id, deployment_id) 取一次性 console_policy，创建绑定一次并 rexyn_cloud_grants_sync 后轮询退役状态由内核 SDK 释放。禁止拆多次补权、解绑/删除已有策略或跳过内核回读。",
    );
    window.dispatchEvent(
      new CustomEvent(AUTHORITY_FOCUS, {
        detail: { deploymentId: plan.deploymentId, session },
      }),
    );
    close();
  };
  // 用户在退役对话框签署/继续后，一旦内核因删除权限被拒转入 console_release，
  // 自动把会话切到前台并投递继续提示（同一会话仍走正常 LLM 回合，不额外起脚本）。
  useEffect(() => {
    if (!plan || !resume || !project.source_session_id) return;
    if (plan.state !== "blocked" || plan.code !== "permission_required") return;
    if (plan.nextAction?.kind !== "console_release" && plan.nextAction?.kind !== "resume_retirement") return;
    if (!autoReleaseRef.current || autoOpenedRef.current === plan.id) return;
    autoOpenedRef.current = plan.id;
    autoReleaseRef.current = false;
    logger.lifecycle.info("[rexyn-release-session] auto open session after retirement approval", {
      retirement: plan.id,
      session: project.source_session_id,
      taskKind: plan.nextAction?.kind,
    });
    openReleaseSession();
  }, [plan?.id, plan?.version, plan?.state, plan?.code, plan?.nextAction?.kind, plan?.consoleRelease?.length, resume, project.source_session_id]);
  const choose = () => {
    setTyped("");
    setChecked(false);
    setClearCloudLogin(false);
    setConfirming(true);
  };
  const decide = () => {
    if (!plan || !challenge || typed !== project.name || (plan.cloudWrite && !checked)) return;
    if (review && !(Date.now() < Date.parse(plan.expiresAt))) {
      setExpired(true);
      setChecked(false);
      setTyped("");
      setConfirming(false);
      return;
    }
    const clearLogin = clearCloudLogin;
    autoReleaseRef.current = true;
    setConfirming(false);
    setClearCloudLogin(false);
    void run({
      type: "decide",
      action: resume ? "resume" : "approve",
      plan,
      name: typed,
      acknowledged: checked,
    }).then(async (ok) => {
      if (!ok || !clearLogin) return;
      try {
        await platform?.clearEmbeddedBrowserData?.("all");
      } catch {
        // 清理失败不改变已提交的退役结果；可在设置里重试清理。
      }
    });
  };
  const status = plan?.state;
  const label = plan?.canRemove ? t("ready") : status ? t(status) : "";
  const notices = [
    ...conflicts,
    ...(plan?.code && plan.code !== "batch_complete" ? [plan.code] : []),
  ];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !waiting) close();
      }}
    >
      <DialogContent
        className="flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-xl flex-col overflow-hidden sm:p-5"
        showCloseButton={!waiting}
      >
        <DialogHeader className="shrink-0 gap-1 pr-6 text-left">
          <DialogTitle>{challenge ? t("confirmTitle") : t("title")}</DialogTitle>
          <DialogDescription className="break-all">
            {project.name} · {project.environment.toUpperCase()} · {project.provider}
          </DialogDescription>
        </DialogHeader>
        <div
          className="min-h-0 space-y-4 overflow-y-auto overscroll-contain pr-1 text-ui-caption"
          key={challenge ? "confirmation" : (plan?.id ?? "start")}
        >
          {unifiedTodo ? <UnifiedTodoPanel data={unifiedTodo} /> : null}
          {busy ? (
            <div role="status" className="flex items-center gap-2 py-6 text-foreground-subtle">
              <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />
              {t(busy)}
            </div>
          ) : failed ? (
            <div
              role="alert"
              className="rounded-xl bg-destructive-surface p-3 break-words text-destructive-surface-foreground"
            >
              {failure}
            </div>
          ) : !plan ? (
            <div className="space-y-2">
              <h3 className="text-ui-caption font-medium">{t("choose")}</h3>
              {(["reconcile", "destroy"] as const).map((mode) => {
                const Icon = mode === "reconcile" ? ClipboardCheck : CloudOff;
                return (
                  <button
                    key={mode}
                    aria-label={t(mode)}
                    className="flex w-full items-center gap-3 rounded-xl border border-border p-3 text-left hover:bg-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none"
                    onClick={() => void run({ type: "plan", mode })}
                  >
                    <Icon className="size-4 shrink-0 text-foreground-subtle" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{t(mode)}</span>
                      <span className="mt-1 block text-foreground-subtle">{t(mode + "Hint")}</span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-foreground-subtle" aria-hidden />
                  </button>
                );
              })}
              <div className="flex items-center gap-1.5 pt-1 text-foreground-subtle">
                <ShieldCheck className="size-3.5" aria-hidden />
                {t("readOnly")}
              </div>
            </div>
          ) : (
            <>
              {notice && !challenge ? (
                <div role="status" className="break-words rounded-lg bg-surface p-2 text-warning">
                  {notice}
                </div>
              ) : null}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span
                    role="status"
                    className={cn(
                      "flex items-center gap-1.5 font-medium",
                      released
                        ? "text-success"
                        : resume || conflicts.length
                          ? "text-warning"
                          : "text-foreground",
                    )}
                  >
                    {running ? (
                      <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />
                    ) : released ? (
                      <CircleCheck className="size-4" aria-hidden />
                    ) : plan.cloudWrite ? (
                      <AlertTriangle className="size-4 text-warning" aria-hidden />
                    ) : (
                      <ShieldCheck className="size-4" aria-hidden />
                    )}
                    {conflicts.length ? t("stop") : label}
                  </span>
                  <span className="text-ui-sm tabular-nums text-foreground-subtle">
                    {review
                      ? t("expires", {
                          time: new Date(plan.expiresAt).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          }),
                        })
                      : t("status", { done: plan.completed, total: plan.actions.length })}
                  </span>
                </div>
                {running && (
                  <>
                    <progress
                      className="h-1.5 w-full accent-primary"
                      aria-label={t("steps")}
                      max={plan.actions.length}
                      value={plan.completed}
                    />
                    <p className="text-foreground-subtle">{t("delay")}</p>
                  </>
                )}
                {review &&
                  !expired &&
                  !conflicts.length &&
                  plan.actions.some((a) => a.kind === "order_check") && (
                    <p className="text-foreground-subtle">{t("proofHint")}</p>
                  )}
                {review && expired && (
                  <p role="alert" className="text-warning">
                    {t("stale")}
                  </p>
                )}
                {released && <p>{t("completeHint")}</p>}
                {plan.batch ? (
                  <div className="rounded-lg bg-warning-surface p-2 text-ui-sm text-warning-surface-foreground">
                    <p>{t("batchHint")}</p>
                    <code className="break-all">{plan.batch.reasons.join(" · ")}</code>
                  </div>
                ) : null}
                {plan.history?.length ? (
                  <details>
                    <summary className="cursor-pointer">
                      {t("prev", { count: plan.history.length })}
                    </summary>
                    {plan.history.map((h) => (
                      <div
                        className="mt-1 break-all text-ui-caption text-foreground-subtle"
                        key={h.id}
                      >
                        {h.id} · {h.completed} · {h.digest}
                      </div>
                    ))}
                  </details>
                ) : null}
                {conflicts.some((k) =>
                  ["order_pending", "order_conflict", "purchase_unknown"].includes(k),
                ) ? (
                  <OrderReconcile key={plan.id} origin={plan} />
                ) : null}
                {review &&
                !challenge &&
                plan.mode === "destroy" &&
                !plan.batch &&
                conflicts.length > 0 &&
                !canPause ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={active}
                    onClick={() => void run({ type: "plan", mode: "destroy", batch: true })}
                  >
                    {t("batchChoice")}
                  </Button>
                ) : null}
                {!plan.cloudWrite && review && (
                  <p className="text-foreground-subtle">{t("safe")}</p>
                )}
                {notices.map((code) => (
                  <div
                    key={code}
                    role="alert"
                    className="rounded-xl border border-warning/40 p-3 break-words"
                  >
                    {code === "cloud_still_present" && (
                      <div className="mb-1 font-medium">{t("reason.cloud_still_present")}</div>
                    )}
                    <div>{t("help." + retirementHelp(code))}</div>
                    {code === "permission_required" && !!plan.permissionActions?.length && (
                      <div className="mt-2 space-y-1">
                        <p className="font-medium">{t("permissionCheck")}</p>
                        {plan.permissionActions.map((action) => (
                          <code className="block break-all text-ui-sm" key={action}>
                            {action}
                          </code>
                        ))}
                      </div>
                    )}
                    <div className="mt-1 font-mono text-ui-sm break-all text-foreground-subtle">
                      {code}
                    </div>
                  </div>
                ))}
              </div>
              {consoleResolve ? (
                <div role="status" className="rounded-xl border border-border bg-surface p-3 text-ui-sm">
                  <p className="font-medium">{t("consoleRelease")}</p>
                  {plan?.consoleSummary ? (
                    <p className="mt-1 text-foreground-subtle">{plan.consoleSummary}</p>
                  ) : null}
                  <p className="mt-1 text-foreground-subtle">{t("consoleReleaseHint")}</p>
                  {agentRelease && resume && project.source_session_id ? (
                    <Button className="mt-2" size="sm" onClick={openReleaseSession}>
                      {t("openSession")}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {showGrant ? (
                <div hidden={challenge}>
                  <AuthorityPanel
                    trigger="retirement"
                    origin={plan}
                    canPrepare={permissionGate}
                    onGate={setVerified}
                    onOpen={close}
                  />
                </div>
              ) : null}
              {hasRefund ? (
                <p className="rounded-lg border border-border bg-surface p-2 text-ui-sm">
                  {t("refundTerms")}
                </p>
              ) : null}
              {challenge && <p>{t("impact")}</p>}
              <PlanItems plan={plan} confirming={challenge} />
              {!challenge ? (
                <DeploymentTiming
                  projectId={plan.projectId}
                  environmentId={plan.environmentId}
                  deploymentId={plan.deploymentId}
                />
              ) : null}
              {plan.actions.some((a) => a.kind === "billing" || a.kind === "compute") && (
                <p className="break-words text-foreground-subtle">{t("billing")}</p>
              )}
              {challenge ? (
                <div className="space-y-3">
                  {plan.cloudWrite && (
                    <label className="flex cursor-pointer items-start gap-2 rounded-xl bg-destructive-surface p-3 text-destructive-surface-foreground">
                      <Checkbox
                        className="mt-0.5"
                        checked={checked}
                        onCheckedChange={(value) => setChecked(value === true)}
                      />
                      <span>{t("danger")}</span>
                    </label>
                  )}
                  {canClearCloudLogin && (
                    <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-border bg-surface p-3">
                      <Checkbox
                        className="mt-0.5"
                        checked={clearCloudLogin}
                        onCheckedChange={(value) => setClearCloudLogin(value === true)}
                      />
                      <span>{t("clearCloudLogin")}</span>
                    </label>
                  )}
                  <label className="block space-y-1.5">
                    <span className="block break-words font-medium">
                      {t("type", { name: project.name })}
                    </span>
                    <Input
                      autoComplete="off"
                      spellCheck={false}
                      value={typed}
                      onChange={(event) => setTyped(event.target.value)}
                    />
                  </label>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-1 text-ui-sm text-foreground-subtle">
                  <span className="font-mono break-all">{plan.id}</span>
                  <span>{t("version", { version: plan.version })}</span>
                </div>
              )}
            </>
          )}
        </div>
        <DialogFooter className="shrink-0 flex-wrap gap-2">
          {challenge ? (
            <>
              <Button variant="outline" disabled={active} onClick={() => setConfirming(false)}>
                <ArrowLeft aria-hidden />
                {t("back")}
              </Button>
              <Button
                variant="destructive"
                disabled={active || typed !== project.name || (plan.cloudWrite && !checked)}
                onClick={decide}
              >
                {t(plan.cloudWrite ? "release" : "confirm")}
              </Button>
            </>
          ) : (
            <>
              {review && plan ? (
                <Button
                  variant="ghost"
                  disabled={active}
                  onClick={() =>
                    void run({
                      type: "decide",
                      action: "reject",
                      plan,
                      name: project.name,
                      acknowledged: false,
                    })
                  }
                >
                  {t("reject")}
                </Button>
              ) : (
                <Button variant="outline" onClick={close} disabled={waiting}>
                  {t("close")}
                </Button>
              )}
              {failed && (
                <Button disabled={active} onClick={() => void retry()}>
                  <RefreshCw aria-hidden />
                  {t("refresh")}
                </Button>
              )}
              {canPause && plan && (
                <Button
                  disabled={active}
                  onClick={() =>
                    void run({
                      type: "decide",
                      action: "pause",
                      plan,
                      name: project.name,
                      acknowledged: false,
                    })
                  }
                >
                  {t("pause")}
                </Button>
              )}
              {review && plan && (conflicts.length > 0 || expired || plan.canApprove === false) && (
                <Button
                  variant={canPause ? "outline" : "default"}
                  disabled={active}
                  onClick={() => void run({ type: "load", recheck: plan })}
                >
                  {t("refresh")}
                </Button>
              )}
              {review && plan?.mode === "destroy" && !canPause && (
                <Button
                  variant="outline"
                  disabled={active}
                  onClick={() => void run({ type: "plan", mode: "reconcile" })}
                >
                  {t("reconcile")}
                </Button>
              )}
              {review &&
                plan?.mode === "reconcile" &&
                conflicts.includes("cloud_still_present") && (
                  <Button
                    disabled={active}
                    onClick={() => void run({ type: "plan", mode: "destroy" })}
                  >
                    {t("destroy")}
                  </Button>
                )}
              {plan?.state === "partial" ? (
                <Button
                  disabled={active}
                  onClick={() => void run({ type: "plan", mode: "destroy" })}
                >
                  {t("batchNext")}
                </Button>
              ) : null}
              {!challenge && plan && (plan.reprice || (review && hasRefund && plan.canApprove)) ? (
                <Button
                  variant="outline"
                  disabled={active}
                  onClick={() => void run({ type: "plan", mode: plan.mode, batch: !!plan.batch })}
                >
                  {t("reprice")}
                </Button>
              ) : null}
              {canDecide && (
                <Button disabled={active} onClick={choose}>
                  {t(resume ? "resume" : "next")}
                </Button>
              )}
              {released &&
              plan?.canRemove &&
              finish &&
              project.source_session_id &&
              project.source_workspace_path ? (
                <Button disabled={active} variant="outline" onClick={finish}>
                  {t("finish.title")}
                </Button>
              ) : null}
              {released && plan?.canRemove && (
                <Button disabled={active} onClick={remove}>
                  {t("delete")}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
