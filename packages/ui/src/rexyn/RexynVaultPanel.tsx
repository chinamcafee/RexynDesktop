import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import {
  Archive,
  Download,
  FolderOpen,
  KeyRound,
  RefreshCw,
  ScanLine,
  Search,
  ShieldAlert,
} from "lucide-react";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog.js";
import { Input } from "@/components/ui/input.js";
import { cn } from "@/components/lib/utils.js";
import { useOptionalPlatform } from "@/hooks/usePlatform.js";
import { bridge, errorText, formatBytes, formatTime } from "./bridge.js";
import { Empty, Notice, Panel, Stat, TABLE_CELL, TABLE_HEAD } from "./ui.js";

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
}

interface ExportResult {
  path: string;
  origin: string;
  entries: number;
  bytes: number;
  exportedAt: string;
}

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

export function RexynVaultPanel(_props: { project?: { name: string; environment: string } }): ReactElement {
  const platform = useOptionalPlatform();
  const [origin, setOrigin] = useState("all");
  const [origins, setOrigins] = useState<VaultOrigin[]>([]);
  const [entries, setEntries] = useState<VaultEntry[]>([]);
  const [summary, setSummary] = useState<VaultSummary | null>(null);
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [detail, setDetail] = useState<VaultEntry | null>(null);
  const [exportOpen, setExportOpen] = useState(false);

  const reload = useCallback(async (scope = origin) => {
    setError("");
    try {
      const [summaryPayload, originsPayload, entriesPayload] = await Promise.all([
        bridge<VaultSummary>(`/local/vault/summary?origin=${encodeURIComponent(scope)}`),
        bridge<{ origins: VaultOrigin[] }>("/local/vault/origins"),
        bridge<{ entries: VaultEntry[] }>(`/local/vault/entries?origin=${encodeURIComponent(scope)}`),
      ]);
      setSummary(summaryPayload);
      setOrigins(originsPayload.origins ?? []);
      setEntries(entriesPayload.entries ?? []);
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
        setScan(
          results[0]
            ? {
                ...results[0],
                scanned: total.scanned,
                registered: total.registered,
                untracked: results.flatMap((item) => item.untracked),
                modified: results.flatMap((item) => item.modified),
                missing: results.flatMap((item) => item.missing),
                symlinks: results.flatMap((item) => item.symlinks),
              }
            : null,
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
          `把「${target.originName || target.originId}」的条目转入「未归属」？\n文件会保留 30 天，不会被删除。`,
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
            />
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

            {scan && (scan.untracked.length || scan.missing.length || scan.symlinks.length) ? (
              <div className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-700">
                <div className="flex items-center gap-1.5 font-medium">
                  <ShieldAlert className="size-3.5" />
                  扫描发现需要处理的项目
                </div>
                {scan.untracked.length ? (
                  <div className="mt-1">
                    未登记：{scan.untracked.slice(0, 6).join("、")}
                    {scan.untracked.length > 6 ? "…" : ""}
                  </div>
                ) : null}
                {scan.missing.length ? <div>失联：{scan.missing.slice(0, 6).join("、")}</div> : null}
                {scan.symlinks.length ? <div>软链（未跟随）：{scan.symlinks.slice(0, 6).join("、")}</div> : null}
              </div>
            ) : null}
          </section>
        </div>
      </Panel>

      <EntryDialog
        entry={detail}
        onClose={() => setDetail(null)}
        onArchive={archiveOrigin}
        onReveal={reveal}
        busy={Boolean(busy)}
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
