import { useAccessNavigation } from "@/rexyn/access/rexynAccessStore.js";
import { useCallback, useEffect, useState, type ReactElement } from "react";
import {
  Boxes,
  CloudCog,
  Database,
  KeyRound,
  Network,
  RefreshCw,
  Rocket,
  Server,
  Share2,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText } from "../bridge.js";
import { Notice } from "../ui.js";
import { ProjectMachineLink } from "./WorkspaceLinks.js";
import { sshBadge, useProbeClock, type MachineTarget } from "../machineStatus.js";
import { MachineDiagnosis } from "../MachineDiagnosis.js";
import {
  Callout,
  EmptyAsk,
  FactSheet,
  Section,
  StatusPill,
  type Tone,
} from "./cards.js";

/**
 * 项目资源面板：一个项目"拥有的一套 RexynOps"的明细。
 *
 * 仪表盘回答"健康吗、花多少、该做什么"；这里回答"具体是哪些资源"。
 * 它不复制账号与机器：云账号、机器池是设备级事实，这里只按归属过滤，
 * 并把"共享进来"的资源单独标出来。所有权永远只有一个项目。
 */

interface ProjectResource {
  id: string;
  projectId: string;
  environmentId: string;
  kind: string;
  provider?: string;
  region?: string;
  externalId?: string;
  accountId?: string;
  state: string;
  costCents?: number;
  spec?: Record<string, unknown>;
}

interface ProjectMachine extends MachineTarget {
  role?: string;
}

interface CapabilityView {
  project: { id: string; name: string; kind?: string; template?: string };
  environments: { id: string; name: string; profile: string }[];
  resources: ProjectResource[];
  shared: ProjectResource[];
  machines: ProjectMachine[];
  grants: { resourceId: string; projectId: string; mode: string }[];
  summary: {
    resources: number;
    shared: number;
    machines: number;
    environments: number;
    monthlyCents: number;
  };
}

const KIND_LABEL: Record<string, string> = {
  compute: "算力",
  network: "网络",
  lb: "负载均衡",
  bucket: "对象存储",
  identity: "身份",
  registry: "制品源",
  machine: "机器",
};

const KIND_ICON: Record<string, ReactElement> = {
  compute: <Server className="size-3.5" />,
  network: <Network className="size-3.5" />,
  lb: <Share2 className="size-3.5" />,
  bucket: <Database className="size-3.5" />,
  identity: <KeyRound className="size-3.5" />,
  registry: <Boxes className="size-3.5" />,
};

function stateTone(state: string): Tone {
  if (["ready", "running", "active"].includes(state)) return "success";
  if (["failed", "error"].includes(state)) return "danger";
  if (["planned", "pending"].includes(state)) return "warning";
  return "neutral";
}

export function ProjectCapabilitiesPanel(props: {
  projectId: string;
  projectName: string;
  onAsk?: (prompt: string) => void;
  onOpenWizard?: () => void;
}): ReactElement {
  const now = useProbeClock();
  const [view, setView] = useState<CapabilityView | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setBusy("load");
    setError("");
    try {
      const payload = await bridge<CapabilityView>(
        `/api/v2/projects/${encodeURIComponent(props.projectId)}/capabilities`,
      );
      if (payload?.project?.id !== props.projectId || !payload.summary) throw Error("本项目资源清单不完整，请刷新");
      setView({ ...payload, environments: payload.environments ?? [], resources: payload.resources ?? [],
        shared: payload.shared ?? [], machines: payload.machines ?? [], grants: payload.grants ?? [] });
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }, [props.projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const ask = (prompt: string): void =>
    props.onAsk?.(`在部署项目「${props.projectName}」（${props.projectId}）中：${prompt}`);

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

  if (!view) {
    return <div className="py-10 text-center text-xs text-foreground-subtle">正在读取本项目的能力与资源…</div>;
  }

  return (
    <div className="space-y-5">
      <Section
        title="本项目拥有"
        description="每一行都带着本项目的归属；云账号与机器池仍是设备级的一份事实。"
        actions={
          <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => void load()} disabled={busy === "load"}>
            <RefreshCw className={cn("size-3.5", busy === "load" && "animate-spin")} /> 刷新
          </Button>
        }
      >
        {view.resources.length === 0 ? (
          <EmptyAsk
            icon={<CloudCog className="size-4" />}
            title="这个项目还没有资源"
            description="让 Agent 从账号池接入，或按模板采购。资源会自动带上项目与环境归属。"
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button size="sm" onClick={() => ask("从账号池接入一套最小资源（VPC/安全组/机器），先给方案与成本，等我审批。")}>
                  从账号池接入
                </Button>
                <Button size="sm" variant="outline" onClick={() => props.onOpenWizard?.()}>
                  评估并部署
                </Button>
              </div>
            }
          />
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {view.resources.map((resource) => (
              <div key={resource.id} className="flex flex-col gap-1 rounded-xl border border-border bg-background p-3">
                <div className="flex items-center gap-1.5">
                  <span className="text-foreground-subtle">{KIND_ICON[resource.kind] ?? <Boxes className="size-3.5" />}</span>
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                    {KIND_LABEL[resource.kind] ?? resource.kind}
                  </span>
                  <StatusPill tone={stateTone(resource.state)} dot>
                    {resource.state}
                  </StatusPill>
                </div>
                <div className="truncate font-mono text-[10px] text-foreground-subtle" title={resource.externalId}>
                  {resource.externalId || resource.id}
                </div>
                <div className="text-[10px] text-foreground-subtle">
                  {[resource.provider, resource.region, resource.accountId].filter(Boolean).join(" · ") || "—"}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => useAccessNavigation.getState().navigate?.({
                    projectId: props.projectId, environmentId: resource.environmentId, resourceId: resource.id, source: "capability",
                  })}
                >
                  关联访问
                </Button>
              </div>
            ))}
          </div>
        )}
      </Section>

      {view.shared.length ? (
        <Section title="共享进来" description="所有权仍在原项目；这里只能读取或 attach，不能改配置或释放。">
          <div className="grid gap-2 sm:grid-cols-2">
            {view.shared.map((resource) => (
              <div key={resource.id} className="flex items-center gap-2 rounded-xl border border-dashed border-border bg-surface/40 p-3">
                <Share2 className="size-3.5 shrink-0 text-foreground-subtle" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs text-foreground">
                    {KIND_LABEL[resource.kind] ?? resource.kind} · {resource.externalId || resource.id}
                  </div>
                  <div className="text-[10px] text-foreground-subtle">来自项目 {resource.projectId}</div>
                </div>
                <StatusPill tone="neutral">只读</StatusPill>
              </div>
            ))}
          </div>
        </Section>
      ) : null}

      <Section
        title="机器"
        description="只显示归属到本项目的 SSH 目标；机器池里的其它机器在「账号与设备」里。"
        actions={
          <div className="flex flex-wrap gap-2">
            <ProjectMachineLink projectId={props.projectId} projectName={props.projectName} environments={view.environments} refresh={load}/>
            <Button variant="outline" size="sm" onClick={() => ask("为本项目接入新机器，核对身份、环境和已有资源，先给出方案。")}>让 Agent 接入</Button>
          </div>
        }
      >
        {view.machines.length === 0 ? (
          <Callout tone="info" title="还没有机器">
            机器是设备级资源；接入一次，然后把它分配给本项目即可。测试机器不必单独采购。
          </Callout>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {view.machines.map((machine) => (
              <div key={machine.id} className="rounded-xl border border-border bg-background p-3">
                <div className="flex items-center gap-1.5">
                  <Server className="size-3.5 text-foreground-subtle" />
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{machine.name}</span>
                  <StatusPill tone={sshBadge(machine, now).tone} dot>
                    {sshBadge(machine, now).label}
                  </StatusPill>
                </div>
                <div className="mt-0.5 truncate font-mono text-[10px] text-foreground-subtle">
                  {machine.host} · {machine.user}
                </div>
                {machine.role ? <div className="text-[10px] text-foreground-subtle">{machine.role}</div> : null}
                <MachineDiagnosis machine={machine} refresh={load} />
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="部署" description="项目模板决定首选形态；实际部署仍由评估器与计划决定。">
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="flex items-center gap-3 rounded-xl border border-border bg-background p-3">
            <div className="flex size-8 items-center justify-center rounded-lg bg-surface text-foreground-subtle">
              <Rocket className="size-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-foreground">
                {view.project.template === "kkrepo" ? "kkRepo 制品源" : view.project.template === "k3s" ? "K3s 集群" : "应用部署"}
              </div>
              <div className="text-[10px] text-foreground-subtle">
                {view.environments.map((env) => env.name).join(" / ") || "还没有环境"}
              </div>
            </div>
            <Button size="sm" variant="outline" onClick={() => props.onOpenWizard?.()}>
              打开向导
            </Button>
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-border bg-background p-3">
            <div className="flex size-8 items-center justify-center rounded-lg bg-surface text-foreground-subtle">
              <Share2 className="size-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-foreground">共享与归属</div>
              <div className="text-[10px] text-foreground-subtle">
                {view.summary.shared ? `${view.summary.shared} 项资源从其它项目共享` : "当前没有跨项目共享"}
              </div>
            </div>
            <Button size="sm" variant="ghost" onClick={() => ask("检查本项目与其它项目的资源共享关系，列出应该收回或应该申请的授权。")}>
              检查
            </Button>
          </div>
        </div>
      </Section>

      <FactSheet
        columns={3}
        rows={[
          { label: "项目类型", value: view.project.kind === "scratch" ? "独立会话（scratch）" : "部署项目（standard）" },
          { label: "模板", value: view.project.template || "blank", mono: true },
          { label: "环境", value: view.environments.map((env) => `${env.name} · ${env.profile}`).join("，") || "—" },
        ]}
      />
    </div>
  );
}
