import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import {
  CheckCircle2,
  Loader2,
  Radar,
  RefreshCw,
  Server,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { MachineDiagnosis } from "./MachineDiagnosis.js";
import { bridge, BridgeRequestError, bridgeText, errorText, formatTime } from "./bridge.js";
import {
  inventoryOf,
  readReport,
  sshBadge,
  type MachineBadge,
  type MachineList,
  type MachineTarget,
  type ProbeReport,
} from "./machineStatus.js";
import {
  CollapsibleSection,
  EmptyAsk,
  FactSheet,
  MetricStrip,
  PageHeader,
  Section,
  StatusPill,
} from "./workbench/cards.js";

interface Feedback {
  pending?: "probe" | "remove";
  report?: ProbeReport;
  error?: string;
}
interface Row {
  machine: MachineTarget;
  inventory: ReturnType<typeof inventoryOf>;
  badge: MachineBadge;
  result?: Feedback;
}

function badgeFor(
  machine: MachineTarget,
  inventory: Row["inventory"],
  result: Feedback | undefined,
  failed: boolean,
  now: number,
): MachineBadge {
  if (failed) return { label: "待刷新", tone: "warning" };
  if (!inventory.canProbe) return { label: inventory.label, tone: "warning" };
  if (result?.pending === "probe") return { label: "检查中", tone: "primary" };
  if (result?.error) {
    const sshFailed = result.report?.checks.some((c) => c.name === "ssh" && c.status === "FAIL");
    return sshFailed
      ? { label: "SSH 不可达", tone: "danger" }
      : { label: "待核对", tone: "warning" };
  }
  return sshBadge(machine, now);
}

function Result({ result }: { result: Feedback }): ReactElement | null {
  if (result.pending)
    return (
      <div className="text-ui-sm text-foreground-subtle" role="status">
        {result.pending === "probe" ? "正在检查 SSH 连接…" : "正在移除本地登记…"}
      </div>
    );
  const { report, error } = result;
  if (!error && !report) return null;
  const warning = report?.checks.some((item) => item.status === "WARN");
  const description = error || (warning ? "连接成功，部分检查有提醒" : "SSH 连接成功");
  return (
    <div
      role={error ? "alert" : "status"}
      className={cn(
        "rounded-lg px-3 py-2 text-ui-sm leading-relaxed break-words",
        error
          ? "bg-destructive-surface text-destructive-surface-foreground"
          : warning
            ? "bg-warning-surface text-warning-surface-foreground"
            : "bg-success-surface text-success-surface-foreground",
      )}
    >
      <div className="flex items-start gap-1.5">
        {error || warning ? (
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
        ) : (
          <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
        )}
        <span className="min-w-0">{description}</span>
      </div>
      {report?.checks.length ? (
        <details className="mt-1.5">
          <summary className="cursor-pointer font-medium">检查项（{report.checks.length}）</summary>
          <ul className="mt-1 space-y-1">
            {report.checks.map((check, index) => (
              <li key={check.name + index} className="break-words">
                <span className="font-medium">
                  {check.name} ·{" "}
                  {check.status === "PASS" ? "通过" : check.status === "WARN" ? "提醒" : "失败"}
                </span>
                {check.detail ? <div>{check.detail}</div> : null}
                {check.next_step ? <div>{check.next_step}</div> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function MachineCard({
  row,
  disabled,
  act,
  refresh,
}: {
  row: Row;
  disabled: boolean;
  refresh: () => Promise<void>;
  act: (machine: MachineTarget, action: "probe" | "remove") => void;
}) {
  const { machine, inventory, badge, result } = row;
  const scope = [machine.vendor_id, machine.region].filter(Boolean).join(" / ");
  const name = machine.name || machine.instance_id || machine.host;
  const at = machine.last_probe_at;
  const lastError =
    machine.status === "UNREACHABLE" && inventory.canProbe && !result
      ? bridgeText(machine.last_error)
      : "";
  return (
    <article
      aria-label={name}
      aria-busy={Boolean(result?.pending)}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-card-border bg-card p-4"
    >
      <header className="flex items-start gap-2">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-foreground-subtle">
          <Server className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 break-all text-ui-base font-medium text-foreground">{name}</h3>
            <StatusPill
              tone={badge.tone}
              dot
              className={cn(
                "ml-auto shrink-0 text-ui-xs",
                badge.tone === "success" &&
                  "border-transparent bg-success-surface text-success-surface-foreground",
                badge.tone === "warning" &&
                  "border-transparent bg-warning-surface text-warning-surface-foreground",
                badge.tone === "danger" &&
                  "border-transparent bg-destructive-surface text-destructive-surface-foreground",
              )}
            >
              {badge.label}
            </StatusPill>
          </div>
          <div className="mt-1 break-all font-mono text-ui-caption text-foreground-subtle">
            {machine.host}:{machine.port} · {machine.user} · {machine.auth_kind}
          </div>
        </div>
      </header>
      <FactSheet
        columns={2}
        className="grid-cols-2 gap-x-3"
        rows={[
          {
            label: "实例",
            value: machine.instance_id || "手工登记",
            hint: scope || undefined,
            mono: true,
          },
          {
            label: "规格",
            value:
              machine.facts?.cpu && machine.facts.mem_mb
                ? `${machine.facts.cpu}C / ${machine.facts.mem_mb}MB`
                : "未探测",
            hint: machine.facts?.os,
          },
          {
            label: "归属",
            value: machine.project_id
              ? [machine.project_id, machine.environment_id].filter(Boolean).join(" / ")
              : "未归属",
          },
          { label: "最近探活", value: at && !at.startsWith("0001-") ? formatTime(at) : "尚未探活" },
        ]}
      />
      <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-border pt-3">
        {inventory.canProbe ? (
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => act(machine, "probe")}
            disabled={disabled}
          >
            {result?.pending === "probe" ? (
              <>
                <Loader2 className="size-3.5 motion-safe:animate-spin" />
                探活中…
              </>
            ) : (
              <>
                <Radar className="size-3.5" />
                探活
              </>
            )}
          </Button>
        ) : null}
        <MachineDiagnosis machine={machine} disabled={disabled} refresh={refresh} />
        {inventory.canProbe && machine.instance_id && badge.label !== "待刷新" ? (
          <span className="text-ui-sm text-foreground-subtle">{inventory.label}</span>
        ) : null}
        {!machine.deployment_id ? <Button
          variant="ghost"
          size="sm"
          className="ml-auto gap-1 text-foreground-subtle"
          onClick={() => act(machine, "remove")}
          disabled={disabled}
        >
          <Trash2 className="size-3.5" />
          移除
        </Button> : null}
      </div>
      {inventory.hint ? (
        <p className="text-ui-sm text-foreground-subtle">{inventory.hint}</p>
      ) : null}
      {lastError ? <p className="text-ui-sm text-destructive">{lastError}</p> : null}
      {result && (!result.report?.ok || badge.tone === "success") ? (
        <Result result={result} />
      ) : null}
    </article>
  );
}

export function RexynMachinesPanel(props: { onAsk?: (prompt: string) => void } = {}): ReactElement {
  const [list, setList] = useState<MachineList>({ machines: [] });
  const [feedback, setFeedback] = useState<Record<string, Feedback>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(Date.now);
  const lifetime = useRef({ generation: 0, mounted: false });
  const active = useRef(new Set<string>());

  const refresh = useCallback(async () => {
    const state = lifetime.current;
    if (!state.mounted) return;
    const request = ++state.generation;
    setLoading(true);
    try {
      const payload = await bridge<MachineList>("/api/machines?verify_cloud=1");
      if (request !== state.generation) return;
      if (!Array.isArray(payload?.machines)) throw new Error("机器清单数据不完整，请刷新重试");
      setList(payload);
      setLoadError("");
      setNow(Date.now());
    } catch (cause) {
      if (request === state.generation) setLoadError(errorText(cause));
    } finally {
      if (request === state.generation) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const state = lifetime.current;
    state.mounted = true;
    void refresh();
    // 页面长期停留或系统休眠时，成功标记也必须按最近探活时间失效。这里只更新时间，不自动连接目标。
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick, 5000);
    window.addEventListener("focus", tick);
    return () => {
      state.mounted = false;
      state.generation++;
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [refresh]);

  async function act(machine: MachineTarget, action: "probe" | "remove") {
    const { id } = machine;
    if (active.current.has(id)) return;
    if (
      action === "remove" &&
      !window.confirm(
        `移除 ${machine.name}（${machine.host}）的本地 SSH 登记？\n不会删除云端实例或凭据。`,
      )
    )
      return;
    active.current.add(id);
    setFeedback((old) => ({ ...old, [id]: { pending: action } }));
    setNotice("");
    let result: Feedback = {};
    try {
      if (action === "remove") {
        const payload = await bridge<{ deleted: boolean }>(
          `/api/machines?id=${encodeURIComponent(id)}`,
          "DELETE",
        );
        if (!payload.deleted) throw new Error("登记未移除，请刷新后核对");
        setNotice("已移除本地登记");
      } else {
        const payload = await bridge<{ readiness: unknown }>("/api/machines/probe", "POST", { id });
        const report = readReport(id, payload?.readiness);
        if (!report) throw new Error("探活回执不完整，请刷新核对");
        if (report.ok) result = { report };
        else {
          const failure = report.checks.find((c) => c.status === "FAIL");
          result = {
            report,
            error:
              [failure?.detail, failure?.next_step].filter(Boolean).join(" · ") ||
              "探活未通过，请查看检查项",
          };
        }
      }
    } catch (cause) {
      const report =
        cause instanceof BridgeRequestError ? readReport(id, cause.readiness) : undefined;
      const error =
        cause instanceof BridgeRequestError && cause.status === 0
          ? "未收到 Bridge 回执，请刷新核对"
          : errorText(cause);
      result = { report: report?.ok ? undefined : report, error };
    } finally {
      setFeedback((old) => ({ ...old, [id]: result }));
      active.current.delete(id);
      // SSH 失败也会落盘。原来只有 2xx 才重读，导致失败后仍显示旧的绿色卡片。
      await refresh();
    }
  }

  const groups = new Map<string, Row[]>();
  const review: Row[] = [];
  let count = 0,
    reachable = 0,
    owned = 0;
  for (const machine of list.machines) {
    const inventory = inventoryOf(machine, list.cloud_checks?.[machine.id]);
    const result = feedback[machine.id];
    const badge = badgeFor(machine, inventory, result, Boolean(loadError), now);
    const row = { machine, inventory, result, badge };
    if (inventory.review) {
      review.push(row);
      continue;
    }
    count++;
    if (badge.tone === "success") reachable++;
    if (machine.project_id) owned++;
    const group = machine.vendor_id || "手工接入";
    const rows = groups.get(group) ?? [];
    rows.push(row);
    groups.set(group, rows);
  }
  const cards = (rows: Row[]) => (
    <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,21rem),1fr))]">
      {rows.map((row) => (
        <MachineCard
          key={row.machine.id}
          row={row}
          refresh={async () => {
            setFeedback((old) => ({ ...old, [row.machine.id]: {} }));
            await refresh();
          }}
          act={(m, a) => void act(m, a)}
          disabled={loading || Boolean(loadError) || Boolean(row.result?.pending)}
        />
      ))}
    </div>
  );
  const unknown = Boolean(loadError);
  const failedReview = review.some((r) => r.result?.error);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader
        eyebrow="机器池"
        title="SSH 目标"
        actions={
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5"
            disabled={loading || Object.values(feedback).some((entry) => entry.pending)}
            onClick={() => {
              setFeedback({});
              setNotice("");
              void refresh();
            }}
          >
            <RefreshCw className={cn("size-3.5", loading && "motion-safe:animate-spin")} />
            {loading ? "核对中…" : "刷新"}
          </Button>
        }
      />
      {loadError ? (
        <div
          role="alert"
          className="rounded-lg bg-destructive-surface px-3 py-2 text-ui-sm text-destructive-surface-foreground"
        >
          清单核对失败 · {loadError}
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="text-ui-sm text-foreground">
          {notice}
        </div>
      ) : null}
      {list.machines.length === 0 ? (
        loading ? (
          <p role="status" className="text-ui-sm text-foreground-subtle">
            正在读取机器清单…
          </p>
        ) : !loadError ? (
          <EmptyAsk
            icon={<Server className="size-4" />}
            title="还没有登记的机器"
            description="可在「云账号」接入实例，或让 Agent 接入已有主机。"
            action={
              props.onAsk ? (
                <Button
                  size="sm"
                  onClick={() =>
                    props.onAsk?.("接入一台已有机器，先确认目标、身份与 SSH 登录方式。")
                  }
                >
                  让 Agent 接入
                </Button>
              ) : undefined
            }
          />
        ) : null
      ) : (
        <>
          <MetricStrip
            items={[
              {
                label: "当前目标",
                value: unknown ? "—" : String(count),
                hint: "已核对实例和手工主机",
              },
              {
                label: "SSH 可达",
                value: unknown || !count ? "—" : `${reachable}/${count}`,
                hint: "近 5 分钟探活成功",
              },
              {
                label: "已归属",
                value: unknown || !count ? "—" : `${owned}/${count}`,
                hint: "已关联项目或环境",
              },
              {
                label: "待核对",
                value: unknown ? "—" : String(review.length),
                hint: "未计入当前目标",
              },
            ]}
          />
          {Array.from(groups, ([name, rows]) => (
            <Section
              key={name}
              title={name}
              actions={<span className="text-ui-sm text-foreground-subtle">{rows.length} 台</span>}
            >
              {cards(rows)}
            </Section>
          ))}
          {review.length ? (
            <CollapsibleSection
              key={String(failedReview)}
              title="待核对的本地登记"
              summary={[`${review.length} 台`, ...new Set(review.map((r) => r.inventory.label))]}
              defaultOpen={failedReview}
            >
              {cards(review)}
            </CollapsibleSection>
          ) : null}
        </>
      )}
    </div>
  );
}
