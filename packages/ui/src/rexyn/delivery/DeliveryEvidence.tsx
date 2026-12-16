import { hourlyAmount } from "./useDelivery.js";
import { CircleAlert, MonitorCheck, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { formatTime } from "../bridge.js";
import { DriverBadge } from "../CloudToolsPanel.js";
import type { CloudTool } from "../providers.js";
import {
  currentReview,
  heldReview,
  pendingReconciliation,
  useDeliveryText,
  type Delivery,
} from "./useDelivery.js";

export function DeliveryTool({
  tool,
  loading,
  error,
}: {
  tool?: CloudTool;
  loading: boolean;
  error?: string;
}) {
  const t = useDeliveryText();
  return (
    <div className="mb-3 flex min-w-0 flex-wrap items-center gap-2 text-xs" role="status">
      {loading ? (
        <span className="text-foreground-subtle">{t("driver.checking")}</span>
      ) : error ? (
        <span role="alert" className="break-all text-destructive">
          {error}
        </span>
      ) : !tool ? (
        <span className="text-warning-surface-foreground">{t("driver.unknown")}</span>
      ) : (
        <>
          <span className="font-medium">{tool.label}</span>
          {tool.version ? (
            <span className="flex gap-1 font-mono text-foreground-subtle">
              CLI <span>{tool.version}</span>
            </span>
          ) : null}
          <DriverBadge tool={tool} />
          <span className="text-foreground-subtle">
            {t(
              tool.delivery
                ? "driver.delivery"
                : tool.inventory
                  ? "driver.inventory"
                  : "driver.registered",
            )}
          </span>
        </>
      )}
    </div>
  );
}

const channelKeys = ["cli", "sdk", "browser", "computer"] as const;

export function DeliveryEvidence({ item }: { item: Delivery }) {
  const t = useDeliveryText();
  const {
    job: { facts, intent },
    proof,
  } = item;
  const months = intent.compute?.billing === "PREPAID" ? intent.compute.periodMonths : undefined;
  const hours = months ?? intent.pricing?.projectionHours;
  const unit = intent.pricing?.currency;
  const receipts = (["registered", "sshVerified", "readerVerified", "published"] as const).filter(
    (k) => proof?.[k],
  );
  const port = facts.localPort;
  const live = !!(
    proof?.liveAccess &&
    port &&
    Number.isInteger(port) &&
    port > 0 &&
    port < 65536 &&
    facts.leaseExpiresAt &&
    Date.parse(facts.leaseExpiresAt) > Date.now()
  );
  const task = item.job.tasks.find((entry) => entry.key === item.job.current);
  // 只展示当前受阻步骤的结构化回执，避免把旧步骤或原始响应中的敏感内容带入页面。
  const diagnostic = ["blocked", "failed"].includes(item.job.state)
    ? task?.evidence
        ?.slice()
        .reverse()
        .find(
          (entry) =>
            entry.driver === "sdk" &&
            entry.result === "rejected" &&
            entry.cloudCode &&
            entry.requestId,
        )
    : undefined;
  const channels = channelKeys.filter((k) => (proof?.drivers?.[k] ?? 0) > 0);
  const quote = !!(facts.eligible && facts.eligible > 0);
  if (!diagnostic && !quote && !receipts.length && !facts.leaseId && !channels.length) return null;
  return (
    <section
      aria-label={t("driver.evidence")}
      className="mt-3 min-w-0 divide-y divide-border rounded-xl border border-border bg-background px-3 text-ui-sm tabular-nums"
    >
      {diagnostic && (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 break-all py-2.5 text-ui-caption">
          <span className="font-medium text-warning">{diagnostic.cloudCode}</span>
          <code>{diagnostic.permissionAction || diagnostic.action}</code>
          <span className="select-text font-mono text-ui-sm text-foreground-subtle">
            {diagnostic.requestId}
          </span>
        </div>
      )}
      {quote ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
          <span className="font-medium">
            {t("driver.coverage", {
              n: facts.compared ?? 0,
              total: facts.eligible ?? 0,
              excluded: facts.excluded ?? 0,
            })}
          </span>
          {facts.instanceType ? <span className="break-all">{facts.instanceType}</span> : null}
          {facts.projectedCents && hours && hours > 0 && unit ? (
            <span>
              {t(months ? "driver.monthly" : "driver.rate", {
                amount: hourlyAmount(facts.projectedCents, hours),
                currency: unit,
              })}
            </span>
          ) : null}
          {facts.comparedAt ? (
            <span className="ml-auto text-xs text-foreground-subtle">
              {formatTime(facts.comparedAt)}
            </span>
          ) : null}
        </div>
      ) : null}
      {channels.length ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
          <span className="text-foreground-subtle">{t("driver.evidence")}</span>
          {channels.map((key) => (
            <span key={key} className="inline-flex gap-1.5">
              {t("driver." + key)} <span className="font-mono">{proof?.drivers?.[key]}</span>
            </span>
          ))}
          <span className="ml-auto text-xs text-foreground-subtle">
            {t("driver.requests", { n: proof?.requests ?? 0 })}
          </span>
        </div>
      ) : null}
      {receipts.length || facts.leaseId ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
          {receipts.map((k) => (
            <span key={k} className="inline-flex items-center gap-1">
              <ShieldCheck
                aria-hidden="true"
                className="size-3.5 text-success-surface-foreground"
              />
              {t("driver." + (k === "registered" ? "registeredReceipt" : k))}
            </span>
          ))}
          {facts.leaseId ? (
            <span
              className={cn(
                "inline-flex max-w-full items-center gap-1 break-all text-xs",
                live ? "font-mono" : "text-foreground-subtle",
              )}
            >
              {live ? (
                <>
                  <MonitorCheck className="size-3.5" aria-hidden="true" />
                  <span>127.0.0.1:{port}</span>
                </>
              ) : (
                t("driver.inactive")
              )}
            </span>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export function consoleIssueLabel(issue?: string) {
  if (issue === "account_unverified") return "grantAccount";
  if (issue === "role_unverified") return "grantRole";
  if (issue === "operator_unverified") return "grantOperator";
  if (issue === "operator_changed") return "grantOperatorChanged";
  if (issue === "role_mismatch") return "grantRoleMismatch";
  if (issue === "account_changed") return "grantCloudAccount";
  if (issue === "permission_denied") return "grantDenied";
  if (issue === "page_loading") return "grantLoading";
  if (issue === "page_timeout") return "grantTimeout";
  if (issue === "sdk_unavailable" || issue === "credential_unavailable") return "grantDirectory";
  if (issue === "authorization_outdated") return "grantOutdated";
  if (issue === "principal_changed") return "grantMismatch";
}

export function ReviewStatus({
  item,
  onRequest,
  busy,
}: {
  item: Delivery;
  onRequest?: () => void;
  busy: boolean;
}) {
  const t = useDeliveryText();
  const review = currentReview(item.job);
  const pending = pendingReconciliation(item);
  if (!review && !pending && !item.canRequestConsole) return null;
  const state = pending
    ? "pending"
    : heldReview(item.job)
      ? "held"
      : review?.state === "reviewed"
        ? "reviewed"
        : review?.state === "panel_unavailable" || review?.state === "operator_required"
          ? "noPanel"
          : review?.state === "window_inactive"
            ? "windowInactive"
            : review?.state === "login_required"
              ? "login"
              : review?.state === "outcome_unknown"
                ? "unknownOutcome"
                : review
                  ? "operator"
                  : "check";
  return (
    <div
      role="status"
      className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2 text-ui-sm"
    >
      {state === "reviewed" ? (
        <MonitorCheck aria-hidden="true" className="size-4" />
      ) : (
        <CircleAlert aria-hidden="true" className="size-4 text-foreground-subtle" />
      )}
      <span>{t((!pending && consoleIssueLabel(review?.state)) || "driver." + state)}</span>
      {item.canRequestConsole &&
      onRequest &&
      !pending &&
      !heldReview(item.job) &&
      review?.state !== "outcome_unknown" ? (
        <Button
          size="sm"
          className="ml-auto"
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onRequest}
        >
          {t("driver.inspect")}
        </Button>
      ) : null}
    </div>
  );
}
