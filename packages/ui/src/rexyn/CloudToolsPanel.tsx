import { CheckCircle2, CircleAlert, RefreshCw, TerminalSquare } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { useDeliveryText } from "./delivery/useDelivery.js";
import { useCloudTools, type CloudTool } from "./providers.js";

function statusKey(code: string) {
  switch (code) {
    case "ready":
      return "ready";
    case "cloud_tool_integrity":
      return "integrity";
    case "cloud_tool_protocol":
      return "protocol";
    case "cloud_tool_timeout":
      return "timedOut";
    default:
      return "unavailable";
  }
}
export function DriverBadge({ tool }: { tool: CloudTool }) {
  const t = useDeliveryText();
  const ready = tool.state === "ready";
  const Icon = ready ? CheckCircle2 : CircleAlert;
  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium",
        ready
          ? "bg-success-surface text-success-surface-foreground"
          : "bg-warning-surface text-warning-surface-foreground",
      )}
      title={tool.state}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      {t("driver." + statusKey(tool.state))}
    </span>
  );
}

export function CloudToolsPanel() {
  const t = useDeliveryText();
  const { loading, error, tools, refresh } = useCloudTools();
  return (
    <section
      aria-label={t("driver.title")}
      className="min-w-0 space-y-2 text-foreground"
      aria-busy={loading}
    >
      <div className="flex flex-wrap items-center gap-2">
        <TerminalSquare className="size-4 text-foreground-subtle" aria-hidden="true" />
        <h3 className="text-sm font-semibold">{t("driver.title")}</h3>
        {!loading && !error && tools.length > 0 ? (
          <span className="tabular-nums text-xs text-foreground-subtle">
            {t("driver.count", {
              n: tools.filter((v) => v.state === "ready").length,
              total: tools.length,
            })}
          </span>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ml-auto"
          disabled={loading}
          aria-label={t("driver.refresh")}
          onClick={refresh}
        >
          <RefreshCw
            className={cn("size-3.5", loading && "motion-safe:animate-spin")}
            aria-hidden="true"
          />
          {t("driver.refresh")}
        </Button>
      </div>
      {loading ? (
        <p role="status" className="text-ui-sm text-foreground-subtle">
          {t("loading")}
        </p>
      ) : error ? (
        <p role="alert" className="break-words text-ui-sm text-destructive">
          {error}
        </p>
      ) : tools.length === 0 ? (
        <p role="status" className="text-ui-sm text-foreground-subtle">
          {t("driver.none")}
        </p>
      ) : (
        <ul className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-2">
          {tools.map((tool) => (
            <li
              key={tool.vendor}
              className="min-w-0 rounded-xl border border-border bg-surface px-3 py-2.5"
            >
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span className="break-all text-ui-sm font-medium">{tool.label}</span>
                <DriverBadge tool={tool} />
              </div>
              <div className="mt-2 flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs text-foreground-subtle">
                <span>
                  {t(
                    tool.delivery
                      ? "driver.delivery"
                      : tool.inventory
                        ? "driver.inventory"
                        : "driver.registered",
                  )}
                </span>
                {tool.state === "ready" ? (
                  <span className="tabular-nums">{t("driver.actions", { n: tool.actions })}</span>
                ) : null}
              </div>
              <details className="mt-2 text-xs text-foreground-subtle">
                <summary className="cursor-pointer break-all font-mono text-foreground focus-visible:outline-primary">
                  {tool.version ? "CLI " + tool.version : tool.state}
                </summary>
                <p className="mt-1 break-all">{tool.vendor}</p>
                {tool.digest ? (
                  <code className="block break-all">SHA-256 {tool.digest}</code>
                ) : null}
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
