import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button.js";
import { type Delivery, useDeliveryText } from "./useDelivery.js";

export function EgressReview({
  job,
  busy,
  onAction,
}: {
  job: Delivery["job"];
  busy: boolean;
  onAction: (job: Delivery["job"], operation: "preview" | "approve" | "recheck") => void;
}) {
  const t = useDeliveryText();
  const plan = job.facts.egress;
  const check = plan?.state === "submitted";
  const [agree, setAgree] = useState(false);
  const [expired, setExpired] = useState(false);
  const review = plan?.state === "review" && job.version === plan.jobVersion;
  useEffect(() => {
    setAgree(false);
    setExpired(false);
    if (!review) return;
    const remaining = Date.parse(plan.expiresAt) - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0) {
      setExpired(true);
      return;
    }
    const handle = setTimeout(() => setExpired(true), remaining);
    return () => clearTimeout(handle);
  }, [review, plan?.digest, plan?.expiresAt]);
  return (
    <section className="space-y-2 rounded-xl border border-border bg-surface p-3 text-ui-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t("egress.title")}</h3>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => onAction(job, check ? "recheck" : "preview")}
        >
          {t(check ? "egress.check" : "egress.preview")}
        </Button>
      </div>
      {plan && (review || check) ? (
        <>
          <div className="text-foreground-subtle">
            {plan.group ?? t("egress.planned")} · TCP {plan.before.port} · {plan.before.version}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 font-mono">
            <span>{plan.before.source}</span>
            <span className="text-foreground-subtle">→</span>
            <strong>{plan.after}</strong>
          </div>
          {check || expired ? (
            <p className="text-warning-surface-foreground" role="status">
              {t(check ? "egress.wait" : "egress.expired")}
            </p>
          ) : (
            <>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-0.5 shrink-0"
                  checked={agree}
                  disabled={busy}
                  onChange={(e) => setAgree(e.target.checked)}
                />
                {t(plan.group ? "egress.change" : "egress.prepare")}
              </label>
              <p className="text-foreground-subtle">{t("egress.reverse")}</p>
              <Button
                type="button"
                size="sm"
                onClick={() => onAction(job, "approve")}
                disabled={!agree || busy || !(Date.now() < Date.parse(plan.expiresAt))}
              >
                {t("egress.sign")}
              </Button>
            </>
          )}
        </>
      ) : null}
    </section>
  );
}
