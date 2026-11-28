import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText, formatTime } from "./bridge.js";
import { Empty, Field, Notice, Panel, TABLE_CELL, TABLE_HEAD } from "./ui.js";

/**
 * 接管云（第 1 + 2 层）。
 *
 * 这个页面只做两件事：把厂商差异摊开给操作员看，以及把"操作权限"从一个
 * 只有账号密码的状态推进到可编程的状态。它不购买任何资源，也不部署任何
 * 软件——那分别是第 2 层的资源接口与第 4 层的 recipe 页面。
 */

interface ConsoleMap {
  home: string;
  identity: string;
  api_keys: string;
  compute: string;
  network: string;
  security: string;
  billing: string;
}

interface BillingVocabulary {
  postpaid_label: string;
  postpaid_enum: string;
  prepaid_label: string;
  prepaid_enum: string;
  existing_label: string;
  term_min: number;
  term_max: number;
  renew_note?: string;
}

interface CapabilitySpec {
  capability: string;
  channels: string[];
  requires?: string[];
  note?: string;
}

interface VendorDescriptor {
  id: string;
  display_name: string;
  status: string;
  docs_url?: string;
  console: ConsoleMap;
  billing: BillingVocabulary;
  regions?: string[];
  capabilities: CapabilitySpec[];
  notes?: string[];
}

interface CapabilityStatus {
  capability: string;
  available: boolean;
  channel?: string;
  channels?: string[];
  reason?: string;
}

interface VendorState {
  vendor_id: string;
  display_name: string;
  status: string;
  descriptor: VendorDescriptor;
  api: string;
  console: string;
  account?: { identity: string };
  capabilities: CapabilityStatus[];
  next_steps?: string[];
  last_error?: string;
  updated_at?: string;
}

interface PlaybookStep {
  id: string;
  title: string;
  detail?: string;
  channel: string;
  url?: string;
  manual?: boolean;
  expect?: string;
}

interface ConsoleTask {
  id: string;
  kind: string;
  vendor_id: string;
  title: string;
  status: string;
  current_step: number;
  steps?: PlaybookStep[];
  progress?: { step_id: string; status: string; note?: string; error?: string }[];
  result?: { ok: boolean; error?: string; artifacts?: Record<string, string> };
  created_at?: string;
}

interface CloudInstance {
  id: string;
  name: string;
  region: string;
  zone?: string;
  status: string;
  instance_type?: string;
  private_ip?: string;
  public_ip?: string;
  os?: string;
}

const inputClass =
  "w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-primary/60";

const STATUS_TONE: Record<string, string> = {
  READY: "border-emerald-500/40 bg-emerald-500/10 text-emerald-600",
  NEEDS_CREDENTIAL: "border-amber-500/40 bg-amber-500/10 text-amber-600",
  NEEDS_LOGIN: "border-amber-500/40 bg-amber-500/10 text-amber-600",
  DEGRADED: "border-amber-500/40 bg-amber-500/10 text-amber-600",
  BLOCKED: "border-destructive/40 bg-destructive/10 text-destructive",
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

function capabilityLabel(capability: string): string {
  const labels: Record<string, string> = {
    "console.login": "控制台登录",
    "identity.subaccount": "创建子账号",
    "identity.policy": "授予策略",
    "identity.api-key": "签发 API 密钥",
    "compute.list": "查看实例",
    "compute.quote": "询价",
    "compute.buy": "购买实例",
    "compute.destroy": "销毁实例",
    "compute.keypair": "绑定密钥",
    "network.subnet": "管理子网",
    "network.security-group": "管理安全组",
    "database.mysql": "MySQL",
    "machine.ssh": "SSH 可达",
  };
  return labels[capability] || capability;
}

export function RexynCloudPanel(): ReactElement {
  const [vendors, setVendors] = useState<VendorState[]>([]);
  const [selected, setSelected] = useState("");
  const [tasks, setTasks] = useState<ConsoleTask[]>([]);
  const [instances, setInstances] = useState<CloudInstance[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [secretId, setSecretId] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [sshUser, setSshUser] = useState("ubuntu");
  const [sshKey, setSshKey] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [purchase, setPurchase] = useState({
    // 地域/可用区/机型全部来自 /api/providers/discover 的实时结果，不预设任何具体值。
    region: "",
    zone: "",
    instance_type: "",
    image_id: "",
    billing: "POSTPAID",
    period_months: 1,
    count: 1,
    disk_gb: 50,
    bandwidth_mbps: 5,
    name: "",
    budget_cents: 0,
    ssh_user: "ubuntu",
    ssh_key: "",
  });
  const [quote, setQuote] = useState<{ quote: Record<string, unknown>; plan_id: string; budget_cents: number } | null>(null);
  const [approvalId, setApprovalId] = useState("");
  const [bought, setBought] = useState<{ id: string; name: string; host: string }[]>([]);
  const [inventory, setInventory] = useState<{ regions?: { id: string; label: string }[]; instance_types?: { id: string; label: string }[]; images?: { id: string; label: string }[]; zones?: { id: string; label: string }[] } | null>(null);
  // 地域列表单独保存：选完地域后再 discover 只返回可用区等第二层数据，不能让第一层选项消失。
  const [regions, setRegions] = useState<{ id: string; label: string }[]>([]);

  const refresh = useCallback(async () => {
    try {
      const payload = await bridge<{ vendors: VendorState[] }>("/api/cloud/vendors");
      setVendors(payload.vendors || []);
      setError("");
      const first = payload.vendors?.[0];
      if (!selected && first) {
        setSelected(first.vendor_id);
      }
    } catch (cause) {
      setError(errorText(cause));
    }
  }, [selected]);

  const refreshTasks = useCallback(async () => {
    try {
      const payload = await bridge<{ tasks: ConsoleTask[] }>("/api/cloud/console/tasks");
      setTasks(payload.tasks || []);
    } catch {
      // Task polling must not clobber a real error with a transient one.
    }
  }, []);

  useEffect(() => {
    void refresh();
    void refreshTasks();
  }, [refresh, refreshTasks]);

  // Poll only while something is in flight: a console task waits for the desktop
  // executor and for the operator, so the page must reflect progress without a
  // manual refresh.
  useEffect(() => {
    const active = tasks.some((task) =>
      ["PENDING", "CLAIMED", "RUNNING", "AWAITING_OPERATOR"].includes(task.status),
    );
    if (!active) return;
    const timer = window.setInterval(() => {
      void refreshTasks();
      void refresh();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [tasks, refresh, refreshTasks]);

  const current = useMemo(
    () => vendors.find((vendor) => vendor.vendor_id === selected),
    [vendors, selected],
  );

  async function saveCredential() {
    setBusy("credential");
    setError("");
    setNotice("");
    try {
      const result = await bridge<{ ok: boolean; error?: string }>("/api/cloud/credentials", "POST", {
        vendor_id: selected,
        secret_id: secretId.trim(),
        secret_key: secretKey.trim(),
      });
      setSecretId("");
      setSecretKey("");
      setNotice(result.ok ? "API 密钥已验证，可走 API 通道。" : `验证未通过：${result.error || "请检查密钥与权限"}`);
      await refresh();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function attachConsole() {
    setBusy("attach");
    setError("");
    try {
      const result = await bridge<{ task?: { status?: string } }>(
        "/api/cloud/console/attach",
        "POST",
        { vendor_id: selected },
      );
      setNotice(
        result.task?.status === "DONE"
          ? "控制台已是登录状态，无需再次授权；页面已开在右侧「浏览器」面板。"
          : "已请求打开控制台。页面会开在右侧「浏览器」面板里；登录并授权完成后回来点「我已完成」。",
      );
      await refreshTasks();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function advance(task: ConsoleTask) {
    setBusy(task.id);
    try {
      await bridge("/api/cloud/console/tasks/advance", "POST", {
        task_id: task.id,
        note: "操作员确认已完成",
      });
      await refreshTasks();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function browseInstances() {
    setBusy("instances");
    setError("");
    try {
      const payload = await bridge<{ instances: CloudInstance[] }>(
        `/api/cloud/instances?vendor_id=${encodeURIComponent(selected)}&region=${encodeURIComponent("")}`,
      );
      setInstances(payload.instances || []);
      setNotice(payload.instances?.length ? "" : "该账号当前地域没有实例。");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function adopt() {
    if (!picked.size) {
      setError("先勾选要接管的实例。");
      return;
    }
    setBusy("adopt");
    setError("");
    try {
      const payload = await bridge<{ machines?: unknown[]; missing?: string[] }>(
        "/api/cloud/instances/adopt",
        "POST",
        {
          vendor_id: selected,
          region: instances[0]?.region || "",
          instance_ids: Array.from(picked),
          user: sshUser.trim(),
          key_path: sshKey.trim(),
        },
      );
      setNotice(`已接管 ${payload.machines?.length || 0} 台机器。到「机器」页探活确认。`);
      setPicked(new Set());
      if (payload.missing?.length) {
        setError(`未接管：${payload.missing.join("、")}`);
      }
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  function setPurchaseField<K extends keyof typeof purchase>(key: K, value: (typeof purchase)[K]) {
    setPurchase((current) => ({ ...current, [key]: value }));
    // Any parameter change invalidates the quote: buying against a stale price is
    // exactly what the approve step is supposed to prevent.
    setQuote(null);
    setApprovalId("");
  }

  async function loadInventory() {
    setBusy("inventory");
    setError("");
    try {
      // 不带 region 时只拿第一层（地域列表）；带 region 时拿第二层（可用区/规格/镜像）。
      const params = new URLSearchParams({ vendor_id: selected });
      const region = purchase.region.trim();
      if (region) params.set("region", region);
      const payload = await bridge<{ discovery: typeof inventory }>(
        `/api/cloud/discover?${params.toString()}`,
      );
      const discovery = payload.discovery;
      setInventory(discovery);
      if (discovery?.regions?.length) setRegions(discovery.regions);
      setNotice(
        region
          ? "已读取可用区、可售规格与镜像。"
          : "已读取地域列表，请先选择地域，再读取可用区与规格。",
      );
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function requestQuote() {
    setBusy("quote");
    setError("");
    setNotice("");
    try {
      const payload = await bridge<{ quote: Record<string, unknown>; plan_id: string; budget_cents: number }>(
        "/api/cloud/compute/quote",
        "POST",
        { vendor_id: selected, ...purchase, actor: "desktop" },
      );
      setQuote(payload);
      setApprovalId("");
      setNotice(`报价：${String(payload.quote.note || "")}`);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function approvePurchase() {
    if (!quote) return;
    setBusy("approve");
    setError("");
    try {
      const payload = await bridge<{ approval_id: string }>("/api/cloud/compute/approve", "POST", {
        vendor_id: selected,
        ...purchase,
        plan_id: quote.plan_id,
        actor: "desktop",
      });
      setApprovalId(payload.approval_id);
      setNotice("已审批。购买会真实扣费，确认金额后再点「购买」。");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function buyCompute() {
    if (!quote || !approvalId) return;
    if (!window.confirm("确认按报价购买云服务器？按量计费会持续产生费用，包年包月是一次性承诺。")) return;
    setBusy("buy");
    setError("");
    try {
      const payload = await bridge<{ machines?: { id: string; name: string; host: string }[]; warning?: string }>(
        "/api/cloud/compute/buy",
        "POST",
        { vendor_id: selected, ...purchase, plan_id: quote.plan_id, approval_id: approvalId, actor: "desktop" },
      );
      setBought(payload.machines || []);
      setNotice(payload.warning || `已创建 ${payload.machines?.length || 0} 台机器，并登记为 SSH 目标。`);
      setQuote(null);
      setApprovalId("");
    } catch (cause) {
      setError(`${errorText(cause)}（若超时，实例可能已创建，请用「读取实例」确认）`);
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      <Panel
        title="选择云厂商"
        description="第 1 层只提供差异：控制台入口、计费术语、身份模型与每个能力的通道偏好。这里不发任何请求到云厂商。"
        actions={
          <Button variant="ghost" size="sm" onClick={() => void refresh()} disabled={busy === "refresh"}>
            刷新
          </Button>
        }
      >
        {vendors.length === 0 ? (
          <Empty>还没有可用的厂商适配器。</Empty>
        ) : (
          <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {vendors.map((vendor) => (
              <button
                key={vendor.vendor_id}
                type="button"
                onClick={() => setSelected(vendor.vendor_id)}
                className={cn(
                  "rounded-xl border p-3 text-left transition",
                  vendor.vendor_id === selected
                    ? "border-primary/60 bg-selected"
                    : "border-border bg-surface hover:border-border-strong",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-foreground">{vendor.display_name}</span>
                  {badge(vendor.status, vendor.status)}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {badge(`API ${vendor.api}`, vendor.api === "READY" ? "READY" : "NEEDS_CREDENTIAL")}
                  {badge(`控制台 ${vendor.console}`, vendor.console === "ATTACHED" ? "READY" : undefined)}
                </div>
                <div className="mt-2 truncate text-[11px] text-foreground-subtle">
                  {vendor.account?.identity || vendor.next_steps?.[0] || vendor.descriptor.console.home}
                </div>
              </button>
            ))}
          </div>
        )}
      </Panel>

      {current ? (
        <>
          <div className="grid gap-3 xl:grid-cols-2">
            <Panel title={`${current.display_name} · 差异速查`} description="Agent 在动手前读的就是这份规则。">
              <div className="space-y-2 text-xs">
                <div className="grid grid-cols-[88px_1fr] gap-y-1.5">
                  <span className="text-foreground-subtle">控制台</span>
                  <a className="truncate text-primary hover:underline" href={current.descriptor.console.home} target="_blank" rel="noreferrer">
                    {current.descriptor.console.home}
                  </a>
                  <span className="text-foreground-subtle">子账号</span>
                  <span className="truncate text-foreground">{current.descriptor.console.identity}</span>
                  <span className="text-foreground-subtle">API 密钥</span>
                  <span className="truncate text-foreground">{current.descriptor.console.api_keys}</span>
                  <span className="text-foreground-subtle">按量计费</span>
                  <span className="text-foreground">
                    {current.descriptor.billing.postpaid_label} → <code>{current.descriptor.billing.postpaid_enum}</code>
                  </span>
                  <span className="text-foreground-subtle">包年包月</span>
                  <span className="text-foreground">
                    {current.descriptor.billing.prepaid_label} → <code>{current.descriptor.billing.prepaid_enum}</code>
                    （{current.descriptor.billing.term_min}–{current.descriptor.billing.term_max} 个月）
                  </span>
                </div>
                {current.descriptor.billing.renew_note ? (
                  <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-2 py-1.5 text-[11px] text-amber-700">
                    {current.descriptor.billing.renew_note}
                  </p>
                ) : null}
                {current.descriptor.notes?.length ? (
                  <ul className="list-disc space-y-1 pl-4 text-[11px] text-foreground-subtle">
                    {current.descriptor.notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </Panel>

            <Panel
              title="操作权限"
              description="API 与浏览器互为补充：有密钥走 API；没有密钥时，先接管已登录的控制台。"
              actions={
                <Button variant="ghost" size="sm" onClick={() => void attachConsole()} disabled={busy === "attach"}>
                  接管控制台
                </Button>
              }
            >
              <div className="space-y-2">
                {current.next_steps?.map((step) => (
                  <div key={step} className="rounded-lg border border-border bg-background px-2.5 py-2 text-[11px] text-foreground-subtle">
                    {step}
                  </div>
                ))}
                <div className="max-h-64 overflow-y-auto rounded-lg border border-border">
                  <table className="w-full border-collapse">
                    <thead>
                      <tr>
                        <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>能力</th>
                        <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>通道</th>
                        <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {current.capabilities.map((capability) => (
                        <tr key={capability.capability}>
                          <td className={cn(TABLE_CELL, "px-2 py-1")}>{capabilityLabel(capability.capability)}</td>
                          <td className={cn(TABLE_CELL, "px-2 py-1")}>{capability.channel || capability.channels?.join(" / ") || "—"}</td>
                          <td className={cn(TABLE_CELL, "px-2 py-1")}>
                            {capability.available ? badge("可用", "READY") : badge(capability.reason || "不可用")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </Panel>
          </div>

          <Panel
            title="填入 API 密钥"
            description="SecretKey 只写入 Bridge 的 credentials 文件（0600），不会进入页面状态或日志。"
          >
            <div className="grid gap-2 md:grid-cols-[1fr_1fr_auto]">
              <Field label="SecretId">
                <input className={inputClass} value={secretId} onChange={(event) => setSecretId(event.target.value)} placeholder="AKID..." />
              </Field>
              <Field label="SecretKey">
                <input
                  className={inputClass}
                  type="password"
                  value={secretKey}
                  onChange={(event) => setSecretKey(event.target.value)}
                  placeholder="••••••"
                />
              </Field>
              <div className="flex items-end">
                <Button size="sm" onClick={() => void saveCredential()} disabled={busy === "credential" || !secretId || !secretKey}>
                  保存并验证
                </Button>
              </div>
            </div>
          </Panel>

          <Panel
            title="控制台任务"
            description="Browser Use / Computer Use 在桌面进程执行；Bridge 只排队与收集结果。登录这类步骤需要你亲手完成。"
          >
            {tasks.length === 0 ? (
              <Empty>没有进行中的控制台任务。</Empty>
            ) : (
              <div className="space-y-2">
                {tasks.slice(0, 6).map((task) => (
                  <div key={task.id} className="rounded-xl border border-border bg-surface p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-medium text-foreground">{task.title}</div>
                      <div className="flex items-center gap-1.5">
                        {badge(task.status, task.status === "DONE" ? "READY" : task.status === "FAILED" ? "BLOCKED" : undefined)}
                        <span className="text-[11px] text-foreground-subtle">{formatTime(task.created_at)}</span>
                      </div>
                    </div>
                    {task.steps?.length ? (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {task.steps.map((step, index) => (
                          <span
                            key={step.id}
                            className={cn(
                              "rounded border px-1.5 py-0.5 text-[10px]",
                              index < task.current_step
                                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600"
                                : index === task.current_step && task.status !== "DONE"
                                  ? "border-primary/40 bg-primary/10 text-primary"
                                  : "border-border bg-background text-foreground-subtle",
                            )}
                            title={step.detail || step.expect}
                          >
                            {step.title}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {task.result?.error ? (
                      <p className="mt-2 text-[11px] text-destructive">{task.result.error}</p>
                    ) : null}
                    {task.status === "PENDING" ? (
                      <p className="mt-2 text-[11px] text-foreground-subtle">等待桌面执行器领取任务…</p>
                    ) : null}
                    {task.status === "AWAITING_OPERATOR" ? (
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <span className="text-[11px] text-amber-700">需要你在控制台窗口完成当前步骤。</span>
                        <Button size="sm" onClick={() => void advance(task)} disabled={busy === task.id}>
                          我已完成
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel
            title="购买云服务器（第 2 层）"
            description="报价 → 审批 → 购买。报价可重复调用；购买会真实扣费，且需要审批通过的价格上限。"
            actions={
              <Button variant="ghost" size="sm" onClick={() => void loadInventory()} disabled={busy === "inventory"}>
                读取可售清单
              </Button>
            }
          >
            <div className="grid gap-2 md:grid-cols-3">
              <Field label="地域" hint={regions.length ? `共 ${regions.length} 个可用地域` : "先读取可售清单"}>
                <input
                  className={inputClass}
                  list="rexyn-regions"
                  value={purchase.region}
                  onChange={(event) => setPurchaseField("region", event.target.value)}
                  placeholder="从可售清单选择"
                />
                <datalist id="rexyn-regions">
                  {regions.map((region) => (
                    <option key={region.id} value={region.id} label={region.label} />
                  ))}
                </datalist>
              </Field>
              <Field label="可用区" hint="先选地域再读取；留空由云厂商选择">
                <input
                  className={inputClass}
                  list="rexyn-zones"
                  value={purchase.zone}
                  onChange={(event) => setPurchaseField("zone", event.target.value)}
                />
                <datalist id="rexyn-zones">
                  {(inventory?.zones || []).map((zone) => (
                    <option key={zone.id} value={zone.id} label={zone.label} />
                  ))}
                </datalist>
              </Field>
              <Field label="实例规格" hint="先从可售清单选，避免买到售罄规格">
                <input
                  className={inputClass}
                  list="rexyn-instance-types"
                  value={purchase.instance_type}
                  onChange={(event) => setPurchaseField("instance_type", event.target.value)}
                  placeholder="从可售清单选择"
                />
                <datalist id="rexyn-instance-types">
                  {(inventory?.instance_types || []).map((item) => (
                    <option key={item.id} value={item.id} label={item.label} />
                  ))}
                </datalist>
              </Field>
              <Field label="镜像" hint="Ubuntu 公共镜像">
                <input
                  className={inputClass}
                  list="rexyn-images"
                  value={purchase.image_id}
                  onChange={(event) => setPurchaseField("image_id", event.target.value)}
                  placeholder="img-..."
                />
                <datalist id="rexyn-images">
                  {(inventory?.images || []).map((item) => (
                    <option key={item.id} value={item.id} label={item.label} />
                  ))}
                </datalist>
              </Field>
              <Field label="计费方式" hint={current.descriptor.billing.renew_note}>
                <select
                  className={inputClass}
                  value={purchase.billing}
                  onChange={(event) => setPurchaseField("billing", event.target.value)}
                >
                  <option value="POSTPAID">{current.descriptor.billing.postpaid_label}</option>
                  <option value="PREPAID">{current.descriptor.billing.prepaid_label}</option>
                </select>
              </Field>
              {purchase.billing === "PREPAID" ? (
                <Field label="购买时长（月）">
                  <input
                    className={inputClass}
                    type="number"
                    min={current.descriptor.billing.term_min}
                    max={current.descriptor.billing.term_max}
                    value={purchase.period_months}
                    onChange={(event) => setPurchaseField("period_months", Number(event.target.value))}
                  />
                </Field>
              ) : null}
              <Field label="数量">
                <input
                  className={inputClass}
                  type="number"
                  min={1}
                  max={10}
                  value={purchase.count}
                  onChange={(event) => setPurchaseField("count", Number(event.target.value))}
                />
              </Field>
              <Field label="系统盘（GB）">
                <input
                  className={inputClass}
                  type="number"
                  min={20}
                  value={purchase.disk_gb}
                  onChange={(event) => setPurchaseField("disk_gb", Number(event.target.value))}
                />
              </Field>
              <Field label="带宽（Mbps）">
                <input
                  className={inputClass}
                  type="number"
                  min={1}
                  value={purchase.bandwidth_mbps}
                  onChange={(event) => setPurchaseField("bandwidth_mbps", Number(event.target.value))}
                />
              </Field>
              <Field label="实例名前缀" hint="不得包含 Rexyn">
                <input
                  className={inputClass}
                  value={purchase.name}
                  onChange={(event) => setPurchaseField("name", event.target.value)}
                  placeholder="trial-kkrepo"
                />
              </Field>
              <Field label="预算上限（分）" hint="留 0 表示以本次报价为上限">
                <input
                  className={inputClass}
                  type="number"
                  min={0}
                  value={purchase.budget_cents}
                  onChange={(event) => setPurchaseField("budget_cents", Number(event.target.value))}
                />
              </Field>
              <Field label="SSH 用户">
                <input
                  className={inputClass}
                  value={purchase.ssh_user}
                  onChange={(event) => setPurchaseField("ssh_user", event.target.value)}
                />
              </Field>
              <Field label="SSH 私钥路径" hint="Bridge 主机上的路径">
                <input
                  className={inputClass}
                  value={purchase.ssh_key}
                  onChange={(event) => setPurchaseField("ssh_key", event.target.value)}
                  placeholder="~/.ssh/tencent.pem"
                />
              </Field>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button size="sm" variant="ghost" onClick={() => void requestQuote()} disabled={busy === "quote"}>
                1. 报价
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void approvePurchase()} disabled={!quote || busy === "approve"}>
                2. 审批
              </Button>
              <Button size="sm" onClick={() => void buyCompute()} disabled={!approvalId || busy === "buy"}>
                3. 购买
              </Button>
              {quote ? (
                <span className="text-[11px] text-foreground">
                  {String(quote.quote.billing || "")} · {String(quote.quote.currency || "CNY")}{" "}
                  {(Number(quote.quote.total_cents || 0) / 100).toFixed(2)}
                  {quote.quote.period_months ? ` / ${String(quote.quote.period_months)} 个月` : ""}
                </span>
              ) : null}
              {approvalId ? badge("已审批", "READY") : null}
            </div>
            {bought.length ? (
              <div className="mt-2 space-y-1">
                {bought.map((machine) => (
                  <div key={machine.id} className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-2.5 py-1.5 text-[11px]">
                    {machine.name} → {machine.host}（已登记为可部署机器）
                  </div>
                ))}
              </div>
            ) : null}
          </Panel>

          <Panel
            title="接管已购买的实例"
            description="不购买任何东西：只读取实例信息，并把它登记成第 3 层的 SSH 机器目标。"
            actions={
              <Button variant="ghost" size="sm" onClick={() => void browseInstances()} disabled={busy === "instances"}>
                读取实例
              </Button>
            }
          >
            {instances.length === 0 ? (
              <Empty>点「读取实例」拉取该账号的 CVM 列表（需要可用 API 密钥）。</Empty>
            ) : (
              <>
                <div className="mb-2 grid gap-2 md:grid-cols-3">
                  <Field label="SSH 用户">
                    <input className={inputClass} value={sshUser} onChange={(event) => setSshUser(event.target.value)} />
                  </Field>
                  <Field label="SSH 私钥路径" hint="留空则需要在「机器」页改用密码">
                    <input className={inputClass} value={sshKey} onChange={(event) => setSshKey(event.target.value)} placeholder="~/.ssh/tencent.pem" />
                  </Field>
                  <div className="flex items-end">
                    <Button size="sm" onClick={() => void adopt()} disabled={busy === "adopt" || picked.size === 0}>
                      接管选中（{picked.size}）
                    </Button>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse">
                    <thead>
                      <tr>
                        <th className={cn(TABLE_HEAD, "px-2 py-1.5")}></th>
                        <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>实例</th>
                        <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>规格</th>
                        <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>IP</th>
                        <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {instances.map((instance) => (
                        <tr key={instance.id}>
                          <td className={cn(TABLE_CELL, "px-2 py-1")}>
                            <input
                              type="checkbox"
                              checked={picked.has(instance.id)}
                              onChange={(event) => {
                                const next = new Set(picked);
                                if (event.target.checked) next.add(instance.id);
                                else next.delete(instance.id);
                                setPicked(next);
                              }}
                            />
                          </td>
                          <td className={cn(TABLE_CELL, "px-2 py-1")}>
                            <div className="font-medium">{instance.name}</div>
                            <div className="text-[11px] text-foreground-subtle">{instance.id}</div>
                          </td>
                          <td className={cn(TABLE_CELL, "px-2 py-1")}>{instance.instance_type || "—"}</td>
                          <td className={cn(TABLE_CELL, "px-2 py-1")}>
                            <div>{instance.public_ip || "无公网"}</div>
                            <div className="text-[11px] text-foreground-subtle">{instance.private_ip || ""}</div>
                          </td>
                          <td className={cn(TABLE_CELL, "px-2 py-1")}>{instance.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Panel>
        </>
      ) : null}
    </div>
  );
}
