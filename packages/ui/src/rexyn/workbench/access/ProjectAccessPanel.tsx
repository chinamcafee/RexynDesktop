import { DefaultConfigStatusLine } from "@/rexyn/access/defaultConfigProjection.js";
import { AccessDirectory, AccessFilters } from "./AccessDirectory.js";
import { AccessPreview } from "./AccessPreview.js";
import { AccessHistory } from "./AccessHistory.js";
import { AccessControlPanel } from "./AccessControlPanel.js";
import { AccessBindingsPanel } from "./AccessBindingsPanel.js";
import {
  AccessTunnelsPanel,
  type TunnelBatchPreviewData,
  type TunnelBatchResultData,
  type TunnelBatchStopData,
} from "./AccessTunnelsPanel.js";
import { Fact, type Confirm, label, time, moveAccessFocus } from "./accessPresentation.js";
import { useRef, useState } from "react";
import { CheckCircle2, History, Link2, Loader2, Network, Plug, RefreshCw, Server, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog.js";
import { cn } from "@/components/lib/utils.js";
import { useRexynAccess, problem } from "@/rexyn/access/useRexynAccess.js";
import type { AccessFocus, Candidate, Lease, Preview } from "@/rexyn/access/rexynAccessStore.js";
import { StatusPill } from "../cards.js";

type Env = { id: string; name: string; projectId?: string };
type Props = {
  projectId: string;
  environments: Env[];
  focus?: AccessFocus;
  onStartAccessVibe?: import("@/rexyn/access/rexynAccessStore.js").StartAccessVibe;
};
export function ProjectAccessPanel({ projectId, environments, focus, onStartAccessVibe }: Props) {
  const [chosen, setChosen] = useState("");
  const scoped = environments.filter((x) => !x.projectId || x.projectId === projectId);
  const options = scoped.map((env) =>
    scoped.some((v) => v.id !== env.id && v.name === env.name) ? { ...env, name: env.name + " · " + env.id } : env,
  );
  const id = chosen || focus?.environmentId || (options.length === 1 ? options[0]?.id : undefined);
  const env = options.find((x) => x.id === id);
  return (
    <section aria-label="项目访问" className="space-y-3 text-ui-base">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 inline-flex items-center gap-1.5 text-ui-sm text-foreground-subtle">
          <Network size={15} />
          选择环境
        </span>
        {options.map((v) => (
          <Button
            key={v.id}
            className="h-auto max-w-full whitespace-normal break-all"
            size="sm"
            variant={env?.id === v.id ? "default" : "outline"}
            aria-pressed={env?.id === v.id}
            onClick={() => setChosen(v.id)}
          >
            {v.name}
          </Button>
        ))}
      </div>
      {env ? (
        <AccessWorkspace
          key={projectId + "/" + env.id}
          project={projectId}
          env={env}
          focus={env.id === focus?.environmentId ? focus : undefined}
          onStartAccessVibe={onStartAccessVibe}
        />
      ) : (
        <Empty text={options.length ? "请选择要访问的环境" : "当前项目暂无可用环境"} />
      )}
    </section>
  );
}
function Empty({ text }: { text: string }) {
  return (
    <div className="flex min-h-44 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border text-ui-base text-foreground-subtle">
      <Network size={22} />
      {text}
    </div>
  );
}

function AccessWorkspace({
  project,
  env,
  focus,
  onStartAccessVibe,
}: {
  project: string;
  env: Env;
  focus?: AccessFocus;
  onStartAccessVibe?: Props["onStartAccessVibe"];
}) {
  const { snapshot, error, loading, busy, change, run, refresh } = useRexynAccess(project, env.id);
  const [view, select] = useState(focus?.showHistory ? "记录" : "服务");
  const [picked, pick] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [confirm, setConfirm] = useState<Confirm>();
  const [listOnly, setListOnly] = useState(false);
  const [fixed, setFixed] = useState(false);
  const focusAfterClose = useRef<HTMLElement | null>(null);
  const cancelAction = useRef<HTMLButtonElement | null>(null);
  const listButton = useRef<HTMLButtonElement | null>(null);
  const [historySeed, resetHistory] = useState(0);
  const [feedback, setFeedback] = useState<{ text: string; bindingId?: string }>({ text: "" });
  const tell = (text: string, bindingId?: string) => setFeedback({ text, bindingId });
  const [purpose, setPurpose] = useState("inspect");
  const [ttl, setTTL] = useState(900);
  const [closeLease, setClose] = useState("");
  const [filter, setFilter] = useState("全部");
  const [stage, setStage] = useState("");
  const [usage, setUsage] = useState("");
  const [limit, setLimit] = useState(20);
  const [renew, setRenew] = useState<Lease>();
  if (!snapshot)
    return (
      <div role="status" className="flex items-center gap-2 rounded-lg border border-border p-5 text-ui-sm">
        {loading ? (
          <>
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
            读取服务…
          </>
        ) : (
          <>
            {error}
            <Button variant="outline" size="sm" onClick={() => void refresh()}>
              重试
            </Button>
          </>
        )}
      </div>
    );
  const data = snapshot;
  const readOnly = data.suspended || data.draining;
  const notice = !feedback.bindingId || data.leases.some((l) => l.bindings?.[feedback.bindingId!]) ? feedback.text : "";
  const superseded =
    !!confirm?.impact &&
    !data.leases.some(
      (l) =>
        l.leaseId === confirm.impact?.id &&
        l.version === confirm.impact.version &&
        l.generation === confirm.impact.generation,
    );
  const items = [...data.entries, ...data.candidates.filter((c) => !data.entries.some((e) => e.id === c.id))];
  const active = data.leases.filter((l) => l.state !== "cleanup_pending");
  const pending = data.leases.filter((l) => l.state === "cleanup_pending" || l.cleanup?.clients === "unknown");
  const plans = data.plans.filter((p) => Date.parse(p.expiresAt) > Date.now());
  const initial =
    focus?.entryId ?? (focus?.resourceId ? items.find((x) => x.resourceId === focus.resourceId)?.id : undefined);
  const byEntry = new Map<string, Lease[]>();
  for (const lease of data.leases) {
    const linked = byEntry.get(lease.entryId) ?? [];
    linked.push(lease);
    byEntry.set(lease.entryId, linked);
  }
  const candidates = items.filter(
    (v) =>
      v.status !== "retired" &&
      (view !== "使用中" || byEntry.has(v.id)) &&
      (!usage || byEntry.get(v.id)?.some((l) => l.purpose === usage)) &&
      (!stage ||
        (stage === "candidate"
          ? !v.status
          : stage === "active"
            ? active.some((l) => l.entryId === v.id)
            : stage === "cleanup"
              ? pending.some((l) => l.entryId === v.id)
              : v.status === stage)) &&
      (filter === "全部" || (filter === "待核对" ? v.missing || v.status === "stale" : filter === v.protocol)),
  );
  const selectedPosition = candidates.findIndex((v) => v.id === (picked || initial));
  const visible = candidates.slice(0, Math.max(limit, selectedPosition + 1));
  const clearFilters = () => {
    setUsage("");
    setStage("");
    setFilter("全部");
    setLimit(20);
  };
  const entry = candidates.find((v) => v.id === (picked || initial)) ?? (!picked && !focus ? candidates[0] : undefined);
  const plan = plans.find(
    (p) =>
      p.id === entry?.id &&
      (picked ||
        ((!focus?.approvalId || focus.approvalId === p.approvalId) &&
          (!focus?.previewId || focus.previewId === p.previewId))),
  );
  const current =
    plan ??
    (preview?.id === entry?.id &&
    preview?.sourceRevision === entry?.sourceRevision &&
    Date.parse(preview?.expiresAt ?? "") > Date.now()
      ? preview
      : undefined);
  const targetFacts = data.candidates.find((v) => v.id === entry?.id)?.facts ?? entry?.facts;
  const narrowDetail = !!entry && !listOnly;
  const execute = (fn: () => Promise<void>) => {
    tell("");
    void run(fn);
  };
  const choose = (id: string) => {
    pick(id);
    setListOnly(!id);
    setFixed(false);
    setPreview(undefined);
    setRenew(undefined);
    setClose("");
    tell("");
    setPurpose("inspect");
    setTTL(900);
  };
  const review = (c: Confirm) => {
    focusAfterClose.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setConfirm(c);
  };
  const tabs = [
    ["服务", items.filter((i) => i.status !== "retired").length, Server],
    ["使用中", active.length, Link2],
    ["记录", data.eventWatermark, History],
  ] as const;
  async function prepare(e: Candidate, renewal?: Lease) {
    const pre = await change<Preview>("previews", {
      entryId: e.id,
      expectedRevision: e.revision,
      purpose: renewal?.purpose ?? purpose,
      ttlSeconds: ttl,
      ...(e.preferredPort > 0 && fixed && !renewal ? { portPolicy: { mode: "fixed", preferred: e.preferredPort } } : {}),
    });
    setRenew(renewal);
    setPreview(pre);
  }
  async function submit(p: Preview) {
    const v = await change<Preview>(p.networkChange ? "network-plans" : "access-plans", {
      previewId: p.previewId,
      expectedRevision: p.revision,
    });
    setPreview(v);
  }
  async function decide(p: Preview, ok: boolean) {
    const spec = { previewId: p.previewId, expectedRevision: p.revision };
    const outcome = p.grantRef
      ? p
      : await change<Preview>("decisions", {
          ...spec,
          confirm: true,
          grantRef: p.approvalId,
          action: ok ? "approve" : "reject",
        });
    if (ok) {
      const renewal = renew && renew.entryId === p.id && !p.networkChange;
      await change(renewal ? "leases/" + renew.leaseId + "/renew" : "leases", {
        ...spec,
        grantRef: outcome.grantRef,
        ...(renewal ? { generation: renew.generation, expectedVersion: renew.version } : {}),
      });
    }
    if (!ok) tell("已拒绝本次访问申请");
    if (p.networkChange && ok) tell("临时规则已核验 · 请重新预检访问");
    setPreview(undefined);
    setRenew(undefined);
  }
  const failure = entry && data.failures?.[entry.id]?.reason;
  const failed = Boolean(
    error ||
    (!notice &&
      failure &&
      failure !== "closed_by_operator" &&
      !current &&
      !data.leases.some((l) => l.entryId === entry?.id)),
  );
  const alertText =
    error ||
    notice ||
    (failure && failure !== "closed_by_operator" && !current && !data.leases.some((l) => l.entryId === entry?.id)
      ? label(failure)
      : "");
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border">
        <nav className="flex flex-wrap gap-2" aria-label="访问视图" onKeyDown={moveAccessFocus}>
          {tabs.map(([title, count, Icon]) => (
            <button
              key={title}
              type="button"
              className={cn(
                "inline-flex min-h-11 items-center gap-2 border-b-2 px-2 text-ui-base font-medium outline-offset-2",
                view === title
                  ? "border-primary text-foreground"
                  : "border-transparent text-foreground-subtle hover:text-foreground",
              )}
              aria-label={title}
              aria-pressed={view === title}
              onClick={() => {
                select(title);
                clearFilters();
                if (title === "记录") resetHistory((n) => n + 1);
              }}
            >
              <Icon size={15} />
              {title}
              <span className="rounded-md bg-surface px-1.5 text-ui-xs tabular-nums">{count}</span>
            </button>
          ))}
        </nav>
        <div className="flex items-center gap-2 pb-1">
          {pending.length > 0 ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                choose(pending[0]!.entryId);
                select("使用中");
                clearFilters();
              }}
            >
              待清理 {pending.length}
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={() => void refresh()} disabled={busy}>
            <RefreshCw size={14} />
            发现服务
          </Button>
        </div>
      </div>
      {data.draining || data.suspended ? (
        <div role="status" className="rounded-lg border border-border px-3 py-2 text-ui-sm">
          {data.suspended ? "设备暂停 · 重新核对中" : "只读维护 · 可查看与清理"}
        </div>
      ) : null}
      {alertText ? (
        <div
          role="status"
          className={cn(
            "flex items-center gap-2 rounded-lg border border-border p-3 text-ui-sm",
            failed ? "text-destructive" : "text-foreground",
          )}
        >
          {failed ? <TriangleAlert size={16} /> : <CheckCircle2 size={16} />}
          {alertText}
        </div>
      ) : null}
      {view !== "记录" ? (
        <DefaultConfigStatusLine
          compact
          raw={{
            default_active: false,
            tunnel_active: active.some((l) => l.purpose === "inspect" && Boolean(l.localPort)),
            available: true,
            revision: "access-" + data.eventWatermark,
            shell: "managed-access",
            managed_access: true,
          }}
        />
      ) : null}
      {view !== "记录" ? (
        <AccessTunnelsPanel
          entries={items}
          leases={data.leases}
          busy={busy}
          disabled={Boolean(data.draining || data.suspended)}
          projectLabel={project}
          onStart={async (entryId, ttlSeconds) => {
            await change("tunnels/start", { entryId, confirm: true, ttlSeconds });
            await refresh();
          }}
          onStop={async (leaseId) => {
            await change("tunnels/stop", { leaseId, confirm: true });
            await refresh();
          }}
          onPreviewBatch={async (entryIds, ttlSeconds) =>
            await change<TunnelBatchPreviewData>("tunnels/preview-all", { entries: entryIds, ttlSeconds })
          }
          onStartBatch={async (previewId, digest) => {
            const result = await change<TunnelBatchResultData>("tunnels/start-all", { previewId, digest, confirm: true });
            await refresh();
            return result;
          }}
          onStopBatch={async (previewId, digest) => {
            const result = await change<TunnelBatchStopData>("tunnels/stop-all", { previewId, digest, confirm: true });
            await refresh();
            return result;
          }}
        />
      ) : null}
      {view === "记录" ? (
        <AccessHistory
          key={historySeed}
          project={project}
          env={env.id}
          operation={historySeed === 0 ? focus?.operationId : undefined}
          watermark={data.eventWatermark}
        />
      ) : (
        <>
          {items.length > 0 ? (
            <AccessFilters
              environment={env.name}
              connections={active.length}
              items={items}
              stage={stage}
              usage={usage}
              filter={filter}
              onUpdate={(field, value) => {
                if (field === "stage") setStage(value);
                else if (field === "usage") setUsage(value);
                else setFilter(value);
                setLimit(20);
                choose("");
              }}
            />
          ) : null}
          {!candidates.length ? (
            <Empty
              text={
                stage || usage || filter !== "全部"
                  ? "没有符合条件的服务"
                  : view === "使用中"
                    ? "暂无使用中的连接"
                    : "未发现服务"
              }
            />
          ) : (
            <div className="@container">
              <div className="grid items-start gap-3 @[760px]:grid-cols-[minmax(0,1.25fr)_minmax(300px,1fr)]">
                <AccessDirectory
                  total={candidates.length}
                  selectedId={entry?.id}
                  byEntry={byEntry}
                  visible={visible}
                  narrowDetail={narrowDetail}
                  more={() => setLimit(visible.length + 20)}
                  onPick={(id, button) => {
                    listButton.current = button;
                    choose(id);
                  }}
                />
                {!entry ? (
                  <Empty text="请选择服务" />
                ) : (
                  <aside
                    className={cn(
                      "min-w-0 space-y-3 rounded-xl border border-border bg-surface p-4",
                      listOnly && "hidden @[760px]:block",
                    )}
                  >
                    <Button
                      size="sm"
                      variant="ghost"
                      className="@[760px]:hidden"
                      onClick={() => {
                        setListOnly(true);
                        requestAnimationFrame(() => listButton.current?.focus());
                      }}
                    >
                      返回服务列表
                    </Button>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="break-all text-ui-lg font-semibold">{entry.name}</h3>
                      <StatusPill className="text-ui-xs">{env.name}</StatusPill>
                    </div>
                    <dl>
                      <Fact name="身份">{entry.identity || "待核验"}</Fact>
                      <Fact name="来源">
                        {{
                          policy: "受信目录",
                          legacy: "部署记录",
                          resource: "项目资源",
                          service: "服务目录",
                        }[entry.source] ?? entry.source}
                      </Fact>
                      <Fact name="通路">
                        {entry.route === "ssh" ? "SSH" : "直连"} · {entry.protocol}
                      </Fact>
                    </dl>
                    {targetFacts?.length ? (
                      <details
                        className="rounded-lg border border-border px-3 py-2 text-ui-sm"
                        open={targetFacts.some((f) => f.conflict) || undefined}
                      >
                        <summary className="cursor-pointer font-medium">核对来源 · {targetFacts.length}</summary>
                        <dl className="mt-2">
                          {targetFacts.map((fact, i) => (
                            <Fact key={fact.field + i} name={fact.field}>
                              {(fact.sources ?? []).join(" · ")}
                              {fact.conflict ? " · 有冲突" : ""}
                              {fact.observedAt ? " · " + time(fact.observedAt) : ""}
                            </Fact>
                          ))}
                        </dl>
                      </details>
                    ) : null}
                    {entry.missing ? (
                      <p role="status" className="text-ui-sm text-foreground-subtle">
                        {problem(entry.missing)}
                      </p>
                    ) : null}
                    <fieldset disabled={busy} className="space-y-3 disabled:opacity-70">
                      {!entry.status && !entry.missing ? (
                        <Button
                          disabled={readOnly}
                          onClick={() =>
                            execute(async () => {
                              await change("entries", {
                                candidateId: entry.id,
                                sourceRevision: entry.sourceRevision,
                              });
                              choose(entry.id);
                            })
                          }
                        >
                          <Plug />
                          登记
                        </Button>
                      ) : null}
                      {entry.status === "stale" ? (
                        <Button
                          disabled={readOnly}
                          variant="outline"
                          onClick={() =>
                            review({
                              title: "重新登记目标？",
                              detail: "将停止旧代连接并使原授权失效。",
                              label: "重新登记",
                              apply: async () => {
                                await change("entries", {
                                  candidateId: entry.id,
                                  sourceRevision: data.candidates.find((c) => c.id === entry.id)?.sourceRevision,
                                  expectedRevision: entry.revision,
                                  confirm: true,
                                });
                              },
                            })
                          }
                        >
                          核对新目标
                        </Button>
                      ) : null}
                      {entry.status === "enabled" && !current && !data.leases.some((l) => l.entryId === entry.id) ? (
                        <>
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              className="rounded-md border border-border bg-background p-2 text-ui-sm"
                              aria-label="访问用途"
                              value={purpose}
                              onChange={(e) => setPurpose(e.target.value)}
                            >
                              <option value="inspect">只读检查</option>
                              <option value="observe">观察</option>
                              {entry.debugEnabled ? <option value="debug">联调</option> : null}
                            </select>
                            <select
                              aria-label="连接时长"
                              className="rounded-md border border-border bg-background p-2 text-ui-sm"
                              value={ttl}
                              onChange={(e) => setTTL(Number(e.target.value))}
                            >
                              {[5, 15, 30, 60].map((m) => (
                                <option value={m * 60} key={m}>
                                  {m} 分钟
                                </option>
                              ))}
                            </select>
                            {entry.preferredPort >= 1024 ? (
                              <select
                                className="rounded-md border border-border bg-background p-2 text-ui-sm"
                                aria-label="端口策略"
                                value={fixed ? "fixed" : "prefer"}
                                onChange={(e) => setFixed(e.target.value === "fixed")}
                              >
                                <option value="prefer">自动分配</option>
                                <option value="fixed">固定 {entry.preferredPort}</option>
                              </select>
                            ) : null}
                            <Button
                              disabled={data.draining || data.suspended}
                              onClick={() => execute(() => prepare(entry))}
                            >
                              预检
                            </Button>
                          </div>
                        </>
                      ) : null}
                      {current && !readOnly ? (
                        <AccessPreview
                          current={current}
                          entry={entry}
                          env={env}
                          renew={!!renew}
                          execute={execute}
                          change={change}
                          decide={decide}
                          submit={submit}
                          cancel={() => {
                            setPreview(undefined);
                            setRenew(undefined);
                          }}
                        />
                      ) : null}
                      <AccessBindingsPanel
                        {...{
                          project,
                          env,
                          entry,
                          data,
                          onStartAccessVibe,
                          closeLease,
                          setClose,
                          execute,
                          prepare,
                          review,
                          change,
                          tell,
                        }}
                      />
                      <AccessControlPanel entry={entry} env={env.name} data={data} change={change} review={review} />
                      {entry.status &&
                      !Object.values(data.controls).some((c) => c.entryId === entry.id && c.state !== "managed") ? (
                        <div className="flex flex-wrap items-center gap-1">
                          {entry.status !== "retired" ? (
                            <Button
                              disabled={readOnly}
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                review({
                                  title: entry.status === "disabled" ? "重新启用？" : "停用条目？",
                                  detail: "变更访问状态会关闭关联连接，云资源和原始凭据保留。",
                                  label: "确认",
                                  apply: async () => {
                                    await change(
                                      "entries/" + entry.id,
                                      {
                                        action: entry.status === "disabled" ? "enable" : "disable",
                                        expectedRevision: entry.revision,
                                        confirm: true,
                                      },
                                      "PATCH",
                                    );
                                    setPreview(undefined);
                                  },
                                })
                              }
                            >
                              {entry.status === "disabled" ? "启用" : "停用"}
                            </Button>
                          ) : null}
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive"
                            disabled={readOnly}
                            onClick={() =>
                              review({
                                title: "移除访问条目？",
                                detail: "结束全部关联连接。云资产与原始凭据保留，临时授权按归属回收。",
                                label: "确认移除",
                                apply: async () => {
                                  await change("entries/" + entry.id + "/retire", {
                                    expectedRevision: entry.revision,
                                    confirm: true,
                                  });
                                  choose("");
                                },
                              })
                            }
                          >
                            移除
                          </Button>
                        </div>
                      ) : null}
                    </fieldset>
                  </aside>
                )}
              </div>
            </div>
          )}
        </>
      )}
      <Dialog
        open={!!confirm}
        onOpenChange={(open) => {
          if (!open) setConfirm(undefined);
        }}
      >
        <DialogContent
          className="max-h-[85vh] overflow-auto sm:max-w-md"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            cancelAction.current?.focus();
          }}
          onCloseAutoFocus={(e) => {
            if (focusAfterClose.current?.isConnected) {
              e.preventDefault();
              focusAfterClose.current.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{confirm?.title}</DialogTitle>
            <DialogDescription>
              {superseded ? "使用者或连接版本已变化，请取消后重新核对影响。" : confirm?.detail}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button ref={cancelAction} variant="outline" onClick={() => setConfirm(undefined)}>
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={!confirm || busy || superseded}
              onClick={() => {
                if (confirm && !superseded) {
                  const job = confirm.apply;
                  setConfirm(undefined);
                  execute(job);
                }
              }}
            >
              {confirm?.label}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
