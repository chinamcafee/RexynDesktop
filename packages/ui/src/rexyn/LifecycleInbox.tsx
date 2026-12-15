import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Inbox, LoaderCircle, Clock3, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { AuthorityPanel } from "./AuthorityPanel.js";
import { bridge, errorText } from "./bridge.js";
import { focusDelivery } from "./delivery/useDelivery.js";
import { focusPurchase } from "./RexynPurchaseApproval.js";
import { RequirementsInbox } from "./delivery/Requirements.js";
import type { DeploymentProject } from "./useDeploymentProjects.js";

type Pending = {
  kind: "requirements" | "authority" | "purchase" | "delivery" | "retirement" | "cleanup";
  deploymentId: string;
  projectId: string;
  environmentId: string;
  name: string;
  environment: string;
  session?: string;
  requestId?: string;
  expiresAt?: string;
  job?: string;
  jobDigest?: string;
  jobVersion?: number;
  trigger?: "delivery" | "retirement";
  remaining?: number;
  releases?: number;
  amountMinor?: number;
  currency?: string;
  hours?: number;
  months?: number;
  nextAction: { kind: string; actor: string; taskId: string; version: number };
};
const url = "/api/v2/access/workspace/inbox";
function keyOf(p: Pending) {
  return [
    p.kind,
    p.deploymentId,
    p.projectId,
    p.environmentId,
    p.session,
    p.nextAction.taskId,
    p.nextAction.version,
    p.nextAction.kind,
    p.requestId,
    p.job,
    p.jobDigest,
    p.jobVersion,
  ].join("/");
}
function titleOf(p: Pending) {
  if (p.kind === "authority" && p.nextAction.kind === "wait_console") return "console";
  if (
    p.kind === "purchase" ||
    p.kind === "requirements" ||
    p.kind === "cleanup" ||
    p.kind === "authority"
  )
    return p.kind;
  switch (p.nextAction.kind) {
    case "review_authority":
      return "permission";
    case "review_egress":
    case "verify_egress":
      return "egress";
    case "reconcile_order":
      return "order";
    case "approve_retirement":
      return "sign";
    case "refresh_retirement":
      return "refresh";
    case "pause_delivery":
      return "pause";
    case "review_remaining":
      return "batch";
    case "resume_retirement":
    case "verify_release":
      return "resume";
    case "refresh_refund":
      return "refund";
    case "open_console":
    case "verify_identity":
      return "console";
    default:
      return p.kind;
  }
}

export function LifecycleInbox({
  projects,
  retire,
  select,
}: {
  projects: DeploymentProject[];
  retire: (project: DeploymentProject) => void;
  select: (session: string) => boolean;
}) {
  const { intl, locale } = useZCodeIntl();
  const t = useCallback(
    (k: string, v?: Record<string, string | number>) =>
      intl.formatMessage({ id: "rexyn.inbox." + k }, v),
    [intl],
  );
  const [items, setItems] = useState<Pending[]>([]);
  const [opened, setOpened] = useState(true);
  const [pending, setPending] = useState("");
  const [error, fail] = useState("");
  const [target, show] = useState<Pending>();
  const [ready, verified] = useState(false);
  const [offline, setOffline] = useState("");
  const seq = useRef<symbol | undefined>(undefined),
    working = useRef(false);
  const list = useCallback(async () => {
    const data = await bridge<{ items?: Pending[] }>(url);
    if (
      !Array.isArray(data?.items) ||
      data.items.some(
        (p) => !p?.name || !p.nextAction?.taskId || !Number.isSafeInteger(p.nextAction.version),
      )
    )
      throw new Error(t("unavailable"));
    return data.items;
  }, [t]);
  const reload = useCallback(async () => {
    if (working.current || !window.rexyn) return;
    const n = Symbol();
    seq.current = n;
    try {
      const rows = await list();
      if (n === seq.current) {
        setItems(rows);
        setOffline("");
      }
    } catch (e) {
      if (n === seq.current) setOffline(errorText(e));
    }
  }, [list]);
  const scope = JSON.stringify(
    projects.map((p) => [p.id, p.name, p.environment, p.source_session_id]),
  );
  useEffect(() => {
    setPending("");
    show(undefined);
    fail("");
    let live = true,
      timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await reload();
      if (live) timer = setTimeout(() => void poll(), 4000);
    };
    void poll();
    return () => {
      live = false;
      seq.current = undefined;
      clearTimeout(timer);
      working.current = false;
    };
  }, [reload, scope]);
  const choose = async (original: Pending) => {
    if (working.current) return;
    working.current = true;
    const n = Symbol();
    seq.current = n;
    const key = keyOf(original);
    setPending(key);
    fail("");
    try {
      const current = await list();
      if (n !== seq.current) return;
      setItems(current);
      setOffline("");
      const matches = current.filter((p) => keyOf(p) === key);
      const p = matches[0];
      if (matches.length !== 1 || !p) throw new Error(t("stale"));
      const project = projects.find((x) => x.id === p.deploymentId);
      if (
        p.deploymentId &&
        (!project ||
          project.name !== p.name ||
          project.environment !== p.environment ||
          (p.session && project.source_session_id !== p.session))
      )
        throw new Error(t("scope"));
      if (p.kind === "requirements") {
        if (p.session && !select(p.session)) throw new Error(t("session"));
        if (!p.session) show(p);
      } else if (p.kind === "delivery") focusDelivery(p.nextAction.taskId);
      else if (p.kind === "purchase" && p.requestId) focusPurchase(p.requestId);
      else if (p.kind === "authority") {
        if (!p.job || !p.jobVersion || !p.jobDigest || !p.trigger) throw new Error(t("stale"));
        if (p.session && !select(p.session)) throw new Error(t("session"));
        verified(false);
        show(p);
      } else if ((p.kind === "retirement" || p.kind === "cleanup") && project) retire(project);
      else throw new Error(t("scope"));
    } catch (e) {
      if (n === seq.current) fail(errorText(e));
    } finally {
      if (n === seq.current) {
        working.current = false;
        setPending("");
      }
    }
  };
  if (!items.length && !target && !error && !offline) return null;
  const close = () => {
    show(undefined);
    verified(false);
    void reload();
  };
  return (
    <div
      data-testid="rexyn-inbox"
      className="min-w-0 rounded-xl border border-border bg-surface text-ui-sm"
    >
      <button
        type="button"
        className="flex w-full min-w-0 items-center gap-2 rounded-xl px-3 py-2 text-start hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={opened}
        onClick={() => setOpened(!opened)}
      >
        <Inbox className="size-4 shrink-0" aria-hidden />
        <span className="flex-1 truncate font-medium">{t("title")}</span>
        {items.length > 0 ? (
          <span className="rounded-full bg-warning-surface px-1.5 text-ui-caption tabular-nums text-warning-surface-foreground">
            {items.length}
          </span>
        ) : null}
        {opened ? (
          <ChevronDown className="size-3.5" aria-hidden />
        ) : (
          <ChevronRight className="size-3.5" aria-hidden />
        )}
      </button>
      {opened ? (
        <div className="max-h-64 divide-y divide-border overflow-y-auto px-1.5 pb-1.5">
          {offline || error ? (
            <p role="alert" className="p-1.5 text-destructive [overflow-wrap:anywhere]">
              {error || offline}
              <Button
                size="sm"
                variant="ghost"
                aria-label={t("retry")}
                onClick={() => {
                  fail("");
                  void reload();
                }}
              >
                <RefreshCw className="size-3.5" aria-hidden />
              </Button>
            </p>
          ) : null}
          {items.map((p) => {
            const time = p.expiresAt && Date.parse(p.expiresAt);
            const overdue = !!time && time <= Date.now();
            const price =
              p.amountMinor && Number.isSafeInteger(p.amountMinor)
                ? (p.amountMinor / 100).toFixed(2)
                : undefined;
            return (
              <button
                type="button"
                key={keyOf(p)}
                disabled={!!pending || !!offline}
                onClick={() => void choose(p)}
                className="group flex w-full min-w-0 items-center gap-2 rounded-lg p-1.5 text-start transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60"
              >
                <span className="min-w-0 flex-1 space-y-0.5">
                  <span className="block truncate font-medium">{t(titleOf(p))}</span>
                  <span className="block truncate text-ui-caption text-foreground-subtle">
                    {p.name} · {p.environment.toUpperCase()}
                  </span>
                  {price ? (
                    <span className="block text-ui-caption tabular-nums">
                      {p.currency === "CNY" && locale === "zh-CN"
                        ? t("yuan", { price })
                        : [p.currency, price].join(" ")}{" "}
                      · {t(p.months ? "months" : "hours", { n: p.months || p.hours || 0 })}
                    </span>
                  ) : null}
                  {p.kind === "retirement" && p.remaining ? (
                    <span className="block text-ui-caption text-foreground-subtle">
                      {t("impact", { n: p.remaining, release: p.releases ?? 0 })}
                    </span>
                  ) : null}
                  {time ? (
                    <span
                      className={
                        "flex items-center gap-1 text-ui-caption tabular-nums " +
                        (overdue ? "text-warning-surface-foreground" : "text-foreground-subtle")
                      }
                    >
                      <Clock3 className="size-3 shrink-0" aria-hidden />
                      {overdue
                        ? t("expired")
                        : t("until", {
                            time: new Date(time).toLocaleString(locale, {
                              month: "numeric",
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                              hour12: false,
                            }),
                          })}
                    </span>
                  ) : null}
                </span>
                {pending === keyOf(p) ? (
                  <LoaderCircle className="size-3.5 shrink-0 animate-spin" aria-hidden />
                ) : (
                  <ChevronRight className="size-3.5 shrink-0 text-foreground-subtle" aria-hidden />
                )}
              </button>
            );
          })}
        </div>
      ) : null}
      {target?.kind === "requirements" ? (
        <RequirementsInbox id={target.nextAction.taskId} onDone={close} />
      ) : null}
      {target?.kind === "authority" &&
      target.job &&
      target.jobVersion &&
      target.jobDigest &&
      target.trigger ? (
        <Dialog
          open
          onOpenChange={(value) => {
            if (!value) close();
          }}
        >
          <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{t("authority")}</DialogTitle>
              <DialogDescription>
                {target.name} · {target.environment.toUpperCase()}
              </DialogDescription>
            </DialogHeader>
            <AuthorityPanel
              trigger={target.trigger}
              origin={{
                deploymentId: target.deploymentId,
                projectId: target.projectId,
                environmentId: target.environmentId,
                id: target.job,
                version: target.jobVersion,
                digest: target.jobDigest,
              }}
              onOpen={close}
              onGate={verified}
            />
            {ready ? (
              <Button
                onClick={() => {
                  if (!target.job) return;
                  const project = projects.find(
                    (p) => p.id === target.deploymentId && p.source_session_id === target.session,
                  );
                  close();
                  if (!project) {
                    fail(t("scope"));
                    return;
                  }
                  if (target.trigger === "delivery") focusDelivery(target.job);
                  else retire(project);
                }}
              >
                {t("return")}
              </Button>
            ) : null}
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
