import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { Boxes, CloudCog, Loader2, MonitorSmartphone, RefreshCw, Server, ShieldCheck, Sparkles, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText } from "./bridge.js";
import { Empty, Notice, Panel } from "./ui.js";
import {
  ApprovalCard,
  AskDock,
  Callout,
  ChoiceChips,
  ChoiceDeck,
  EmptyAsk,
  Eyebrow,
  FactSheet,
  MetricStrip,
  PageHeader,
  PhaseRail,
  Section,
  StatusPill,
  Stepper,
  type Tone,
} from "./workbench/cards.js";
import { CloudTaskList, type ConsoleTask } from "./workbench/CloudTaskList.js";

/**
 * 接管云（第 1 + 2 层）。
 *
 * 零表单：密钥、地域、可用区、机型、镜像、计费、数量都不由人输入。
 * - 密钥：Agent 在已登录的控制台创建子账号并写入保险箱；
 * - 地域/可用区/机型/镜像：来自 /api/cloud/discover 的实时结果，人只点选；
 * - 计费/数量/系统盘/带宽：给有限选项，不给人填数字；
 * - 花钱：一张报价审批卡，写明总额与影响面，人只决定"批不批"。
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

interface Discovery {
  regions?: { id: string; label: string }[];
  zones?: { id: string; label: string }[];
  instance_types?: { id: string; label: string }[];
  images?: { id: string; label: string }[];
}

interface QuotePayload {
  quote: {
    billing?: string;
    currency?: string;
    total_cents?: number;
    monthly_cents?: number;
    period_months?: number;
    note?: string;
    warnings?: string[];
  };
  plan_id: string;
  budget_cents: number;
  warnings?: string[];
}

const CAPABILITY_LABELS: Record<string, string> = {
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

const STATUS_TONE: Record<string, Tone> = {
  READY: "success",
  DONE: "success",
  SUCCEEDED: "success",
  NEEDS_CREDENTIAL: "warning",
  NEEDS_LOGIN: "warning",
  DEGRADED: "warning",
  AWAITING_OPERATOR: "warning",
  RUNNING: "primary",
  CLAIMED: "primary",
  PENDING: "primary",
  BLOCKED: "danger",
  FAILED: "danger",
};

const STATUS_LABEL: Record<string, string> = {
  READY: "已就绪",
  NEEDS_CREDENTIAL: "待授权",
  NEEDS_LOGIN: "待登录",
  DEGRADED: "部分可用",
  BLOCKED: "已阻塞",
  DONE: "已完成",
  SUCCEEDED: "成功",
  FAILED: "失败",
  PENDING: "排队中",
  CLAIMED: "已领取",
  RUNNING: "执行中",
  AWAITING_OPERATOR: "等你确认",
};

function money(cents: number, currency: string): string {
  const symbol = currency === "CNY" || !currency ? "¥" : `${currency} `;
  return `${symbol}${(cents / 100).toFixed(2)}`;
}

function toneOf(status: string): Tone {
  return STATUS_TONE[status] ?? "neutral";
}

function labelOf(status: string): string {
  return STATUS_LABEL[status] ?? status;
}

/** 从镜像名推断登录用户：这是事实推导，不是让用户选。 */
function sshUserForImage(image: string): string {
  const value = image.toLowerCase();
  if (value.includes("ubuntu")) return "ubuntu";
  if (value.includes("centos")) return "root";
  if (value.includes("debian")) return "admin";
  if (value.includes("rocky") || value.includes("alma")) return "root";
  return "root";
}

const CHANNEL_LABEL: Record<string, string> = {
  BROWSER: "浏览器",
  API: "API",
  SSH: "SSH",
  CUA: "桌面",
  MANUAL: "人工",
  NATIVE: "本机",
};

export function RexynCloudPanel(props: { onAsk?: (prompt: string) => void }): ReactElement {
  const [vendors, setVendors] = useState<VendorState[]>([]);
  const [selected, setSelected] = useState("");
  const [tasks, setTasks] = useState<ConsoleTask[]>([]);
  const [instances, setInstances] = useState<CloudInstance[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [discovery, setDiscovery] = useState<Discovery | null>(null);
  const [purchase, setPurchase] = useState({
    region: "",
    zone: "",
    instance_type: "",
    image_id: "",
    billing: "POSTPAID",
    period_months: 1,
    count: 1,
    disk_gb: 50,
    bandwidth_mbps: 5,
  });
  const [quote, setQuote] = useState<QuotePayload | null>(null);
  const [approvalId, setApprovalId] = useState("");
  const [bought, setBought] = useState<{ id: string; name: string; host: string }[]>([]);

  const refresh = useCallback(async () => {
    try {
      const payload = await bridge<{ vendors: VendorState[] }>("/api/cloud/vendors");
      setVendors(payload.vendors || []);
      setError("");
      const first = payload.vendors?.[0];
      setSelected((current) => current || first?.vendor_id || "");
    } catch (cause) {
      setError(errorText(cause));
    }
  }, []);

  const refreshTasks = useCallback(async () => {
    try {
      const payload = await bridge<{ tasks: ConsoleTask[] }>("/api/cloud/console/tasks");
      setTasks(payload.tasks || []);
    } catch {
      // 轮询失败不覆盖正在展示的真实错误。
    }
  }, []);

  useEffect(() => {
    void refresh();
    void refreshTasks();
  }, [refresh, refreshTasks]);

  const current = useMemo(() => vendors.find((vendor) => vendor.vendor_id === selected), [vendors, selected]);

  const activeTasks = tasks.filter((task) =>
    ["PENDING", "CLAIMED", "RUNNING", "AWAITING_OPERATOR"].includes(task.status),
  );
  useEffect(() => {
    if (!activeTasks.length) return;
    const timer = window.setInterval(() => {
      void refreshTasks();
      void refresh();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [activeTasks.length, refresh, refreshTasks]);

  /* ---------- 发现：地域 → 可用区/规格/镜像 ---------- */

  const loadDiscovery = useCallback(
    async (region: string) => {
      setBusy("discover");
      setError("");
      try {
        const params = new URLSearchParams({ vendor_id: selected });
        if (region) params.set("region", region);
        const payload = await bridge<{ discovery: Discovery | null }>(`/api/cloud/discover?${params.toString()}`);
        const next = payload.discovery;
        setDiscovery((previous) => ({
          regions: next?.regions?.length ? next.regions : previous?.regions,
          zones: region ? next?.zones ?? [] : previous?.zones,
          instance_types: region ? next?.instance_types ?? [] : previous?.instance_types,
          images: region ? next?.images ?? [] : previous?.images,
        }));
        if (!region) {
          setNotice("已读取地域。选一个地域后，可用区、可售规格与镜像会自动补齐。");
        }
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [selected],
  );

  useEffect(() => {
    if (!selected) return;
    setDiscovery(null);
    setPurchase((value) => ({ ...value, region: "", zone: "", instance_type: "", image_id: "" }));
    setQuote(null);
    void loadDiscovery("");
  }, [selected, loadDiscovery]);

  function pickRegion(region: string): void {
    setPurchase((value) => ({ ...value, region, zone: "", instance_type: "", image_id: "" }));
    setQuote(null);
    setApprovalId("");
    void loadDiscovery(region);
  }

  function patchPurchase(patch: Partial<typeof purchase>): void {
    setPurchase((value) => ({ ...value, ...patch }));
    // 任何变化都让旧报价失效：拿过期价格去批预算，正是审批要防的事。
    setQuote(null);
    setApprovalId("");
  }

  /* ---------- 控制台任务 ---------- */

  async function attachConsole(): Promise<void> {
    setBusy("attach");
    setError("");
    try {
      const result = await bridge<{ task?: { status?: string } }>("/api/cloud/console/attach", "POST", {
        vendor_id: selected,
      });
      setNotice(
        result.task?.status === "DONE"
          ? "控制台已是登录状态，页面已开在右侧「浏览器」面板。"
          : "已打开控制台。登录与 MFA 由你完成；之后 Agent 会在同一个标签页里创建子账号与密钥。",
      );
      await refreshTasks();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function advance(task: ConsoleTask): Promise<void> {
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

  /* ---------- 采购 ---------- */

  async function requestQuote(): Promise<void> {
    setBusy("quote");
    setError("");
    setNotice("");
    try {
      const payload = await bridge<QuotePayload>("/api/cloud/compute/quote", "POST", {
        vendor_id: selected,
        ...purchase,
        name: autoName,
        budget_cents: 0,
        actor: "desktop",
      });
      setQuote(payload);
      setApprovalId("");
      if (payload.quote?.note) setNotice(payload.quote.note);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function approvePurchase(): Promise<void> {
    if (!quote) return;
    setBusy("approve");
    setError("");
    try {
      const payload = await bridge<{ approval_id: string }>("/api/cloud/compute/approve", "POST", {
        vendor_id: selected,
        ...purchase,
        name: autoName,
        plan_id: quote.plan_id,
        actor: "desktop",
      });
      setApprovalId(payload.approval_id);
      setNotice("已批准。购买会真实扣费，确认清单无误后再执行。");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function buyCompute(): Promise<void> {
    if (!quote || !approvalId) return;
    setBusy("buy");
    setError("");
    try {
      const payload = await bridge<{ machines?: { id: string; name: string; host: string }[]; warning?: string }>(
        "/api/cloud/compute/buy",
        "POST",
        {
          vendor_id: selected,
          ...purchase,
          name: autoName,
          plan_id: quote.plan_id,
          approval_id: approvalId,
          actor: "desktop",
        },
      );
      setBought(payload.machines || []);
      setNotice(payload.warning || `已创建 ${payload.machines?.length || 0} 台机器，并自动登记为 SSH 目标。`);
      setQuote(null);
      setApprovalId("");
    } catch (cause) {
      setError(`${errorText(cause)}（若超时，实例可能已创建；用下方「读取实例」核对）`);
    } finally {
      setBusy("");
    }
  }

  /* ---------- 实例收编 ---------- */

  async function browseInstances(): Promise<void> {
    setBusy("instances");
    setError("");
    try {
      const payload = await bridge<{ instances: CloudInstance[] }>(
        `/api/cloud/instances?vendor_id=${encodeURIComponent(selected)}&region=${encodeURIComponent(purchase.region)}`,
      );
      setInstances(payload.instances || []);
      setNotice(payload.instances?.length ? "" : "该账号当前地域没有实例。");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function adopt(): Promise<void> {
    if (!picked.size) return;
    setBusy("adopt");
    setError("");
    try {
      const first = instances.find((instance) => picked.has(instance.id));
      const payload = await bridge<{ machines?: unknown[]; missing?: string[] }>(
        "/api/cloud/instances/adopt",
        "POST",
        {
          vendor_id: selected,
          region: first?.region || purchase.region,
          instance_ids: Array.from(picked),
          user: sshUserForImage(first?.os || ""),
        },
      );
      setNotice(`已登记 ${payload.machines?.length || 0} 台机器；SSH 凭据会在部署时由项目保险箱注入。`);
      setPicked(new Set());
      if (payload.missing?.length) setError(`未登记：${payload.missing.join("、")}`);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  const autoName = useMemo(() => {
    const vendor = current?.vendor_id || "cloud";
    return `rexyn-${vendor}-${purchase.region.split("-").slice(-1)[0] || "auto"}-${Date.now().toString(36).slice(-4)}`;
  }, [current?.vendor_id, purchase.region]);

  const phases = [
    { id: "collect", label: "采集可售", state: discovery?.regions?.length ? ("done" as const) : ("active" as const) },
    { id: "quote", label: "报价", state: quote ? ("done" as const) : discovery?.regions?.length ? ("active" as const) : ("todo" as const) },
    { id: "approve", label: "审批", state: approvalId ? ("done" as const) : quote ? ("active" as const) : ("todo" as const) },
    { id: "buy", label: "购买", state: bought.length ? ("done" as const) : approvalId ? ("active" as const) : ("todo" as const) },
  ];

  const billingOptions = current
    ? [
        { id: current.descriptor.billing.postpaid_enum || "POSTPAID", label: current.descriptor.billing.postpaid_label || "按量计费", hint: "用多少付多少，随时释放" },
        { id: current.descriptor.billing.prepaid_enum || "PREPAID", label: current.descriptor.billing.prepaid_label || "包年包月", hint: "一次性承诺，价格更低" },
      ]
    : [];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="接管云"
        title="云账号与计算资源"
        description="密钥、地域、可用区、机型与镜像都由系统采集；你只在必要处做选择，并在花钱前批准一次。"
        actions={
          <>
            <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => void refresh()} disabled={busy === "refresh"}>
              <RefreshCw className={cn("size-3.5", busy === "refresh" && "animate-spin")} /> 刷新
            </Button>
            <Button variant="outline" size="sm" className="gap-1.5" onClick={() => void attachConsole()} disabled={busy === "attach"}>
              <MonitorSmartphone className="size-3.5" /> 打开控制台
            </Button>
          </>
        }
      />

      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      {vendors.length > 1 ? (
        <ChoiceDeck
          label="选择云厂商"
          columns={3}
          value={selected}
          onSelect={setSelected}
          options={vendors.map((vendor) => ({
            id: vendor.vendor_id,
            title: vendor.display_name,
            meta: vendor.account?.identity || vendor.api,
            badge: vendor.status === "READY" ? "已接管" : undefined,
            detail: vendor.last_error,
            icon: <CloudCog className="size-3.5" />,
          }))}
        />
      ) : null}

      {!current ? (
        <EmptyAsk
          icon={<CloudCog className="size-4" />}
          title="还没有接管任何云"
          description="在对话里说一句“接管腾讯云”，Agent 会打开控制台、引导你登录，并自己完成子账号与密钥的创建。"
          action={
            <Button size="sm" onClick={() => props.onAsk?.("接管我的腾讯云账号：打开控制台让我登录，然后由你创建最小权限子账号、开启编程访问并把密钥写入保险箱。")}>
              <Sparkles className="mr-1 size-3.5" /> 接管腾讯云
            </Button>
          }
        />
      ) : null}

      {current ? (
        <>
          <div className="relative overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-primary/[0.06] via-transparent to-transparent p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-background text-primary">
                  <CloudCog className="size-4.5" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-foreground">{current.display_name}</h2>
                    <StatusPill tone={toneOf(current.status)} dot>
                      {labelOf(current.status)}
                    </StatusPill>
                    {current.account?.identity ? (
                      <span className="font-mono text-[10px] text-foreground-subtle">{current.account.identity}</span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-foreground-subtle">
                    {current.status === "READY"
                      ? "API 通道已可用。购买、探活、部署都不需要你再提供密钥。"
                      : "还差一步授权：登录控制台后，Agent 会在同一个标签页里创建子账号、授予最小策略并签发密钥。已有密钥也可以直接在对话里交给它。"}
                  </p>
                  {current.last_error ? (
                    <p className="mt-1 text-[10px] text-destructive">{current.last_error}</p>
                  ) : null}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => props.onAsk?.(`用浏览器接管 ${current.display_name}：打开控制台让我完成登录，然后由你创建最小权限子账号、开启编程访问，创建 API 密钥并写入保险箱；完成后调用 /api/v2/cloud/verify 自检。`)}>
                  <Sparkles className="mr-1 size-3.5" /> 让 Agent 创建密钥
                </Button>
              </div>
            </div>

            <div className="mt-3">
              <MetricStrip
                items={[
                  { label: "能力", value: `${current.capabilities.filter((item) => item.available).length}/${current.capabilities.length}`, hint: "可用 / 全部" },
                  { label: "控制台任务", value: String(activeTasks.length), hint: activeTasks.length ? "进行中" : "无进行中" },
                  { label: "计费口径", value: current.descriptor.billing.postpaid_label || "按量", hint: "报价按此口径" },
                ]}
              />
            </div>
          </div>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            <Panel title="差异速查" description="Agent 动手前读的就是这份规则；你不需要记住任何一条。">
              <FactSheet
                columns={2}
                rows={[
                  { label: "控制台", value: current.descriptor.console.home, copy: current.descriptor.console.home, mono: true },
                  { label: "子账号", value: current.descriptor.console.identity, copy: current.descriptor.console.identity, mono: true },
                  { label: "API 密钥", value: current.descriptor.console.api_keys, copy: current.descriptor.console.api_keys, mono: true },
                  {
                    label: "计费口径",
                    value: `${current.descriptor.billing.postpaid_label} → ${current.descriptor.billing.postpaid_enum}`,
                  },
                  {
                    label: "包年包月",
                    value: `${current.descriptor.billing.prepaid_label} → ${current.descriptor.billing.prepaid_enum}（${current.descriptor.billing.term_min}–${current.descriptor.billing.term_max} 个月）`,
                  },
                ]}
              />
              {current.descriptor.billing.renew_note ? (
                <Callout tone="warning" className="mt-3">
                  {current.descriptor.billing.renew_note}
                </Callout>
              ) : null}
              {current.descriptor.notes?.length ? (
                <ul className="mt-3 space-y-1">
                  {current.descriptor.notes.map((note) => (
                    <li key={note} className="flex gap-1.5 text-[11px] leading-relaxed text-foreground-subtle">
                      <span className="mt-1.5 size-1 shrink-0 rounded-full bg-foreground-subtle/50" />
                      {note}
                    </li>
                  ))}
                </ul>
              ) : null}
            </Panel>

            <Panel title="操作权限" description="通道只是实现细节：有密钥走 API，没有就走已登录的浏览器。">
              <div className="divide-y divide-border/60">
                {current.capabilities.map((capability) => (
                  <div key={capability.capability} className="flex items-center gap-2 py-1.5">
                    <span className="min-w-0 flex-1 truncate text-[11px] text-foreground">
                      {CAPABILITY_LABELS[capability.capability] || capability.capability}
                    </span>
                    <span className="rounded border border-border px-1.5 py-px font-mono text-[9px] uppercase tracking-wide text-foreground-subtle">
                      {CHANNEL_LABEL[capability.channel || capability.channels?.[0] || ""] || capability.channel || "—"}
                    </span>
                    <StatusPill tone={capability.available ? "success" : "warning"} dot>
                      {capability.available ? "可用" : capability.reason || "待授权"}
                    </StatusPill>
                  </div>
                ))}
              </div>
              <Callout tone="info" className="mt-3">
                密钥不落在页面状态或配置文件：Agent 创建（或你已有密钥时在对话里交给它）后直接写入保险箱（0600），
                这里只显示"是否可用"。
              </Callout>
            </Panel>
          </div>

          <Section
            title="购买云服务器"
            description="先读可售清单，再点选；报价与审批各一张卡，不填任何参数。"
            actions={<PhaseRail phases={phases} />}
          >
            {!discovery?.regions?.length ? (
              <EmptyAsk
                icon={<Boxes className="size-4" />}
                title="还没有读取可售清单"
                description="可售地域、可用区、规格与镜像都从云 API 实时读取；README 里的机型表可能已经过期。"
                action={
                  <Button size="sm" onClick={() => void loadDiscovery("")} disabled={busy === "discover"}>
                    {busy === "discover" ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <RefreshCw className="mr-1 size-3.5" />}
                    读取可售清单
                  </Button>
                }
              />
            ) : (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <Eyebrow>地域</Eyebrow>
                  <ChoiceDeck
                    columns={4}
                    size="sm"
                    value={purchase.region}
                    onSelect={pickRegion}
                    options={(discovery.regions || []).map((region) => ({ id: region.id, title: region.label || region.id, meta: region.id }))}
                  />
                </div>

                {purchase.region ? (
                  <>
                    <div className="space-y-1.5">
                      <Eyebrow>可用区</Eyebrow>
                      {(discovery.zones || []).length ? (
                        <ChoiceChips
                          value={purchase.zone}
                          onSelect={(zone) => patchPurchase({ zone })}
                          options={(discovery.zones || []).map((zone) => ({ id: zone.id, label: zone.label || zone.id, hint: zone.id }))}
                        />
                      ) : (
                        <Callout tone="warning">这个地域没有返回可用区；通常表示密钥缺少 DescribeZones 权限。</Callout>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Eyebrow>实例规格</Eyebrow>
                      {(discovery.instance_types || []).length ? (
                        <ChoiceDeck
                          columns={3}
                          size="sm"
                          value={purchase.instance_type}
                          onSelect={(instance_type) => patchPurchase({ instance_type })}
                          options={(discovery.instance_types || []).slice(0, 12).map((item) => ({ id: item.id, title: item.id, meta: item.label }))}
                        />
                      ) : (
                        <Callout tone="warning">没有可售规格；先确认该可用区是否有库存与配额。</Callout>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Eyebrow>镜像</Eyebrow>
                      {(discovery.images || []).length ? (
                        <ChoiceDeck
                          columns={2}
                          size="sm"
                          value={purchase.image_id}
                          onSelect={(image_id) => patchPurchase({ image_id })}
                          options={(discovery.images || []).slice(0, 8).map((item) => ({ id: item.id, title: item.label || item.id, meta: item.id, icon: <Terminal className="size-3" /> }))}
                        />
                      ) : (
                        <Callout tone="warning">没有可用镜像。</Callout>
                      )}
                    </div>

                    <div className="grid gap-4 rounded-xl border border-border bg-background p-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Eyebrow>计费</Eyebrow>
                        <ChoiceChips value={purchase.billing} onSelect={(billing) => patchPurchase({ billing })} options={billingOptions} />
                        {purchase.billing === "PREPAID" ? (
                          <ChoiceChips
                            value={String(purchase.period_months)}
                            onSelect={(months) => patchPurchase({ period_months: Number(months) })}
                            options={[1, 3, 6, 12].map((months) => ({ id: String(months), label: `${months} 个月` }))}
                          />
                        ) : null}
                      </div>
                      <div className="space-y-1.5">
                        <Eyebrow>数量</Eyebrow>
                        <div className="flex items-center gap-2">
                          <Stepper value={purchase.count} min={1} max={9} onChange={(count) => patchPurchase({ count })} suffix="台" />
                          <span className="text-[10px] text-foreground-subtle">HA K3s 建议 3 台起</span>
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Eyebrow>系统盘</Eyebrow>
                        <ChoiceChips
                          value={String(purchase.disk_gb)}
                          onSelect={(disk) => patchPurchase({ disk_gb: Number(disk) })}
                          options={[40, 50, 100, 200].map((size) => ({ id: String(size), label: `${size} GB` }))}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Eyebrow>带宽</Eyebrow>
                        <ChoiceChips
                          value={String(purchase.bandwidth_mbps)}
                          onSelect={(bandwidth) => patchPurchase({ bandwidth_mbps: Number(bandwidth) })}
                          options={[1, 5, 10, 20].map((size) => ({ id: String(size), label: `${size} Mbps` }))}
                        />
                      </div>
                    </div>

                    <FactSheet
                      columns={3}
                      rows={[
                        { label: "实例名", value: autoName, mono: true, hint: "由厂商/地域自动生成，可读即可" },
                        { label: "登录用户", value: sshUserForImage(purchase.image_id || discovery.images?.[0]?.id || ""), mono: true, hint: "按镜像推导，不需要你填" },
                        { label: "SSH 密钥", value: "项目保险箱", hint: "购买后由保险箱注入，不经过对话" },
                      ]}
                    />

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        onClick={() => void requestQuote()}
                        disabled={busy === "quote" || !purchase.instance_type || !purchase.image_id}
                      >
                        {busy === "quote" ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Server className="mr-1 size-3.5" />}
                        {quote ? "重新报价" : "生成报价"}
                      </Button>
                      {!purchase.zone ? <span className="text-[10px] text-foreground-subtle">还没选可用区，报价会按默认可用区计算。</span> : null}
                    </div>

                    {quote ? (
                      <ApprovalCard
                        title={`购买 ${purchase.count} 台 ${purchase.instance_type}`}
                        subtitle={quote.quote.note || "价格来自云 API 的实时询价"}
                        cost={money(quote.quote.total_cents ?? quote.budget_cents, quote.quote.currency || "CNY")}
                        costHint={quote.quote.billing === "PREPAID" ? `一次性 · ${quote.quote.period_months || purchase.period_months} 个月` : "按量 · 每小时计费"}
                        approved={Boolean(approvalId)}
                        busy={busy === "approve" || busy === "buy"}
                        items={[
                          { label: "地域 / 可用区", value: `${purchase.region}${purchase.zone ? ` · ${purchase.zone}` : ""}` },
                          { label: "镜像", value: (discovery.images || []).find((item) => item.id === purchase.image_id)?.label || purchase.image_id },
                          { label: "规格", value: purchase.instance_type },
                          { label: "系统盘 / 带宽", value: `${purchase.disk_gb} GB · ${purchase.bandwidth_mbps} Mbps` },
                          { label: "计费", value: purchase.billing === "PREPAID" ? `包年包月 ${purchase.period_months} 个月` : "按量计费" },
                          { label: "数量", value: `${purchase.count} 台`, tone: "primary" },
                        ]}
                        impacts={[
                          "购买会真实扣费；按量计费在实例存活期间持续产生费用。",
                          "实例不会自动释放。验收完成后用回收计划销毁，否则账单继续。",
                          ...(quote.warnings || []),
                          ...(quote.quote.warnings || []),
                        ]}
                        onApprove={() => void approvePurchase()}
                        onCommit={() => void buyCompute()}
                        commitLabel={approvalId ? "执行购买" : "先批准再购买"}
                        onCancel={() => {
                          setQuote(null);
                          setApprovalId("");
                        }}
                      />
                    ) : null}

                    {bought.length ? (
                      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.05] p-3">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                          <ShieldCheck className="size-3.5" /> 已购买并登记
                        </div>
                        <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                          {bought.map((machine) => (
                            <div key={machine.id} className="flex items-center justify-between rounded-lg border border-border/70 bg-background px-2.5 py-1.5">
                              <span className="truncate text-[11px] text-foreground">{machine.name}</span>
                              <span className="font-mono text-[10px] text-foreground-subtle">{machine.host}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
            )}
          </Section>

          <Section
            title="接管已有实例"
            description="不购买任何东西：从账号里读取实例，登记成带归属的 SSH 目标。"
            actions={
              <Button variant="outline" size="sm" className="gap-1.5" onClick={() => void browseInstances()} disabled={busy === "instances"}>
                <RefreshCw className={cn("size-3.5", busy === "instances" && "animate-spin")} /> 读取实例
              </Button>
            }
          >
            {instances.length === 0 ? (
              <Empty>还没有读取实例。点右上角「读取实例」。</Empty>
            ) : (
              <>
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {instances.map((instance) => {
                    const active = picked.has(instance.id);
                    return (
                      <button
                        key={instance.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setPicked((currentSet) => {
                            const next = new Set(currentSet);
                            if (next.has(instance.id)) next.delete(instance.id);
                            else next.add(instance.id);
                            return next;
                          })
                        }
                        className={cn(
                          "flex min-w-0 flex-col gap-1 rounded-xl border p-3 text-left transition-all",
                          active ? "border-primary/60 bg-primary/[0.06]" : "border-border bg-background hover:-translate-y-px hover:border-primary/35",
                        )}
                      >
                        <div className="flex items-center gap-1.5">
                          <Server className={cn("size-3.5", active ? "text-primary" : "text-foreground-subtle")} />
                          <span className="min-w-0 truncate text-xs font-medium text-foreground">{instance.name || instance.id}</span>
                          <StatusPill tone={instance.status === "RUNNING" ? "success" : "warning"} className="ml-auto">
                            {instance.status === "RUNNING" ? "运行中" : instance.status}
                          </StatusPill>
                        </div>
                        <div className="font-mono text-[10px] text-foreground-subtle">
                          {instance.instance_type || "—"} · {instance.zone || instance.region}
                        </div>
                        <div className="font-mono text-[10px] text-foreground-subtle">
                          {instance.public_ip || instance.private_ip || "无地址"} · {sshUserForImage(instance.os || "")}
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <Button size="sm" onClick={() => void adopt()} disabled={!picked.size || busy === "adopt"}>
                    {busy === "adopt" ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Boxes className="mr-1 size-3.5" />}
                    登记选中的 {picked.size || 0} 台
                  </Button>
                  <span className="text-[10px] text-foreground-subtle">登录用户按镜像自动推导；密钥由保险箱在部署时注入。</span>
                </div>
              </>
            )}
          </Section>

          {/* 控制台任务排在功能之后：它是过程信息，不该抢占"买机器/收编"的首屏。 */}
          <CloudTaskList tasks={tasks} busy={busy} onAdvance={advance} />

          <AskDock
            title="让 Agent 处理云上的事"
            hint="报价、采购、收编、回收都能用一句话说清"
            suggestions={[
              { id: "audit", label: "巡检账号", prompt: `巡检 ${current.display_name} 账号：列出所有运行中的实例、未归属资源与近 7 天异常，并给出回收建议。` },
              { id: "network", label: "补齐网络", prompt: `为 ${current.display_name} 的当前项目准备一套最小网络（VPC/子网/安全组），先给方案再执行。` },
              { id: "reclaim", label: "生成回收计划", prompt: "扫描当前账号里未归属的资源，生成回收计划供我审批；网络资源默认保留。" },
            ]}
            onSubmit={(prompt) => props.onAsk?.(prompt)}
          />
        </>
      ) : null}
    </div>
  );
}
