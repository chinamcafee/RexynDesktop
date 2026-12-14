import { ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog.js";
import { Button } from "@/components/ui/button.js";
import { ReviewStatus } from "./DeliveryEvidence.js";
import {
  heldReview,
  pendingReconciliation,
  useDeliveryApprovals,
  useDeliveryAction,
  useDeliveryText,
  type Delivery,
} from "./useDelivery.js";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1 border-b border-border py-2 text-ui-sm last:border-0 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-foreground-subtle">{label}</dt>
      <dd className="min-w-0 space-y-0.5 break-words [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function ScopeDialog({ item, dismiss }: { item: Delivery; dismiss: () => void }) {
  const { job, providerPlan } = item;
  const { intent: i, facts } = job;
  const c = i.compute;
  const t = useDeliveryText();
  const { busy, error, decide } = useDeliveryAction();
  const pricing = c && !facts.machineId;
  const locked = heldReview(job);
  const uncertain = pendingReconciliation(item);
  const names = providerPlan?.resources;
  const modes = {
    all: "all",
    install: "modeInstall",
    initialize: "modeInitialize",
    access: "modeAccess",
  } as const;
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) dismiss();
      }}
    >
      <AlertDialogContent className="flex max-h-[90dvh] w-[calc(100vw-2rem)] sm:max-w-2xl flex-col gap-3 overflow-hidden p-5">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
            {t("reviewTitle")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {i.projectName} · {i.stageName.toUpperCase()} ·{" "}
            {i.application === "kkrepo" ? "kkRepo" : i.application} · {t(modes[i.mode])}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="min-h-0 space-y-3 overflow-y-auto pr-1">
          {job.code ? (
            <p className="rounded-lg bg-warning-surface p-2 text-ui-sm text-warning-surface-foreground">
              {job.current ? t("step." + job.current) : t("blocked")} · {job.code}
            </p>
          ) : null}
          {job.state === "blocked" ? <ReviewStatus item={item} busy={busy} /> : null}
          {pricing ? (
            <div className="rounded-xl border border-border bg-surface px-3 py-2.5">
              <div className="text-sm font-semibold">
                {t("price", {
                  amount: (c.hourlyLimitCents / 100).toFixed(2),
                  currency: i.pricing?.currency ?? "—",
                })}
              </div>
              <div className="mt-1 text-ui-sm text-foreground-subtle">
                {t("hostCount", { size: c.diskGB, rate: c.bandwidthMbps })} · {t("charge")}
              </div>
            </div>
          ) : null}
          <dl>
            <Field label={t("cloud")}>
              <div>
                {i.vendor} · {i.region}
              </div>
              <div>{i.identityId}</div>
            </Field>
            <Field label={t("target")}>
              {facts.instanceId ?? i.machineId ?? names?.Machine ?? "—"}
              {pricing ? (
                <div>
                  {c.zone} · {c.instanceType ?? t("shape")} · {c.imageId}
                </div>
              ) : null}
              {i.requirements ? (
                <div className="text-foreground-subtle">
                  {t("driver.minimum", {
                    cpu: i.requirements.cpu,
                    mem: i.requirements.memoryMiB,
                    disk: i.requirements.diskGiB,
                  })}{" "}
                  · {i.requirements.os} / {i.requirements.architecture}
                </div>
              ) : null}
              {i.installationId ? <div>{i.installationId}</div> : null}
            </Field>
            {pricing ? (
              <Field label={t("network")}>
                <div>
                  {c.network || names?.Network} {c.networkCidr}
                </div>
                <div>
                  {c.subnet || names?.Subnet} {c.subnetCidr}
                </div>
                <div>{names?.Group}</div>
              </Field>
            ) : null}
            <Field label={t("ssh")}>
              {pricing ? (
                <>
                  <div>
                    {c.sshCidr} · {providerPlan?.sshPort ? "TCP " + providerPlan.sshPort : "SSH"} ·{" "}
                    {c.user}
                  </div>
                  <div>{t("freshKey")}</div>
                  <div>{t("firstPin")}</div>
                </>
              ) : (
                t("noIngress")
              )}
            </Field>
            {i.fingerprint ? (
              <Field label={t("fingerprint")}>
                <code>{i.fingerprint}</code>
              </Field>
            ) : null}
            {i.storage ? (
              <>
                <Field label={t("storage")}>
                  <div>
                    {i.storage.existing ? t("existingBucket") : t("newBucket")}{" "}
                    {i.storage.account ? "· " + i.storage.account : null}
                  </div>
                  <div>
                    {i.storage.bucket}/{i.storage.prefix}
                  </div>
                </Field>
                <Field label={t("runtime")}>
                  {i.storage.controlRole ? (
                    <div>
                      {t("driver.controller")} · {i.storage.controlRole}
                    </div>
                  ) : null}
                  <div>{i.storage.role}</div>
                  <div className="text-foreground-subtle">{t("runtimeInfo")}</div>
                </Field>
              </>
            ) : null}
            {i.ttl ? (
              <Field label={t("lease")}>
                <div>
                  {t("ttl", { seconds: i.ttl })} ·{" "}
                  {i.port ? t("port", { port: i.port }) : t("autoPort")}
                </div>
                <div className="text-foreground-subtle">{t("openings")}</div>
              </Field>
            ) : null}
          </dl>
          <details className="rounded-lg border border-border px-3 py-2">
            <summary className="cursor-pointer text-ui-sm font-medium">{t("policy")}</summary>
            <dl>
              <Field label={t("audit")}>{job.id}</Field>
              <Field label={t("source")}>{i.sourceDeploymentId}</Field>
              {i.imageHash ? (
                <Field label={t("image")}>
                  <div>{i.image}</div>
                  <code>{i.imageHash}</code>
                </Field>
              ) : null}
              {i.keyHash ? (
                <Field label={t("credential")}>
                  <code>{i.keyHash}</code>
                </Field>
              ) : null}
              {i.manifestHash ? (
                <Field label={t("initialize")}>
                  <code>{i.manifestHash}</code>
                </Field>
              ) : null}
              {i.execution ? (
                <Field label={t("driver.release")}>
                  <code>{i.execution}</code>
                </Field>
              ) : null}
              <Field label="SHA-256">
                <code>{job.digest}</code>
              </Field>
            </dl>
            {providerPlan ? (
              <pre className="mt-2 whitespace-pre-wrap break-all text-xs text-foreground-subtle">
                {JSON.stringify(providerPlan, null, 2)}
              </pre>
            ) : null}
          </details>
        </div>
        <p className="text-ui-sm text-foreground-subtle">
          {t("grantEdges")} · {t(pricing ? "scopeNote" : "reuseNote")}
        </p>
        {error ? (
          <p role="alert" className="break-words text-ui-sm text-destructive">
            {error}
          </p>
        ) : null}
        <AlertDialogFooter className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={dismiss} disabled={busy}>
            {t("later")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void decide(job, "reject")}
            disabled={busy || locked}
          >
            {t("decline")}
          </Button>
          {job.code !== "purchase_rejected" ? (
            <Button
              type="button"
              size="sm"
              onClick={() => void decide(job, "approve")}
              disabled={busy || locked || (pricing && !i.pricing?.currency)}
            >
              {t(busy ? "processing" : uncertain ? "driver.reconcile" : "approve")}
            </Button>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function RexynDeliveryInbox() {
  const { selection, dismiss, error } = useDeliveryApprovals();
  const t = useDeliveryText();
  if (error)
    return (
      <div
        role="alert"
        className="fixed inset-x-6 top-6 z-50 mx-auto max-w-lg rounded-lg border border-border bg-background p-3 text-sm shadow-lg"
      >
        {error}
        <Button variant="ghost" size="sm" onClick={dismiss}>
          {t("later")}
        </Button>
      </div>
    );
  return selection ? (
    <ScopeDialog
      key={selection.job.id + "-" + selection.job.version}
      item={selection}
      dismiss={dismiss}
    />
  ) : null;
}
