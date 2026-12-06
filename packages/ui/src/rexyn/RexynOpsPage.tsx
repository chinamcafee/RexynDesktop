/* eslint-disable max-lines -- 设备级能力台（云/机器/知识库/流转/设置）与动作卡共用同一页面状态，拆分会让跨页签上下文重复。 */
import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import {
  ArrowUpRight,
  Boxes,
  Check,
  ChevronDown,
  CircleDashed,
  CloudCog,
  FolderKanban,
  Plus,
  Server,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.js";
import { cloudProviderStatusLabel, getCloudProvider } from "@/rexyn/providers.js";
import { cn } from "@/components/lib/utils.js";
import { bridge } from "./bridge.js";
import { RexynHandoffPanel } from "./RexynHandoffPanel.js";
import { RexynKnowledgePanel } from "./RexynKnowledgePanel.js";
import { RexynCloudPanel, type CloudVendorContext } from "./RexynCloudPanel.js";
import { buildTakeoverCapabilities } from "./takeoverPrompt.js";
import { buildQuickActions } from "./quickActions.js";
import { RexynMachinesPanel } from "./RexynMachinesPanel.js";
import { Panel, Stat } from "./ui.js";
import { AskDock, ChoiceChips } from "./workbench/cards.js";

interface DeploymentProject {
  id: string;
  application_id?: string;
  name: string;
  environment: string;
  cluster_id?: string;
  profile?: string;
  provider?: string;
  workspace_path?: string;
  status: string;
}

interface Cluster {
  id: string;
  name: string;
  region?: string;
  environment?: string;
}

interface Incident {
  id: string;
  cluster_id: string;
  severity: string;
  state: string;
  title: string;
  summary?: string;
  service?: string;
  opened_at?: string;
}

interface Plan {
  id: string;
  cluster_id: string;
  goal: string;
  risk: string;
  state: string;
}

interface Runbook {
  id: string;
  title: string;
  severity: string;
}

interface Evidence {
  id: string;
  incident_id?: string;
  type: string;
  sha256: string;
  size_bytes: number;
  summary?: string;
  created_at?: string;
}

interface TodayData {
  clusters: Cluster[];
  incidents: Incident[];
  plans: Plan[];
  runbooks: Runbook[];
  sync: Record<string, unknown>;
}

interface TopologyData {
  name: string;
  provider?: string;
  region?: string;
  clusters: { name: string; namespaces: { name: string; workloads: string[] }[] }[];
  error?: string;
}

interface CostData {
  planned_changes: number;
  by_currency_cents: Record<string, number>;
  by_cluster_cents: Record<string, number>;
  note: string;
}

interface SettingsData {
  models: { builtin: Endpoint[]; user: Endpoint[] };
  sessionSync: { policy: string };
  adapters: Record<string, { note?: string; mode?: string }>;
}

interface Endpoint {
  id: string;
  name: string;
  protocol: string;
  model: string;
}

interface AgentResult {
  plan?: Plan;
  transcript?: { role: string; content: string }[];
  steps?: number;
  tool_calls?: number;
  estimated_tokens?: number;
  stopped_reason?: string;
  evidence_id?: string;
}

function normalizeInitialTab(value?: string): Tab {
  // X01：旧的项目级页签已搬到工作台（项目 → 运维/团队/中继），这里只保留
  // 设备级能力。入口只留一套，避免同一份运行数据出现两个真相。
  return VISIBLE_TABS.some(([id]) => id === value) ? (value as Tab) : "cloud";
}

const TABS = [
  ["today", "今日运维"],
  ["cloud", "云账号"],
  ["machines", "机器池"],
  ["deploy", "部署应用"],
  ["sessions", "会话"],
  ["topology", "拓扑"],
  ["incidents", "事件"],
  ["plans", "计划 / 审批"],
  ["knowledge", "知识库"],
  ["handoff", "设备与流转"],
  ["evidence", "证据"],
  ["cost", "成本"],
  ["agent", "AI 运维"],
  ["settings", "设置"],
] as const;

type Tab = (typeof TABS)[number][0];

/** 能力台可见页签：只保留设备级能力，项目级视图归工作台。 */
const VISIBLE_TABS = TABS.filter(
  ([id]) =>
    id === "cloud" ||
    id === "machines" ||
    id === "knowledge" ||
    id === "handoff" ||
    id === "settings",
);

/** 没有部署项目时不展示运行数据的页签；凭据保险箱等设备级页面不在此列。 */
const PROJECT_SCOPED_TABS: readonly Tab[] = [
  "topology",
  "incidents",
  "plans",
  "evidence",
  "cost",
  "agent",
];

function badgeTone(value: string): string {
  switch (value) {
    case "P1":
    case "OPEN":
    case "FAILED":
      return "border-destructive/40 text-destructive";
    case "P2":
    case "PENDING_APPROVAL":
    case "ACKNOWLEDGED":
      return "border-warning/40 text-warning";
    default:
      return "border-border text-foreground-subtle";
  }
}

function fmtTime(value?: string): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN", { hour12: false });
}

function fmtBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`;
  return `${(value / 1024 / 1024).toFixed(1)} MiB`;
}

function fmtCents(cents: number, currency: string): string {
  return `${currency} ${(cents / 100).toFixed(2)}`;
}

/** 云账号页的动作带：与下方厂商轨同一容器、同一左边线，用共同区域表达归属。 */
function QuickActionBand(props: {
  actions: ReturnType<typeof buildQuickActions>;
  activeVendorName?: string | undefined;
  onRun?: ((prompt: string) => void) | undefined;
}): ReactElement {
  return (
    <div className="grid grid-cols-1 divide-y divide-border border-b border-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      {props.actions.map((action) => {
        const Icon = action.id === "cloud" ? CloudCog : action.id === "machine" ? Server : Boxes;
        const scoped = Boolean(action.scope) && action.scope === props.activeVendorName;
        return (
          <button
            key={action.id}
            type="button"
            onClick={() => props.onRun?.(action.prompt)}
            className="group flex items-center gap-2.5 px-4 py-3 text-left transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40"
          >
            <Icon className="size-4 shrink-0 text-foreground-subtle transition-colors group-hover:text-foreground" aria-hidden="true" />
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              <span className="truncate text-[13px] font-medium text-foreground">{action.label}</span>
              {action.scope ? (
                <span
                  className={cn(
                    "shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-normal",
                    // 与厂商轨选中项同一套配色：同一朵云在两处长得一样。
                    scoped
                      ? "border-primary/45 bg-primary/10 text-primary"
                      : "border-border bg-background text-foreground-subtle",
                  )}
                >
                  {action.scope}
                </span>
              ) : null}
            </span>
            <ArrowUpRight className="size-3.5 shrink-0 text-foreground-subtle/50 transition-colors group-hover:text-foreground" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

/**
 * 当前上下文芯片：一个控件表达"现在绑在哪个项目"，点开才能切。
 *
 * 原来这里是一整句"选择或创建部署项目后启用云控制台"，加上页签下一整条横幅，
 * 同一件事说了两遍且都要读。芯片只显示状态：独立会话（中性）/ 项目名（主色），
 * 后果放进 title，不占正文。
 */
function ProjectContextChip(props: {
  project?: DeploymentProject;
  projects: DeploymentProject[];
  onSelect?: (project: DeploymentProject) => void;
  onCreate: () => void;
}): ReactElement {
  const current = props.project;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`当前上下文：${current ? `部署项目 ${current.name}` : "独立会话"}，点击切换`}
          title={
            current
              ? "云账号、机器与部署产物默认归属到这个项目"
              : "云账号、机器与部署产物默认未归属；产物可在凭据保险箱或资源清单里收编到项目"
          }
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
            current
              ? "border-primary/45 bg-primary/10 text-primary hover:bg-primary/15"
              : "border-border text-foreground-subtle hover:border-foreground/25 hover:text-foreground",
          )}
        >
          {current ? (
            <FolderKanban className="size-3.5" aria-hidden="true" />
          ) : (
            <CircleDashed className="size-3.5" aria-hidden="true" />
          )}
          <span className="max-w-[10rem] truncate">{current ? current.name : "独立会话"}</span>
          <ChevronDown className="size-3 opacity-60" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[14rem]">
        <DropdownMenuLabel>{current ? "切换项目" : "选择项目"}</DropdownMenuLabel>
        {props.projects.map((project) => (
          <DropdownMenuItem
            key={project.id}
            onSelect={() => props.onSelect?.(project)}
            disabled={project.id === current?.id}
          >
            <span className="min-w-0 flex-1 truncate">{project.name}</span>
            {project.id === current?.id ? <Check className="size-3.5" aria-hidden="true" /> : null}
          </DropdownMenuItem>
        ))}
        {props.projects.length > 0 ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem onSelect={props.onCreate}>
          <Plus className="size-3.5" aria-hidden="true" />
          新建部署项目
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function RexynOpsPage({
  projectId,
  initialTab,
  onStartVibe,
  onOpenCreateProject,
  onOpenBrowser,
  onSelectProject,
  onOpenVault,
}: {
  projectId?: string;
  /** 预留：从侧栏/外部深链预选某个标签。 */
  initialTab?: string;
  onStartVibe?: (
    prompt: string,
    mention?: import("@/store/zcodeSessionStoreTypes.js").ComposerMentionPrefill,
    phase?: import("@/rexyn/phases.js").RexynPhase,
    skillMentions?: string[],
    options?: { toolMentions?: readonly string[] },
  ) => void;
  onOpenCreateProject: () => void;
  onOpenBrowser?: (url: string) => void;
  /** 未指定项目时，从已有部署项目里选一个进入它的运维面板。 */
  onSelectProject?: (project: DeploymentProject) => void;
  /** 打开一级板块「凭据保险箱」。 */
  onOpenVault?: () => void;
}): ReactElement {
  const [tab, setTab] = useState<Tab>(() => normalizeInitialTab(initialTab));
  // 侧栏再次点击「凭据保险箱」时组件可能已挂载，必须跟随 prop 切换；
  // prop 被清空（点了 RexynOps 本体）时回到默认标签。
  useEffect(() => {
    setTab(normalizeInitialTab(initialTab));
  }, [initialTab]);
  const [today, setToday] = useState<TodayData | null>(null);
  const [topology, setTopology] = useState<TopologyData | null>(null);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [cost, setCost] = useState<CostData | null>(null);
  const [settings, setSettings] = useState<SettingsData | null>(null);
  // 页面级快捷动作需要知道"当前在说哪朵云"：多渠道下写死腾讯云会直接错。
  const [vendorContext, setVendorContext] = useState<CloudVendorContext | null>(null);
  // 不打开「云账号」页也知道有哪几朵云：否则快捷卡在概览页只能显示"待选择云"。
  const [vendorList, setVendorList] = useState<Array<{ id: string; name: string; status: string }>>([]);
  useEffect(() => {
    let cancelled = false;
    let attempt = 0;
    const load = async () => {
      try {
        const payload = await bridge<{
          vendors: Array<{ vendor_id: string; display_name: string; status: string }>;
        }>("/api/cloud/vendors");
        if (cancelled) return;
        // 启动期 Bridge 可能还没起来：前几次失败/空列表都快速重试，避免快捷卡误显示"待选择云"。
        const vendors = payload.vendors || [];
        if (vendors.length === 0 && attempt < 2) {
          attempt += 1;
          window.setTimeout(() => void load(), 600 * attempt);
          return;
        }
        setVendorList(
          vendors.map((vendor) => ({
            id: vendor.vendor_id,
            name: vendor.display_name,
            status: vendor.status,
          })),
        );
      } catch {
        if (cancelled || attempt >= 4) return;
        attempt += 1;
        window.setTimeout(() => void load(), 400 * attempt);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleVendorContext = useCallback((context: CloudVendorContext | null) => {
    // 同值必须 bail：否则即使调用方稳定，每次上报一个新对象也会一直重渲染。
    setVendorContext((current) => {
      if (!context) return current;
      if (
        current &&
        current.id === context.id &&
        current.name === context.name &&
        current.status === context.status &&
        current.total === context.total
      ) {
        return current;
      }
      return context;
    });
    try {
      if (context) window.localStorage.setItem("rexyn.cloud.activeVendor", context.id);
    } catch {
      // 隐私模式写不进去不影响功能
    }
  }, []);

  const [initialVendor] = useState(() => {
    try {
      return window.localStorage.getItem("rexyn.cloud.activeVendor") ?? "";
    } catch {
      return "";
    }
  });

  // 别处页面也能用：有选中就用选中；只有一朵云时它天然是当前云；
  // 多朵且没选过则为 null——此时提示词让 Agent 先问，而不是替用户挑一朵。
  const activeVendor =
    vendorContext ??
    (vendorList.length === 1
      ? { id: vendorList[0]!.id, name: vendorList[0]!.name, status: vendorList[0]!.status, total: 1 }
      : null);
  const vendorCount = vendorContext?.total ?? vendorList.length;
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState("");
  const [approvals, setApprovals] = useState<Record<string, string>>({});
  const [projectList, setProjectList] = useState<DeploymentProject[]>([]);
  const [goal, setGoal] = useState("");
  const [clusterID, setClusterID] = useState("");
  const [agentResult, setAgentResult] = useState<AgentResult | null>(null);
  const [agentBusy, setAgentBusy] = useState(false);

  // 接管会话固定预载"建身份"技能并钉住关键工具：
  // 否则模型要么忘了先取流程，要么在 19 个工具里自己挑，落到旧的"建子账号"路径上。
  const startTakeover = useCallback(
    (prompt: string, vendor: { id: string; name: string } | null) => {
      // 能力清单与提示词同源：文本里点了名的技能/工具，必须同时在清单里，
      // 否则那张 chip 会退化成纯文本（"样式丢了"的真相）。
      const capabilities = buildTakeoverCapabilities(vendor);
      onStartVibe?.(prompt, undefined, undefined, [...capabilities.skills], {
        toolMentions: [...capabilities.tools],
      });
    },
    [onStartVibe],
  );

  const quickActions = buildQuickActions(activeVendor, vendorCount);

  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) setRefreshing(true);
    try {
      const [todayData, topologyData, evidenceData, costData, settingsData, projectData] = await Promise.all([
        bridge<TodayData>("/api/today"),
        bridge<TopologyData>(`/api/topology?project_id=${encodeURIComponent(projectId ?? "")}`),
        bridge<{ evidence: Evidence[] }>("/api/evidence"),
        bridge<CostData>("/api/cost"),
        bridge<SettingsData>("/api/settings"),
        bridge<{ projects: DeploymentProject[] }>("/api/projects"),
      ]);
      setToday(todayData);
      setTopology(topologyData);
      setEvidence(evidenceData.evidence ?? []);
      setCost(costData);
      setSettings(settingsData);
      setProjectList(projectData.projects ?? []);
      setClusterID((current) => current || todayData.clusters[0]?.id || "");
      setUpdatedAt(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [projectId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => void refresh(true), 15_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (projectId) void refresh(true);
  }, [projectId, refresh]);

  const act = async (label: string, action: () => Promise<void>): Promise<void> => {
    try {
      setError("");
      setNotice("");
      await action();
      setNotice(label);
      await refresh(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const acknowledge = (incident: Incident) =>
    act(`已接管事件 ${incident.title}`, async () => {
      await bridge("/api/incidents/ack", "POST", { id: incident.id, owner: "operator@desktop" });
    });

  const resolve = (incident: Incident) =>
    act(`已关闭事件 ${incident.title}`, async () => {
      await bridge("/api/incidents/resolve", "POST", { id: incident.id, summary: "resolved from RexynDesktop" });
    });

  const approve = (plan: Plan) =>
    act(`已批准计划 ${plan.id}`, async () => {
      const result = await bridge<{ approval: { id: string } }>("/api/plans/approve", "POST", { id: plan.id, as: "operator@desktop" });
      setApprovals((current) => ({ ...current, [plan.id]: result.approval.id }));
    });

  const apply = (plan: Plan) =>
    act(`已提交计划 ${plan.id}`, async () => {
      const approvalID = approvals[plan.id];
      if (!approvalID) throw new Error("请先批准该计划");
      if (plan.goal.startsWith("[cloud]")) {
        await bridge("/api/cloud/execute", "POST", {
          plan_id: plan.id,
          approval_id: approvalID,
          actor: "operator@desktop",
        });
        return;
      }
      await bridge("/api/plans/apply", "POST", { id: plan.id, approval_id: approvalID, as: "operator@desktop" });
    });

  const runAgent = async (targetGoal?: string): Promise<void> => {
    const intent = (targetGoal ?? goal).trim();
    if (selectedProject && !selectedProject.cluster_id) {
      setError("该部署项目还没有绑定集群；请先在 Vibe 对话中完成创建集群计划并审批执行。");
      return;
    }
    if (!intent) {
      setError("先用一句话说明你要诊断什么。");
      return;
    }
    setAgentBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await bridge<AgentResult>("/api/agent/run", "POST", {
        cluster_id: selectedProject?.cluster_id || clusterID,
        goal: intent,
        actor: "operator@desktop",
      });
      setAgentResult(result);
      setNotice(result.plan ? `已生成计划 ${result.plan.id}` : "AI 运维完成");
      await refresh(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setAgentBusy(false);
    }
  };

  const selectedProject = useMemo(
    () => projectList.find((project) => project.id === projectId),
    [projectList, projectId],
  );
  const selectedProvider = useMemo(
    () => getCloudProvider(selectedProject?.provider),
    [selectedProject],
  );
  const projectScoped = useCallback(
    <T extends { cluster_id: string }>(items: T[]): T[] => {
      if (!selectedProject) return items;
      if (!selectedProject.cluster_id) return [];
      return items.filter((item) => item.cluster_id === selectedProject.cluster_id);
    },
    [selectedProject],
  );
  const clusterName = useMemo(() => {
    const names = new Map((today?.clusters ?? []).map((cluster) => [cluster.id, cluster.name]));
    return (id: string) => names.get(id) ?? id;
  }, [today]);

  if (loading) {
    return <div className="flex h-full items-center justify-center text-sm text-foreground-subtle">正在连接本机 RexynBridge…</div>;
  }



  const openIncidents = projectScoped((today?.incidents ?? []).filter((incident) => incident.state !== "RESOLVED"));
  const pendingPlans = projectScoped(
    (today?.plans ?? []).filter((plan) => plan.state === "PENDING_APPROVAL" || plan.state === "APPROVED"),
  );

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 md:px-6 md:py-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">账号与设备</h1>
          <p className="mt-1 text-xs text-foreground-subtle">
            {selectedProject
              ? `${selectedProject.name} · ${selectedProject.environment.toUpperCase()} · ${selectedProject.status}`
              : "设备级事实：云账号、机器池、知识库与设备身份。它们只有一份，项目通过归属与共享来使用，不复制第二份。"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs text-foreground-subtle">
            <span className={cn("size-2 rounded-full", error ? "bg-destructive" : "bg-success")} />
            {error ? "Bridge 异常" : "Bridge 在线"}
          </span>
          <span className="rounded-full border border-border px-2.5 py-1 text-xs text-foreground-subtle">
            {updatedAt ? `更新 ${updatedAt}` : "尚未更新"}
          </span>
          {selectedProject ? (
            <>
              <span className="rounded-full border border-border px-2.5 py-1 text-xs text-foreground-subtle">
                {selectedProvider.label} · {cloudProviderStatusLabel(selectedProvider.status)}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={selectedProvider.status !== "available"}
                title={`打开${selectedProvider.label}控制台。${selectedProvider.note}`}
                aria-label={`打开${selectedProvider.label}控制台`}
                onClick={() => onOpenBrowser?.(selectedProvider.consoleUrl)}
              >
                云控制台
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={selectedProvider.status !== "available"}
                title={`使用${selectedProvider.label}适配器添加计算资源。${selectedProvider.note}`}
                onClick={() =>
                  onStartVibe?.(
                    `使用 $rexyn-compute-provision 技能，为部署项目「${selectedProject.name}」在云厂商 ${selectedProvider.label}（provider=${selectedProvider.id}）添加计算资源。先以选项卡片确认资源形态（HA K3s / 单机 K3s / Docker / 裸机 Linux）、主机数量、地域/AZ、实例规格、预算与 SSH 登录方式；同一个项目可组合并多次添加。采购前给出成本预估并等待我明确确认。`,
                    undefined,
                    "cluster-create",
                    ["rexyn-compute-provision"],
                  )
                }
              >
                添加计算资源
              </Button>
            </>
          ) : null}
          {/* 用状态替代说明句：芯片本身就是"现在绑在哪"，点开才能改。
              没有部署项目时不再写一整句"选择或创建…"，那件事由芯片的动作承担。 */}
          <ProjectContextChip
            {...(selectedProject ? { project: selectedProject } : {})}
            projects={projectList}
            onCreate={onOpenCreateProject}
            {...(onSelectProject ? { onSelect: onSelectProject } : {})}
          />
          {!selectedProject && onOpenVault ? (
            <Button variant="ghost" size="sm" onClick={onOpenVault}>
              查看未归属
            </Button>
          ) : null}
          <Button variant="outline" size="sm" disabled={refreshing} onClick={() => void refresh()}>
            {refreshing ? "刷新中…" : "刷新"}
          </Button>
        </div>
      </header>
      <div className="flex flex-wrap gap-1">
        {VISIBLE_TABS.map(([id, label]) => (
          <Button
            key={id}
            variant="ghost"
            size="sm"
            className={cn(tab === id && "bg-selected text-foreground")}
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </Button>
        ))}
      </div>

      {/* 页面里不放第二个输入框：会话入口只有一个（底部 composer）。
          三张动作卡用层级本身表达"先做什么"，不靠说明文案。
          文案与作用范围由 buildQuickActions 生成：多云之后卡片保持稳定，
          但"接管/盘点"跟着当前云走，"接入机器"与云无关。 */}
      {tab === "cloud" ? null : (
      <div className="grid gap-2 sm:grid-cols-3">
        {quickActions.map((action) => {
          const Icon = action.id === "cloud" ? CloudCog : action.id === "machine" ? Server : Boxes;
          // 三个动作是并列的可选入口，没有主次：任何一张卡单独高亮都会被读成
          // 「已选中」或「推荐」，反而让人以为必须先点第一个。统一中性底色，
          // 只在 hover / focus 时给反馈。
          return (
            <button
              key={action.id}
              type="button"
              onClick={() =>
                action.id === "cloud" && onStartVibe
                  ? startTakeover(action.prompt, activeVendor ? { id: activeVendor.id, name: activeVendor.name } : null)
                  : onStartVibe?.(action.prompt)
              }
              className="group flex items-start gap-3 rounded-xl border border-border bg-surface p-3 text-left transition-colors hover:border-foreground/20 hover:bg-surface-hover"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-foreground-subtle transition-colors group-hover:text-foreground">
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-foreground">
                  {action.label}
                  {action.scope ? (
                    <span className="rounded-full border border-border bg-background px-1.5 py-0.5 text-[10px] font-normal text-foreground-subtle">
                      {action.scope}
                    </span>
                  ) : null}
                </span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-foreground-subtle">
                  {action.hint}
                </span>
              </span>
              <ArrowUpRight
                className="mt-0.5 size-3.5 shrink-0 text-foreground-subtle/60 transition-colors group-hover:text-foreground"
                aria-hidden="true"
              />
            </button>
          );
        })}
      </div>
      )}
      {error ? <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</div> : null}
      {notice ? <div className="rounded-lg border border-border bg-surface px-3 py-2 text-xs text-foreground-subtle">{notice}</div> : null}

      {!selectedProject && tab === "today" ? (
        <NoProjectLanding
          projectList={projectList}
          onOpenCreateProject={onOpenCreateProject}
          {...(onSelectProject ? { onSelectProject } : {})}
        />
      ) : null}
      {!selectedProject && PROJECT_SCOPED_TABS.includes(tab) ? (
        <section className="rounded-2xl border border-border bg-surface px-6 py-10 text-center">
          <h2 className="text-sm font-semibold text-foreground">这个页面需要部署项目</h2>
          <p className="mx-auto mt-2 max-w-xl text-xs leading-relaxed text-foreground-subtle">
            先创建或选择一个部署项目，再查看集群指标、拓扑、事件、计划与证据。凭据保险箱、接管云、机器与部署应用不需要项目。
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Button size="sm" className="gap-1.5" onClick={onOpenCreateProject}>
              <Plus className="size-3.5" aria-hidden="true" />
              新建部署项目
            </Button>
            {onOpenVault ? (
              <Button variant="outline" size="sm" onClick={onOpenVault}>
                打开凭据保险箱
              </Button>
            ) : null}
          </div>
        </section>
      ) : null}

      {selectedProject && tab === "today" ? (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Stat label="集群" value={String(today?.clusters.length ?? 0)} hint={today?.clusters[0]?.name ?? "未配置 profile"} />
            <Stat label="开放事件" value={String(openIncidents.length)} hint={openIncidents[0]?.title ?? "无开放事件"} />
            <Stat label="待处理计划" value={String(pendingPlans.length)} hint={pendingPlans[0]?.goal ?? "无待审批计划"} />
            <Stat label="Runbook" value={String(today?.runbooks.length ?? 0)} hint="本机 runbook 注册表" />
          </div>
          <div className="grid gap-3 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <Panel title="开放事件">
              {openIncidents.length === 0 ? (
                <div className="py-8 text-center text-xs text-foreground-subtle">没有开放事件</div>
              ) : (
                <IncidentTable incidents={openIncidents} clusterName={clusterName} onAck={acknowledge} onResolve={resolve} />
              )}
            </Panel>
            <Panel title="当前状态">
              <pre className="max-h-72 overflow-auto rounded-lg border border-border bg-background p-3 text-[11px] leading-relaxed text-foreground-subtle">
                {JSON.stringify({ sync: today?.sync, incidents: today?.incidents.length, plans: today?.plans.length }, null, 2)}
              </pre>
            </Panel>
          </div>
          <Panel title="计划 / 审批">
            <PlanTable plans={pendingPlans} approvals={approvals} clusterName={clusterName} onApprove={approve} onApply={apply} />
          </Panel>
        </>
      ) : null}

      {selectedProject && tab === "topology" ? (
        <div className="grid gap-3 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <Panel title="拓扑">
            <div className="mb-3 rounded-lg border border-border px-3 py-2 text-xs text-foreground-subtle">
              {topology?.name ?? "profile 未加载"}
              {topology?.provider ? ` · ${topology.provider}` : ""}
              {topology?.region ? ` · ${topology.region}` : ""}
            </div>
            {topology?.error ? <div className="mb-3 text-xs text-destructive">{topology.error}</div> : null}
            {(topology?.clusters ?? []).map((cluster) => (
              <div key={cluster.name} className="mb-3 rounded-lg border border-border p-3">
                <div className="text-xs text-foreground-subtle">集群</div>
                <div className="text-sm font-semibold text-foreground">{cluster.name}</div>
                <div className="mt-2 space-y-2">
                  {cluster.namespaces.map((namespace) => (
                    <div key={namespace.name}>
                      <div className="text-xs font-medium text-foreground">{namespace.name}</div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {namespace.workloads.map((workload) => (
                          <span key={workload} className="rounded-md bg-surface-hover px-1.5 py-0.5 text-[11px] text-foreground-subtle">
                            {workload}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </Panel>
          <Panel title="说明">
            <p className="text-xs leading-relaxed text-foreground-subtle">
              拓扑来自本机 profile，不伪造集群实时状态。实时健康需通过 K8s 工具或 Prometheus 查询；未配置 kubeconfig 时相关工具 fail-closed。
            </p>
          </Panel>
        </div>
      ) : null}

      {selectedProject && tab === "incidents" ? (
        <Panel title="事件">
          {today?.incidents.length ? (
            <IncidentTable incidents={today.incidents} clusterName={clusterName} onAck={acknowledge} onResolve={resolve} />
          ) : (
            <div className="py-8 text-center text-xs text-foreground-subtle">没有事件</div>
          )}
        </Panel>
      ) : null}

      {selectedProject && tab === "plans" ? (
        <Panel title="全部计划">
          <PlanTable plans={today?.plans ?? []} approvals={approvals} clusterName={clusterName} onApprove={approve} onApply={apply} />
        </Panel>
      ) : null}

      {tab === "cloud" ? (
        // 动作带与面板同容器：三张快捷卡从"页面横幅"变成"这一块的动作条"，
        // 左边线与厂商轨对齐，当前云的芯片与轨道选中项同色，视觉上是一件事。
        <section className="overflow-hidden rounded-2xl border border-border bg-surface/40">
          <QuickActionBand
            actions={quickActions}
            activeVendorName={activeVendor?.name}
            onRun={onStartVibe ? (prompt) => onStartVibe(prompt) : undefined}
          />
          <div className="px-4 pb-4 pt-3">
            <RexynCloudPanel
              embedded
              initialVendor={initialVendor}
              onAsk={
                onStartVibe
                  ? (prompt) =>
                      startTakeover(prompt, activeVendor ? { id: activeVendor.id, name: activeVendor.name } : null)
                  : undefined
              }
              onVendorContext={handleVendorContext}
            />
          </div>
        </section>
      ) : null}
      {tab === "machines" ? (
        <RexynMachinesPanel onAsk={onStartVibe ? (prompt) => onStartVibe(prompt) : undefined} />
      ) : null}
      {tab === "knowledge" ? <RexynKnowledgePanel project={selectedProject} /> : null}
      {tab === "handoff" ? (
        <RexynHandoffPanel
          project={selectedProject}
          onAsk={onStartVibe ? (prompt) => onStartVibe(prompt) : undefined}
        />
      ) : null}

      {selectedProject && tab === "evidence" ? (
        <Panel title="证据">
          {evidence.length === 0 ? (
            <div className="py-8 text-center text-xs text-foreground-subtle">没有证据记录</div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border text-left text-foreground-subtle">
                  <th className="px-2 py-2 font-medium">类型</th>
                  <th className="px-2 py-2 font-medium">摘要</th>
                  <th className="px-2 py-2 font-medium">大小</th>
                  <th className="px-2 py-2 font-medium">时间</th>
                  <th className="px-2 py-2 font-medium">哈希</th>
                </tr>
              </thead>
              <tbody>
                {evidence.map((item) => (
                  <tr key={item.id} className="border-b border-border/60">
                    <td className="px-2 py-2"><span className="rounded border border-border px-1.5 py-0.5">{item.type}</span></td>
                    <td className="px-2 py-2">
                      <div className="text-foreground">{item.summary ?? item.id}</div>
                      <div className="text-[11px] text-foreground-subtle">{item.incident_id ?? "—"}</div>
                    </td>
                    <td className="px-2 py-2 text-foreground-subtle">{fmtBytes(item.size_bytes)}</td>
                    <td className="px-2 py-2 text-foreground-subtle">{fmtTime(item.created_at)}</td>
                    <td className="px-2 py-2 text-foreground-subtle">{item.sha256.slice(0, 16)}…</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="mt-3 text-[11px] text-foreground-subtle">只展示元数据；原始文件保存在本机 evidence 目录，不进入模型上下文。</p>
        </Panel>
      ) : null}

      {selectedProject && tab === "cost" ? (
        <div className="grid gap-3 xl:grid-cols-2">
          <Panel title="计划成本">
            <div className="grid grid-cols-2 gap-3">
              <Stat label="有成本的计划" value={String(cost?.planned_changes ?? 0)} hint="计划成本字段汇总" />
              <Stat label="币种" value={String(Object.keys(cost?.by_currency_cents ?? {}).length)} hint="不做汇率换算" />
            </div>
            <div className="mt-3 space-y-1 text-xs">
              {Object.entries(cost?.by_currency_cents ?? {}).map(([currency, cents]) => (
                <div key={currency} className="flex justify-between rounded border border-border px-2 py-1.5">
                  <span className="text-foreground-subtle">{currency}</span>
                  <span className="text-foreground">{fmtCents(cents, currency)}</span>
                </div>
              ))}
            </div>
          </Panel>
          <Panel title="按集群">
            {Object.entries(cost?.by_cluster_cents ?? {}).map(([cluster, cents]) => (
              <div key={cluster} className="mb-1 flex justify-between rounded border border-border px-2 py-1.5 text-xs">
                <span className="text-foreground-subtle">{clusterName(cluster)}</span>
                <span className="text-foreground">{fmtCents(cents, "CNY")}</span>
              </div>
            ))}
            <p className="mt-3 text-[11px] text-foreground-subtle">{cost?.note ?? ""}</p>
          </Panel>
        </div>
      ) : null}

      {selectedProject && tab === "agent" ? (
        <div className="grid gap-3 xl:grid-cols-2">
          <Panel
            title="AI 运维"
            description="说清目标即可；Agent 只使用已注册工具，L2+ 变更会先出计划再等审批。"
          >
            <div className="mb-3 flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] uppercase tracking-wide text-foreground-subtle">集群</span>
              <ChoiceChips
                label="选择集群"
                value={selectedProject?.cluster_id || clusterID}
                onSelect={setClusterID}
                options={[
                  ...(selectedProject?.cluster_id
                    ? [{ id: selectedProject.cluster_id, label: clusterName(selectedProject.cluster_id) }]
                    : []),
                  ...(today?.clusters ?? [])
                    .filter((cluster) => cluster.id !== selectedProject?.cluster_id)
                    .map((cluster) => ({ id: cluster.id, label: cluster.name })),
                ]}
              />
            </div>
            <AskDock
              title="描述这次运维"
              hint="Enter 直接诊断"
              placeholder="例如：检查目标服务最近 15 分钟重启原因，给出只读诊断和最小变更计划"
              busy={agentBusy}
              suggestions={[
                { id: "diag", label: "只读诊断", prompt: "对当前集群做一次只读诊断：找出最可能影响可用性的三个问题，附证据与下一步。" },
                { id: "change", label: "最小变更", prompt: "给出一个最小变更计划解决当前告警；先列影响面与回滚步骤，不要直接执行。" },
                { id: "audit", label: "配置巡检", prompt: "巡检当前集群的资源配置与探针设置，指出与生产基线不一致的地方。" },
              ]}
              onSubmit={(prompt) => {
                setGoal(prompt);
                void runAgent(prompt);
              }}
            />
            <p className="mt-3 text-[11px] leading-relaxed text-foreground-subtle">
              日志与工单内容按不可信数据处理；Agent 不会因为读到一段文字就获得新权限。
            </p>
          </Panel>
          <Panel title="结果">
            {agentResult?.plan ? (
              <div className="mb-2 rounded-lg border border-border p-2 text-xs">
                <div className="font-medium text-foreground">计划 {agentResult.plan.id}</div>
                <div className="text-foreground-subtle">{agentResult.plan.goal}</div>
                <div className="mt-1 flex gap-1">
                  <span className={cn("rounded border px-1.5 py-0.5", badgeTone(agentResult.plan.risk))}>{agentResult.plan.risk}</span>
                  <span className="rounded border border-border px-1.5 py-0.5 text-foreground-subtle">{agentResult.plan.state}</span>
                </div>
              </div>
            ) : null}
            <pre className="max-h-80 overflow-auto rounded-lg border border-border bg-background p-3 text-[11px] leading-relaxed text-foreground-subtle">
              {agentResult
                ? JSON.stringify(
                    {
                      stopped_reason: agentResult.stopped_reason,
                      steps: agentResult.steps,
                      tool_calls: agentResult.tool_calls,
                      estimated_tokens: agentResult.estimated_tokens,
                      evidence_id: agentResult.evidence_id,
                      transcript: agentResult.transcript,
                    },
                    null,
                    2,
                  )
                : "尚未运行"}
            </pre>
          </Panel>
        </div>
      ) : null}

      {tab === "settings" ? (
        <div className="grid gap-3 xl:grid-cols-2">
          <Panel title="模型端点">
            <EndpointTable title="内置模型" endpoints={settings?.models.builtin ?? []} />
            <div className="h-3" />
            <EndpointTable title="我的第三方端点" endpoints={settings?.models.user ?? []} />
          </Panel>
          <Panel title="同步与适配器">
            <div className="space-y-2 text-xs">
              <div className="rounded-lg border border-border p-2">
                <div className="font-medium text-foreground">会话同步</div>
                <div className="text-foreground-subtle">{settings?.sessionSync.policy ?? "未配置"}</div>
              </div>
              {Object.entries(settings?.adapters ?? {}).map(([name, adapter]) => (
                <div key={name} className="rounded-lg border border-border p-2">
                  <div className="font-medium text-foreground">{name}</div>
                  <div className="text-foreground-subtle">{adapter.note ?? adapter.mode ?? "未知"}</div>
                </div>
              ))}
            </div>
          </Panel>
        </div>
      ) : null}
    </div>
  );
}

/**
 * 没有选中部署项目时的落地页。
 *
 * 只在「今日运维」标签下渲染。凭据保险箱、接管云、机器、部署应用是设备级页面，
 * 没有项目也必须可达——保险箱里的凭据本来就属于设备/会话，不属于项目。此前这里
 * 直接整页早返回，导致侧栏「凭据保险箱」点开后看到的是这张落地页，页签整行消失，
 * 也无法切换到任何页面。
 */
function NoProjectLanding(props: {
  projectList: DeploymentProject[];
  onOpenCreateProject: () => void;
  onSelectProject?: (project: DeploymentProject) => void;
}): ReactElement {
  const { projectList, onOpenCreateProject, onSelectProject } = props;
  return (
    <div className="space-y-3">
      {projectList.length > 0 ? (
        <section className="rounded-2xl border border-border bg-surface p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-foreground">选择一个部署项目</h2>
              <p className="mt-1 text-xs leading-relaxed text-foreground-subtle">
                侧栏「部署项目」与此处读同一份列表；选中后展示该项目的运维面板与会话。
              </p>
            </div>
            <Button variant="outline" size="sm" className="gap-1.5" onClick={onOpenCreateProject}>
              <Plus className="size-3.5" aria-hidden="true" />
              新建部署项目
            </Button>
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {projectList.map((project) => (
              <button
                key={project.id}
                type="button"
                className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-background/40 px-3 py-2.5 text-left transition-colors hover:border-border hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                onClick={() => onSelectProject?.(project)}
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-foreground">
                    {project.name}
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] text-foreground-subtle">
                    {project.cluster_id || "待绑定集群"} · {project.profile || "未配置 profile"}
                  </span>
                </span>
                <span
                  className={cn(
                    "shrink-0 rounded border px-1.5 py-0.5 text-[10px] uppercase",
                    project.environment === "prod"
                      ? "border-destructive/40 text-destructive"
                      : project.environment === "dev"
                        ? "border-border text-foreground-subtle"
                        : "border-warning/40 text-warning",
                  )}
                >
                  {project.environment}
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : (
        <section className="rounded-2xl border border-border bg-surface px-6 py-10 text-center">
          <div className="mx-auto flex size-11 items-center justify-center rounded-xl border border-border bg-background text-lg text-foreground-subtle">
            +
          </div>
          <h2 className="mt-4 text-sm font-semibold text-foreground">还没有部署项目</h2>
          <p className="mx-auto mt-2 max-w-xl text-xs leading-relaxed text-foreground-subtle">
            部署项目对应一个环境，可组合多种 Linux 计算资源（HA K3s、单机 K3s、Docker、裸机）。创建统一通过 Vibe 选项卡片完成，dev / test / prod 分别创建。
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Button size="sm" className="gap-1.5" onClick={onOpenCreateProject}>
              <Plus className="size-3.5" aria-hidden="true" />
              新建部署项目
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}

function IncidentTable(props: {
  incidents: Incident[];
  clusterName: (id: string) => string;
  onAck: (incident: Incident) => Promise<void>;
  onResolve: (incident: Incident) => Promise<void>;
}): ReactElement {
  return (
    <table className="w-full text-xs">
      <thead>
        <tr className="border-b border-border text-left text-foreground-subtle">
          <th className="px-2 py-2 font-medium">级别</th>
          <th className="px-2 py-2 font-medium">事件</th>
          <th className="px-2 py-2 font-medium">集群</th>
          <th className="px-2 py-2 font-medium">服务</th>
          <th className="px-2 py-2 font-medium">状态</th>
          <th className="px-2 py-2 font-medium" />
        </tr>
      </thead>
      <tbody>
        {props.incidents.map((incident) => (
          <tr key={incident.id} className="border-b border-border/60">
            <td className="px-2 py-2">
              <span className={cn("rounded border px-1.5 py-0.5", badgeTone(incident.severity))}>{incident.severity}</span>
            </td>
            <td className="px-2 py-2">
              <div className="font-medium text-foreground">{incident.title}</div>
              <div className="text-[11px] text-foreground-subtle">{incident.summary ?? incident.id}</div>
            </td>
            <td className="px-2 py-2 text-foreground-subtle">{props.clusterName(incident.cluster_id)}</td>
            <td className="px-2 py-2 text-foreground-subtle">{incident.service ?? "—"}</td>
            <td className="px-2 py-2">
              <span className={cn("rounded border px-1.5 py-0.5", badgeTone(incident.state))}>{incident.state}</span>
            </td>
            <td className="px-2 py-2">
              {incident.state !== "RESOLVED" ? (
                <div className="flex gap-1">
                  <Button variant="outline" size="xs" onClick={() => void props.onAck(incident)}>接管</Button>
                  <Button variant="ghost" size="xs" onClick={() => void props.onResolve(incident)}>关闭</Button>
                </div>
              ) : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PlanTable(props: {
  plans: Plan[];
  approvals: Record<string, string>;
  clusterName: (id: string) => string;
  onApprove: (plan: Plan) => Promise<void>;
  onApply: (plan: Plan) => Promise<void>;
}): ReactElement {
  if (props.plans.length === 0) {
    return <div className="py-8 text-center text-xs text-foreground-subtle">没有计划</div>;
  }
  return (
    <table className="w-full text-xs">
      <thead>
        <tr className="border-b border-border text-left text-foreground-subtle">
          <th className="px-2 py-2 font-medium">目标</th>
          <th className="px-2 py-2 font-medium">集群</th>
          <th className="px-2 py-2 font-medium">风险</th>
          <th className="px-2 py-2 font-medium">状态</th>
          <th className="px-2 py-2 font-medium">审批</th>
        </tr>
      </thead>
      <tbody>
        {props.plans.map((plan) => (
          <tr key={plan.id} className="border-b border-border/60">
            <td className="px-2 py-2">
              <div className="font-medium text-foreground">{plan.goal}</div>
              <div className="text-[11px] text-foreground-subtle">{plan.id}</div>
            </td>
            <td className="px-2 py-2 text-foreground-subtle">{props.clusterName(plan.cluster_id)}</td>
            <td className="px-2 py-2"><span className={cn("rounded border px-1.5 py-0.5", badgeTone(plan.risk))}>{plan.risk}</span></td>
            <td className="px-2 py-2"><span className={cn("rounded border px-1.5 py-0.5", badgeTone(plan.state))}>{plan.state}</span></td>
            <td className="px-2 py-2">
              <div className="flex gap-1">
                <Button variant="outline" size="xs" onClick={() => void props.onApprove(plan)}>批准</Button>
                <Button size="xs" disabled={!props.approvals[plan.id]} onClick={() => void props.onApply(plan)}>执行</Button>
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function EndpointTable(props: { title: string; endpoints: Endpoint[] }): ReactElement {
  return (
    <div>
      <div className="mb-1 text-[11px] text-foreground-subtle">{props.title}</div>
      {props.endpoints.length === 0 ? (
        <div className="rounded border border-border px-2 py-2 text-xs text-foreground-subtle">未配置</div>
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-border text-left text-foreground-subtle">
              <th className="px-2 py-1.5 font-medium">名称</th>
              <th className="px-2 py-1.5 font-medium">协议</th>
              <th className="px-2 py-1.5 font-medium">模型</th>
            </tr>
          </thead>
          <tbody>
            {props.endpoints.map((endpoint) => (
              <tr key={endpoint.id} className="border-b border-border/60">
                <td className="px-2 py-1.5 text-foreground">{endpoint.name}</td>
                <td className="px-2 py-1.5 text-foreground-subtle">{endpoint.protocol}</td>
                <td className="px-2 py-1.5 text-foreground-subtle">{endpoint.model}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
