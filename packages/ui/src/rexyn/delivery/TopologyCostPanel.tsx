import { useState } from "react";
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Coins,
  Network,
  RefreshCw,
  Server,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";

export type TopologyMemberData = {
  slot: string;
  zone: string;
  kind: string;
  machineId?: string;
  address?: string;
  version: string;
  arch: string;
  faultTolerance: string;
};
export type ZoneCapacityData = { zone: string; addressRemaining: number; serverCount: number };
export type SSHChoiceData = { method: string; available: boolean; reason?: string; keyId?: string };
export type QuoteItemData = { label: string; unitCents: number; quantity: number; totalCents: number };
export type TopologyQuoteData = {
  vendor: string;
  account: string;
  region: string;
  vpc: string;
  availabilityLevel: string;
  members: TopologyMemberData[];
  zones: ZoneCapacityData[];
  sshChoices: SSHChoiceData[];
  sshMethod: string;
  billing: string;
  periodMonths?: number;
  unit: string;
  unitLabel: string;
  groupCapCents: number;
  totalCommitmentCents: number;
  entryFeeCents: number;
  items: QuoteItemData[];
  previousTotalCents?: number;
  finalDifferenceCents: number;
  currency: string;
  quoteRevision: number;
  comparedAt?: string;
  stale?: boolean;
  staleReason?: string;
  sourceId?: string;
  sourceSelectionLocked?: boolean;
};

const SSH_LABEL: Record<string, string> = {
  local_new: "本机新建密钥",
  cloud_new: "云端新建密钥",
  local_existing: "使用本机已有密钥",
  password: "密码登录",
};
const AVAIL_LABEL: Record<string, string> = {
  single_host: "单台主机",
  single_zone: "单可用区（未验证跨区容错）",
  multi_zone: "多可用区容错",
};
const FAULT_LABEL: Record<string, string> = {
  single_host: "单点主机",
  unverified: "同区多台 · 跨区未验证",
  zone_redundant: "跨区冗余",
};

function yuan(cents: number, currency: string): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const amount = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
  return currency === "CNY" || !currency ? `${sign}¥${amount}` : `${sign}${amount} ${currency}`;
}

export function TopologyCostPanel({
  data,
  disabled = false,
  onSshChange,
  onBillingChange,
  onRecheck,
  compact = false,
}: {
  data: TopologyQuoteData;
  disabled?: boolean;
  onSshChange?: (method: string) => void;
  onBillingChange?: (billing: string) => void;
  onRecheck?: () => void | Promise<void>;
  compact?: boolean;
}) {
  const [rechecking, setRechecking] = useState(false);
  const [notice, setNotice] = useState("");
  const [ssh, setSsh] = useState(data.sshMethod);
  const recheck = async () => {
    if (!onRecheck || rechecking) return;
    setRechecking(true);
    setNotice("");
    try {
      await onRecheck();
      setNotice("已按最新库存与报价重新核对一次，差额已更新。");
    } finally {
      setRechecking(false);
    }
  };
  const diff = data.finalDifferenceCents;
  const diffTone = diff > 0 ? "text-destructive" : diff < 0 ? "text-foreground" : "text-foreground-subtle";
  const diffLabel = diff > 0 ? "需补差额" : diff < 0 ? "较原确认减少" : "与原确认一致";
  const isPrepaid = data.billing === "PREPAID";
  const monthLabel = `${data.periodMonths ?? 0} 个月`;
  return (
    <section
      aria-label="多区拓扑、费用与最终差额"
      className="space-y-3 rounded-2xl border border-border bg-surface p-3.5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 text-ui-sm font-medium text-foreground">
            <Network size={15} aria-hidden="true" />
            多区拓扑、费用与最终差额
          </div>
          <p className="text-ui-caption break-words text-foreground-subtle">
            {data.vendor} · 账号 {data.account} · 地域 {data.region} · VPC {data.vpc}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-ui-caption">
          <span className="rounded-full border border-border bg-background px-2 py-0.5 text-foreground">
            {AVAIL_LABEL[data.availabilityLevel] ?? data.availabilityLevel}
          </span>
          <span className="rounded-full border border-border bg-background px-2 py-0.5 text-foreground-subtle tabular-nums">
            报价版本 {data.quoteRevision}
          </span>
          {data.sourceSelectionLocked ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-foreground-subtle">
              <ShieldCheck size={12} aria-hidden="true" />
              已签来源 {data.sourceId || "锁定"}
            </span>
          ) : null}
        </div>
      </div>

      {data.stale ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-background px-3 py-2 text-ui-sm text-destructive">
          <AlertTriangle size={15} aria-hidden="true" />
          <span className="min-w-0 flex-1">
            {data.staleReason || "库存或报价已失效，需重新核对"}
          </span>
          {onRecheck ? (
            <Button size="sm" variant="outline" disabled={disabled || rechecking} onClick={() => void recheck()}>
              <RefreshCw size={12} className={rechecking ? "animate-spin" : ""} aria-hidden="true" />
              {rechecking ? "正在重新核对…" : "重新核对一次"}
            </Button>
          ) : null}
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="rounded-lg border border-border bg-background px-3 py-1.5 text-ui-caption text-foreground-subtle">
          {notice}
        </div>
      ) : null}

      <div className="grid gap-2.5 lg:grid-cols-2">
        <div className="space-y-2 rounded-xl border border-border bg-background p-3">
          <div className="text-ui-caption font-medium text-foreground">成员与可用区分布</div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {data.zones.map((zone) => (
              <div key={zone.zone} className="rounded-lg border border-border/70 bg-surface px-2.5 py-2 text-ui-caption">
                <div className="font-medium text-foreground">{zone.zone}</div>
                <div className="text-foreground-subtle tabular-nums">
                  地址余量 {zone.addressRemaining} · 服务器 {zone.serverCount}
                </div>
              </div>
            ))}
          </div>
          <ul className="divide-y divide-border/70 rounded-lg border border-border/70">
            {data.members.map((m) => (
              <li key={m.slot} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-2.5 py-2 text-ui-caption">
                <Server size={13} className="text-foreground-subtle" aria-hidden="true" />
                <span className="font-medium text-foreground">{m.slot}</span>
                <span className="text-foreground-subtle">{m.zone}</span>
                <span className="rounded border border-border px-1.5 text-foreground-subtle">
                  {m.kind === "existing" ? "原机" : "新机"}
                </span>
                {m.machineId ? <span className="text-foreground-subtle">{m.machineId}</span> : null}
                {m.address ? <span className="font-mono text-foreground-subtle">{m.address}</span> : null}
                <span className="text-foreground-subtle">{m.version} · {m.arch}</span>
                <span className="ml-auto text-foreground">{FAULT_LABEL[m.faultTolerance] ?? m.faultTolerance}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-2 rounded-xl border border-border bg-background p-3">
          <div className="text-ui-caption font-medium text-foreground">SSH 登录方式</div>
          <div className="grid gap-1.5">
            {data.sshChoices.map((choice) => {
              const unavailable = !choice.available;
              return (
                <label
                  key={choice.method}
                  className={
                    "flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 text-ui-caption transition-colors focus-within:ring-2 focus-within:ring-ring " +
                    (ssh === choice.method && !unavailable
                      ? "border-primary bg-primary/5"
                      : unavailable
                        ? "cursor-not-allowed border-border/60 opacity-70"
                        : "border-border hover:bg-surface")
                  }
                >
                  <input
                    type="radio"
                    name="topology-ssh"
                    className="mt-0.5 size-4 accent-primary"
                    checked={ssh === choice.method && !unavailable}
                    disabled={disabled || unavailable}
                    onChange={() => {
                      setSsh(choice.method);
                      onSshChange?.(choice.method);
                    }}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-foreground">
                      {SSH_LABEL[choice.method] ?? choice.method}
                    </span>
                    {choice.keyId ? (
                      <span className="block font-mono text-foreground-subtle">{choice.keyId}</span>
                    ) : null}
                    {unavailable ? (
                      <span className="block text-destructive">不可选 · {choice.reason || "当前不满足能力"}</span>
                    ) : null}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      </div>

      <div className="space-y-2 rounded-xl border border-border bg-background p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-ui-caption font-medium text-foreground">
            <Coins size={14} aria-hidden="true" />
            费用与最终差额
          </div>
          {onBillingChange ? (
            <div role="group" aria-label="计费方式" className="flex gap-1.5">
              {[
                { value: "POSTPAID", label: "按量付费", icon: Clock3 },
                { value: "PREPAID", label: "包年包月", icon: CalendarDays },
              ].map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  disabled={disabled}
                  aria-pressed={data.billing === value}
                  className={
                    "inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1.5 text-ui-caption transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring " +
                    (data.billing === value
                      ? "border-primary bg-primary/5 text-foreground"
                      : "border-border text-foreground-subtle hover:text-foreground")
                  }
                  onClick={() => onBillingChange(value)}
                >
                  <Icon size={12} aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-border/70 bg-surface px-3 py-2">
            <div className="text-ui-caption text-foreground-subtle">
              {isPrepaid ? "周期与组月上限" : "计费单位与组小时上限"}
            </div>
            <div className="text-ui-sm font-medium text-foreground tabular-nums">
              {isPrepaid ? monthLabel : data.unitLabel}
              <span className="ml-1.5 text-foreground-subtle">
                组上限 {yuan(data.groupCapCents, data.currency)}
                {isPrepaid ? " / 月" : " / 小时"}
              </span>
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-surface px-3 py-2">
            <div className="text-ui-caption text-foreground-subtle">入口费（单列）</div>
            <div className="text-ui-sm font-medium text-foreground tabular-nums">
              {yuan(data.entryFeeCents, data.currency)}
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-surface px-3 py-2">
            <div className="text-ui-caption text-foreground-subtle">
              {isPrepaid ? "总承诺" : "预估总费用"}
            </div>
            <div className="text-ui-sm font-semibold text-foreground tabular-nums">
              {yuan(data.totalCommitmentCents, data.currency)}
            </div>
            {isPrepaid ? (
              <div className="text-ui-caption text-foreground-subtle">
                {monthLabel} · 月费 {yuan(Math.max(0, data.totalCommitmentCents - data.entryFeeCents), data.currency)}
              </div>
            ) : null}
          </div>
          <div className="rounded-lg border border-border/70 bg-surface px-3 py-2">
            <div className="text-ui-caption text-foreground-subtle">最终差额</div>
            <div className={`text-ui-sm font-semibold tabular-nums ${diffTone}`}>
              {yuan(diff, data.currency)}
            </div>
            <div className="text-ui-caption text-foreground-subtle">
              {diffLabel}
              {data.previousTotalCents ? `（原确认 ${yuan(data.previousTotalCents, data.currency)}）` : ""}
            </div>
          </div>
        </div>

        <ul className="space-y-1 text-ui-caption" aria-label="费用明细">
          {data.items.map((item) => (
            <li key={item.label} className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-1">
              <span className="text-foreground-subtle">
                {item.label} · 单价 {yuan(item.unitCents, data.currency)} × {item.quantity}
              </span>
              <span className="tabular-nums text-foreground">{yuan(item.totalCents, data.currency)}</span>
            </li>
          ))}
        </ul>
        {!compact ? (
          <p className="flex items-center gap-1 text-ui-caption text-foreground-subtle">
            <Wallet size={12} aria-hidden="true" />
            金额以元展示、记录为分；签署后字段即锁定，迟到的旧报价不会覆盖当前选择。
          </p>
        ) : null}
      </div>
    </section>
  );
}
