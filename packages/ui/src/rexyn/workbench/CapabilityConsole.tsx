import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import {
  ArrowLeftRight,
  Boxes,
  Cloud,
  Cpu,
  Database,
  Globe,
  KeyRound,
  Network,
  Package,
  Play,
  RefreshCw,
  Server,
  Sparkles,
  Split,
  Terminal,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { bridge, errorText } from "../bridge.js";
import { Notice } from "../ui.js";
import {
  Callout,
  ChoiceChips,
  ChoiceDeck,
  EmptyAsk,
  FactSheet,
  MetricStrip,
  PageHeader,
  Section,
  StatusPill,
} from "./cards.js";

/**
 * 能力台：同一个能力既能被计划调用，也能在这里单独使用。
 *
 * 零表单：能力与动作是点选，参数由 Agent 采集；这里不再提供一个 JSON 文本框
 * 让操作员背参数名。单独调用的产物进入「未归属」，必须显式收编才算有主。
 */

interface InventoryItem {
  id: string;
  kind: string;
  name?: string;
  region?: string;
  status?: string;
  assigned: boolean;
  ownership: { project?: string; env?: string; run?: string };
}

interface Environment {
  id: string;
  name: string;
}

const DESTRUCTIVE_ACTIONS = new Set(["buy", "release", "terminate"]);

const CAPABILITY_META: Record<string, { label: string; icon: ReactElement; hint: string }> = {
  compute: { label: "算力", icon: <Server className="size-3.5" />, hint: "报价 / 购买 / 启停 / 释放" },
  network: { label: "网络", icon: <Network className="size-3.5" />, hint: "VPC / 子网 / 安全组" },
  "load-balancer": { label: "负载均衡", icon: <Split className="size-3.5" />, hint: "监听 / 绑定 / 健康" },
  "object-storage": { label: "对象存储", icon: <Database className="size-3.5" />, hint: "桶 / 策略 / S3 探测" },
  identity: { label: "身份", icon: <KeyRound className="size-3.5" />, hint: "子账号 / 策略 / 密钥" },
  ssh: { label: "SSH", icon: <Terminal className="size-3.5" />, hint: "脚本 / 上传 / 探活" },
  http: { label: "HTTP", icon: <Globe className="size-3.5" />, hint: "可用性验证" },
  k8s: { label: "Kubernetes", icon: <Boxes className="size-3.5" />, hint: "apply / rollout / scale" },
  handover: { label: "交接", icon: <ArrowLeftRight className="size-3.5" />, hint: "记录交接事实" },
  artifact: { label: "制品", icon: <Package className="size-3.5" />, hint: "上传 / 同步" },
  "artifact-source": { label: "制品源", icon: <Package className="size-3.5" />, hint: "kkRepo / 三仓 / robot" },
  machine: { label: "机器", icon: <Cpu className="size-3.5" />, hint: "收编 / 探活" },
  manual: { label: "人工闸门", icon: <Cloud className="size-3.5" />, hint: "等待确认" },
};

const ACTION_HINTS: Record<string, string> = {
  quote: "询价",
  buy: "购买",
  adopt: "收编",
  list: "列出",
  release: "释放",
  start: "启动",
  stop: "停止",
  resize: "改规格",
  ensure: "确保存在",
  policy: "策略",
  key: "密钥",
  "check-s3": "S3 探测",
  preflight: "预检",
  provision: "创建",
  "issue-robot": "签发 robot",
  "revoke-robot": "撤销 robot",
  locks: "锁",
  run: "执行",
  upload: "上传",
  verify: "验证",
  probe: "探活",
  apply: "应用",
  scale: "扩缩",
  rollout: "滚动",
  listener: "监听",
  bind: "绑定",
  health: "健康",
  confirm: "确认",
  record: "记录",
  sync: "同步",
};

function capabilityLabel(name: string): string {
  return CAPABILITY_META[name]?.label ?? name;
}

function actionLabel(name: string): string {
  return ACTION_HINTS[name] ?? name;
}

function isSupported(channel: string | undefined): boolean {
  return channel === "native" || channel === "api";
}

export function CapabilityConsole(props: {
  projects: { id: string; name: string }[];
  onOpenExisting: () => void;
  onOpenVault: () => void;
  onAsk?: (prompt: string) => void;
}): ReactElement {
  const [capabilities, setCapabilities] = useState<string[]>([]);
  const [matrix, setMatrix] = useState<Record<string, Record<string, string>>>({});
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [selectedCapability, setSelectedCapability] = useState("");
  const [action, setAction] = useState("");
  const [result, setResult] = useState("");
  const [projectId, setProjectId] = useState(props.projects[0]?.id ?? "");
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [envId, setEnvId] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const reload = useCallback(async () => {
    setError("");
    try {
      const [capabilityPayload, inventoryPayload] = await Promise.all([
        bridge<{ capabilities: string[]; matrix: Record<string, Record<string, string>> }>("/api/v2/capabilities"),
        bridge<{ items: InventoryItem[] }>("/api/v2/inventory").catch(() => ({ items: [] })),
      ]);
      setCapabilities(capabilityPayload.capabilities ?? []);
      setMatrix(capabilityPayload.matrix ?? {});
      setItems(inventoryPayload.items ?? []);
      const first = capabilityPayload.capabilities?.[0];
      if (!selectedCapability && first) {
        setSelectedCapability(first);
        setAction(Object.keys(capabilityPayload.matrix?.[first] ?? {})[0] ?? "");
      }
    } catch (cause) {
      setError(errorText(cause));
    }
  }, [selectedCapability]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!projectId) {
      setEnvironments([]);
      setEnvId("");
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const payload = await bridge<{ environments: Environment[] }>(
          `/api/v2/projects/${encodeURIComponent(projectId)}/environments`,
        );
        if (!alive) return;
        setEnvironments(payload.environments ?? []);
        setEnvId(payload.environments?.[0]?.id ?? "");
      } catch {
        if (alive) setEnvironments([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [projectId]);

  const actions = useMemo(() => Object.keys(matrix[selectedCapability] ?? {}), [matrix, selectedCapability]);
  const unassigned = useMemo(() => items.filter((item) => !item.assigned), [items]);
  const projectName = props.projects.find((project) => project.id === projectId)?.name ?? "未选择项目";
  const envName = environments.find((env) => env.id === envId)?.name ?? "未选择环境";

  const invoke = useCallback(async () => {
    if (!selectedCapability || !action) return;
    setBusy("invoke");
    setError("");
    setResult("");
    try {
      const response = await bridge<{ result: unknown }>(
        `/api/v2/capabilities/${encodeURIComponent(selectedCapability)}/${encodeURIComponent(action)}`,
        "POST",
        {},
      );
      setResult(JSON.stringify(response.result, null, 2));
      await reload();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }, [action, reload, selectedCapability]);

  const adopt = useCallback(
    async (id: string) => {
      if (!projectId || !envId) {
        setError("先选择项目与环境，未归属资源才能收编");
        return;
      }
      setBusy("adopt:" + id);
      try {
        await bridge(`/api/v2/inventory/${encodeURIComponent(id)}/assign`, "POST", {
          projectId,
          environmentId: envId,
        });
        setNotice("资源已收编；现在它能回答自己属于哪个项目环境。");
        await reload();
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [envId, projectId, reload],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="账号与设备"
        title="资源池与未归属"
        description="云账号、机器与制品源是设备级事实；这里只做接入、独立调用与收编。项目内的资源在项目「能力」页看。"
        actions={
          <>
            <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => void reload()}>
              <RefreshCw className="size-3.5" /> 刷新
            </Button>
            <Button variant="outline" size="sm" onClick={props.onOpenExisting}>
              打开完整控制台
            </Button>
            <Button variant="ghost" size="sm" onClick={props.onOpenVault}>
              查看凭据
            </Button>
          </>
        }
      />

      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      <Section title="独立调用" description="选能力 → 选动作 → 执行；参数由 Agent 采集，不需要你背 JSON。">
        <ChoiceDeck
          label="选择能力"
          columns={4}
          size="sm"
          value={selectedCapability}
          onSelect={(id) => {
            setSelectedCapability(id);
            setAction(Object.keys(matrix[id] ?? {})[0] ?? "");
          }}
          options={capabilities.map((name) => ({
            id: name,
            title: capabilityLabel(name),
            meta: name,
            detail: CAPABILITY_META[name]?.hint,
            icon: CAPABILITY_META[name]?.icon,
          }))}
        />

        {actions.length ? (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] uppercase tracking-wide text-foreground-subtle">动作</span>
              {DESTRUCTIVE_ACTIONS.has(action) ? <StatusPill tone="danger">需要审批</StatusPill> : null}
            </div>
            <ChoiceChips
              label="选择动作"
              value={action}
              onSelect={setAction}
              options={actions.map((name) => ({
                id: name,
                label: `${actionLabel(name)} · ${name}`,
                hint: `通道 ${matrix[selectedCapability]?.[name] ?? "unknown"}`,
              }))}
            />
          </div>
        ) : null}

        <div className="rounded-xl border border-border bg-background p-3">
          <FactSheet
            columns={3}
            rows={[
              { label: "能力", value: selectedCapability || "—", mono: true },
              { label: "动作", value: action || "—", mono: true },
              {
                label: "通道",
                value: matrix[selectedCapability]?.[action] ?? "—",
                tone: isSupported(matrix[selectedCapability]?.[action]) ? "success" : "warning",
              },
            ]}
          />
          <p className="mt-2 text-[10px] leading-relaxed text-foreground-subtle">
            地域、实例、目标机器、桶名这类参数由 Agent 从上下文与 Discover 结果里取；这里不提供自由文本框。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            className="gap-1.5"
            disabled={busy === "invoke" || !selectedCapability || !action || DESTRUCTIVE_ACTIONS.has(action)}
            onClick={() => void invoke()}
            title={DESTRUCTIVE_ACTIONS.has(action) ? "购买与释放必须走计划与审批" : undefined}
          >
            <Play className="size-3.5" /> 直接执行
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            onClick={() =>
              props.onAsk?.(
                `用能力 ${selectedCapability}/${action} 执行一次：参数你自己从当前项目、云账号与机器清单里取；缺关键信息时用选项卡片问我，不要让我填表。执行前说明会影响什么。`,
              )
            }
          >
            <Sparkles className="size-3.5" /> 让 Agent 执行
          </Button>
          <span className="text-[10px] text-foreground-subtle">
            {DESTRUCTIVE_ACTIONS.has(action)
              ? "购买与释放不能直接执行；让 Agent 生成计划，走审批。"
              : "直接执行只用默认参数；需要补参数时走右边。"}
          </span>
        </div>

        {result ? (
          <pre className="max-h-64 overflow-auto rounded-xl border border-border bg-surface p-3 text-[11px] leading-relaxed text-foreground">
            {result}
          </pre>
        ) : null}
      </Section>

      <Section
        title="未归属产物"
        description="能力台单独创建的资源没有项目归属；选定项目与环境后可以收编。"
        actions={<StatusPill tone={unassigned.length ? "warning" : "neutral"}>{unassigned.length} 项</StatusPill>}
      >
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface/50 p-3">
          <span className="text-[10px] uppercase tracking-wide text-foreground-subtle">收编到</span>
          {props.projects.length > 1 ? (
            <ChoiceChips
              value={projectId}
              onSelect={setProjectId}
              options={props.projects.map((project) => ({ id: project.id, label: project.name }))}
            />
          ) : (
            <span className="text-[11px] text-foreground">{projectName}</span>
          )}
          <span className="text-foreground-subtle">/</span>
          {environments.length > 1 ? (
            <ChoiceChips
              value={envId}
              onSelect={setEnvId}
              options={environments.map((env) => ({ id: env.id, label: env.name }))}
            />
          ) : (
            <span className="text-[11px] text-foreground">{envName}</span>
          )}
        </div>

        {unassigned.length === 0 ? (
          <EmptyAsk
            icon={<Boxes className="size-4" />}
            title="没有未归属资源"
            description="所有资源都有项目与环境归属。独立调用产生的新资源会先出现在这里。"
          />
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {unassigned.map((item) => (
              <div key={item.id} className="flex flex-col gap-1.5 rounded-xl border border-border bg-background p-3">
                <div className="flex items-center gap-1.5">
                  <Boxes className="size-3.5 text-foreground-subtle" />
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{item.name || item.id}</span>
                  <StatusPill tone="warning">未归属</StatusPill>
                </div>
                <div className="font-mono text-[10px] text-foreground-subtle">{item.id}</div>
                <div className="text-[10px] text-foreground-subtle">
                  {item.kind} · {item.region || "—"} · {item.status || "—"}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-1 gap-1 self-start"
                  disabled={busy === "adopt:" + item.id || !projectId || !envId}
                  onClick={() => void adopt(item.id)}
                >
                  <Boxes className="size-3" /> 收编到 {envName}
                </Button>
              </div>
            ))}
          </div>
        )}
      </Section>

      <MetricStrip
        items={[
          { label: "能力", value: String(capabilities.length), hint: "已注册" },
          {
            label: "未归属",
            value: String(unassigned.length),
            hint: "等待收编",
            tone: unassigned.length ? "warning" : "neutral",
          },
          { label: "项目", value: String(props.projects.length), hint: "可收编目标" },
        ]}
      />

      {!capabilities.length ? (
        <Callout tone="warning" title="还没有读到能力矩阵">
          Bridge 可能未启动或版本过旧；先刷新一次。
        </Callout>
      ) : null}
    </div>
  );
}
