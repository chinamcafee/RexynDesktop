import { EgressReview } from "./EgressReview.js";
import { RequirementsInbox } from "./Requirements.js";
import { OrderReconcile } from "../retirement/OrderReconcile.js";
import { Checkbox } from "@/components/ui/checkbox.js";
import { ShieldCheck, Loader2, ShieldAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog.js";
import { Button } from "@/components/ui/button.js";
import { AUTHORITY_FOCUS, AuthorityPanel } from "../AuthorityPanel.js";
import { queueSessionPrompt } from "../sessionPromptBus.js";
import { ReviewStatus, consoleIssueLabel } from "./DeliveryEvidence.js";
import {
  heldReview,
  focusDelivery,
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

function approvalContinuationPrompt(job: Delivery["job"]) {
  return (
    "我已在桌面「确认交付范围」点击「授权并继续」（交付 " +
    job.id +
    "，版本 " +
    job.version +
    "，项目 " +
    job.intent.projectId +
    "，环境 " +
    job.intent.environmentId +
    "）。请立即调用 rexyn_delivery_status 读取最新状态与 nextAction：若为 grant_permission 代理任务，先 rexyn_agent_task_claim，再调 rexyn_cloud_grant(delivery_id, identity_id, vendor_id) 获取 console_policy（存储阶段同样只需这一份，包含 CAM 校验/角色与策略准备及实例角色挂载），用 $control-browser（Browser Use；控件不可达或被遮挡时在同一右侧内置标签切 Computer Use）在右侧内置浏览器一次性创建并绑定该策略，然后 rexyn_cloud_grants_sync 和 rexyn_delivery_resume。不要再次要求用户确认已批准的同一范围，也不要解绑或删除已有策略；只有本人登录/MFA/验证码才交还用户。"
  );
}

function ScopeDialog({
  item,
  dismiss,
  sessionId,
}: {
  item: Delivery;
  dismiss: () => void;
  sessionId?: string;
}) {
  const { job, providerPlan } = item;
  // 审批弹窗可能在未选中会话时打开：用交付来源会话兜底，确保审批后仍能
  // 切回原会话并投递继续提示。
  const wakeSession = sessionId || item.sourceSessionId;
  const { intent: i, facts } = job;
  const c = i.compute;
  const t = useDeliveryText();
  const { busy, error, decide, egress } = useDeliveryAction();
  const [verified, setVerified] = useState(false);
  const delegation =
    job.state === "review" &&
    i.recovery &&
    Array.isArray(i.recovery.actions) &&
    i.recovery.actions.length &&
    i.recovery.actions.every((a) => typeof a === "string" && /^[\w:.-]+$/.test(a)) &&
    Number.isInteger(i.recovery.minutes) &&
    i.recovery.minutes > 0 &&
    i.recovery.minutes <= 15
      ? i.recovery
      : undefined;
  const [delegate, setDelegate] = useState(!!delegation);
  const pricing = c && !facts.machineId;
  const monthly = c?.billing === "PREPAID";
  const limit = monthly ? c.monthlyLimitCents : c?.hourlyLimitCents;
  const months = c?.periodMonths ?? 0;
  const validBilling =
    !!limit &&
    Number.isSafeInteger(limit) &&
    limit > 0 &&
    (monthly
      ? Number.isSafeInteger(months) && months > 0 && !c.hourlyLimitCents
      : c?.billing === "POSTPAID" && !months && !c.monthlyLimitCents);
  const locked = heldReview(job) || facts.egress?.state === "submitted";
  const changing =
    !!item.egressEligible &&
    (facts.egress?.state === "review" ||
      job.code === "ssh_egress_changed" ||
      job.code === "ssh_egress_unverified" ||
      locked);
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
      <AlertDialogContent
        onOpenAutoFocus={
          item.egressEligible
            ? (event) => {
                event.preventDefault();
                (event.currentTarget as HTMLElement | null)
                  ?.querySelector<HTMLElement>("[data-egress-top]")
                  ?.focus({ preventScroll: true });
              }
            : undefined
        }
        className="flex max-h-[90dvh] w-[calc(100vw-2rem)] sm:max-w-2xl flex-col gap-3 overflow-hidden p-5"
      >
        <AlertDialogHeader>
          <AlertDialogTitle
            data-egress-top
            tabIndex={-1}
            className="flex items-center gap-2 outline-none"
          >
            <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
            {t("reviewTitle")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {i.projectName} · {i.stageName.toUpperCase()} ·{" "}
            {i.application === "kkrepo" ? "kkRepo" : i.application} · {t(modes[i.mode])}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="min-h-0 space-y-3 overflow-y-auto pr-1">
          {delegation ? (
            <div className="rounded-xl border border-border bg-surface px-3 py-2.5">
              <label className="flex items-center gap-2 font-medium text-ui-sm">
                <Checkbox
                  aria-label={t("autoGrant")}
                  checked={delegate}
                  disabled={busy}
                  onCheckedChange={(v) => setDelegate(v === true)}
                />
                {t("autoGrant")}
              </label>
              <p className="mt-1 text-ui-caption text-foreground-subtle">
                {t("grantScope", { region: i.region, minutes: delegation.minutes })}
              </p>
              <div className="mt-2 flex flex-wrap gap-1">
                {delegation.actions.map((action) => (
                  <code
                    key={action}
                    className="break-all rounded bg-background px-1.5 py-0.5 text-ui-caption"
                  >
                    {action}
                  </code>
                ))}
              </div>
            </div>
          ) : null}
          {job.code ? (
            <p className="rounded-lg bg-warning-surface p-2 text-ui-sm text-warning-surface-foreground">
              {job.current ? t("step." + job.current) : t("blocked")} · {job.code}
            </p>
          ) : null}
          {[
            "purchase_unknown",
            "review_original_order",
            "order_partial",
            "order_pending",
            "registration_required",
            "purchase_declined",
          ].includes(job.code ?? "") ? (
            <OrderReconcile origin={{ ...i, deploymentId: i.sourceDeploymentId }} />
          ) : null}
          {job.state === "blocked" && !item.authority ? (
            <ReviewStatus item={item} busy={busy} />
          ) : null}
          {item.egressEligible ? <EgressReview job={job} busy={busy} onAction={egress} /> : null}
          {item.managedAuthority || job.code?.startsWith("authority_") ? (
            <AuthorityPanel
              trigger="delivery"
              origin={{
                ...job,
                projectId: i.projectId,
                environmentId: i.environmentId,
                deploymentId: i.sourceDeploymentId,
              }}
              onGate={setVerified}
              onOpen={dismiss}
            />
          ) : null}
          {pricing ? (
            <div className="rounded-xl border border-border bg-surface px-3 py-2.5">
              <div className="text-sm font-semibold">
                {t(monthly ? "monthlyPrice" : "price", {
                  amount: ((limit ?? 0) / 100).toFixed(2),
                  currency: i.pricing?.currency ?? "—",
                })}
              </div>
              <div className="mt-1 text-ui-sm text-foreground-subtle">
                {t("hostCount", { size: c.diskGB, rate: c.bandwidthMbps })} ·{" "}
                {monthly
                  ? t("term", {
                      months,
                      amount: ((months * (limit ?? 0)) / 100).toFixed(2),
                      currency: i.pricing?.currency ?? "—",
                    })
                  : t("charge")}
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
                    {facts.effectiveSSHCidr ?? c.sshCidr} ·{" "}
                    {providerPlan?.sshPort ? "TCP " + providerPlan.sshPort : "SSH"} · {c.user}
                  </div>
                  <div>
                    {t(c.sshMethod ? "ssh." + c.sshMethod : "ssh.missing")}
                    {c.localKeyId ? (
                      <span className="ml-1 break-all font-mono text-ui-caption">
                        {c.localKeyId}
                      </span>
                    ) : null}
                  </div>
                  <div>{t("firstPin")}</div>
                </>
              ) : (
                (facts.effectiveSSHCidr ?? facts.egress?.before.source ?? t("noIngress"))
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
          {!changing && job.code !== "purchase_rejected" && job.code !== "purchase_declined" ? (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                void decide(job, "approve", delegation ? delegate : undefined).then((ok) => {
                  if (!ok) return;
                  // 审批已提交：关闭当前弹窗并清除焦点，避免任务快速回到 blocked
                  // 时 active 选择器把审批弹窗无限重新弹出；需要重试由操作员再点
                  // 面板里的「重新审核」。
                  dismiss();
                  if (!wakeSession) return;
                  queueSessionPrompt(wakeSession, approvalContinuationPrompt(job));
                  window.dispatchEvent(
                    new CustomEvent(AUTHORITY_FOCUS, {
                      detail: {
                        deploymentId: job.intent.sourceDeploymentId,
                        session: wakeSession,
                      },
                    }),
                  );
                });
              }}
              disabled={
                busy ||
                locked ||
                (item.managedAuthority && !verified) ||
                (pricing && (!i.pricing?.currency || !c.sshMethod || !validBilling))
              }
            >
              {t(busy ? "processing" : uncertain ? "driver.reconcile" : "approve")}
            </Button>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function GrantDialog({ item, dismiss }: { item: Delivery; dismiss: () => void }) {
  const { job } = item;
  const { intent: i } = job;
  const t = useDeliveryText();
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <AlertDialogContent className="max-h-[90dvh] w-[calc(100vw-2rem)] gap-3 overflow-y-auto p-5 sm:max-w-xl">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <ShieldAlert className="size-4" />
            {t("grantTitle")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {i.projectName} · {i.stageName.toUpperCase()} · {i.identityId}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AuthorityPanel
          trigger="delivery"
          origin={{
            ...job,
            projectId: i.projectId,
            environmentId: i.environmentId,
            deploymentId: i.sourceDeploymentId,
          }}
          onOpen={dismiss}
        />
        <AlertDialogFooter>
          <Button onClick={dismiss} variant="ghost" size="sm">
            {t("later")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function GrantProgress({ item }: { item: Delivery }) {
  const t = useDeliveryText();
  const a = item.authority;
  if (!a) return null;
  const waiting =
    a.issue === "page_loading" ||
    ["issued", "queued", "preparing", "verified", "restored"].includes(a.state) ||
    (a.state === "review" && a.automatic);
  function grantLabel() {
    if (!a) return "grantAttention";
    if (a.issue === "expired") return "grantExpired";
    if (a.state === "cancelled" || a.state === "closed") return "grantEnded";
    if (a.issue === "submission_unknown") return "grantUnknown";
    if (a.issue === "login_required") return "grantLogin";
    if (a.issue === "window_inactive") return "grantFocus";
    if (a.issue === "session_inactive") return "grantSession";
    if (a.issue === "panel_unavailable") return "grantPanel";
    if (a.issue === "tab_inactive") return "grantTab";
    const issue = consoleIssueLabel(a.issue);
    if (issue) return issue;
    if (a.closing) return "grantClose";
    if (a.state === "active") return "grantVerified";
    if (waiting)
      return a.step === "create" || a.step === "attach" ? "grantApplying" : "grantInspect";
    return a.state === "review" ? "grantReview" : "grantAttention";
  }
  const label = grantLabel();
  const cause = a.issue === "submission_unknown" ? consoleIssueLabel(a.readbackIssue) : undefined;
  const Icon = waiting ? Loader2 : ShieldCheck;
  return (
    <div
      role="status"
      data-testid="recovery-progress"
      className="fixed top-10 inset-x-5 z-40 mx-auto flex w-fit max-w-[90vw] flex-wrap items-center gap-2 rounded-xl border border-border bg-popover px-3 py-2 text-ui-sm text-popover-foreground shadow-md"
    >
      <Icon
        className={waiting ? "size-4 animate-spin motion-reduce:animate-none" : "size-4"}
        aria-hidden
      />
      <span>{t(label)}</span>
      {cause ? <span>{t(cause)}</span> : null}
      <Button size="sm" variant="outline" onClick={() => focusDelivery(item.job.id)}>
        {t(a.state === "active" ? "grantResume" : "grantOpen")}
      </Button>
    </div>
  );
}

export function RexynDeliveryInbox({
  sessionId,
  openPanel,
}: { sessionId?: string; openPanel?: (url: string) => void } = {}) {
  const { selection, dismiss, error, panel, recovery } = useDeliveryApprovals(sessionId);
  const [hidden, setHidden] = useState("");
  const t = useDeliveryText();
  if (
    selection?.authority &&
    selection.job.state === "blocked" &&
    selection.authority.state !== "stopped" &&
    selection.authority.state !== "active"
  ) {
    return (
      <GrantDialog
        key={selection.job.id + "-" + selection.authority.id}
        item={selection}
        dismiss={dismiss}
      />
    );
  }
  if (!selection && recovery && !error) return <GrantProgress item={recovery} />;
  const handoff = panel?.consolePanel;
  const notice = panel ? panel.job.id + "-" + panel.job.version : "";
  if (
    !selection &&
    handoff &&
    openPanel &&
    notice !== hidden &&
    handoff.session === sessionId &&
    /^https:\/\/[a-z0-9.-]+\/[a-zA-Z0-9/_.-]+$/.test(handoff.url)
  ) {
    return (
      <div
        role="status"
        className="fixed inset-x-5 top-10 z-50 mx-auto flex w-fit max-w-[90vw] flex-wrap items-center gap-2 rounded-xl border border-border bg-popover px-3 py-2 text-ui-sm text-popover-foreground shadow-md"
      >
        <span>
          {t(
            consoleIssueLabel(handoff.state) ??
              (handoff.state === "login_required"
                ? "driver.login"
                : handoff.state === "window_inactive"
                  ? "driver.windowInactive"
                  : handoff.state === "panel_unavailable"
                    ? "driver.noPanel"
                    : "driver.inspectIdentity"),
          )}
        </span>
        {handoff.state === "panel_unavailable" ? (
          <Button
            size="sm"
            onClick={() => {
              openPanel(handoff.url);
              setHidden(notice);
            }}
          >
            {t("driver.openPanel")}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={() => setHidden(notice)}>
          {t("later")}
        </Button>
      </div>
    );
  }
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
      sessionId={sessionId}
    />
  ) : sessionId ? (
    <RequirementsInbox session={sessionId} />
  ) : null;
}
