import { useCallback, useEffect, useState, useRef } from "react";
import { ShieldCheck, Loader2, ShieldAlert, ShieldMinus } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { Checkbox } from "@/components/ui/checkbox.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { bridge, errorText } from "./bridge.js";

import { useWorkspaceCursor } from "./delivery/useDelivery.js";

export const AUTHORITY_FOCUS = "rexyn:open-authority-session";
const endpoint = "/api/v2/access/workspace/authority";
interface Grant {
  id: string;
  version: number;
  digest: string;
  state: string;
  approved: boolean;
  delegated?: boolean;
  automatic?: boolean;
  account: string;
  role: string;
  session: string;
  name: string;
  trigger: string;
  job: string;
  region: string;
  identity: string;
  vendor: string;
  closing: boolean;
  issue: string;
  readbackIssue?: string;
  pending: string;
  step: string;
  validated: number;
  verifiedAt: string;
  rights: { action: string; resource: string }[];
  wildcard: boolean;
  reviewUntil: string;
  until: string;
  baseline?: { name: string; id: string }[];
  local?: string[];
  syncRequired?: boolean;
  changed?: boolean;
}
export type AuthorityOrigin = {
  deploymentId: string;
  projectId: string;
  environmentId: string;
  id: string;
  version: number;
  digest: string;
};
interface Props {
  origin: AuthorityOrigin;
  trigger: "delivery" | "retirement";
  onGate?: (ready: boolean) => void;
  onOpen?: () => void;
  canPrepare?: boolean;
}
export function useAuthorityText() {
  const { intl } = useZCodeIntl();
  return useCallback(
    (id: string, params?: Record<string, number | string>) =>
      intl.formatMessage({ id: "rexyn.authority." + id }, params),
    [intl],
  );
}

const issues: Record<string, string> = {
  login_required: "verification",
  verification_required: "challenge",
  account_changed: "accountChanged",
  operator_unverified: "operator",
  operator_changed: "operatorChanged",
  role_mismatch: "roleMismatch",
  permission_denied: "permission",
  page_loading: "loading",
  page_timeout: "timeout",
  credential_unavailable: "sdk",
  sdk_unavailable: "sdk",
  principal_changed: "wrong",
  account_unverified: "unknown",
  role_unverified: "role",
  tab_inactive: "tab",
  session_inactive: "session",
  panel_unavailable: "panel",
  window_inactive: "window",
  control_held: "held",
  navigation_changed: "nav",
  baseline_changed: "baseline",
  local_conflict: "baseline",
  inventory_incomplete: "inventory",
  inventory_conflict: "inventory",
  editor_unverified: "editor",
  permission_ineffective: "ineffective",
  authorization_outdated: "outdated",
  renew_failed: "renew",
  scope_changed: "scope",
  expired: "expired",
  name_conflict: "conflict",
  policy_changed: "conflict",
  binding_changed: "conflict",
  shared_binding: "conflict",
};

interface ConsoleCheck {
  checkedAt?: string;
  role: string;
  permission: string;
  policyCount?: number;
  browser: { login: string; operator: string; account: string; page: string; focus: string };
}
const probeLabels = new Set([
  "verified",
  "authenticated",
  "login_required",
  "ready",
  "foreground",
  "background",
  "role_mismatch",
  "principal_changed",
  "credential_unavailable",
  "sdk_unavailable",
  "permission_denied",
  "inventory_incomplete",
  "unsupported",
  "account_changed",
  "operator_changed",
  "control_held",
  "panel_unavailable",
  "page_loading",
  "tab_inactive",
  "navigation_changed",
]);
export function ConsoleIdentityCheck({
  vendor,
  identityId,
}: {
  vendor: string;
  identityId: string;
}) {
  const t = useAuthorityText();
  const [state, set] = useState<ConsoleCheck | "busy" | "error">();
  const current = useRef(0);
  const check = async () => {
    const run = ++current.current;
    set("busy");
    try {
      const v = await bridge<ConsoleCheck>("/api/v2/access/workspace/identity-check", "POST", {
        vendor,
        identityId,
      });
      if (current.current === run)
        set(v?.browser && v.checkedAt && Number.isFinite(Date.parse(v.checkedAt)) ? v : "error");
    } catch {
      if (current.current === run) set("error");
    }
  };
  const result = typeof state === "object" ? state : undefined;
  const rows = result
    ? ([
        ["role", result.role],
        ["permission", result.permission],
        ["login", result.browser.login],
        ["operator", result.browser.operator],
        ["account", result.browser.account],
        ["page", result.browser.page],
        ["focus", result.browser.focus],
      ] as const)
    : [];
  return (
    <section className="min-w-0 space-y-2 text-ui-caption" data-testid="console-identity">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          className="gap-1"
          disabled={state === "busy"}
          onClick={() => void check()}
        >
          {state === "busy" ? (
            <Loader2 aria-hidden className="size-3 animate-spin motion-reduce:animate-none" />
          ) : (
            <ShieldCheck aria-hidden className="size-3" />
          )}
          {t("probe." + (state === "busy" ? "checking" : state ? "again" : "title"))}
        </Button>
        {result?.checkedAt ? (
          <time dateTime={result.checkedAt} className="tabular-nums text-foreground-subtle">
            {t("probe.at", { time: new Date(result.checkedAt).toLocaleString() })}
          </time>
        ) : null}
      </div>
      {state === "error" ? (
        <div role="alert" className="text-destructive">
          {t("probe.failed")}
        </div>
      ) : null}
      {result ? (
        <div role="status" className="rounded-lg border border-border bg-background px-3 py-2">
          <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-x-5 gap-y-2">
            {rows.map(([label, value]) => (
              <div key={label} className="flex flex-wrap items-baseline justify-between gap-1">
                <dt className="text-foreground-subtle">{t("probe." + label)}</dt>
                <dd
                  className={
                    ["verified", "authenticated", "ready", "foreground", "background"].includes(
                      value,
                    )
                      ? "font-medium text-foreground"
                      : "font-medium text-warning"
                  }
                >
                  {t("probe." + (probeLabels.has(value) ? value : "unknown"))}
                </dd>
              </div>
            ))}
          </dl>
          {result.permission === "verified" && typeof result.policyCount === "number" ? (
            <p className="mt-2 border-t border-border pt-2 text-foreground-subtle">
              {t("probe.count", { n: result.policyCount })}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
export function AuthorityPanel(props: Props) {
  const { origin: o, trigger } = props;
  return (
    <Panel
      key={[o.deploymentId, o.environmentId, o.projectId, o.id, o.version, trigger].join("/")}
      {...props}
    />
  );
}
function Panel({ origin, trigger, onGate, onOpen, canPrepare = true }: Props) {
  const t = useAuthorityText();
  const { deploymentId, projectId, environmentId, id: job } = origin;
  const scope = { deploymentId, projectId, environmentId };
  const [grant, setGrant] = useState<Grant>();
  const cursor = useWorkspaceCursor();
  const [stage, setStage] = useState<"checking" | "ok" | "unsupported">("checking");
  const [revision, refresh] = useState(0);
  const [now, tick] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [readError, setReadError] = useState("");
  const [minutes, setMinutes] = useState(60);
  const [consent, ack] = useState(false);
  const [wildcard, accept] = useState(false);
  const [confirm, confirmRevoke] = useState(false);
  const alive = useRef(false),
    flight = useRef(false),
    generation = useRef(0);
  const query = new URLSearchParams({ ...scope, job }).toString();
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      const request = generation.current;
      try {
        const list = await bridge<{ supported: boolean; items: Grant[] }>(endpoint + "?" + query);
        if (!live || flight.current || request !== generation.current) return;
        if (!Array.isArray(list?.items)) throw new Error("authority_inventory");
        const row = list.items.find((x) => x.state !== "closed" && x.state !== "cancelled");
        if (
          row &&
          (row.job !== job || row.trigger !== trigger) &&
          !(trigger === "retirement" && row.closing)
        )
          throw new Error(t("invalid"));
        if (
          row &&
          (!row.id ||
            !row.session ||
            !Array.isArray(row.rights) ||
            !Number.isSafeInteger(row.version))
        )
          throw new Error("authority_inventory");
        setReadError("");
        setStage(list.supported ? "ok" : "unsupported");
        setGrant(row);
        if (row)
          timer = setTimeout(
            () => void check(),
            ["queued", "issued", "verified", "restored"].includes(row.state) ? 1300 : 4000,
          );
      } catch (e) {
        if (live && request === generation.current && !flight.current) {
          setGrant(undefined);
          setStage("checking");
          setReadError(errorText(e));
          timer = setTimeout(() => void check(), 2500);
        }
      }
    }
    void check();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, revision, job, trigger, t, cursor]);
  useEffect(() => {
    ack(false);
    accept(false);
    confirmRevoke(false);
  }, [grant?.version, grant?.digest]);
  const hasGrant = Boolean(grant);
  useEffect(() => {
    if (!hasGrant) return;
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasGrant]);
  const ready =
    !!grant &&
    grant.state === "active" &&
    grant.job === job &&
    grant.validated === origin.version &&
    !grant.changed &&
    now < Date.parse(grant.until) &&
    now - Date.parse(grant.verifiedAt) < 600000;
  useEffect(() => {
    onGate?.(ready || stage === "unsupported");
  }, [ready, stage, onGate]);
  const open = (session: string) => {
    window.dispatchEvent(new CustomEvent(AUTHORITY_FOCUS, { detail: { deploymentId, session } }));
    onOpen?.();
  };
  const send = async (action: string) => {
    if (flight.current) return;
    flight.current = true;
    generation.current++;
    setBusy(true);
    setIssue("");
    try {
      const row = await bridge<Grant>(endpoint, "POST", {
        ...scope,
        action,
        job: grant?.job ?? job,
        trigger: grant?.trigger ?? trigger,
        id: grant?.id,
        version: grant?.version ?? origin.version,
        digest: grant?.digest ?? origin.digest,
        minutes,
        confirm: true,
        wildcard: action === "approve" && wildcard,
      });
      if (!alive.current) return;
      if (!row?.id || !row.session) throw new Error(t("invalid"));
      if (row.state === "queued") open(row.session);
      setGrant(["cancelled", "closed"].includes(row.state) ? undefined : row);
    } catch (e) {
      if (alive.current) setIssue(errorText(e));
    } finally {
      flight.current = false;
      if (alive.current) {
        setBusy(false);
        refresh((x) => x + 1);
      }
    }
  };
  const review = grant?.state === "review" && !grant.automatic;
  const expired = review && now >= Date.parse(grant.reviewUntil);
  const waiting =
    !!grant &&
    (grant.issue === "page_loading" ||
      ["issued", "queued", "restored", "verified"].includes(grant.state) ||
      (grant.state === "review" && grant.automatic));
  const status =
    grant?.issue === "login_required"
      ? t("login")
      : grant?.closing
        ? t("closing")
        : ready
          ? t("active")
          : expired
            ? t("stale")
            : review
              ? t("review")
              : grant?.state === "active"
                ? t("waiting")
                : grant?.state === "queued"
                  ? t("queued")
                  : waiting
                    ? t("report")
                    : grant
                      ? t("attention")
                      : t("title");
  const Icon = ready ? ShieldCheck : ShieldAlert;
  // 退役收尾（authority_attention / authority_cleanup / authority_storage）
  // 只等已有授权核销回执，没有可新建的临时授权。此时不显示“核对授权范围”，
  // 避免向无拒绝记录的退役任务误发 prepare 后被 409 拒绝，看起来像流程卡死。
  if (!grant && !canPrepare) return null;
  return (
    <section
      data-testid="authority-panel"
      className="my-2 min-w-0 space-y-2 rounded-xl border border-border bg-surface p-3 text-ui-sm"
    >
      <div className="flex flex-wrap items-center gap-2" role="status">
        {waiting || busy ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <Icon className="size-4" aria-hidden />
        )}
        <span className="font-medium">{status}</span>
        {grant?.step ? (
          <span className="ml-auto font-mono text-ui-caption text-foreground-subtle">
            {t("step." + grant.step)}
          </span>
        ) : null}
      </div>
      {readError || issue ? (
        <div role="alert" className="break-all text-destructive">
          {readError || issue}
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setIssue("");
              refresh((x) => x + 1);
            }}
          >
            {t("retry")}
          </Button>
        </div>
      ) : null}
      {stage === "checking" && !issue && !readError ? <p>{t("wait")}</p> : null}
      {stage === "unsupported" ? <p>{t("unavailable")}</p> : null}
      {stage === "ok" && !grant ? (
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2">
            {t("limit")}
            <select
              className="rounded-md border border-border bg-background px-2 py-1"
              value={minutes}
              disabled={busy}
              onChange={(e) => setMinutes(Number(e.target.value))}
            >
              {[15, 30, 60, 90].map((n) => (
                <option value={n} key={n}>
                  {t("minutes", { n })}
                </option>
              ))}
            </select>
          </label>
          <Button
            className="ml-auto"
            size="sm"
            onClick={() => void send("prepare")}
            disabled={busy}
          >
            {t("prepare")}
          </Button>
        </div>
      ) : null}
      {grant ? (
        <>
          <div className="break-all text-foreground-subtle">
            {grant.vendor} · {grant.region} · {grant.account} / {grant.role}
          </div>
          <div className="break-all font-mono text-ui-caption">{grant.name}</div>
          {grant.state === "attention" && !waiting && grant.identity && grant.vendor ? (
            <ConsoleIdentityCheck
              key={grant.id + "/" + grant.version}
              vendor={grant.vendor}
              identityId={grant.identity}
            />
          ) : null}
          <div className="tabular-nums">
            {t("until", { time: new Date(grant.until).toLocaleString() })}
          </div>
          {grant.changed ? (
            <p role="alert" className="text-destructive">
              {t("changed")}
            </p>
          ) : null}
          {grant.delegated ? (
            <p className="text-foreground-subtle">
              {t("delegated")} · {t("autoScope")}
            </p>
          ) : null}
          {grant.issue && grant.issue !== "login_required" && !grant.pending ? (
            <p className="break-all text-warning">
              {t("issue." + (issues[grant.issue] ?? "other"))}
            </p>
          ) : null}
          {grant.pending && grant.state === "attention" ? (
            <p role="alert">
              {t("deferred")}
              {grant.readbackIssue && issues[grant.readbackIssue] ? (
                <span className="block text-warning">
                  {t("issue." + issues[grant.readbackIssue])}
                </span>
              ) : null}
            </p>
          ) : null}
          <details open={review}>
            <summary className="cursor-pointer font-medium">
              {t("detail")} · {grant.rights.length}
            </summary>
            <ul className="mt-1 max-h-48 divide-y divide-border overflow-y-auto">
              {grant.rights.map(({ action, resource }) => (
                <li
                  key={action + " " + resource}
                  className="break-all py-1 font-mono text-ui-caption"
                >
                  {action}
                  <span className="block text-foreground-subtle">{resource}</span>
                </li>
              ))}
            </ul>
            {grant.baseline ? (
              <div className="my-2 break-all">
                {t("baseline")} · {grant.baseline.map((b) => b.name).join(" / ") || t("none")}
              </div>
            ) : null}
            {grant.syncRequired ? (
              <div className="break-all">
                {t("local")} · {grant.local?.join(" / ") || t("none")}
              </div>
            ) : null}
          </details>
          {review && !expired && !grant.changed ? (
            <div className="space-y-2">
              {!grant.syncRequired && grant.wildcard ? (
                <label className="flex items-start gap-2 text-warning">
                  <Checkbox checked={wildcard} onCheckedChange={(v) => accept(v === true)} />
                  {t("scope")}
                </label>
              ) : null}
              <label className="flex items-start gap-2">
                <Checkbox checked={consent} onCheckedChange={(v) => ack(v === true)} />
                {t(grant.syncRequired ? "alignConfirm" : "check")}
              </label>
              <Button
                size="sm"
                disabled={busy || !consent || (!grant.syncRequired && grant.wildcard && !wildcard)}
                onClick={() => void send(grant.syncRequired ? "align" : "approve")}
              >
                {t(grant.syncRequired ? "align" : "approve")}
              </Button>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {grant.state === "queued" ||
            ["login_required", "session_inactive", "window_inactive", "tab_inactive"].includes(
              grant.issue,
            ) ? (
              <Button size="sm" variant="outline" onClick={() => open(grant.session)}>
                {t("job")}
              </Button>
            ) : null}
            {!waiting &&
            !["login_required", "session_inactive"].includes(grant.issue) &&
            !["permission_ineffective", "authorization_outdated"].includes(grant.issue) &&
            (!review || expired) ? (
              <Button
                disabled={busy}
                variant="outline"
                size="sm"
                onClick={() => void send("recheck")}
              >
                {t("refresh")}
              </Button>
            ) : null}
            {grant.state !== "issued" && !grant.closing ? (
              <Button
                variant="ghost"
                disabled={busy}
                size="sm"
                onClick={() => {
                  if (grant.approved && !confirm) {
                    confirmRevoke(true);
                    return;
                  }
                  void send("revoke");
                }}
              >
                {t(!grant.approved ? "cancel" : confirm ? "confirmRevoke" : "revoke")}
              </Button>
            ) : null}
            {confirm ? (
              <Button variant="ghost" size="sm" onClick={() => confirmRevoke(false)}>
                {t("rollback")}
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  );
}

export interface BasePermissionStatus {
  key: string;
  title: string;
  description?: string;
  satisfied: boolean;
  policy_presets?: string[];
  missing_presets?: string[];
  actions?: string[];
  missing_actions?: string[];
}

export function BasePermissionSummary({ basePermissions }: { basePermissions?: BasePermissionStatus[] }) {
  if (!basePermissions?.length) return null;
  return (
    <div className="rounded-lg border border-border/70 bg-background px-2.5 py-2">
      <div className="text-[11px] font-medium text-foreground">基础默认权限（接管时即赋予）</div>
      <ul className="mt-1.5 grid gap-1">
        {basePermissions.map((base) => (
          <li key={base.key} className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className={base.satisfied ? "inline-flex items-center rounded border border-emerald-500/40 bg-emerald-500/10 px-1 py-px text-[10px] text-emerald-600 dark:text-emerald-400" : "inline-flex items-center rounded border border-amber-500/40 bg-amber-500/10 px-1 py-px text-[10px] text-amber-700 dark:text-amber-400"}>
              {base.satisfied ? "已具备" : "缺失"}
            </span>
            <span className="text-foreground">{base.title}</span>
            {!base.satisfied ? (
              <span className="text-foreground-subtle">
                缺 {[...(base.missing_presets ?? []), ...(base.missing_actions ?? [])].join("、")}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PrunePermissionButton({ vendorId, identityId, onPrompt, onError }: {
  vendorId: string;
  identityId: string;
  onPrompt: (prompt: string, vendorId: string) => void;
  onError: (message: string) => void;
}) {
  return (
    <Button
      size="sm"
      variant="outline"
      className="h-7 cursor-pointer gap-1"
      onClick={() => {
        void bridge<{ prompt: string }>(
          `/api/cloud/vendors/${vendorId}/identities/${encodeURIComponent(identityId)}/prune-prompt`,
        )
          .then((payload) => onPrompt(payload.prompt, vendorId))
          .catch((cause) => onError(errorText(cause)));
      }}
    >
      <ShieldMinus className="size-3" />
      精简权限
    </Button>
  );
}
