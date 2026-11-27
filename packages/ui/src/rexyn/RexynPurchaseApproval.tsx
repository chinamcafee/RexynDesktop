import { useCallback, useEffect, useRef, useState } from "react";
import { LoaderCircle, ShieldCheck } from "lucide-react";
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
import { bridge, errorText } from "@/rexyn/bridge.js";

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
  currency: string;
  requested_by: string;
  expires_at: string;
  status: string;
}

const OPERATOR_ACTOR = "operator@desktop";
const POLL_INTERVAL_MS = 2_000;
const SNOOZE_MS = 60_000;
const VENDOR_LABELS: Record<string, string> = { tencent: "腾讯云" };

function formatCost(cents: number, currency: string): string {
  const amount = (cents / 100).toFixed(2);
  return currency === "CNY" || !currency ? `¥${amount}` : `${amount} ${currency}`;
}

export function RexynPurchaseApproval() {
  const { intl } = useZCodeIntl();
  const [request, setRequest] = useState<PurchaseApprovalRequest | null>(null);
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const snoozedUntil = useRef(0);
  const polling = useRef(false);

  const load = useCallback(async () => {
    if (!window.rexyn || polling.current || Date.now() < snoozedUntil.current) return;
    polling.current = true;
    try {
      const payload = await bridge<{ requests?: PurchaseApprovalRequest[] }>(
        "/api/cloud/compute/approve",
      );
      const next = payload.requests?.[0] ?? null;
      // 同一时刻只展示一张卡片；队列里还有的会在决定后立刻补上。
      setRequest((current) => (current && !next ? current : next));
    } catch {
      // Bridge 不在线时静默：这个卡片是增强能力，不该打断正常使用。
    } finally {
      polling.current = false;
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const decide = useCallback(
    async (approved: boolean) => {
      if (!request) return;
      setDeciding(true);
      setError("");
      try {
        await bridge("/api/cloud/compute/approve/decide", "POST", {
          request_id: request.id,
          approved,
          actor: OPERATOR_ACTOR,
        });
        setNotice(
          intl.formatMessage({
            id: approved ? "rexyn.approval.approved" : "rexyn.approval.rejected",
          }),
        );
        setRequest(null);
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setDeciding(false);
      }
    },
    [intl, request],
  );

  const snooze = useCallback(() => {
    snoozedUntil.current = Date.now() + SNOOZE_MS;
    setRequest(null);
  }, []);

  if (!request) {
    // 决定后的结果只做一行轻提示，不弹第二次窗。
    return notice ? (
      <div className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-lg border border-border bg-surface px-4 py-2 text-ui-sm text-foreground shadow-lg">
        {notice}
        <button
          type="button"
          className="pointer-events-auto ml-3 text-foreground-subtle hover:text-foreground"
          onClick={() => setNotice("")}
        >
          ×
        </button>
      </div>
    ) : null;
  }

  const vendor = VENDOR_LABELS[request.vendor_id] ?? request.vendor_id;
  return (
    <AlertDialog open>
      <AlertDialogContent className="max-w-md" data-testid="rexyn-purchase-approval">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-foreground" aria-hidden="true" />
            {intl.formatMessage({ id: "rexyn.approval.title" })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {intl.formatMessage({ id: "rexyn.approval.subtitle" }, { vendor })}
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="space-y-3">
          <div className="rounded-lg border border-border bg-muted/40 px-3 py-2">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-ui-sm text-foreground-subtle">
                {intl.formatMessage({ id: "rexyn.approval.cost" })}
              </span>
              <span className="text-lg font-semibold tabular-nums">
                {formatCost(request.cost_cents, request.currency)}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-foreground-subtle">
              {intl.formatMessage({ id: "rexyn.approval.plan" })} · {request.plan_id}
            </p>
          </div>

          {request.details?.length ? (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-ui-sm">
              {request.details.map((line) => (
                <div key={line.label} className="contents">
                  <dt className="text-foreground-subtle">{line.label}</dt>
                  <dd className="text-right font-medium">{line.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}

          <p className="text-[11px] leading-relaxed text-foreground-subtle">
            {intl.formatMessage(
              { id: "rexyn.approval.expires" },
              { time: new Date(request.expires_at).toLocaleTimeString("zh-CN", { hour12: false }) },
            )}
            {" · "}
            {intl.formatMessage({ id: "rexyn.approval.audit" })}
          </p>
          {error ? <p className="text-ui-sm text-destructive">{error}</p> : null}
        </div>

        <AlertDialogFooter>
          <Button type="button" variant="ghost" disabled={deciding} onClick={snooze}>
            {intl.formatMessage({ id: "rexyn.approval.snooze" })}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={deciding}
            onClick={() => void decide(false)}
          >
            {intl.formatMessage({ id: "rexyn.approval.reject" })}
          </Button>
          <Button type="button" disabled={deciding} onClick={() => void decide(true)}>
            {deciding ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : null}
            {intl.formatMessage({ id: "rexyn.approval.approve" })}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
