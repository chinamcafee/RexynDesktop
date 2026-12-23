import { useDeliveryText } from "./delivery/useDelivery.js";
import { useMemo, useState, type ReactElement } from "react";
import {
  ArrowLeft,
  Boxes,
  Check,
  ChevronDownIcon,
  FlaskConical,
  FolderPlus,
  LayoutTemplate,
  MessagesSquare,
  Package,
  SearchIcon,
  Server,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.js";
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group.js";
import type { RexynProjectTemplate } from "./creationPrompt.js";
import type { DeploymentProject } from "./useDeploymentProjects.js";

/**
 * Composer 里的唯一归属入口。
 *
 * 模型只有两层：
 *   1. 部署项目（standard）—— 有归属、有成员、有审批与运行史；
 *   2. 独立会话（scratch）—— 本地验证，产物默认未归属，可随时收编。
 *
 * 模板（K3s / kkRepo / 空白）不是第三种项目类型，只是"新建部署项目"的第二步。
 * 把它们做成并列的三个 chip，会让用户以为存在三种东西——所以这里收进菜单。
 *
 * 未绑定项目不是错误状态：新会话默认就是独立会话，发送不会被阻断。
 */
export function RexynProjectComposerMenu(props: {
  projects: DeploymentProject[];
  activeProjectId?: string;
  /** 刚选了"新建部署项目"的模板、但项目还没被创建时的类型。 */
  pendingTemplate?: RexynProjectTemplate;
  loading?: boolean;
  error?: string;
  disabled?: boolean;
  onSelectProject: (project: DeploymentProject) => void;
  /** 第二步：用户已经选了"新建部署项目"，这里只选模板。 */
  onCreateProject: (template: RexynProjectTemplate) => void;
  /** 新建一个独立会话（本地 Demo / 一次性验证）。 */
  onStartScratch: () => void;
  onChooseBackupDir: () => void;
}): ReactElement {
  const [query, setQuery] = useState("");
  const [step, setStep] = useState<"list" | "template">("list");
  const active = props.projects.find((project) => project.id === props.activeProjectId);
  // 选完模板到项目真正创建之间有一个空档：此时 activeProjectId 为空，
  // 若只看它就会退回"独立会话"，让人以为刚才的选择没生效。
  const pendingLabel =
    props.pendingTemplate === "kkrepo"
      ? "kkRepo 制品源"
      : props.pendingTemplate === "k3s"
        ? "K3s 集群"
        : props.pendingTemplate === "blank"
          ? "应用部署"
          : "";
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

  const close = (): void => {
    setQuery("");
    setStep("list");
  };

  return (
    <DropdownMenu onOpenChange={(open) => (open ? undefined : close())}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="default"
          data-testid="rexyn-project-composer-trigger"
          disabled={props.disabled}
          title={
            active
              ? `${active.name} · ${active.environment.toUpperCase()}；点此切换项目或新建`
              : pendingLabel
                ? `正在新建${pendingLabel}：项目还没创建，Agent 会在对话里问名称与环境；点此可改为其它项目或独立会话`
                : "当前是独立会话：产物不写入任何项目；点此绑定部署项目或新建"
          }
          className="h-7 max-w-[16rem] min-w-0 gap-1.5 rounded-full pr-2 pl-2.5 text-ui-base/relaxed"
        >
          {active ? (
            <Boxes className="size-4 shrink-0 text-foreground-subtle" />
          ) : pendingLabel ? (
            <LayoutTemplate className="size-4 shrink-0 text-foreground-subtle" />
          ) : (
            <MessagesSquare className="size-4 shrink-0 text-foreground-subtle" />
          )}
          <span className="block max-w-full truncate">
            {active ? active.name : pendingLabel ? `新建 · ${pendingLabel}` : "独立会话"}
          </span>
          {active ? (
            <span className="shrink-0 rounded-full border border-border px-1.5 text-[10px] tracking-wide text-foreground-subtle uppercase">
              {active.environment}
            </span>
          ) : pendingLabel ? (
            <span className="shrink-0 rounded-full border border-dashed border-border px-1.5 text-[10px] text-foreground-subtle">
              待创建
            </span>
          ) : null}
          <ChevronDownIcon className="size-3.5 shrink-0 text-foreground-subtle" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        data-testid="rexyn-project-composer-menu"
        className="flex w-80 max-w-[calc(100vw-2rem)] flex-col p-0 [app-region:no-drag]"
      >
        {step === "template" ? (
          <NewProjectTemplates
            onBack={() => setStep("list")}
            onPick={(template) => {
              props.onCreateProject(template);
              close();
            }}
          />
        ) : (
          <>
            <div className="shrink-0 border-b border-border p-1" onKeyDown={(event) => event.stopPropagation()}>
              <InputGroup className="h-8 border-0 !bg-transparent">
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索部署项目"
                  aria-label="搜索部署项目"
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
                    ? "还没有部署项目。新建一个后，会话与产物都归到它名下。"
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
              <div className="px-2 py-1 text-[11px] tracking-wide text-foreground-subtle uppercase">
                新建
              </div>
              {/* 打开第二步时不要把菜单关掉：模板是同一控件里的下一层，
                  不是一次"选择完成"。 */}
              <DropdownMenuItem
                data-testid="rexyn-new-project-entry"
                onSelect={(event) => {
                  event.preventDefault();
                  setStep("template");
                }}
                className="gap-2"
              >
                <LayoutTemplate className="size-4 shrink-0 text-foreground-subtle" />
                <span className="min-w-0 flex-1">新建部署项目…</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={props.onStartScratch} className="items-start gap-2">
                <FlaskConical className="mt-0.5 size-4 shrink-0 text-foreground-subtle" />
                <span className="min-w-0 flex-1">
                  <span className="block">新建独立会话</span>
                  <span className="block text-[11px] leading-relaxed text-foreground-subtle">
                    本地 Demo / 一次性验证；不写归属，产物可在保险箱收编
                  </span>
                </span>
              </DropdownMenuItem>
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
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 第二步：模板只是部署项目的形状，不是第三种项目类型。 */
function NewProjectTemplates(props: {
  onBack: () => void;
  onPick: (template: RexynProjectTemplate) => void;
}): ReactElement {
  const t=useDeliveryText();
  return (
    <div
      className="p-1"
      data-testid="rexyn-new-project-templates"
      onKeyDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        onClick={props.onBack}
        className="mb-1 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-foreground-subtle outline-none hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <ArrowLeft className="size-3.5" />
        返回
      </button>
      <div className="px-2 pb-1">
        <div className="text-xs font-medium text-foreground">新建部署项目</div>
        <p className="mt-0.5 text-[11px] leading-relaxed text-foreground-subtle">
          先选这次要部署什么。项目名与环境由 Agent 在对话里用卡片问，不需要在这里填。
        </p>
      </div>
      <DropdownMenuItem
        data-testid="rexyn-new-project-template-k3s"
        onSelect={() => props.onPick("k3s")}
        className="items-start gap-2"
      >
        <Server className="mt-0.5 size-4 shrink-0 text-foreground-subtle" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="block">K3s 集群</span>
            <span className="rounded border border-border px-1 font-mono text-[10px] text-foreground-subtlest">
              k3s
            </span>
          </span>
          <span className="block text-[11px] leading-relaxed text-foreground-subtle">
            采购或接入机器 → 初始化集群 → kubeconfig 入保险箱
          </span>
        </span>
      </DropdownMenuItem>
      <DropdownMenuItem
        data-testid="rexyn-new-project-template-kkrepo"
        onSelect={() => props.onPick("kkrepo")}
        className="items-start gap-2"
      >
        <Package className="mt-0.5 size-4 shrink-0 text-foreground-subtle" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="block">kkRepo 制品源</span>
            <span className="rounded border border-border px-1 font-mono text-[10px] text-foreground-subtlest">
              kkrepo
            </span>
          </span>
          <span className="block text-[11px] leading-relaxed text-foreground-subtle">
            {t("tagline")}
          </span>
        </span>
      </DropdownMenuItem>
      <DropdownMenuItem
        data-testid="rexyn-new-project-template-blank"
        onSelect={() => props.onPick("blank")}
        className="items-start gap-2"
      >
        <LayoutTemplate className="mt-0.5 size-4 shrink-0 text-foreground-subtle" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="block">应用 / 空白</span>
            <span className="rounded border border-border px-1 font-mono text-[10px] text-foreground-subtlest">
              blank
            </span>
          </span>
          <span className="block text-[11px] leading-relaxed text-foreground-subtle">
            只建项目与环境，形态由评估器决定
          </span>
        </span>
      </DropdownMenuItem>
    </div>
  );
}
