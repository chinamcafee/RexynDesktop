import { useMemo, useState } from "react";
import {
  Cloud,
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
import { ControlHintTooltip } from "@/ControlHintTooltip.js";
import { ProjectTaskRow } from "@/project-sidebar/ProjectTaskRows.js";
import type { ProjectSidebarProps } from "@/project-sidebar/contract.js";
import type { ProjectTask } from "@/project-sidebar/contract.js";
import { getCloudProvider } from "@/rexyn/providers.js";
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

function bridgeRequest<T>(
  path: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  body?: unknown,
): Promise<T> {
  const rexyn = (window as Window & {
    rexyn?: {
      request(input: { path: string; method?: string; body?: unknown }): Promise<{
        status: number;
        body: string;
        error?: string;
      }>;
    };
  }).rexyn;
  if (!rexyn) return Promise.reject(new Error("RexynBridge preload 未连接"));
  return rexyn.request({ path, method, body }).then((response) => {
    if (response.status < 200 || response.status >= 300) {
      let message = response.body;
      try {
        const parsed = JSON.parse(response.body) as { error?: string };
        message = parsed.error ?? message;
      } catch {
        // Keep raw body.
      }
      throw new Error(response.error || message || `Bridge 返回 ${response.status}`);
    }
    return JSON.parse(response.body) as T;
  });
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
  const [editProject, setEditProject] = useState<DeploymentProject | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [actionError, setActionError] = useState("");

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
      projects.map((project) => project.workspace_path).filter((path): path is string => Boolean(path)),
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

  const remove = async (project: DeploymentProject): Promise<void> => {
    const active = project.id === activeProjectId;
    const suffix = active
      ? "当前正在查看该项目，删除后会自动切到其他项目或空态。"
      : "";
    if (
      !window.confirm(
        `确认删除部署项目「${project.name}」？${suffix}集群与工作区不会被自动删除。`,
      )
    ) {
      return;
    }
    setActionError("");
    try {
      await bridgeRequest(`/api/projects?id=${encodeURIComponent(project.id)}`, "DELETE");
      onDeleted?.(project);
      await onReload();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
      await onReload();
    }
  };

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

      {error ? <div className="px-1 text-xs text-destructive">{error}</div> : null}
      {actionError ? (
        <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1.5 text-[11px] leading-relaxed text-destructive">
          {actionError}
        </div>
      ) : null}

      {projects.length === 0 && !error ? (
        <div className="rounded-lg border border-dashed border-border px-3 py-4 text-xs leading-relaxed text-foreground-subtle">
          还没有部署项目。创建后，它的会话会聚合在这里。
        </div>
      ) : null}

      {groups.map((group) => (
        <div key={group.applicationID} className="flex flex-col gap-1.5">
          {/* 没有应用分组时，逐个项目重复一行「未分组」只是噪声。 */}
          {applications.length > 0 ? (
            <div className="px-1 text-xs font-medium text-foreground">{group.name}</div>
          ) : null}
          {group.projects.map((project) => {
            const provider = getCloudProvider(project.provider);
            const resourceSummary = summarizeResources(project.resources);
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
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={() => void remove(project)}
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                        删除
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 px-3 pb-2 text-[10px] text-foreground-subtle">
                  <span>{resourceSummary || (project.cluster_id ? "已绑定集群" : "待添加计算资源")}</span>
                  <span aria-hidden="true">·</span>
                  <span>{provider.label}</span>
                  {project.profile ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="max-w-full truncate">{project.profile}</span>
                    </>
                  ) : null}
                </div>

                <div className="border-t border-border/60 px-1 py-1">
                  {projectTasks.length === 0 ? (
                    <p className="px-2 py-1 text-[10px] text-foreground-subtle">
                      还没有会话
                    </p>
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
                      {showAll
                        ? "收起会话"
                        : `显示全部 ${projectTasks.length} 个会话`}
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
            <p className="px-3 pt-2 pb-1 text-[10px] leading-relaxed text-foreground-subtle">
              未绑定部署项目（例如从零部署 kkRepo），切换项目不会丢失。
            </p>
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

      {editProject ? (
        <RexynProjectDialog
          project={editProject}
          onClose={() => setEditProject(null)}
          onSaved={() => {
            setEditProject(null);
            void onReload();
          }}
        />
      ) : null}
    </div>
  );
}
