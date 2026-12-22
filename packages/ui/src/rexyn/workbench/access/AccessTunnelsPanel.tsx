import { useState } from "react";
import { Copy, ExternalLink, Network, Play, Square } from "lucide-react";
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

/**
 * Workbench SSH local-access quick tunnel: any delivered web service with an
 * SSH route can start/stop a temporary loopback port without walking through
 * the preview/approval sheet. The bridge still records a bounded lease and
 * revokes the listener as soon as the operator stops it.
 */
export function AccessTunnelsPanel({
  entries,
  leases,
  busy,
  disabled,
  onStart,
  onStop,
}: {
  entries: Candidate[];
  leases: Lease[];
  busy: boolean;
  disabled: boolean;
  onStart: (entryId: string, ttlSeconds: number) => void;
  onStop: (leaseId: string) => void;
}) {
  const platform = usePlatform();
  const [ttlSeconds, setTTLSeconds] = useState(DEFAULT_TUNNEL_TTL_SECONDS);
  const tunnelable = entries.filter(
    (entry) =>
      entry.status !== "retired" && entry.route === "ssh" && TUNNEL_PROTOCOLS.has(entry.protocol),
  );
  if (!tunnelable.length) return null;
  return (
    <section
      aria-label="SSH 本地隧道"
      className="space-y-2 rounded-xl border border-border bg-surface p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-ui-sm font-medium">
          <Network size={15} />
          SSH 本地隧道
        </div>
        <div className="flex flex-wrap items-center gap-2 text-ui-caption text-foreground-subtle">
          <span>临时本地端口 · 可随时停止</span>
          <label className="flex items-center gap-1">
            最长开启
            <select
              aria-label="SSH 隧道最大时长"
              className="rounded-md border border-border bg-background px-1.5 py-1 text-ui-caption"
              value={ttlSeconds}
              onChange={(event) => setTTLSeconds(Number(event.target.value))}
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
      {tunnelable.map((entry) => {
        const lease = leases.find(
          (item) =>
            item.entryId === entry.id &&
            item.purpose === "inspect" &&
            item.state !== "closed" &&
            item.state !== "cleanup_pending",
        );
        const ready = lease?.state === "ready" && Boolean(lease.localPort);
        const url = ready && lease?.localPort ? `http://127.0.0.1:${lease.localPort}` : "";
        return (
          <div
            key={entry.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2"
          >
            <div className="min-w-0">
              <div className="truncate text-ui-sm font-medium">
                {entry.name}
                <span className="font-normal text-foreground-subtle"> · {entry.protocol}</span>
              </div>
              <div className="text-ui-caption tabular-nums text-foreground-subtle">
                {ready && lease ? (
                  <>
                    {url} · 至 {time(lease.expiresAt)}
                  </>
                ) : lease ? (
                  "正在建立隧道…"
                ) : (
                  "未启动"
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {ready && lease ? (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => platform.openExternal(url)}
                  >
                    <ExternalLink size={14} />
                    打开面板
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void navigator.clipboard?.writeText(url).catch(() => undefined)}
                  >
                    <Copy size={14} />
                    复制地址
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || disabled}
                    onClick={() => onStop(lease.leaseId)}
                  >
                    <Square size={12} />
                    停止隧道
                  </Button>
                </>
              ) : lease ? (
                <Button size="sm" variant="outline" disabled>
                  <Play size={12} />
                  正在建立…
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={busy || disabled}
                  onClick={() => onStart(entry.id, ttlSeconds)}
                >
                  <Play size={12} />
                  启动 SSH 隧道
                </Button>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}
