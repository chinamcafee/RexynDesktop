import { useCallback, useEffect, useState, type ReactElement } from "react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText, formatTime } from "./bridge.js";
import { Empty, Field, Notice, Panel, TABLE_CELL, TABLE_HEAD } from "./ui.js";

/**
 * 机器（第 3 层）。
 *
 * 这一层没有云：一台机器就是一个 host、一个 user、一种认证方式。来源
 * （购买 / 接管 / 手工登记）只是审计信息，不影响行为。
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

const inputClass =
  "w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-primary/60";

const STATUS_TONE: Record<string, string> = {
  REACHABLE: "border-emerald-500/40 bg-emerald-500/10 text-emerald-600",
  UNREACHABLE: "border-destructive/40 bg-destructive/10 text-destructive",
};

function badge(label: string, tone?: string): ReactElement {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium",
        tone ? STATUS_TONE[tone] : "border-border bg-background text-foreground-subtle",
      )}
    >
      {label}
    </span>
  );
}

export function RexynMachinesPanel(): ReactElement {
  const [machines, setMachines] = useState<MachineTarget[]>([]);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({
    name: "",
    host: "",
    port: 22,
    user: "ubuntu",
    auth_kind: "KEY",
    key_path: "",
    password: "",
  });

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

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function register() {
    setBusy("register");
    setError("");
    setNotice("");
    try {
      await bridge("/api/machines", "POST", {
        name: form.name.trim(),
        host: form.host.trim(),
        port: Number(form.port) || 22,
        user: form.user.trim(),
        auth_kind: form.auth_kind,
        key_path: form.key_path.trim(),
        password: form.password,
      });
      setNotice("机器已登记。下一步点「探活」确认 SSH 与 sudo。");
      setForm({ ...form, name: "", host: "", key_path: "", password: "" });
      await refresh();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function probe(id: string) {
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

  async function remove(id: string) {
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

  return (
    <div className="flex flex-col gap-3">
      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      <Panel
        title="机器清单"
        description="所有后续部署都只认这张表：能 SSH 且能 sudo，就能装任何东西。"
        actions={
          <Button variant="ghost" size="sm" onClick={() => void refresh()}>
            刷新
          </Button>
        }
      >
        {machines.length === 0 ? (
          <Empty>还没有机器。到「接管云」页接管已有实例，或在下方手工登记一台。</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>名称</th>
                  <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>地址</th>
                  <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>来源</th>
                  <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>规格</th>
                  <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>状态</th>
                  <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>最近探活</th>
                  <th className={cn(TABLE_HEAD, "px-2 py-1.5")}></th>
                </tr>
              </thead>
              <tbody>
                {machines.map((machine) => (
                  <tr key={machine.id} className={cn(selected === machine.id && "bg-selected/40")}>
                    <td className={cn(TABLE_CELL, "px-2 py-1.5")}>
                      <div className="font-medium">{machine.name}</div>
                      <div className="text-[11px] text-foreground-subtle">{machine.id}</div>
                    </td>
                    <td className={cn(TABLE_CELL, "px-2 py-1.5")}>
                      <div>{machine.host}:{machine.port}</div>
                      <div className="text-[11px] text-foreground-subtle">{machine.user} · {machine.auth_kind}</div>
                    </td>
                    <td className={cn(TABLE_CELL, "px-2 py-1.5")}>
                      {machine.source}
                      {machine.vendor_id ? <div className="text-[11px] text-foreground-subtle">{machine.vendor_id}/{machine.region}</div> : null}
                    </td>
                    <td className={cn(TABLE_CELL, "px-2 py-1.5")}>
                      {machine.facts?.cpu ? `${machine.facts.cpu}C / ${machine.facts.mem_mb}MB` : "—"}
                      <div className="text-[11px] text-foreground-subtle">{machine.facts?.os || ""}</div>
                    </td>
                    <td className={cn(TABLE_CELL, "px-2 py-1.5")}>{badge(machine.status, machine.status)}</td>
                    <td className={cn(TABLE_CELL, "px-2 py-1.5")}>{formatTime(machine.last_probe_at)}</td>
                    <td className={cn(TABLE_CELL, "px-2 py-1.5 whitespace-nowrap")}>
                      <Button variant="ghost" size="sm" onClick={() => void probe(machine.id)} disabled={busy === machine.id}>
                        探活
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => void remove(machine.id)} disabled={busy === machine.id}>
                        移除
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {readiness ? (
        <Panel title="探活结果" description={readiness.ok ? "SSH、sudo 与基础容量都符合部署要求。" : "有检查项未通过，修复后再部署。"}>
          <div className="space-y-1.5">
            {readiness.checks.map((check) => (
              <div key={check.name} className="flex items-start justify-between gap-3 rounded-lg border border-border bg-background px-2.5 py-1.5">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-foreground">{check.name}</div>
                  <div className="truncate text-[11px] text-foreground-subtle" title={check.detail}>{check.detail}</div>
                  {check.next_step ? <div className="text-[11px] text-amber-700">{check.next_step}</div> : null}
                </div>
                {badge(check.status, check.status === "PASS" ? "REACHABLE" : check.status === "FAIL" ? "UNREACHABLE" : undefined)}
              </div>
            ))}
          </div>
        </Panel>
      ) : null}

      <Panel title="手工登记机器" description="任意 Linux：已有服务器、跳板机、本地虚拟机都行，只要 Bridge 能 SSH 上去。">
        <div className="grid gap-2 md:grid-cols-3">
          <Field label="名称">
            <input className={inputClass} value={form.name} onChange={(event) => set("name", event.target.value)} placeholder="web-1" />
          </Field>
          <Field label="Host / IP">
            <input className={inputClass} value={form.host} onChange={(event) => set("host", event.target.value)} placeholder="1.2.3.4" />
          </Field>
          <Field label="端口">
            <input className={inputClass} type="number" value={form.port} onChange={(event) => set("port", Number(event.target.value))} />
          </Field>
          <Field label="SSH 用户" hint="Ubuntu 镜像用 ubuntu；CentOS 用 root">
            <input className={inputClass} value={form.user} onChange={(event) => set("user", event.target.value)} />
          </Field>
          <Field label="认证方式">
            <select className={inputClass} value={form.auth_kind} onChange={(event) => set("auth_kind", event.target.value)}>
              <option value="KEY">密钥</option>
              <option value="PASSWORD">密码</option>
              <option value="AGENT">ssh-agent</option>
            </select>
          </Field>
          {form.auth_kind === "KEY" ? (
            <Field label="私钥路径" hint="Bridge 主机上的绝对路径">
              <input className={inputClass} value={form.key_path} onChange={(event) => set("key_path", event.target.value)} placeholder="~/.ssh/id_ed25519" />
            </Field>
          ) : null}
          {form.auth_kind === "PASSWORD" ? (
            <Field label="密码" hint="只保存引用，不落明文">
              <input className={inputClass} type="password" value={form.password} onChange={(event) => set("password", event.target.value)} />
            </Field>
          ) : null}
        </div>
        <div className="mt-2 flex justify-end">
          <Button size="sm" onClick={() => void register()} disabled={busy === "register" || !form.host || !form.user}>
            登记机器
          </Button>
        </div>
      </Panel>
    </div>
  );
}
