import { useAccessNavigation } from "@/rexyn/access/rexynAccessStore.js";
import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  CircleDollarSign,
  CloudCog,
  RefreshCw,
  Server,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText, formatTime } from "../bridge.js";
import { sshBadge, useProbeClock } from "../machineStatus.js";
import { Notice } from "../ui.js";
import { ProjectDependenciesPanel } from "./ProjectDependenciesPanel.js";
import {
  Callout,
  ChoiceChips,
  Eyebrow,
  FactSheet,
  MetricStrip,
  ScoreRing,
  Section,
  StatusPill,
  TrendChart,
  type Tone,
} from "./cards.js";

/**
 * 项目仪表盘。
 *
 * 一屏回答四个问题，顺序就是人关心的顺序：
 *   1. 现在健康吗？—— 健康分与信号（分数由后端从事实推导，不存过期结论）
 *   2. 我该做什么？—— 待办队列，每条都能一句话交给 Agent
 *   3. 在花多少钱？—— 月成本、趋势、按类型/环境分解
 *   4. 最近发生了什么？—— 运行卡片与环境分布
 *
 * 这里没有输入框：需要改什么，点一条待办或说一句话，Agent 去改计划。
 */

interface DashboardResource {
  id: string;
  environmentId: string;
  kind: string;
  provider?: string;
  region?: string;
  externalId?: string;
  state: string;
  costCents?: number;
}

interface DashboardMachine {
  last_probe_at?: string;
  id: string;
  name: string;
  host: string;
  status: string;
  role?: string;
}

interface HealthSignal {
  id: string;
  label: string;
  state: "healthy" | "attention" | "critical" | "neutral";
  detail: string;
  count: number;
  action?: string;
}

interface DashboardTodo {
  id: string;
  kind: string;
  title: string;
  detail: string;
  severity: "critical" | "warning" | "info";
  action?: string;
}

interface RunCard {
  id: string;
  planId: string;
  goal?: string;
  environmentId: string;
  environmentName?: string;
  state: string;
  stateLabel: string;
  createdAt: string;
  durationMs: number;
  stepsTotal: number;
  stepsDone: number;
  failedStep?: string;
}

interface CostSlice {
  key: string;
  label: string;
  cents: number;
  count: number;
}

interface Dashboard {
  project: { id: string; name: string; kind?: string; template?: string };
  generatedAt: string;
  environments: { id: string; name: string; profile: string }[];
  resources: DashboardResource[];
  shared: DashboardResource[];
  machines: DashboardMachine[];
  health: {
    score: number;
    state: "healthy" | "attention" | "critical";
    headline: string;
    signals: HealthSignal[];
  };
  cost: {
    currency: string;
    monthlyCents: number;
    deltaCents: number;
    trend: { date: string; cents: number }[];
    byKind: CostSlice[];
    byEnvironment: CostSlice[];
    unpriced: number;
  };
  todos: DashboardTodo[];
  runs: RunCard[];
  counts: {
    resources: number;
    shared: number;
    machines: number;
    environments: number;
    members: number;
    pendingApprovals: number;
    failedRuns24h: number;
    monthlyCents: number;
    todos: number;
  };
  costDays: number;
}

const PROFILE_NAME: Record<string, string> = {
  "single-linux": "单机",
  "ha-linux": "高可用 Linux",
  "single-k3s": "单机 K3s",
  "ha-k3s": "高可用 K3s",
  compose: "Compose",
};

const HEALTH_TONE: Record<string, Tone> = {
  healthy: "success",
  attention: "warning",
  critical: "danger",
  neutral: "neutral",
};

const HEALTH_LABEL: Record<string, string> = {
  healthy: "正常",
  attention: "需要关注",
  critical: "需要处理",
  neutral: "未知",
};

const SIGNAL_DOT: Record<string, string> = {
  healthy: "bg-emerald-500",
  attention: "bg-amber-500",
  critical: "bg-destructive",
  neutral: "bg-foreground/25",
};

const RUN_TONE: Record<string, Tone> = {
  succeeded: "success",
  failed: "danger",
  running: "primary",
  paused: "warning",
  pending: "neutral",
};

const SEVERITY_DOT: Record<string, string> = {
  critical: "bg-destructive",
  warning: "bg-amber-500",
  info: "bg-primary/60",
};

/** 金额按“分”存储；仪表盘只展示到元，超过一千加千分位。 */
function yuan(cents: number): string {
  const value = cents / 100;
  const text = Math.abs(value) >= 1000 ? Math.round(value).toLocaleString("zh-CN") : value.toFixed(value % 1 === 0 ? 0 : 2);
  return `${value < 0 ? "-" : ""}¥${text.replace("-", "")}`;
}

function fromNow(value?: string): string {
  if (!value) return "—";
  const at = new Date(value).getTime();
  if (Number.isNaN(at)) return value;
  const diff = Date.now() - at;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 30 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  return formatTime(value);
}

function formatDuration(ms: number): string {
  if (!ms || ms < 0) return "";
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m${seconds ? `${seconds}s` : ""}`;
}

export function ProjectDashboardPanel(props: {
  projectId: string;
  projectName: string;
  onAsk?: (prompt: string) => void;
  onCreateEnvironment?: () => void;
}): ReactElement {
  const { onAsk, projectId, projectName } = props;
  const now = useProbeClock();
  const [data, setData] = useState<Dashboard | null>(null);
  const [days, setDays] = useState<"7" | "14" | "30">("14");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setBusy("load");
    setError("");
    try {
      const payload = await bridge<Dashboard>(
        `/api/v2/projects/${encodeURIComponent(projectId)}/dashboard?days=${days}`,
      );
      if (payload.project.id !== projectId) throw Error("仪表盘项目归属不符");
      setData({
        ...payload,
        resources: payload.resources ?? [],
        environments: payload.environments ?? [],
        machines: payload.machines ?? [],
        shared: payload.shared ?? [],
        todos: payload.todos ?? [],
        runs: payload.runs ?? [],
        health: { ...payload.health, signals: payload.health.signals ?? [] },
        cost: {
          ...payload.cost,
          byKind: payload.cost.byKind ?? [],
          byEnvironment: payload.cost.byEnvironment ?? [],
          trend: payload.cost.trend ?? [],
        },
      });
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }, [projectId, days]);

  useEffect(() => {
    void load();
  }, [load]);

  const ask = useCallback(
    (prompt: string): void => {
      onAsk?.(`在部署项目「${projectName}」（${projectId}）中：${prompt}`);
    },
    [onAsk, projectId, projectName],
  );

  const keySignals = useMemo(
    () => (data ? data.health.signals.filter((signal) => signal.state !== "neutral").slice(0, 4) : []),
    [data],
  );

  if (error) {
    return (
      <div className="space-y-3">
        <Notice tone="error">{error}</Notice>
        <Button variant="outline" size="sm" onClick={() => void load()}>
          重试
        </Button>
      </div>
    );
  }

  if (!data) {
    return <div className="py-12 text-center text-xs text-foreground-subtle">正在汇总本项目的健康、成本与待办…</div>;
  }

  const { health, cost, todos, runs, counts } = data;
  const costTone: Tone = cost.deltaCents > 0 ? "warning" : cost.deltaCents < 0 ? "success" : "neutral";
  const healthTone = HEALTH_TONE[health.state] ?? "neutral";
  const readyMachines = data.machines.filter((machine) => sshBadge(machine, now).tone === "success").length;
  const maxKind = Math.max(1, ...cost.byKind.map((slice) => slice.cents));
  const envCost = new Map(cost.byEnvironment.map((slice) => [slice.key, slice]));

  const askAllTodos = (): void => {
    if (todos.length === 0) {
      ask("做一次只读巡检：检查资源状态、机器可达性与最近运行，按影响排序给出结论与下一步。");
      return;
    }
    const list = todos
      .map((todo, index) => `${index + 1}. ${todo.title}（${todo.detail}）`)
      .join("；");
    ask(`按顺序处理这些待办：${list}。逐条给出方案、影响面与回滚方式；破坏性动作等我审批。`);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px] text-foreground-subtle">
          <Activity className="size-3.5" />
          项目仪表盘
          <span className="text-foreground/20">·</span>
          更新于 {fromNow(data.generatedAt)}
        </div>
        <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => void load()} disabled={busy === "load"}>
          <RefreshCw className={cn("size-3.5", busy === "load" && "animate-spin")} />
          刷新
        </Button>
      </div>

      <div className="grid gap-3 xl:grid-cols-[minmax(0,310px)_minmax(0,1fr)]">
        <div className="flex flex-col rounded-2xl border border-border bg-background p-4">
          <div className="flex items-center justify-between">
            <Eyebrow>健康</Eyebrow>
            <StatusPill tone={healthTone} dot>
              {HEALTH_LABEL[health.state] ?? health.state}
            </StatusPill>
          </div>
          <div className="mt-3 flex items-center gap-4">
            <ScoreRing value={health.score} caption="分" size={96} />
            <div className="min-w-0">
              <div className="text-sm font-semibold leading-snug text-foreground">{health.headline}</div>
              <div className="mt-1 text-[11px] leading-relaxed text-foreground-subtle">
                {counts.resources} 项资源 · {counts.machines} 台机器 · {counts.environments} 个环境
              </div>
            </div>
          </div>
          <ul className="mt-3 mb-3 space-y-1.5 border-t border-border/70 pt-3">
            {keySignals.length === 0 ? (
              <li className="flex items-center gap-2 text-[11px] text-foreground">
                <CheckCircle2 className="size-3.5 text-emerald-600" />
                所有健康信号正常
              </li>
            ) : (
              keySignals.map((signal) => (
                <li key={signal.id} className="flex items-start gap-2 text-[11px]">
                  <span className={cn("mt-1 size-1.5 shrink-0 rounded-full", SIGNAL_DOT[signal.state])} />
                  <span className="w-8 shrink-0 text-foreground-subtle">{signal.label}</span>
                  <span className="min-w-0 flex-1 text-foreground">{signal.detail}</span>
                </li>
              ))
            )}
          </ul>
          <Button className="mt-auto w-full" size="sm" variant="outline" onClick={askAllTodos}>
            <Sparkles className="size-3.5" />
            {counts.todos ? "让 Agent 处理待办" : "做一次只读巡检"}
          </Button>
        </div>

        <div className="flex flex-col rounded-2xl border border-border bg-background p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <Eyebrow>待办</Eyebrow>
              <p className="mt-1 text-[11px] text-foreground-subtle">按严重度排序；每条都能直接交给 Agent。</p>
            </div>
            <StatusPill tone={counts.todos ? "warning" : "success"}>
              {counts.todos ? `${counts.todos} 项` : "已清空"}
            </StatusPill>
          </div>
          {todos.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-1.5 py-6 text-center">
              <CheckCircle2 className="size-6 text-emerald-600" />
              <p className="text-xs font-medium text-foreground">没有待处理项</p>
              <p className="max-w-sm text-[11px] leading-relaxed text-foreground-subtle">
                健康信号里没有异常。可以发起一次只读巡检，确认没有遗漏。
              </p>
            </div>
          ) : (
            <ul className="mt-2 divide-y divide-border/70">
              {todos.slice(0, 4).map((todo) => (
                <li key={todo.id} className="flex items-start gap-2 py-2 first:pt-1">
                  <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", SEVERITY_DOT[todo.severity])} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-foreground">{todo.title}</div>
                    <div className="truncate text-[10px] text-foreground-subtle">{todo.detail}</div>
                  </div>
                  <Button
                    variant="ghost"
                    size="xs"
                    className="shrink-0"
                    onClick={() => ask(todo.action ?? todo.title)}
                  >
                    交给 Agent
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {counts.todos > 4 ? (
            <button
              type="button"
              className="mt-2 self-start text-[11px] text-primary hover:underline"
              onClick={askAllTodos}
            >
              还有 {counts.todos - 4} 项，一起处理
            </button>
          ) : null}
        </div>
      </div>

      <MetricStrip
        items={[
          {
            label: "月运行成本",
            value: yuan(counts.monthlyCents),
            hint: cost.unpriced ? `${cost.unpriced} 项资源未定价` : `按 ${data.costDays} 天窗口统计`,
            tone: cost.unpriced ? "warning" : undefined,
          },
          {
            label: "资源",
            value: String(counts.resources),
            hint: counts.shared ? `${counts.shared} 项从其它项目共享` : "全部为本项目拥有",
          },
          {
            label: "机器",
            value: counts.machines ? `${readyMachines}/${counts.machines}` : "—",
            hint: counts.machines ? "近五分钟 SSH 可达 / 已登记" : "还没有机器",
            tone: counts.machines === 0 ? "warning" : readyMachines === counts.machines ? "success" : "danger",
          },
          {
            label: "待办",
            value: String(counts.todos),
            hint: `${counts.pendingApprovals} 项待审批 · ${counts.failedRuns24h} 次失败（24h）`,
            tone: counts.todos ? "warning" : "success",
          },
        ]}
      />

      <Section
        title="成本"
        description="月运行成本与窗口内变化；未定价资源单独标注，不按零元计入趋势。"
        actions={
          <ChoiceChips
            label="成本窗口"
            value={days}
            onSelect={(value) => setDays(value as "7" | "14" | "30")}
            options={[
              { id: "7", label: "7 天" },
              { id: "14", label: "14 天" },
              { id: "30", label: "30 天" },
            ]}
          />
        }
      >
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="rounded-2xl border border-border bg-background p-4">
            <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
              <span className="text-3xl font-semibold tracking-tight tabular-nums text-foreground">
                {yuan(cost.monthlyCents)}
              </span>
              <span className="pb-1 text-[11px] text-foreground-subtle">/ 月</span>
              <StatusPill tone={costTone}>
                {cost.deltaCents === 0 ? (
                  "窗口内持平"
                ) : (
                  <>
                    {cost.deltaCents > 0 ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
                    {yuan(Math.abs(cost.deltaCents))} · 较 {data.costDays} 天前
                  </>
                )}
              </StatusPill>
              {cost.unpriced ? (
                <span className="pb-1 text-[10px] text-foreground-subtle">{cost.unpriced} 项未定价</span>
              ) : null}
            </div>
            <TrendChart
              className="mt-3"
              height={140}
              tone={cost.deltaCents > 0 ? "warning" : "primary"}
              points={cost.trend.map((point) => ({ label: point.date, value: point.cents / 100 }))}
              formatValue={(value) => `¥${Math.round(value).toLocaleString("zh-CN")}`}
            />
          </div>
          <div className="rounded-2xl border border-border bg-background p-4">
            <div className="flex items-center gap-1.5">
              <CircleDollarSign className="size-3.5 text-foreground-subtle" />
              <Eyebrow>按类型</Eyebrow>
            </div>
            {cost.byKind.length === 0 ? (
              <p className="mt-3 text-[11px] leading-relaxed text-foreground-subtle">
                还没有可计价的资源。接入或采购后，这里按类型拆分。
              </p>
            ) : (
              <div className="mt-2.5 space-y-2">
                {cost.byKind.map((slice) => (
                  <div key={slice.key}>
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate text-foreground">{slice.label}</span>
                      <span className="shrink-0 tabular-nums text-foreground-subtle">
                        {yuan(slice.cents)} · {slice.count}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface">
                      <div
                        className="h-full rounded-full bg-primary/70 transition-[width] duration-500"
                        style={{ width: `${Math.max(4, (slice.cents / maxKind) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Section>

      <div className="grid gap-4 xl:grid-cols-2">
        <Section title="最近运行" description="一次运行对应一张计划与一次审批；失败会直接进待办。">
          <div className="overflow-hidden rounded-2xl border border-border bg-background">
            {runs.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
                <CloudCog className="size-5 text-foreground-subtle" />
                <p className="text-xs text-foreground">还没有运行记录</p>
                <p className="max-w-xs text-[11px] leading-relaxed text-foreground-subtle">
                  先评估形态并生成第一张计划；执行前会看到影响面与费用。
                </p>
                <Button size="sm" variant="outline" onClick={() => ask("评估当前项目该用哪种形态，给出成本与风险，再生成计划等我审批。")}>
                  让 Agent 评估
                </Button>
              </div>
            ) : (
              <ul className="divide-y divide-border/70">
                {runs.map((run) => {
                  const percent = run.stepsTotal ? Math.round((run.stepsDone / run.stepsTotal) * 100) : 0;
                  return (
                    <li key={run.id} className="flex items-start gap-3 px-4 py-2.5">
                      <StatusPill tone={RUN_TONE[run.state] ?? "neutral"} dot className="mt-0.5 shrink-0">
                        {run.stateLabel}
                      </StatusPill>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-1.5">
                          <span className="truncate text-xs font-medium text-foreground">{run.goal || run.planId}</span>
                          {run.environmentName ? (
                            <span className="shrink-0 text-[10px] text-foreground-subtle">· {run.environmentName}</span>
                          ) : null}
                          <span className="ml-auto shrink-0 text-[10px] text-foreground-subtle">{fromNow(run.createdAt)}</span>
                        </div>
                        <div className="mt-1 flex items-center gap-2">
                          <div className="h-1 w-20 shrink-0 overflow-hidden rounded-full bg-surface">
                            <div
                              className={cn(
                                "h-full rounded-full",
                                run.state === "failed" ? "bg-destructive/70" : run.state === "succeeded" ? "bg-emerald-500/80" : "bg-primary/70",
                              )}
                              style={{ width: `${Math.max(percent, 3)}%` }}
                            />
                          </div>
                          <span className="truncate text-[10px] text-foreground-subtle">
                            {run.stepsDone}/{run.stepsTotal} 步
                            {run.durationMs ? ` · ${formatDuration(run.durationMs)}` : ""}
                            {run.failedStep ? ` · 失败于 ${run.failedStep}` : ""}
                          </span>
                        </div>
                      </div>
                      <Button variant="ghost" size="xs" className="shrink-0" onClick={() => ask(`分析运行 ${run.id}，定位结果与下一步。`)}>
                        分析
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Section>

        <Section
          title="资源分布"
          description="按环境分组；共享进来的资源所有权仍在原项目。"
          actions={
            <Button variant="ghost" size="sm" onClick={() => ask("盘点本项目资源：按环境列出用途、状态与月成本，指出可回收项。")}>
              盘点
            </Button>
          }
        >
          <div className="rounded-2xl border border-border bg-background p-4">
            {data.environments.length === 0 ? (
              <Callout
                tone="warning"
                title="还没有环境"
                action={
                  props.onCreateEnvironment ? (
                    <Button size="sm" variant="outline" onClick={props.onCreateEnvironment}>
                      新建环境
                    </Button>
                  ) : undefined
                }
              >
                部署需要一个落点。先建 dev，验证通过后再建 prod。
              </Callout>
            ) : (
              <div className="space-y-2.5">
                {data.environments.map((environment) => {
                  const slice = envCost.get(environment.id);
                  const owned = data.resources.filter((resource) => resource.environmentId === environment.id);
                  const share = counts.resources ? owned.length / counts.resources : 0;
                  return (
                    <div key={environment.id}>
                      <div className="flex items-baseline gap-2 text-[11px]">
                        <span className="text-xs font-medium text-foreground">{environment.name}</span>
                        <Button size="sm" variant="ghost" onClick={() =>
                          useAccessNavigation.getState().navigate?.({ projectId, environmentId: environment.id, source: "dashboard" })
                        }>
                          访问服务
                        </Button>
                        <span className="text-foreground-subtle">{PROFILE_NAME[environment.profile] ?? environment.profile}</span>
                        <span className="ml-auto shrink-0 tabular-nums text-foreground-subtle">
                          {owned.length} 项 · {yuan(slice?.cents ?? 0)}/月
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface">
                        <div
                          className="h-full rounded-full bg-primary/60"
                          style={{ width: `${Math.max(owned.length ? 4 : 0, share * 100)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
                {data.shared.length ? (
                  <div className="flex items-center gap-1.5 border-t border-border/70 pt-2.5 text-[10px] text-foreground-subtle">
                    <span className="size-1.5 rounded-full bg-foreground/25" />
                    另有 {data.shared.length} 项从其它项目共享（只读）
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </Section>
      </div>

      <ProjectDependenciesPanel projectId={data.project.id} projectName={props.projectName} onAsk={onAsk} />

      <Section title="项目事实" description="这些值决定部署形态；修改走对话，不在这里编辑。">
        <FactSheet
          columns={4}
          rows={[
            { label: "类型", value: data.project.kind === "scratch" ? "独立会话（scratch）" : "部署项目（standard）" },
            { label: "模板", value: data.project.template || "blank", mono: true },
            { label: "成员", value: `${counts.members} 人` },
            { label: "共享", value: counts.shared ? `${counts.shared} 项只读` : "无" },
          ]}
        />
        {data.machines.length ? (
          <div className="flex flex-wrap gap-1.5">
            {data.machines.map((machine) => (
              <StatusPill
                key={machine.id}
                tone={sshBadge(machine, now).tone}
                dot
              >
                <Server className="size-3" />
                {machine.name} · {machine.host}
                {machine.role ? ` · ${machine.role}` : ""}
              </StatusPill>
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-[11px] text-amber-600">
            <TriangleAlert className="size-3.5" />
            本项目还没有机器；部署前需要接入或采购。
          </div>
        )}
      </Section>
    </div>
  );
}
