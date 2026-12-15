import { useRef, useState } from "react";
import { Button } from "@/components/ui/button.js";
import { bridge, errorText } from "../bridge.js";
import { useRetirementText } from "./useRetirement.js";
const states = [
  "registered",
  "received",
  "declined",
  "not_sent",
  "order_partial",
  "purchase_unknown",
  "released",
  "order_conflict",
  "instance_starting",
  "machine_conflict",
  "machine_shared",
  "execution_busy",
];

export function OrderReconcile({
  origin,
}: {
  origin: { projectId: string; environmentId: string; deploymentId: string };
}) {
  const t = useRetirementText();
  const [checks, setChecks] = useState<Record<string, string>>();
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const inspect = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    fail("");
    setChecks(undefined);
    const { projectId, environmentId, deploymentId } = origin;
    try {
      const row = await bridge<{ cloudWrite: boolean; checks: Record<string, string> }>(
        "/api/v2/access/workspace/orders/reconcile",
        "POST",
        { projectId, environmentId, deploymentId },
      );
      if (
        row?.cloudWrite !== false ||
        !row.checks ||
        Object.values(row.checks).some((x) => typeof x !== "string")
      )
        throw new Error(t("orderUnknown"));
      setChecks(row.checks);
    } catch (e) {
      fail(errorText(e));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  };
  return (
    <div className="space-y-2 text-ui-sm">
      <Button
        disabled={busy}
        type="button"
        size="sm"
        variant="outline"
        onClick={() => void inspect()}
      >
        {t("reconcileOrder")}
      </Button>
      {error ? (
        <p role="alert" className="break-all text-destructive">
          {error}
        </p>
      ) : null}
      {checks ? (
        <div className="rounded-lg bg-surface p-2" role="status">
          {!Object.keys(checks).length ? t("orderEmpty") : t("verifiedOrder")}
          {Object.entries(checks).map(([id, state]) => (
            <div key={id} className="flex flex-wrap gap-x-3 break-all">
              <code className="text-foreground-subtle">{id}</code>
              <span>{states.includes(state) ? t("state." + state) : state}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
