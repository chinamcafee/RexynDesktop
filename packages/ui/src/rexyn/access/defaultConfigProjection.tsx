import { CheckCircle2, CircleAlert, Clock3, Copy, ShieldCheck, TerminalSquare } from "lucide-react";
import { Button } from "@/components/ui/button.js";

export type DefaultConfigRawStatus = {
  default_active?: boolean;
  tunnel_active?: boolean;
  available?: boolean;
  expired?: boolean;
  conflict?: boolean;
  revision?: string;
  shell?: string;
  managed_access?: boolean;
};

export type DefaultConfigProjection = {
  configured: boolean;
  available: boolean;
  route: "direct" | "tunnel" | "none";
  state: "not_configured" | "ready" | "configured_unavailable" | "expired" | "conflict";
  revision: string;
  shell: string;
  expired: boolean;
  conflict: boolean;
  managedAccessAvailable: boolean;
  hint: string;
  command: string;
};

export function projectDefaultConfig(raw: DefaultConfigRawStatus): DefaultConfigProjection {
  const configured = Boolean(raw.default_active);
  const expired = Boolean(raw.expired);
  const conflict = Boolean(raw.conflict);
  const available = raw.available ?? true;
  const tunnel = Boolean(raw.tunnel_active);
  const state = conflict
    ? "conflict"
    : expired
      ? "expired"
      : !configured
        ? "not_configured"
        : !available
          ? "configured_unavailable"
          : "ready";
  return {
    configured,
    available,
    route: tunnel ? "tunnel" : available && configured ? "direct" : "none",
    state,
    revision: raw.revision ?? "",
    shell: raw.shell ?? "shell",
    expired,
    conflict,
    managedAccessAvailable: raw.managed_access ?? true,
    hint: "配置对新终端生效；已打开的旧终端保持原配置，不会自动更新。",
    command: "exec $SHELL -l",
  };
}

export function defaultConfigStateLabel(p: DefaultConfigProjection): string {
  switch (p.state) {
    case "ready":
      return p.route === "tunnel" ? "已配置 · 当前可用 · 经隧道" : "已配置 · 当前可用 · 直连";
    case "configured_unavailable":
      return "已配置 · 当前不可用（证书或连接已变化，请重新核对）";
    case "expired":
      return "已配置 · 已过期，请重新建立连接";
    case "conflict":
      return "已配置 · 冲突（shell 文件受管块已被改动或被接管）";
    default:
      return p.managedAccessAvailable ? "未配置默认 kubeconfig · 受管访问可直接使用" : "未配置默认 kubeconfig";
  }
}

export function DefaultConfigStatusLine({
  raw,
  compact = false,
}: {
  raw: DefaultConfigRawStatus;
  compact?: boolean;
}) {
  const p = projectDefaultConfig(raw);
  const ToneIcon =
    p.state === "ready" ? CheckCircle2 : p.state === "expired" ? Clock3 : p.state === "conflict" ? CircleAlert : ShieldCheck;
  const tone =
    p.state === "ready"
      ? "text-foreground"
      : p.state === "conflict" || p.state === "expired"
        ? "text-foreground"
        : "text-foreground-subtle";
  return (
    <div
      role="status"
      aria-label="默认 kubeconfig 状态"
      className={
        compact
          ? "flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-ui-caption text-foreground-subtle"
          : "flex flex-wrap items-start gap-x-2 gap-y-1 rounded-lg border border-border bg-background px-3 py-2 text-ui-sm"
      }
    >
      <span className={`inline-flex min-w-0 items-center gap-1.5 ${tone}`}>
        <ToneIcon size={14} aria-hidden="true" />
        <span>{defaultConfigStateLabel(p)}</span>
      </span>
      {p.revision ? (
        <span className="tabular-nums text-foreground-subtle">版本 {p.revision.slice(0, 10)}</span>
      ) : null}
      {!compact ? (
        <div className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-ui-caption text-foreground-subtle">
          <span className="inline-flex items-center gap-1">
            <TerminalSquare size={12} aria-hidden="true" />
            新终端提示：{p.hint}
          </span>
          <code className="rounded border border-border bg-surface px-1.5 py-0.5 text-foreground">{p.command}</code>
          <Button
            size="sm"
            variant="outline"
            aria-label="复制新终端命令"
            onClick={() => void navigator.clipboard?.writeText(p.command).catch(() => undefined)}
          >
            <Copy size={12} aria-hidden="true" />
            复制命令
          </Button>
        </div>
      ) : null}
    </div>
  );
}
