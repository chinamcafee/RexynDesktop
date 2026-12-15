import { useEffect, useMemo, useRef, useState } from "react";
import {
  Cloud,
  ArchiveRestore,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import { LifecycleInbox } from "./LifecycleInbox.js";
import { AUTHORITY_FOCUS } from "./AuthorityPanel.js";
import { LocalFinishDialog } from "./retirement/LocalFinishDialog.js";
import { RetirementDialog } from "./retirement/RetirementDialog.js";
import { useRetirementText } from "./retirement/useRetirement.js";
import { bridge, errorText } from "@/rexyn/bridge.js";
import { DEPLOYMENT_REMOVED } from "@/rexyn/useDeploymentProjects.js";
import { ControlHintTooltip } from "@/ControlHintTooltip.js";
import { ProjectTaskRow } from "@/project-sidebar/ProjectTaskRows.js";
import { parseRemoteWorkspaceIdentity } from "@/project-sidebar/contract.js";
import type { ProjectSidebarProps } from "@/project-sidebar/contract.js";
import type { ProjectTask } from "@/project-sidebar/contract.js";
import { getCloudProvider, useCloudProviders } from "@/rexyn/providers.js";
import { RexynProjectDialog } from "@/rexyn/RexynProjectDialog.js";
import type {
  DeploymentApplication,
  DeploymentProject,
  DeploymentResource,
} from "@/rexyn/useDeploymentProjects.js";
import { cn } from "@/components/lib/utils.js";

export type { DeploymentProject } from "@/rexyn/useDeploymentProjects.js";

/** 独立会话分组在 expanded 集合里的 key；不会和项目 id 冲突。 */
const STANDALONE_GROUP_ID = "__rexyn-standalone__";

function envTone(environment: string): string {
  switch (environment) {
    case "prod":
      return "border-destructive/40 text-destructive";
    case "test":
    case "staging":
      return "border-warning/40 text-warning";
    default:
      return "border-border text-foreground-subtle";
  }
}

function resourceKindLabel(kind: string): string {
  switch (kind) {
    case "k3s-ha":
      return "HA K3s";
    case "k3s-single":
      return "单机 K3s";
    case "docker":
      return "Docker";
    case "linux-bare":
      return "裸机 Linux";
    default:
      return kind || "未知资源";
  }
}

function summarizeResources(resources?: DeploymentResource[]): string {
  if (!resources?.length) return "";
  const counts = new Map<string, number>();
  for (const resource of resources) {
    counts.set(resource.kind, (counts.get(resource.kind) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([kind, count]) => `${resourceKindLabel(kind)}×${count}`)
    .join(" · ");
}

type DeploymentTarget = {
  deploymentId: string;
  projectId: string;
  environmentId: string;
  name: string;
  environment: string;
  provider: string;
  revision: string;
  linked: boolean;
};

const workspacePath = "/api/v2/access/workspace/";

// 旧侧栏曾把 {error:{message,nextStep}} 直接交给 Error，且已关联项目走旧删除必被拒绝。
// 先按稳定来源核对，再明确选择受管清理或历史项目操作，不在失败时自动改道。
function DeploymentRemovalDialog({
  project,
  close,
  removed,
  retire,
}: {
  project: DeploymentProject;
  close: () => void;
  removed: () => void;
  retire: () => void;
}) {
  const { providers } = useCloudProviders();
  const t = useRetirementText();
  const [canRetire, setCanRetire] = useState(false);
  const [target, setTarget] = useState<DeploymentTarget>();
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  useEffect(() => {
    let current = true;
    setFailure("");
    setCanRetire(false);
    setTarget(undefined);
    void bridge<{ deployments?: DeploymentTarget[] }>(workspacePath + "deployments")
      .then((response) => {
        if (!current) return;
        const matches = (response.deployments ?? []).filter(
          (item) => item?.deploymentId === project.id,
        );
        const row = matches[0];
        if (
          matches.length !== 1 ||
          !row?.revision ||
          row.name !== project.name ||
          row.environment !== project.environment ||
          (row.provider ?? "") !== (project.provider ?? "") ||
          typeof row.linked !== "boolean" ||
          (row.linked ? !row.projectId || !row.environmentId : row.projectId || row.environmentId)
        ) {
          setFailure("无法确认当前项目归属。请刷新部署项目，核对工作台和登录身份。");
          return;
        }
        setTarget(row);
      })
      .catch((cause) => {
        if (current) setFailure(errorText(cause));
      });
    return () => {
      current = false;
    };
  }, [attempt, project]);

  const confirm = async () => {
    if (!target || writing.current) return;
    writing.current = true;
    setSaving(true);
    try {
      if (target.linked) {
        const { deploymentId, projectId, environmentId, revision } = target;
        const receipt = await bridge<{
          removed: boolean;
          deploymentId: string;
          projectId: string;
          environmentId: string;
        }>(workspacePath + "remove", "POST", {
          deploymentId,
          projectId,
          environmentId,
          revision,
          confirmName: project.name,
          confirm: true,
        });
        if (
          !receipt?.removed ||
          receipt.deploymentId !== deploymentId ||
          receipt.projectId !== projectId ||
          receipt.environmentId !== environmentId
        ) {
          throw new Error("删除回执与项目不一致。请刷新列表核对结果。");
        }
      } else {
        const receipt = await bridge<{ deleted: boolean; id: string }>(
          `/api/projects?id=${encodeURIComponent(project.id)}`,
          "DELETE",
        );
        if (!receipt?.deleted || receipt.id !== project.id) {
          throw new Error("未取得对应部署的删除回执。请刷新列表核对结果。");
        }
      }
    } catch (cause) {
      setFailure(errorText(cause));
      setCanRetire(target.linked);
      setTarget(undefined);
      setSaving(false);
      writing.current = false;
      return;
    }
    removed();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !writing.current) close();
      }}
    >
      <DialogContent
        className="max-h-[86vh] w-[calc(100%-2rem)] max-w-md overflow-y-auto"
        showCloseButton={!saving}
      >
        <DialogHeader>
          <DialogTitle>删除部署项目</DialogTitle>
          <DialogDescription className="break-words">
            {project.name} · {project.environment.toUpperCase()} ·{" "}
            {getCloudProvider(providers, project.provider ?? "").label}
          </DialogDescription>
        </DialogHeader>
        {failure ? (
          <div
            role="alert"
            className="rounded-lg bg-destructive-surface p-3 text-ui-caption break-words text-destructive-surface-foreground"
          >
            {failure}
          </div>
        ) : target ? (
          <div className="space-y-2 text-ui-caption leading-relaxed">
            <p>
              {target.linked
                ? "删除本地部署登记和对应的空环境。若这是最后一个环境，将同时移除空的工作台项目。"
                : "此部署未接入工作台。将删除本地登记、关联机器与部署记录及项目凭据，并解除身份绑定。"}
            </p>
            <p className="text-foreground-subtle">
              {target.linked ? "保留云资源、工作区和凭据。" : "保留云资源和工作区。"}
              已有会话移至「独立会话」。
            </p>
          </div>
        ) : (
          <div
            role="status"
            className="flex items-center gap-2 text-ui-caption text-foreground-subtle"
          >
            <Loader2 className="size-4 motion-safe:animate-spin" />
            正在核对项目归属…
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={close}>
            取消
          </Button>
          {canRetire && failure && (
            <Button variant="outline" onClick={retire}>
              {t("title")}
            </Button>
          )}
          {failure ? (
            <Button onClick={() => setAttempt((value) => value + 1)}>重新核对</Button>
          ) : (
            <Button
              variant="destructive"
              disabled={!target || saving}
              onClick={() => void confirm()}
            >
              {saving ? "删除中…" : "确认删除"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * 部署项目与 Vibe 任务共用的侧栏列表。
 *
 * 项目行本身进入 RexynOps；行内 MessageSquare 在同一项目 workspace 新建 Vibe 任务；
 * 项目下的会话行直接进入 Vibe，不再依赖 rexynActive 切换另一套列表。
 */
export function RexynProjectSections({
  projects,
  applications,
  error,
  activeProjectId,
  tasks,
  onSelectProject,
  onOpenVibe,
  onPurchaseCluster,
  onSelectTask,
  refreshTasks,
  onCreateProject,
  onDeleted,
  onReload,
}: {
  projects: DeploymentProject[];
  applications: DeploymentApplication[];
  error?: string;
  activeProjectId?: string;
  tasks: ProjectTask[];
  onSelectProject?: (project: DeploymentProject) => void;
  onOpenVibe?: (project: DeploymentProject) => void;
  onPurchaseCluster?: (project: DeploymentProject) => void;
  onSelectTask?: ProjectSidebarProps["onSelectTask"];
  refreshTasks: () => Promise<void>;
  onCreateProject: () => void;
  onDeleted?: (project: DeploymentProject) => void;
  onReload: () => Promise<void> | void;
}): React.ReactElement {
  const { providers } = useCloudProviders();
  const [editProject, setEditProject] = useState<DeploymentProject | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const t = useRetirementText();
  const [retireProject, setRetireProject] = useState<DeploymentProject>();
  const [finishProject, setFinishProject] = useState<DeploymentProject>();
  const [removeProject, setRemoveProject] = useState<DeploymentProject>();

  const groups = useMemo(() => {
    const applicationMap = new Map(applications.map((app) => [app.id, app]));
    const byApplication = new Map<string, DeploymentProject[]>();
    for (const project of projects) {
      const key = project.application_id ?? "unassigned";
      const list = byApplication.get(key) ?? [];
      list.push(project);
      byApplication.set(key, list);
    }
    return [...byApplication.entries()].map(([applicationID, groupedProjects]) => ({
      applicationID,
      name: applicationMap.get(applicationID)?.name ?? "未分组",
      projects: groupedProjects,
    }));
  }, [applications, projects]);

  const tasksByWorkspace = useMemo(() => {
    const map = new Map<string, ProjectTask[]>();
    for (const task of tasks) {
      if (task.archived) continue;
      const workspacePath = task.workspacePath;
      if (!workspacePath) continue;
      const list = map.get(workspacePath) ?? [];
      list.push(task);
      map.set(workspacePath, list);
    }
    for (const list of map.values()) {
      list.sort((left, right) => right.updatedAt - left.updatedAt);
    }
    return map;
  }, [tasks]);

  /**
   * 不属于任何部署项目的会话。
   *
   * kkRepo 这类“独立部署”没有 DeploymentProject，但同样是一次 Vibe 任务；
   * 不列出来，切到项目会话后就再也切不回去。判定用 workspace 归属而不是标题，
   * 因为标题用户可以随时改。
   */
  const standaloneTasks = useMemo(() => {
    const projectWorkspaces = new Set(
      projects
        .map((project) => project.workspace_path)
        .filter((path): path is string => Boolean(path)),
    );
    const claimedSessions = new Set(
      projects
        .map((project) => project.source_session_id)
        .filter((id): id is string => Boolean(id)),
    );
    return tasks
      .filter(
        (task) =>
          !task.archived &&
          Boolean(task.workspacePath) &&
          !projectWorkspaces.has(task.workspacePath) &&
          !claimedSessions.has(task.taskId),
      )
      .sort((left, right) => right.updatedAt - left.updatedAt);
  }, [projects, tasks]);

  const tasksBySessionId = useMemo(() => {
    const map = new Map<string, ProjectTask>();
    for (const task of tasks) {
      if (task.archived) continue;
      map.set(task.taskId, task);
    }
    return map;
  }, [tasks]);
  useEffect(() => {
    function open(e: Event) {
      const request = (e as CustomEvent<{ deploymentId: string; session: string }>).detail;
      if (
        !request?.session ||
        !projects.some(
          (p) => p.id === request.deploymentId && p.source_session_id === request.session,
        )
      )
        return;
      const candidates = tasks.filter(
        (x) =>
          !x.archived &&
          x.taskId === request.session &&
          !!x.workspacePath &&
          !parseRemoteWorkspaceIdentity(x.workspaceIdentity ?? ""),
      );
      const item = candidates[0];
      if (candidates.length === 1 && item)
        onSelectTask?.(
          item.workspacePath,
          item.taskId,
          item.workspaceIdentity,
          undefined,
          item.unreadAt,
        );
    }
    window.addEventListener(AUTHORITY_FOCUS, open);
    return () => window.removeEventListener(AUTHORITY_FOCUS, open);
  }, [tasks, projects, onSelectTask]);

  return (
    <div className="flex flex-col gap-3 px-2 py-3">
      <div className="flex items-center justify-between px-1">
        <span className="flex items-center gap-1.5 text-[11px] tracking-wide text-foreground-subtle uppercase">
          部署项目
          {projects.length > 0 ? (
            <span className="rounded-full bg-surface px-1.5 py-0.5 text-[10px] leading-none text-foreground-subtlest">
              {projects.length}
            </span>
          ) : null}
        </span>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="xs"
            className="gap-1"
            title="用 Vibe 新建部署项目"
            aria-label="用 Vibe 新建部署项目"
            onClick={onCreateProject}
          >
            <Plus className="size-3" aria-hidden="true" />
            新建
          </Button>
          <ControlHintTooltip title="刷新部署项目">
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-foreground-subtle hover:text-foreground"
              aria-label="刷新部署项目"
              onClick={() => void onReload()}
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
            </Button>
          </ControlHintTooltip>
        </div>
      </div>

      <LifecycleInbox
        projects={projects}
        retire={setRetireProject}
        select={(session) => {
          const eligible = tasks.filter(
            (x) =>
              !x.archived &&
              x.taskId === session &&
              !!x.workspacePath &&
              !parseRemoteWorkspaceIdentity(x.workspaceIdentity ?? ""),
          );
          const row = eligible[0];
          if (eligible.length !== 1 || !row || !onSelectTask) return false;
          onSelectTask(
            row.workspacePath,
            row.taskId,
            row.workspaceIdentity,
            undefined,
            row.unreadAt,
          );
          return true;
        }}
      />
      {error ? <div className="px-1 text-xs text-destructive">{error}</div> : null}

      {projects.length === 0 && !error ? (
        <div className="rounded-lg border border-dashed border-border px-3 py-4 text-xs leading-relaxed text-foreground-subtle">
          还没有部署项目。选好模板发送第一句话后，Agent 会先创建项目，会话与产物才归到这里。
        </div>
      ) : null}

      {groups.map((group) => (
        <div key={group.applicationID} className="flex flex-col gap-1.5">
          {/* 没有应用分组时，逐个项目重复一行「未分组」只是噪声。 */}
          {applications.length > 0 ? (
            <div className="px-1 text-xs font-medium text-foreground">{group.name}</div>
          ) : null}
          {group.projects.map((project) => {
            const provider = getCloudProvider(providers, project.provider);
            const resourceSummary =
              summarizeResources(project.resources) ||
              (project.workspaceComputeCount
                ? `已关联主机 × ${project.workspaceComputeCount}`
                : "");
            const workspaceTasks = project.workspace_path
              ? (tasksByWorkspace.get(project.workspace_path) ?? [])
              : [];
            const sourceTask = project.source_session_id
              ? tasksBySessionId.get(project.source_session_id)
              : undefined;
            const projectTasks =
              sourceTask && !workspaceTasks.some((task) => task.taskId === sourceTask.taskId)
                ? [...workspaceTasks, sourceTask].sort(
                    (left, right) => right.updatedAt - left.updatedAt,
                  )
                : workspaceTasks;
            const showAll = expanded.has(project.id);
            const visibleTasks = showAll ? projectTasks : projectTasks.slice(0, 5);
            return (
              <div
                key={project.id}
                className={cn(
                  "group rounded-xl border border-border/70 bg-surface/40 transition-colors hover:border-border hover:bg-hover",
                  activeProjectId === project.id && "border-border bg-selected",
                )}
              >
                <div className="flex items-start gap-0.5 px-1.5 pt-1.5">
                  <button
                    type="button"
                    className="min-w-0 flex-1 rounded-md px-1 py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    aria-label={`打开部署项目「${project.name}」的 RexynOps`}
                    onClick={() => onSelectProject?.(project)}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-xs font-medium text-foreground">
                        {project.name}
                      </span>
                      <span
                        className={cn(
                          "shrink-0 rounded border px-1 py-0.5 text-[9px] uppercase",
                          envTone(project.environment),
                        )}
                      >
                        {project.environment}
                      </span>
                    </span>
                  </button>
                  {onOpenVibe ? (
                    <ControlHintTooltip title="在项目中新建会话">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="shrink-0 text-foreground-subtle hover:text-foreground"
                        aria-label={`在部署项目「${project.name}」中新建会话`}
                        onClick={() => onOpenVibe(project)}
                      >
                        <MessageSquare className="size-3.5" aria-hidden="true" />
                      </Button>
                    </ControlHintTooltip>
                  ) : null}
                  {onPurchaseCluster && provider.status === "available" ? (
                    <ControlHintTooltip title={`在 Vibe 中通过${provider.label}添加计算资源`}>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="shrink-0 text-foreground-subtle hover:text-foreground"
                        aria-label={`在 Vibe 中为部署项目「${project.name}」添加计算资源`}
                        onClick={() => onPurchaseCluster(project)}
                      >
                        <Cloud className="size-3.5" aria-hidden="true" />
                      </Button>
                    </ControlHintTooltip>
                  ) : null}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="shrink-0 text-foreground-subtle hover:text-foreground"
                        aria-label={`部署项目「${project.name}」操作`}
                      >
                        <MoreHorizontal className="size-3.5" aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setEditProject(project)}>
                        <Pencil className="size-4" aria-hidden="true" />
                        编辑
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setRetireProject(project)}>
                        <ArchiveRestore className="size-4" aria-hidden="true" />
                        {t("title")}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={() => setRemoveProject(project)}
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                        删除部署项目
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 pb-2 text-ui-sm text-foreground-subtle">
                  <span className="min-w-0 flex-1 truncate">
                    {!project.retirementState && (
                      <>
                        {resourceSummary || (project.cluster_id ? "已绑定集群" : "待添加计算资源")}{" "}
                        ·{" "}
                      </>
                    )}
                    {provider.label}
                    {project.profile ? " · " + project.profile : ""}
                  </span>
                  {/* 只有可执行的清单才提示审核。核对和暂停与释放分开，不能靠状态文字暗示操作。 */}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="retirement-entry"
                    className="h-7 max-w-full gap-1 rounded-lg px-2 text-ui-caption"
                    aria-haspopup="dialog"
                    onClick={() => setRetireProject(project)}
                  >
                    <ArchiveRestore aria-hidden className="size-3.5 shrink-0" />
                    <span className="truncate">
                      {t("badge." + (project.retirementState ?? "idle"))}
                    </span>
                  </Button>
                </div>

                <div className="border-t border-border/60 px-1 py-1">
                  {projectTasks.length === 0 ? (
                    <p className="px-2 py-1 text-[10px] text-foreground-subtle">还没有会话</p>
                  ) : (
                    visibleTasks.map((task) => (
                      <ProjectTaskRow
                        key={JSON.stringify([
                          task.hostId,
                          task.workspaceIdentity?.trim() || task.workspacePath,
                          task.taskId,
                        ])}
                        task={task}
                        onSelect={onSelectTask ?? (() => undefined)}
                        refresh={refreshTasks}
                        variant="default"
                        showFiles={false}
                      />
                    ))
                  )}
                  {projectTasks.length > 5 ? (
                    <button
                      type="button"
                      className="w-full rounded-md px-2 py-1 text-left text-[10px] text-foreground-subtle hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                      onClick={() =>
                        setExpanded((current) => {
                          const next = new Set(current);
                          if (next.has(project.id)) next.delete(project.id);
                          else next.add(project.id);
                          return next;
                        })
                      }
                    >
                      {showAll ? "收起会话" : `显示全部 ${projectTasks.length} 个会话`}
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ))}

      {standaloneTasks.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between px-1">
            <span className="flex items-center gap-1.5 text-[11px] tracking-wide text-foreground-subtle uppercase">
              <Package className="size-3.5" aria-hidden="true" />
              独立会话
            </span>
            <span className="rounded-full bg-surface px-1.5 py-0.5 text-[10px] leading-none text-foreground-subtlest">
              {standaloneTasks.length}
            </span>
          </div>
          <div className="rounded-xl border border-border/70 bg-surface/40">
            <div className="px-1 py-1">
              {(expanded.has(STANDALONE_GROUP_ID)
                ? standaloneTasks
                : standaloneTasks.slice(0, 5)
              ).map((task) => (
                <ProjectTaskRow
                  key={JSON.stringify([
                    task.hostId,
                    task.workspaceIdentity?.trim() || task.workspacePath,
                    task.taskId,
                  ])}
                  task={task}
                  onSelect={onSelectTask ?? (() => undefined)}
                  refresh={refreshTasks}
                  variant="default"
                  showFiles={false}
                />
              ))}
              {standaloneTasks.length > 5 ? (
                <button
                  type="button"
                  className="w-full rounded-md px-2 py-1 text-left text-[10px] text-foreground-subtle hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                  onClick={() =>
                    setExpanded((current) => {
                      const next = new Set(current);
                      if (next.has(STANDALONE_GROUP_ID)) next.delete(STANDALONE_GROUP_ID);
                      else next.add(STANDALONE_GROUP_ID);
                      return next;
                    })
                  }
                >
                  {expanded.has(STANDALONE_GROUP_ID)
                    ? "收起会话"
                    : `显示全部 ${standaloneTasks.length} 个会话`}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {finishProject ? (
        <LocalFinishDialog
          key={finishProject.id}
          project={finishProject}
          tasks={tasks}
          refresh={refreshTasks}
          close={() => {
            setFinishProject(undefined);
            void onReload();
          }}
          remove={() => {
            setFinishProject(undefined);
            setRemoveProject(finishProject);
          }}
        />
      ) : null}
      {retireProject ? (
        <RetirementDialog
          project={retireProject}
          finish={() => {
            setRetireProject(undefined);
            setFinishProject(retireProject);
          }}
          key={retireProject.id}
          close={() => {
            setRetireProject(undefined);
            void onReload();
          }}
          remove={() => {
            setRetireProject(undefined);
            setRemoveProject(retireProject);
          }}
        />
      ) : null}
      {removeProject ? (
        <DeploymentRemovalDialog
          project={removeProject}
          retire={() => {
            setRemoveProject(undefined);
            setRetireProject(removeProject);
          }}
          close={() => setRemoveProject(undefined)}
          removed={() => {
            setRemoveProject(undefined);
            onDeleted?.(removeProject);
            void onReload();
            window.dispatchEvent(new Event(DEPLOYMENT_REMOVED));
          }}
        />
      ) : null}
      {editProject ? (
        <RexynProjectDialog
          project={editProject}
          onClose={() => setEditProject(null)}
          onOpenVibe={(project) => {
            setEditProject(null);
            onOpenVibe?.(project);
          }}
        />
      ) : null}
    </div>
  );
}
