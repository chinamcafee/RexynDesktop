import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { Search } from "lucide-react";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog.js";
import { Input } from "@/components/ui/input.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText, formatBytes, formatTime } from "./bridge.js";
import { Empty, Notice, Panel, Stat, TABLE_CELL, TABLE_HEAD } from "./ui.js";

/**
 * File vault panel.
 *
 * The vault is authoritative on the Bridge (a directory it owns); the server only
 * ever receives path/purpose/AI-affinity metadata. Everything here is a thin view
 * over `/local/vault/*`, so the panel stays correct even if the vault is scanned
 * by the CLI while this page is open.
 */

interface VaultEntry {
  id: string;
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
  tags: string[];
  sceneAction?: string;
  createdAt: string;
}

interface VaultScan {
  scanned: number;
  registered: number;
  untracked: string[];
  modified: string[];
  missing: string[];
  symlinks: string[];
  tooLarge: string[];
  durationMs: number;
  scannedAt: string;
}

interface VaultSummary {
  root: string;
  project: { name?: string; projectId?: string; clusterId?: string; env?: string };
  counts: { total: number; full: number; metadataOnly: number; denied: number };
  lastScanAt: string;
}

const ACCESS_LABEL: Record<string, string> = {
  full: "AI 可读全文",
  "metadata-only": "仅元数据",
  deny: "完全禁止",
};

const ACCESS_HINT: Record<string, string> = {
  full: "模型可以读取内容，用于排障推理",
  "metadata-only": "模型只知道存在与用途，读不到字节",
  deny: "模型连存在都不可见",
};

const ACCESS_CLASS: Record<string, string> = {
  full: "border-success/40 bg-success/10 text-success",
  "metadata-only": "border-warning/40 bg-warning/10 text-warning",
  deny: "border-destructive/40 bg-destructive/10 text-destructive",
};

const SENSITIVITY_LABEL: Record<string, string> = {
  public: "公开",
  internal: "内部",
  secret: "机密",
  "secret-non-exportable": "不可导出",
};

const GROUP_ORDER = ["credentials", "artifacts", "notes", "logs"] as const;
const GROUP_LABEL: Record<string, string> = {
  credentials: "凭据",
  artifacts: "产物",
  notes: "笔记",
  logs: "日志",
};

type AnomalyKind = "untracked" | "modified" | "missing" | "symlinks";

export function RexynVaultPanel(props: {
  project?: { name: string; environment: string; cluster_id?: string };
}): ReactElement {
  const [summary, setSummary] = useState<VaultSummary | null>(null);
  const [entries, setEntries] = useState<VaultEntry[]>([]);
  const [scan, setScan] = useState<VaultScan | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<VaultEntry | null>(null);
  const [filter, setFilter] = useState<AnomalyKind | "">("");
  const [query, setQuery] = useState("");
  const [revealed, setRevealed] = useState<{ relPath: string; content: string } | null>(null);
  const [revealError, setRevealError] = useState("");

  const load = useCallback(async () => {
    try {
      const [nextSummary, list] = await Promise.all([
        bridge<VaultSummary>("/local/vault/summary"),
        bridge<{ entries: VaultEntry[] }>("/local/vault/entries"),
      ]);
      setSummary(nextSummary);
      setEntries(list.entries ?? []);
      setError("");
    } catch (cause) {
      setError(errorText(cause));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runScan = async (register: boolean) => {
    setBusy(true);
    try {
      const result = await bridge<VaultScan>("/local/vault/scan", "POST", { register, actor: "desktop" });
      setScan(result);
      await load();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  const reveal = async (entry: VaultEntry) => {
    setRevealError("");
    setRevealed(null);
    try {
      const result = await bridge<{ content: string }>("/local/vault/read", "POST", {
        relPath: entry.relPath,
        actor: "user",
      });
      setRevealed({ relPath: entry.relPath, content: result.content });
    } catch (cause) {
      setRevealError(errorText(cause));
    }
  };

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const anomalyPaths = filter && scan ? new Set(scan[filter]) : null;
    return entries.filter((entry) => {
      if (anomalyPaths && !anomalyPaths.has(entry.relPath)) return false;
      if (!needle) return true;
      return (
        entry.relPath.toLowerCase().includes(needle) ||
        entry.purpose.toLowerCase().includes(needle) ||
        entry.kind.toLowerCase().includes(needle)
      );
    });
  }, [entries, filter, query, scan]);

  const grouped = useMemo(() => {
    const map = new Map<string, VaultEntry[]>();
    for (const entry of filtered) {
      const group = entry.relPath.split("/")[0] ?? "其他";
      const list = map.get(group) ?? [];
      list.push(entry);
      map.set(group, list);
    }
    return [...map.entries()].sort(
      (a, b) => (GROUP_ORDER as readonly string[]).indexOf(a[0]) - (GROUP_ORDER as readonly string[]).indexOf(b[0]),
    );
  }, [filtered]);

  const mismatch =
    summary?.project.clusterId && props.project?.cluster_id && summary.project.clusterId !== props.project.cluster_id;

  return (
    <div className="flex flex-col gap-3">
      <Panel
        title="文件保险箱"
        description={
          summary
            ? `${summary.project.name || props.project?.name || "未命名项目"} · ${summary.root}`
            : "保管箱只在本机；服务端只收到路径、用途与 AI 可读性，从不上传文件内容。"
        }
        actions={
          <>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void runScan(false)}>
              {busy ? "扫描中…" : "扫描"}
            </Button>
            <Button size="sm" disabled={busy} onClick={() => void runScan(true)}>
              扫描并登记
            </Button>
          </>
        }
      >
        {error ? (
          <Notice tone="error">
            Bridge 未能返回文件保险箱：{error}
            <div className="mt-2">
              <Button variant="outline" size="sm" onClick={() => void load()}>
                重试
              </Button>
            </div>
          </Notice>
        ) : !summary ? (
          <Empty>正在读取保管箱…</Empty>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Stat label="条目" value={String(summary.counts.total)} hint="登记在案的路径" />
              <Stat label="AI 可读全文" value={String(summary.counts.full)} hint="日志、笔记、产物" />
              <Stat label="仅元数据" value={String(summary.counts.metadataOnly)} hint="凭据默认在此档" />
              <Stat
                label="完全禁止"
                value={String(summary.counts.denied)}
                hint="云子账号等不可导出项"
                tone={summary.counts.denied > 0 ? "warning" : "default"}
              />
            </div>

            {mismatch ? (
              <div className="mt-3">
                <Notice>
                  当前保管箱属于集群 <code>{summary.project.clusterId}</code>，与所选项目
                  <code>{props.project?.cluster_id}</code>不同。内容仍可查看，但不要把两个环境的事实混在一起。
                </Notice>
              </div>
            ) : null}

            <p className="mt-3 text-[11px] leading-relaxed text-foreground-subtle">
              保管箱只在本机；服务端只收到路径、用途与 AI 可读性，
              <strong className="text-foreground">从不上传文件内容</strong>。
              {summary.lastScanAt ? ` 上次扫描：${formatTime(summary.lastScanAt)}` : ""}
            </p>

            {scan ? (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {(
                  [
                    ["untracked", "未登记"],
                    ["modified", "已修改"],
                    ["missing", "已丢失"],
                    ["symlinks", "符号链接"],
                  ] as const
                ).map(([kind, label]) => (
                  <Button
                    key={kind}
                    variant="outline"
                    size="sm"
                    className={cn(
                      "gap-2",
                      kind === "missing" && "border-destructive/40 text-destructive",
                      kind !== "missing" && scan[kind].length > 0 && "border-warning/40 text-warning",
                      filter === kind && "bg-selected text-foreground",
                    )}
                    onClick={() => setFilter(filter === kind ? "" : kind)}
                  >
                    {label}
                    <span className="tabular-nums">{scan[kind].length}</span>
                  </Button>
                ))}
                {scan.tooLarge.length > 0 ? (
                  <Badge variant="outline" className="text-foreground-subtle">
                    过大未校验 {scan.tooLarge.length}
                  </Badge>
                ) : null}
                <span className="ml-auto text-[11px] text-foreground-subtle">
                  {scan.scanned} 个文件 · {scan.durationMs}ms
                  {scan.registered > 0 ? ` · 新登记 ${scan.registered}` : ""}
                </span>
              </div>
            ) : null}

            <div className="mt-3 flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-foreground-subtle" />
                <Input
                  className="pl-8"
                  placeholder="按路径 / 用途 / 类型筛选"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              {filter ? (
                <Button variant="ghost" size="sm" onClick={() => setFilter("")}>
                  清除筛选
                </Button>
              ) : null}
            </div>

            {filtered.length === 0 ? (
              <Empty>
                {entries.length === 0
                  ? "还没有登记任何文件。点「扫描并登记」把项目目录纳入保管箱。"
                  : "当前筛选没有命中。"}
              </Empty>
            ) : (
              <div className="mt-4 flex flex-col gap-5">
                {grouped.map(([group, list]) => (
                  <div key={group}>
                    <div className="flex items-baseline justify-between pb-1.5 text-[11px] tracking-wide text-foreground-subtle uppercase">
                      <span>{GROUP_LABEL[group] ?? group}</span>
                      <span className="tabular-nums">{list.length}</span>
                    </div>
                    <table className="w-full border-collapse">
                      <thead>
                        <tr>
                          <th className={TABLE_HEAD}>路径</th>
                          <th className={TABLE_HEAD}>类型</th>
                          <th className={TABLE_HEAD}>AI 可读性</th>
                          <th className={TABLE_HEAD}>敏感度</th>
                          <th className={TABLE_HEAD}>大小</th>
                          <th className={TABLE_HEAD}> </th>
                        </tr>
                      </thead>
                      <tbody>
                        {list.map((entry) => (
                          <tr
                            key={entry.id}
                            className="cursor-pointer hover:bg-selected/60"
                            onClick={() => {
                              setSelected(entry);
                              setRevealed(null);
                              setRevealError("");
                            }}
                          >
                            <td className={TABLE_CELL}>
                              <div className="font-medium">{baseName(entry.relPath)}</div>
                              <div className="text-[11px] text-foreground-subtle">{dirName(entry.relPath)}</div>
                            </td>
                            <td className={TABLE_CELL}>
                              <Badge variant="outline">{entry.label}</Badge>
                            </td>
                            <td className={TABLE_CELL}>
                              <Badge variant="outline" className={ACCESS_CLASS[entry.aiAccess]}>
                                {ACCESS_LABEL[entry.aiAccess] ?? entry.aiAccess}
                              </Badge>
                            </td>
                            <td className={cn(TABLE_CELL, "text-foreground-subtle")}>
                              {SENSITIVITY_LABEL[entry.sensitivity] ?? entry.sensitivity}
                            </td>
                            <td className={cn(TABLE_CELL, "text-foreground-subtle tabular-nums")}>
                              {formatBytes(entry.sizeBytes)}
                            </td>
                            <td className={cn(TABLE_CELL, "text-right text-foreground-subtle")}>查看</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </Panel>

      <Dialog
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) {
            setSelected(null);
            setRevealed(null);
            setRevealError("");
          }
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{selected ? baseName(selected.relPath) : ""}</DialogTitle>
            <DialogDescription className="break-all">{selected?.relPath}</DialogDescription>
          </DialogHeader>
          {selected ? (
            <div className="flex flex-col gap-3">
              <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs">
                <dt className="text-foreground-subtle">类型</dt>
                <dd>
                  {selected.label} <span className="text-foreground-subtle">({selected.kind})</span>
                </dd>
                <dt className="text-foreground-subtle">用途</dt>
                <dd>{selected.purpose || <span className="text-foreground-subtle">未填写</span>}</dd>
                <dt className="text-foreground-subtle">AI 可读性</dt>
                <dd>
                  {ACCESS_LABEL[selected.aiAccess]}
                  <div className="text-[11px] text-foreground-subtle">{ACCESS_HINT[selected.aiAccess]}</div>
                </dd>
                <dt className="text-foreground-subtle">敏感度</dt>
                <dd>{SENSITIVITY_LABEL[selected.sensitivity] ?? selected.sensitivity}</dd>
                <dt className="text-foreground-subtle">可重建</dt>
                <dd>{selected.regenerable ? "是（删了能重来）" : "否（删了就是事故）"}</dd>
                <dt className="text-foreground-subtle">文件权限</dt>
                <dd className="text-foreground-subtle">{selected.fileMode || "—"}</dd>
                <dt className="text-foreground-subtle">校验值</dt>
                <dd className="font-mono text-[11px] break-all text-foreground-subtle">
                  {selected.checksum || "未计算"}
                </dd>
                <dt className="text-foreground-subtle">登记时间</dt>
                <dd className="text-foreground-subtle">{formatTime(selected.createdAt)}</dd>
              </dl>

              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                <Button variant="outline" size="sm" onClick={() => void reveal(selected)}>
                  以我的身份查看内容
                </Button>
                <span className="text-[11px] text-foreground-subtle">
                  以 Agent 身份读取时，仅「AI 可读全文」的条目会成功。
                </span>
              </div>

              {revealError ? <Notice tone="error">{revealError}</Notice> : null}
              {revealed && revealed.relPath === selected.relPath ? (
                <pre className="max-h-[40vh] overflow-auto rounded-lg border border-border bg-background p-3 font-mono text-[11.5px] leading-relaxed break-words whitespace-pre-wrap">
                  {revealed.content}
                </pre>
              ) : null}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function baseName(path: string): string {
  const index = path.lastIndexOf("/");
  return index >= 0 ? path.slice(index + 1) : path;
}

function dirName(path: string): string {
  const index = path.lastIndexOf("/");
  return index >= 0 ? path.slice(0, index) : "";
}
