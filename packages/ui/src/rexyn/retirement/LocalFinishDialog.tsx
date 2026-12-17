import { useEffect, useRef, useState } from "react";
import { Archive, CheckCircle2, FileText, LoaderCircle, Trash2 } from "lucide-react";
import { useOptionalPlatform } from "@/hooks/usePlatform.js";
import { useOptionalBaseWorkspaceServices } from "@/hooks/useWorkspaceServices.js";
import { useZCodeSessionStore } from "@/store/zcodeSessionStore.js";
import { clearBrowserRecentVisitsForTask } from "@/store/browserRecentVisitsStore.js";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog.js";
import { useRetirementText } from "./useRetirement.js";
import {
  readFinish,
  finishSession,
  FinishChanged,
  type FinishPlan,
  type SessionPorts,
} from "./localFinish.js";
import { BridgeRequestError, errorText } from "../bridge.js";

type Props = Omit<SessionPorts, "service"> & {
  close: () => void;
  remove: () => void;
  refresh: () => Promise<void>;
};
export function LocalFinishDialog(props: Props) {
  const service = useOptionalBaseWorkspaceServices()?.zcodeTaskService;
  return <FinishContent {...props} service={service} />;
}
export function FinishContent({
  project,
  tasks,
  service,
  refresh,
  close,
  remove,
}: Props & { service?: SessionPorts["service"] }) {
  const t = useRetirementText();
  const platform = useOptionalPlatform();
  const canClearCloudLogin = typeof platform?.clearEmbeddedBrowserData === "function";
  const [round, load] = useState(0),
    [submitting, save] = useState(false);
  const [plan, show] = useState<FinishPlan>();
  const [ask, confirm] = useState(false),
    [checked, ack] = useState(false),
    [clearCloudLogin, ackClearCloudLogin] = useState(false),
    [typed, type] = useState("");
  const [failure, fail] = useState("");
  const writing = useRef(false),
    generation = useRef<symbol | undefined>(undefined);
  const current = useRef(tasks);
  current.current = tasks;
  const forget = useZCodeSessionStore((s) => s.removeTaskState);
  useEffect(() => {
    const id = Symbol();
    generation.current = id;
    confirm(false);
    type("");
    ack(false);
    ackClearCloudLogin(false);
    show(undefined);
    fail("");
    if (!service) fail(t("finish.unavailable"));
    else
      void readFinish({ project, tasks: current.current, service })
        .then((row) => {
          if (generation.current === id) show(row);
        })
        .catch((e) => {
          if (generation.current === id)
            fail(e instanceof BridgeRequestError ? errorText(e) : t("finish.unavailable"));
        });
    return () => {
      generation.current = undefined;
    };
  }, [round, project, service, t]);
  const deleting = plan?.mode === "delete" && !plan.report;
  const label = plan?.report
    ? "recoverAction"
    : deleting
      ? plan.state === "incomplete"
        ? "continue"
        : "delete"
      : "archive";
  const act = async () => {
    if (
      !service ||
      !plan?.mode ||
      !ask ||
      !checked ||
      writing.current ||
      (deleting && typed !== project.name)
    )
      return;
    writing.current = true;
    save(true);
    fail("");
    const id = generation.current;
    const clearLogin = clearCloudLogin;
    try {
      const status = await finishSession({ service, project, tasks: current.current }, plan);
      if (status === "deleted")
        clearBrowserRecentVisitsForTask(plan.address.workspacePath, plan.address.taskId);
      if (status === "archived" || status === "deleted")
        forget(plan.address.workspacePath, plan.address.taskId);
      if ((status === "archived" || status === "deleted") && clearLogin) {
        try {
          await platform?.clearEmbeddedBrowserData?.("all");
        } catch {
          // 会话清理已完成；云登录信息清理失败可在设置里重试。
        }
      }
      await refresh();
      if (id === generation.current) load((n) => n + 1);
    } catch (e) {
      if (id === generation.current) {
        confirm(false);
        ack(false);
        type("");
        fail(
          e instanceof BridgeRequestError
            ? errorText(e)
            : t(e instanceof FinishChanged ? "finish.changed" : "finish.unknown"),
        );
      }
    } finally {
      writing.current = false;
      if (id === generation.current) save(false);
    }
  };
  const Icon = plan?.state === "deleted" ? CheckCircle2 : deleting ? Trash2 : Archive;
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && !writing.current) close();
      }}
    >
      <DialogContent
        className="flex max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-lg flex-col overflow-hidden sm:p-5"
        showCloseButton={!submitting}
      >
        <DialogHeader className="gap-1 pr-6 text-left">
          <DialogTitle>{t(ask ? "finish.check" : "finish.title")}</DialogTitle>
          <DialogDescription>
            {project.name} · {project.environment.toUpperCase()} · {project.provider}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-3 overflow-y-auto text-ui-sm [overflow-wrap:anywhere]">
          {failure ? (
            <p
              role="alert"
              className="rounded-lg bg-destructive-surface p-3 text-destructive-surface-foreground"
            >
              {failure}
            </p>
          ) : plan ? (
            <>
              <section className="space-y-2 rounded-xl border border-border bg-surface p-3">
                <div className="flex items-center gap-2 font-medium">
                  <Icon className="size-4 shrink-0" aria-hidden />
                  {t("finish." + plan.state)}
                </div>
                {plan.title ? <p>{plan.title}</p> : null}
                <p className="font-mono text-ui-caption text-foreground-subtle">
                  {plan.ticket.session}
                </p>
                {plan.files !== undefined ? (
                  <p>{t("finish.files", { files: plan.files, kept: plan.retained ?? 0 })}</p>
                ) : null}
                <p>{t("finish.others", { n: plan.others })}</p>
                {plan.ticket.sessionVault === "unassigned" ? (
                  <p>{t("finish.transferred")}</p>
                ) : null}
              </section>
              <p className="flex gap-2 text-foreground-subtle">
                <FileText aria-hidden className="size-4 shrink-0" />
                {t("finish.kept")}
              </p>
              {plan.ticket.state === "submitted" ? (
                <p role="status" className="font-medium">
                  {t("finish.pending")}
                </p>
              ) : null}
              {ask ? (
                <>
                  <label className="flex items-start gap-2 rounded-lg border border-border p-3">
                    <input
                      type="checkbox"
                      className="mt-0.5 shrink-0"
                      disabled={submitting}
                      checked={checked}
                      onChange={(e) => ack(e.target.checked)}
                    />
                    {t(
                      plan.report ? "finish.report" : deleting ? "finish.permanent" : "finish.hide",
                    )}
                  </label>
                  {canClearCloudLogin && !plan.report ? (
                    <label className="flex items-start gap-2 rounded-lg border border-border p-3">
                      <input
                        type="checkbox"
                        className="mt-0.5 shrink-0"
                        disabled={submitting}
                        checked={clearCloudLogin}
                        onChange={(e) => ackClearCloudLogin(e.target.checked)}
                      />
                      {t("finish.clearCloudLogin")}
                    </label>
                  ) : null}
                  {deleting ? (
                    <label className="block space-y-1.5">
                      <span>{t("finish.type", { name: project.name })}</span>
                      <Input
                        disabled={submitting}
                        autoComplete="off"
                        value={typed}
                        onChange={(e) => type(e.target.value)}
                      />
                    </label>
                  ) : null}
                </>
              ) : null}
            </>
          ) : (
            <p role="status" className="flex items-center gap-2">
              <LoaderCircle className="size-4 animate-spin" />
              {t("load")}
            </p>
          )}
        </div>
        <DialogFooter className="shrink-0 flex-wrap gap-2">
          <Button
            variant="ghost"
            disabled={submitting}
            onClick={() => {
              if (ask) {
                confirm(false);
                ack(false);
                type("");
              } else close();
            }}
          >
            {t(ask ? "back" : "finish.close")}
          </Button>
          {failure ? (
            <Button variant="outline" onClick={() => load((n) => n + 1)}>
              {t("finish.reload")}
            </Button>
          ) : plan && ask ? (
            <Button
              variant={deleting ? "destructive" : "default"}
              disabled={submitting || !checked || (deleting && typed !== project.name)}
              onClick={() => void act()}
            >
              {t(submitting ? "saving" : "finish." + label)}
            </Button>
          ) : plan ? (
            <>
              {plan.mode ? (
                <Button variant="outline" onClick={() => confirm(true)}>
                  {t("finish." + label)}
                </Button>
              ) : null}
              {!plan.mode && plan.state !== "deleted" ? (
                <Button variant="outline" onClick={() => load((n) => n + 1)}>
                  {t("finish.reload")}
                </Button>
              ) : null}
              {plan.ticket.state !== "submitted" ? (
                <Button onClick={remove}>{t("finish.registration")}</Button>
              ) : null}
            </>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
