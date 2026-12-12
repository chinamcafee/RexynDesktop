import { Activity, Boxes, ChevronRight, Database, Globe2, Server, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import type { Candidate, Lease } from "@/rexyn/access/rexynAccessStore.js";
import { label, status } from "./accessPresentation.js";
import { StatusPill } from "../cards.js";

function icon(protocol: string) {
  if (protocol === "kubernetes") return Boxes;
  if (protocol === "registry") return Server;
  if (protocol === "grafana") return Activity;
  if (["mysql", "postgres", "redis"].includes(protocol)) return Database;
  return Globe2;
}

export function AccessFilters({
  stage,
  usage,
  filter,
  items,
  onUpdate,
  environment,
  connections,
}: {
  stage: string;
  usage: string;
  filter: string;
  items: Candidate[];
  onUpdate: (field: "stage" | "usage" | "filter", value: string) => void;
  environment: string;
  connections: number;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-ui-sm">
      <div className="flex items-center gap-1.5 text-foreground-subtle">
        <ShieldCheck size={15} />
        {environment} · {connections} 条活动连接
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="筛选状态"
          value={stage}
          className="max-w-full rounded-md border border-border bg-background px-2 py-1.5"
          onChange={(e) => {
            onUpdate("stage", e.target.value);
          }}
        >
          <option value="">全部状态</option>
          <option value="candidate">待登记</option>
          <option value="active">活动连接</option>
          <option value="cleanup">待清理</option>
          <option value="stale">目标有变</option>
          <option value="disabled">已停用</option>
        </select>
        <select
          aria-label="筛选用途"
          value={usage}
          className="max-w-full rounded-md border border-border bg-background px-2 py-1.5"
          onChange={(e) => {
            onUpdate("usage", e.target.value);
          }}
        >
          <option value="">全部用途</option>
          <option value="inspect">只读检查</option>
          <option value="observe">观察</option>
          <option value="debug">联调</option>
        </select>
        <select
          aria-label="筛选服务"
          value={filter}
          className="max-w-full rounded-md border border-border bg-background px-2 py-1.5"
          onChange={(e) => {
            onUpdate("filter", e.target.value);
          }}
        >
          {["全部", "待核对", ...new Set(items.map((v) => v.protocol))].map((k) => (
            <option value={k} key={k}>
              {k === "全部" ? "全部协议" : k}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

export function AccessDirectory({
  selectedId,
  visible,
  total,
  narrowDetail,
  byEntry,
  onPick,
  more,
}: {
  selectedId?: string;
  visible: Candidate[];
  total: number;
  narrowDetail: boolean;
  byEntry: Map<string, Lease[]>;
  onPick: (id: string, button: HTMLButtonElement) => void;
  more: () => void;
}) {
  return (
    <div
      className={cn(
        "min-w-0 divide-y divide-border overflow-hidden rounded-xl border border-border",
        narrowDetail && "hidden @[760px]:block",
      )}
    >
      {visible.map((item) => {
        const Icon = icon(item.protocol);
        const linked = byEntry.get(item.id) ?? [];
        const state = linked[0]
          ? status(linked[0])
          : item.missing
            ? "待核对"
            : item.status
              ? label(item.status)
              : "待登记";
        return (
          <button
            type="button"
            key={item.id}
            className={cn(
              "flex w-full items-center gap-3 border-l-2 p-3 text-left transition-colors hover:bg-surface focus-visible:outline-offset-[-3px]",
              selectedId === item.id ? "border-l-primary bg-selected" : "border-l-transparent",
            )}
            aria-pressed={selectedId === item.id}
            onClick={(event) => onPick(item.id, event.currentTarget)}
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-foreground-subtle">
              <Icon size={17} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium" title={item.name}>
                {item.name}
              </span>
              <span className="block truncate text-ui-caption text-foreground-subtle">
                {item.protocol.toUpperCase()} · {item.route === "ssh" ? "SSH" : "直连"}
              </span>
            </span>
            <StatusPill
              tone={state === "可用" ? "success" : item.missing || state === "待清理" ? "warning" : "neutral"}
              className={cn("text-ui-xs", state === "可用" ? "!text-foreground" : item.missing ? "!text-foreground" : "")}
            >
              {state}
              {linked.length > 1 ? " × " + linked.length : ""}
            </StatusPill>
            <ChevronRight size={14} className="shrink-0 text-foreground-subtle" />
          </button>
        );
      })}
      {total > 20 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 p-3">
          <span className="text-ui-caption text-foreground-subtle">
            已显示 {visible.length} / {total}
          </span>
          {visible.length < total ? (
            <Button size="sm" variant="outline" onClick={more}>
              加载更多
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
