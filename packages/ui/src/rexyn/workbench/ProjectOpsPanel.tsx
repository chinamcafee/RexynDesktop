import { useAccessNavigation } from "@/rexyn/access/rexynAccessStore.js";
import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { Activity, AlertTriangle, FileText, GitBranch, Link2, RefreshCw, Scale, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText, formatTime } from "../bridge.js";
import { Empty, Notice, Panel } from "../ui.js";
import {
  Callout,
  ChoiceChips,
  Eyebrow,
  MetricStrip,
  Section,
  StatusPill,
  type Tone,
} from "./cards.js";

/**
 * 运维面板：变更计划、漂移、时间线与证据。
 *
 * 零表单：升级与扩缩不再向人要 targetId / chart / workload——那些是 Agent 从
 * 集群与发布记录里读出来的事实。人只在"扩到几个副本"这类有限选择上点一下，
 * 或在对话里说一句"把 API 扩到 3 个副本"。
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

const SEVERITY_TONE: Record<string, Tone> = {
  critical: "danger",
  warning: "warning",
  info: "neutral",
};

export function ProjectOpsPanel(props: {
  initialEnvironmentId?: string;
  projectId: string;
  projectName?: string;
  environments: { id: string; name: string }[];
  onAsk?: (prompt: string) => void;
  onRefresh?: () => void;
}): ReactElement {
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const [drifts, setDrifts] = useState<Drift[]>([]);
  const [driftSummary, setDriftSummary] = useState<Record<string, number>>({});
  const [evidence, setEvidence] = useState<EvidenceFile[]>([]);
  const [replicas, setReplicas] = useState("3");
  const [chosenEnv, setEnvId] = useState(props.initialEnvironmentId ?? "");
  const envLabel = (env: { id: string; name: string }) =>
    props.environments.some((v) => v.name === env.name && v.id !== env.id) ? env.name + " · " + env.id : env.name;
  const envId = props.environments.some((env) => env.id === chosenEnv)
    ? chosenEnv
    : props.environments.length === 1 ? props.environments[0]?.id ?? "" : "";
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const reload = useCallback(async () => {
    setError("");
    try {
      const [timelinePayload, evidencePayload] = await Promise.all([
        bridge<{ entries: TimelineEntry[] }>(`/api/v2/projects/${encodeURIComponent(props.projectId)}/timeline`),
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
      setNotice(payload.drifts?.length ? "发现差异；只报告，不会自动改。" : "没有发现差异。");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }, [envId, props.projectId]);

  const envName = useMemo(
    () => props.environments.find((env) => env.id === envId)?.name ?? "当前环境",
    [envId, props.environments],
  );

  const ask = (prompt: string): void => props.onAsk?.(prompt);

  return (
    <div className="space-y-5">
      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      <Section
        title="变更"
        description="先生成计划，再看影响面，最后才执行；升级会同时准备回滚。"
        actions={
          <Button size="sm" variant="outline" disabled={!envId} onClick={() =>
            useAccessNavigation.getState().navigate?.({ projectId: props.projectId, environmentId: envId, source: "ops" })
          }>
            访问服务
          </Button>
        }
      >
        {props.environments.length > 1 ? (
          <ChoiceChips
            label="选择环境"
            value={envId}
            onSelect={setEnvId}
            options={props.environments.map((env) => ({ id: env.id, label: envLabel(env) }))}
          />
        ) : null}

        <div className="grid gap-2 lg:grid-cols-2">
          <div className="flex flex-col gap-2 rounded-xl border border-border bg-background p-3">
            <div className="flex items-center gap-1.5">
              <GitBranch className="size-3.5 text-primary" />
              <span className="text-xs font-semibold text-foreground">升级 / 回滚</span>
              <StatusPill tone="neutral" className="ml-auto">一次审批</StatusPill>
            </div>
            <p className="text-[11px] leading-relaxed text-foreground-subtle">
              目标 Release、Chart 与可用版本由 Agent 从集群读取；你只需要决定“升不升”。
            </p>
            <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
              <Button
                size="sm"
                disabled={!envId}
                onClick={() =>
                  ask(
                    `为项目「${props.projectName ?? props.projectId}」的 ${envName} 环境生成升级计划：识别当前 Release 与 Chart，选一个稳定版本，附回滚计划与影响面。先出计划，等我审批。`,
                  )
                }
              >
                <Sparkles className="mr-1 size-3.5" /> 让 Agent 生成升级计划
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={!envId}
                onClick={() =>
                  ask(
                    `把 ${envName} 环境回滚到上一个稳定版本：先列出两个版本之间的差异与影响面，生成回滚计划，等我审批。`,
                  )
                }
              >
                回滚
              </Button>
            </div>
          </div>

          <div className="flex flex-col gap-2 rounded-xl border border-border bg-background p-3">
            <div className="flex items-center gap-1.5">
              <Scale className="size-3.5 text-primary" />
              <span className="text-xs font-semibold text-foreground">扩缩</span>
              <StatusPill tone="neutral" className="ml-auto">副本数是唯一变量</StatusPill>
            </div>
            <div className="space-y-1">
              <Eyebrow>目标副本</Eyebrow>
              <ChoiceChips
                label="目标副本数"
                value={replicas}
                onSelect={setReplicas}
                options={["1", "2", "3", "5", "10"].map((value) => ({
                  id: value,
                  label: value,
                  hint: value === "3" ? "生产最小冗余" : undefined,
                }))}
              />
            </div>
            <p className="text-[11px] leading-relaxed text-foreground-subtle">
              工作负载由 Agent 识别；计划里会给出成本差与滚动更新的影响面。
            </p>
            <div className="mt-auto pt-1">
              <Button
                size="sm"
                disabled={!envId}
                onClick={() =>
                  ask(
                    `把 ${envName} 环境的 API 工作负载扩到 ${replicas} 个副本：先识别 Deployment 名称与当前副本数，给出成本差和滚动更新影响面，生成计划等我审批。`,
                  )
                }
              >
                <Sparkles className="mr-1 size-3.5" /> 生成扩缩计划
              </Button>
            </div>
          </div>
        </div>
      </Section>

      <Panel
        title="漂移"
        description="只报告差异，不自动改；每个差异都能变成一张升级/扩缩计划。"
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled={busy === "drift"}
            onClick={() => void checkDrift()}
          >
            <Activity className={cn("size-3.5", busy === "drift" && "animate-pulse")} />
            检查漂移
          </Button>
        }
      >
        {drifts.length === 0 ? (
          <Empty>还没有检查，或没有差异。</Empty>
        ) : (
          <div className="space-y-3">
            <MetricStrip
              items={[
                {
                  label: "严重",
                  value: String(driftSummary.critical ?? 0),
                  tone: (driftSummary.critical ?? 0) > 0 ? "danger" : "neutral",
                },
                {
                  label: "警告",
                  value: String(driftSummary.warning ?? 0),
                  tone: (driftSummary.warning ?? 0) > 0 ? "warning" : "neutral",
                },
                { label: "提示", value: String(driftSummary.info ?? 0) },
                { label: "差异总数", value: String(drifts.length) },
              ]}
            />
            <div className="space-y-1.5">
              {drifts.map((drift) => (
                <div
                  key={drift.resourceId + drift.kind + (drift.field ?? "")}
                  className="flex items-start gap-2 rounded-xl border border-border bg-background px-3 py-2"
                >
                  <AlertTriangle
                    className={cn("mt-0.5 size-3.5", drift.severity === "critical" ? "text-destructive" : "text-amber-600")}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-foreground">
                      {drift.kind}
                      <span className="font-mono text-[10px] text-foreground-subtle">{drift.resourceId}</span>
                      {drift.field ? <span className="text-foreground-subtle">· {drift.field}</span> : null}
                      <StatusPill tone={SEVERITY_TONE[drift.severity] ?? "neutral"} className="ml-auto">
                        {drift.severity}
                      </StatusPill>
                    </div>
                    <div className="mt-0.5 text-[10px] leading-relaxed text-foreground-subtle">
                      期望 <span className="font-mono">{drift.expected || "—"}</span> / 实际{" "}
                      <span className="font-mono">{drift.observed || "—"}</span>
                      {drift.hint ? ` · ${drift.hint}` : ""}
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() =>
                      ask(
                        `处理这条漂移：${drift.kind} ${drift.resourceId} ${drift.field ?? ""}，期望 ${drift.expected ?? "—"}，实际 ${drift.observed ?? "—"}。先判断应该改配置还是改期望，生成最小变更计划等我审批。`,
                      )
                    }
                  >
                    处理
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </Panel>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
        <Panel title="时间线" description="审计、运行与审批按时间合并；一次变更只有一条主线。">
          {timeline.length === 0 ? (
            <Empty>没有事件。</Empty>
          ) : (
            <ol className="relative space-y-2 border-l border-border/70 pl-3">
              {timeline.slice(0, 40).map((entry, index) => (
                <li key={`${entry.at}-${index}`} className="relative">
                  <span className="absolute -left-[17px] top-1.5 size-2 rounded-full border border-background bg-foreground-subtle/40" />
                  <div className="flex items-baseline gap-2">
                    <Link2 className="size-3 shrink-0 text-foreground-subtle" />
                    <span className="min-w-0 flex-1 truncate text-xs text-foreground" title={entry.title}>
                      {entry.title}
                    </span>
                    <span className="shrink-0 text-[10px] text-foreground-subtle">{formatTime(entry.at)}</span>
                  </div>
                  <div className="ml-5 text-[10px] leading-relaxed text-foreground-subtle">
                    {entry.kind}
                    {entry.actor ? ` · ${entry.actor}` : ""}
                    {entry.detail ? ` · ${entry.detail}` : ""}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Panel>

        <Panel
          title="证据"
          description="每次运行一份 JSONL：计划、审批、步骤输出尾部与验证结果。"
          actions={
            <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => void reload()}>
              <RefreshCw className="size-3.5" /> 刷新
            </Button>
          }
        >
          {evidence.length === 0 ? (
            <Empty>没有证据文件。</Empty>
          ) : (
            <div className="space-y-1.5">
              {evidence.slice(0, 12).map((file) => (
                <div key={file.runId} className="flex items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5">
                  <FileText className="size-3.5 shrink-0 text-foreground-subtle" />
                  <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-foreground">{file.runId}</span>
                  <span className="text-[10px] text-foreground-subtle">{file.lines} 行</span>
                  <span className="text-[10px] text-foreground-subtle">{Math.round(file.sizeBytes / 1024)} KB</span>
                  <span className="text-[10px] text-foreground-subtle">{formatTime(file.modifiedAt)}</span>
                </div>
              ))}
            </div>
          )}
          <Callout tone="info" className="mt-3">
            原始文件保存在本机 evidence 目录，不进入模型上下文；这里只展示元数据。
          </Callout>
        </Panel>
      </div>

      
    </div>
  );
}
