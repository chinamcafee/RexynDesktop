import {
  ArrowRight,
  Check,
  CircleAlert,
  KeyRound,
  LoaderCircle,
  Package,
  Pause,
  RefreshCw,
  Server,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button.js";
import { Badge } from "@/components/ui/badge.js";
import { cn } from "@/components/lib/utils.js";
import { draftDelivery, RequirementsInbox, submitIntake, type IntakePlan } from "./Requirements.js";
import { formatTime, errorText } from "../bridge.js";
import { useCloudTools } from "../providers.js";
import { DeliveryTool, DeliveryEvidence, ReviewStatus } from "./DeliveryEvidence.js";
import { UnifiedTodoPanel, type UnifiedTodoViewData } from "./UnifiedTodoPanel.js";
import { DeploymentTiming } from "../DeploymentTiming.js";
import { Panel } from "../ui.js";
import {
  focusDelivery,
  heldReview,
  pendingReconciliation,
  phases,
  useDeliveryAction,
  useDeliveryText,
  useProjectDelivery,
  type Delivery,
  type Phase,
} from "./useDelivery.js";

interface Props {
  projectId: string;
  environments: { id: string; name: string; provider?: string }[];
  onAsk?: (prompt: string) => void;
  onAccess: () => void;
  onVault: () => void;
  unifiedTodo?: UnifiedTodoViewData;
}

const icon = {
  install: Server,
  initialize: Package,
  access: ShieldCheck,
} as const;
const start = {
  install: "startInstall",
  initialize: "startInitialize",
  access: "startAccess",
} as const;
const titles = {
  all: "all",
  install: "modeInstall",
  initialize: "modeInitialize",
  access: "modeAccess",
} as const;
function RunDetails({ job }: { job: Delivery["job"] }) {
  const t = useDeliveryText();
  const { facts } = job;
  return (
    <details className="min-w-0 rounded-xl border border-border bg-surface px-3 py-2">
      <summary className="cursor-pointer text-ui-sm">
        {t("detail")} · {t(titles[job.intent.mode])} · {formatTime(job.updatedAt)}
      </summary>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 break-all text-xs text-foreground-subtle">
        <span>{job.id}</span>
        {facts.installationId ? <span>{facts.installationId}</span> : null}
        {facts.instanceId ? <span>{facts.instanceId}</span> : null}
      </div>
      {facts.quoteSet ? (
        <div className="mt-2 break-all text-xs text-foreground-subtle">
          {t("driver.offerHash")} · <code>{facts.quoteSet}</code>
        </div>
      ) : null}
      <ol className="mt-1 divide-y divide-border">
        {job.tasks.map((step) => (
          <li
            key={step.key}
            className="flex flex-wrap items-center justify-between gap-1 py-2 text-ui-sm"
          >
            <span className="flex items-center gap-2">
              {step.state === "complete" ? (
                <Check className="size-3.5 text-success-surface-foreground" aria-hidden="true" />
              ) : null}
              {t("step." + step.key)}
            </span>
            <span className="text-foreground-subtle">
              {step.tries ? t("attempts", { n: step.tries }) + " · " : ""}
              {t(step.state)}
            </span>
            {step.evidence?.length ? (
              <ul className="basis-full space-y-1 break-all text-xs text-foreground-subtle">
                {step.evidence.map((event, index) => (
                  <li key={index} className="flex flex-wrap gap-x-3 gap-y-1">
                    <code>
                      {event.driver} · {event.action}
                    </code>
                    <span>
                      {event.result} × {event.count}
                    </span>
                    {event.requestId ? <code>{event.requestId}</code> : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>
    </details>
  );
}
function PhaseCard({
  phase,
  job,
  live,
  disabled,
  onRun,
}: {
  phase: Phase;
  job?: Delivery["job"];
  live?: boolean;
  disabled: boolean;
  onRun: () => void;
}) {
  const t = useDeliveryText();
  const Icon = icon[phase];
  const included = !job || job.intent.mode === "all" || job.intent.mode === phase;
  const steps = job?.tasks.filter((step) => step.phase === phase) ?? [];
  const current = steps.find((step) => step.state !== "complete");
  const state = steps.length === 0 ? "pending" : (current?.state ?? "complete");
  const progress = steps.filter((step) => step.state === "complete").length;
  const error = state === "blocked" || state === "failed";
  const active = state === "running" || state === "waiting";
  const facts = included ? job?.facts : undefined;
  const summary =
    phase === "initialize" && facts?.total
      ? t("repoCount", { count: facts.verified, total: facts.total })
      : phase === "install" && facts?.instanceId
        ? facts.instanceId
        : phase === "access" && facts?.leaseExpiresAt
          ? live
            ? t("leaseUntil", { time: formatTime(facts.leaseExpiresAt) })
            : t("driver.historical")
          : t(phase + "Detail");
  return (
    <article
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-background p-3.5",
        active && "border-primary/45",
        error && "border-warning/60",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Icon aria-hidden="true" className="size-4 text-foreground-subtle" />
        <h3 className="text-sm font-semibold">{t(phase)}</h3>
        <span
          className={cn(
            "ml-auto inline-flex items-center gap-1 text-xs text-foreground-subtle",
            state === "complete" && "text-success-surface-foreground",
            error && "text-warning",
          )}
        >
          {state === "complete" ? (
            <Check className="size-3.5" />
          ) : active ? (
            <LoaderCircle className="size-3 motion-safe:animate-spin" />
          ) : null}
          {t(included ? state : "notInScope")}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <div
            className={cn("h-full rounded-full bg-primary", error && "bg-warning")}
            style={{
              width: (progress / Math.max(1, steps.length)) * 100 + "%",
            }}
          />
        </div>
        <span className="text-xs tabular-nums text-foreground-subtle">
          {steps.length ? progress + " / " + steps.length : "—"}
        </span>
      </div>
      <p className="min-h-5 break-words text-ui-sm text-foreground-subtle [overflow-wrap:anywhere]">
        {summary}
      </p>
      <Button
        type="button"
        variant="outline"
        className="mt-auto w-full"
        size="sm"
        disabled={disabled}
        onClick={onRun}
      >
        {t(start[phase])}
      </Button>
    </article>
  );
}
function DeliveryBody({
  projectId,
  environmentId,
  vendor,
  onAsk,
  onAccess,
  onVault,
}: Omit<Props, "environments"> & { environmentId: string; vendor?: string }) {
  const t = useDeliveryText();
  const { rows, loading, error, refresh, retirementFrozen } = useProjectDelivery(
    projectId,
    environmentId,
  );
  const actions = useDeliveryAction();
  const [selected, setSelected] = useState("");
  const [intake, setIntake] = useState<IntakePlan>();
  const [preparing, setPreparing] = useState(false);
  const [problem, setProblem] = useState("");
  // 需求卡按来源和环境隔离。迟到的回执只留在原范围，不打开新工作台的审批框。
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const openPlan = async (plan: IntakePlan) => {
    if (!mounted.current) return;
    setPreparing(true);
    setProblem("");
    try {
      const target = await submitIntake(plan);
      if (mounted.current) focusDelivery(target);
    } catch (e) {
      if (mounted.current) setProblem(errorText(e));
    } finally {
      if (mounted.current) setPreparing(false);
    }
  };
  const item = rows.find((row) => row.job.id === selected) ?? rows[0];
  const job = item?.job;
  const tools = useCloudTools();
  const tool = tools.tools.find((t) => t.vendor === vendor);
  const ready = !!tool?.delivery && tool.state === "ready";
  const held = heldReview(job);
  const reconcile = rows.some(pendingReconciliation);
  const engaged = rows.some(({ job: row }) => ["review", "running", "waiting"].includes(row.state));
  const working = job?.state === "running" || job?.state === "waiting";
  const blocked = job?.state === "blocked" || job?.state === "failed";
  const disabled = Boolean(
    error ||
    actions.busy ||
    preparing ||
    intake ||
    loading ||
    engaged ||
    held ||
    reconcile ||
    ["blocked", "failed"].includes(rows[0]?.job.state ?? ""),
  );
  const request = async (mode: Phase | "all") => {
    if (mode === "install" || mode === "all") {
      if (!job) {
        setPreparing(true);
        setProblem("");
        try {
          const start = await draftDelivery(projectId, environmentId);
          if (!mounted.current) return;
          if (start) {
            const plan = {
              projectId,
              environmentId,
              sourceDeploymentId: start.sourceDeploymentId,
              mode,
              requirementsId: start.id,
              application: "kkrepo",
            };
            if (start.state === "accepted") await openPlan(plan);
            else setIntake(plan);
            return;
          }
        } catch (e) {
          setProblem(errorText(e));
          return;
        } finally {
          setPreparing(false);
        }
      }
      onAsk?.(
        `当前环境 ${environmentId}，先用 rexyn_delivery_preflight 核对现状，通过 rexyn_delivery_start 提交 kkRepo 受管交付，mode=${mode}。先核对现有任务、工作台归属和回执，已有目标不再采购。需要采购时调用 rexyn_delivery_intake 等待结构化需求卡。已确认后只传 requirements_id。按原任务 rexyn_delivery_status 核对终态，不另行购买、执行脚本或手开隧道。`,
      );
      return;
    }
    void actions.request({ projectId, environmentId }, mode);
  };
  const code = job?.code ?? "";
  const hint = {
    reader_scope_conflict: "readerScope",
    output_vault_unavailable: "vaultError",
    purchase_rejected: "declined",
    purchase_declined: "providerDeclined",
    purchase_unknown: "cannotOrder",
    recipe_database_image_failed: "databaseImage",
    "recipe_database-image_failed": "databaseImage",
  } as Record<string, string>;
  if (retirementFrozen)
    return (
      <p role="status" className="py-4 text-ui-caption text-foreground-subtle">
        {t("retiring")}
      </p>
    );
  return (
    <div className="min-w-0 space-y-3">
      <Panel
        title={t("heading")}
        actions={
          <div className="flex flex-wrap items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                refresh();
                tools.refresh();
              }}
              aria-label={t("refresh")}
            >
              <RefreshCw className="size-3.5" />
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={disabled || !ready || !onAsk}
              onClick={() => request("all")}
            >
              {t("newAll")}
              <ArrowRight className="size-3.5" />
            </Button>
          </div>
        }
      >
        {intake ? (
          <RequirementsInbox
            id={intake.requirementsId}
            onDone={(id, issue) => {
              if (!mounted.current) return;
              setIntake(undefined);
              if (issue) setProblem(issue);
              else if (id === intake.requirementsId) void openPlan(intake);
            }}
          />
        ) : null}
        {problem ? (
          <p className="text-ui-sm text-destructive" role="alert">
            {problem}
          </p>
        ) : null}
        <DeliveryTool tool={tool} loading={tools.loading} error={tools.error} />
        {loading ? (
          <p role="status" className="py-3 text-ui-sm text-foreground-subtle">
            {t("loading")}
          </p>
        ) : null}
        {error || actions.error ? (
          <div
            role="alert"
            className="mb-3 flex flex-wrap items-center gap-2 break-words rounded-lg border border-destructive/30 p-3 text-ui-sm text-destructive"
          >
            {error || actions.error}
            {actions.error && onAsk ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  onAsk(
                    `核对环境 ${environmentId} 的 kkRepo 安装回执、受管 SSH 和私有存储权限。保留原资源，按当前缺口补齐。`,
                  )
                }
              >
                {t("prompt")}
              </Button>
            ) : null}
          </div>
        ) : null}
        {!loading && !error ? (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-ui-sm">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="font-semibold">kkRepo</span>
              {job ? (
                <>
                  <Badge variant="outline">
                    {t(job.code === "purchase_approval" ? "order" : job.state)}
                  </Badge>
                  {job.current ? (
                    <span aria-live="polite" className="text-foreground-subtle">
                      {t("step." + job.current)}
                    </span>
                  ) : null}
                </>
              ) : (
                <span className="text-foreground-subtle">{t("empty")}</span>
              )}
            </div>
            {rows.length > 1 ? (
              <select
                aria-label={t("history")}
                value={job?.id ?? ""}
                onChange={(e) => setSelected(e.target.value)}
                className="min-h-8 max-w-full rounded-lg border border-border bg-background px-2 text-ui-sm"
              >
                {rows.map(({ job: item }) => (
                  <option key={item.id} value={item.id}>
                    {formatTime(item.updatedAt)} · {t(titles[item.intent.mode])} · {t(item.state)}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        ) : null}
        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-3">
          {phases.map((phase) => (
            <PhaseCard
              key={phase}
              phase={phase}
              job={job}
              live={item?.proof?.liveAccess}
              disabled={
                disabled || (phase !== "access" && !ready) || (phase === "install" && !onAsk)
              }
              onRun={() => request(phase)}
            />
          ))}
        </div>
        {item ? <DeliveryEvidence item={item} /> : null}
        {job ? (
          <DeploymentTiming
            projectId={projectId}
            environmentId={environmentId}
            deploymentId={job.intent.sourceDeploymentId}
          />
        ) : null}
        {job && blocked ? (
          <div
            role="alert"
            className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-warning-surface p-3 text-ui-sm text-warning-surface-foreground"
          >
            <CircleAlert aria-hidden="true" className="size-4" />
            {t(
              code.includes("authorization")
                ? "permission"
                : Object.hasOwn(hint, code)
                  ? hint[code]!
                  : "blocked",
            )}
            <code className="break-all text-xs">{code}</code>
          </div>
        ) : null}
        {item && blocked ? (
          <ReviewStatus
            item={item}
            busy={actions.busy}
            onRequest={() => void actions.reviewConsole(item.job)}
          />
        ) : null}
        {job ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              {job.facts.checks?.map((check) => (
                <span
                  className="inline-flex items-center gap-1 rounded-md bg-success-surface px-2 py-1 text-xs text-success-surface-foreground"
                  key={check}
                >
                  <Check className="size-3" />
                  {check}
                </span>
              ))}
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <Button type="button" variant="ghost" size="sm" onClick={onVault}>
                <KeyRound className="size-3.5" />
                {t("openVault")}
              </Button>
              {working ? (
                <Button
                  disabled={actions.busy}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void actions.decide(job, "pause")}
                >
                  <Pause className="size-3.5" />
                  {t("pause")}
                </Button>
              ) : null}
              {(job.state === "review" || blocked) &&
              code !== "purchase_declined" &&
              code !== "purchase_rejected" ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={actions.busy || held}
                  onClick={() => focusDelivery(job.id)}
                >
                  {t(blocked ? "resume" : "reviewAction")}
                </Button>
              ) : null}
              {job.facts.entryId ? (
                <Button type="button" size="sm" variant="outline" onClick={onAccess}>
                  {t("viewAccess")}
                  <ArrowRight className="size-3.5" />
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </Panel>
      {job ? <RunDetails job={job} /> : null}
    </div>
  );
}
export function ProjectDeliveryPanel({ environments, ...props }: Props) {
  const t = useDeliveryText();
  const [id, setId] = useState("");
  const env =
    environments.find((item) => item.id === id) ??
    (environments.length === 1 ? environments[0] : undefined);
  return (
    <section className="min-w-0 space-y-3">
      {environments.length === 0 ? (
        <div className="text-ui-sm text-foreground-subtle">{t("missing")}</div>
      ) : (
        <label className="flex flex-wrap items-center gap-2 text-ui-sm text-foreground-subtle">
          {t("env")}
          <select
            className="min-h-8 max-w-full rounded-lg border border-border bg-background px-2 text-foreground"
            value={env?.id ?? ""}
            onChange={(e) => setId(e.target.value)}
          >
            {!env ? <option value="">{t("select")}</option> : null}
            {environments.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name.toUpperCase()} · {item.provider ?? "—"}
              </option>
            ))}
          </select>
        </label>
      )}
      {props.unifiedTodo ? <UnifiedTodoPanel data={props.unifiedTodo} /> : null}
      {env ? (
        <DeliveryBody
          key={JSON.stringify([props.projectId, env.id])}
          {...props}
          environmentId={env.id}
          vendor={env.provider}
        />
      ) : null}
    </section>
  );
}
