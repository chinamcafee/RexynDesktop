import { useCallback, useEffect, useRef, useState } from "react";
import { useRetirementText } from "../retirement/useRetirement.js";
import { Cloud, Link2, Loader2, RefreshCw, Server } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog.js";
import { bridge, errorText } from "../bridge.js";
import { ChoiceChips, FactSheet, StatusPill } from "./cards.js";

const path = "/api/v2/access/workspace/";
type Scope = { projectId: string; environmentId: string; deploymentId: string };

// 工作台与侧栏是两个独立的选择器。作用域来自当前项目，缺少唯一来源时只传核对意图。
export function useWorkspaceAsk(
  projectId: string | undefined,
  environments: { id: string; projectId: string }[],
  start?: (prompt: string, deploymentId?: string) => void,
) {
  const [scope, setScope] = useState<Scope>();
  const enabled = Boolean(start);
  const active = environments.filter((entry) => entry.projectId === projectId);
  const environmentId = active.length === 1 ? active[0]?.id : undefined;
  useEffect(() => {
    setScope(undefined);
    if (!projectId || !environmentId || !enabled) return;
    let current = true;
    void bridge<{ scopes?: { workspace?: Scope }[] }>("/api/v2/workspace/scopes")
      .then((result) => {
        if (!current) return;
        const matched = (result.scopes ?? []).filter(
          (item) => item?.workspace?.projectId === projectId,
        );
        const only = matched.length === 1 ? matched[0]?.workspace : undefined;
        if (only?.environmentId === environmentId && only.deploymentId) setScope(only);
      })
      .catch(() => {
        if (current) setScope(undefined);
      });
    return () => {
      current = false;
    };
  }, [projectId, environmentId, enabled]);
  return (prompt: string) => {
    if (!projectId || !start) return;
    const current =
      scope?.projectId === projectId && scope.environmentId === environmentId ? scope : undefined;
    const instruction = current
      ? `工作台项目 ${projectId}，环境 ${current.environmentId}，部署 ${current.deploymentId}。先用 rexyn_workspace_list 核对这三项，不一致时停止。`
      : `工作台项目 ${projectId}。先核对部署与环境，范围不明时询问用户，禁止在确认前操作资源。`;
    start(`${instruction}\n${prompt}`, current?.deploymentId);
  };
}

type Source = Scope & {
  name: string;
  provider: string;
  environment: string;
  linked: boolean;
  revision: string;
};
type Candidate = {
  machineId: string;
  revision?: string;
  vendor: string;
  region: string;
  identityId?: string;
  instanceId: string;
  host: string;
  port: number;
  state: string;
};
type Order = {
  planId: string;
  refusalCode?: string;
  refusalRequestId?: string;
  identityId: string;
  region: string;
  state: string;
  instances?: string[];
};
const states: Record<string, string> = {
  linked: "已关联",
  eligible: "可关联",
  scope_conflict: "归属冲突",
  identity_mismatch: "身份待核对",
  inactive: "未运行",
  missing: "云端未找到",
  address_changed: "地址已变化",
  unknown: "待核实",
};
function Busy({ text }: { text: string }) {
  return (
    <div role="status" className="flex items-center gap-2 py-2 text-ui-sm text-foreground-subtle">
      <Loader2 className="size-3.5 motion-safe:animate-spin" />
      {text}
    </div>
  );
}
function Conflict({ reason, retry }: { reason: string; retry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-2 rounded-lg bg-destructive-surface p-3 text-ui-sm text-destructive-surface-foreground"
    >
      <span className="min-w-0 flex-1 break-words">{reason}</span>
      <Button size="sm" variant="outline" onClick={retry}>
        <RefreshCw className="size-3.5" />
        重新核对
      </Button>
    </div>
  );
}

export function PendingDeployments({
  refresh,
  projects,
}: {
  refresh: () => Promise<void>;
  projects: unknown[];
}) {
  const [items, setItems] = useState<Source[]>([]);
  const [target, setTarget] = useState<Source>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const stamp = useRef({ generation: 0 }).current;
  const writing = useRef(false);
  const load = useCallback(async () => {
    const request = ++stamp.generation;
    setError("");
    setLoading(true);
    setTarget(undefined);
    try {
      const result = await bridge<{ deployments?: Source[] }>(path + "deployments");
      if (request === stamp.generation)
        setItems(
          (result.deployments ?? []).filter(
            (item) => !item.linked && item.deploymentId && item.revision,
          ),
        );
    } catch (e) {
      if (request === stamp.generation) setError(errorText(e));
    } finally {
      if (request === stamp.generation) setLoading(false);
    }
  }, [stamp]);
  useEffect(() => {
    void load();
    return () => {
      stamp.generation++;
    };
  }, [load, projects, stamp]);
  const link = async (item: Source) => {
    if (writing.current) return;
    writing.current = true;
    setSaving(true);
    setError("");
    try {
      const result = await bridge<{ workspace: Scope }>(path + "link", "POST", {
        deploymentId: item.deploymentId,
        revision: item.revision,
        confirm: true,
      });
      if (
        result.workspace?.deploymentId !== item.deploymentId ||
        !result.workspace?.projectId ||
        !result.workspace.environmentId
      )
        throw Error("接入回执不完整，请刷新原项目");
      setTarget(undefined);
      setItems((old) => old.filter((v) => v.deploymentId !== item.deploymentId));
      await refresh();
    } catch (e) {
      setTarget(undefined);
      setError(errorText(e));
    } finally {
      writing.current = false;
      setSaving(false);
    }
  };
  if (loading) return <Busy text="正在核对本机部署…" />;
  if (error) return <Conflict reason={error} retry={() => void load()} />;
  if (!items.length) return null;
  return (
    <div className="mb-4 space-y-2" aria-label="待接入部署">
      <div className="flex items-center gap-2 text-ui-sm font-medium text-foreground">
        待接入部署<StatusPill tone="warning">{items.length}</StatusPill>
      </div>
      {items.map((item) => (
        <div
          key={item.deploymentId}
          className="flex flex-wrap items-center gap-3 rounded-xl border border-card-border bg-card p-3"
        >
          <Cloud className="size-4 text-foreground-subtle" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-ui-base font-medium break-all">
              {item.name}
              <StatusPill>{item.environment}</StatusPill>
            </div>
            <div className="mt-1 text-ui-sm text-foreground-subtle break-all">
              {item.provider || "未设置云厂商"} · {item.deploymentId}
            </div>
          </div>
          <Button size="sm" variant="outline" disabled={saving} onClick={() => setTarget(item)}>
            <Link2 className="size-3.5" />
            接入工作台
          </Button>
        </div>
      ))}
      <Dialog
        open={Boolean(target)}
        onOpenChange={(open) => {
          if (!open && !saving) setTarget(undefined);
        }}
      >
        {target ? (
          <DialogContent
            className="max-h-[86vh] w-[calc(100%-2rem)] max-w-md overflow-y-auto"
            showCloseButton={!saving}
          >
            <DialogHeader>
              <DialogTitle>接入现有部署</DialogTitle>
              <DialogDescription>
                保留原会话、凭据与云资源。本次只在工作台关联项目和环境，机器归属另行确认。
              </DialogDescription>
            </DialogHeader>
            <FactSheet
              rows={[
                { label: "项目", value: target.name },
                { label: "目标环境", value: target.environment },
                { label: "云厂商", value: target.provider || "未设置" },
                { label: "部署编号", value: target.deploymentId, mono: true },
              ]}
            />
            <DialogFooter>
              <Button variant="outline" disabled={saving} onClick={() => setTarget(undefined)}>
                取消
              </Button>
              <Button disabled={saving} onClick={() => void link(target)}>
                {saving ? "接入中…" : "确认接入"}
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  );
}

type LinkProps = {
  projectId: string;
  projectName: string;
  environments: { id: string; name: string }[];
  refresh: () => Promise<void>;
};
export function ProjectMachineLink(props: LinkProps) {
  const t = useRetirementText();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [current, setCurrent] = useState("");
  const [scope, setScope] = useState<Scope>();
  const [items, setItems] = useState<Candidate[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Candidate>();
  const seq = useRef(0);
  const lock = useRef(false);
  const env = props.environments.find((x) => x.id === current);
  const read = useCallback(
    async (id: string) => {
      const generation = ++seq.current;
      setCurrent(id);
      setSelected(undefined);
      setScope(undefined);
      setOrders([]);
      setItems([]);
      setError("");
      if (!id) return;
      setLoading(true);
      try {
        const q =
          "?" + new URLSearchParams({ projectId: props.projectId, environmentId: id }).toString();
        const [result, receipts] = await Promise.all([
          bridge<{ workspace: Scope; machines: Candidate[] }>(path + "machines" + q),
          bridge<{ orders?: Order[] }>("/api/v2/workspace/orders" + q),
        ]);
        if (generation !== seq.current) return;
        if (
          !result?.workspace?.deploymentId ||
          result.workspace.projectId !== props.projectId ||
          result.workspace.environmentId !== id ||
          !Array.isArray(result.machines)
        )
          throw Error("环境与机器回执不一致");
        setScope(result.workspace);
        setItems(result.machines);
        setOrders(receipts.orders ?? []);
      } catch (e) {
        if (generation === seq.current) setError(errorText(e));
      } finally {
        if (generation === seq.current) setLoading(false);
      }
    },
    [props.projectId],
  );
  const toggle = (next: boolean) => {
    if (lock.current) return;
    setOpen(next);
    if (next) void read(props.environments.length === 1 ? (props.environments[0]?.id ?? "") : "");
    else {
      seq.current++;
      setLoading(false);
    }
  };
  const confirm = async () => {
    if (
      !selected?.revision ||
      !scope ||
      scope.environmentId !== env?.id ||
      scope.projectId !== props.projectId ||
      lock.current
    )
      return;
    lock.current = true;
    setSaving(true);
    try {
      const response = await bridge<{ workspace: Scope; machine: Candidate }>(
        path + "claim",
        "POST",
        {
          projectId: scope.projectId,
          environmentId: env.id,
          machineId: selected.machineId,
          revision: selected.revision,
          confirm: true,
        },
      );
      if (
        response.workspace?.projectId !== scope.projectId ||
        response.workspace?.environmentId !== env.id ||
        response.machine?.machineId !== selected.machineId ||
        response.machine?.state !== "linked"
      )
        throw Error("关联回执待核对，请刷新原环境");
      setOpen(false);
      await props.refresh();
    } catch (e) {
      setSelected(undefined);
      setError(errorText(e));
    } finally {
      lock.current = false;
      setSaving(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={toggle}>
      <Button size="sm" variant="outline" onClick={() => toggle(true)}>
        <Link2 className="size-3.5" />
        关联机器
      </Button>
      <DialogContent
        className="max-h-[86vh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto"
        showCloseButton={!saving}
      >
        <DialogHeader>
          <DialogTitle>{selected ? "确认机器归属" : "关联已登记机器"}</DialogTitle>
          <DialogDescription>
            {selected
              ? "只更新本机资源归属。不会购买、重装、改网或连接 SSH。"
              : props.projectName + " · " + (env?.name ?? "选择环境")}
          </DialogDescription>
        </DialogHeader>
        {selected ? (
          <FactSheet
            rows={[
              { label: "部署项目", value: props.projectName },
              { label: "环境", value: env?.name ?? "已变化" },
              { label: "云身份", value: selected.identityId ?? "未确认" },
              { label: "地域", value: selected.region },
              { label: "实例", value: selected.instanceId, mono: true },
              { label: "SSH 目标", value: selected.host + ":" + selected.port, mono: true },
            ]}
          />
        ) : (
          <>
            {props.environments.length > 1 ? (
              <ChoiceChips
                label="选择目标环境"
                options={props.environments.map((v) => ({ id: v.id, label: v.name }))}
                value={current}
                onSelect={(id) => void read(id)}
              />
            ) : null}
            {!props.environments.length ? (
              <span className="text-ui-sm text-foreground-subtle">请先接入部署项目和环境</span>
            ) : null}
            {error ? (
              <Conflict reason={error} retry={() => void read(current)} />
            ) : loading ? (
              <Busy text="正在核对云端实例和订单…" />
            ) : scope ? (
              <div className="space-y-3">
                {orders.length ? (
                  <details
                    className="rounded-lg bg-surface px-3 py-2 text-ui-sm"
                    open={orders.some((o) => o.state !== "registered" && o.state !== "released")}
                  >
                    <summary className="cursor-pointer font-medium">
                      采购回执 · {orders.length}
                    </summary>
                    {orders.map((o) => (
                      <div key={o.planId} className="mt-2 space-y-1 break-all">
                        <span className="text-foreground-subtle">
                          {o.identityId} · {o.region} · {o.planId}
                        </span>
                        <div>
                          {o.state === "released"
                            ? t("releasedOrder")
                            : o.state === "declined"
                              ? t("declinedOrder")
                              : o.state === "registered"
                                ? "登记完成"
                                : o.state === "received"
                                  ? "已收到实例，核对机器登记"
                                  : "订单待核对，请勿重复购买"}{" "}
                          {o.instances?.length ? " · " + o.instances.join("、") : null}
                          {o.refusalCode && (
                            <p className="mt-1 break-all font-mono text-ui-sm text-foreground-subtle">
                              {o.refusalCode} · {o.refusalRequestId}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </details>
                ) : null}
                {!items.length ? (
                  <p className="py-4 text-center text-ui-sm text-foreground-subtle">
                    本环境暂无匹配的机器登记
                  </p>
                ) : null}
                {items.map((item) => (
                  <div
                    key={item.machineId}
                    className="flex flex-wrap items-center gap-3 rounded-xl border border-card-border p-3"
                  >
                    <Server className="size-4 text-foreground-subtle" />
                    <div className="min-w-0 flex-1 text-ui-sm break-all">
                      <strong className="font-medium">{item.instanceId}</strong>
                      <div className="text-foreground-subtle">
                        {item.host}:{item.port}
                      </div>
                      <div className="text-foreground-subtle">
                        {item.identityId || item.vendor} · {item.region}
                      </div>
                    </div>
                    {item.state === "eligible" && item.identityId && item.revision ? (
                      <Button variant="outline" size="sm" onClick={() => setSelected(item)}>
                        核对归属
                      </Button>
                    ) : (
                      <StatusPill tone={item.state === "linked" ? "success" : "warning"}>
                        {states[item.state] ?? "待核实"}
                      </StatusPill>
                    )}
                  </div>
                ))}
              </div>
            ) : null}
          </>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={saving}
            onClick={() => (selected ? setSelected(undefined) : toggle(false))}
          >
            {selected ? "返回列表" : "关闭"}
          </Button>
          {selected ? (
            <Button disabled={saving || !env} onClick={() => void confirm()}>
              {saving ? "关联中…" : "确认关联"}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
