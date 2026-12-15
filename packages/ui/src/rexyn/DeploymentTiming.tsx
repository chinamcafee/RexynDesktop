import { useCallback, useEffect, useState } from "react";
import { ChartNoAxesColumn, ChevronDown, LoaderCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { bridge, errorText } from "./bridge.js";
import { useDeliveryText } from "./delivery/useDelivery.js";

type Scope = { projectId: string; environmentId: string; deploymentId: string };
const types = ["operator", "cloud", "model", "retry", "execution", "unattributed"] as const;
const colors = [
  "bg-amber-500",
  "bg-blue-500",
  "bg-violet-500",
  "bg-orange-600",
  "bg-teal-500",
  "bg-foreground/30",
];
type Bucket = (typeof types)[number];
type Report = {
  totalMs: number;
  nonHumanMs: number;
  unattributedMs: number;
  overlapMs: number;
  intervals: number;
  byKind: Record<Exclude<Bucket, "unattributed">, number>;
  stages: { step: string; durationMs: number }[];
};
function check(v: Report) {
  if (!v || !Array.isArray(v.stages) || !v.byKind) return false;
  const ms = Object.values(v.byKind);
  return (
    [v.totalMs, v.intervals, v.overlapMs, v.nonHumanMs, v.unattributedMs, ...ms].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) &&
    types.every((k) => k === "unattributed" || k in v.byKind) &&
    ms.reduce((a, b) => a + b, v.unattributedMs) === v.totalMs &&
    v.nonHumanMs === v.totalMs - v.byKind.operator &&
    v.stages.every(
      (x) => typeof x?.step === "string" && Number.isSafeInteger(x.durationMs) && x.durationMs > 0,
    ) &&
    v.stages.reduce((a, b) => a + b.durationMs, v.unattributedMs) === v.nonHumanMs
  );
}

export function DeploymentTiming(props: Scope) {
  const key = new URLSearchParams({
    deploymentId: props.deploymentId,
    projectId: props.projectId,
    environmentId: props.environmentId,
  }).toString();
  return props.deploymentId && props.projectId && props.environmentId ? (
    <Content key={key} {...props} query={key} />
  ) : null;
}
function Content({ projectId, environmentId, deploymentId, query }: Scope & { query: string }) {
  const { intl } = useZCodeIntl();
  const text = useDeliveryText();
  const t = useCallback(
    (k: string, params?: Record<string, string | number>) =>
      intl.formatMessage({ id: "rexyn.time." + k }, params),
    [intl],
  );
  const [open, toggle] = useState(false);
  const [report, set] = useState<Report>();
  const [failure, fail] = useState("");
  const [refresh, read] = useState(0);
  useEffect(() => {
    if (!open) return;
    let live = true;
    fail("");
    set(undefined);
    bridge<Scope & { report: Report }>("/api/v2/access/workspace/timings?" + query)
      .then((value) => {
        if (!live) return;
        if (
          value?.deploymentId !== deploymentId ||
          value.environmentId !== environmentId ||
          value.projectId !== projectId ||
          !check(value.report)
        )
          throw new Error(t("invalid"));
        set(value.report);
      })
      .catch((e) => {
        if (live) fail(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [deploymentId, projectId, environmentId, query, open, refresh, t]);
  const duration = (ms: number) => {
    if (ms < 1000) return t("ms", { n: ms });
    if (ms < 60000) return t("seconds", { s: Number((ms / 1000).toFixed(1)) });
    const seconds = Math.floor(ms / 1000),
      m = Math.floor(seconds / 60);
    return m < 60
      ? t("minutes", { m, s: seconds % 60 })
      : t("hours", { h: Math.floor(m / 60), m: m % 60, s: seconds % 60 });
  };
  const step = (key: string) =>
    key.startsWith("dialog.") ||
    ["planning", "release", "retirement", "retirement_preview", "console", "parallel"].includes(key)
      ? t(key)
      : text("step." + key);
  const value = (k: Bucket) =>
    !report ? 0 : k === "unattributed" ? report.unattributedMs : report.byKind[k];
  return (
    <details
      data-testid="deployment-timing"
      className="my-2 min-w-0 rounded-xl border border-border bg-surface text-ui-sm"
      onToggle={(e) => toggle(e.currentTarget.open)}
    >
      <summary className="group flex cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2.5 font-medium focus-visible:ring-2 focus-visible:ring-ring">
        <ChartNoAxesColumn aria-hidden className="size-4" />
        {t("title")}
        <ChevronDown
          className="ml-auto size-4 transition-transform group-open:rotate-180"
          aria-hidden
        />
      </summary>
      <div className="min-w-0 space-y-3 border-t border-border p-3 tabular-nums [overflow-wrap:anywhere]">
        {failure ? (
          <p role="alert" className="text-destructive">
            {failure}
          </p>
        ) : !report ? (
          <p role="status" className="flex items-center gap-2">
            <LoaderCircle className="size-4 animate-spin" />
            {t("loading")}
          </p>
        ) : report.intervals === 0 ? (
          <p className="text-foreground-subtle">{t("empty")}</p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-3">
              {(
                [
                  ["total", report.totalMs],
                  ["nonHuman", report.nonHumanMs],
                ] as const
              ).map(([k, n]) => (
                <div className="min-w-0" key={k}>
                  <dt className="text-ui-caption text-foreground-subtle">{t(k)}</dt>
                  <dd className="mt-1 font-semibold text-ui-base">{duration(n)}</dd>
                </div>
              ))}
            </dl>
            <div className="flex h-2 w-full overflow-hidden rounded-full" aria-hidden>
              {types.map((k, i) => (
                <div
                  key={k}
                  className={colors[i]}
                  style={{ width: (value(k) * 100) / report.totalMs + "%" }}
                />
              ))}
            </div>
            <dl className="grid gap-x-5 gap-y-1.5 [grid-template-columns:repeat(auto-fit,minmax(min(13rem,100%),1fr))]">
              {types.map((k, i) => (
                <div
                  key={k}
                  className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1"
                >
                  <dt className="flex items-center gap-1.5">
                    <span className={"size-2 shrink-0 rounded-full " + colors[i]} />
                    {t(k)}
                  </dt>
                  <dd>{duration(value(k))}</dd>
                </div>
              ))}
            </dl>
            {report.stages.length ? (
              <div className="space-y-1.5 border-t border-border pt-2">
                <h4 className="font-medium">{t("slow")}</h4>
                {report.stages.slice(0, 5).map((x, i) => (
                  <div key={x.step} className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="text-ui-caption text-foreground-subtle">{i + 1}</span>
                    <span>{step(x.step)}</span>
                    <span className="ml-auto">{duration(x.durationMs)}</span>
                  </div>
                ))}
              </div>
            ) : null}
            <p className="text-ui-caption text-foreground-subtle">
              {t("evidence", { n: report.intervals, time: duration(report.overlapMs) })}
            </p>
          </>
        )}
        {report || failure ? (
          <Button variant="outline" size="sm" onClick={() => read((n) => n + 1)}>
            <RefreshCw className="size-3.5" aria-hidden />
            {t("refresh")}
          </Button>
        ) : null}
      </div>
    </details>
  );
}
