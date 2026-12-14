import { useEffect, type ReactElement } from "react";
import { PencilLine, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import type { DeploymentProject } from "@/rexyn/RexynProjectSections.js";
import { getCloudProvider, useCloudProviders } from "@/rexyn/providers.js";
import { FactSheet } from "@/rexyn/workbench/cards.js";

/**
 * 项目元数据卡。
 *
 * 零表单：这里只呈现事实，修改走对话。改名、换环境、换 provider 都是
 * "一句话 + Agent 调 PATCH"，不需要一张只有四个字段的表单。
 */
export function RexynProjectDialog({
  project,
  onClose,
  onOpenVibe,
}: {
  project: DeploymentProject;
  onClose: () => void;
  onSaved?: (project: DeploymentProject) => void;
  onOpenVibe?: (project: DeploymentProject) => void;
}): ReactElement {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const { providers } = useCloudProviders();
  const provider = getCloudProvider(providers,project.provider);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="presentation"
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-[0_24px_80px_rgba(0,0,0,0.65)] ring-1 ring-black/40"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rexyn-project-dialog-title"
      >
        <header className="flex items-start justify-between gap-3 border-b border-border bg-background px-5 py-4">
          <div>
            <h2 id="rexyn-project-dialog-title" className="text-sm font-semibold text-foreground">
              项目事实
            </h2>
            <p className="mt-1 text-[11px] leading-relaxed text-foreground-subtle">
              需要改名、换环境或换云厂商时，直接在对话里说一句；这里只用于核对。
            </p>
          </div>
          <Button variant="ghost" size="sm" aria-label="关闭项目事实窗口" onClick={onClose}>
            关闭
          </Button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto bg-background px-5 py-4">
          <FactSheet
            columns={2}
            rows={[
              { label: "项目", value: project.name, copy: project.name },
              { label: "环境", value: project.environment },
              {
                label: "云厂商",
                value: provider.label,
                hint: provider.note,
              },
              { label: "Profile", value: project.profile || "由仓库评估决定", mono: Boolean(project.profile) },
              { label: "应用 ID", value: project.application_id || "—", mono: true },
              { label: "工作区", value: project.workspace_path || "未绑定", mono: true },
            ]}
          />

          <div className="mt-4 rounded-xl border border-border bg-surface/60 p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-foreground">
              <PencilLine className="size-3.5" /> 想改什么？
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-foreground-subtle">
              例如“把项目改名为 link-u-prod”“把环境切到 staging”。Agent 会先说明影响面，再改元数据；
              计算资源仍然是独立的 Vibe 编排，不会被这张卡改动。
            </p>
          </div>
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-border bg-background px-5 py-3">
          <span className="text-[11px] text-foreground-subtle">资源组合变化请在 Vibe 中继续</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>
              关闭
            </Button>
            <Button size="sm" className="gap-1.5" onClick={() => onOpenVibe?.(project)}>
              <Sparkles className="size-3.5" /> 在对话里修改
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}
