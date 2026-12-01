import { useCallback, useEffect, useState, type ReactElement } from "react";
import { Activity, AlertTriangle, Database, Link2 } from "lucide-react";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText, formatTime } from "../bridge.js";
import { Empty, Notice, Panel, TABLE_CELL, TABLE_HEAD } from "../ui.js";

/**
 * 运维面板：变更计划、漂移、时间线与证据。变更一律先生成计划，再走审批。
 */

interface TimelineEntry {
  at: string;
  kind: string;
  title: string;
  detail?: string;
  actor?: string;
  state?: string;
}

interface Drift {
  resourceId: string;
  kind: string;
  field?: string;
  expected?: string;
  observed?: string;
  severity: string;
  hint?: string;
}

interface EvidenceFile {
  runId: string;
  path: string;
  sizeBytes: number;
  lines: number;
  modifiedAt: string;
}

interface PlanStep {
  id: string;
  phase: string;
  capability?: string;
  risk: string;
  approval: string;
  /** 专家模式展开用：命令、云 API 参数与通道。 */
  input?: Record<string, unknown>;
}

export function ProjectOpsPanel(props: {
  projectId: string;
  environments: { id: string; name: string }[];
  onRefresh?: () => void;
}): ReactElement {
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const [drifts, setDrifts] = useState<Drift[]>([]);
  const [driftSummary, setDriftSummary] = useState<Record<string, number>>({});
  const [evidence, setEvidence] = useState<EvidenceFile[]>([]);
  const [steps, setSteps] = useState<PlanStep[]>([]);
  const [planGoal, setPlanGoal] = useState("");
  const [expert, setExpert] = useState(false);
  const [envId, setEnvId] = useState(props.environments[0]?.id ?? "");
  const [upgrade, setUpgrade] = useState({ targetId: "", release: "", chart: "", version: "", namespace: "default" });
  const [scale, setScale] = useState({ targetId: "", workload: "", replicas: "2" });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const reload = useCallback(async () => {
    setError("");
    try {
      const [timelinePayload, evidencePayload] = await Promise.all([
        bridge<{ entries: TimelineEntry[] }>(
          `/api/v2/projects/${encodeURIComponent(props.projectId)}/timeline`,
        ),
        bridge<{ files: EvidenceFile[] }>(`/api/v2/evidence?project=${encodeURIComponent(props.projectId)}`),
      ]);
      setTimeline(timelinePayload.entries ?? []);
      setEvidence(evidencePayload.files ?? []);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, [props.projectId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const checkDrift = useCallback(async () => {
    setBusy("drift");
    setError("");
    try {
      const payload = await bridge<{ drifts: Drift[]; summary: Record<string, number> }>("/api/v2/drift", "POST", {
        projectId: props.projectId,
        environmentId: envId,
      });
      setDrifts(payload.drifts ?? []);
      setDriftSummary(payload.summary ?? {});
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }, [envId, props.projectId]);

  const buildPlan = useCallback(
    async (kind: "upgrade" | "scale") => {
      if (!envId) {
        setError("先选择一个环境");
        return;
      }
      setBusy(kind);
      setError("");
      setSteps([]);
      try {
        const body =
          kind === "upgrade"
            ? {
                projectId: props.projectId,
                environmentId: envId,
                spec: {
                  targetId: upgrade.targetId,
                  release: upgrade.release,
                  chart: upgrade.chart,
                  version: upgrade.version,
                  namespace: upgrade.namespace,
                  gate: true,
                },
              }
            : {
                projectId: props.projectId,
                environmentId: envId,
                spec: {
                  targetId: scale.targetId,
                  namespace: "default",
                  workload: scale.workload,
                  targetReplicas: Number(scale.replicas) || 1,
                },
              };
        const payload = await bridge<{ plan: { goal: string; steps: PlanStep[] } }>(
          `/api/v2/plans/${kind}`,
          "POST",
          body,
        );
        setSteps(payload.plan.steps ?? []);
        setPlanGoal(payload.plan.goal);
        setNotice("计划已生成；提交审批后才会执行。");
        props.onRefresh?.();
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [envId, props, scale, upgrade],
  );

  return (
    <div className="space-y-3">
      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      <Panel
        title="governance（升级 / 扩缩 / 回滚）"
        description="变更先生成计划，再走同一张审批卡；升级计划同时带一份回滚计划。"
      >
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-[11px] text-foreground-subtle">
            环境
            <select
              value={envId}
              onChange={(event) => setEnvId(event.target.value)}
              className="ml-2 rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
            >
              {props.environments.map((env) => (
                <option key={env.id} value={env.id}>
                  {env.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-3 grid gap-2 md:grid-cols-2">
          <div className="rounded-lg border border-border bg-background p-3">
            <div className="text-xs font-medium text-foreground">升级</div>
            <div className="mt-2 grid gap-1.5">
              {(
                [
                  ["targetId", "目标机器"],
                  ["release", "Release"],
                  ["chart", "Chart"],
                  ["version", "版本（可空）"],
                ] as const
              ).map(([key, label]) => (
                <input
                  key={key}
                  value={upgrade[key]}
                  onChange={(event) => setUpgrade((prev) => ({ ...prev, [key]: event.target.value }))}
                  placeholder={label}
                  className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
                />
              ))}
            </div>
            <Button
              type="button"
              size="sm"
              className="mt-2"
              disabled={busy === "upgrade"}
              onClick={() => void buildPlan("upgrade")}
            >
              生成升级计划
            </Button>
          </div>
          <div className="rounded-lg border border-border bg-background p-3">
            <div className="text-xs font-medium text-foreground">扩缩</div>
            <div className="mt-2 grid gap-1.5">
              {(
                [
                  ["targetId", "目标机器"],
                  ["workload", "Deployment 名"],
                  ["replicas", "目标副本数"],
                ] as const
              ).map(([key, label]) => (
                <input
                  key={key}
                  value={scale[key]}
                  onChange={(event) => setScale((prev) => ({ ...prev, [key]: event.target.value }))}
                  placeholder={label}
                  className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
                />
              ))}
            </div>
            <Button type="button" size="sm" className="mt-2" disabled={busy === "scale"} onClick={() => void buildPlan("scale")}>
              生成扩缩计划
            </Button>
          </div>
        </div>

        {steps.length > 0 ? (
          <div className="mt-3 rounded-lg border border-border">
            <div className="flex items-center gap-2 border-b border-border px-3 py-2">
              <span className="text-xs text-foreground">{planGoal}</span>
              <label className="ml-auto flex items-center gap-1 text-[10px] text-foreground-subtle">
                <input type="checkbox" checked={expert} onChange={(event) => setExpert(event.target.checked)} />
                专家模式
              </label>
            </div>
            <div className="divide-y divide-border">
              {steps.map((step) => (
                <div key={step.id} className="px-3 py-1.5">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] text-foreground-subtle">{step.phase}</span>
                    <span className="font-mono text-[11px] text-foreground">{step.id}</span>
                    <span className="ml-auto text-[10px] text-foreground-subtle">
                      {step.capability || "—"} · {step.risk} · {step.approval}
                    </span>
                  </div>
                  {expert ? (
                    <pre className="mt-1 max-h-40 overflow-auto rounded bg-surface p-2 text-[10px] text-foreground-subtle">
                      {JSON.stringify(step.input ?? {}, null, 2)}
                    </pre>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </Panel>

      <Panel
        title="漂移"
        description="只报告差异，不自动改；每个差异都能变成一张升级/扩缩计划。"
        actions={
          <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={busy === "drift"} onClick={() => void checkDrift()}>
            <Activity className="size-3.5" />
            检查漂移
          </Button>
        }
      >
        {drifts.length === 0 ? (
          <Empty>还没有检查，或没有差异。</Empty>
        ) : (
          <div className="space-y-2">
            <div className="flex gap-2 text-[11px] text-foreground-subtle">
              <Badge variant="outline" className="text-[10px] border-destructive/40 text-destructive">
                critical {driftSummary.critical ?? 0}
              </Badge>
              <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-700">
                warning {driftSummary.warning ?? 0}
              </Badge>
              <Badge variant="outline" className="text-[10px]">
                info {driftSummary.info ?? 0}
              </Badge>
            </div>
            <div className="divide-y divide-border rounded-lg border border-border">
              {drifts.map((drift) => (
                <div key={drift.resourceId + drift.kind + (drift.field ?? "")} className="flex items-start gap-2 px-3 py-2">
                  <AlertTriangle
                    className={cn(
                      "mt-0.5 size-3.5",
                      drift.severity === "critical" ? "text-destructive" : "text-amber-600",
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs text-foreground">
                      {drift.kind} · <span className="font-mono text-[11px]">{drift.resourceId}</span>
                      {drift.field ? ` · ${drift.field}` : ""}
                    </div>
                    <div className="text-[11px] text-foreground-subtle">
                      期望 {drift.expected || "—"} / 实际 {drift.observed || "—"}
                      {drift.hint ? ` · ${drift.hint}` : ""}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Panel>

      <Panel title="时间线" description="审计、运行与审批按时间合并；correlation id 把一次变更串起来。">
        {timeline.length === 0 ? (
          <Empty>没有事件。</Empty>
        ) : (
          <div className="divide-y divide-border rounded-lg border border-border">
            {timeline.slice(0, 40).map((entry, index) => (
              <div key={`${entry.at}-${index}`} className="flex items-start gap-2 px-3 py-2">
                <Link2 className="mt-0.5 size-3.5 text-foreground-subtle" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs text-foreground">{entry.title}</div>
                  <div className="text-[11px] text-foreground-subtle">
                    {entry.kind}
                    {entry.actor ? ` · ${entry.actor}` : ""}
                    {entry.detail ? ` · ${entry.detail}` : ""}
                  </div>
                </div>
                <span className="shrink-0 text-[10px] text-foreground-subtle">{formatTime(entry.at)}</span>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel
        title="证据"
        description="每次运行一份 JSONL：计划、审批、步骤输出尾部与验证结果。"
        actions={
          <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => void reload()}>
            <Database className="size-3.5" />
            刷新
          </Button>
        }
      >
        {evidence.length === 0 ? (
          <Empty>没有证据文件。</Empty>
        ) : (
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>运行</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>行数</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>大小</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>更新</th>
              </tr>
            </thead>
            <tbody>
              {evidence.slice(0, 20).map((file) => (
                <tr key={file.runId}>
                  <td className={cn(TABLE_CELL, "px-2 py-1 font-mono text-[10px]")}>{file.runId}</td>
                  <td className={cn(TABLE_CELL, "px-2 py-1 text-[11px]")}>{file.lines}</td>
                  <td className={cn(TABLE_CELL, "px-2 py-1 text-[11px]")}>{Math.round(file.sizeBytes / 1024)} KB</td>
                  <td className={cn(TABLE_CELL, "px-2 py-1 text-[11px]")}>{formatTime(file.modifiedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}
