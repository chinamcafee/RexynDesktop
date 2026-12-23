import { useCallback, useEffect, useState, type ReactElement } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Boxes,
  Check,
  Link2,
  Package,
  RefreshCw,
  Share2,
  TriangleAlert,
  Unplug,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText } from "../bridge.js";
import { Notice } from "../ui.js";
import { ArtifactSourceCardPanel, buildDefaultSourceCard } from "../delivery/ArtifactSourceCardPanel.js";
import {
  Callout,
  ChoiceDeck,
  EmptyAsk,
  Eyebrow,
  Section,
  StatusPill,
} from "./cards.js";

/**
 * 项目依赖。
 *
 * 只回答三件事：我依赖谁、谁依赖我、我提供什么。绑定是计划期的事实，
 * 不是一张配置表单：候选来自"已经发布服务"的项目，人只点一张卡。
 *
 * 凭据永远不在这里出现：提供方只发布 vault 引用，消费方的计划引用键名，
 * 执行时由 Bridge 从保险箱取值。
 */

interface Candidate {
  projectId: string;
  projectName: string;
  template?: string;
  endpoint?: string;
  attributes?: Record<string, string>;
  state: string;
  healthy: boolean;
  note?: string;
}

interface Requirement {
  capability: string;
  purpose: string;
  optional: boolean;
  satisfied: boolean;
  auto?: boolean;
  bound?: Candidate;
  candidates: Candidate[];
  bindings?: Record<string, string>;
  reason?: string;
  /** 上次绑定过，但提供方已失效；与"从未绑定"是两件事。 */
  stale?: boolean;
  lastProviderName?: string;
}

interface DependencyEdge {
  fromProjectId: string;
  toProjectId: string;
  fromProjectName: string;
  toProjectName: string;
  capability: string;
  purpose?: string;
  bindings?: Record<string, string>;
  state: string;
}

interface ServiceView {
  capability: string;
  title?: string;
  endpoint?: string;
  resourceId?: string;
  attributes?: Record<string, string>;
  credentialKeys?: string[];
  visibility: string;
  state: string;
}

interface CapabilityView {
  capability: string;
  title: string;
  available: boolean;
  reason?: string;
}

interface DependencyView {
  project?: {id:string};
  requirements: Requirement[];
  upstream: DependencyEdge[];
  downstream: DependencyEdge[];
  services: ServiceView[];
  canProvide: CapabilityView[];
}

const CAPABILITY_LABEL: Record<string, string> = {
  "artifact-source": "制品源",
  "object-storage": "对象存储",
  database: "数据库",
  "message-queue": "消息队列",
};

function labelOf(capability: string): string {
  return CAPABILITY_LABEL[capability] ?? capability;
}

export function ProjectDependenciesPanel(props: {
  projectId: string;
  projectName: string;
  onAsk?: (prompt: string) => void;
}): ReactElement {
  const { projectId, projectName, onAsk } = props;
  const [view, setView] = useState<DependencyView | null>(null);
  const [choosing, setChoosing] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setBusy("load");
    setError("");
    try {
      const payload = await bridge<DependencyView>(
        `/api/v2/projects/${encodeURIComponent(projectId)}/dependencies`,
      );
      if (payload.project?.id && payload.project.id !== projectId) throw Error("项目依赖归属不符");
      setView({
        ...payload,
        requirements: payload.requirements ?? [],
        upstream: payload.upstream ?? [],
        downstream: payload.downstream ?? [],
        services: payload.services ?? [],
        canProvide: payload.canProvide ?? [],
      });
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const ask = (prompt: string): void => {
    onAsk?.(`在部署项目「${projectName}」（${projectId}）中：${prompt}`);
  };

  const bind = async (capability: string, toProjectId: string): Promise<void> => {
    setBusy("bind");
    setError("");
    try {
      await bridge(`/api/v2/projects/${encodeURIComponent(projectId)}/dependencies/${capability}`, "PUT", {
        toProjectId,
      });
      setChoosing("");
      await load();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  };

  const unbind = async (capability: string): Promise<void> => {
    setBusy("unbind");
    setError("");
    try {
      await bridge(
        `/api/v2/projects/${encodeURIComponent(projectId)}/dependencies/${capability}`,
        "DELETE",
      );
      await load();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  };

  if (error && !view) {
    return (
      <div className="space-y-3">
        <Notice tone="error">{error}</Notice>
        <Button variant="outline" size="sm" onClick={() => void load()}>
          重试
        </Button>
      </div>
    );
  }
  if (!view) {
    return <div className="py-8 text-center text-xs text-foreground-subtle">正在读取项目依赖…</div>;
  }

  const sourceCard = buildDefaultSourceCard({
    projectId: view.project?.id ?? projectId,
    environmentId: "workbench",
    provider: "managed",
    slots: [{ slot: "artifact-source", purpose: "制品源依赖槽", capability: "artifact-source", required: true }],
  });
  const sections = [
    { key: "slot", label: "依赖槽", state: "待选择" },
    { key: "upstream", label: "上游依赖", state: view.requirements.length ? `${view.requirements.length} 项` : "无" },
    { key: "downstream", label: "下游依赖", state: view.downstream.length ? `${view.downstream.length} 项` : "无" },
    { key: "provide", label: "我提供的服务", state: view.services.length ? `${view.services.length} 项` : "无" },
    { key: "blocked", label: "阻塞与空态", state: view.requirements.some((r) => !r.satisfied) ? "待补齐" : "无阻塞" },
  ];
  const publishing = view.canProvide.filter((capability) => capability.available);
  const publishable = publishing[0];
  const hasAny =
    view.requirements.length > 0 ||
    view.downstream.length > 0 ||
    view.services.length > 0 ||
    publishing.length > 0;

  if (!hasAny) {
    return (
      <Section title="依赖" description="项目之间只共享能力与端点，不共享凭据。">
        <div className="space-y-3">
          <ArtifactSourceCardPanel
            card={sourceCard}
            heading="依赖槽与制品源（五段 · 1/5）"
          />
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5" role="list" aria-label="依赖面板五段">
            {sections.map((section) => (
              <div key={section.key} role="listitem" className="rounded-xl border border-border bg-background px-3 py-2">
                <div className="text-ui-caption text-foreground-subtle">{section.label}</div>
                <div className="text-ui-sm text-foreground">{section.state}</div>
              </div>
            ))}
          </div>
          <EmptyAsk
            icon={<Unplug className="size-4" />}
            title="没有依赖关系"
            description="这个项目既不依赖其它项目，也不对外提供服务。依赖槽、上游、下游、我提供的服务与阻塞五项均空；需要时让 Agent 在对话里建立。"
            action={
              <Button size="sm" variant="outline" onClick={() => ask("检查这个项目的部署是否缺少前置依赖，例如制品源或对象存储。")}>
                让 Agent 检查
              </Button>
            }
          />
        </div>
      </Section>
    );
  }

  return (
    <Section
      title="依赖"
      description="项目之间只共享能力与端点；凭据以保险箱引用传递，计划执行时才取值。"
      actions={
        <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => void load()} disabled={busy === "load"}>
          <RefreshCw className={cn("size-3.5", busy === "load" && "animate-spin")} />
          刷新
        </Button>
      }
    >
      <div className="space-y-3">
        {error ? <Notice tone="error">{error}</Notice> : null}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5" role="list" aria-label="依赖面板五段">
          {sections.map((section) => (
            <div key={section.key} role="listitem" className="rounded-xl border border-border bg-background px-3 py-2">
              <div className="text-ui-caption text-foreground-subtle">{section.label}</div>
              <div className="text-ui-sm text-foreground">{section.state}</div>
            </div>
          ))}
        </div>
        <ArtifactSourceCardPanel card={sourceCard} heading="制品源与依赖槽" />

        {view.requirements.length ? (
          <div className="rounded-2xl border border-border bg-background">
            <div className="flex items-center gap-1.5 border-b border-border/70 px-4 py-2.5">
              <ArrowUpRight className="size-3.5 text-foreground-subtle" />
              <Eyebrow>上游 · 本项目依赖</Eyebrow>
              <span className="ml-auto text-[10px] text-foreground-subtle">{view.requirements.length} 项</span>
            </div>
            <ul className="divide-y divide-border/70">
              {view.requirements.map((requirement) => {
                const expanded = choosing === requirement.capability;
                const candidates = requirement.candidates ?? [];
                return (
                  <li key={requirement.capability} className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Package className="size-3.5 shrink-0 text-foreground-subtle" />
                      <span className="text-xs font-medium text-foreground">
                        {labelOf(requirement.capability)}
                      </span>
                      <span className="text-[11px] text-foreground-subtle">{requirement.purpose}</span>
                      {requirement.satisfied ? (
                        <StatusPill tone={requirement.bound?.healthy ? "success" : "warning"} dot>
                          {requirement.bound?.healthy ? "已绑定" : "提供方异常"}
                          {requirement.auto ? " · 自动" : ""}
                        </StatusPill>
                      ) : requirement.stale ? (
                        <StatusPill tone="danger" dot>
                          上游失效
                        </StatusPill>
                      ) : (
                        <StatusPill tone={requirement.optional ? "neutral" : "warning"} dot>
                          {requirement.optional ? "可选 · 未绑定" : "缺少提供方"}
                        </StatusPill>
                      )}
                      {requirement.satisfied && requirement.bound ? (
                        <div className="ml-auto flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => setChoosing(expanded ? "" : requirement.capability)}
                          >
                            换一个
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            disabled={busy === "unbind"}
                            onClick={() => void unbind(requirement.capability)}
                          >
                            解除
                          </Button>
                        </div>
                      ) : null}
                    </div>

                    {requirement.satisfied && requirement.bound ? (
                      <div className="mt-2 rounded-xl border border-border/70 bg-surface/40 px-3 py-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Boxes className="size-3.5 text-foreground-subtle" />
                          <span className="text-xs text-foreground">{requirement.bound.projectName}</span>
                          {requirement.bound.template ? (
                            <span className="rounded-full border border-border px-1.5 text-[10px] text-foreground-subtle">
                              {requirement.bound.template}
                            </span>
                          ) : null}
                          {requirement.bound.endpoint ? (
                            <span
                              className="truncate font-mono text-[10px] text-foreground-subtle"
                              title={requirement.bound.endpoint}
                            >
                              {requirement.bound.endpoint}
                            </span>
                          ) : null}
                          {requirement.reason ? (
                            <span className="inline-flex items-center gap-1 text-[10px] text-amber-600">
                              <TriangleAlert className="size-3" />
                              {requirement.reason}
                            </span>
                          ) : null}
                        </div>
                        {requirement.bindings && Object.keys(requirement.bindings).length ? (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {Object.entries(requirement.bindings)
                              .filter(([, value]) => value)
                              .map(([key, value]) => (
                                <span
                                  key={key}
                                  className="rounded border border-border/70 bg-background px-1.5 py-0.5 font-mono text-[10px] text-foreground-subtle"
                                >
                                  {key}={value}
                                </span>
                              ))}
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <div className="mt-2 space-y-2">
                        <p className="text-[11px] leading-relaxed text-foreground-subtle">
                          {requirement.reason}
                          {candidates.length
                            ? "。选一个已有项目，或让 Agent 新建一个。"
                            : "。先建一个提供该能力的项目，再回来生成计划。"}
                        </p>
                        {candidates.length ? (
                          <ChoiceDeck
                            label={`选择 ${labelOf(requirement.capability)} 提供方`}
                            columns={2}
                            size="sm"
                            value={requirement.bound?.projectId ?? ""}
                            onSelect={(id) => void bind(requirement.capability, id)}
                            options={candidates.map((candidate) => ({
                              id: candidate.projectId,
                              title: candidate.projectName,
                              meta: candidate.endpoint || candidate.template || "",
                              badge: candidate.healthy ? "可用" : "异常",
                              detail: candidate.note || (candidate.healthy ? "已发布服务" : candidate.state),
                              icon: <Boxes className="size-3.5" />,
                            }))}
                          />
                        ) : null}
                        <div className="flex flex-wrap gap-1.5">
                          <Button
                            size="sm"
                            variant={candidates.length ? "outline" : "default"}
                            onClick={() =>
                              ask(
                                `为本项目准备 ${labelOf(requirement.capability)}（能力 ${requirement.capability}）：先检查是否已有可用的提供方项目；没有就按 kkRepo 模板新建并部署，完成后发布服务（endpoint、storeId、projectKey 与 robot 凭据引用），再重新生成计划。`,
                              )
                            }
                          >
                            让 Agent 准备提供方
                          </Button>
                        </div>
                      </div>
                    )}

                    {expanded && candidates.length ? (
                      <div className="mt-2 rounded-xl border border-primary/25 bg-primary/[0.04] p-2.5">
                        <div className="mb-1.5 flex items-center gap-1.5">
                          <Link2 className="size-3.5 text-primary" />
                          <span className="text-[11px] text-foreground">换一个提供方</span>
                          <button
                            type="button"
                            className="ml-auto text-[10px] text-foreground-subtle hover:text-foreground"
                            onClick={() => setChoosing("")}
                          >
                            取消
                          </button>
                        </div>
                        <ChoiceDeck
                          label="候选提供方"
                          columns={2}
                          size="sm"
                          value={requirement.bound?.projectId ?? ""}
                          onSelect={(id) => void bind(requirement.capability, id)}
                          options={candidates.map((candidate) => ({
                            id: candidate.projectId,
                            title: candidate.projectName,
                            meta: candidate.endpoint || "",
                            detail: candidate.healthy ? "已发布服务" : candidate.state,
                            badge: candidate.projectId === requirement.bound?.projectId ? "当前" : undefined,
                            icon: candidate.projectId === requirement.bound?.projectId
                              ? <Check className="size-3.5" />
                              : <Boxes className="size-3.5" />,
                          }))}
                        />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        <div className="grid gap-3 lg:grid-cols-2">
          <div className="rounded-2xl border border-border bg-background">
            <div className="flex items-center gap-1.5 border-b border-border/70 px-4 py-2.5">
              <ArrowDownLeft className="size-3.5 text-foreground-subtle" />
              <Eyebrow>下游 · 谁依赖本项目</Eyebrow>
              <span className="ml-auto text-[10px] text-foreground-subtle">{view.downstream.length}</span>
            </div>
            {view.downstream.length === 0 ? (
              <p className="px-4 py-3 text-[11px] leading-relaxed text-foreground-subtle">
                还没有项目依赖本项目。解除或释放前不需要协调下游。
              </p>
            ) : (
              <ul className="divide-y divide-border/70">
                {view.downstream.map((edge) => (
                  <li key={edge.fromProjectId + edge.capability} className="flex items-center gap-2 px-4 py-2.5">
                    <Share2 className="size-3.5 shrink-0 text-foreground-subtle" />
                    <span className="min-w-0 flex-1 truncate text-xs text-foreground">{edge.fromProjectName}</span>
                    <span className="shrink-0 text-[10px] text-foreground-subtle">{labelOf(edge.capability)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-2xl border border-border bg-background">
            <div className="flex items-center gap-1.5 border-b border-border/70 px-4 py-2.5">
              <Boxes className="size-3.5 text-foreground-subtle" />
              <Eyebrow>我提供的服务</Eyebrow>
              <span className="ml-auto text-[10px] text-foreground-subtle">{view.services.length}</span>
            </div>
            {view.services.length ? (
              <ul className="divide-y divide-border/70">
                {view.services.map((service) => (
                  <li key={service.capability} className="px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs text-foreground">{service.title || labelOf(service.capability)}</span>
                      <StatusPill tone={service.state === "ready" ? "success" : "warning"} dot>
                        {service.state === "ready" ? "可用" : service.state}
                      </StatusPill>
                      <span className="text-[10px] text-foreground-subtle">{service.visibility}</span>
                    </div>
                    {service.endpoint ? (
                      <div className="mt-0.5 truncate font-mono text-[10px] text-foreground-subtle">{service.endpoint}</div>
                    ) : null}
                    <div className="mt-1 flex flex-wrap gap-1">
                      {(service.credentialKeys ?? []).map((key) => (
                        <span
                          key={key}
                          className="rounded border border-border/70 bg-surface px-1.5 py-0.5 text-[10px] text-foreground-subtle"
                        >
                          {key} · 保险箱
                        </span>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            ) : publishable ? (
              <div className="px-4 py-3">
                <Callout tone="info" title={`本项目可以对外提供${labelOf(publishable.capability)}`}>
                  发布需要 endpoint、仓库与只读凭据引用；这些由 Agent 从部署结果里取，不需要你填写。
                </Callout>
                <Button
                  className="mt-2"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    ask(
                      `把本项目的 ${labelOf(publishable.capability)} 发布给其它项目使用：从已部署资源里读取 endpoint、storeId/projectKey 与 robot 凭据引用，调用服务发布接口登记；不要把我填任何参数。`,
                    )
                  }
                >
                  让 Agent 发布
                </Button>
              </div>
            ) : (
              <p className="px-4 py-3 text-[11px] leading-relaxed text-foreground-subtle">
                当前模板不提供可共享的能力。
                {view.canProvide
                  .filter((capability) => !capability.available)
                  .map((capability) => capability.reason)
                  .filter(Boolean)
                  .slice(0, 1)
                  .map((reason) => ` ${reason}`)}
              </p>
            )}
          </div>
        </div>
      </div>
    </Section>
  );
}
