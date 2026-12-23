import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, LoaderCircle, ShieldCheck, X } from "lucide-react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog.js";
import { Button } from "@/components/ui/button.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { useCloudProviders, getCloudProvider } from "./providers.js";
import { hourlyAmount, useDeliveryText, useWorkspaceCursor } from "./delivery/useDelivery.js";
import { bridge, errorText, formatTime } from "@/rexyn/bridge.js";
import { TopologyCostPanel, type TopologyQuoteData } from "@/rexyn/delivery/TopologyCostPanel.js";

/**
 * 采购审批卡片。
 *
 * 之前 L2 采购要求“审批人 ≠ 计划创建人”，而计划是 Agent 创建的，于是唯一的
 * 出路是让用户切到 RexynOps 页面再点一次通过——既跳出了当前会话，也没有
 * 真正多出一个人。现在把审批放回对话之上：Agent 提交请求，Bridge 排队，
 * 这个组件轮询到待审批项就弹出卡片，用户在这里点批准/拒绝。
 * 批准动作由桌面以 operator@desktop 身份提交，Agent 无法伪造；决定会写入
 * Bridge 的审计日志。
 */
interface PurchaseApprovalLine {
  label: string;
  value: string;
}

interface PurchaseApprovalRequest {
  id: string;
  plan_id: string;
  vendor_id: string;
  name: string;
  title: string;
  details?: PurchaseApprovalLine[];
  cost_cents: number;
  projection_hours?: number;
  comparison?: {
    eligible: number;
    compared: number;
    excluded: number;
    hourlyLimitCents: number;
    periodMonths?: number;
    monthlyLimitCents?: number;
    comparedAt: string;
  };
  currency: string;
  requested_by: string;
  expires_at: string;
  status: string;
  topology?: TopologyQuoteData;
}

const OPERATOR_ACTOR = "operator@desktop";
const POLL_INTERVAL_MS = 2_000;
const SNOOZE_MS = 60_000;
/** 结果提示的生命周期：足够读完，又不会永久压在某处。 */
const NOTICE_TTL_MS = 6_000;

function formatCost(cents: number, currency: string): string {
  const amount = (cents / 100).toFixed(2);
  return currency === "CNY" || !currency ? `¥${amount}` : `${amount} ${currency}`;
}

const FOCUS_FEE = "rexyn:focus-purchase";
export function focusPurchase(request: string) {
  window.dispatchEvent(new CustomEvent(FOCUS_FEE, { detail: request }));
}
export function RexynPurchaseApproval() {
  const { intl } = useZCodeIntl();
  const [request, setRequest] = useState<PurchaseApprovalRequest | null>(null);
  const { providers } = useCloudProviders(!!request);
  const t = useDeliveryText();
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const snoozedUntil = useRef(0);
  const cursor = useWorkspaceCursor();
  const polling = useRef<symbol | undefined>(undefined);
  const decision = useRef(false);
  const revision = useRef(0);
  const selected = useRef("");
  const [expired, setExpired] = useState(false);

  const load = useCallback(
    async (fresh = false) => {
      if (!window.rexyn || (!fresh && polling.current) || Date.now() < snoozedUntil.current) return;
      if (decision.current) return;
      const current = revision.current;
      // 新的签名视图使在途的旧报价失效。旧响应不得关闭新弹窗或恢复已决定的费用。
      const token = Symbol();
      polling.current = token;
      try {
        const payload = await bridge<{ requests?: PurchaseApprovalRequest[] }>(
          "/api/cloud/compute/approve",
        );
        if (current !== revision.current || polling.current !== token) return;
        const next = selected.current
          ? (payload.requests?.find((r) => r.id === selected.current) ?? null)
          : (payload.requests?.[0] ?? null);
        if (!next && selected.current) {
          selected.current = "";
          setNotice(intl.formatMessage({ id: "rexyn.inbox.stale" }));
        }
        // 同一时刻只展示一张卡片；队列里还有的会在决定后立刻补上。
        if (current === revision.current && !decision.current) setRequest(next);
      } catch {
        if (current === revision.current && polling.current === token) setRequest(null);
      } finally {
        if (polling.current === token) polling.current = undefined;
      }
    },
    [intl],
  );

  useEffect(() => {
    const open = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (typeof id !== "string" || !id || decision.current) return;
      revision.current++;
      snoozedUntil.current = 0;
      selected.current = id;
      setRequest(null);
      void load(true);
    };
    window.addEventListener(FOCUS_FEE, open);
    return () => window.removeEventListener(FOCUS_FEE, open);
  }, [load]);

  useEffect(() => {
    void load(true);
    const timer = setInterval(() => void load(), POLL_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      polling.current = undefined;
    };
  }, [load, cursor]);

  useEffect(() => {
    setError("");
    setExpired(false);
    if (!request?.expires_at) return;
    const remaining = Date.parse(request.expires_at) - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0) {
      setExpired(true);
      return;
    }
    const timer = setTimeout(() => setExpired(true), remaining);
    return () => clearTimeout(timer);
  }, [request?.expires_at, request?.id]);

  const decide = useCallback(
    async (approved: boolean) => {
      if (!request || decision.current || !(Date.now() < Date.parse(request.expires_at))) return;
      decision.current = true;
      revision.current++;
      setDeciding(true);
      setError("");
      try {
        await bridge("/api/cloud/compute/approve/decide", "POST", {
          request_id: request.id,
          approved,
          actor: OPERATOR_ACTOR,
        });
        selected.current = "";
        setNotice(
          intl.formatMessage({
            id: approved ? "rexyn.approval.approved" : "rexyn.approval.rejected",
          }),
        );
        setRequest(null);
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        decision.current = false;
        setDeciding(false);
      }
    },
    [intl, request],
  );

  const snooze = useCallback(() => {
    revision.current++;
    selected.current = "";
    snoozedUntil.current = Date.now() + SNOOZE_MS;
    setRequest(null);
  }, []);

  // 结果提示自动消失：它只是「决定已记录」的回执，不需要用户动手清理。
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), NOTICE_TTL_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  if (!request) {
    // 决定后的结果只做一条顶部状态条，不弹第二次窗。
    //
    // 位置很关键：此前它固定挂在 bottom-6，正好压在输入框与发送按钮上，
    // 既挡住正在输入的内容，也让「已批准」看起来像输入框的一部分。
    // 改成顶部居中的一次性状态条：不占用输入区，不拦截点击，读得到就走。
    return notice ? (
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 top-4 z-50 flex justify-center px-4"
      >
        <div className="pointer-events-auto flex max-w-[min(92vw,32rem)] items-center gap-2 rounded-full border border-emerald-500/30 bg-surface px-3 py-1.5 text-ui-sm text-foreground shadow-lg">
          <CheckCircle2 className="size-4 shrink-0 text-emerald-600" aria-hidden="true" />
          <span className="min-w-0 truncate">{notice}</span>
          <button
            type="button"
            className="-mr-1 rounded-full p-1 text-foreground-subtle transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            aria-label={intl.formatMessage({ id: "projectManagement.dismiss" })}
            onClick={() => setNotice("")}
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    ) : null;
  }

  const vendor = getCloudProvider(providers, request.vendor_id).label;
  const coverage = request.comparison;
  const hours = request.projection_hours;
  const months = coverage?.periodMonths ?? 0;
  const monthCap = coverage?.monthlyLimitCents ?? 0;
  const prepaid =
    months > 0 &&
    Number.isSafeInteger(months) &&
    monthCap > 0 &&
    Number.isSafeInteger(monthCap) &&
    !hours &&
    !coverage?.hourlyLimitCents;
  const feeValid =
    !expired &&
    Date.now() < Date.parse(request.expires_at) &&
    Number.isSafeInteger(request.cost_cents) &&
    request.cost_cents > 0 &&
    !!request.currency &&
    (!coverage ||
      (coverage.compared > 0 &&
        coverage.excluded >= 0 &&
        coverage.eligible === coverage.compared + coverage.excluded &&
        (prepaid
          ? request.cost_cents <= months * monthCap
          : !months &&
            !monthCap &&
            !!hours &&
            hours > 0 &&
            request.cost_cents <= hours * coverage.hourlyLimitCents) &&
        Number.isFinite(Date.parse(coverage.comparedAt))));
  return (
    <AlertDialog open>
      <AlertDialogContent
        className="flex max-h-[90dvh] flex-col gap-3 overflow-hidden sm:max-w-lg"
        data-testid="rexyn-purchase-approval"
      >
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-foreground" aria-hidden="true" />
            {intl.formatMessage({ id: "rexyn.approval.title" })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {intl.formatMessage({ id: "rexyn.approval.subtitle" }, { vendor })}
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="min-h-0 space-y-3 overflow-y-auto pr-1">
          <div className="rounded-lg border border-border bg-muted/40 px-3 py-2">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-ui-sm text-foreground-subtle">
                {prepaid
                  ? t("totalTerm", { months })
                  : hours
                    ? intl.formatMessage({ id: "rexyn.approval.projection" }, { hours })
                    : intl.formatMessage({ id: "rexyn.approval.cost" })}
              </span>
              <span className="text-lg font-semibold tabular-nums">
                {formatCost(request.cost_cents, request.currency)}
              </span>
            </div>
            {prepaid ? (
              <p className="text-ui-sm font-medium tabular-nums">
                {t("driver.monthly", {
                  amount: hourlyAmount(request.cost_cents, months),
                  currency: request.currency,
                })}{" "}
                ·{" "}
                {t("term", {
                  months,
                  amount: ((monthCap * months) / 100).toFixed(2),
                  currency: request.currency,
                })}
              </p>
            ) : null}
            {hours ? (
              <p className="text-ui-sm font-medium tabular-nums">
                {intl.formatMessage(
                  { id: "rexyn.approval.hourly" },
                  {
                    amount: hourlyAmount(request.cost_cents, hours),
                    currency: request.currency === "CNY" ? t("yuan") : request.currency,
                  },
                )}
              </p>
            ) : null}
            {feeValid && coverage ? (
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 border-t border-border pt-1.5 text-xs text-foreground-subtle">
                <span className="font-medium text-foreground">
                  {t("driver.coverage", {
                    n: coverage.compared,
                    total: coverage.eligible,
                    excluded: coverage.excluded,
                  })}
                </span>
                <span>
                  {t(prepaid ? "monthlyPrice" : "price", {
                    amount: ((prepaid ? monthCap : coverage.hourlyLimitCents) / 100).toFixed(2),
                    currency: request.currency,
                  })}
                </span>
                <span>{formatTime(coverage.comparedAt)}</span>
              </div>
            ) : null}
            <p className="mt-1 text-[11px] text-foreground-subtle [overflow-wrap:anywhere]">
              {intl.formatMessage({ id: "rexyn.approval.plan" })} · {request.plan_id}
            </p>
          </div>

          {request.topology ? <TopologyCostPanel data={request.topology} compact /> : null}

          {request.details?.length ? (
            <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-ui-sm">
              {request.details.map((line) => (
                <div key={line.label} className="contents">
                  <dt className="text-foreground-subtle">{line.label}</dt>
                  <dd className="min-w-0 text-right font-medium [overflow-wrap:anywhere]">
                    {line.value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}

          <p className="text-[11px] leading-relaxed text-foreground-subtle">
            {intl.formatMessage(
              { id: "rexyn.approval.expires" },
              {
                time: new Date(request.expires_at).toLocaleTimeString("zh-CN", {
                  hour12: false,
                }),
              },
            )}
            {" · "}
            {intl.formatMessage({ id: "rexyn.approval.audit" })}
          </p>
        </div>
        {/* 付款资料可滚动，失效原因必须始终与禁用按钮同屏。 */}
        {!feeValid ? (
          <p className="text-ui-sm text-destructive" role="alert">
            {t(expired ? "driver.quoteExpired" : "driver.incomplete")}
          </p>
        ) : null}
        {error ? (
          <p
            role="alert"
            className="max-h-20 overflow-y-auto text-ui-sm text-destructive [overflow-wrap:anywhere]"
          >
            {error}
          </p>
        ) : null}

        <AlertDialogFooter>
          <Button type="button" variant="ghost" disabled={deciding} onClick={snooze}>
            {intl.formatMessage({ id: "rexyn.approval.snooze" })}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={deciding || expired}
            onClick={() => void decide(false)}
          >
            {intl.formatMessage({ id: "rexyn.approval.reject" })}
          </Button>
          <Button type="button" disabled={deciding || !feeValid} onClick={() => void decide(true)}>
            {deciding ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : null}
            {intl.formatMessage({ id: "rexyn.approval.approve" })}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
