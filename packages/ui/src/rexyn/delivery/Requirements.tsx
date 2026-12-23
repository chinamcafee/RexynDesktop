import { useCallback, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { CalendarDays, Clock3, KeyRound, LoaderCircle, ShieldCheck } from "lucide-react";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogFooter,
} from "@/components/ui/dialog.js";
import { bridge, errorText } from "../bridge.js";
import { DefaultConfigStatusLine } from "../access/defaultConfigProjection.js";
import { ArtifactSourceCardPanel, buildDefaultSourceCard, type ArtifactSourceCardData } from "./ArtifactSourceCardPanel.js";
import { TopologyCostPanel, type TopologyQuoteData } from "./TopologyCostPanel.js";
import { useWorkspaceCursor, type Delivery } from "./useDelivery.js";

type Item = { id: string; label: string };
type Card = {
  id: string;
  session: string;
  name: string;
  stage: string;
  vendor: string;
  digest: string;
  version: number;
  expiresAt: string;
  billing: { hourly: boolean; periodMonths?: number[] };
  identities: Item[];
  ssh: { methods: string[]; localKeys: { id: string; fingerprint: string; algorithm: string }[] };
  sourceCard?: ArtifactSourceCardData;
  topologyQuote?: TopologyQuoteData;
};
const root = "/api/v2/access/workspace/";
const path = root + "requirements";
function useText() {
  const { intl } = useZCodeIntl();
  return useCallback(
    (id: string, v?: Record<string, string | number>) =>
      intl.formatMessage({ id: "rexyn.intake." + id }, v),
    [intl],
  );
}
function cents(value: string) {
  const m = /^([0-9]{1,5})(?:\.([0-9]{1,2}))?$/.exec(value.trim());
  const n = m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : 0;
  return n > 0 && n <= 1000000 ? n : 0;
}

function Choice({
  label,
  id,
  items,
  update,
  disabled,
}: {
  label: string;
  id: string;
  items: Item[];
  update: (value: string) => void;
  disabled?: boolean;
}) {
  const t = useText();
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-ui-sm font-medium">
      {label}
      <select
        className="h-9 min-w-0 rounded-lg border border-border bg-background px-2 text-ui-sm font-normal text-foreground disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-ring"
        value={id}
        onChange={(e) => update(e.target.value)}
        disabled={disabled || !items.length}
      >
        <option value="">{t("pick")}</option>
        {items.map((x) => (
          <option key={x.id} value={x.id}>
            {x.label || x.id}
          </option>
        ))}
      </select>
    </label>
  );
}
function Toggles({
  label,
  value,
  items,
  choose,
}: {
  label: string;
  value: string;
  items: string[];
  choose: (v: string) => void;
}) {
  const t = useText();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-ui-sm font-medium">{label}</legend>
      <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
        {items.map((x) => {
          const Icon =
            x === "POSTPAID"
              ? Clock3
              : x === "PREPAID"
                ? CalendarDays
                : x === "password"
                  ? ShieldCheck
                  : KeyRound;
          return (
            <label
              key={x}
              className={
                "flex min-w-0 cursor-pointer items-center gap-2 rounded-xl border p-3 text-ui-sm transition-colors focus-within:ring-2 focus-within:ring-ring " +
                (value === x
                  ? "border-primary bg-primary/5 text-foreground"
                  : "border-border hover:bg-surface")
              }
            >
              <Icon className="size-4 shrink-0 text-foreground-subtle" aria-hidden />
              <span className="flex-1">{t(x)}</span>
              <input
                type="radio"
                className="size-4 shrink-0 accent-primary"
                name={label}
                checked={value === x}
                onChange={() => choose(x)}
                value={x}
              />
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function Form({
  card,
  onDone,
  writing,
}: {
  card: Card;
  onDone: (id?: string) => void;
  writing: { current: boolean };
}) {
  const t = useText();
  const [billing, bill] = useState(""),
    [period, months] = useState(""),
    [budget, limit] = useState("");
  const [sourceCard, setSourceCard] = useState<ArtifactSourceCardData>(() =>
    card.sourceCard ??
    buildDefaultSourceCard({
      projectId: card.id,
      environmentId: card.stage,
      provider: card.vendor,
      slots: [{ slot: "artifact-primary", purpose: "主应用镜像", capability: "artifact-source", required: true }],
    }),
  );
  const [quoteData, setQuoteData] = useState<TopologyQuoteData | undefined>(card.topologyQuote);
  const [recheckCount, setRecheckCount] = useState(0);
  const sourceReady = !card.sourceCard || sourceCard.confirmed === true;
  const [identityId, pick] = useState(""),
    [region, setRegion] = useState(""),
    [zone, setZone] = useState("");
  const [catalog, list] = useState<{ regions: Item[]; zones: Item[] }>({ regions: [], zones: [] });
  const [sshMethod, method] = useState(""),
    [localKeyId, key] = useState("");
  const [busy, setBusy] = useState(false),
    [loading, load] = useState(false);
  const [failure, fail] = useState(""),
    [round, refresh] = useState(0);
  const [expired, expire] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      writing.current = false;
    };
  }, [writing]);
  const { id, session } = card;
  const periodMonths = Number(period),
    limitCents = cents(budget);
  const hasTerm = billing === "PREPAID";
  const methods = card.ssh.methods.filter(
    (k) =>
      ["local_new", "cloud_new", "password"].includes(k) ||
      (k === "local_existing" && card.ssh.localKeys?.length),
  );
  const ready =
    !busy &&
    !loading &&
    !expired &&
    sourceReady &&
    !!billing &&
    (!hasTerm || !!periodMonths) &&
    !!limitCents &&
    !!identityId &&
    card.identities?.some((item) => item.id === identityId) &&
    !!region &&
    catalog.regions.some((item) => item.id === region) &&
    !!zone &&
    catalog.zones.some((item) => item.id === zone) &&
    methods.includes(sshMethod) &&
    (sshMethod !== "local_existing" || card.ssh.localKeys?.some((item) => item.id === localKeyId));
  useEffect(() => {
    const timer = setTimeout(
      () => expire(true),
      Math.max(0, Date.parse(card.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [card.expiresAt]);
  useEffect(() => {
    if (!identityId) return;
    let live = true;
    load(true);
    fail("");
    const url = path + "?" + new URLSearchParams({ id, session, identityId, region });
    void bridge<{ id: string; options: Item[] }>(url)
      .then((data) => {
        if (!live) return;
        if (data?.id !== id || !Array.isArray(data.options)) throw new Error(t("invalid"));
        list((old) =>
          region ? { ...old, zones: data.options } : { regions: data.options, zones: [] },
        );
      })
      .catch((err) => {
        if (live) fail(errorText(err));
      })
      .finally(() => {
        if (live) load(false);
      });
    return () => {
      live = false;
    };
  }, [identityId, region, round, session, id, t]);
  const submit = async (accept: boolean) => {
    if (!mounted.current || writing.current || (accept && !ready)) return;
    writing.current = true;
    setBusy(true);
    fail("");
    try {
      const x = await bridge<{ state: string; id: string }>(path + "/decide", "POST", {
        id,
        session,
        version: card.version,
        digest: card.digest,
        action: accept ? "accept" : "cancel",
        ...(accept
          ? {
              selection: {
                identityId,
                region,
                zone,
                billing,
                periodMonths,
                limitCents,
                sshMethod,
                localKeyId,
              },
            }
          : {}),
      });
      if (x?.id !== id || x.state !== (accept ? "accepted" : "cancelled"))
        throw new Error(t("invalid"));
      if (mounted.current) onDone(accept ? id : undefined);
    } catch (e) {
      if (mounted.current) fail(errorText(e));
    } finally {
      if (mounted.current) {
        writing.current = false;
        setBusy(false);
      }
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) onDone();
      }}
    >
      <DialogContent
        className="flex max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-xl flex-col gap-4 overflow-hidden p-5"
        showCloseButton={false}
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DefaultConfigStatusLine
          compact
          raw={{
            default_active: false,
            tunnel_active: false,
            available: true,
            revision: "requirements-" + card.version,
            shell: "managed-access",
            managed_access: true,
          }}
        />
        <DialogHeader>
          <DialogTitle>{t("heading")}</DialogTitle>
          <DialogDescription className="break-all">
            {card.name} · {card.stage.toUpperCase()} · {card.vendor}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-4 overflow-y-auto px-1 py-1">
          <ArtifactSourceCardPanel
            card={sourceCard}
            disabled={busy || expired}
            onChange={(next) => {
              setSourceCard(next);
              fail("");
            }}
          />
          <Toggles
            label={t("billing")}
            items={[
              ...(card.billing.hourly ? ["POSTPAID"] : []),
              ...(card.billing.periodMonths?.length ? ["PREPAID"] : []),
            ]}
            value={billing}
            choose={(v) => {
              bill(v);
              months("");
              limit("");
            }}
          />
          {billing ? (
            <div className="space-y-2 rounded-xl bg-surface p-3">
              <div className="grid items-start gap-3 sm:grid-cols-2">
                {hasTerm ? (
                  <Choice
                    label={t("period")}
                    items={(card.billing.periodMonths ?? []).map((n) => ({
                      id: String(n),
                      label: t("months", { n }),
                    }))}
                    id={period}
                    update={(v) => {
                      months(v);
                      limit("");
                    }}
                  />
                ) : null}
                {!hasTerm || period ? (
                  <label className="flex min-w-0 flex-col gap-1.5 text-ui-sm font-medium">
                    {t(hasTerm ? "month" : "hour")}
                    <Input
                      value={budget}
                      className="h-9 bg-background tabular-nums"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="0.00"
                      aria-invalid={!!budget && !limitCents}
                      onChange={(e) => limit(e.target.value)}
                    />
                  </label>
                ) : null}
              </div>
              <p
                className={
                  "text-ui-caption " +
                  (budget && !limitCents ? "text-destructive" : "text-foreground-subtle")
                }
              >
                {hasTerm && limitCents
                  ? t("total", { amount: ((limitCents * periodMonths) / 100).toFixed(2) })
                  : t("limit")}
              </p>
            </div>
          ) : null}
          <Choice
            label={t("identity")}
            items={card.identities ?? []}
            id={identityId}
            update={(v) => {
              pick(v);
              setZone("");
              setRegion("");
              list({ regions: [], zones: [] });
              load(false);
            }}
          />
          {card.identities?.length ? (
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <Choice
                label={t("region")}
                id={region}
                items={catalog.regions}
                update={(v) => {
                  setRegion(v);
                  setZone("");
                  list((old) => ({ ...old, zones: [] }));
                }}
              />
              <Choice label={t("zone")} id={zone} items={catalog.zones} update={setZone} />
            </div>
          ) : (
            <p role="alert">{t("noIdentity")}</p>
          )}
          {loading ? (
            <p role="status" className="text-ui-caption text-foreground-subtle">
              {t("loading")}
            </p>
          ) : null}
          <Toggles
            label={t("ssh")}
            items={methods}
            value={sshMethod}
            choose={(v) => {
              method(v);
              key("");
            }}
          />
          {sshMethod === "local_existing" ? (
            <Choice
              label={t("key")}
              items={card.ssh.localKeys.map((k) => ({
                id: k.id,
                label: k.algorithm + " · " + k.fingerprint,
              }))}
              id={localKeyId}
              update={key}
            />
          ) : null}
          {quoteData ? (
            <TopologyCostPanel
              data={quoteData}
              disabled={busy || expired}
              onSshChange={(method) => setQuoteData((old) => (old ? { ...old, sshMethod: method } : old))}
              onBillingChange={(billing) => setQuoteData((old) => (old ? { ...old, billing } : old))}
              onRecheck={() => {
                setRecheckCount((n) => n + 1);
                setQuoteData((old) =>
                  old
                    ? {
                        ...old,
                        stale: false,
                        staleReason: undefined,
                        quoteRevision: old.quoteRevision + 1,
                      }
                    : old,
                );
              }}
            />
          ) : null}
          <p className="text-ui-caption text-foreground-subtle">{t("note")}</p>
        </div>
        {expired ? (
          <p role="alert" className="text-ui-sm text-destructive">
            {t("expired")}
          </p>
        ) : null}
        {failure ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 text-ui-sm text-destructive"
          >
            <span>{failure}</span>
            <Button size="sm" variant="outline" onClick={() => refresh((x) => x + 1)}>
              {t("retry")}
            </Button>
          </div>
        ) : null}
        <DialogFooter className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void submit(false)} disabled={busy}>
            {t("cancel")}
          </Button>
          <Button onClick={() => void submit(true)} disabled={!ready}>
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : null}
            {t("confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// The workbench owns completion when it requested the card. Session
// polling must not display a second form above the same signed decision.
const useExplicitChoice = create<{ id: string }>(() => ({ id: "" }));
export function RequirementsInbox({
  session,
  id,
  onDone,
}: {
  session?: string;
  id?: string;
  onDone?: (id?: string, issue?: string) => void;
}) {
  const t = useText();
  const writing = useRef(false);
  const completed = useRef("");
  const complete = useRef(onDone);
  useEffect(() => {
    complete.current = onDone;
  }, [onDone]);
  const explicit = useExplicitChoice((v) => v.id);
  useEffect(() => {
    if (!id) return;
    useExplicitChoice.setState({ id });
    return () => {
      if (useExplicitChoice.getState().id === id) useExplicitChoice.setState({ id: "" });
    };
  }, [id]);
  const [card, set] = useState<Card>();
  const [issue, fail] = useState("");
  const cursor = useWorkspaceCursor();
  // 只有切换目标才丢弃表单。其它任务更新时重新核对服务端版本，保留当前草稿。
  useEffect(() => {
    set(undefined);
    fail("");
  }, [session, id]);
  useEffect(() => {
    if (!session && !id) return;
    let live = true,
      timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        if (writing.current) return;
        const row = await bridge<Card & { state: string }>(
          path +
            "?" +
            new URLSearchParams({ ...(session ? { session } : {}), ...(id ? { id } : {}) }),
        );
        if (!live || writing.current) return;
        if (
          row?.state === "waiting" &&
          row.id !== completed.current &&
          row.id &&
          row.billing &&
          Array.isArray(row.ssh?.methods) &&
          (!session || row.session === session) &&
          (!id || row.id === id)
        ) {
          set(row);
          fail("");
        } else {
          set(undefined);
          // 另一窗口关闭、退役切换或过期都可能让卡片消失。只解除等待，不能据此直接发起交付。
          if (id) {
            live = false;
            complete.current?.(undefined, t("changed"));
          }
        }
      } catch (e) {
        if (live && id && !writing.current) {
          live = false;
          set(undefined);
          const message = errorText(e);
          fail(message);
          complete.current?.(undefined, message);
        }
      } finally {
        if (live) timer = setTimeout(() => void poll(), 2500);
      }
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [session, id, t, cursor]);
  if (!id && explicit) return null;
  if (!card || (session && card.session !== session) || (id && card.id !== id))
    return issue ? <p role="alert">{issue}</p> : null;
  return (
    <Form
      key={JSON.stringify([card.id, card.session, card.version, card.digest])}
      writing={writing}
      card={card}
      onDone={(x) => {
        completed.current = card.id;
        set(undefined);
        onDone?.(x);
      }}
    />
  );
}

export async function draftDelivery(projectId: string, environmentId: string) {
  const query = new URLSearchParams({ projectId, environmentId });
  const v = await bridge<{
    action: string;
    structuredIntake?: boolean;
    sourceDeploymentId: string;
  }>("/api/v2/workspace/delivery-preflight?" + query);
  if (!v?.structuredIntake || v.action !== "plan_new") return;
  if (!v.sourceDeploymentId) throw new Error("requirements_changed");
  const result = await bridge<{ id: string; state: string }>(path, "POST", {
    projectId,
    environmentId,
    deploymentId: v.sourceDeploymentId,
  });
  if (!result.id || !["accepted", "waiting"].includes(result.state))
    throw new Error("requirements_changed");
  return { ...result, sourceDeploymentId: v.sourceDeploymentId };
}
export type IntakePlan = {
  projectId: string;
  environmentId: string;
  sourceDeploymentId: string;
  requirementsId: string;
  mode: string;
  application: string;
};
export async function submitIntake(target: IntakePlan) {
  const { projectId, environmentId, sourceDeploymentId, requirementsId, mode, application } =
    target;
  const result = await bridge<Delivery>(root + "deliveries", "POST", {
    projectId,
    environmentId,
    sourceDeploymentId,
    requirementsId,
    mode,
    application,
  });
  const intent = result?.job?.intent;
  if (
    !result?.job?.id ||
    !intent ||
    intent.sourceDeploymentId !== sourceDeploymentId ||
    intent.projectId !== projectId ||
    intent.environmentId !== environmentId ||
    intent.mode !== mode ||
    intent.application !== application ||
    intent.requirementsId !== requirementsId
  )
    throw new Error("delivery_missing");
  return result.job.id;
}
