import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { Cpu, HardDrive, Radar, RefreshCw, Server, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText, formatTime } from "./bridge.js";
import { Notice, Panel } from "./ui.js";
import {
  Callout,
  EmptyAsk,
  FactSheet,
  MetricStrip,
  PageHeader,
  Section,
  StatusPill,
  type Tone,
} from "./workbench/cards.js";

/**
 * 机器（第 3 层）。
 *
 * 一台机器 = host + user + 一种认证方式。这里不提供"登记表"：
 * - 云上的机器由「接管云」收编，实例 ID 与地址自动带入；
 * - 非云机器由 Agent 在对话里接入（它自己探测 OS、用户与认证方式）；
 * - 人只做两件事：看一眼事实，点一下探活。
 */

interface MachineTarget {
  id: string;
  name: string;
  source: string;
  vendor_id?: string;
  region?: string;
  instance_id?: string;
  host: string;
  port: number;
  user: string;
  auth_kind: string;
  key_path?: string;
  status: string;
  project_id?: string;
  environment_id?: string;
  role?: string;
  last_probe_at?: string;
  last_error?: string;
  facts?: Record<string, string>;
}

interface Check {
  name: string;
  status: string;
  detail: string;
  next_step?: string;
}

interface Readiness {
  target_id: string;
  ok: boolean;
  checks: Check[];
  facts?: Record<string, string>;
}

function toneOf(status: string): Tone {
  if (["READY", "REACHABLE", "PASS"].includes(status)) return "success";
  if (["UNREACHABLE", "FAIL"].includes(status)) return "danger";
  if (["WARN", "PENDING"].includes(status)) return "warning";
  return "neutral";
}

function statusLabel(status: string): string {
  if (status === "READY" || status === "REACHABLE") return "可达";
  if (status === "UNREACHABLE") return "不可达";
  return status;
}

export function RexynMachinesPanel(props: { onAsk?: (prompt: string) => void } = {}): ReactElement {
  const [machines, setMachines] = useState<MachineTarget[]>([]);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    try {
      const payload = await bridge<{ machines: MachineTarget[] }>("/api/machines");
      setMachines(payload.machines || []);
      setError("");
    } catch (cause) {
      setError(errorText(cause));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function probe(id: string): Promise<void> {
    setBusy(id);
    setError("");
    setNotice("");
    try {
      const payload = await bridge<{ readiness: Readiness; error?: { reason?: string } }>("/api/machines/probe", "POST", {
        id,
      });
      setReadiness(payload.readiness);
      setSelected(id);
      setNotice(payload.readiness.ok ? "SSH 可达，机器已就绪。" : "探活未通过，请查看检查项。");
      await refresh();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function remove(id: string): Promise<void> {
    if (!window.confirm("从控制面移除这台机器？不会影响服务器本身。")) return;
    setBusy(id);
    try {
      await bridge(`/api/machines?id=${encodeURIComponent(id)}`, "DELETE");
      if (selected === id) {
        setSelected("");
        setReadiness(null);
      }
      await refresh();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  const reachable = useMemo(() => machines.filter((machine) => machine.status === "READY").length, [machines]);
  const withOwnership = useMemo(() => machines.filter((machine) => machine.project_id).length, [machines]);

  // 以云为单位聚合：不同云的机器不混排，因为登录凭据、地域与计费都按云隔离。
  // 无 vendor_id 的是 Agent 手工接入的主机，单独成组放最后。
  const machineGroups = useMemo(() => {
    const byVendor = new Map<string, MachineTarget[]>();
    for (const machine of machines) {
      const key = machine.vendor_id?.trim() || "local";
      const list = byVendor.get(key) ?? [];
      list.push(machine);
      byVendor.set(key, list);
    }
    const vendorOrder = [...byVendor.keys()]
      .filter((key) => key !== "local")
      .sort((a, b) => a.localeCompare(b));
    if (byVendor.has("local")) vendorOrder.push("local");
    return vendorOrder.map((key) => ({
      key,
      label: key === "local" ? "手工接入" : key,
      hint:
        key === "local"
          ? "由 Agent 直接接入的主机，不绑定任何云；登录凭据由你提供。"
          : `凭证、地域与计费都归属 ${key}；接入新机器请到「云账号」里对应云的专属区域。`,
      machines: byVendor.get(key) ?? [],
    }));
  }, [machines]);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="机器"
        title="SSH 目标"
        description="后续部署只认这张表：能 SSH、能 sudo，就能装任何东西。地址与登录方式由系统采集。"
        actions={
          <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => void refresh()}>
            <RefreshCw className="size-3.5" /> 刷新
          </Button>
        }
      />

      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      {machines.length === 0 ? (
        <EmptyAsk
          icon={<Server className="size-4" />}
          title="还没有可用的机器"
          description="从云上收编一台已有实例，或让 Agent 接入一台你能 SSH 的主机（它会自己探测系统、用户与认证方式）。"
          action={
            <Button
              size="sm"
              onClick={() =>
                props.onAsk?.("接入一台已有机器：告诉我需要什么信息，然后探测可达性、识别系统与登录方式，登记为 SSH 目标。")
              }
            >
              让 Agent 接入
            </Button>
          }
        />
      ) : (
        <>
          <MetricStrip
            items={[
              { label: "机器", value: String(machines.length), hint: "已登记" },
              { label: "可达", value: `${reachable}/${machines.length}`, hint: "最近一次探活", tone: reachable === machines.length ? "success" : "warning" },
              { label: "已归属", value: `${withOwnership}/${machines.length}`, hint: "挂到项目/环境" },
            ]}
          />

          {machineGroups.map((group) => (
          <Section
            key={group.key}
            title={group.label}
            description={`${group.hint} 点卡片查看探活结果，探活不会改动服务器。`}
            actions={
              <span className="rounded-full border border-border bg-background px-1.5 py-0.5 text-[10px] text-foreground-subtle">
                {group.machines.length} 台
              </span>
            }
          >
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {machines.map((machine) => (
                <div
                  key={machine.id}
                  className={cn(
                    "flex flex-col gap-2 rounded-xl border p-3 transition-colors",
                    selected === machine.id ? "border-primary/50 bg-primary/[0.04]" : "border-border bg-background",
                  )}
                >
                  <div className="flex items-start gap-2">
                    <div className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-foreground-subtle">
                      <Server className="size-3.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-foreground">{machine.name}</span>
                        <StatusPill tone={toneOf(machine.status)} dot className="ml-auto">
                          {statusLabel(machine.status)}
                        </StatusPill>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[10px] text-foreground-subtle">
                        {machine.host}:{machine.port} · {machine.user} · {machine.auth_kind}
                      </div>
                    </div>
                  </div>

                  <FactSheet
                    columns={2}
                    rows={[
                      {
                        label: "规格",
                        value: machine.facts?.cpu ? `${machine.facts.cpu}C / ${machine.facts.mem_mb}MB` : "未探测",
                        hint: machine.facts?.os,
                      },
                      { label: "来源", value: machine.source, hint: machine.vendor_id ? `${machine.vendor_id}/${machine.region}` : undefined },
                      {
                        label: "归属",
                        value: machine.project_id ? `${machine.project_id}${machine.environment_id ? ` / ${machine.environment_id}` : ""}` : "未归属",
                        tone: machine.project_id ? undefined : "warning",
                      },
                      { label: "最近探活", value: formatTime(machine.last_probe_at) },
                    ]}
                  />

                  {machine.last_error ? (
                    <p className="line-clamp-2 text-[10px] leading-relaxed text-destructive" title={machine.last_error}>
                      {machine.last_error}
                    </p>
                  ) : null}

                  <div className="mt-auto flex items-center gap-1">
                    <Button variant="outline" size="sm" className="gap-1" onClick={() => void probe(machine.id)} disabled={busy === machine.id}>
                      <Radar className={cn("size-3", busy === machine.id && "animate-pulse")} /> 探活
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="ml-auto gap-1 text-foreground-subtle"
                      onClick={() => void remove(machine.id)}
                      disabled={busy === machine.id}
                    >
                      <Trash2 className="size-3" /> 移除
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </Section>
          ))}
        </>
      )}

      {readiness ? (
        <Panel
          title="探活结果"
          description={readiness.ok ? "SSH、sudo 与基础容量都符合部署要求。" : "有检查项未通过，修复后再部署。"}
          actions={<StatusPill tone={readiness.ok ? "success" : "danger"} dot>{readiness.ok ? "就绪" : "未通过"}</StatusPill>}
        >
          <div className="grid gap-1.5 sm:grid-cols-2">
            {readiness.checks.map((check) => (
              <div key={check.name} className="flex items-start gap-2 rounded-xl border border-border bg-background px-3 py-2">
                {check.status === "PASS" ? (
                  <Cpu className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
                ) : (
                  <HardDrive className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-medium text-foreground">{check.name}</span>
                    <StatusPill tone={toneOf(check.status)} className="ml-auto">
                      {check.status}
                    </StatusPill>
                  </div>
                  <div className="mt-0.5 break-words text-[10px] leading-relaxed text-foreground-subtle">{check.detail}</div>
                  {check.next_step ? <div className="mt-0.5 text-[10px] text-amber-600">{check.next_step}</div> : null}
                </div>
              </div>
            ))}
          </div>
          {readiness.facts ? (
            <Callout tone="info" className="mt-3">
              {Object.entries(readiness.facts)
                .slice(0, 6)
                .map(([key, value]) => `${key}=${value}`)
                .join(" · ")}
            </Callout>
          ) : null}
        </Panel>
      ) : null}

      
    </div>
  );
}
