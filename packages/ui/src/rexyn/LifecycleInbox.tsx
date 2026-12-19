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
import { focusDelivery, workspaceChanged } from "./delivery/useDelivery.js";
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
  closing?: boolean;
  remaining?: number;
  releases?: number;
  amountMinor?: number;
  currency?: string;
  hours?: number;
  months?: number;
  nextAction: {
    kind: string;
    class?: "wait" | "agent_task" | "human_gate" | "terminal";
    actor: string;
    taskId: string;
    version: number;
    reason?: string;
    waitSeconds?: number;
    terminal?: boolean;
    agentTaskId?: string;
    agentTaskVersion?: number;
  };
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
    p.nextAction.actor,
    p.nextAction.reason,
    p.requestId,
    p.job,
    p.jobDigest,
    p.jobVersion,
    p.trigger,
    p.closing,
  ].join("/");
}
function actionable(p: Pending) {
  // 旧版把 wait_console 翻译成“打开控制台”。自动盘点、回读和执行中没有用户要确认的内容。
  return (
    (p.kind === "cleanup" || p.nextAction.actor !== "none") &&
    p.nextAction.actor !== "desktop" &&
    p.nextAction.class !== "wait" &&
    p.nextAction.class !== "agent_task" &&
    p.nextAction.class !== "terminal" &&
    !["wait_console", "wait_page", "wait_delivery", "wait_retirement"].includes(p.nextAction.kind)
  );
}
function titleOf(p: Pending) {
  const { reason, kind } = p.nextAction;
  if (reason === "expired" && (kind === "review_authority" || p.kind === "authority"))
    return "grantExpired";
  if (reason === "authorization_outdated") return "outdated";
  if (reason === "principal_changed") return "mismatch";
  if (reason === "account_changed") return "accountChanged";
  if (reason === "sdk_unavailable" || reason === "credential_unavailable") return "directory";
  switch (kind) {
    case "verify_identity":
      return "login";
    case "focus_console":
      return reason === "tab_inactive"
        ? "tab"
        : reason === "session_inactive"
          ? "returnSession"
          : "focus";
    case "open_console":
      return reason === "window_inactive"
        ? "focus"
        : reason === "panel_unavailable"
          ? "restorePanel"
          : "console";
    case "verify_operator":
      return reason === "operator_changed" ? "operatorChanged" : "operator";
    case "verify_role":
      return reason === "role_mismatch" ? "roleMismatch" : "role";
    case "check_permission":
      return "readDenied";
    case "check_page":
      return "pageTimeout";
    case "verify_account":
      return p.nextAction.reason === "role_unverified" ? "role" : "account";
    case "approve_authority":
      return "approveGrant";
    case "authority_ready":
      return "resumeGrant";
  }
  if (p.kind === "purchase" || p.kind === "requirements" || p.kind === "cleanup") return p.kind;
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
  const latest = useRef("");
  const disconnected = useCallback((e: unknown) => {
    // 断联时不能沿用此前的确认入口。恢复连接后重新读取完整待办。
    setItems([]);
    show(undefined);
    fail("");
    workspaceChanged("");
    latest.current = "";
    setOffline(errorText(e));
  }, []);
  const list = useCallback(
    async (after = "") => {
      const data = await bridge<{ items?: Pending[]; cursor?: string }>(
        after ? url + "?after=" + after + "&waitSeconds=8" : url,
      );
      if (
        !Array.isArray(data?.items) ||
        data.items.some(
          (p) => !p?.name || !p.nextAction?.taskId || !Number.isSafeInteger(p.nextAction.version),
        )
      )
        throw new Error(t("unavailable"));
      const cursor =
        typeof data.cursor === "string" && /^[a-f0-9]{64}$/.test(data.cursor) ? data.cursor : "";
      return { items: data.items.filter(actionable), cursor };
    },
    [t],
  );
  const apply = useCallback((snapshot: Awaited<ReturnType<typeof list>>) => {
    if (latest.current !== snapshot.cursor) fail("");
    latest.current = snapshot.cursor;
    setItems(snapshot.items);
    setOffline("");
    workspaceChanged(snapshot.cursor);
    show((current) =>
      current && snapshot.items.some((p) => keyOf(p) === keyOf(current)) ? current : undefined,
    );
  }, []);
  const reload = useCallback(
    async (after = "") => {
      if (working.current || !window.rexyn) return;
      const n = Symbol();
      seq.current = n;
      try {
        const snapshot = await list(after);
        if (n !== seq.current) return null;
        apply(snapshot);
        return snapshot.cursor;
      } catch (e) {
        if (n !== seq.current) return null;
        disconnected(e);
      }
    },
    [apply, list, disconnected],
  );
  const scope = JSON.stringify(
    projects.map((p) => [p.id, p.name, p.environment, p.source_session_id]),
  );
  useEffect(() => {
    setItems([]);
    setPending("");
    show(undefined);
    fail("");
    let live = true,
      timer: ReturnType<typeof setTimeout>;
    // 持有一个变化等待。点击、切换项目或焦点回读后，旧请求即使迟到也不能覆盖新快照。
    const poll = async (after = "") => {
      const cursor = await reload(after);
      if (!live) return;
      // 旧等待被焦点或点击抢先完成时，立即从最后一次成功读取的游标继续。
      const wait = working.current
        ? 80
        : cursor === null
          ? 0
          : cursor
            ? 0
            : cursor === ""
              ? 4000
              : 1200;
      timer = setTimeout(() => void poll(cursor ?? latest.current), wait);
    };
    const onFocus = () => {
      if (document.visibilityState === "visible") void reload();
    };
    void poll();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      live = false;
      seq.current = undefined;
      clearTimeout(timer);
      working.current = false;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [reload, scope]);
  const choose = async (original: Pending) => {
    if (working.current) return;
    working.current = true;
    const n = Symbol();
    seq.current = n;
    const key = keyOf(original);
    setPending(key);
    let read = false;
    fail("");
    try {
      const current = await list();
      if (n !== seq.current) return;
      read = true;
      apply(current);
      const matches = current.items.filter((p) => keyOf(p) === key);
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
      } else if (p.kind === "delivery") {
        if (p.session && p.nextAction.kind === "review_authority" && !select(p.session))
          throw new Error(t("session"));
        focusDelivery(p.nextAction.taskId);
      } else if (p.kind === "purchase" && p.requestId) focusPurchase(p.requestId);
      else if (p.kind === "authority") {
        if (!p.job || !p.jobVersion || !p.jobDigest || !p.trigger) throw new Error(t("stale"));
        if (p.session && !select(p.session)) throw new Error(t("session"));
        // 登录和切回只需显示原会话，不能另开弹窗挡住浏览器。收尾时原交付可能已停止。
        if (p.session && ["verify_identity", "focus_console"].includes(p.nextAction.kind)) return;
        if (p.trigger === "delivery" && !p.closing) {
          focusDelivery(p.job);
        } else {
          verified(false);
          show(p);
        }
      } else if ((p.kind === "retirement" || p.kind === "cleanup") && project) retire(project);
      else throw new Error(t("scope"));
    } catch (e) {
      if (n === seq.current) {
        if (read) fail(errorText(e));
        else disconnected(e);
      }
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
