import { useMemo, useState, type ReactElement } from "react";
import { Boxes, Check, ChevronDownIcon, FolderPlus, SearchIcon } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.js";
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group.js";
import { cn } from "@/components/lib/utils.js";
import type { DeploymentProject } from "./useDeploymentProjects.js";

/**
 * Composer entry point for the deployment project.
 *
 * This replaces the coding-workspace chip: a session belongs to exactly one
 * deployment project (dev/test/prod of the same application are separate
 * projects, each with its own history). The folder action is NOT a project
 * vault any more — the vault is managed by the Bridge, and this entry only
 * remembers where backups are written.
 */
export function RexynProjectComposerMenu(props: {
  projects: DeploymentProject[];
  activeProjectId?: string;
  loading?: boolean;
  error?: string;
  invalid?: boolean;
  disabled?: boolean;
  onSelectProject: (project: DeploymentProject) => void;
  onChooseBackupDir: () => void;
}): ReactElement {
  const [query, setQuery] = useState("");
  const active = props.projects.find((project) => project.id === props.activeProjectId);
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return props.projects;
    return props.projects.filter(
      (project) =>
        project.name.toLowerCase().includes(needle) ||
        project.environment.toLowerCase().includes(needle) ||
        (project.cluster_id ?? "").toLowerCase().includes(needle),
    );
  }, [props.projects, query]);

  return (
    <DropdownMenu onOpenChange={(open) => (open ? undefined : setQuery(""))}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="default"
          disabled={props.disabled}
          title={
            props.invalid
              ? "先选择部署项目；备份目录可在「凭据保险箱」或设置里随时修改"
              : active
                ? `${active.name} · ${active.environment.toUpperCase()}`
                : "选择部署项目"
          }
          aria-invalid={props.invalid || undefined}
          className={cn(
            "h-7 max-w-[16rem] min-w-0 gap-1.5 rounded-full pr-2 pl-2.5 text-ui-base/relaxed",
            props.invalid &&
              "bg-destructive/10 text-destructive ring-1 ring-destructive/60 hover:bg-destructive/15",
          )}
        >
          <Boxes
            className={cn("size-4 shrink-0", props.invalid ? "text-destructive" : "text-foreground-subtle")}
          />
          <span className="block max-w-full truncate">
            {active ? active.name : "选择部署项目"}
          </span>
          {active ? (
            <span className="shrink-0 rounded-full border border-border px-1.5 text-[10px] tracking-wide text-foreground-subtle uppercase">
              {active.environment}
            </span>
          ) : null}
          <ChevronDownIcon className="size-3.5 shrink-0 text-foreground-subtle" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        className="flex w-80 max-w-[calc(100vw-2rem)] flex-col p-0 [app-region:no-drag]"
      >
        <div className="shrink-0 border-b border-border p-1" onKeyDown={(event) => event.stopPropagation()}>
          <InputGroup className="h-8 border-0 !bg-transparent">
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索部署项目"
              className="w-full text-ui-base/relaxed text-foreground outline-hidden placeholder:text-foreground-subtlest"
            />
            <InputGroupAddon>
              <SearchIcon className="size-4 shrink-0 text-foreground-subtlest" />
            </InputGroupAddon>
          </InputGroup>
        </div>

        <div className="max-h-64 overflow-y-auto p-1">
          <div className="px-2 py-1 text-[11px] tracking-wide text-foreground-subtle uppercase">
            部署项目
          </div>
          {props.error ? (
            <div role="alert" className="px-2 py-2 text-ui-base text-destructive">
              {props.error}
            </div>
          ) : null}
          {visible.length === 0 ? (
            <div className="px-2 py-3 text-xs leading-relaxed text-foreground-subtle">
              {props.projects.length === 0
                ? "还没有部署项目。选择下面的文件夹，由 Vibe 确认后创建第一个项目。"
                : "没有匹配的项目。"}
            </div>
          ) : (
            visible.map((project) => (
              <DropdownMenuItem
                key={project.id}
                onSelect={() => props.onSelectProject(project)}
                className="gap-2"
              >
                <Boxes className="size-4 shrink-0 text-foreground-subtle" />
                <span className="min-w-0 flex-1 truncate">{project.name}</span>
                <span className="shrink-0 text-[10px] tracking-wide text-foreground-subtle uppercase">
                  {project.environment}
                </span>
                {project.id === props.activeProjectId ? (
                  <Check className="size-3.5 shrink-0 text-primary" />
                ) : null}
              </DropdownMenuItem>
            ))
          )}
        </div>

        <DropdownMenuSeparator />
        <div className="p-1">
          <DropdownMenuItem onSelect={props.onChooseBackupDir} className="gap-2">
            <FolderPlus className="size-4 shrink-0 text-foreground-subtle" />
            <span className="min-w-0 flex-1">选择备份目录…</span>
          </DropdownMenuItem>
          <p className="px-2 pt-1 pb-1.5 text-[11px] leading-relaxed text-foreground-subtle">
            备份目录只决定「凭据保险箱」导出到哪里，不是项目保险箱，也不会新建会话。
          </p>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
