/* eslint-disable max-lines -- 云账号页是一个整体状态机：账号、能力、任务、厂商轨、
   跨云对照、添加云共享同一份 vendors/selected。拆文件会把这套状态拆成多份副本，
   反而更容易出现"两个地方各自记着当前云"。 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  ArrowUpRight,
  Boxes,
  CloudCog,
  Loader2,
  MonitorSmartphone,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  ChevronDown,
  ChevronRight,
  Settings2,
  Check,
} from "lucide-react";
import { buildPoolPrompt, buildVendorMachinePrompt } from "./quickActions.js";
import { environmentLabel } from "./identityLabels.js";
import { buildTakeoverPrompt } from "./takeoverPrompt.js";
import { Button } from "@/components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText } from "./bridge.js";
import { Empty, Notice, Stat } from "./ui.js";
import {CloudToolsPanel} from "./CloudToolsPanel.js";
import { useCloudProviders, type CloudProviderStatus } from "./providers.js";
import {
  ChoiceChips,
  CollapsibleSection,
  EmptyAsk,
  MetricStrip,
  PageHeader,
  Section,
  StatusPill,
  type Tone,
} from "./workbench/cards.js";
import { CloudTaskList, type ConsoleTask } from "./workbench/CloudTaskList.js";
import { CloudVendorReference } from "./workbench/CloudVendorReference.js";
import { IdentityManager } from "./IdentityManager.js";

/**
 * 接管云：账号状态 + 已有资源盘点。
 *
 * 这里**只做只读事实与本地登记**，不是采购控制台。采购（报价 → 审批 → 购买）由
 * Vibe 会话驱动：会话里有 `rexyn_cloud_quote` / `rexyn_cloud_approve` /
 * `rexyn_cloud_buy` 三个工具，审批卡直接弹在会话之上。面板如果再造一套
 * 采集→报价→审批→购买的状态机，就等于开了第二个操控入口，审批语义、上下文和
 * 会话记录都会分叉——这也是本面板原来的采购区一直和桥接契约对不上、点了没反应
 * 的根本原因。面板只保留一句入口，把采购交回会话。
 */

/** 权限差集视图：与桥接 /identities 返回一致（只取本面板用到的字段）。 */
interface IdentityBinding {
  project_id: string;
  project_name?: string;
  environment: string;
}

interface IdentityPermissionView {
  identity: {
    id: string;
    name: string;
    kind: string;
    purpose: string;
    grants_source?: string;
    environment?: string;
    binding?: IdentityBinding | null;
  };
  grants: Array<{ policy_name: string; source: string; actions: string[] }>;
  capabilities: Array<{
    capability: string;
    title?: string;
    available: boolean;
    unknown?: boolean;
    missing: Array<{ action: string }> | null;
    blocked_by?: string;
  }>;
  grants_source?: string;
}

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
  identity?:{grant_playbook?:{configure_identity?:boolean}};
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
  /** 最近一次探活结果，跨重启保留。 */
  probe_ok?: boolean;
  probe_reason?: string;
  probe_error?: string;
  probe_at?: string;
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
  ssh_user?: string;
}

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

function toneOf(status: string): Tone {
  return STATUS_TONE[status] ?? "neutral";
}

function labelOf(status: string): string {
  return STATUS_LABEL[status] ?? status;
}

/** 账号卡的一句话状态：必须区分"没有密钥""未验证""失效""不可达"。 */
function credentialCopy(state: VendorState): string {
  if (state.status === "READY") {
    return "凭据核验通过";
  }
  if (state.status === "NEEDS_LOGIN") {
    return "需要核实当前身份与凭据";
  }
  if (state.status === "DEGRADED") {
    if (state.probe_error) {
      return "厂商 API 暂时不可达，密钥本身未必失效；网络恢复后会自动复核。";
    }
    return "密钥已保存，应用重启后还没复核过。点「验证 API」确认它是否仍然有效。";
  }
  return "尚未核验凭据";
}

function credentialPrompt(state: VendorState): string {
  const name = state.display_name;
  if (state.status === "NEEDS_LOGIN") {
    return `请核对${name}当前身份（vendor_id=${state.vendor_id}）的凭据、环境和换票状态。先用已登记的身份只读核验。不得未经批准轮换密钥或另建账号。`;
  }
  return buildTakeoverPrompt({ id: state.vendor_id, name, status: state.status });
}


/* ------------------------------------------------------------------ *
 * 多云预留：聚合条 / 厂商轨 / 跨云对照 / 添加云
 *
 * 这一层只认 vendors[] 与描述符里的字段，不含任何厂商分支——新增一朵云不需要
 * 改这里，注册适配器后自动出现在轨与对照表里。未接入的厂商来自 UI 目录
 * providers.ts（纯数据），以"待接入"只读呈现，不提供假的接管入口。
 * ------------------------------------------------------------------ */

const STATUS_DOT: Record<Tone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-destructive",
  primary: "bg-primary",
  neutral: "bg-foreground-subtle/60",
};

/** 需要人处理的状态：密钥失效、未授权、部分可用。 */
function needsAttention(status: string): boolean {
  return status === "NEEDS_LOGIN" || status === "NEEDS_CREDENTIAL" || status === "DEGRADED";
}

/** 多云总览：先回答"我有几朵云、哪朵坏了"，再让人点进具体那朵。 */
function CloudSummaryBar(props: {
  vendors: VendorState[];
  onAdd: () => void;
}): ReactElement {
  const ready = props.vendors.filter((vendor) => vendor.status === "READY").length;
  const attention = props.vendors.filter((vendor) => needsAttention(vendor.status)).length;
  const capabilities = props.vendors.reduce(
    (sum, vendor) => sum + vendor.capabilities.filter((item) => item.available).length,
    0,
  );
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-border bg-surface/50 px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
        <Stat label="已注册" value={`${props.vendors.length}`} hint={ready ? `${ready} 朵就绪` : "尚无就绪"} />
        <Stat
          label="需处理"
          value={`${attention}`}
          hint={attention ? "密钥/网络" : "无异常"}
          tone={attention ? "warning" : "default"}
        />
        <Stat label="可用能力" value={`${capabilities}`} hint="跨云合计" />
      </div>
      <Button variant="outline" size="sm" className="ml-auto gap-1.5" onClick={props.onAdd}>
        <Plus className="size-3.5" /> 添加云
      </Button>
    </div>
  );
}

/** 厂商轨：5–8 家也不挤占首屏；窄屏自动变成横向筹码。 */
function VendorRail(props: {
  vendors: VendorState[];
  selected: string;
  onSelect: (vendorId: string) => void;
  onAdd: () => void;
}): ReactElement {
  const move = (delta: number) => {
    const index = props.vendors.findIndex((vendor) => vendor.vendor_id === props.selected);
    const next = Math.min(Math.max(index + delta, 0), props.vendors.length - 1);
    const target = props.vendors[next];
    if (target) props.onSelect(target.vendor_id);
  };
  return (
    <div
      role="tablist"
      aria-label="云厂商"
      aria-orientation="vertical"
      className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0"
      onKeyDown={(event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowRight") {
          event.preventDefault();
          move(1);
        }
        if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
          event.preventDefault();
          move(-1);
        }
      }}
    >
      {props.vendors.map((vendor) => {
        const active = vendor.vendor_id === props.selected;
        return (
          <button
            key={vendor.vendor_id}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => props.onSelect(vendor.vendor_id)}
            className={cn(
              "flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors lg:w-full lg:shrink",
              active
                ? "border-primary/45 bg-primary/[0.07]"
                : "border-border bg-background hover:border-primary/25 hover:bg-surface",
            )}
          >
            <span
              aria-hidden
              className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOT[toneOf(vendor.status)])}
            />
            <span className="min-w-0 lg:flex-1">
              <span className={cn("block truncate text-xs", active ? "font-medium text-foreground" : "text-foreground")}>
                {vendor.display_name}
              </span>
              <span className="mt-0.5 hidden truncate text-[10px] text-foreground-subtle lg:block">
                {labelOf(vendor.status)}
                {vendor.account?.identity ? ` · ${vendor.account.identity.slice(0, 12)}` : ""}
              </span>
            </span>
            {needsAttention(vendor.status) ? (
              <span className="ml-auto size-1.5 shrink-0 rounded-full bg-warning" aria-label="需处理" />
            ) : null}
          </button>
        );
      })}

      <button
        type="button"
        onClick={props.onAdd}
        className="flex shrink-0 items-center gap-1.5 rounded-xl border border-dashed border-border px-3 py-2 text-[11px] text-foreground-subtle transition-colors hover:border-primary/35 hover:text-foreground lg:w-full lg:shrink"
      >
        <Plus className="size-3.5" /> 添加云
      </button>
    </div>
  );
}

/** 跨云能力对照：只有 ≥2 家时才出现，否则是噪音。 */
function CapabilityMatrix(props: { vendors: VendorState[]; selected: string }): ReactElement | null {
  const rows = useMemo(() => {
    const seen = new Map<string, string>();
    for (const vendor of props.vendors) {
      for (const item of vendor.capabilities) {
        if (!seen.has(item.capability)) {
          seen.set(item.capability, item.capability);
        }
      }
    }
    return [...seen.keys()].sort();
  }, [props.vendors]);

  if (props.vendors.length < 2) return null;

  return (
    <CollapsibleSection
      title="跨云能力对照"
      description="同一项能力在不同云上的可用性。空表示该厂商未声明或不支持；这不是采购建议。"
      summary={[`${props.vendors.length} 朵云`, `${rows.length} 项能力`]}
    >
      <div className="w-full overflow-x-auto">
        <table className="w-full table-fixed border-collapse text-[11px]">
          <colgroup>
            <col style={{ width: "34%" }} />
            {props.vendors.map((vendor) => (
              <col key={vendor.vendor_id} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-surface px-2 py-1.5 text-left font-medium text-foreground-subtle">
                能力
              </th>
              {props.vendors.map((vendor) => (
                <th
                  key={vendor.vendor_id}
                  className={cn(
                    "whitespace-nowrap px-2 py-1.5 text-center font-medium",
                    vendor.vendor_id === props.selected ? "text-foreground" : "text-foreground-subtle",
                  )}
                >
                  <span className="inline-flex items-center gap-1">
                    <span className={cn("size-1.5 rounded-full", STATUS_DOT[toneOf(vendor.status)])} aria-hidden />
                    {vendor.display_name}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((capability) => {
              const flags = props.vendors.map(
                (vendor) => vendor.capabilities.find((item) => item.capability === capability)?.available ?? false,
              );
              const anyAvailable = flags.some(Boolean);
              return (
                <tr key={capability} className="border-t border-border/60">
                  <td className="sticky left-0 z-10 bg-surface px-2 py-1.5 font-mono text-[10px] text-foreground">
                    {capability}
                  </td>
                  {flags.map((available, index) => (
                    <td key={index} className="px-2 py-1.5 text-center">
                      <span
                        className={cn(
                          available ? "text-success" : "text-foreground-subtle/50",
                          !anyAvailable && "opacity-60",
                        )}
                        aria-label={available ? "可用" : "不可用"}
                      >
                        {available ? "✓" : "–"}
                      </span>
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </CollapsibleSection>
  );
}

/**
 * 添加云：已接入的厂商已在轨上，这里只列"还没接管"的目录项。
 * 目录是纯数据（providers.ts），接入状态决定能不能点——不写任何厂商分支。
 */
function AddCloudDialog(props: {
  open: boolean;
  vendors: VendorState[];
  onClose: () => void;
  onAsk: (prompt: string) => void;
}): ReactElement | null {
  const catalog=useCloudProviders(props.open);
  if (!props.open) return null;
  const connected = new Set(props.vendors.map((vendor) => vendor.vendor_id));
  const candidates = catalog.providers.filter((provider) => !connected.has(provider.id));
  const STATUS_COPY: Record<CloudProviderStatus, { label: string; tone: Tone }> = {
    available: { label: "可接管", tone: "success" },
    adapting: { label: "接入中", tone: "warning" },
    planned: { label: "计划中", tone: "neutral" },
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>添加云</DialogTitle>
          <DialogDescription>
            接入一朵新云需要适配器就绪。计划中的厂商先在这里可见，接入后会自动出现在左侧轨道里。
          </DialogDescription>
        </DialogHeader>

        {catalog.error?<div role="alert" className="text-xs text-destructive">{catalog.error}</div>:!catalog.loaded?<span role="status">正在读取厂商…</span>:candidates.length === 0 ? (
          <p className="text-xs text-foreground-subtle">所有适配器已在账号列表中。</p>
        ) : (
          <ul className="grid gap-2">
            {candidates.map((provider) => {
              const status = STATUS_COPY[provider.status];
              const actionable = provider.status === "available";
              return (
                <li
                  key={provider.id}
                  className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-background px-3 py-2"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium text-foreground">{provider.label}</span>
                    <span className="mt-0.5 block text-[10px] leading-relaxed text-foreground-subtle">
                      {provider.note}
                    </span>
                  </span>
                  <StatusPill tone={status.tone}>{status.label}</StatusPill>
                  <Button
                    size="sm"
                    variant={actionable ? "default" : "outline"}
                    disabled={!actionable}
                    title={actionable ? undefined : "适配器未就绪，暂不能接管"}
                    onClick={() =>
                      props.onAsk(
                        buildTakeoverPrompt({ id: provider.id, name: provider.label }),
                      )
                    }
                  >
                    {actionable ? "接管" : "待接入"}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}

        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={props.onClose}>
            关闭
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** 当前云上下文：让页面级快捷入口知道"现在在说哪朵云"。 */
export interface CloudVendorContext {
  id: string;
  name: string;
  status: string;
  /** 已接管的云数量；>1 时跨云动作才有意义。 */
  total: number;
}

export function RexynCloudPanel(props: {
  /** 被外层容器包裹时（快捷动作带 + 面板合成一块），去掉重复的眉标与顶部留白。 */
  embedded?: boolean;
  onAsk?: (prompt: string) => void;
  /**
   * 意图化入口：接管、接入机器、跨云盘点需要启用不同的能力集，
   * 只传 prompt 的话调用方无法区分，chips 也会跟着错。
   */
  onAskIntent?: (intent: "takeover" | "machine" | "pool" | "grant", prompt: string) => void;
  /** 选中云变化时上报，供页面级动作生成 vendor-aware 的提示词。 */
  onVendorContext?: (context: CloudVendorContext | null) => void;
  /** 上次选中的云：离开页面再回来不该跳回第一朵。 */
  initialVendor?: string;
  /** 全局身份页跳过来时预选的子身份（只在挂载时生效）。 */
  initialIdentity?: string;
  /** 跳到「身份」页：权限与绑定都在那里管。 */
  onOpenIdentities?: () => void;
}): ReactElement {
  const [vendors, setVendors] = useState<VendorState[]>([]);
  const [selected, setSelected] = useState("");
  const [tasks, setTasks] = useState<ConsoleTask[]>([]);
  const [instancePage, setInstancePage] = useState<{ scope: string; rows: CloudInstance[] }>();
  const instanceRequest = useRef(0);
  const identityRequest = useRef(0);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [identityViews, setIdentityViews] = useState<IdentityPermissionView[]>([]);
  const [identityManagerOpen, setIdentityManagerOpen] = useState(false);
  const [activeIdentity, setActiveIdentity] = useState(props.initialIdentity ?? "");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [region, setRegion] = useState("");
  // 首次拉取是否成功过：Bridge 刚起时请求会失败或返回空，这时不能直接喊"还没有接管任何云"。
  const [loaded, setLoaded] = useState(false);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  // initialVendor 只在挂载时有效：用 ref 固定，避免把它塞进 useCallback 依赖后
  // 每次父组件重渲染都重建 refresh、触发一轮多余拉取。
  const initialVendorRef = useRef(props.initialVendor ?? "");
  // 与 initialVendor 同理：预选身份只在挂载时有效，塞进依赖会让请求回调反复重建。
  const initialIdentityRef = useRef(props.initialIdentity ?? "");
  // attempt 用于启动竞态下的自动重试：应用冷启动时 Bridge 可能还没监听，
  // 或适配器还没注册完——这时"空列表"不等于"没有接管任何云"。
  const refresh = useCallback(async (attempt = 0) => {
    if (retryTimer.current) {
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
    const retry = (delayMs: number, nextAttempt: number) => {
      retryTimer.current = setTimeout(() => void refresh(nextAttempt), delayMs);
    };
    try {
      const payload = await bridge<{ vendors: VendorState[] }>("/api/cloud/vendors");
      const vendors = (payload.vendors??[]).filter(item=>!!item?.descriptor&&!!item.vendor_id).map(item=>({...item,capabilities:item.capabilities??[]}));
      setVendors(vendors);
      setError("");
      setLoaded(true);
      const first = vendors[0];
      setSelected(current=>{
        const wanted=current||initialVendorRef.current;
        return wanted?vendors.find(row=>row.vendor_id===wanted)?.vendor_id??"":first?.vendor_id??"";
      });
      // 空列表可能只是"还没注册完"：前两次快重试，第三次起认账为空。
      if (vendors.length === 0 && attempt < 2) {
        retry(600 * (attempt + 1), attempt + 1);
      }
    } catch (cause) {
      setError(errorText(cause));
      if (attempt < 4) {
        retry(400 * (attempt + 1), attempt + 1);
      }
    }
  }, []);

  const refreshPermissions = useCallback(async (vendorID: string) => {
    const ticket = ++identityRequest.current;
    if (!vendorID) {
      setIdentityViews([]);
      return;
    }
    try {
      const payload = await bridge<{ identities: IdentityPermissionView[] }>(
        `/api/cloud/vendors/${vendorID}/identities`,
      );
      if (ticket !== identityRequest.current) return;
      setIdentityViews(payload.identities || []);
      setActiveIdentity(
        (current) =>
          (payload.identities?.some((item) => item.identity.id === current) ? current : "") ||
          (payload.identities?.some((item) => item.identity.id === initialIdentityRef.current)
            ? initialIdentityRef.current
            : "") ||
          (payload.identities?.length === 1 ? payload.identities[0]?.identity.id : "") ||
          "",
      );
    } catch {
      // 权限拉不到不阻塞主面板：身份是增强信息，不是必需事实。
      if (ticket !== identityRequest.current) return;
      setIdentityViews([]);
      setActiveIdentity("");
    } finally {
      // 身份是增强信息：拉不到就保持空，不阻塞主面板。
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

    return () => {
      if (retryTimer.current) clearTimeout(retryTimer.current);
    };
  }, [refresh, refreshTasks]);

  const current = useMemo(() => vendors.find((vendor) => vendor.vendor_id === selected), [vendors, selected]);

  // 页面级快捷入口（接管云账号/盘点资源池）要知道"当前是哪朵云"，
  // 快捷动作只针对显式选定的云。
  const allowPurchase=!!current?.descriptor.capabilities?.some(item=>item.capability==="compute.buy");
  const canManageIdentity=current?.descriptor.identity?.grant_playbook?.configure_identity===true;
  const onVendorContext = props.onVendorContext;
  useEffect(() => {
    onVendorContext?.(
      current
        ? { id: current.vendor_id, name: current.display_name, status: current.status, total: vendors.length }
        : null,
    );
  }, [current, vendors.length, onVendorContext]);

  // 切换云厂商必须隔离上下文：实例列表与勾选属于上一朵云，留着会张冠李戴。
  useEffect(() => {
    setRegion("");
    setActiveIdentity("");
    setIdentityViews([]);
    void refreshPermissions(selected);
  }, [selected, refreshPermissions]);

  // 地域只用于「读取实例」。优先用厂商实时返回的列表（有的云地域会增减），
  // 拿不到时回退描述符里的静态表——两者对调用方是同一种东西。
  const [liveRegions, setLiveRegions] = useState<Array<{ id: string; label: string }>>([]);
  useEffect(() => {
    const vendorID = current?.vendor_id;
    setLiveRegions([]);
    if (!vendorID||!activeIdentity) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const payload = await bridge<{ regions: Array<{ id: string; label: string }> }>(
          `/api/cloud/regions?vendor_id=${encodeURIComponent(vendorID)}&identity_id=${encodeURIComponent(activeIdentity)}`,
        );
        if (!cancelled) setLiveRegions(payload.regions ?? []);
      } catch {
        // 拿不到实时列表不算错误：回退静态表即可。
        if (!cancelled) setLiveRegions([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [current?.vendor_id, current?.status, activeIdentity]);

  const regionOptions = liveRegions.length
    ? liveRegions
    : (current?.descriptor.regions ?? []).map((id) => ({ id, label: id }));
  const regions = regionOptions.map((option) => option.id);
  const activeRegion = region && regions.includes(region) ? region : regions[0] || "";
  // 选中身份必须随查询与收编一起提交。地域或身份切换后旧列表和迟到回包均失效。
  const instanceScope = JSON.stringify([selected, activeIdentity, activeRegion]);
  const instances = instancePage?.scope === instanceScope ? instancePage.rows : [];
  const [login,setLogin]=useState<string>();
  const hints=new Set(instances.filter(instance=>picked.has(instance.id)).map(instance=>instance.ssh_user??""));
  const user=login??(hints.size===1?[...hints][0]??"":"");
  useEffect(() => {
    instanceRequest.current++;
    setNotice("");
    setLogin(undefined);
    setInstancePage(undefined);
    setPicked(new Set());
    setBusy((value) => value === "instances" ? "" : value);
  }, [instanceScope]);

  // 控制台任务属于具体厂商：禁止跨厂商展示任务。
  // 未标明归属的历史记录无法证明属于当前账号。
  const vendorTasks = useMemo(
    () => tasks.filter((task) => task.vendor_id === selected),
    [tasks, selected],
  );
  const activeTasks = vendorTasks.filter((task) =>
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
          ? "控制台页面已就绪，登录与权限需按原身份核验。"
          : "已打开控制台。登录与 MFA 由你完成；之后 Agent 会在同一个标签页里创建角色与临时凭证。",
      );
      await refreshTasks();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }

  async function verifyKey(): Promise<void> {
    const marker=instanceRequest.current;
    if (identityViews.length>1&&!activeIdentity){setError("请先选择要核验的身份");return;}
    setBusy("verify");
    setError("");
    setNotice("");
    try {
      const result = await bridge<{ ok: boolean; error?: string }>("/api/cloud/verify", "POST", {
        vendor_id: selected,identity_id:activeIdentity,
      });
      if(instanceRequest.current!==marker)return;
      setNotice(result.ok ? "探活通过，密钥可用。" : result.error || "探活未通过，密钥可能已失效。");
      await refresh();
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

  /* ---------- 实例收编 ---------- */

  async function browseInstances(): Promise<void> {
    setLogin(undefined);
    if(!activeIdentity||!activeRegion){setError("请选择已登记身份和地域");return;}
    const ticket = ++instanceRequest.current;
    setBusy("instances");
    setError("");
    setInstancePage(undefined);
    setPicked(new Set());
    try {
      const query = new URLSearchParams({ vendor_id: selected, region: activeRegion, identity_id: activeIdentity });
      const payload = await bridge<{ instances: CloudInstance[];complete:boolean;vendor_id:string;identity_id:string;region:string }>(
        `/api/cloud/instances?${query}`,
      );
      if (ticket !== instanceRequest.current) return;
      if(!payload.complete||payload.identity_id!==activeIdentity||payload.vendor_id!==selected||payload.region!==activeRegion||!Array.isArray(payload.instances)){
        throw new Error("云实例清单不完整或身份、地域已变化，请重新盘点");
      }
      setInstancePage({ scope: instanceScope, rows: payload.instances });
      setNotice("");
    } catch (cause) {
      if (ticket === instanceRequest.current) setError(errorText(cause));
    } finally {
      if (ticket === instanceRequest.current) setBusy("");
    }
  }

  async function adopt(): Promise<void> {
    if (!activeIdentity || !user.trim() || !picked.size || !instances.length || ![...picked].every((id) => instances.some((item) => item.id === id))) return;
    setBusy("adopt");
    setError("");
    try {
      const first = instances.find((instance) => picked.has(instance.id));
      const payload = await bridge<{ machines?: unknown[]; missing?: string[] }>(
        "/api/cloud/instances/adopt",
        "POST",
        {
          vendor_id: selected,
          identity_id: activeIdentity,
          region: first?.region || activeRegion,
          instance_ids: Array.from(picked),
          user:user.trim(),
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

  return (
    <div className={cn("flex min-w-0 flex-col text-foreground", props.embedded ? "gap-4" : "gap-5")}>
      <PageHeader
        {...(props.embedded ? {} : { eyebrow: "接管云" })}
        title="云账号与计算资源"
        description="账号状态与已有资源盘点；接管（建角色 + 临时凭证）与采购、部署都在会话里完成。"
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

      {notice ? <Notice tone="ok">{notice}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}

      {vendors.length > 0 ? (
        <CloudSummaryBar vendors={vendors} onAdd={() => setAddOpen(true)} />
      ) : null}

      <CloudToolsPanel />
      {!current && !loaded ? (
        <div className="rounded-2xl border border-dashed border-border px-4 py-6 text-xs text-foreground-subtle">
          正在连接本机 Bridge…
        </div>
      ) : null}

      {!current && loaded ? (
        <EmptyAsk
          icon={<CloudCog className="size-4" />}
          title="还没有接管任何云"
          description="选一家云开始：Agent 会打开控制台、引导你登录，然后自己创建角色与只能换票的引导凭据。以后接第二家、第三家都走同一个入口。"
          action={
            <Button size="sm" className="gap-1.5" onClick={() => setAddOpen(true)}>
              <Plus className="size-3.5" /> 选择云厂商
            </Button>
          }
        />
      ) : null}

      {/* 跨云入口：刻意独立于任何一朵云。它只产清单，不接入资源——
          接入必须回到具体那一朵云，因为 SSH 凭据按云隔离。 */}
      {current ? (
        <button
          type="button"
          onClick={() =>
            props.onAskIntent?.(
              "pool",
              buildPoolPrompt(vendors.map((vendor) => ({ id: vendor.vendor_id, name: vendor.display_name }))),
            )
          }
          className="group flex w-full items-center gap-3 rounded-xl border border-border bg-gradient-to-r from-surface/80 to-transparent px-3 py-2.5 text-left transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-foreground-subtle transition-colors group-hover:text-foreground">
            <Boxes className="size-4" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-foreground">
              盘点资源池
              <span className="rounded-full border border-border bg-background px-1.5 py-0.5 text-[10px] font-normal text-foreground-subtle">
                跨云 · {vendors.length} 朵
              </span>
            </span>
            <span className="mt-0.5 block text-[11px] leading-relaxed text-foreground-subtle">
              逐朵盘点未归属与可回收资源，再合并成一张清单；跨云部署项目按它挑机器。
            </span>
          </span>
          <ArrowUpRight
            className="size-3.5 shrink-0 text-foreground-subtle/60 transition-colors group-hover:text-foreground"
            aria-hidden="true"
          />
        </button>
      ) : null}

      {current ? (
        <div className="grid gap-5 lg:grid-cols-[224px_minmax(0,1fr)]">
          <VendorRail
            vendors={vendors}
            selected={selected}
            onSelect={setSelected}
            onAdd={() => setAddOpen(true)}
          />
          <div className="grid min-w-0 gap-5">
          {/* 本云操作：接管、接机器都作用在这一朵云上，所以放在它的专属区域顶部，
              而不是页面级横幅——那样容易被读成"对全部云生效"。 */}
          <div className="flex min-h-14 flex-wrap items-center gap-2 rounded-xl border border-border bg-surface px-3.5 py-3">
            <span className="text-[11px] font-medium text-foreground-subtle">
              {current.display_name} · 本云操作
            </span>
            <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
            <Button
              size="sm"
              className="h-8 cursor-pointer gap-1.5"
              onClick={() =>
                props.onAskIntent?.(
                  "takeover",
                  buildTakeoverPrompt({ id: current.vendor_id, name: current.display_name, status: current.status }),
                )
              }
            >
              <Sparkles className="size-3.5" /> {canManageIdentity?"接管云账号":"核对云身份"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8 cursor-pointer gap-1.5 hover:border-foreground/30 hover:bg-surface-hover"
              onClick={() =>
                props.onAskIntent?.(
                  "machine",
                  buildVendorMachinePrompt({ id: current.vendor_id, name: current.display_name }),
                )
              }
            >
              <Server className="size-3.5" /> 接入机器
            </Button>
            <span className="ml-auto hidden text-[10px] text-foreground-subtle sm:block">
              密钥、实例与机器都归属本云
            </span>
          </div>

          <IdentityManager
            open={identityManagerOpen}
            vendorId={current?.vendor_id ?? ""}
            vendorName={current?.display_name ?? ""}
            activeIdentity={activeIdentity}
            onClose={() => setIdentityManagerOpen(false)}
            onSelect={(identityId) => {
              setActiveIdentity(identityId);
              setIdentityManagerOpen(false);
              if (current) void refreshPermissions(current.vendor_id);
            }}
            onAskIntent={(identity, mode) => {
              if (!current) return;
              setActiveIdentity(identity.id);
              setIdentityManagerOpen(false);
              if (mode === "grant") {
                // 与身份页同一出处：提示词由后端按该云剧本渲染。
                void bridge<{ prompt: string }>(
                  `/api/cloud/vendors/${current.vendor_id}/grant-prompt?identity_id=${encodeURIComponent(identity.id)}`,
                )
                  .then((payload) => props.onAskIntent?.("grant", payload.prompt))
                  .catch((cause) => setError(errorText(cause)));
                return;
              }
              const prompt =
                `${buildTakeoverPrompt({id:current.vendor_id,name:current.display_name,status:current.status})}\n\n` +
                `目标身份：${identity.id}（名为 ${identity.name}，已在本机登记）。` +
                "只接管这个身份：不要复用或覆盖其它身份，保存密钥时带 identity_id=" + identity.id + "，" +
                "结尾调用 grants/sync 写回策略。";
              props.onAskIntent?.("takeover", prompt);
            }}
          />

          {/* 子身份：这里只回答"现在用谁、它绑了哪个项目"。
              策略/动作/缺口明细与「补齐权限」已移到「身份」页——
              权限是身份维度的属性，不是云账号卡片的附属信息。 */}
          {(() => {
            const view = identityViews.find((item) => item.identity.id === activeIdentity);
            if (!identityViews.length) return null;
            const environment = view?.identity.environment;
            const binding = view?.identity.binding;
            return (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface px-3.5 py-2.5">
                <span className="text-[11px] font-medium text-foreground-subtle">子身份</span>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 cursor-pointer gap-1 px-2 text-xs font-normal"
                      aria-label="选择子身份"
                    >
                      {view?.identity.name??"选择身份"}
                      <ChevronDown className="size-3 text-foreground-subtle" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-56">
                    <DropdownMenuLabel className="text-[10px] uppercase tracking-wide text-foreground-subtle">
                      子身份
                    </DropdownMenuLabel>
                    {identityViews.map((item) => (
                      <DropdownMenuItem
                        key={item.identity.id}
                        className="cursor-pointer text-xs"
                        onSelect={() => {
                          setActiveIdentity(item.identity.id);
                          if (current) void refreshPermissions(current.vendor_id);
                        }}
                      >
                        <span className="flex-1 truncate">{item.identity.name}</span>
                        {item.identity.environment ? (
                          <span className="text-[10px] text-foreground-subtle">
                            {environmentLabel(item.identity.environment)}
                          </span>
                        ) : null}
                        {item.identity.id === view?.identity.id ? (
                          <Check className="ml-1 size-3" />
                        ) : null}
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="cursor-pointer text-xs"
                      onSelect={() => setIdentityManagerOpen(true)}
                    >
                      <Settings2 className="mr-1 size-3" />
                      管理身份
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                {environment ? (
                  <span className="rounded border border-border bg-background px-1.5 py-0.5 text-[10px] text-foreground-subtle">
                    {environmentLabel(environment)}
                  </span>
                ) : null}
                <span className="text-[11px] text-foreground-subtle">
                  {view?(binding ? `已绑定 ${binding.project_name || binding.project_id}` : "未绑定项目"):""}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-auto h-7 cursor-pointer gap-1 text-[11px]"
                  onClick={() => props.onOpenIdentities?.()}
                >
                  权限与绑定
                  <ChevronRight className="size-3" />
                </Button>
              </div>
            );
          })()}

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
                    {credentialCopy(current)}
                  </p>
                  {current.last_error ? (
                    // 后端 nextStep 是给 Agent/排查用的长文案；界面只留第一句，
                    // 完整内容放 title，避免把一段操作手册塞进账号卡。
                    <p
                      className="mt-1 truncate text-[10px] text-foreground-subtle"
                      title={current.last_error}
                    >
                      {current.last_error.split("（")[0]}
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {current.status === "READY" || current.status === "DEGRADED" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5"
                    onClick={() => void verifyKey()}
                    disabled={busy === "verify" || (identityViews.length>1&&!activeIdentity)}
                  >
                    {busy === "verify" ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="size-3.5" />
                    )}
                    验证 API
                  </Button>
                ) : null}
                {current.status === "READY"||!canManageIdentity ? null : (
                  <Button
                    variant="default"
                    size="sm"
                    className="gap-1.5"
                    onClick={() => props.onAsk?.(credentialPrompt(current))}
                  >
                    <Sparkles className="size-3.5" />
                    {current.status === "NEEDS_LOGIN" ? "让 Agent 修复密钥" : "让 Agent 创建密钥"}
                  </Button>
                )}
              </div>
            </div>

            <div className="mt-3">
              <MetricStrip
                items={[
                  { label: "能力", value: `${current.capabilities.filter((item) => item.available).length}/${current.capabilities.length}`, hint: "可用 / 全部" },
                  { label: "控制台任务", value: String(activeTasks.length), hint: activeTasks.length ? "进行中" : "无进行中" },
                  { label: "计费口径", value: current.descriptor.billing.postpaid_label || "—", hint: allowPurchase?"报价按此口径":"只读" },
                ]}
              />
            </div>
          </div>

          {allowPurchase?<Section
            title="购买云服务器"
            description="采购只在会话里发生：Agent 读实时可售清单、报价，审批卡直接弹在会话之上。"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border bg-surface/40 px-4 py-3">
              <div className="min-w-0">
                <p className="text-xs font-medium text-foreground">需要新机器时，在会话里说一句就行</p>
                <p className="mt-1 text-[11px] leading-relaxed text-foreground-subtle">
                  报价 → 审批 → 购买由 Agent 串起来：金额先读给你听，扣费前你在审批卡上点一次；
                  买完的机器自动登记，出现在下方「接管已有实例」。
                </p>
              </div>
              <Button
                size="sm"
                className="gap-1.5"
                disabled={!activeIdentity}
                onClick={() =>
                  props.onAsk?.(
                    `请在当前云 ${current.vendor_id} 和已选身份 ${activeIdentity} 下先核对项目、环境、需求与预算，读取可售资源并报价。仅在本次桌面费用审批通过后执行，不重复采购。`,
                  )
                }
              >
                <Sparkles className="size-3.5" /> 在会话里购买
              </Button>
            </div>
          </Section>:null}

          <Section
            title="接管已有实例"
            description="不购买任何东西：从账号里读取实例，登记成带归属的 SSH 目标。"
            actions={
              <Button variant="outline" size="sm" className="gap-1.5" onClick={() => void browseInstances()} disabled={busy === "instances" || !activeIdentity || !activeRegion}>
                <RefreshCw className={cn("size-3.5", busy === "instances" && "animate-spin")} /> 读取实例
              </Button>
            }
          >
            {regions.length ? (
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-foreground-subtle">地域</span>
                <ChoiceChips
                  value={activeRegion}
                  onSelect={(next) => {
                    setRegion(next);
                  }}
                  options={regionOptions.map((option) => ({ id: option.id, label: option.label || option.id }))}
                />
              </div>
            ) : null}
            {instances.length === 0 ? (
              <Empty>{!activeIdentity?"请选择当前云身份":busy==="instances"?"正在读取实例…":instancePage?.scope===instanceScope?"当前身份在所选地域没有实例":"尚未读取实例"}</Empty>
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
                        onClick={() => {
                          setLogin(undefined);
                          setPicked((currentSet) => {
                            const next = new Set(currentSet);
                            if (next.has(instance.id)) next.delete(instance.id);
                            else next.add(instance.id);
                            return next;
                          });
                        }}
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
                          {instance.public_ip || instance.private_ip || "无地址"} · {instance.ssh_user||"待确认 SSH 用户"}
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                 {picked.size?<label className="flex flex-wrap items-center gap-2 text-ui-sm">SSH 用户<input className="min-h-8 w-44 max-w-full rounded-lg border border-border bg-background px-2" autoCapitalize="none" autoCorrect="off" value={user} placeholder="按主机登录配置确认" onChange={event=>setLogin(event.target.value)}/></label>:null}
                  <Button size="sm" onClick={() => void adopt()} disabled={!picked.size || !user.trim() || !activeIdentity || busy === "adopt"}>
                    {busy === "adopt" ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Boxes className="mr-1 size-3.5" />}
                    登记选中的 {picked.size || 0} 台
                  </Button>
                  <span className="text-[10px] text-foreground-subtle">登录密钥由项目保险箱提供</span>
                </div>
              </>
            )}
          </Section>

          <CloudVendorReference vendor={current} />
          {/* 控制台任务排在功能之后：它是过程信息，不该抢占"买机器/收编"的首屏。 */}
          <CloudTaskList tasks={vendorTasks} busy={busy} onAdvance={advance} />

          <CapabilityMatrix vendors={vendors} selected={selected} />
          </div>
        </div>
      ) : null}

      <AddCloudDialog
        open={addOpen}
        vendors={vendors}
        onClose={() => setAddOpen(false)}
        onAsk={(prompt) => {
          setAddOpen(false);
          props.onAsk?.(prompt);
        }}
      />
    </div>
  );
}
