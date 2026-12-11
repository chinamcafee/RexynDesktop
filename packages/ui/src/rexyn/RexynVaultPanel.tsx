/* eslint-disable max-lines -- 凭据保险箱是独立一级板块：概览、本机、部署项目、独立会话、未归属五个分区共享同一份索引与弹窗状态；拆文件会把这套状态机拆散。 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  AlertTriangle,
  Archive,
  Cable,
  ArrowRightLeft,
  Download,
  FolderOpen,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  ScanLine,
  Search,
  Upload,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog.js";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import { Input } from "@/components/ui/input.js";
import { ChoiceChips } from "./workbench/cards.js";
import { cn } from "@/components/lib/utils.js";
import { useOptionalPlatform } from "@/hooks/usePlatform.js";
import { bridge, errorText, formatBytes, formatTime } from "./bridge.js";
import { Empty, Notice, Panel, Stat, TABLE_CELL, TABLE_HEAD } from "./ui.js";

/**
 * 凭据保险箱（一级板块）。
 *
 * 它不是 RexynOps 的子页面：部署项目与独立会话的凭据都属于设备，和“当前选中哪个
 * 项目”无关。页面按归属分成五个平级分区，默认落在概览：
 *
 *   概览     全部条目的汇总 + 项目/会话两个入口
 *   本机     设备级凭据（云 API 密钥引用、部署产出）
 *   独立会话 按会话工作区分区，会话删除后转未归属
 *   部署项目 按部署项目分区，同名文件互不覆盖
 *   未归属   已归档、等待认领或清理的会话凭据
 *
 * 分区各自维护自己的选中项，不在同一张表里混排，避免“这条凭据到底属于谁”的歧义。
 */

interface VaultOrigin {
  kind: string;
  id: string;
  name?: string;
  path?: string;
  entries: number;
  secrets: number;
  lastAt?: string;
  archivedAt?: string;
}

interface VaultEntry {
  id: string;
  originKind: string;
  originId: string;
  originName?: string;
  originPath?: string;
  relPath: string;
  kind: string;
  label: string;
  purpose: string;
  sensitivity: string;
  aiAccess: string;
  consumer?: string;
  storage?: string;
  exportPolicy?: string;
  regenerable: boolean;
  checksum?: string;
  sizeBytes: number;
  fileMode?: string;
  status: string;
  archivedAt?: string;
  externalPath?: string;
  tags: string[];
  sceneAction?: string;
  scenePlanId?: string;
  sceneTrigger?: string;
  createdAt: string;
}

interface VaultSummary {
  root: string;
  scope: string;
  counts: { total: number; full: number; metadataOnly: number; denied: number; secrets: number };
  byOrigin: VaultOrigin[];
  lastScanAt: string;
  settings: { backupDir: string; lastExportAt: string };
}

interface ScanResult {
  origin: string;
  scanned: number;
  registered: number;
  untracked: string[];
  modified: string[];
  missing: string[];
  symlinks: string[];
  tooLarge: string[];
  scannedAt?: string;
}

interface AnomalyOrigin {
  origin: string;
  scannedAt: string;
  scanned: number;
  untracked: string[];
  modified: string[];
  missing: string[];
  symlinks: string[];
  tooLarge: string[];
}

interface Anomalies {
  origins: AnomalyOrigin[];
  totals: {
    untracked: number;
    modified: number;
    missing: number;
    symlinks: number;
    tooLarge: number;
  };
}

interface BundleImportResult {
  mode: string;
  entries: Array<{
    relPath: string;
    kind: string;
    consumer: string;
    storage: string;
    action: string;
    target: string;
  }>;
  applied: number;
  skipped: number;
  backupDir?: string;
}

interface ExportResult {
  skipped?: string[];
  path: string;
  origin: string;
  entries: number;
  bytes: number;
  exportedAt: string;
}

interface ExportRef {
  origin: string;
  relPath: string;
}

/** 一次导出的选择：单项、多选、某个分区全部，或全库。 */
interface ExportSelection {
  origin?: string;
  entries?: ExportRef[];
  label: string;
}

interface PromoteProject {
  id: string;
  name: string;
  environment: string;
}

/** 归入项目的来源：可以是一条条目，也可以是整个会话/未归属范围。 */
interface PromoteTarget {
  originKind: string;
  originId: string;
  originName?: string;
  originPath?: string;
}

type VaultSection = "overview" | "device" | "sessions" | "projects" | "unassigned" | "sync";

const SECTIONS: { id: VaultSection; label: string }[] = [
  { id: "overview", label: "概览" },
  { id: "device", label: "本机" },
  { id: "sessions", label: "独立会话" },
  { id: "projects", label: "部署项目" },
  { id: "unassigned", label: "未归属" },
  { id: "sync", label: "同步" },
];

const SECTION_COPY: Record<
  Exclude<VaultSection, "overview" | "sync">,
  { title: string; description: string; empty: string }
> = {
  device: {
    title: "本机",
    description: "设备级凭据：云厂商 API 密钥引用、部署产出、审批材料。不属于任何项目或会话。",
    empty: "本机还没有凭据。部署一次应用到本机，或在会话里导入密钥后会出现在这里。",
  },
  sessions: {
    title: "独立会话",
    description:
      "按会话工作区分区。会话被删除后，这里的条目会转入「未归属」并保留 30 天，不会跟着工作区消失。",
    empty: "独立会话还没有产生凭据。部署 kkRepo 或采购主机后，私钥与登录信息会自动收进来。",
  },
  projects: {
    title: "部署项目",
    description: "按部署项目分区，每个项目独立索引；不同项目里的同名文件互不覆盖。",
    empty: "还没有项目凭据。项目部署成功后，或把会话/未归属条目「归入项目」后会出现在这里。",
  },
  unassigned: {
    title: "未归属",
    description: "会话删除后保留的凭据。可在保留期内归入项目，或到期后清理。",
    empty: "没有待认领的条目。",
  },
};

const ACCESS_LABEL: Record<string, string> = {
  full: "AI 可读全文",
  "metadata-only": "仅元数据",
  deny: "完全禁止",
};

const CONSUMER_LABEL: Record<string, string> = {
  desktop: "RexynDesktop 凭据",
  bridge: "Bridge 凭据",
  shared: "共用凭据",
};

const STORAGE_LABEL: Record<string, string> = {
  vault: "保险箱",
  bridge: "Bridge 凭据库",
};

const EXPORT_LABEL: Record<string, string> = {
  open: "可明文导出",
  sealed: "需加密导出",
  forbidden: "禁止导出",
};

const EXPORT_TONE: Record<string, string> = {
  open: "text-foreground-subtle",
  sealed: "text-foreground-subtle",
  forbidden: "text-destructive",
};

/** 消费者徽章：Bridge 与 Desktop 的凭据必须一眼可分。 */
function ConsumerBadge(props: { consumer?: string }): ReactElement {
  const consumer = props.consumer || "desktop";
  const tone =
    consumer === "bridge"
      ? "border-info/40 text-info"
      : consumer === "shared"
        ? "border-border text-foreground-subtle"
        : "border-primary/30 text-primary";
  return (
    <Badge variant="outline" className={cn("text-[10px]", tone)}>
      {CONSUMER_LABEL[consumer] ?? consumer}
    </Badge>
  );
}

const SENSITIVITY_LABEL: Record<string, string> = {
  public: "公开",
  internal: "内部",
  secret: "机密",
  "secret-non-exportable": "机密（禁止导出）",
};

/** 调用方会按 <domain>.<category>.<detail> 自然命名，逐字查表必然落空。 */
function kindLabel(kind: string): string {
  const exact = KIND_LABEL[kind];
  if (exact) return exact;
  if (kind.startsWith("credential.cloud.")) return "云 API 密钥";
  if (kind.startsWith("credential.app.")) return "应用凭据";
  return kind;
}

const KIND_LABEL: Record<string, string> = {
  "credential.ssh.private_key": "SSH 私钥",
  "credential.ssh.public_key": "SSH 公钥",
  "credential.ssh.password": "SSH 密码",
  "credential.kube.config": "kubeconfig",
  "credential.kube.token": "k3s token",
  "credential.cloud.subaccount_csv": "云子账号 CSV",
  "credential.app.login": "应用登录凭据",
  "credential.app.api_token": "应用 API Token",
  "credential.cloud.api_key": "云 API 密钥",
  "artifact.plan.json": "计划快照",
  "artifact.log.bootstrap": "引导日志",
  "artifact.manifest.k8s": "K8s 清单",
  "artifact.lock.versions": "版本锁",
  "note.markdown": "说明/笔记",
  "artifact.unknown": "未分类产物",
};

const ORIGIN_KIND_LABEL: Record<string, string> = {
  device: "本机",
  project: "项目",
  session: "会话",
  unassigned: "未归属",
};

const RETENTION_DAYS = 30;

function originKey(o: { kind: string; id: string }): string {
  return `${o.kind}:${o.id}`;
}

function entryOriginKey(e: { originKind: string; originId: string }): string {
  return `${e.originKind}:${e.originId}`;
}

const REF_SEPARATOR = "\u0000";

function entryRefKey(e: VaultEntry): string {
  return `${entryOriginKey(e)}${REF_SEPARATOR}${e.relPath}`;
}

function parseRefKey(key: string): ExportRef | null {
  const index = key.indexOf(REF_SEPARATOR);
  if (index < 0) return null;
  return { origin: key.slice(0, index), relPath: key.slice(index + REF_SEPARATOR.length) };
}

function originLabel(o: VaultOrigin): string {
  if (o.kind === "device") return o.name || "本机";
  return o.name || o.id;
}

function projectLabel(project: PromoteProject): string {
  const env = project.environment?.trim();
  return env ? `${project.name} / ${env.toLowerCase()}` : project.name;
}

function anomalyCount(anomalies: Anomalies | null): number {
  if (!anomalies) return 0;
  return (
    anomalies.totals.untracked +
    anomalies.totals.modified +
    anomalies.totals.missing +
    anomalies.totals.symlinks +
    anomalies.totals.tooLarge
  );
}

function retentionLeft(origin: VaultOrigin): number | null {
  if (origin.kind !== "unassigned") return null;
  const stamp = origin.archivedAt || origin.lastAt;
  if (!stamp) return null;
  const archived = new Date(stamp).getTime();
  if (Number.isNaN(archived)) return null;
  const elapsedDays = Math.floor((Date.now() - archived) / 86_400_000);
  return Math.max(0, RETENTION_DAYS - elapsedDays);
}

/** 归属目录相对库根的位置；device 是 origins/device，其余是 origins/<kind>/<id>。 */
function originRelativeRoot(origin: { kind: string; id: string }): string {
  return origin.kind === "device" ? "origins/device" : `origins/${origin.kind}/${origin.id}`;
}

/** 条目在磁盘上的绝对路径；外部引用直接用自己的路径。 */
function isKubeconfigEntry(entry: VaultEntry): boolean {
  return (
    entry.kind.toLowerCase().includes("kubeconfig") ||
    /kubeconfig.*\.ya?ml$/i.test(entry.relPath) ||
    entry.relPath.endsWith(".kubeconfig")
  );
}

function entryAbsolutePath(vaultRoot: string, entry: VaultEntry): string {
  if (entry.externalPath) return entry.externalPath;
  if (!vaultRoot) return "";
  return `${vaultRoot}/${originRelativeRoot({ kind: entry.originKind, id: entry.originId })}/${entry.relPath}`;
}


function KubeconfigActionButtons({
  entry,
  vaultRoot,
}: {
  entry: VaultEntry;
  vaultRoot: string;
}): ReactElement {
  const [pending, setPending] = useState<"toggle" | "tunnel" | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [defaultActive, setDefaultActive] = useState(false);
  const [tunnelActive, setTunnelActive] = useState(false);

  // 先查真实状态，再决定按钮文案是“开启”还是“关闭”，避免用户点下去才知道。
  useEffect(() => {
    const target = entryAbsolutePath(vaultRoot, entry);
    if (!target) {
      setStatusLoading(false);
      return;
    }
    let cancelled = false;
    setStatusLoading(true);
    void bridge<{ default_active: boolean; tunnel_active: boolean }>("/local/kubeconfig/status", "POST", { path: target })
      .then((result) => {
        if (cancelled) return;
        setDefaultActive(Boolean(result.default_active));
        setTunnelActive(Boolean(result.tunnel_active));
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setStatusLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [entry, vaultRoot]);

  const runToggle = useCallback(() => {
    const target = entryAbsolutePath(vaultRoot, entry);
    if (!target || pending) return;
    setPending("toggle");
    void bridge<{ ok: boolean; active: boolean; shell: string; rc_path: string; warning?: string }>(
      "/local/kubeconfig/toggle",
      "POST",
      { path: target },
    )
      .then((result) => {
        setDefaultActive(result.active);
        window.alert(
          (result.active
            ? `已设为默认 kubeconfig（${result.shell}：${result.rc_path}），新开终端生效。`
            : `已取消默认 kubeconfig（${result.rc_path}），新开终端生效。`) +
            (result.warning ? `\n\n${result.warning}` : ""),
        );
      })
      .catch((error) => window.alert(`切换失败：${errorText(error)}`))
      .finally(() => setPending(null));
  }, [entry, pending, vaultRoot]);

  const runTunnel = useCallback(() => {
    const target = entryAbsolutePath(vaultRoot, entry);
    if (!target || pending) return;
    setPending("tunnel");
    void bridge<{ active: boolean; pid?: number; stopped_pid?: number; local_port?: string; ssh?: string; remote?: string; error?: string }>(
      "/local/kubeconfig/tunnel",
      "POST",
      { path: target },
    )
      .then((result) => {
        setTunnelActive(result.active);
        window.alert(
          result.active
            ? `SSH 隧道已托管（pid ${result.pid}）：127.0.0.1:${result.local_port} → ${result.remote}，经 ${result.ssh}。`
            : `SSH 隧道已停止（pid ${result.stopped_pid ?? "-"}）。`,
        );
      })
      .catch((error) => window.alert(`隧道操作失败：${errorText(error)}`))
      .finally(() => setPending(null));
  }, [entry, pending, vaultRoot]);

  return (
    <span
      className="ml-1 inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-zinc-950/70 p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
      role="group"
      aria-label="kubeconfig 快捷操作"
    >
      <button
        type="button"
        title={defaultActive ? "关闭：取消本机默认 kubeconfig" : "开启：设为本机默认 kubeconfig"}
        aria-label={defaultActive ? "关闭默认 kubeconfig" : "开启默认 kubeconfig"}
        aria-pressed={defaultActive}
        aria-busy={pending === "toggle"}
        disabled={pending !== null || statusLoading}
        className={cn(
          "group relative inline-flex h-7 items-center gap-1 overflow-hidden rounded-lg border px-2 text-[10px] font-semibold tracking-wide transition-all duration-200",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/70 focus-visible:ring-offset-1 focus-visible:ring-offset-zinc-950",
          defaultActive
            ? "border-amber-300/60 bg-amber-400/15 text-amber-100 shadow-[0_0_14px_rgba(251,191,36,0.22)]"
            : "border-amber-300/25 bg-gradient-to-b from-amber-400/10 to-amber-500/0 text-amber-200/85 hover:border-amber-300/60 hover:bg-amber-400/15 hover:text-amber-100 hover:shadow-[0_0_14px_rgba(251,191,36,0.18)]",
          pending !== null && "cursor-not-allowed opacity-60",
        )}
        onClick={(event) => {
          event.stopPropagation();
          runToggle();
        }}
      >
        {pending === "toggle" ? (
          <LoaderCircle className="size-3.5 animate-spin" />
        ) : (
          <KeyRound className="size-3.5" />
        )}
        <span>
          {statusLoading ? "检查中" : pending === "toggle" ? "切换中" : defaultActive ? "关闭默认" : "设为默认"}
        </span>
      </button>
      <button
        type="button"
        title={tunnelActive ? "关闭：停止当前 SSH 隧道" : "开启：建立 SSH 隧道并托管进程"}
        aria-label={tunnelActive ? "关闭 SSH 隧道" : "开启 SSH 隧道"}
        aria-pressed={tunnelActive}
        aria-busy={pending === "tunnel"}
        disabled={pending !== null || statusLoading}
        className={cn(
          "group relative inline-flex h-7 items-center gap-1 overflow-hidden rounded-lg border px-2 text-[10px] font-semibold tracking-wide transition-all duration-200",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70 focus-visible:ring-offset-1 focus-visible:ring-offset-zinc-950",
          tunnelActive
            ? "border-emerald-300/60 bg-emerald-400/15 text-emerald-100 shadow-[0_0_14px_rgba(52,211,153,0.24)]"
            : "border-emerald-300/25 bg-gradient-to-b from-emerald-400/10 to-cyan-500/0 text-emerald-200/85 hover:border-emerald-300/60 hover:bg-emerald-400/15 hover:text-emerald-100 hover:shadow-[0_0_14px_rgba(52,211,153,0.2)]",
          pending === "tunnel" &&
            "border-cyan-300/60 bg-cyan-400/15 text-cyan-100 shadow-[0_0_0_1px_rgba(34,211,238,0.2),0_0_18px_rgba(34,211,238,0.25)]",
          pending !== null && "cursor-not-allowed",
        )}
        onClick={(event) => {
          event.stopPropagation();
          runTunnel();
        }}
      >
        {pending === "tunnel" ? (
          <LoaderCircle className="size-3.5 animate-spin" />
        ) : (
          <span className="relative flex size-3.5 items-center justify-center">
            <Cable className="size-3.5" />
            {tunnelActive ? (
              <span className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-emerald-300 shadow-[0_0_6px_rgba(52,211,153,0.9)]" />
            ) : null}
          </span>
        )}
        <span className="min-w-[34px] text-left">
          {statusLoading ? "检查中" : pending === "tunnel" ? (tunnelActive ? "关闭中" : "连接中") : tunnelActive ? "关闭隧道" : "开启隧道"}
        </span>
      </button>
    </span>
  );
}

function originAbsolutePath(vaultRoot: string, origin: { kind: string; id: string }): string {
  return vaultRoot ? `${vaultRoot}/${originRelativeRoot(origin)}` : "";
}

/** 外部引用条目：磁盘上没有 relPath 那个文件，数据在 externalPath 里。 */
function externalReferenceLabel(entry: VaultEntry): string {
  const rel = entry.relPath ?? "";
  const match = /^credentials\/cloud\/([^-]+)-/.exec(rel);
  return match ? `vendors.${match[1]}` : "外部引用";
}

function tildify(value: string): string {
  const home = "/Users/";
  if (!value.startsWith(home)) return value;
  const rest = value.slice(home.length);
  const slash = rest.indexOf("/");
  return slash > 0 ? "~" + rest.slice(slash) : value;
}

function relativeTime(value?: string): string {
  if (!value) return "—";
  const ts = new Date(value).getTime();
  if (Number.isNaN(ts)) return "—";
  const days = Math.floor((Date.now() - ts) / 86_400_000);
  if (days <= 0) return "今天";
  if (days === 1) return "昨天";
  if (days < 30) return `${days} 天前`;
  return formatTime(value);
}

function sumEntries(items: VaultOrigin[]): number {
  return items.reduce((total, item) => total + item.entries, 0);
}

export function RexynVaultPage(): ReactElement {
  const platform = useOptionalPlatform();
  const [section, setSection] = useState<VaultSection>("overview");
  const [origins, setOrigins] = useState<VaultOrigin[]>([]);
  const [entries, setEntries] = useState<VaultEntry[]>([]);
  const [summary, setSummary] = useState<VaultSummary | null>(null);
  const [projects, setProjects] = useState<PromoteProject[]>([]);
  const [anomalies, setAnomalies] = useState<Anomalies | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [detail, setDetail] = useState<VaultEntry | null>(null);
  const [promoteTarget, setPromoteTarget] = useState<PromoteTarget | null>(null);
  const [exportTarget, setExportTarget] = useState<ExportSelection | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  // 多选跨归属保留；切换分区时清空，避免把上一个分区的条目带进导出。
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [purgeOpen, setPurgeOpen] = useState(false);
  // 删除：单选与多选走同一条路径，只是待删集合不同。
  const [deleteTarget, setDeleteTarget] = useState<{ paths: string[]; origin: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [anomalyOpen, setAnomalyOpen] = useState(false);

  const reload = useCallback(async () => {
    setError("");
    try {
      const [summaryPayload, originsPayload, entriesPayload, anomalyPayload, projectPayload] =
        await Promise.all([
          bridge<VaultSummary>("/local/vault/summary?origin=all"),
          bridge<{ origins: VaultOrigin[] }>("/local/vault/origins"),
          bridge<{ entries: VaultEntry[] }>("/local/vault/entries?origin=all"),
          bridge<Anomalies>("/local/vault/anomalies").catch(() => null),
          bridge<{ projects: PromoteProject[] }>("/api/projects").catch(() => ({ projects: [] })),
        ]);
      setSummary(summaryPayload);
      setOrigins(originsPayload.origins ?? []);
      setEntries(entriesPayload.entries ?? []);
      setAnomalies(anomalyPayload);
      setProjects(projectPayload.projects ?? []);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // 条目被清理/升格后，选中集合里不能留下已不存在的引用。
  useEffect(() => {
    setSelection((current) => {
      if (current.size === 0) return current;
      const valid = new Set(entries.map(entryRefKey));
      const next = new Set([...current].filter((key) => valid.has(key)));
      return next.size === current.size ? current : next;
    });
  }, [entries]);

  const groups = useMemo(() => {
    const byName = (a: VaultOrigin, b: VaultOrigin) => originLabel(a).localeCompare(originLabel(b));
    return {
      device: origins.find((item) => item.kind === "device"),
      projects: origins.filter((item) => item.kind === "project").sort(byName),
      sessions: origins
        .filter((item) => item.kind === "session")
        .sort((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? "")),
      unassigned: origins
        .filter((item) => item.kind === "unassigned")
        .sort((a, b) =>
          (a.archivedAt ?? a.lastAt ?? "").localeCompare(b.archivedAt ?? b.lastAt ?? ""),
        ),
    };
  }, [origins]);

  const entriesByOrigin = useMemo(() => {
    const map = new Map<string, VaultEntry[]>();
    for (const entry of entries) {
      const key = entryOriginKey(entry);
      const list = map.get(key);
      if (list) list.push(entry);
      else map.set(key, [entry]);
    }
    return map;
  }, [entries]);

  // 分区内的选中项是派生值：选中项失效（被清理、切了分区）时立即回落到第一个，
  // 避免切换瞬间右侧还显示上一个分区的条目。
  const sectionOrigins = useMemo(() => {
    if (section === "device") return groups.device ? [groups.device] : [];
    if (section === "projects") return groups.projects;
    if (section === "sessions") return groups.sessions;
    if (section === "unassigned") return groups.unassigned;
    return [];
  }, [section, groups]);

  const activeKey = useMemo(() => {
    if (sectionOrigins.some((item) => originKey(item) === selected)) return selected;
    return sectionOrigins[0] ? originKey(sectionOrigins[0]) : "";
  }, [sectionOrigins, selected]);

  const selectedOrigin = useMemo(
    () => sectionOrigins.find((item) => originKey(item) === activeKey),
    [sectionOrigins, activeKey],
  );

  const visibleEntries = useMemo(() => {
    const list = entriesByOrigin.get(activeKey) ?? [];
    const needle = query.trim().toLowerCase();
    if (!needle) return list;
    return list.filter(
      (entry) =>
        entry.relPath.toLowerCase().includes(needle) ||
        entry.purpose.toLowerCase().includes(needle) ||
        entry.kind.toLowerCase().includes(needle),
    );
  }, [activeKey, entriesByOrigin, query]);

  const totals = useMemo(
    () => ({
      device: groups.device?.entries ?? 0,
      projects: sumEntries(groups.projects),
      sessions: sumEntries(groups.sessions),
      unassigned: sumEntries(groups.unassigned),
    }),
    [groups],
  );

  const switchSection = useCallback((next: VaultSection) => {
    setSection(next);
    setQuery("");
    setSelection(new Set());
  }, []);

  const runScan = useCallback(
    async (register: boolean) => {
      setBusy(register ? "scan-register" : "scan");
      setError("");
      setNotice("");
      try {
        const scopes = origins.map(originKey);
        const results: ScanResult[] = [];
        for (const scope of scopes.length ? scopes : ["device:device"]) {
          results.push(
            await bridge<ScanResult>("/local/vault/scan", "POST", {
              origin: scope,
              register,
              actor: "desktop",
            }),
          );
        }
        const total = results.reduce(
          (acc, item) => ({
            scanned: acc.scanned + item.scanned,
            registered: acc.registered + item.registered,
            untracked: acc.untracked + item.untracked.length,
            modified: acc.modified + item.modified.length,
            missing: acc.missing + item.missing.length,
            symlinks: acc.symlinks + item.symlinks.length,
          }),
          { scanned: 0, registered: 0, untracked: 0, modified: 0, missing: 0, symlinks: 0 },
        );
        setNotice(
          `扫描完成：${total.scanned} 个文件，新登记 ${total.registered}，未登记 ${total.untracked}，` +
            `已修改 ${total.modified}，失联 ${total.missing}，软链 ${total.symlinks}`,
        );
        await reload();
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [origins, reload],
  );

  const archiveOrigin = useCallback(
    async (target: VaultEntry) => {
      if (
        !window.confirm(
          `把「${target.originName || target.originId}」的条目转入「未归属」？\n文件会保留 ${RETENTION_DAYS} 天，不会被删除。`,
        )
      ) {
        return;
      }
      setBusy("archive");
      setError("");
      try {
        const scope = entryOriginKey(target);
        const result = await bridge<{ moved: number }>("/local/vault/archive", "POST", {
          origin: scope,
          actor: "desktop",
        });
        setNotice(`已转入「未归属」：${result.moved} 条；文件未被删除`);
        setDetail(null);
        setSelected(`unassigned:${target.originId}`);
        switchSection("unassigned");
        await reload();
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [reload, switchSection],
  );

  const promoteOrigin = useCallback(
    async (target: PromoteTarget, project: PromoteProject) => {
      setBusy("promote");
      setError("");
      try {
        const from = entryOriginKey(target);
        const result = await bridge<{ moved: number }>("/local/vault/promote", "POST", {
          from,
          to: `project:${project.id}`,
          actor: "desktop",
        });
        const label = projectLabel(project);
        setNotice(`已把 ${result.moved} 条归入「${label}」；文件与引用路径已同步移动`);
        setDetail(null);
        setSection("projects");
        setSelected(`project:${project.id}`);
        await reload();
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [reload],
  );

  const purge = useCallback(
    async (scope?: VaultOrigin) => {
      const label = scope ? originLabel(scope) : `已归档超过 ${RETENTION_DAYS} 天`;
      const confirmed = window.confirm(
        `永久清理「${label}」的凭据？\n\n文件会从本机删除，不可恢复。建议先导出备份。`,
      );
      if (!confirmed) return;
      setBusy("purge");
      setError("");
      try {
        const result = await bridge<{
          origins: string[];
          entries: number;
          files: number;
          bytes: number;
        }>("/local/vault/purge", "POST", {
          origin: scope ? originKey(scope) : "all",
          older_than_days: RETENTION_DAYS,
          confirm: true,
          actor: "desktop",
        });
        setNotice(
          `已清理 ${result.origins.length} 个未归属范围、${result.entries} 条（${formatBytes(result.bytes)}）`,
        );
        setPurgeOpen(false);
        setDetail(null);
        await reload();
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [reload],
  );

  const registerOrigin = useCallback(
    async (scope: string) => {
      setBusy("register");
      setError("");
      try {
        const result = await bridge<ScanResult>("/local/vault/scan", "POST", {
          origin: scope,
          register: true,
          actor: "desktop",
        });
        setNotice(`已登记 ${result.registered} 个文件（${scope}）`);
        await reload();
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [reload],
  );

  const acceptChange = useCallback(
    async (scope: string, relPath: string) => {
      setBusy("accept");
      setError("");
      try {
        await bridge("/local/vault/accept", "POST", { origin: scope, relPath, actor: "desktop" });
        setNotice(`已接受 ${relPath} 的当前内容`);
        await reload();
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [reload],
  );

  const reveal = useCallback(async (target: string) => {
    // 目录还没就绪时给一句能读懂的话，而不是让它变成"需要一个绝对路径"。
    if (!target) {
      setError("目录尚未就绪：等保险箱概览加载完再试一次");
      return;
    }
    const result = await window.rexyn?.revealPath?.(target);
    if (result && !result.ok) setError(result.error || "无法在文件管理器中显示这个文件");
  }, []);

  const openExport = useCallback((target: ExportSelection) => {
    setExportTarget(target);
  }, []);

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget || deleteTarget.paths.length === 0) return;
    setDeleting(true);
    setError("");
    try {
      const result = await bridge<{
        deleted: string[];
        credentials_removed: string[];
        failed: Array<{ path: string; error: string }>;
      }>("/local/vault/delete", "POST", {
        paths: deleteTarget.paths,
        origin: deleteTarget.origin,
        actor: "user",
      });
      setSelection(new Set());
      setDeleteTarget(null);
      const tail = result.credentials_removed.length
        ? `，同时移除密钥 ${result.credentials_removed.join("、")}`
        : "";
      setNotice(`已删除 ${result.deleted.length} 条${tail}`);
      if (result.failed.length > 0) {
        setError(result.failed.map((item) => `${item.path}: ${item.error}`).join("；"));
      }
      await reload();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setDeleting(false);
    }
  }, [deleteTarget, reload]);

  const selectedRefs = useMemo(() => {
    const refs: ExportRef[] = [];
    for (const key of selection) {
      const ref = parseRefKey(key);
      if (ref) refs.push(ref);
    }
    return refs.sort(
      (a, b) => a.origin.localeCompare(b.origin) || a.relPath.localeCompare(b.relPath),
    );
  }, [selection]);

  const toggleEntry = useCallback((entry: VaultEntry) => {
    setSelection((current) => {
      const next = new Set(current);
      const key = entryRefKey(entry);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const setEntriesSelected = useCallback((entries: VaultEntry[], selected: boolean) => {
    setSelection((current) => {
      const next = new Set(current);
      for (const entry of entries) {
        const key = entryRefKey(entry);
        if (selected) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => setSelection(new Set()), []);

  const toggleEntries = useCallback((entries: VaultEntry[]) => {
    setSelection((current) => {
      const next = new Set(current);
      const allSelected =
        entries.length > 0 && entries.every((entry) => next.has(entryRefKey(entry)));
      for (const entry of entries) {
        const key = entryRefKey(entry);
        if (allSelected) next.delete(key);
        else next.add(key);
      }
      return next;
    });
  }, []);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-foreground-subtle">
        正在读取凭据保险箱…
      </div>
    );
  }

  const sectionCounts: Record<VaultSection, number> = {
    overview: summary?.counts.total ?? 0,
    device: totals.device,
    sessions: totals.sessions,
    projects: totals.projects,
    unassigned: totals.unassigned,
    sync: 0,
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 md:px-6 md:py-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-foreground">凭据保险箱</h1>
          <p className="mt-1 text-xs leading-relaxed text-foreground-subtle">
            Rexyn
            产生的凭据、密钥与产物统一收在这里。部署项目与独立会话各自分区，内容默认不下发给模型。
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-foreground-subtle">
            <span className="break-all">
              库位置 <span className="font-mono">{summary?.root ?? "—"}</span>
            </span>
            <span>明文仅存本机（0600）· 不进 git · 不上传</span>
            <span>上次扫描 {summary?.lastScanAt ? formatTime(summary.lastScanAt) : "—"}</span>
            {summary?.root ? (
              <button
                type="button"
                className="text-primary hover:underline"
                onClick={() => reveal(summary.root)}
              >
                在 Finder 打开
              </button>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {anomalyCount(anomalies) > 0 ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => setAnomalyOpen(true)}>
              <AlertTriangle className="size-3.5 text-warning" />
              异常 {anomalyCount(anomalies)}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={Boolean(busy)}
            onClick={() => void runScan(false)}
          >
            <ScanLine className="size-3.5" />
            {busy === "scan" ? "扫描中…" : "扫描"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={Boolean(busy)}
            onClick={() => void runScan(true)}
          >
            登记新文件
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={Boolean(busy)}
            onClick={() => openExport({ origin: "all", label: "全部归属" })}
          >
            <Download className="size-3.5" />
            导出
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setImportOpen(true)}>
            <Upload className="size-3.5" />
            导入
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setPurgeOpen(true)}>
            <Trash2 className="size-3.5" />
            清理
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => void reload()}>
            <RefreshCw className="size-3.5" />
            刷新
          </Button>
        </div>
      </header>

      <div className="flex flex-wrap gap-1" role="tablist" aria-label="凭据归属分区">
        {SECTIONS.map((item) => (
          <Button
            key={item.id}
            variant="ghost"
            size="sm"
            role="tab"
            aria-selected={section === item.id}
            className={cn(section === item.id && "bg-selected text-foreground")}
            onClick={() => switchSection(item.id)}
          >
            {item.label}
            {/* 「同步」不是条目分区，挂个 0 会被误读成"没有可同步的东西"。 */}
            {item.id === "sync" ? null : (
              <span className="ml-1 text-[10px] tabular-nums text-foreground-subtle">
                {sectionCounts[item.id]}
              </span>
            )}
          </Button>
        ))}
      </div>

      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      {selection.size ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background px-3 py-2">
          <Badge variant="outline" className="text-[10px]">
            已选 {selection.size} 条
          </Badge>
          <span className="text-[11px] text-foreground-subtle">
            跨分区保留；导出只包含所选条目。
          </span>
          <Button variant="ghost" size="sm" className="ml-auto" onClick={clearSelection}>
            清空
          </Button>
        </div>
      ) : null}

      {section === "overview" ? (
        <OverviewSection
          summary={summary}
          device={groups.device}
          projects={groups.projects}
          sessions={groups.sessions}
          unassigned={groups.unassigned}
          onOpen={(next, origin) => {
            switchSection(next);
            if (origin) setSelected(origin);
          }}
        />
      ) : null}

      {section === "device" ? (
        <ScopedSection
          sectionCopy={SECTION_COPY.device}
          items={groups.device ? [groups.device] : []}
          selected={activeKey}
          onSelect={setSelected}
          origin={selectedOrigin}
          entries={visibleEntries}
          query={query}
          onQuery={setQuery}
          busy={Boolean(busy)}
          onEntry={setDetail}
          onReveal={reveal}
          vaultRoot={summary?.root ?? ""}
          selectedKeys={selection}
          onToggle={toggleEntry}
          onToggleAll={() => toggleEntries(visibleEntries)}
          onSelectMany={setEntriesSelected}
          onClearSelection={clearSelection}
          onExportAll={() => openExport({ origin: "device", label: "本机全部" })}
          onExportSelected={() =>
            openExport({ entries: selectedRefs, label: `已选 ${selectedRefs.length} 条` })
          }
          onExportOne={(entry) =>
            openExport({
              entries: [{ origin: entryOriginKey(entry), relPath: entry.relPath }],
              label: entry.relPath,
            })
          }
          onDeleteSelected={() =>
            setDeleteTarget({ paths: selectedRefs.map((item) => item.relPath), origin: "device" })
          }
          onDeleteOne={(entry) => setDeleteTarget({ paths: [entry.relPath], origin: entryOriginKey(entry) })}
          emptyItems="本机还没有凭据。"
        />
      ) : null}

      {section === "sessions" ? (
        <ScopedSection
          sectionCopy={SECTION_COPY.sessions}
          items={groups.sessions}
          selected={activeKey}
          onSelect={setSelected}
          origin={selectedOrigin}
          entries={visibleEntries}
          query={query}
          onQuery={setQuery}
          busy={Boolean(busy)}
          onEntry={setDetail}
          onReveal={reveal}
          vaultRoot={summary?.root ?? ""}
          selectedKeys={selection}
          onToggle={toggleEntry}
          onToggleAll={() => toggleEntries(visibleEntries)}
          onSelectMany={setEntriesSelected}
          onClearSelection={clearSelection}
          onExportAll={() => openExport({ origin: "session", label: "全部独立会话" })}
          onExportSelected={() =>
            openExport({ entries: selectedRefs, label: `已选 ${selectedRefs.length} 条` })
          }
          onExportOne={(entry) =>
            openExport({
              entries: [{ origin: entryOriginKey(entry), relPath: entry.relPath }],
              label: entry.relPath,
            })
          }
          onDeleteSelected={() =>
            setDeleteTarget({
              paths: selectedRefs.map((item) => item.relPath),
              origin: selectedRefs[0]?.origin ?? "device",
            })
          }
          onDeleteOne={(entry) => setDeleteTarget({ paths: [entry.relPath], origin: entryOriginKey(entry) })}
          hint={(item) => `${item.entries} 条 · ${relativeTime(item.lastAt)}`}
          emptyItems={SECTION_COPY.sessions.empty}
          originActions={
            selectedOrigin ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  setPromoteTarget({
                    originKind: selectedOrigin.kind,
                    originId: selectedOrigin.id,
                    originName: selectedOrigin.name,
                    originPath: selectedOrigin.path,
                  })
                }
              >
                <ArrowRightLeft className="size-3.5" />
                归入项目…
              </Button>
            ) : null
          }
        />
      ) : null}

      {section === "projects" ? (
        <ScopedSection
          sectionCopy={SECTION_COPY.projects}
          items={groups.projects}
          selected={activeKey}
          onSelect={setSelected}
          origin={selectedOrigin}
          entries={visibleEntries}
          query={query}
          onQuery={setQuery}
          busy={Boolean(busy)}
          onEntry={setDetail}
          onReveal={reveal}
          vaultRoot={summary?.root ?? ""}
          selectedKeys={selection}
          onToggle={toggleEntry}
          onToggleAll={() => toggleEntries(visibleEntries)}
          onSelectMany={setEntriesSelected}
          onClearSelection={clearSelection}
          onExportAll={() => openExport({ origin: "project", label: "全部部署项目" })}
          onExportSelected={() =>
            openExport({ entries: selectedRefs, label: `已选 ${selectedRefs.length} 条` })
          }
          onExportOne={(entry) =>
            openExport({
              entries: [{ origin: entryOriginKey(entry), relPath: entry.relPath }],
              label: entry.relPath,
            })
          }
          onDeleteSelected={() =>
            setDeleteTarget({
              paths: selectedRefs.map((item) => item.relPath),
              origin: selectedRefs[0]?.origin ?? "device",
            })
          }
          onDeleteOne={(entry) => setDeleteTarget({ paths: [entry.relPath], origin: entryOriginKey(entry) })}
          hint={(item) => `${item.entries} 条 · ${item.secrets} 凭据`}
          emptyItems={SECTION_COPY.projects.empty}
        />
      ) : null}

      {section === "unassigned" ? (
        <ScopedSection
          sectionCopy={SECTION_COPY.unassigned}
          items={groups.unassigned}
          selected={activeKey}
          onSelect={setSelected}
          origin={selectedOrigin}
          entries={visibleEntries}
          query={query}
          onQuery={setQuery}
          busy={Boolean(busy)}
          onEntry={setDetail}
          onReveal={reveal}
          vaultRoot={summary?.root ?? ""}
          selectedKeys={selection}
          onToggle={toggleEntry}
          onToggleAll={() => toggleEntries(visibleEntries)}
          onSelectMany={setEntriesSelected}
          onClearSelection={clearSelection}
          onExportAll={() => openExport({ origin: "unassigned", label: "全部未归属" })}
          onExportSelected={() =>
            openExport({ entries: selectedRefs, label: `已选 ${selectedRefs.length} 条` })
          }
          onExportOne={(entry) =>
            openExport({
              entries: [{ origin: entryOriginKey(entry), relPath: entry.relPath }],
              label: entry.relPath,
            })
          }
          onDeleteSelected={() =>
            setDeleteTarget({
              paths: selectedRefs.map((item) => item.relPath),
              origin: selectedRefs[0]?.origin ?? "device",
            })
          }
          onDeleteOne={(entry) => setDeleteTarget({ paths: [entry.relPath], origin: entryOriginKey(entry) })}
          hint={(item) => {
            const left = retentionLeft(item);
            return left == null
              ? `${item.entries} 条`
              : left > 0
                ? `${item.entries} 条 · 还剩 ${left} 天`
                : `${item.entries} 条 · 已到期`;
          }}
          emptyItems={SECTION_COPY.unassigned.empty}
          originActions={
            selectedOrigin ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  setPromoteTarget({
                    originKind: selectedOrigin.kind,
                    originId: selectedOrigin.id,
                    originName: selectedOrigin.name,
                    originPath: selectedOrigin.path,
                  })
                }
              >
                <ArrowRightLeft className="size-3.5" />
                归入项目…
              </Button>
            ) : null
          }
          extra={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={() => setPurgeOpen(true)}
            >
              清理已到期…
            </Button>
          }
        />
      ) : null}

      {section === "sync" ? (
        <SyncSection platform={platform} onNotice={setNotice} onError={setError} />
      ) : null}

      <EntryDialog
        entry={detail}
        vaultRoot={summary?.root ?? ""}
        onClose={() => setDetail(null)}
        onArchive={archiveOrigin}
        onAskPromote={(entry) => {
          setDetail(null);
          setPromoteTarget(entry);
        }}
        onPurge={(entry) =>
          void purge({
            kind: entry.originKind,
            id: entry.originId,
            entries: 0,
            secrets: 0,
            name: entry.originName,
          })
        }
        onExport={(entry) => {
          setDetail(null);
          openExport({
            entries: [{ origin: entryOriginKey(entry), relPath: entry.relPath }],
            label: entry.relPath,
          });
        }}
        onReveal={reveal}
        busy={Boolean(busy)}
      />

      <PromoteDialog
        entry={promoteTarget}
        projects={projects}
        busy={busy === "promote"}
        onClose={() => setPromoteTarget(null)}
        onConfirm={(project) => {
          if (promoteTarget) void promoteOrigin(promoteTarget, project);
          setPromoteTarget(null);
        }}
      />

      {/* 删除确认：单选与多选同一入口。云密钥条目会连带删除 Bridge 里的密钥记录，
          这一点必须在确认框里讲清楚——否则用户以为只是从列表里移走。 */}
      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              删除 {deleteTarget?.paths.length ?? 0} 条？
            </AlertDialogTitle>
            <AlertDialogDescription className="space-y-2">
              <span className="block">
                云密钥条目会连同 Bridge 中的密钥记录一起删除；其它条目只删除登记，
                磁盘上的原文件保留。此操作不可撤销。
              </span>
              <span className="block max-h-24 overflow-auto rounded-md border border-border bg-background px-2 py-1 font-mono text-[11px] text-foreground-subtle">
                {(deleteTarget?.paths ?? []).join("\n")}
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                void confirmDelete();
              }}
            >
              {deleting ? "删除中…" : "删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <PurgeDialog
        open={purgeOpen}
        unassigned={groups.unassigned}
        busy={busy === "purge"}
        onClose={() => setPurgeOpen(false)}
        onPurge={() => void purge()}
        onPurgeOne={(item) => void purge(item)}
      />

      <AnomalyDialog
        open={anomalyOpen}
        anomalies={anomalies}
        root={summary?.root ?? ""}
        busy={Boolean(busy)}
        onClose={() => setAnomalyOpen(false)}
        onRegister={(scope) => void registerOrigin(scope)}
        onAccept={(scope, relPath) => void acceptChange(scope, relPath)}
        onReveal={reveal}
      />

      <ExportDialog
        open={Boolean(exportTarget)}
        request={exportTarget}
        backupDir={summary?.settings.backupDir ?? ""}
        platform={platform}
        onClose={() => setExportTarget(null)}
        onBackupDirChanged={() => void reload()}
        onDone={(result) => {
          setNotice(`已导出 ${result.entries} 条到 ${result.path}`);
          setExportTarget(null);
          void reload();
        }}
        onError={setError}
      />

      <ImportDialog
        open={importOpen}
        platform={platform}
        onClose={() => setImportOpen(false)}
        onDone={(message) => {
          setImportOpen(false);
          setNotice(message);
          void reload();
        }}
      />
    </div>
  );
}

/**
 * 概览：只给全局计数和两个入口列表，不把项目/会话条目混在同一张表里。
 * 想真正处理凭据时点进对应分区，那里才有筛选、导出与逐条操作。
 */
function OverviewSection(props: {
  summary: VaultSummary | null;
  device?: VaultOrigin;
  projects: VaultOrigin[];
  sessions: VaultOrigin[];
  unassigned: VaultOrigin[];
  onOpen: (section: VaultSection, origin?: string) => void;
}): ReactElement {
  const counts = props.summary?.counts;
  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="条目" value={String(counts?.total ?? 0)} hint="全部归属" />
        <Stat label="凭据" value={String(counts?.secrets ?? 0)} hint="secret 与禁止导出" />
        <Stat label="仅元数据" value={String(counts?.metadataOnly ?? 0)} hint="Agent 只能看用途" />
        <Stat label="AI 可读" value={String(counts?.full ?? 0)} hint="日志、笔记、产物" />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel
          title="部署项目"
          description="每个项目独立分区；同名文件互不覆盖。"
          actions={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => props.onOpen("projects")}
            >
              管理…
            </Button>
          }
        >
          {props.projects.length === 0 ? (
            <Empty>还没有项目凭据。</Empty>
          ) : (
            <div className="space-y-0.5">
              {props.projects.slice(0, 6).map((item) => (
                <OriginRow
                  key={originKey(item)}
                  origin={item}
                  meta={`${item.entries} 条 · ${item.secrets} 凭据`}
                  onClick={() => props.onOpen("projects", originKey(item))}
                />
              ))}
              {props.projects.length > 6 ? (
                <div className="px-2 pt-1 text-[11px] text-foreground-subtle">
                  …另有 {props.projects.length - 6} 个项目
                </div>
              ) : null}
            </div>
          )}
        </Panel>

        <Panel
          title="独立会话"
          description="按会话工作区分区；删除会话后条目转未归属，保留 30 天。"
          actions={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => props.onOpen("sessions")}
            >
              管理…
            </Button>
          }
        >
          {props.sessions.length === 0 ? (
            <Empty>独立会话还没有产生凭据。</Empty>
          ) : (
            <div className="space-y-0.5">
              {props.sessions.slice(0, 6).map((item) => (
                <OriginRow
                  key={originKey(item)}
                  origin={item}
                  meta={`${item.entries} 条 · ${relativeTime(item.lastAt)}`}
                  onClick={() => props.onOpen("sessions", originKey(item))}
                />
              ))}
              {props.sessions.length > 6 ? (
                <div className="px-2 pt-1 text-[11px] text-foreground-subtle">
                  …另有 {props.sessions.length - 6} 个会话
                </div>
              ) : null}
            </div>
          )}
        </Panel>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel
          title="本机"
          description="设备级：云 API 密钥引用、部署产出。"
          actions={
            <Button type="button" variant="ghost" size="sm" onClick={() => props.onOpen("device")}>
              查看…
            </Button>
          }
        >
          {props.device ? (
            <OriginRow
              origin={props.device}
              meta={`${props.device.entries} 条 · ${props.device.secrets} 凭据`}
              onClick={() => props.onOpen("device", originKey(props.device as VaultOrigin))}
            />
          ) : (
            <Empty>本机还没有凭据。</Empty>
          )}
        </Panel>

        <Panel
          title="未归属"
          description="会话删除后保留的凭据，可归入项目或到期清理。"
          actions={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => props.onOpen("unassigned")}
            >
              查看…
            </Button>
          }
        >
          {props.unassigned.length === 0 ? (
            <Empty>没有待认领的条目。</Empty>
          ) : (
            <div className="space-y-0.5">
              {props.unassigned.slice(0, 4).map((item) => {
                const left = retentionLeft(item);
                return (
                  <OriginRow
                    key={originKey(item)}
                    origin={item}
                    meta={`${item.entries} 条 · ${left == null ? "归档时间未知" : left > 0 ? `还剩 ${left} 天` : "已到期"}`}
                    onClick={() => props.onOpen("unassigned", originKey(item))}
                  />
                );
              })}
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}

/** 导入加密包：选目录 → 预检（不写盘）→ 执行。 */
function ImportDialog(props: {
  open: boolean;
  platform: ReturnType<typeof useOptionalPlatform>;
  onClose: () => void;
  onDone: (message: string) => void;
}): ReactElement {
  const [dir, setDir] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [deviceKey, setDeviceKey] = useState("");
  const [plan, setPlan] = useState<BundleImportResult | null>(null);
  const [result, setResult] = useState<BundleImportResult | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!props.open) return;
    setPlan(null);
    setResult(null);
    setError("");
    setPassphrase("");
    setDeviceKey("");
    setDir("");
  }, [props.open]);

  if (!props.open) return <></>;

  const run = async (apply: boolean) => {
    if (!dir) {
      setError("先选择加密包目录");
      return;
    }
    setBusy(apply ? "apply" : "plan");
    setError("");
    try {
      const payload = await bridge<BundleImportResult>("/local/vault/import-bundle", "POST", {
        from: dir,
        passphrase,
        device_private_key: deviceKey.trim(),
        apply,
        actor: "desktop",
      });
      if (apply) {
        setResult(payload);
        // 导入云密钥后立刻探活：状态直接回到 READY，不要求用户再去点一次。
        const cloud = payload.entries.find((entry) => entry.kind.startsWith("credential.cloud."));
        let suffix = "";
        if (cloud) {
          const vendor = cloud.kind.split(".")[2] || "tencent";
          try {
            const probe = await bridge<{ ok: boolean; error?: string }>("/api/cloud/verify", "POST", {
              vendor_id: vendor,
            });
            suffix = probe.ok ? "；云账号探活通过" : `；云账号探活失败：${probe.error || "未知原因"}`;
          } catch (cause) {
            suffix = `；云账号探活失败：${errorText(cause)}`;
          }
        }
        props.onDone(`已导入 ${payload.applied} 条（备份在 ${payload.backupDir || "quarantine"}）${suffix}`);
      } else {
        setPlan(payload);
      }
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>导入凭据包</DialogTitle>
          <DialogDescription>
            预检不会写盘；执行前会把被覆盖的文件备份到 quarantine。Bridge 凭据只合并对应节点。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-xs">
          <div>
            <div className="text-foreground-subtle">包目录</div>
            <div className="mt-0.5 flex items-center gap-2">
              <span className="min-w-0 flex-1 break-all font-mono text-[11px]">
                {dir || "（未选择）"}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={Boolean(busy)}
                onClick={async () => {
                  const picked = await props.platform?.selectDirectory();
                  if (picked) setDir(picked);
                }}
              >
                <FolderOpen className="size-3.5" />
                选择
              </Button>
            </div>
          </div>
          <Input
            type="password"
            autoComplete="new-password"
            placeholder="口令（口令模式必填）"
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
          />
          <Input
            placeholder="设备私钥（设备模式，base64；可留空）"
            value={deviceKey}
            onChange={(event) => setDeviceKey(event.target.value)}
          />
          {plan ? (
            <div className="rounded-lg border border-border bg-background p-2">
              <div className="text-[11px] font-medium text-foreground">
                预检：{plan.entries.length} 条（跳过 {plan.skipped}）
              </div>
              <div className="mt-1 max-h-40 space-y-1 overflow-auto">
                {plan.entries.map((entry) => (
                  <div key={entry.relPath} className="flex items-center gap-2 text-[10px]">
                    <Badge variant="outline" className="text-[10px]">
                      {entry.action === "overwrite" ? "覆盖" : entry.action}
                    </Badge>
                    <span className="min-w-0 flex-1 truncate font-mono">{entry.relPath}</span>
                    <span className="text-foreground-subtle">{entry.target}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          {result ? (
            <Notice tone="ok">
              已导入 {result.applied} 条；备份目录 {result.backupDir || "—"}
            </Notice>
          ) : null}
          {error ? <Notice tone="error">{error}</Notice> : null}
        </div>

        <div className="flex items-center justify-end gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={props.onClose}>
            关闭
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={Boolean(busy) || Boolean(result)}
            onClick={() => void run(false)}
          >
            {busy === "plan" ? "预检中…" : "预检"}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={Boolean(busy) || !plan || Boolean(result)}
            onClick={() => void run(true)}
          >
            {busy === "apply" ? "导入中…" : "执行导入"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * 同步：把凭据推给另一台设备，或从另一台设备拉取。
 *
 * 这里只做三件事——看本机身份、按 scope 打包/接收、执行服务端下发的删除与重推
 * 指令。密钥本身从不出现在界面上：包在对象存储里是密文，只有目标设备的私钥能开。
 */
function SyncSection(props: {
  platform: ReturnType<typeof useOptionalPlatform>;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}): ReactElement {
  const [identity, setIdentity] = useState<{ deviceId: string; publicKey: string } | null>(null);
  const [targetDevice, setTargetDevice] = useState("");
  const [targetKey, setTargetKey] = useState("");
  const [scope, setScope] = useState("bridge");
  // 归属范围：凭据不只在"本机"，项目与会话里的同样需要能推给另一台设备。
  const [originScope, setOriginScope] = useState("all");
  const [bundleId, setBundleId] = useState("");
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const payload = await bridge<{ deviceId: string; publicKey: string }>(
          "/local/vault/relay/identity",
          "GET",
        );
        if (!cancelled) setIdentity(payload);
      } catch {
        // 同步代理未就绪时静默：分区里会显示"未就绪"，不需要报错条。
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const run = async (key: string, action: () => Promise<string[]>) => {
    setBusy(key);
    setResult([]);
    try {
      setResult(await action());
    } catch (cause) {
      props.onError(errorText(cause));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Panel title="本机身份" description="对方需要这个设备 ID 与公钥才能把包推给本机。">
        {identity ? (
          <div className="space-y-2 px-1 text-xs">
            <div>
              <div className="text-foreground-subtle">设备 ID</div>
              <div className="mt-0.5 flex items-center gap-2">
                <span className="min-w-0 flex-1 break-all font-mono text-[11px]">
                  {identity.deviceId}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard?.writeText(identity.deviceId);
                    props.onNotice("设备 ID 已复制。");
                  }}
                >
                  复制
                </Button>
              </div>
            </div>
            <div>
              <div className="text-foreground-subtle">公钥（X25519）</div>
              <div className="mt-0.5 flex items-center gap-2">
                <span className="min-w-0 flex-1 break-all font-mono text-[10px] text-foreground-subtle">
                  {identity.publicKey}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard?.writeText(identity.publicKey);
                    props.onNotice("公钥已复制。");
                  }}
                >
                  复制
                </Button>
              </div>
            </div>
            <p className="text-[10px] leading-relaxed text-foreground-subtle">
              私钥只在本机 <span className="font-mono">device-key.json</span>；任何同步通道都拿不到它。
            </p>
          </div>
        ) : (
          <Empty>同步代理未就绪：需要至少完成一次服务端配置。</Empty>
        )}
      </Panel>

      <Panel
        title="推送给另一台设备"
        description="按 scope 打包：Bridge 凭据只进 bridge 包，落到对方的凭据库；Desktop/共用落到保险箱。"
      >
        <div className="space-y-2 px-1 text-xs">
          <ChoiceChips
            value={scope}
            onSelect={setScope}
            options={[
              { id: "bridge", label: "Bridge 凭据" },
              { id: "desktop", label: "Desktop 凭据" },
              { id: "shared", label: "共用凭据" },
            ]}
          />
          <ChoiceChips
            value={originScope}
            onSelect={setOriginScope}
            options={[
              { id: "all", label: "全部归属" },
              { id: "device", label: "仅本机" },
              { id: "project", label: "项目" },
              { id: "session", label: "会话" },
            ]}
          />
          <Input
            placeholder="目标设备 ID"
            value={targetDevice}
            onChange={(event) => setTargetDevice(event.target.value)}
          />
          <Input
            placeholder="目标设备公钥（base64）"
            value={targetKey}
            onChange={(event) => setTargetKey(event.target.value)}
          />
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={Boolean(busy) || !targetDevice || !targetKey}
              onClick={() =>
                void run("publish", async () => {
                  const payload = await bridge<{ bundleId: string; entries: number }>(
                    "/local/vault/relay/publish",
                    "POST",
                    {
                      scope,
                      target_device: targetDevice,
                      target_public_key: targetKey,
                      origin: originScope,
                    },
                  );
                  setBundleId(payload.bundleId);
                  props.onNotice(`已打包 ${payload.entries} 条，包 ${payload.bundleId}。`);
                  return [`包 ${payload.bundleId}：${payload.entries} 条已上传`];
                })
              }
            >
              {busy === "publish" ? "打包中…" : "打包并上传"}
            </Button>
            <span className="text-[10px] text-foreground-subtle">
              只打包归属范围内、类别匹配且允许导出的条目
            </span>
          </div>
        </div>
      </Panel>

      <Panel
        title="从另一台设备接收"
        description="填入包 ID 即可拉取；应用后逐条回报结果，冲突时保留较新的本地版本。"
      >
        <div className="space-y-2 px-1 text-xs">
          <Input
            placeholder="包 ID（vb_…）"
            value={bundleId}
            onChange={(event) => setBundleId(event.target.value)}
          />
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={Boolean(busy) || !bundleId || !identity}
              onClick={() =>
                void run("pull", async () => {
                  const payload = await bridge<{
                    applied: number;
                    skipped: number;
                    failed: number;
                    entries: Array<{ relPath: string; action: string; detail?: string }>;
                  }>("/local/vault/relay/pull", "POST", {
                    bundle_id: bundleId,
                    target_device: identity?.deviceId ?? "",
                  });
                  props.onNotice(
                    `已应用 ${payload.applied} 条，跳过 ${payload.skipped} 条，失败 ${payload.failed} 条。`,
                  );
                  return payload.entries.map(
                    (entry) => `${entry.action} · ${entry.relPath}${entry.detail ? `（${entry.detail}）` : ""}`,
                  );
                })
              }
            >
              {busy === "pull" ? "拉取中…" : "拉取并应用"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={Boolean(busy)}
              onClick={() =>
                void run("drain", async () => {
                  const payload = await bridge<{ handled: number }>(
                    "/local/vault/relay/drain",
                    "POST",
                    {},
                  );
                  props.onNotice(`已处理 ${payload.handled} 条指令。`);
                  return [`处理指令 ${payload.handled} 条`];
                })
              }
            >
              执行待办指令
            </Button>
          </div>
        </div>
      </Panel>

      <Panel title="本次结果" description="逐条列出应用/跳过原因；旧值留档在 quarantine。">
        {result.length === 0 ? (
          <Empty>还没有操作记录。</Empty>
        ) : (
          <div className="space-y-1 px-1">
            {result.map((line) => (
              <div key={line} className="break-all font-mono text-[10px] text-foreground-subtle">
                {line}
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}

function ScopedSection(props: {
  sectionCopy: { title: string; description: string; empty: string };
  items: VaultOrigin[];
  selected: string;
  onSelect: (key: string) => void;
  origin?: VaultOrigin;
  entries: VaultEntry[];
  query: string;
  onQuery: (value: string) => void;
  busy: boolean;
  onEntry: (entry: VaultEntry) => void;
  onReveal: (target: string) => void;
  vaultRoot: string;
  selectedKeys: Set<string>;
  onToggle: (entry: VaultEntry) => void;
  onToggleAll: () => void;
  onSelectMany: (entries: VaultEntry[], selected: boolean) => void;
  onClearSelection: () => void;
  onExportAll: () => void;
  onExportSelected: () => void;
  onExportOne: (entry: VaultEntry) => void;
  onDeleteSelected: () => void;
  onDeleteOne: (entry: VaultEntry) => void;
  hint?: (origin: VaultOrigin) => string;
  emptyItems: string;
  extra?: ReactElement;
  /** 针对整个归属的动作（如「归入项目…」），渲染在归属标题行。 */
  originActions?: ReactElement | null;
}): ReactElement {
  return (
    <Panel
      title={props.sectionCopy.title}
      description={props.sectionCopy.description}
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative w-52">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-foreground-subtle" />
            <Input
              value={props.query}
              onChange={(event) => props.onQuery(event.target.value)}
              placeholder="按路径、用途或类型搜索"
              className="h-8 pl-7 text-xs"
            />
          </div>
          {props.extra}
          <span className="text-[11px] text-foreground-subtle">已选 {props.selectedKeys.size}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={props.busy}
            onClick={props.onExportAll}
          >
            <Download className="size-3.5" />
            导出全部
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={props.busy || props.selectedKeys.size === 0}
            onClick={props.onExportSelected}
          >
            <Download className="size-3.5" />
            导出选中（{props.selectedKeys.size}）
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={props.busy || props.selectedKeys.size === 0}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={props.onDeleteSelected}
          >
            <Trash2 className="size-3.5" />
            删除选中（{props.selectedKeys.size}）
          </Button>
        </div>
      }
    >
      {props.items.length === 0 ? (
        <Empty>{props.emptyItems}</Empty>
      ) : (
        <div className="grid gap-3 lg:grid-cols-[240px_minmax(0,1fr)]">
          <aside className="max-h-[440px] space-y-0.5 overflow-auto rounded-lg border border-border bg-background p-1">
            {props.items.map((item) => (
              <OriginRow
                key={originKey(item)}
                origin={item}
                active={props.selected === originKey(item)}
                meta={props.hint ? props.hint(item) : `${item.entries} 条`}
                onClick={() => props.onSelect(originKey(item))}
              />
            ))}
          </aside>

          <section className="min-w-0">
            {props.origin ? (
              <>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-foreground">
                      {originLabel(props.origin)}
                    </div>
                    <div className="mt-0.5 break-all font-mono text-[10px] text-foreground-subtle">
                      {props.origin.path || originKey(props.origin)}
                    </div>
                  </div>
                  {props.originActions}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    title="在文件管理器中显示这个归属的目录"
                    onClick={() =>
                      props.onReveal(
                        originAbsolutePath(props.vaultRoot, props.origin as VaultOrigin),
                      )
                    }
                  >
                    <FolderOpen className="size-3.5" />在 Finder 中显示
                  </Button>
                  <Badge variant="outline" className="text-[10px]">
                    {props.origin.entries} 条 · {props.origin.secrets} 凭据
                  </Badge>
                  {props.origin.kind === "unassigned" ? (
                    <Badge variant="outline" className="border-warning/40 text-[10px] text-warning">
                      {(() => {
                        const left = retentionLeft(props.origin);
                        return left == null
                          ? "保留期未知"
                          : left > 0
                            ? `还剩 ${left} 天`
                            : "已到期";
                      })()}
                    </Badge>
                  ) : null}
                </div>
                {props.entries.length === 0 ? (
                  <Empty>{props.query ? "没有匹配的条目。" : "这个范围还没有条目。"}</Empty>
                ) : (
                  <EntryTable
                    entries={props.entries}
                    vaultRoot={props.vaultRoot}
                    selectedKeys={props.selectedKeys}
                    onToggle={props.onToggle}
                    onToggleAll={props.onToggleAll}
                    onSelectMany={props.onSelectMany}
                    onClearSelection={props.onClearSelection}
                    onExportOne={props.onExportOne}
                    onDeleteOne={props.onDeleteOne}
                    onReveal={props.onReveal}
                    onSelect={props.onEntry}
                  />
                )}
              </>
            ) : (
              <Empty>{props.emptyItems}</Empty>
            )}
          </section>
        </div>
      )}
    </Panel>
  );
}

function OriginRow(props: {
  origin: VaultOrigin;
  meta: string;
  active?: boolean;
  onClick: () => void;
}): ReactElement {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
        props.active
          ? "bg-selected text-foreground"
          : "text-foreground-subtle hover:bg-muted/60 hover:text-foreground",
      )}
      aria-pressed={props.active}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate">{originLabel(props.origin)}</span>
        <span className="mt-0.5 block truncate text-[10px] text-foreground-subtle">
          {props.meta}
        </span>
      </span>
    </button>
  );
}

function EntryTable(props: {
  entries: VaultEntry[];
  vaultRoot: string;
  selectedKeys: Set<string>;
  onToggle: (entry: VaultEntry) => void;
  onToggleAll: () => void;
  onSelectMany: (entries: VaultEntry[], selected: boolean) => void;
  onClearSelection: () => void;
  onExportOne: (entry: VaultEntry) => void;
  onDeleteOne: (entry: VaultEntry) => void;
  onReveal: (target: string) => void;
  onSelect: (entry: VaultEntry) => void;
}): ReactElement {
  const lastIndex = useRef<number | null>(null);
  const allSelected =
    props.entries.length > 0 &&
    props.entries.every((entry) => props.selectedKeys.has(entryRefKey(entry)));
  const someSelected = props.entries.some((entry) => props.selectedKeys.has(entryRefKey(entry)));
  return (
    <div
      className="max-h-[440px] overflow-auto rounded-lg border border-border"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          props.onClearSelection();
        }
      }}
    >
      <table className="w-full border-collapse">
        <thead className="sticky top-0 bg-surface">
          <tr>
            <th className={cn(TABLE_HEAD, "w-8 px-2 py-1.5 text-left")}>
              <input
                ref={(node) => {
                  if (node) node.indeterminate = someSelected && !allSelected;
                }}
                type="checkbox"
                className="size-3.5 accent-primary"
                aria-label="全选当前列表"
                aria-checked={someSelected && !allSelected ? "mixed" : allSelected}
                checked={allSelected}
                onChange={props.onToggleAll}
              />
            </th>
            <th className={cn(TABLE_HEAD, "px-2 py-1.5 text-left")}>路径 / 用途</th>
            <th className={cn(TABLE_HEAD, "px-2 py-1.5 text-left")}>类型</th>
            <th className={cn(TABLE_HEAD, "px-2 py-1.5 text-left")}>敏感度</th>
            <th className={cn(TABLE_HEAD, "px-2 py-1.5 text-left")}>时间</th>
            <th className={cn(TABLE_HEAD, "px-2 py-1.5 text-right")}>操作</th>
          </tr>
        </thead>
        <tbody>
          {props.entries.map((entry, index) => {
            const key = entryRefKey(entry);
            const selected = props.selectedKeys.has(key);
            return (
            <tr
              key={entry.id}
              tabIndex={0}
              aria-selected={selected}
              className="cursor-pointer border-t border-border/60 hover:bg-muted/40 focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              onClick={() => props.onSelect(entry)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  props.onSelect(entry);
                }
                if (event.key === " ") {
                  event.preventDefault();
                  props.onToggle(entry);
                }
              }}
            >
              <td className={cn(TABLE_CELL, "w-8 px-2 py-1.5")}>
                <input
                  type="checkbox"
                  className="size-3.5 accent-primary"
                  aria-label={`选择 ${entry.relPath}`}
                  checked={selected}
                  onChange={() => undefined}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (event.shiftKey && lastIndex.current !== null) {
                      const from = Math.min(lastIndex.current, index);
                      const to = Math.max(lastIndex.current, index);
                      props.onSelectMany(props.entries.slice(from, to + 1), !selected);
                    } else {
                      props.onToggle(entry);
                    }
                    lastIndex.current = index;
                  }}
                />
              </td>
              <td className={cn(TABLE_CELL, "px-2 py-1.5")}>
                {entry.externalPath ? (
                  <>
                    <div className="break-all font-mono text-[11px] text-foreground">
                      {tildify(entry.externalPath)}
                    </div>
                    <div className="mt-0.5 line-clamp-1 text-[11px] text-foreground-subtle">
                      {entry.purpose}
                    </div>
                    <div className="mt-0.5 line-clamp-1 text-[10px] text-foreground-subtle/80">
                      外部引用 · {externalReferenceLabel(entry)} · 索引 {entry.relPath}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="break-all font-mono text-[11px] text-foreground">
                      {entry.relPath}
                    </div>
                    <div className="mt-0.5 line-clamp-1 text-[11px] text-foreground-subtle">
                      {entry.purpose}
                    </div>
                  </>
                )}
              </td>
              <td className={cn(TABLE_CELL, "whitespace-nowrap px-2 py-1.5")}>
                <span className="flex flex-col gap-0.5">
                  <span className="text-[11px] text-foreground">{kindLabel(entry.kind)}</span>
                  <ConsumerBadge consumer={entry.consumer} />
                </span>
              </td>
              <td className={cn(TABLE_CELL, "whitespace-nowrap px-2 py-1.5")}>
                <SensitivityBadge entry={entry} />
              </td>
              <td className={cn(TABLE_CELL, "whitespace-nowrap px-2 py-1.5 text-[11px]")}>
                {formatTime(entry.createdAt)}
              </td>
              <td className={cn(TABLE_CELL, "whitespace-nowrap px-2 py-1.5 text-right")}>
                <button
                  type="button"
                  title="导出这一条"
                  aria-label="导出这一条"
                  className="rounded p-1 text-foreground-subtle transition-colors hover:bg-muted hover:text-foreground"
                  onClick={(event) => {
                    event.stopPropagation();
                    props.onExportOne(entry);
                  }}
                >
                  <Download className="size-3.5" />
                </button>
                <button
                  type="button"
                  title="删除这一条"
                  aria-label="删除这一条"
                  className="rounded p-1 text-foreground-subtle transition-colors hover:bg-destructive/10 hover:text-destructive"
                  onClick={(event) => {
                    event.stopPropagation();
                    props.onDeleteOne(entry);
                  }}
                >
                  <Trash2 className="size-3.5" />
                </button>
                {isKubeconfigEntry(entry) ? (
                  <KubeconfigActionButtons entry={entry} vaultRoot={props.vaultRoot} />
                ) : null}
                <button
                  type="button"
                  title={
                    entry.status === "missing" ? "文件不在原位（失联）" : "在文件管理器中显示原文件"
                  }
                  aria-label="在文件管理器中显示原文件"
                  disabled={entry.status === "missing"}
                  className="rounded p-1 text-foreground-subtle transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                  onClick={(event) => {
                    event.stopPropagation();
                    const target = entryAbsolutePath(props.vaultRoot, entry);
                    if (target) props.onReveal(target);
                  }}
                >
                  <FolderOpen className="size-3.5" />
                </button>
              </td>
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SensitivityBadge(props: { entry: VaultEntry }): ReactElement {
  const label = SENSITIVITY_LABEL[props.entry.sensitivity] ?? props.entry.sensitivity;
  const tone =
    props.entry.sensitivity === "public"
      ? "border-border text-foreground-subtle"
      : props.entry.sensitivity === "internal"
        ? "border-primary/30 text-primary"
        : "border-destructive/40 text-destructive";
  return (
    <span className="inline-flex flex-col gap-0.5">
      <Badge variant="outline" className={cn("text-[10px]", tone)}>
        {label}
      </Badge>
      <span className={cn("text-[10px]", EXPORT_TONE[props.entry.exportPolicy ?? "sealed"])}>
        {EXPORT_LABEL[props.entry.exportPolicy ?? "sealed"]}
      </span>
      <span className="text-[10px] text-foreground-subtle">
        {STORAGE_LABEL[props.entry.storage ?? "vault"]} ·{" "}
        {ACCESS_LABEL[props.entry.aiAccess] ?? props.entry.aiAccess}
      </span>
    </span>
  );
}

function EntryDialog(props: {
  entry: VaultEntry | null;
  vaultRoot: string;
  busy: boolean;
  onClose: () => void;
  onArchive: (entry: VaultEntry) => void;
  onAskPromote: (entry: VaultEntry) => void;
  onPurge: (entry: VaultEntry) => void;
  onExport: (entry: VaultEntry) => void;
  onReveal: (target: string) => void;
}): ReactElement {
  const [revealed, setRevealed] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setRevealed("");
    setError("");
  }, [props.entry?.id]);

  if (!props.entry) return <></>;
  const entry = props.entry;

  const reveal = async () => {
    if (
      entry.sensitivity !== "public" &&
      !window.confirm("这是敏感内容。确认在当前屏幕显示？（可能被录屏或截图）")
    ) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const payload = await bridge<{ content: string }>("/local/vault/read", "POST", {
        origin: originKey({ kind: entry.originKind, id: entry.originId }),
        relPath: entry.relPath,
        actor: "user",
      });
      setRevealed(payload.content);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="size-4" />
            {entry.label || entry.kind}
          </DialogTitle>
          <DialogDescription>{entry.purpose || "（未填写用途）"}</DialogDescription>
        </DialogHeader>

        <dl className="grid grid-cols-3 gap-x-3 gap-y-1.5 text-xs">
          <dt className="text-foreground-subtle">归属</dt>
          {/* 路径可能很长（项目工作区 + prj id），必须单独一行并允许断词，
              否则会顶出对话框右边界（2026-12-09 截图）。 */}
          <dd className="col-span-2 min-w-0">
            <div className="min-w-0 break-words">
              {ORIGIN_KIND_LABEL[entry.originKind] ?? entry.originKind} ·{" "}
              {entry.originName || entry.originId}
            </div>
            {entry.originPath ? (
              <div
                className="mt-0.5 max-h-16 overflow-y-auto break-all rounded bg-muted/40 px-1.5 py-1 font-mono text-[10px] leading-relaxed text-foreground-subtle"
                title={entry.originPath}
              >
                {entry.originPath}
              </div>
            ) : null}
          </dd>
          <dt className="text-foreground-subtle">
            {entry.externalPath ? "索引路径" : "路径"}
          </dt>
          <dd className="col-span-2 min-w-0 break-all font-mono text-[11px] leading-relaxed">
            {entry.relPath}
          </dd>
          {entry.externalPath ? (
            <>
              <dt className="text-foreground-subtle">实际位置</dt>
              <dd className="col-span-2 min-w-0 break-all font-mono text-[11px] leading-relaxed">
                {tildify(entry.externalPath)}
                <span className="ml-2 text-[10px] text-foreground-subtle">
                  （{externalReferenceLabel(entry)}：多个厂商共用同一个凭据文件）
                </span>
              </dd>
            </>
          ) : null}
          <dt className="text-foreground-subtle">类型</dt>
          <dd className="col-span-2">{kindLabel(entry.kind)}</dd>
          <dt className="text-foreground-subtle">敏感度</dt>
          <dd className="col-span-2">
            {SENSITIVITY_LABEL[entry.sensitivity] ?? entry.sensitivity} ·{" "}
            {ACCESS_LABEL[entry.aiAccess] ?? entry.aiAccess}
          </dd>
          <dt className="text-foreground-subtle">大小 / 权限</dt>
          <dd className="col-span-2">
            {formatBytes(entry.sizeBytes)} · {entry.fileMode || "—"}{" "}
            {entry.regenerable ? "· 可重建" : "· 不可重建"}
          </dd>
          <dt className="text-foreground-subtle">来源</dt>
          <dd className="col-span-2">
            {entry.sceneAction || "—"}
            {entry.scenePlanId ? (
              <span className="ml-2 font-mono text-[10px]">{entry.scenePlanId}</span>
            ) : null}
            <span className="ml-2 text-foreground-subtle">{formatTime(entry.createdAt)}</span>
          </dd>
          {entry.archivedAt ? (
            <>
              <dt className="text-foreground-subtle">归档</dt>
              <dd className="col-span-2">
                {formatTime(entry.archivedAt)}
                <span className="ml-2 text-foreground-subtle">
                  保留 {RETENTION_DAYS} 天，可归入项目或清理
                </span>
              </dd>
            </>
          ) : null}
          <dt className="text-foreground-subtle">校验</dt>
          <dd className="col-span-2 break-all font-mono text-[10px] text-foreground-subtle">
            {entry.externalPath ? `外部引用：${entry.externalPath}` : entry.checksum || "—"}
          </dd>
          {entry.tags.length ? (
            <>
              <dt className="text-foreground-subtle">标签</dt>
              <dd className="col-span-2">{entry.tags.join("、")}</dd>
            </>
          ) : null}
        </dl>

        {error ? <Notice tone="error">{error}</Notice> : null}
        {revealed ? (
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-background p-2 text-[11px]">
            {revealed}
          </pre>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => void reveal()}
            >
              {busy ? "读取中…" : revealed ? "重新读取" : "查看内容"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={entry.status === "missing"}
              onClick={() => props.onReveal(entryAbsolutePath(props.vaultRoot, entry))}
              title={
                entry.externalPath
                  ? "在文件管理器中定位原文件（外部引用）"
                  : "在文件管理器中显示原文件"
              }
            >
              <FolderOpen className="size-3.5" />在 Finder 中显示
            </Button>
          </div>
          <div className="flex items-center gap-1.5">
            {entry.originKind === "session" || entry.originKind === "unassigned" ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={props.busy}
                onClick={() => props.onAskPromote(entry)}
              >
                <ArrowRightLeft className="size-3.5" />
                归入项目…
              </Button>
            ) : null}
            {entry.originKind === "session" ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={props.busy}
                onClick={() => props.onArchive(entry)}
              >
                <Archive className="size-3.5" />
                归入未归属
              </Button>
            ) : null}
            {entry.originKind === "unassigned" ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={props.busy}
                onClick={() => props.onPurge(entry)}
                className="text-destructive hover:text-destructive"
              >
                <Trash2 className="size-3.5" />
                永久清理
              </Button>
            ) : null}
            <Button type="button" variant="outline" size="sm" onClick={props.onClose}>
              关闭
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ExportDialog(props: {
  open: boolean;
  request: ExportSelection | null;
  backupDir: string;
  platform: ReturnType<typeof useOptionalPlatform>;
  onClose: () => void;
  onBackupDirChanged: () => void;
  onDone: (result: ExportResult) => void;
  onError: (message: string) => void;
}): ReactElement {
  const [dir, setDir] = useState(props.backupDir);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"passphrase" | "device">("passphrase");
  const [passphrase, setPassphrase] = useState("");
  const [recipient, setRecipient] = useState("");

  useEffect(() => {
    if (props.open) {
      setDir(props.backupDir);
      setResult(null);
      setError("");
      setPassphrase("");
      setMode("passphrase");
      setRecipient("");
    }
  }, [props.open, props.backupDir]);

  if (!props.open) return <></>;

  const saveDir = async (target: string) => {
    setBusy(true);
    setError("");
    try {
      await bridge("/local/vault/settings", "PUT", { backup_dir: target });
      setDir(target);
      props.onBackupDirChanged();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  const chooseDir = async () => {
    const picked = await props.platform?.selectDirectory();
    if (picked) await saveDir(picked);
  };

  const runExport = async () => {
    if (!dir) {
      setError("先选择备份目录");
      return;
    }
    const request = props.request;
    if (!request) return;
    if (mode === "passphrase" && passphrase.trim().length < 8) {
      setError("口令至少 8 位；它只用于加密这个包，不会保存");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const payload = await bridge<ExportResult>("/local/vault/export-bundle", "POST", {
        ...(request.entries?.length
          ? { entries: request.entries }
          : { origin: request.origin ?? "all" }),
        to: dir,
        mode,
        passphrase: mode === "passphrase" ? passphrase : "",
        recipient_public_key: mode === "device" ? recipient.trim() : "",
        actor: "desktop",
      });
      setResult(payload);
      props.onDone(payload);
    } catch (cause) {
      const message = errorText(cause);
      setError(message);
      props.onError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>导出凭据备份</DialogTitle>
          <DialogDescription>
            备份到指定目录，生成带清单的文件树（0600）。备份目录不是保险箱根，随时可改。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-xs">
          <div>
            <div className="text-foreground-subtle">范围</div>
            <div className="mt-0.5">{props.request?.label ?? "全部归属"}</div>
          </div>
          <div>
            <div className="text-foreground-subtle">备份目录</div>
            <div className="mt-0.5 flex items-center gap-2">
              <span className="min-w-0 flex-1 break-all font-mono text-[11px]">
                {dir || "（未设置）"}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => void chooseDir()}
              >
                <FolderOpen className="size-3.5" />
                更改
              </Button>
            </div>
          </div>
          <div>
            <div className="text-foreground-subtle">加密方式</div>
            <ChoiceChips
              value={mode}
              onSelect={(next) => setMode(next as "passphrase" | "device")}
              options={[
                { id: "passphrase", label: "口令", hint: "换机 / 交接" },
                { id: "device", label: "目标设备公钥", hint: "已配对设备" },
              ]}
            />
            <div className="mt-2">
              {mode === "passphrase" ? (
                <Input
                  type="password"
                  autoComplete="new-password"
                  placeholder="口令（至少 8 位，仅用于本次导出）"
                  value={passphrase}
                  onChange={(event) => setPassphrase(event.target.value)}
                />
              ) : (
                <Input
                  placeholder="目标设备 X25519 公钥（base64）"
                  value={recipient}
                  onChange={(event) => setRecipient(event.target.value)}
                />
              )}
            </div>
            <p className="mt-1 text-[10px] text-foreground-subtle">
              {mode === "passphrase"
                ? "包内每条凭据独立加密；口令不落盘。"
                : "只有持有对应私钥的设备能解开；服务端无法解密。"}
            </p>
          </div>
          {result ? (
            <Notice tone="ok">
              已导出 {result.entries} 条（{formatBytes(result.bytes)}）
              {result.skipped?.length ? `，跳过 ${result.skipped.length} 条禁止导出项` : ""}到 {result.path}
            </Notice>
          ) : null}
          {error ? <Notice tone="error">{error}</Notice> : null}
        </div>

        <div className="flex items-center justify-end gap-1.5">
          {result ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void window.rexyn?.revealPath?.(result.path)}
            >
              <FolderOpen className="size-3.5" />
              打开目录
            </Button>
          ) : null}
          <Button type="button" variant="outline" size="sm" onClick={props.onClose}>
            关闭
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={busy || Boolean(result)}
            onClick={() => void runExport()}
          >
            {busy ? "导出中…" : "开始导出"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * 归入项目：把一个会话/未归属范围的条目整体改归属到一个部署项目。
 *
 * 迁移的是整个 origin 而不是单条：一次 kkRepo 部署的私钥、登录凭据、日志属于
 * 同一个事实，拆开只会让引用路径失效。冲突时后端会整批拒绝，不做部分迁移。
 */
function PromoteDialog(props: {
  entry: PromoteTarget | null;
  projects: PromoteProject[];
  busy: boolean;
  onClose: () => void;
  onConfirm: (project: PromoteProject) => void;
}): ReactElement {
  const [selected, setSelected] = useState("");

  useEffect(() => {
    setSelected(props.projects[0]?.id ?? "");
  }, [props.entry?.originId, props.entry?.originKind, props.projects]);

  if (!props.entry) return <></>;
  const entry = props.entry;
  const project = props.projects.find((item) => item.id === selected);

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ArrowRightLeft className="size-4" />
            归入部署项目
          </DialogTitle>
          <DialogDescription>
            「{entry.originName || entry.originId}
            」下的全部条目会一起迁移到所选项目，文件随之移动，引用路径同步更新。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-xs">
          <div className="rounded-lg border border-border bg-background px-3 py-2">
            <div className="text-[11px] text-foreground-subtle">来源</div>
            <div className="mt-0.5">
              {ORIGIN_KIND_LABEL[entry.originKind] ?? entry.originKind} ·{" "}
              {entry.originName || entry.originId}
            </div>
            {entry.originPath ? (
              <div className="mt-0.5 break-all font-mono text-[10px] text-foreground-subtle">
                {entry.originPath}
              </div>
            ) : null}
          </div>

          {props.projects.length === 0 ? (
            <Notice tone="error">
              还没有部署项目。先在「RexynOps → 项目」创建项目，再回来认领这些凭据。
            </Notice>
          ) : (
            <div className="space-y-1.5">
              <div className="text-[11px] text-foreground-subtle">目标项目（点选，不填写）</div>
              <ChoiceChips
                label="目标项目"
                value={selected}
                onSelect={setSelected}
                options={props.projects.map((item) => ({ id: item.id, label: projectLabel(item) }))}
              />
              <p className="text-[10px] text-foreground-subtle">
                迁移后可以在该项目的「凭据保险箱」视图里看到这些条目。
              </p>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={props.onClose}>
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={props.busy || !project}
            onClick={() => project && props.onConfirm(project)}
          >
            {props.busy ? "迁移中…" : "确认归入"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * 清理：未归属条目的唯一销毁入口。
 *
 * 默认只清「已归档超过保留期」的范围；单个范围也可显式清理。无论如何都先提示
 * 导出备份——这是全产品唯一会删除凭据文件的地方。
 */
function PurgeDialog(props: {
  open: boolean;
  unassigned: VaultOrigin[];
  busy: boolean;
  onClose: () => void;
  onPurge: () => void;
  onPurgeOne: (origin: VaultOrigin) => void;
}): ReactElement {
  if (!props.open) return <></>;
  const expired = props.unassigned.filter((item) => {
    const left = retentionLeft(item);
    return left != null && left <= 0;
  });

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Trash2 className="size-4" />
            清理未归属凭据
          </DialogTitle>
          <DialogDescription>
            会话删除后凭据会转入「未归属」并保留 {RETENTION_DAYS}{" "}
            天。清理会永久删除文件，不可恢复；建议先导出备份。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2 text-xs">
          {props.unassigned.length === 0 ? (
            <Empty>没有未归属条目，无需清理。</Empty>
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {props.unassigned.map((item) => {
                const left = retentionLeft(item);
                return (
                  <div key={originKey(item)} className="flex items-center gap-2 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-foreground">{originLabel(item)}</div>
                      <div className="text-[11px] text-foreground-subtle">
                        {item.entries} 条 ·{" "}
                        {left == null ? "归档时间未知" : left > 0 ? `还剩 ${left} 天` : "已到期"}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={props.busy}
                      className="text-destructive hover:text-destructive"
                      onClick={() => props.onPurgeOne(item)}
                    >
                      清理
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
          <Notice>
            到期规则：归档时间超过 {RETENTION_DAYS}{" "}
            天。批量清理只删除到期范围，未到期的条目会继续保留。
          </Notice>
        </div>

        <div className="flex items-center justify-end gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={props.onClose}>
            关闭
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={props.busy || expired.length === 0}
            className="bg-destructive text-white hover:bg-destructive/90"
            onClick={props.onPurge}
          >
            {props.busy ? "清理中…" : `清理已到期（${expired.length}）`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const BUCKETS: {
  key: keyof Pick<AnomalyOrigin, "untracked" | "modified" | "missing" | "symlinks" | "tooLarge">;
  label: string;
  hint: string;
}[] = [
  { key: "untracked", label: "未登记", hint: "文件在库里但索引没有记录，可登记后纳入管理" },
  { key: "modified", label: "已修改", hint: "校验和与登记时不一致；确认是你改的再接受" },
  { key: "missing", label: "失联", hint: "索引有记录但文件不在；确认后可清理索引" },
  { key: "symlinks", label: "软链", hint: "扫描不跟随软链，避免把库外私钥带进来" },
  { key: "tooLarge", label: "超大", hint: "超过 256 MiB 未计算校验和" },
];

/**
 * 异常面板：把扫描结果从「一次性提示」升级为可处理的清单。
 *
 * 数据来自后端持久化的最近一次扫描（每个 origin 一份），所以打开页面就能看到，
 * 不必为了看一眼未登记文件而重新校验整个库。
 */
function AnomalyDialog(props: {
  open: boolean;
  anomalies: Anomalies | null;
  root: string;
  busy: boolean;
  onClose: () => void;
  onRegister: (origin: string) => void;
  onAccept: (origin: string, relPath: string) => void;
  onReveal: (target: string) => void;
}): ReactElement {
  if (!props.open) return <></>;
  const groups = props.anomalies?.origins ?? [];

  const absolute = (scope: string, relPath: string): string => {
    if (!props.root) return "";
    const [kind, id] = scope.split(":");
    const base =
      kind === "device" ? `${props.root}/origins/device` : `${props.root}/origins/${kind}/${id}`;
    return `${base}/${relPath}`;
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldAlert className="size-4" />
            扫描异常
          </DialogTitle>
          <DialogDescription>
            最近一次扫描与索引的差异。登记会把未登记文件纳入索引；接受变更会刷新校验和；失联条目不会自动删除。
          </DialogDescription>
        </DialogHeader>

        {groups.length === 0 ? (
          <Empty>最近一次扫描没有发现异常。</Empty>
        ) : (
          <div className="max-h-[420px] space-y-2 overflow-auto">
            {groups.map((group) => (
              <div key={group.origin} className="rounded-lg border border-border">
                <div className="flex items-center gap-2 border-b border-border bg-surface px-3 py-1.5">
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground">
                    {group.origin}
                  </span>
                  <span className="shrink-0 text-[10px] text-foreground-subtle">
                    {formatTime(group.scannedAt)}
                  </span>
                  {group.untracked.length ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={props.busy}
                      onClick={() => props.onRegister(group.origin)}
                    >
                      登记全部
                    </Button>
                  ) : null}
                </div>
                <div className="space-y-1 px-3 py-2">
                  {BUCKETS.map((bucket) => {
                    const items = group[bucket.key];
                    if (!items.length) return null;
                    return (
                      <div key={bucket.key}>
                        <div
                          className="text-[11px] font-medium text-foreground-subtle"
                          title={bucket.hint}
                        >
                          {bucket.label}（{items.length}）
                        </div>
                        <ul className="mt-0.5 space-y-0.5">
                          {items.slice(0, 8).map((relPath) => (
                            <li key={relPath} className="flex items-center gap-2">
                              <span className="min-w-0 flex-1 break-all font-mono text-[11px] text-foreground">
                                {relPath}
                              </span>
                              {bucket.key === "modified" ? (
                                <button
                                  type="button"
                                  disabled={props.busy}
                                  className="shrink-0 text-[11px] text-primary hover:underline"
                                  onClick={() => props.onAccept(group.origin, relPath)}
                                >
                                  接受变更
                                </button>
                              ) : null}
                              {bucket.key === "untracked" || bucket.key === "modified" ? (
                                <button
                                  type="button"
                                  className="shrink-0 text-[11px] text-foreground-subtle hover:underline"
                                  onClick={() => props.onReveal(absolute(group.origin, relPath))}
                                >
                                  定位
                                </button>
                              ) : null}
                            </li>
                          ))}
                          {items.length > 8 ? (
                            <li className="text-[11px] text-foreground-subtle">
                              …另有 {items.length - 8} 项
                            </li>
                          ) : null}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-end">
          <Button type="button" variant="outline" size="sm" onClick={props.onClose}>
            关闭
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
