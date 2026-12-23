import { useEffect, useMemo, useState } from "react";
import { Copy, ExternalLink, Network, Play, RefreshCw, Square, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { usePlatform } from "@/hooks/usePlatform.js";
import type { Candidate, Lease } from "@/rexyn/access/rexynAccessStore.js";
import { time } from "./accessPresentation.js";

const TUNNEL_PROTOCOLS = new Set(["web", "http", "registry", "headlamp", "grafana"]);
const DEFAULT_TUNNEL_TTL_SECONDS = 900;
const TUNNEL_TTL_OPTIONS = [
  { seconds: 900, label: "15 分钟" },
  { seconds: 1800, label: "30 分钟" },
  { seconds: 3600, label: "1 小时" },
  { seconds: 7200, label: "2 小时" },
  { seconds: 10800, label: "3 小时" },
];

export type TunnelBatchPreviewItemData = {
  entryId: string;
  name?: string;
  protocol?: string;
  eligible: boolean;
  reason?: string;
  active?: boolean;
  leaseId?: string;
};
export type TunnelBatchPreviewData = {
  previewId: string;
  digest: string;
  owner: string;
  entries: string[];
  ttlSeconds: number;
  items: TunnelBatchPreviewItemData[];
  expiresAt: string;
};
export type TunnelBatchItemResultData = {
  entryId: string;
  status: "ready" | "failed";
  code?: string;
  lease?: Lease;
  reused?: boolean;
};
export type TunnelBatchResultData = {
  previewId: string;
  digest: string;
  owner: string;
  items: TunnelBatchItemResultData[];
  succeeded: number;
  failed: number;
  created: number;
  reused: number;
};
export type TunnelBatchStopData = { previewId: string; stopped: string[]; count: number };

function scenarioOf(entry: Candidate): string {
  if (entry.protocol === "registry") return "镜像仓库";
  if (entry.protocol === "grafana" || entry.protocol === "headlamp") return "面板与可观测";
  return "Web 服务";
}

function appLabel(entry: Candidate): string {
  return entry.resourceId || entry.source || "当前项目";
}

function remainingLabel(expiresAt: string, now: number): string {
  const left = Date.parse(expiresAt) - now;
  if (!Number.isFinite(left) || left <= 0) return "已到期";
  const minutes = Math.floor(left / 60000);
  const seconds = Math.floor((left % 60000) / 1000);
  return minutes > 0 ? `剩余 ${minutes} 分 ${String(seconds).padStart(2, "0")} 秒` : `剩余 ${seconds} 秒`;
}

export function AccessTunnelsPanel({
  entries,
  leases,
  busy,
  disabled,
  projectLabel,
  onStart,
  onStop,
  onPreviewBatch,
  onStartBatch,
  onStopBatch,
}: {
  entries: Candidate[];
  leases: Lease[];
  busy: boolean;
  disabled: boolean;
  projectLabel?: string;
  onStart: (entryId: string, ttlSeconds: number) => void | Promise<void>;
  onStop: (leaseId: string) => void | Promise<void>;
  onPreviewBatch?: (entryIds: string[], ttlSeconds: number) => Promise<TunnelBatchPreviewData>;
  onStartBatch?: (previewId: string, digest: string) => Promise<TunnelBatchResultData>;
  onStopBatch?: (previewId: string, digest: string) => Promise<TunnelBatchStopData>;
}) {
  const platform = usePlatform();
  const [ttlSeconds, setTTL] = useState(DEFAULT_TUNNEL_TTL_SECONDS);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [tick, setTick] = useState(() => Date.now());
  const [preview, setPreview] = useState<TunnelBatchPreviewData | null>(null);
  const [result, setResult] = useState<TunnelBatchResultData | null>(null);
  const [stopSummary, setStopSummary] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [pending, setPending] = useState<"" | "preview" | "start" | "retry" | "stop-batch">("");
  const [singlePending, setSinglePending] = useState<string>("");

  useEffect(() => {
    const timer = window.setInterval(() => setTick(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);

  const tunnelable = useMemo(
    () =>
      entries.filter(
        (entry) =>
          entry.status !== "retired" && entry.route === "ssh" && TUNNEL_PROTOCOLS.has(entry.protocol),
      ),
    [entries],
  );
  const tunnelableIds = useMemo(() => new Set(tunnelable.map((e) => e.id)), [tunnelable]);
  const selectedIds = useMemo(
    () => tunnelable.filter((e) => selected.has(e.id)).map((e) => e.id),
    [tunnelable, selected],
  );
  const groups = useMemo(() => {
    const map = new Map<string, Candidate[]>();
    for (const entry of tunnelable) {
      const key = scenarioOf(entry);
      map.set(key, [...(map.get(key) ?? []), entry]);
    }
    return [...map.entries()];
  }, [tunnelable]);
  const allSelected = tunnelable.length > 0 && selectedIds.length === tunnelable.length;
  const someSelected = selectedIds.length > 0 && !allSelected;

  const clearBatchState = () => {
    setPreview(null);
    setResult(null);
    setStopSummary("");
    setError("");
  };
  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    clearBatchState();
  };
  const toggleAll = () => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(tunnelableIds));
    clearBatchState();
  };
  const changeTTL = (value: number) => {
    setTTL(value);
    clearBatchState();
  };
  const previewBatch = async () => {
    if (!onPreviewBatch || selectedIds.length === 0) return;
    setPending("preview");
    setResult(null);
    setStopSummary("");
    setError("");
    try {
      const next = await onPreviewBatch(selectedIds, ttlSeconds);
      setPreview(next);
    } catch (e) {
      setPreview(null);
      setError(e instanceof Error ? e.message : "批量预览失败，请刷新状态后核对");
    } finally {
      setPending("");
    }
  };
  const startBatch = async (retry: boolean) => {
    if (!onStartBatch || !preview) return;
    setPending(retry ? "retry" : "start");
    setError("");
    setStopSummary("");
    try {
      const next = await onStartBatch(preview.previewId, preview.digest);
      setResult(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "批量启动失败，请核对当前租约");
    } finally {
      setPending("");
    }
  };
  const stopBatch = async () => {
    if (!onStopBatch || !preview) return;
    setPending("stop-batch");
    setError("");
    try {
      const next = await onStopBatch(preview.previewId, preview.digest);
      setStopSummary(`已停止批次 ${next.count} 条（手工开启的隧道保留）`);
      setResult(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "批量停止失败，请核对当前租约");
    } finally {
      setPending("");
    }
  };
  const runSingle = async (key: string, fn: () => void | Promise<void>) => {
    setSinglePending(key);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败，请刷新状态后核对");
    } finally {
      setSinglePending("");
    }
  };

  const activeForEntry = (entryId: string) =>
    leases.find(
      (item) =>
        item.entryId === entryId &&
        item.purpose === "inspect" &&
        item.state !== "closed" &&
        item.state !== "cleanup_pending",
    );
  const nowMs = Math.max(tick, Date.now());
  const readOnly = disabled;
  const pendingAny = pending !== "" || singlePending !== "";

  return (
    <section aria-label="SSH 本地隧道" className="space-y-3 rounded-xl border border-border bg-surface p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 text-ui-sm font-medium">
            <Network size={15} aria-hidden="true" />
            SSH 本地隧道
          </div>
          <p className="text-ui-caption text-foreground-subtle">
            {projectLabel ? `项目 · ${projectLabel} · ` : ""}按场景与应用分组 · 路由、实际端口与剩余时间来自实时租约
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-ui-caption text-foreground-subtle">
          {busy ? (
            <span role="status" className="inline-flex items-center gap-1">
              <RefreshCw size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              正在刷新状态…
            </span>
          ) : null}
          <label className="flex items-center gap-1">
            最长开启
            <select
              aria-label="SSH 隧道最大时长"
              disabled={readOnly || pendingAny}
              className="cursor-pointer rounded-md border border-border bg-background px-1.5 py-1 text-ui-caption focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
              value={ttlSeconds}
              onChange={(event) => changeTTL(Number(event.target.value))}
            >
              {TUNNEL_TTL_OPTIONS.map((option) => (
                <option key={option.seconds} value={option.seconds}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {readOnly ? (
        <div role="status" className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-ui-sm text-foreground-subtle">
          只读状态 · 当前仅可查看路由与租约，启动、停止与批量操作已禁用
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 px-3 py-2 text-ui-sm text-destructive">
          <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {tunnelable.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border px-3 py-4 text-ui-sm text-foreground-subtle">
          暂无可用 SSH 隧道路由。请先在服务列表中登记并启用带 SSH 路由的服务。
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background px-3 py-2">
            <label className="flex cursor-pointer items-center gap-1.5 text-ui-sm">
              <input
                type="checkbox"
                aria-label="全选可启动隧道"
                className="size-4 cursor-pointer accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                disabled={readOnly || pendingAny}
                checked={allSelected}
                ref={(el) => {
                  if (el) el.indeterminate = someSelected;
                }}
                onChange={toggleAll}
              />
              全选
              <span className="text-ui-caption text-foreground-subtle">已选 {selectedIds.length} 条</span>
            </label>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={readOnly || pendingAny || selectedIds.length === 0 || !onPreviewBatch}
                onClick={() => void previewBatch()}
              >
                {pending === "preview" ? <RefreshCw size={13} className="animate-spin motion-reduce:animate-none" /> : null}
                预览批量
              </Button>
              <Button
                size="sm"
                disabled={readOnly || pendingAny || !preview || !onStartBatch}
                onClick={() => void startBatch(false)}
              >
                <Play size={12} aria-hidden="true" />
                {pending === "start" ? "正在启动…" : "确认启动所选"}
              </Button>
            </div>
            {preview ? (
              <div className="w-full space-y-1 border-t border-border pt-2 text-ui-caption text-foreground-subtle">
                <div className="flex flex-wrap items-center gap-2">
                  <span>批次 {preview.previewId.slice(0, 14)}…</span>
                  <span className="tabular-nums">摘要 {preview.digest.slice(0, 12)}</span>
                  <span>有效期至 {time(preview.expiresAt)}</span>
                </div>
                <ul className="flex flex-wrap gap-x-3 gap-y-1" aria-label="批量预览结果">
                  {preview.items.map((item) => (
                    <li key={item.entryId}>
                      <span className={item.eligible ? "text-foreground" : "text-destructive"}>
                        {item.name || item.entryId}：{item.eligible ? (item.active ? "复用现有隧道" : "可启动") : item.reason || "不可启动"}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {result ? (
              <div className="w-full space-y-2 border-t border-border pt-2" role="status" aria-live="polite">
                <div className="text-ui-sm">
                  批量结果 · 成功 {result.succeeded} 条 · 失败 {result.failed} 条 · 新建 {result.created} 条 · 复用 {result.reused} 条
                </div>
                <ul className="space-y-1" aria-label="批量启动逐项结果">
                  {result.items.map((item) => (
                    <li key={item.entryId} className="flex flex-wrap items-center gap-2 text-ui-caption">
                      <span className={item.status === "ready" ? "text-foreground" : "text-destructive"}>
                        {item.entryId}：{item.status === "ready" ? (item.reused ? "已复用" : "已开启") : `失败 · ${item.code || "未知原因"}`}
                      </span>
                      {item.lease?.localPort ? <span className="tabular-nums">127.0.0.1:{item.lease.localPort}</span> : null}
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap gap-2">
                  {result.failed > 0 ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={readOnly || pendingAny || !onStartBatch}
                      onClick={() => void startBatch(true)}
                    >
                      <RefreshCw size={13} aria-hidden="true" />
                      {pending === "retry" ? "正在重试失败项…" : "仅重试失败"}
                    </Button>
                  ) : null}
                  {preview && result.items.some((item) => item.lease?.batchId === preview.previewId) ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={readOnly || pendingAny || !onStopBatch}
                      onClick={() => void stopBatch()}
                    >
                      <Square size={12} aria-hidden="true" />
                      {pending === "stop-batch" ? "正在停止批次…" : "停止本批次"}
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}
            {stopSummary ? (
              <div role="status" className="w-full border-t border-border pt-2 text-ui-sm text-foreground">
                {stopSummary}
              </div>
            ) : null}
          </div>

          {groups.map(([scenario, groupEntries]) => (
            <div key={scenario} className="space-y-1.5">
              <h4 className="text-ui-caption font-medium text-foreground-subtle">{scenario}</h4>
              <div className="space-y-1.5">
                {groupEntries.map((entry) => {
                  const lease = activeForEntry(entry.id);
                  const expiresMs = lease ? Date.parse(lease.expiresAt) : NaN;
                  const expired = lease ? Number.isFinite(expiresMs) && expiresMs <= nowMs : false;
                  const ready = lease?.state === "ready" && Boolean(lease.localPort) && !expired;
                  const url = ready && lease?.localPort ? `http://127.0.0.1:${lease.localPort}` : "";
                  const batchTag = lease?.batchId ? "批次" : lease ? "手工" : "";
                  const singleBusy = singlePending === "start:" + entry.id || singlePending === "stop:" + (lease?.leaseId ?? "");
                  return (
                    <div
                      key={entry.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2">
                        <input
                          type="checkbox"
                          aria-label={`选择隧道 ${entry.name}`}
                          className="mt-1 size-4 cursor-pointer accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          disabled={readOnly || pendingAny}
                          checked={selected.has(entry.id)}
                          onChange={() => toggle(entry.id)}
                        />
                        <div className="min-w-0 space-y-0.5">
                          <div className="truncate text-ui-sm font-medium">
                            {entry.name}
                            <span className="font-normal text-foreground-subtle"> · {entry.protocol}</span>
                            {batchTag ? (
                              <span className="ml-1.5 rounded border border-border px-1 text-ui-caption text-foreground-subtle">
                                {batchTag}
                              </span>
                            ) : null}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-ui-caption text-foreground-subtle">
                            <span>应用 · {appLabel(entry)}</span>
                            <span>路由 · {entry.route}</span>
                            {lease ? (
                              <>
                                <span className="tabular-nums">回环端口 · {lease.localPort ? `127.0.0.1:${lease.localPort}` : "分配中"}</span>
                                <span className="tabular-nums">
                                  {expired ? "已到期" : `${remainingLabel(lease.expiresAt, nowMs)} · 至 ${time(lease.expiresAt)}`}
                                </span>
                                <span>
                                  状态 · {expired ? "已到期" : lease.state === "ready" ? "已开启" : "建立中"}
                                </span>
                              </>
                            ) : (
                              <span>状态 · 未启动</span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {ready && lease ? (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={readOnly || pendingAny || singleBusy}
                              onClick={() => platform.openExternal(url)}
                            >
                              <ExternalLink size={14} aria-hidden="true" />
                              打开面板
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={readOnly || pendingAny || singleBusy}
                              onClick={() => void navigator.clipboard?.writeText(url).catch(() => undefined)}
                            >
                              <Copy size={14} aria-hidden="true" />
                              复制地址
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={readOnly || pendingAny || singleBusy}
                              onClick={() => void runSingle("stop:" + lease.leaseId, () => onStop(lease.leaseId))}
                            >
                              <Square size={12} aria-hidden="true" />
                              {singleBusy ? "正在停止…" : "停止隧道"}
                            </Button>
                          </>
                        ) : lease ? (
                          <>
                            <span className="text-ui-caption text-foreground-subtle">
                              {expired ? "租约已到期，请停止后重新建立" : "正在建立隧道…"}
                            </span>
                            {expired ? (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={readOnly || pendingAny || singleBusy}
                                onClick={() => void runSingle("stop:" + lease.leaseId, () => onStop(lease.leaseId))}
                              >
                                <Square size={12} aria-hidden="true" />
                                {singleBusy ? "正在停止…" : "停止隧道"}
                              </Button>
                            ) : null}
                          </>
                        ) : (
                          <Button
                            size="sm"
                            disabled={readOnly || pendingAny || singleBusy || busy}
                            onClick={() => void runSingle("start:" + entry.id, () => onStart(entry.id, ttlSeconds))}
                          >
                            <Play size={12} aria-hidden="true" />
                            {singleBusy ? "正在启动…" : "启动 SSH 隧道"}
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
