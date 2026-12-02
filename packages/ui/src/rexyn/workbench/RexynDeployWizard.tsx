import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, CircleDollarSign, Loader2, Rocket, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText, formatTime } from "../bridge.js";
import { Empty, Notice, Panel } from "../ui.js";
import { Callout, ChoiceChips, ChoiceDeck, Eyebrow, FactSheet } from "./cards.js";

/**
 * 部署六步向导：意图 → 评估 → 计划 → 审批 → 执行 → 验收。
 *
 * 每一步只做一件事，并且都能回退。审批这一步是唯一不可跳过的：Agent 只能
 * 提交申请，决定必须由人在这个弹窗里点。
 */

const STEPS = ["意图", "评估", "计划", "审批", "执行", "验收"] as const;

interface Advice {
  recommendedProfile: string;
  summary: string;
  reasons: { code: string; text: string }[];
  alternatives: { profile: string; whyNot: string; costDeltaMinCny: number; costDeltaMaxCny: number }[];
  costRange: { minCny: number; maxCny: number; basis: string };
  timeEstimateMinutes: number;
  risks: { code: string; level: string; text: string; mitigation?: string }[];
  questions: { id: string; text: string }[];
}

interface PlanStep {
  id: string;
  phase: string;
  kind: string;
  capability?: string;
  risk: string;
  approval: string;
  channel: string;
  dependsOn?: string[];
}

interface Plan {
  id: string;
  projectId: string;
  environmentId: string;
  goal: string;
  profile: string;
  planHash: string;
  steps: PlanStep[];
  cost: { currency: string; monthlyCents?: number };
}

interface Approval {
  id: string;
  state: string;
  expiresAt: string;
  summary?: { costCents?: number; currency?: string; resources?: string[]; planHash?: string };
}

interface Run {
  id: string;
  state: string;
  steps?: { stepId: string; state: string; error?: string; output?: string }[];
  startedAt?: string;
  endedAt?: string;
}

const PROFILE_LABEL: Record<string, string> = {
  "single-linux": "单机 Linux",
  "ha-linux": "高可用 Linux",
  "single-k3s": "单机 K3s",
  "ha-k3s": "高可用 K3s",
};

const PHASE_LABEL: Record<string, string> = {
  identity: "身份", network: "网络", compute: "算力", bootstrap: "引导",
  artifacts: "制品", workload: "应用", verify: "验证", handover: "交付",
};

const RUN_LABEL: Record<string, string> = {
  pending: "排队中", running: "执行中", succeeded: "成功", failed: "失败",
  blocked: "阻塞", paused: "已暂停", canceled: "已取消",
};

export function RexynDeployWizard(props: {
  open: boolean;
  projectId: string;
  projectName: string;
  environments: { id: string; name: string; profile: string }[];
  defaultRepoPath: string;
  onClose: () => void;
  onOpenVault: () => void;
}): ReactElement {
  const [step, setStep] = useState(0);
  const [repoPath, setRepoPath] = useState("");
  const [envId, setEnvId] = useState("");
  const [budget, setBudget] = useState("");
  const [sla, setSla] = useState("99.5");
  const [advice, setAdvice] = useState<Advice | null>(null);
  const [profile, setProfile] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (!props.open) return;
    setStep(0);
    setRepoPath(props.defaultRepoPath);
    setEnvId(props.environments[0]?.id ?? "");
    setBudget("");
    setSla("99.5");
    setAdvice(null);
    setProfile("");
    setPlan(null);
    setApproval(null);
    setRun(null);
    setRejectReason("");
    setBusy("");
    setError("");
  }, [props.open, props.defaultRepoPath, props.environments]);

  const stopPolling = useCallback(() => {
    if (timer.current !== null) {
      window.clearInterval(timer.current);
      timer.current = null;
    }
  }, []);
  useEffect(() => stopPolling, [stopPolling]);

  const constraints = useMemo(
    () => ({
      environment: "dev",
      sla: Number(sla),
      budgetCny: budget ? Number(budget) : 0,
    }),
    [sla, budget],
  );

  const assess = useCallback(async () => {
    setBusy("assess");
    setError("");
    try {
      const payload = await bridge<{ advice: Advice }>("/api/v2/advisor/assess", "POST", {
        repoPath,
        constraints,
      });
      setAdvice(payload.advice);
      setProfile(payload.advice.recommendedProfile);
      setStep(1);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }, [repoPath, constraints]);

  const createPlan = useCallback(async () => {
    setBusy("plan");
    setError("");
    try {
      const payload = await bridge<{ plan: Plan }>("/api/v2/plans", "POST", {
        projectId: props.projectId,
        environmentId: envId,
        repoPath,
        constraints,
        profile,
        override: Boolean(advice && profile !== advice.recommendedProfile),
      });
      setPlan(payload.plan);
      setStep(2);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }, [props.projectId, envId, repoPath, constraints, profile, advice]);

  const submitApproval = useCallback(async () => {
    if (!plan) return;
    setBusy("approval");
    setError("");
    try {
      const payload = await bridge<Approval>("/api/v2/approvals", "POST", {
        projectId: props.projectId,
        planId: plan.id,
        kind: "deploy",
        requestedBy: "session:wizard",
      });
      setApproval(payload);
      setStep(3);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }, [plan, props.projectId]);

  const startRun = useCallback(
    async (approvalId: string) => {
      if (!plan) return;
      setStep(4);
      try {
        const created = await bridge<Run>("/api/v2/runs", "POST", {
          planId: plan.id,
          approvalId,
        });
        setRun(created);
        await bridge(`/api/v2/runs/${created.id}/start`, "POST");
        stopPolling();
        timer.current = window.setInterval(async () => {
          try {
            const latest = await bridge<Run>(`/api/v2/runs/${created.id}`);
            setRun(latest);
            if (["succeeded", "failed", "blocked", "canceled"].includes(latest.state)) {
              stopPolling();
              setStep(5);
            }
          } catch {
            // Polling failure is transient; the next tick retries.
          }
        }, 1500);
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [plan, stopPolling],
  );

  const decide = useCallback(
    async (decision: "approve" | "reject") => {
      if (!approval) return;
      if (decision === "reject" && rejectReason.trim() === "") {
        setError("拒绝必须写一句原因，理由会进证据");
        return;
      }
      setBusy("decide");
      setError("");
      try {
        await bridge(`/api/v2/approvals/${approval.id}/decide`, "POST", {
          decision,
          reason: rejectReason.trim(),
        });
        if (decision === "reject") {
          setApproval({ ...approval, state: "rejected" });
          setError("已拒绝这次部署；调整评估后重新生成计划。");
          setBusy("");
          return;
        }
        setApproval({ ...approval, state: "approved" });
        await startRun(approval.id);
      } catch (cause) {
        setError(errorText(cause));
        setBusy("");
      }
    },
    [approval, rejectReason, startRun],
  );

  const retryStep = useCallback(
    async (stepId: string) => {
      if (!run) return;
      setBusy("retry");
      setError("");
      try {
        await bridge(`/api/v2/runs/${run.id}/retry`, "POST", { stepId });
        stopPolling();
        timer.current = window.setInterval(async () => {
          const latest = await bridge<Run>(`/api/v2/runs/${run.id}`);
          setRun(latest);
          if (["succeeded", "failed", "blocked", "canceled"].includes(latest.state)) {
            stopPolling();
            if (latest.state === "succeeded") setStep(5);
          }
        }, 1500);
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [run, stopPolling],
  );

  if (!props.open) return <></>;

  const canNextFromIntent = repoPath.trim() !== "" && envId !== "";

  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : props.onClose())}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Rocket className="size-4" />
            部署到「{props.projectName}」
          </DialogTitle>
          <DialogDescription>
            先评估再动手；审批只有一层，你点批准后才会花钱和执行。
          </DialogDescription>
        </DialogHeader>

        <ol className="flex flex-wrap gap-1 text-[11px]">
          {STEPS.map((label, index) => (
            <li
              key={label}
              className={cn(
                "flex items-center gap-1 rounded-full border px-2 py-0.5",
                index === step
                  ? "border-primary/50 bg-primary/10 text-foreground"
                  : index < step
                    ? "border-emerald-500/40 text-emerald-600"
                    : "border-border text-foreground-subtle",
              )}
            >
              {index < step ? <CheckCircle2 className="size-3" /> : <span className="font-mono">{index + 1}</span>}
              {label}
            </li>
          ))}
        </ol>

        {error ? <Notice tone="error">{error}</Notice> : null}

        <div className="max-h-[60vh] overflow-y-auto pr-1">
          {step === 0 ? (
            <div className="space-y-3">
              <FactSheet
                columns={2}
                rows={[
                  {
                    label: "项目目录",
                    value: repoPath || "未设置",
                    mono: true,
                    hint: "来自当前工作区；评估器会扫描语言、组件、端口与有状态依赖",
                    tone: repoPath ? undefined : "warning",
                  },
                  { label: "评估范围", value: "依赖 / 端口 / 有状态服务 / 资源基线" },
                ]}
              />

              <div className="space-y-1.5">
                <Eyebrow>目标环境</Eyebrow>
                {props.environments.length ? (
                  <ChoiceDeck
                    columns={4}
                    size="sm"
                    label="选择目标环境"
                    value={envId}
                    onSelect={setEnvId}
                    options={props.environments.map((env) => ({
                      id: env.id,
                      title: env.name,
                      detail: PROFILE_LABEL[env.profile] ?? env.profile,
                    }))}
                  />
                ) : (
                  <Callout tone="warning">这个项目还没有环境；先在工作台建一个 dev 环境。</Callout>
                )}
              </div>

              <div className="space-y-1.5">
                <Eyebrow>月预算</Eyebrow>
                <ChoiceChips
                  label="月预算上限"
                  value={budget}
                  onSelect={setBudget}
                  options={[
                    { id: "", label: "不限制" },
                    { id: "100", label: "¥100" },
                    { id: "300", label: "¥300" },
                    { id: "500", label: "¥500" },
                    { id: "1000", label: "¥1000" },
                  ]}
                />
                <p className="text-[10px] text-foreground-subtle">
                  预算只用于校验报价；不会自动扣费，超限时计划会被拒绝。
                </p>
              </div>

              <div className="space-y-1.5">
                <Eyebrow>稳定性要求</Eyebrow>
                <ChoiceDeck
                  columns={3}
                  size="sm"
                  label="稳定性要求"
                  value={sla}
                  onSelect={setSla}
                  options={[
                    { id: "0", title: "尽力而为", detail: "单点可接受；成本最低。" },
                    { id: "99.5", title: "99.5%", detail: "允许短暂中断。" },
                    { id: "99.9", title: "99.9%", detail: "建议高可用；3 台起。" },
                  ]}
                />
              </div>
            </div>
          ) : null}
          {step === 1 && advice ? (
            <div className="space-y-3">
              <Panel title={`建议形态：${PROFILE_LABEL[advice.recommendedProfile] ?? advice.recommendedProfile}`} description={advice.summary}>
                <div className="grid gap-2 sm:grid-cols-3">
                  <div className="rounded-lg border border-border bg-background px-3 py-2">
                    <div className="text-[11px] text-foreground-subtle">月成本区间</div>
                    <div className="mt-0.5 text-sm text-foreground">
                      ¥{advice.costRange.minCny} – {advice.costRange.maxCny}
                    </div>
                    <div className="text-[10px] text-foreground-subtle">{advice.costRange.basis}</div>
                  </div>
                  <div className="rounded-lg border border-border bg-background px-3 py-2">
                    <div className="text-[11px] text-foreground-subtle">预计耗时</div>
                    <div className="mt-0.5 text-sm text-foreground">{advice.timeEstimateMinutes} 分钟</div>
                  </div>
                  <div className="rounded-lg border border-border bg-background px-3 py-2">
                    <div className="text-[11px] text-foreground-subtle">风险</div>
                    <div className="mt-0.5 text-sm text-foreground">{advice.risks.length} 条</div>
                  </div>
                </div>
                <ul className="mt-3 space-y-1">
                  {advice.reasons.map((reason) => (
                    <li key={reason.code} className="text-[11px] leading-relaxed text-foreground">
                      · {reason.text}
                    </li>
                  ))}
                </ul>
              </Panel>

              <Panel title="换一种形态" description="覆盖建议会改变成本与风险；理由仍会记录在计划里。">
                <div className="grid gap-1.5 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setProfile(advice.recommendedProfile)}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-left",
                      profile === advice.recommendedProfile ? "border-primary/60 bg-primary/5" : "border-border",
                    )}
                  >
                    <div className="text-xs font-medium text-foreground">
                      {PROFILE_LABEL[advice.recommendedProfile]}（推荐）
                    </div>
                    <div className="text-[11px] text-foreground-subtle">按引擎建议执行</div>
                  </button>
                  {advice.alternatives.map((item) => (
                    <button
                      key={item.profile}
                      type="button"
                      onClick={() => setProfile(item.profile)}
                      className={cn(
                        "rounded-lg border px-3 py-2 text-left",
                        profile === item.profile ? "border-primary/60 bg-primary/5" : "border-border",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-foreground">{PROFILE_LABEL[item.profile] ?? item.profile}</span>
                        <span className="text-[10px] text-foreground-subtle">
                          {item.costDeltaMinCny >= 0 ? "+" : ""}
                          {item.costDeltaMinCny} 元起
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] leading-relaxed text-foreground-subtle">{item.whyNot}</div>
                    </button>
                  ))}
                </div>
              </Panel>

              <Panel title="风险" description="这些不是错误，而是需要你知道的代价。">
                <ul className="space-y-1">
                  {advice.risks.map((risk) => (
                    <li key={risk.code} className="flex items-start gap-1.5 text-[11px] leading-relaxed">
                      <AlertTriangle className={cn("mt-0.5 size-3 shrink-0", risk.level === "L3" ? "text-red-500" : "text-amber-500")} />
                      <span>
                        <span className="text-foreground">{risk.text}</span>
                        {risk.mitigation ? <span className="text-foreground-subtle">（{risk.mitigation}）</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </Panel>
            </div>
          ) : null}

          {step === 2 && plan ? (
            <div className="space-y-2">
              <Panel
                title="计划"
                description={`${PROFILE_LABEL[plan.profile] ?? plan.profile} · ${plan.steps.length} 步 · 哈希 ${plan.planHash.slice(0, 12)}…`}
                actions={<Badge variant="outline" className="text-[10px]">{plan.steps.length} 步</Badge>}
              >
                <div className="space-y-1.5">
                  {groupByPhase(plan.steps).map((group) => (
                    <details key={group.phase} open className="rounded-lg border border-border bg-background">
                      <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-2.5 py-1.5">
                        <Badge variant="outline" className="text-[10px]">{PHASE_LABEL[group.phase] ?? group.phase}</Badge>
                        <span className="text-[11px] text-foreground">{group.steps.length} 步</span>
                        {group.risks.length ? (
                          <span className="text-[10px] text-amber-600">风险 {group.risks.join("/")}</span>
                        ) : null}
                        <span className="ml-auto text-[10px] text-foreground-subtle">
                          {group.steps.some((item) => item.approval !== "none") ? "随运行审批" : "无需审批"}
                        </span>
                      </summary>
                      <div className="space-y-1 border-t border-border/60 px-2.5 py-1.5">
                        {group.steps.map((item) => (
                          <div key={item.id} className="flex flex-wrap items-center gap-2 text-[11px]">
                            <span className="font-mono text-foreground">{item.id}</span>
                            <span className="text-foreground-subtle">{item.capability || item.kind}</span>
                            {item.dependsOn?.length ? (
                              <span className="text-[10px] text-foreground-subtle">依赖 {item.dependsOn.join("、")}</span>
                            ) : null}
                            <span className="ml-auto flex items-center gap-2 text-[10px] text-foreground-subtle">
                              <span>{item.channel}</span>
                              <span className={item.risk === "L2" || item.risk === "L3" ? "text-amber-600" : ""}>{item.risk}</span>
                            </span>
                          </div>
                        ))}
                      </div>
                    </details>
                  ))}
                </div>
              </Panel>
              <p className="text-[11px] leading-relaxed text-foreground-subtle">
                计划哈希绑定审批：任何一步变了，之前的批准都会失效。
              </p>
            </div>
          ) : null}

          {step === 3 && approval ? (
            <div className="space-y-3">
              <Panel
                title="审批"
                description="只有一层：你批准就执行，拒绝就停。Agent 不能批准自己。"
                actions={<Badge variant="outline" className="text-[10px]">{approval.state}</Badge>}
              >
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="rounded-lg border border-border bg-background px-3 py-2">
                    <div className="flex items-center gap-1 text-[11px] text-foreground-subtle">
                      <CircleDollarSign className="size-3" /> 成本
                    </div>
                    <div className="mt-0.5 text-sm text-foreground">
                      ¥{Math.round((approval.summary?.costCents ?? 0) / 100)} / 月
                    </div>
                  </div>
                  <div className="rounded-lg border border-border bg-background px-3 py-2">
                    <div className="text-[11px] text-foreground-subtle">影响面</div>
                    <div className="mt-0.5 text-xs text-foreground">
                      {(approval.summary?.resources ?? []).join(" · ") || "新建资源"}
                    </div>
                  </div>
                </div>
                <div className="mt-2 rounded-lg border border-border bg-background px-3 py-2 text-[11px] text-foreground-subtle">
                  回滚：释放本次新建的资源；已写入的凭据自动归档。
                  <br />
                  计划哈希：<span className="font-mono">{plan?.planHash.slice(0, 20)}…</span> · 有效期至 {formatTime(approval.expiresAt)}
                </div>
                <div className="space-y-1.5">
                  <Eyebrow>拒绝原因（拒绝时必选）</Eyebrow>
                  <ChoiceChips
                    label="拒绝原因"
                    value={rejectReason}
                    onSelect={setRejectReason}
                    options={[
                      { id: "预算超了，先缩容", label: "预算超了" },
                      { id: "形态选错了，应该单机先跑", label: "形态不对" },
                      { id: "时机不对，等发布窗口", label: "时机不对" },
                      { id: "影响面不清，补齐后再来", label: "信息不足" },
                    ]}
                  />
                </div>
              </Panel>
            </div>
          ) : null}

          {step >= 4 && run ? (
            <Panel
              title="执行"
              description={`${RUN_LABEL[run.state] ?? run.state}${run.startedAt ? ` · 开始于 ${formatTime(run.startedAt)}` : ""}`}
              actions={<Badge variant="outline" className="text-[10px]">{run.steps?.length ?? 0} 步</Badge>}
            >
              <div className="space-y-1">
                {(run.steps ?? []).map((item) => (
                  <div key={item.stepId} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5">
                    <span className="font-mono text-[11px] text-foreground">{item.stepId}</span>
                    <Badge variant="outline" className={cn("text-[10px]", item.state === "failed" ? "border-red-500/40 text-red-600" : item.state === "succeeded" ? "border-emerald-500/40 text-emerald-600" : "")}>
                      {item.state}
                    </Badge>
                    {item.error ? <span className="min-w-0 flex-1 truncate text-[10px] text-red-600">{item.error}</span> : null}
                    {item.state === "failed" || item.state === "blocked" ? (
                      <Button type="button" variant="ghost" size="sm" disabled={busy === "retry"} onClick={() => void retryStep(item.stepId)}>
                        重试这一步
                      </Button>
                    ) : null}
                  </div>
                ))}
                {run.state === "running" ? (
                  <div className="mt-2 flex items-center gap-1.5 text-[11px] text-foreground-subtle">
                    <Loader2 className="size-3 animate-spin" />
                    正在执行；每 1.5 秒刷新一次。
                  </div>
                ) : null}
              </div>
            </Panel>
          ) : null}

          {step === 5 ? <AcceptancePanel run={run} onOpenVault={props.onOpenVault} /> : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {step > 0 && step < 3 ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => setStep(step - 1)}>
                <ArrowLeft className="size-3.5" />
                上一步
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {step === 0 ? (
              <Button type="button" size="sm" disabled={!canNextFromIntent || busy === "assess"} onClick={() => void assess()}>
                {busy === "assess" ? "评估中…" : "开始评估"}
                <ArrowRight className="size-3.5" />
              </Button>
            ) : null}
            {step === 1 ? (
              <Button type="button" size="sm" disabled={busy === "plan"} onClick={() => void createPlan()}>
                {busy === "plan" ? "生成中…" : "生成计划"}
                <ArrowRight className="size-3.5" />
              </Button>
            ) : null}
            {step === 2 ? (
              <Button type="button" size="sm" disabled={busy === "approval"} onClick={() => void submitApproval()}>
                {busy === "approval" ? "提交中…" : "提交审批"}
                <ArrowRight className="size-3.5" />
              </Button>
            ) : null}
            {step === 3 && approval?.state === "pending" ? (
              <>
                <Button type="button" variant="outline" size="sm" disabled={busy === "decide"} onClick={() => void decide("reject")}>
                  拒绝
                </Button>
                <Button type="button" size="sm" disabled={busy === "decide"} onClick={() => void decide("approve")}>
                  <ShieldCheck className="size-3.5" />
                  批准并执行
                </Button>
              </>
            ) : null}
            {step === 5 ? (
              <Button type="button" size="sm" onClick={props.onClose}>
                完成
              </Button>
            ) : null}
            {step < 5 ? (
              <Button type="button" variant="ghost" size="sm" onClick={props.onClose}>
                关闭
              </Button>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** 按阶段分组，保持计划生成顺序；阶段内顺序即执行顺序。 */
function groupByPhase(steps: PlanStep[]): { phase: string; steps: PlanStep[]; risks: string[] }[] {
  const order: string[] = [];
  const groups = new Map<string, PlanStep[]>();
  for (const step of steps) {
    if (!groups.has(step.phase)) {
      groups.set(step.phase, []);
      order.push(step.phase);
    }
    groups.get(step.phase)?.push(step);
  }
  return order.map((phase) => {
    const items = groups.get(phase) ?? [];
    const risks = Array.from(new Set(items.filter((item) => item.risk === "L2" || item.risk === "L3").map((item) => item.risk)));
    return { phase, steps: items, risks };
  });
}

function AcceptancePanel(props: { run: Run | null; onOpenVault: () => void }): ReactElement {
  if (!props.run) return <Empty>还没有运行记录。</Empty>;
  const succeeded = props.run.state === "succeeded";
  return (
    <div className="space-y-3">
      <Panel
        title={succeeded ? "验收" : "运行未成功"}
        description={succeeded ? "地址、凭据与健康检查都在这里；下一步可以发起变更或接入运维。" : "失败步骤可以回到上一步单步重试，已完成步骤不会重跑。"}
        actions={
          <Badge variant="outline" className={cn("text-[10px]", succeeded ? "border-emerald-500/40 text-emerald-600" : "border-red-500/40 text-red-600")}>
            {RUN_LABEL[props.run.state] ?? props.run.state}
          </Badge>
        }
      >
        <div className="space-y-1">
          {(props.run.steps ?? []).map((item) => (
            <div key={item.stepId} className="flex items-center gap-2 text-[11px]">
              <span className="font-mono text-foreground">{item.stepId}</span>
              <span className="text-foreground-subtle">{item.state}</span>
              {item.output ? <span className="min-w-0 flex-1 truncate text-foreground-subtle">{item.output}</span> : null}
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={props.onOpenVault}>
            查看本次凭据
          </Button>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-foreground-subtle">
          运行产生的密钥已写入「凭据保险箱 → 部署项目」；目标机上另有一份 0600 的交付文件。
        </p>
      </Panel>
    </div>
  );
}
