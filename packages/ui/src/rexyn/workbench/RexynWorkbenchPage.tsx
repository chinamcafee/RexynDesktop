import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  Activity,
  ArrowLeft,
  Blocks,
  FolderKanban,
  KeyRound,
  Plus,
  RefreshCw,
  Rocket,
  Server,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText, formatTime } from "../bridge.js";
import { Empty, Notice, Panel, Stat, TABLE_CELL, TABLE_HEAD } from "../ui.js";
import { CreateEnvironmentDialog } from "./WorkbenchDialogs.js";
import { RexynDeployWizard } from "./RexynDeployWizard.js";
import { AskDock } from "./cards.js";
import { CapabilityConsole } from "./CapabilityConsole.js";
import { ProjectCapabilitiesPanel } from "./ProjectCapabilitiesPanel.js";
import { REXYN_PROJECT_CREATE_VIBE_PROMPT } from "../creationPrompt.js";
import { PendingDeployments } from "./WorkspaceLinks.js";
import { ProjectDashboardPanel } from "./ProjectDashboardPanel.js";
import { moveAccessFocus } from "./access/accessPresentation.js";
import { AccessRecoveryPanel } from "./access/AccessInbox.js";
import { ProjectAccessPanel } from "./access/ProjectAccessPanel.js";
import { useAccessNavigation } from "@/rexyn/access/rexynAccessStore.js";
import { locateAccess } from "@/rexyn/access/useRexynAccess.js";
import { ProjectOpsPanel } from "./ProjectOpsPanel.js";
import { ProjectRelayPanel } from "./ProjectRelayPanel.js";
import { ProjectTeamPanel } from "./ProjectTeamPanel.js";

/**
 * 工作台：项目 / 部署 / 运维 / 能力台四个分区。
 *
 * 这一层存在的理由是「任务阶段」而不是「功能目录」：用户先看项目，再看这次
 * 部署有没有跑完，然后才是零散的能力。P0 只交付骨架与空态，真实的计划、审批
 * 与运行时间线在 P1 填充，所以这里不做任何假数据。
 */

type WorkbenchSection = "projects" | "deploys" | "ops" | "capabilities";

interface DomainProject {
  id: string;
  name: string;
  ownerId: string;
  applicationId?: string;
  visibility: string;
  kind?: "standard" | "scratch";
  template?: string;
  createdAt: string;
  updatedAt: string;
}

interface DomainEnvironment {
  id: string;
  projectId: string;
  name: string;
  provider?: string;
  region?: string;
  profile: string;
  status?: string;
  createdAt: string;
}

interface DomainRunStep {
  stepId: string;
  state: string;
  error?: string;
}

interface DomainRun {
  id: string;
  projectId: string;
  environmentId: string;
  planId: string;
  state: string;
  steps?: DomainRunStep[];
  createdAt: string;
  startedAt?: string;
  endedAt?: string;
}

interface DomainApproval {
  id: string;
  projectId: string;
  planId: string;
  kind: string;
  state: string;
  requestedBy: string;
  createdAt: string;
  expiresAt: string;
  summary?: { costCents?: number; currency?: string; resources?: string[] };
}

/** 桌面端的本地操作员身份；服务端用它记 owner 与审批人。 */

const SECTIONS: { id: WorkbenchSection; label: string; icon: typeof FolderKanban; hint: string }[] = [
  { id: "projects", label: "项目", icon: FolderKanban, hint: "按应用组织环境、资源与凭据" },
  { id: "deploys", label: "部署", icon: Rocket, hint: "待审批、进行中与历史运行" },
  { id: "ops", label: "运维", icon: Activity, hint: "健康、事件、成本与漂移" },
  { id: "capabilities", label: "账号与设备", icon: Blocks, hint: "云账号、机器池与未归属资源" },
];

const RUN_STATE: Record<string, { label: string; className: string }> = {
  pending: { label: "排队中", className: "border-border text-foreground-subtle" },
  running: { label: "执行中", className: "border-sky-500/40 text-sky-600" },
  succeeded: { label: "成功", className: "border-emerald-500/40 text-emerald-600" },
  failed: { label: "失败", className: "border-red-500/40 text-red-600" },
  blocked: { label: "阻塞", className: "border-amber-500/40 text-amber-600" },
  paused: { label: "已暂停", className: "border-amber-500/40 text-amber-600" },
  canceled: { label: "已取消", className: "border-border text-foreground-subtle" },
};

export function RexynWorkbenchPage(props: {
  onOpenCapabilities: () => void;
  onStartAccessVibe?: import("@/rexyn/access/rexynAccessStore.js").StartAccessVibe;
  onOpenVault: () => void;
  /** 打开 Vibe 会话：所有"需要值"的地方都从这里进入对话，而不是弹表单。 */
  onStartVibe?: (prompt: string) => void;
  /** 当前工作区路径，作为向导里的默认项目目录。 */
  workspacePath?: string;
}): ReactElement {
  const accessFocus = useAccessNavigation(state => state.focus);
  const [section, setSection] = useState<WorkbenchSection>("projects");
  const [projects, setProjects] = useState<DomainProject[]>([]);
  const [runs, setRuns] = useState<DomainRun[]>([]);
  const [approvals, setApprovals] = useState<DomainApproval[]>([]);
  const [environments, setEnvironments] = useState<DomainEnvironment[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [createEnvOpen, setCreateEnvOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);

  useEffect(() => {
    if (accessFocus) {
      setSelectedId(accessFocus.projectId);
      setSection("projects");
    }
  },[accessFocus]);
  const reload = useCallback(async () => {
    setError("");
    try {
      const [projectPayload, runPayload, approvalPayload] = await Promise.all([
        bridge<{ projects: DomainProject[] }>("/api/v2/projects"),
        bridge<{ runs: DomainRun[] }>("/api/v2/runs").catch(() => ({ runs: [] })),
        bridge<{ approvals: DomainApproval[] }>("/api/v2/approvals?state=pending").catch(() => ({
          approvals: [],
        })),
      ]);
      setProjects(projectPayload.projects ?? []);
      setRuns(runPayload.runs ?? []);
      setApprovals(approvalPayload.approvals ?? []);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const selected = useMemo(
    () => projects.find((project) => project.id === selectedId) ?? null,
    [projects, selectedId],
  );

  useEffect(() => {
    if (!selected) {
      setEnvironments([]);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const payload = await bridge<{ environments: DomainEnvironment[] }>(
          `/api/v2/projects/${encodeURIComponent(selected.id)}`,
        );
        if (alive) setEnvironments(payload.environments ?? []);
      } catch (cause) {
        if (alive) setError(errorText(cause));
      }
    })();
    return () => {
      alive = false;
    };
  }, [selected]);

  const createEnvironment = useCallback(
    async (input: { name: string; provider: string; region: string; profile: string }) => {
      if (!selected) return;
      setBusy("env");
      setError("");
      try {
        await bridge<DomainEnvironment>(
          `/api/v2/projects/${encodeURIComponent(selected.id)}/environments`,
          "POST",
          input,
        );
        setCreateEnvOpen(false);
        setNotice(`已创建环境「${input.name}」`);
        const payload = await bridge<{ environments: DomainEnvironment[] }>(
          `/api/v2/projects/${encodeURIComponent(selected.id)}`,
        );
        setEnvironments(payload.environments ?? []);
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [selected],
  );

  const projectRuns = useMemo(
    () => (selected ? runs.filter((run) => run.projectId === selected.id) : runs),
    [runs, selected],
  );

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-6 py-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold text-foreground">工作台</h1>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-foreground-subtle">
            以「项目 → 环境 → 计划 → 运行」为主线：先决定部署成什么形态，再审批、执行、验收；能力台只是旁路。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" variant="ghost" size="sm" onClick={() => void reload()}>
            <RefreshCw className="size-3.5" />
            刷新
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={props.onOpenVault}>
            <KeyRound className="size-3.5" />
            凭据保险箱
          </Button>
          <Button
            type="button"
            size="sm"
            className="gap-1.5"
            onClick={() =>
              props.onStartVibe?.(
                REXYN_PROJECT_CREATE_VIBE_PROMPT,
              )
            }
          >
            <Plus className="size-3.5" />
            新建项目
          </Button>
        </div>
      </header>

      <nav className="flex flex-wrap gap-1 rounded-lg border border-border bg-surface p-1">
        {SECTIONS.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSection(item.id);
                if (item.id !== "projects") {useAccessNavigation.getState().setFocus(undefined);setSelectedId("");}
              }}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs transition-colors",
                active
                  ? "bg-background font-medium text-foreground shadow-sm"
                  : "text-foreground-subtle hover:bg-background/60 hover:text-foreground",
              )}
              aria-pressed={active}
            >
              <Icon className="size-3.5" />
              {item.label}
              {item.id === "deploys" && approvals.length > 0 ? (
                <span className="rounded-full bg-amber-500/20 px-1.5 text-[10px] text-amber-700">
                  {approvals.length}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      <div className="grid gap-2 sm:grid-cols-4">
        <Stat label="项目" value={String(projects.length)} hint="已创建的项目数" />
        <Stat label="环境" value={String(selected ? environments.length : "—")} hint={selected ? "当前项目" : "选择项目后显示"} />
        <Stat label="待审批" value={String(approvals.length)} hint="需要你决定" tone={approvals.length ? "warning" : "default"} />
        <Stat label="进行中运行" value={String(runs.filter((run) => run.state === "running").length)} hint="执行中的计划" />
      </div>

      {loading ? (
        <Panel title="正在读取" description="从本机 Bridge 拉取项目与运行。">
          <Empty>加载中…</Empty>
        </Panel>
      ) : null}

      {!loading && section === "projects" ? (
        selected ? (
          <ProjectWorkbench
            key={selected.id}
            onStartAccessVibe={props.onStartAccessVibe}
            project={selected}
            environments={environments.filter(env=>env.projectId===selected.id)}
            runs={projectRuns}
            busy={Boolean(busy)}
            onBack={(source) => {
              useAccessNavigation.getState().setFocus(undefined);
              setSelectedId("");
              if (source) setSection(source);
            }}
            onOpenVault={props.onOpenVault}
            onCreateEnvironment={() => setCreateEnvOpen(true)}
            onOpenWizard={() => setWizardOpen(true)}
            onAsk={props.onStartVibe}
          />
        ) : (
          <ProjectsSection
            refresh={reload}
            projects={projects}
            runs={runs}
            onOpen={setSelectedId}
            onCreate={() =>
              props.onStartVibe?.(
                REXYN_PROJECT_CREATE_VIBE_PROMPT,
              )
            }
          />
        )
      ) : null}

      {!loading && section === "deploys" ? (
        <DeploysSection
          runs={runs}
          approvals={approvals}
          projects={projects}
          onOpenProject={(id) => {
            setSelectedId(id);
            setSection("projects");
          }}
        />
      ) : null}

      {!loading && section === "ops" ? (
        <>
          <AccessRecoveryPanel />
          <OpsSection onOpenCapabilities={props.onOpenCapabilities} />
        </>
      ) : null}
      {!loading && section === "capabilities" ? (
        <div className="space-y-3">
          <CapabilityConsole
            projects={projects.map((project) => ({ id: project.id, name: project.name }))}
            onOpenExisting={props.onOpenCapabilities}
            onOpenVault={props.onOpenVault}
            onAsk={props.onStartVibe}
          />
        </div>
      ) : null}

      <RexynDeployWizard
        open={wizardOpen}
        projectId={selected?.id ?? ""}
        projectName={selected?.name ?? ""}
        environments={environments.map((env) => ({ id: env.id, name: env.name, profile: env.profile }))}
        defaultRepoPath={props.workspacePath ?? ""}
        onClose={() => setWizardOpen(false)}
        onOpenVault={props.onOpenVault}
      />
      <CreateEnvironmentDialog
        open={createEnvOpen}
        projectName={selected?.name ?? ""}
        busy={busy === "env"}
        onClose={() => setCreateEnvOpen(false)}
        onConfirm={(input) => void createEnvironment(input)}
      />
    </div>
  );
}

function ProjectsSection(props: {
  refresh: () => Promise<void>;
  projects: DomainProject[];
  runs: DomainRun[];
  onOpen: (id: string) => void;
  onCreate: () => void;
}): ReactElement {
  const runsByProject = useMemo(() => {
    const map = new Map<string, DomainRun>();
    for (const run of props.runs) {
      const current = map.get(run.projectId);
      if (!current || current.createdAt < run.createdAt) map.set(run.projectId, run);
    }
    return map;
  }, [props.runs]);

  return (
    <Panel
      title="项目"
      description="部署项目长期运行、可共享；独立会话只用于本地 Demo，随时可以升格为部署项目。"
      actions={
        <Button type="button" size="sm" className="gap-1.5" onClick={props.onCreate}>
          <Plus className="size-3.5" />
          新建项目
        </Button>
      }
    >
      <PendingDeployments projects={props.projects} refresh={props.refresh} />
      {props.projects.length === 0 ? (
        <Empty>
          工作台暂无项目。配置项目和环境后，可从项目详情的「访问」连接云端服务。侧栏旧项目需先核对归属。
        </Empty>
      ) : (
        <div className="space-y-4">
          {[
            { id: "standard", label: "部署项目", hint: "长期运行、可共享、有审批与成员", items: props.projects.filter((project) => project.kind !== "scratch") },
            { id: "scratch", label: "独立会话", hint: "本地 Demo，产物默认未归属", items: props.projects.filter((project) => project.kind === "scratch") },
          ].map((group) => (
            <div key={group.id} className="space-y-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-foreground-subtle">{group.label}</span>
                <span className="text-[10px] text-foreground-subtle">{group.hint}</span>
                <span className="ml-auto text-[10px] text-foreground-subtle">{group.items.length}</span>
              </div>
              {group.items.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border px-3 py-3 text-[11px] text-foreground-subtle">
                  {group.id === "standard" ? "还没有部署项目。K3s 与 kkRepo 都从这里开始。" : "还没有本地 Demo。用它做一次性验证，不会污染部署项目。"}
                </div>
              ) : (
                <div className="grid gap-2 md:grid-cols-2">
                  {group.items.map((project) => {
                    const latest = runsByProject.get(project.id);
                    return (
                      <button
                        key={project.id}
                        type="button"
                        onClick={() => props.onOpen(project.id)}
                        className="rounded-xl border border-border bg-background px-3 py-2.5 text-left transition-colors hover:border-primary/40 hover:bg-surface"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-foreground">{project.name}</span>
                          {project.template ? (
                            <Badge variant="outline" className="text-[10px]">{project.template}</Badge>
                          ) : null}
                          <span className="ml-auto shrink-0 text-[10px] text-foreground-subtle">
                            {project.visibility === "private" ? "私有" : project.visibility}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-foreground-subtle">
                          创建于 {formatTime(project.createdAt)} · {project.ownerId || "未知负责人"}
                        </div>
                        <div className="mt-1 text-[11px] text-foreground-subtle">
                          {latest
                            ? `最近运行：${RUN_STATE[latest.state]?.label ?? latest.state} · ${formatTime(latest.createdAt)}`
                            : "还没有运行记录"}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

function ProjectWorkbench(props: {
  onStartAccessVibe?: import("@/rexyn/access/rexynAccessStore.js").StartAccessVibe;
  project: DomainProject;
  environments: DomainEnvironment[];
  runs: DomainRun[];
  busy: boolean;
  onBack: (section?: "deploys" | "ops") => void;
  onOpenVault: () => void;
  onCreateEnvironment: () => void;
  onOpenWizard: () => void;
  onAsk?: (prompt: string) => void;
}): ReactElement {
  const intent = useAccessNavigation((s) => s.focus);
  const returnToChat = useAccessNavigation((s) => s.returnToChat);
  const focus = intent?.projectId === props.project.id ? intent : undefined;
  const [tab, setTab] = useState<"dashboard" | "capability" | "access" | "ops" | "team" | "relay">(
    focus ? "access" : "dashboard",
  );
  const [opsEnv, setOpsEnv] = useState<string>();
  useEffect(() => {
    if (focus) setTab("access");
  }, [focus]);
  const source = tab === "access" && focus?.source === "chat" && !returnToChat
    ? undefined
    : tab === "access" ? focus?.source : undefined;
  const backLabel = source ? {
    dashboard: "返回仪表盘", capability: "返回资源", ops: "返回项目运维", vault: "返回凭据保险箱",
    deploys: "返回部署审批", recovery: "返回访问回收", chat: "返回原会话",
  }[source] : "返回";
  const goBack = () => {
    useAccessNavigation.getState().setFocus(undefined);
    if (source === "ops" || source === "dashboard" || source === "capability") {
      if (source === "ops") setOpsEnv(focus?.environmentId);
      setTab(source);
      return;
    }
    if (source === "vault") {
      useAccessNavigation.setState({ returnVaultId: props.project.id });
      props.onOpenVault();
      return;
    }
    if (source === "chat" && focus?.chatId && returnToChat) {
      returnToChat(focus.chatId);
      return;
    }
    props.onBack(source === "deploys" ? "deploys" : source === "recovery" ? "ops" : undefined);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={goBack}>
              <ArrowLeft className="size-3.5" />
              {backLabel}
            </Button>
            <h2 className="truncate text-base font-semibold text-foreground">{props.project.name}</h2>
            <Badge variant="outline" className="text-[10px]">
              {props.project.kind === "scratch" ? "独立会话" : "部署项目"}
            </Badge>
            {props.project.template ? (
              <Badge variant="outline" className="text-[10px]">{props.project.template}</Badge>
            ) : null}
            <Badge variant="outline" className="text-[10px]">
              {props.project.ownerId || "未知负责人"}
            </Badge>
          </div>
          <p className="mt-1 text-[11px] text-foreground-subtle">
            项目 ID {props.project.id} · 创建于 {formatTime(props.project.createdAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={props.onOpenVault}>
            <KeyRound className="size-3.5" />
            本项目凭据
          </Button>
          <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={props.busy} onClick={props.onCreateEnvironment}>
            <Plus className="size-3.5" />
            新建环境
          </Button>
          <Button
            type="button"
            size="sm"
            className="gap-1.5"
            disabled={props.busy || props.environments.length === 0}
            onClick={props.onOpenWizard}
          >
            <Rocket className="size-3.5" />
            评估并部署
          </Button>
        </div>
      </div>

      {/* 一个项目一个会话入口。各能力页不再各放一个输入框：那会把一次部署
          拆成十几个互不相干的会话。 */}
      <AskDock
        title={`交给 Agent · ${props.project.name}`}
        hint="发送后在本项目里开一次会话；资源与审批都归到本项目"
        placeholder="评估当前项目在目标环境的部署成本和访问方案"
        suggestions={[
          { id: "assess", label: "评估并部署", prompt: "先评估当前项目该用哪种形态，给出成本与风险，再生成计划等我审批。" },
          { id: "resource", label: "接入资源", prompt: "从账号池接入本项目需要的最小资源（网络/机器/存储），先给方案与成本。" },
          { id: "health", label: "健康巡检", prompt: "巡检本项目所有环境的资源与运行，按影响排序给出结论与下一步。" },
        ]}
        onSubmit={(prompt) => props.onAsk?.(`在部署项目「${props.project.name}」（${props.project.id}）中：${prompt}`)}
      />

      <nav aria-label="项目视图" onKeyDown={moveAccessFocus} className="flex flex-wrap gap-1 rounded-lg border border-border bg-surface p-1">
        {(
          [
            ["dashboard", "仪表盘"],
            ["capability", "资源"],
            ["access", "访问"],
            ["ops", "运维"],
            ["team", "团队"],
            ["relay", "中继"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              useAccessNavigation.getState().setFocus(undefined);
              setTab(id);
            }}
            aria-pressed={tab === id}
            className={cn(
              "rounded-md px-3 py-1.5 text-xs transition-colors",
              tab === id
                ? "bg-background font-medium text-foreground shadow-sm"
                : "text-foreground-subtle hover:bg-background/60 hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === "access" ? (
        <ProjectAccessPanel
          key={JSON.stringify([props.project.id, focus])}
          projectId={props.project.id}
          environments={props.environments}
          focus={focus}
          onStartAccessVibe={props.onStartAccessVibe}
        />
      ) : null}
      {tab === "dashboard" ? (
        <ProjectDashboardPanel key={props.project.id}
          projectId={props.project.id}
          projectName={props.project.name}
          onAsk={props.onAsk}
          onCreateEnvironment={props.onCreateEnvironment}
        />
      ) : null}
      {tab === "capability" ? (
        <ProjectCapabilitiesPanel
          projectId={props.project.id}
          projectName={props.project.name}
          onAsk={props.onAsk}
          onOpenWizard={props.onOpenWizard}
        />
      ) : null}
      {tab === "team" ? (
        <ProjectTeamPanel projectId={props.project.id} projectName={props.project.name} onAsk={props.onAsk} />
      ) : null}
      {tab === "relay" ? <ProjectRelayPanel projectId={props.project.id} onAsk={props.onAsk} /> : null}
      {tab === "ops" ? (
        <ProjectOpsPanel
          initialEnvironmentId={opsEnv}
          projectId={props.project.id}
          projectName={props.project.name}
          onAsk={props.onAsk}
          environments={props.environments.map((env) => ({ id: env.id, name: env.name }))}
        />
      ) : null}

    </div>
  );
}

function DeploysSection(props: {
  runs: DomainRun[];
  approvals: DomainApproval[];
  projects: DomainProject[];
  onOpenProject: (id: string) => void;
}): ReactElement {
  const [lookupError, setLookupError] = useState("");
  const lookup = useRef(0);
  useEffect(() => () => { lookup.current++; }, []);
  const openApproval = async (approval: DomainApproval) => {
    const id = ++lookup.current;
    setLookupError("");
    if (approval.kind !== "access") {
      props.onOpenProject(approval.projectId);
      return;
    }
    try {
      const hit = await locateAccess({ grantRef: approval.id }, approval.projectId);
      if (id === lookup.current) useAccessNavigation.getState().navigate?.({ ...hit, source: "deploys" });
    } catch {
      if (id === lookup.current) setLookupError("待办已失效或无法核对访问范围，请刷新审批列表。");
    }
  };
  const projectName = (id: string) => props.projects.find((project) => project.id === id)?.name ?? id;
  return (
    <div className="space-y-3">
      <Panel
        title="待审批"
        description="一次运行只产生一张审批卡；批准后才允许执行。"
        actions={
          <Badge variant="outline" className="text-[10px]">
            {props.approvals.length} 项
          </Badge>
        }
      >
        {lookupError ? <Notice tone="error">{lookupError}</Notice> : null}
        {props.approvals.length === 0 ? (
          <Empty>没有待审批事项。Agent 提交计划后会出现在这里。</Empty>
        ) : (
          <div className="divide-y divide-border rounded-lg border border-border">
            {props.approvals.map((approval) => (
              <button
                key={approval.id}
                type="button"
                onClick={() => void openApproval(approval)}
                className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-surface"
              >
                <ShieldCheck className="size-4 shrink-0 text-amber-600" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs text-foreground">
                    {projectName(approval.projectId)} · {approval.kind}
                  </div>
                  <div className="text-[11px] text-foreground-subtle">
                    提交于 {formatTime(approval.createdAt)} · 有效期至 {formatTime(approval.expiresAt)}
                  </div>
                </div>
                <span className="shrink-0 text-[11px] text-foreground-subtle">
                  {(approval.summary?.resources ?? []).slice(0, 3).join(" · ") || "查看详情"}
                </span>
              </button>
            ))}
          </div>
        )}
      </Panel>

      <Panel title="运行历史" description="按时间倒序；失败可单步重试（P1 接 UI）。">
        {props.runs.length === 0 ? (
          <Empty>还没有运行记录。</Empty>
        ) : (
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>运行</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>项目</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>状态</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>步骤</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>开始</th>
              </tr>
            </thead>
            <tbody>
              {props.runs.slice(0, 20).map((run) => {
                const total = run.steps?.length ?? 0;
                const done = (run.steps ?? []).filter((step) => step.state === "succeeded" || step.state === "skipped").length;
                return (
                  <tr key={run.id}>
                    <td className={cn(TABLE_CELL, "px-2 py-1 font-mono text-[11px]")}>{run.id}</td>
                    <td className={cn(TABLE_CELL, "px-2 py-1")}>{projectName(run.projectId)}</td>
                    <td className={cn(TABLE_CELL, "px-2 py-1")}>
                      <Badge variant="outline" className={cn("text-[10px]", RUN_STATE[run.state]?.className)}>
                        {RUN_STATE[run.state]?.label ?? run.state}
                      </Badge>
                    </td>
                    <td className={cn(TABLE_CELL, "px-2 py-1 text-[11px]")}>
                      {total ? `${done}/${total}` : "—"}
                    </td>
                    <td className={cn(TABLE_CELL, "px-2 py-1 text-[11px]")}>{formatTime(run.startedAt ?? run.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}

function OpsSection(props: { onOpenCapabilities: () => void }): ReactElement {
  return (
    <Panel title="运维" description="健康、事件、成本与漂移在 P3 接入；现在先在能力台查看已有的集群与机器面板。">
      <div className="grid gap-2 md:grid-cols-3">
        {[
          { title: "健康", hint: "逐环境汇总探活与证书到期" },
          { title: "事件", hint: "告警 → 会话 → 计划 → 运行的时间线" },
          { title: "成本", hint: "按项目/环境聚合月度支出" },
          { title: "漂移", hint: "期望状态与实际状态的差异" },
          { title: "证据", hint: "计划哈希、审批、日志与验证输出" },
          { title: "待办", hint: "审批、失败重试、到期凭据" },
        ].map((item) => (
          <div key={item.title} className="rounded-lg border border-dashed border-border px-3 py-3">
            <div className="text-xs font-medium text-foreground">{item.title}</div>
            <div className="mt-1 text-[11px] leading-relaxed text-foreground-subtle">{item.hint}</div>
            <div className="mt-2 text-[10px] text-foreground-subtle">P3 接入</div>
          </div>
        ))}
      </div>
      <div className="mt-3">
        <Button type="button" variant="outline" size="sm" onClick={props.onOpenCapabilities}>
          <Server className="size-3.5" />
          打开现有集群与机器面板
        </Button>
      </div>
    </Panel>
  );
}
