/* eslint-disable max-lines -- 凭据保险箱把归属侧栏、条目表、归入项目/清理/异常三个弹窗放在同一屏，状态互相引用；拆文件会把这套状态机拆散，后续按弹窗独立成路由时再收敛。 */
import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import {
  AlertTriangle,
  Archive,
  ArrowRightLeft,
  Download,
  FolderOpen,
  KeyRound,
  RefreshCw,
  ScanLine,
  Search,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog.js";
import { Input } from "@/components/ui/input.js";
import { cn } from "@/components/lib/utils.js";
import { useOptionalPlatform } from "@/hooks/usePlatform.js";
import { bridge, errorText, formatBytes, formatTime } from "./bridge.js";
import { Empty, Field, Notice, Panel, Stat, TABLE_CELL, TABLE_HEAD } from "./ui.js";

/**
 * 凭据保险箱（统一视图）。
 *
 * 一个 Bridge 一个库，库内按 origin 分区：设备 / 部署项目 / 独立会话 / 未归属。
 * 页面只做三件事：看得见（按归属筛选）、看得懂（用途+场景+敏感度）、拿得走
 * （导出到备份目录）。写入由部署与采购链路完成，这里不提供手工上传入口。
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
  totals: { untracked: number; modified: number; missing: number; symlinks: number; tooLarge: number };
}

interface ExportResult {
  path: string;
  origin: string;
  entries: number;
  bytes: number;
  exportedAt: string;
}

interface PromoteProject {
  id: string;
  name: string;
  environment: string;
}

const RETENTION_DAYS = 30;

const ACCESS_LABEL: Record<string, string> = {
  full: "AI 可读全文",
  "metadata-only": "仅元数据",
  deny: "完全禁止",
};

const SENSITIVITY_LABEL: Record<string, string> = {
  public: "公开",
  internal: "内部",
  secret: "机密",
  "secret-non-exportable": "禁止导出",
};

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
  device: "设备",
  project: "项目",
  session: "会话",
  unassigned: "未归属",
};

function originKey(o: { kind: string; id: string }): string {
  return `${o.kind}:${o.id}`;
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

export function RexynVaultPanel(props: {
  project?: { name: string; environment: string };
  /** Deployment projects available as promote targets. */
  projects?: PromoteProject[];
}): ReactElement {
  const platform = useOptionalPlatform();
  const [origin, setOrigin] = useState("all");
  const [origins, setOrigins] = useState<VaultOrigin[]>([]);
  const [entries, setEntries] = useState<VaultEntry[]>([]);
  const [summary, setSummary] = useState<VaultSummary | null>(null);
  const [anomalies, setAnomalies] = useState<Anomalies | null>(null);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [detail, setDetail] = useState<VaultEntry | null>(null);
  const [promoteTarget, setPromoteTarget] = useState<VaultEntry | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [purgeOpen, setPurgeOpen] = useState(false);
  const [anomalyOpen, setAnomalyOpen] = useState(false);

  const reload = useCallback(async (scope = origin) => {
    setError("");
    try {
      const [summaryPayload, originsPayload, entriesPayload, anomalyPayload] = await Promise.all([
        bridge<VaultSummary>(`/local/vault/summary?origin=${encodeURIComponent(scope)}`),
        bridge<{ origins: VaultOrigin[] }>("/local/vault/origins"),
        bridge<{ entries: VaultEntry[] }>(`/local/vault/entries?origin=${encodeURIComponent(scope)}`),
        bridge<Anomalies>("/local/vault/anomalies").catch(() => null),
      ]);
      setSummary(summaryPayload);
      setOrigins(originsPayload.origins ?? []);
      setEntries(entriesPayload.entries ?? []);
      setAnomalies(anomalyPayload);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoading(false);
    }
  }, [origin]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return entries;
    return entries.filter(
      (entry) =>
        entry.relPath.toLowerCase().includes(needle) ||
        entry.purpose.toLowerCase().includes(needle) ||
        (entry.originName ?? "").toLowerCase().includes(needle),
    );
  }, [entries, query]);

  const groups = useMemo(
    () => ({
      project: origins.filter((item) => item.kind === "project"),
      session: origins.filter((item) => item.kind === "session"),
      unassigned: origins.filter((item) => item.kind === "unassigned"),
      device: origins.find((item) => item.kind === "device"),
    }),
    [origins],
  );

  const runScan = useCallback(
    async (register: boolean) => {
      setBusy(register ? "scan-register" : "scan");
      setError("");
      setNotice("");
      try {
        const scopes = origin === "all" ? origins.map(originKey) : [origin];
        const results: ScanResult[] = [];
        for (const scope of scopes.length ? scopes : ["device"]) {
          results.push(
            await bridge<ScanResult>("/local/vault/scan", "POST", { origin: scope, register, actor: "desktop" }),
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
    [origin, origins, reload],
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
        const scope = originKey({ kind: target.originKind, id: target.originId });
        const result = await bridge<{ moved: number }>("/local/vault/archive", "POST", {
          origin: scope,
          actor: "desktop",
        });
        setNotice(`已转入「未归属」：${result.moved} 条；文件未被删除`);
        setDetail(null);
        setOrigin("all");
        await reload("all");
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [reload],
  );

  const promoteOrigin = useCallback(
    async (target: VaultEntry, project: PromoteProject) => {
      setBusy("promote");
      setError("");
      try {
        const from = originKey({ kind: target.originKind, id: target.originId });
        const result = await bridge<{ moved: number }>("/local/vault/promote", "POST", {
          from,
          to: `project:${project.id}`,
          actor: "desktop",
        });
        const label = projectLabel(project);
        setNotice(`已把 ${result.moved} 条归入「${label}」；文件与引用路径已同步移动`);
        setDetail(null);
        setOrigin(`project:${project.id}`);
        await reload(`project:${project.id}`);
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
        const result = await bridge<{ origins: string[]; entries: number; files: number; bytes: number }>(
          "/local/vault/purge",
          "POST",
          {
            origin: scope ? originKey(scope) : "all",
            older_than_days: RETENTION_DAYS,
            confirm: true,
            actor: "desktop",
          },
        );
        setNotice(
          `已清理 ${result.origins.length} 个未归属范围、${result.entries} 条（${formatBytes(result.bytes)}）`,
        );
        setPurgeOpen(false);
        setDetail(null);
        setOrigin("all");
        await reload("all");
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

  const reveal = useCallback((target: string) => {
    void window.rexyn?.revealPath?.(target);
  }, []);

  return (
    <div className="space-y-3">
      <Panel
        title="凭据保险箱"
        description="Rexyn 产生的凭据、密钥与产物都收在这里：按归属查看，按需导出。内容默认不下发给模型。"
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            {anomalyCount(anomalies) > 0 ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => setAnomalyOpen(true)}>
                <AlertTriangle className="size-3.5 text-warning" />
                异常 {anomalyCount(anomalies)}
              </Button>
            ) : null}
            <Button type="button" variant="ghost" size="sm" disabled={Boolean(busy)} onClick={() => void runScan(false)}>
              <ScanLine className="size-3.5" />
              {busy === "scan" ? "扫描中…" : "扫描"}
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={Boolean(busy)} onClick={() => void runScan(true)}>
              登记新文件
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={Boolean(busy)} onClick={() => setExportOpen(true)}>
              <Download className="size-3.5" />
              导出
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
        }
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="条目" value={String(summary?.counts.total ?? 0)} hint="当前筛选范围" />
          <Stat label="凭据" value={String(summary?.counts.secrets ?? 0)} hint="secret 与禁止导出" />
          <Stat label="仅元数据" value={String(summary?.counts.metadataOnly ?? 0)} hint="Agent 只能看用途" />
          <Stat label="AI 可读" value={String(summary?.counts.full ?? 0)} hint="日志、笔记、产物" />
        </div>

        {error ? <Notice tone="error">{error}</Notice> : null}
        {notice ? <Notice tone="ok">{notice}</Notice> : null}

        <div className="mt-3 grid gap-3 lg:grid-cols-[210px_minmax(0,1fr)]">
          <aside className="space-y-2">
            <OriginRow
              active={origin === "all"}
              label="全部"
              count={origins.reduce((sum, item) => sum + item.entries, 0)}
              onSelect={() => setOrigin("all")}
            />
            {groups.device ? (
              <OriginRow
                active={origin === originKey(groups.device)}
                label="本机"
                count={groups.device.entries}
                hint="设备级：云 API 密钥、审批密钥"
                onSelect={() => setOrigin(originKey(groups.device as VaultOrigin))}
              />
            ) : null}
            <OriginGroup
              title="部署项目"
              empty="还没有项目凭据"
              items={groups.project}
              origin={origin}
              onSelect={setOrigin}
            />
            <OriginGroup
              title="独立会话"
              empty="独立会话部署后会出现在这里"
              items={groups.session}
              origin={origin}
              onSelect={setOrigin}
            />
            <OriginGroup
              title="未归属"
              empty="没有待认领的条目"
              items={groups.unassigned}
              origin={origin}
              onSelect={setOrigin}
              hint={(item) => {
                const left = retentionLeft(item);
                if (left == null) return "归档后保留 " + RETENTION_DAYS + " 天";
                return left > 0 ? `还剩 ${left} 天可认领` : "已到期，可清理";
              }}
            />
            {groups.unassigned.length ? (
              <button
                type="button"
                onClick={() => setPurgeOpen(true)}
                className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[11px] text-foreground-subtle transition-colors hover:bg-muted/60 hover:text-destructive"
              >
                <Trash2 className="size-3" />
                清理已到期条目…
              </button>
            ) : null}
            <div className="rounded-lg border border-border bg-background px-2.5 py-2 text-[11px] leading-relaxed text-foreground-subtle">
              <div className="font-medium text-foreground">库位置</div>
              <div className="mt-0.5 break-all font-mono">{summary?.root ?? "…"}</div>
              {summary?.lastScanAt ? <div className="mt-1">上次扫描 {formatTime(summary.lastScanAt)}</div> : null}
            </div>
          </aside>

          <section className="min-w-0">
            <div className="mb-2 flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-foreground-subtle" />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="按路径、用途或归属搜索"
                  className="h-8 pl-7 text-xs"
                />
              </div>
              <span className="shrink-0 text-[11px] text-foreground-subtle">{filtered.length} 条</span>
            </div>

            {loading ? (
              <Empty>正在读取保险箱…</Empty>
            ) : filtered.length === 0 ? (
              <Empty>
                {entries.length === 0
                  ? "这个范围还没有条目。部署 kkRepo 或采购主机后，凭据会自动收进来；也可以先「登记新文件」把已有文件收编。"
                  : "没有匹配的条目。"}
              </Empty>
            ) : (
              <div className="max-h-[460px] overflow-auto rounded-lg border border-border">
                <table className="w-full border-collapse">
                  <thead className="sticky top-0 bg-surface">
                    <tr>
                      {origin === "all" ? <th className={cn(TABLE_HEAD, "px-2 py-1.5 text-left")}>归属</th> : null}
                      <th className={cn(TABLE_HEAD, "px-2 py-1.5 text-left")}>路径 / 用途</th>
                      <th className={cn(TABLE_HEAD, "px-2 py-1.5 text-left")}>类型</th>
                      <th className={cn(TABLE_HEAD, "px-2 py-1.5 text-left")}>敏感度</th>
                      <th className={cn(TABLE_HEAD, "px-2 py-1.5 text-left")}>时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((entry) => (
                      <tr
                        key={entry.id}
                        className="cursor-pointer border-t border-border/60 hover:bg-muted/40"
                        onClick={() => setDetail(entry)}
                      >
                        {origin === "all" ? (
                          <td className={cn(TABLE_CELL, "whitespace-nowrap px-2 py-1.5")}>
                            <OriginBadge entry={entry} />
                          </td>
                        ) : null}
                        <td className={cn(TABLE_CELL, "px-2 py-1.5")}>
                          <div className="break-all font-mono text-[11px] text-foreground">{entry.relPath}</div>
                          <div className="mt-0.5 line-clamp-1 text-[11px] text-foreground-subtle">{entry.purpose}</div>
                        </td>
                        <td className={cn(TABLE_CELL, "whitespace-nowrap px-2 py-1.5")}>
                          {KIND_LABEL[entry.kind] ?? entry.kind}
                        </td>
                        <td className={cn(TABLE_CELL, "whitespace-nowrap px-2 py-1.5")}>
                          <SensitivityBadge entry={entry} />
                        </td>
                        <td className={cn(TABLE_CELL, "whitespace-nowrap px-2 py-1.5 text-[11px]")}>
                          {formatTime(entry.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {anomalyCount(anomalies) > 0 ? (
              <button
                type="button"
                onClick={() => setAnomalyOpen(true)}
                className="mt-2 flex w-full items-start gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-left text-[11px] text-amber-700 transition-colors hover:bg-amber-500/15"
              >
                <ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="font-medium">最近一次扫描有 {anomalyCount(anomalies)} 项待处理</span>
                  <span className="mt-0.5 block">
                    未登记 {anomalies?.totals.untracked ?? 0} · 已修改 {anomalies?.totals.modified ?? 0} · 失联{" "}
                    {anomalies?.totals.missing ?? 0} · 软链 {anomalies?.totals.symlinks ?? 0}
                    {anomalies?.totals.tooLarge ? ` · 超大 ${anomalies.totals.tooLarge}` : ""}
                  </span>
                </span>
                <span className="shrink-0 text-amber-700">处理…</span>
              </button>
            ) : null}
          </section>
        </div>
      </Panel>

      <EntryDialog
        entry={detail}
        onClose={() => setDetail(null)}
        onArchive={archiveOrigin}
        onAskPromote={(entry) => {
          setDetail(null);
          setPromoteTarget(entry);
        }}
        onPurge={(entry) =>
          void purge({ kind: entry.originKind, id: entry.originId, entries: 0, secrets: 0, name: entry.originName })
        }
        onReveal={reveal}
        busy={Boolean(busy)}
      />

      <PromoteDialog
        entry={promoteTarget}
        projects={props.projects ?? []}
        busy={busy === "promote"}
        onClose={() => setPromoteTarget(null)}
        onConfirm={(project) => {
          if (promoteTarget) void promoteOrigin(promoteTarget, project);
          setPromoteTarget(null);
        }}
      />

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
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        origin={origin}
        originLabel={
          origin === "all"
            ? "全部"
            : (() => {
                const found = origins.find((item) => originKey(item) === origin);
                return found ? originLabel(found) : origin;
              })()
        }
        backupDir={summary?.settings.backupDir ?? ""}
        platform={platform}
        onBackupDirChanged={() => void reload()}
        onDone={(result) => {
          setNotice(`已导出 ${result.entries} 条到 ${result.path}`);
          setExportOpen(false);
          void reload();
        }}
        onError={setError}
      />
    </div>
  );
}

function OriginRow(props: {
  active: boolean;
  label: string;
  count: number;
  hint?: string;
  onSelect: () => void;
}): ReactElement {
  return (
    <button
      type="button"
      onClick={props.onSelect}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors",
        props.active ? "bg-selected text-foreground" : "text-foreground-subtle hover:bg-muted/60 hover:text-foreground",
      )}
      aria-pressed={props.active}
    >
      <span className="min-w-0 flex-1 truncate">
        {props.label}
        {props.hint ? <span className="mt-0.5 block text-[10px] text-foreground-subtle">{props.hint}</span> : null}
      </span>
      <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] tabular-nums">{props.count}</span>
    </button>
  );
}

function OriginGroup(props: {
  title: string;
  empty: string;
  items: VaultOrigin[];
  origin: string;
  onSelect: (key: string) => void;
  hint?: (item: VaultOrigin) => string | undefined;
}): ReactElement {
  return (
    <div className="space-y-0.5">
      <div className="px-2 pt-1 text-[10px] font-medium uppercase tracking-wide text-foreground-subtle">
        {props.title}
      </div>
      {props.items.length === 0 ? (
        <div className="px-2 pb-1 text-[11px] text-foreground-subtle">{props.empty}</div>
      ) : (
        props.items.map((item) => (
          <OriginRow
            key={originKey(item)}
            active={props.origin === originKey(item)}
            label={originLabel(item)}
            count={item.entries}
            hint={props.hint?.(item)}
            onSelect={() => props.onSelect(originKey(item))}
          />
        ))
      )}
    </div>
  );
}

function OriginBadge(props: { entry: VaultEntry }): ReactElement {
  const kind = ORIGIN_KIND_LABEL[props.entry.originKind] ?? props.entry.originKind;
  const name = props.entry.originName || props.entry.originId;
  return (
    <span className="inline-flex items-center gap-1">
      <Badge variant="outline" className="text-[10px]">
        {kind}
      </Badge>
      <span className="max-w-[9rem] truncate text-[11px] text-foreground-subtle" title={props.entry.originPath}>
        {name}
      </span>
    </span>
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
      <span className="text-[10px] text-foreground-subtle">
        {ACCESS_LABEL[props.entry.aiAccess] ?? props.entry.aiAccess}
      </span>
    </span>
  );
}

function EntryDialog(props: {
  entry: VaultEntry | null;
  busy: boolean;
  onClose: () => void;
  onArchive: (entry: VaultEntry) => void;
  onAskPromote: (entry: VaultEntry) => void;
  onPurge: (entry: VaultEntry) => void;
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
          <dd className="col-span-2">
            {ORIGIN_KIND_LABEL[entry.originKind] ?? entry.originKind} · {entry.originName || entry.originId}
            {entry.originPath ? (
              <span className="ml-2 font-mono text-[10px] text-foreground-subtle">{entry.originPath}</span>
            ) : null}
          </dd>
          <dt className="text-foreground-subtle">路径</dt>
          <dd className="col-span-2 break-all font-mono text-[11px]">{entry.relPath}</dd>
          <dt className="text-foreground-subtle">类型</dt>
          <dd className="col-span-2">{KIND_LABEL[entry.kind] ?? entry.kind}</dd>
          <dt className="text-foreground-subtle">敏感度</dt>
          <dd className="col-span-2">
            {SENSITIVITY_LABEL[entry.sensitivity] ?? entry.sensitivity} ·{" "}
            {ACCESS_LABEL[entry.aiAccess] ?? entry.aiAccess}
          </dd>
          <dt className="text-foreground-subtle">大小 / 权限</dt>
          <dd className="col-span-2">
            {formatBytes(entry.sizeBytes)} · {entry.fileMode || "—"} {entry.regenerable ? "· 可重建" : "· 不可重建"}
          </dd>
          <dt className="text-foreground-subtle">来源</dt>
          <dd className="col-span-2">
            {entry.sceneAction || "—"}
            {entry.scenePlanId ? <span className="ml-2 font-mono text-[10px]">{entry.scenePlanId}</span> : null}
            <span className="ml-2 text-foreground-subtle">{formatTime(entry.createdAt)}</span>
          </dd>
          {entry.archivedAt ? (
            <>
              <dt className="text-foreground-subtle">归档</dt>
              <dd className="col-span-2">
                {formatTime(entry.archivedAt)}
                <span className="ml-2 text-foreground-subtle">保留 {RETENTION_DAYS} 天，可归入项目或清理</span>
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
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void reveal()}>
              {busy ? "读取中…" : revealed ? "重新读取" : "查看内容"}
            </Button>
            {entry.externalPath ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => props.onReveal(entry.externalPath as string)}
                title="在文件管理器中定位原文件（外部引用）"
              >
                <FolderOpen className="size-3.5" />
                定位
              </Button>
            ) : null}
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
  origin: string;
  originLabel: string;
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

  useEffect(() => {
    if (props.open) {
      setDir(props.backupDir);
      setResult(null);
      setError("");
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
    setBusy(true);
    setError("");
    try {
      const payload = await bridge<ExportResult>("/local/vault/export", "POST", {
        origin: props.origin,
        to: dir,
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
            <div className="mt-0.5">{props.origin === "all" ? "全部归属" : props.originLabel}</div>
          </div>
          <div>
            <div className="text-foreground-subtle">备份目录</div>
            <div className="mt-0.5 flex items-center gap-2">
              <span className="min-w-0 flex-1 break-all font-mono text-[11px]">{dir || "（未设置）"}</span>
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void chooseDir()}>
                <FolderOpen className="size-3.5" />
                更改
              </Button>
            </div>
          </div>
          {result ? (
            <Notice tone="ok">
              已导出 {result.entries} 条（{formatBytes(result.bytes)}）到 {result.path}
            </Notice>
          ) : null}
          {error ? <Notice tone="error">{error}</Notice> : null}
        </div>

        <div className="flex items-center justify-end gap-1.5">
          {result ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => void window.rexyn?.revealPath?.(result.path)}>
              <FolderOpen className="size-3.5" />
              打开目录
            </Button>
          ) : null}
          <Button type="button" variant="outline" size="sm" onClick={props.onClose}>
            关闭
          </Button>
          <Button type="button" size="sm" disabled={busy || Boolean(result)} onClick={() => void runExport()}>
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
  entry: VaultEntry | null;
  projects: PromoteProject[];
  busy: boolean;
  onClose: () => void;
  onConfirm: (project: PromoteProject) => void;
}): ReactElement {
  const [selected, setSelected] = useState("");

  useEffect(() => {
    setSelected(props.projects[0]?.id ?? "");
  }, [props.entry?.id, props.projects]);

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
            「{entry.originName || entry.originId}」下的全部条目会一起迁移到所选项目，文件随之移动，引用路径同步更新。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-xs">
          <div className="rounded-lg border border-border bg-background px-3 py-2">
            <div className="text-[11px] text-foreground-subtle">来源</div>
            <div className="mt-0.5">
              {ORIGIN_KIND_LABEL[entry.originKind] ?? entry.originKind} · {entry.originName || entry.originId}
            </div>
            {entry.originPath ? (
              <div className="mt-0.5 break-all font-mono text-[10px] text-foreground-subtle">{entry.originPath}</div>
            ) : null}
          </div>

          {props.projects.length === 0 ? (
            <Notice tone="error">还没有部署项目。先在「RexynOps → 项目」创建项目，再回来认领这些凭据。</Notice>
          ) : (
            <Field label="目标项目" hint="迁移后可以在该项目的「凭据保险箱」视图里看到这些条目。">
              <select
                value={selected}
                onChange={(event) => setSelected(event.target.value)}
                className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
              >
                {props.projects.map((item) => (
                  <option key={item.id} value={item.id}>
                    {projectLabel(item)}
                  </option>
                ))}
              </select>
            </Field>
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
            会话删除后凭据会转入「未归属」并保留 {RETENTION_DAYS} 天。清理会永久删除文件，不可恢复；建议先导出备份。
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
                        {item.entries} 条 · {left == null ? "归档时间未知" : left > 0 ? `还剩 ${left} 天` : "已到期"}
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
            到期规则：归档时间超过 {RETENTION_DAYS} 天。批量清理只删除到期范围，未到期的条目会继续保留。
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

const BUCKETS: { key: keyof Pick<AnomalyOrigin, "untracked" | "modified" | "missing" | "symlinks" | "tooLarge">; label: string; hint: string }[] = [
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
    const base = kind === "device" ? `${props.root}/origins/device` : `${props.root}/origins/${kind}/${id}`;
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
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground">{group.origin}</span>
                  <span className="shrink-0 text-[10px] text-foreground-subtle">{formatTime(group.scannedAt)}</span>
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
                        <div className="text-[11px] font-medium text-foreground-subtle" title={bucket.hint}>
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
                            <li className="text-[11px] text-foreground-subtle">…另有 {items.length - 8} 项</li>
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
