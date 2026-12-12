import { AccessBindingsPanel } from "./AccessBindingsPanel.js";
import { Fact, type Confirm, label, time, status, actions } from "./accessPresentation.js";
import { useState } from "react";
import {
  Activity,
  Boxes,
  CheckCircle2,
  ChevronRight,
  Database,
  Globe2,
  History,
  KeyRound,
  Link2,
  Loader2,
  Monitor,
  Network,
  Plug,
  RefreshCw,
  Server,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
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
import type { AccessFocus, AccessSnapshot, Candidate, Lease, Preview } from "@/rexyn/access/rexynAccessStore.js";
import { StatusPill } from "../cards.js";

function icon(protocol: string) {
  if (protocol === "kubernetes") return Boxes;
  if (protocol === "registry") return Server;
  if (protocol === "grafana") return Activity;
  if (["mysql", "postgres", "redis"].includes(protocol)) return Database;
  return Globe2;
}
type Env = { id: string; name: string; projectId?: string };
type Props = {
  projectId: string;
  environments: Env[];
  focus?: AccessFocus;
  onAsk?: (text: string) => void;
};
export function ProjectAccessPanel({ projectId, environments, focus, onAsk }: Props) {
  const [chosen, setChosen] = useState("");
  const options = environments.filter((x) => !x.projectId || x.projectId === projectId);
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
          onAsk={onAsk}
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
  onAsk,
}: {
  project: string;
  env: Env;
  focus?: AccessFocus;
  onAsk?: Props["onAsk"];
}) {
  const { snapshot, error, loading, busy, change, run, refresh } = useRexynAccess(project, env.id);
  const [view, select] = useState("服务");
  const [picked, pick] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [confirm, setConfirm] = useState<Confirm>();
  const [notice, tell] = useState("");
  const [purpose, setPurpose] = useState("inspect");
  const [ttl, setTTL] = useState(900);
  const [allowClose, setClose] = useState(false);
  const [filter, setFilter] = useState("全部");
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
  const items = [...data.entries, ...data.candidates.filter((c) => !data.entries.some((e) => e.id === c.id))];
  const active = data.leases.filter((l) => l.state !== "cleanup_pending");
  const pending = data.leases.filter((l) => l.state === "cleanup_pending");
  const plans = data.plans.filter((p) => Date.parse(p.expiresAt) > Date.now());
  const initial =
    focus?.entryId ?? (focus?.resourceId ? items.find((x) => x.resourceId === focus.resourceId)?.id : undefined);
  const candidates = items.filter(
    (v) =>
      v.status !== "retired" &&
      (view !== "使用中" || data.leases.some((l) => l.entryId === v.id)) &&
      (filter === "全部" || (filter === "待核对" ? v.missing || v.status === "stale" : filter === v.protocol)),
  );
  const entry = candidates.find((v) => v.id === (picked || initial)) ?? (!picked && !focus ? candidates[0] : undefined);
  const plan =
    plans.find(p=>p.id===entry?.id && p.previewId===focus?.previewId) ??
    plans.find((p) => p.id === entry?.id && (!focus?.approvalId || p.approvalId === focus.approvalId)) ??
    plans.find((p) => p.id === entry?.id);
  const current = plan ?? (preview?.id === entry?.id ? preview : undefined);
  const execute = (fn: () => Promise<void>) => {
    tell("");
    void run(fn);
  };
  const choose = (id: string) => {
    pick(id);
    setPreview(undefined);
    setRenew(undefined);
    setClose(false);
    tell("");
    setPurpose("inspect");
    setTTL(900);
  };
  const review = (c: Confirm) => setConfirm(c);
  const tabs = [
    ["服务", items.filter((i) => i.status !== "retired").length, Server],
    ["使用中", active.length, Link2],
    ["记录", data.events.length, History],
  ] as const;
  async function prepare(e: Candidate, renewal?: Lease) {
    const pre = await change<Preview>("previews", {
      entryId: e.id,
      expectedRevision: e.revision,
      purpose: renewal?.purpose ?? purpose,
      ttlSeconds: ttl,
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
        <nav className="flex flex-wrap gap-2" aria-label="访问视图">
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
                setFilter("全部");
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
                setFilter("全部");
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
      {view === "记录" ? (
        <AccessHistory data={data} />
      ) : (
        <>
          {items.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-ui-sm">
              <div className="flex items-center gap-1.5 text-foreground-subtle">
                <ShieldCheck size={15} />
                {env.name} · {active.length} 条活动连接
              </div>
              <select
                aria-label="筛选服务"
                value={filter}
                className="max-w-full rounded-md border border-border bg-background px-2 py-1.5"
                onChange={(e) => {
                  setFilter(e.target.value);
                  choose("");
                }}
              >
                {["全部", "待核对", ...new Set(items.map((v) => v.protocol))].map((k) => (
                  <option value={k} key={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {!candidates.length ? (
            <Empty text={view === "使用中" ? "暂无使用中的连接" : "未发现服务"} />
          ) : (
            <div className="@container">
              <div className="grid items-start gap-3 @[760px]:grid-cols-[minmax(0,1.25fr)_minmax(300px,1fr)]">
                <div className="min-w-0 divide-y divide-border overflow-hidden rounded-xl border border-border">
                  {candidates.map((item) => {
                    const Icon = icon(item.protocol);
                    const linked = data.leases.filter((l) => l.entryId === item.id);
                    const state = linked[0]
                      ? status(linked[0])
                      : item.missing
                        ? "待核对"
                        : item.status
                          ? label(item.status)
                          : "待登记";
                    return (
                      <button
                        type="button"
                        key={item.id}
                        className={cn(
                          "flex w-full items-center gap-3 border-l-2 p-3 text-left transition-colors hover:bg-surface focus-visible:outline-offset-[-3px]",
                          entry?.id === item.id ? "border-l-primary bg-selected" : "border-l-transparent",
                        )}
                        aria-pressed={entry?.id === item.id}
                        onClick={() => choose(item.id)}
                      >
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-foreground-subtle">
                          <Icon size={17} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium" title={item.name}>
                            {item.name}
                          </span>
                          <span className="block truncate text-ui-caption text-foreground-subtle">
                            {item.protocol.toUpperCase()} · {item.route === "ssh" ? "SSH" : "直连"}
                          </span>
                        </span>
                        <StatusPill
                          tone={state === "可用" ? "success" : item.missing || state === "待清理" ? "warning" : "neutral"}
                          className={cn(
                            "text-ui-xs",
                            state === "可用" ? "!text-foreground" : item.missing ? "!text-foreground" : "",
                          )}
                        >
                          {state}
                          {linked.length > 1 ? " × " + linked.length : ""}
                        </StatusPill>
                        <ChevronRight size={14} className="shrink-0 text-foreground-subtle" />
                      </button>
                    );
                  })}
                </div>
                {!entry ? (
                  <Empty text="请选择服务" />
                ) : (
                  <aside className="min-w-0 space-y-3 rounded-xl border border-border bg-surface p-4">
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
                    {entry.missing ? (
                      <p role="status" className="text-ui-sm text-foreground-subtle">
                        {problem(entry.missing)}
                      </p>
                    ) : null}
                    <fieldset disabled={busy} className="space-y-3 disabled:opacity-70">
                      {!entry.status && !entry.missing ? (
                        <Button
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
                              {entry.protocol === "http" ? <option value="debug">联调</option> : null}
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
                            <Button onClick={() => execute(() => prepare(entry))}>预检</Button>
                          </div>
                        </>
                      ) : null}
                      {current ? (
                        <div className="space-y-2 rounded-lg border border-border bg-background p-3">
                          <h4 className="flex items-center gap-2 font-medium">
                            <KeyRound size={15} />
                            {current.approvalId ? (current.grantRef ? "已批准" : "待审批") : "核对访问范围"}
                          </h4>
                          <dl>
                            <Fact name="目标">
                              {current.name} · {env.name}
                            </Fact>
                            <Fact name="用途">
                              {
                                {
                                  inspect: "只读检查",
                                  observe: "观察",
                                  debug: "联调",
                                }[current.scope.purpose]
                              }
                            </Fact>
                            <Fact name="时长">{current.scope.ttlSeconds / 60} 分钟</Fact>
                            {current.scope.sessionId ? (
                              <Fact name="申请会话">{current.scope.sessionId} · 只读检查 · 不可关闭</Fact>
                            ) : null}
                            <Fact name="云端变更">{current.networkChange ? "独立网络方案" : "无"}</Fact>
                            {current.networkChange && current.rule ? (
                              <>
                                <Fact name="云身份">
                                  {current.rule.provider} · {current.rule.identity}
                                </Fact>
                                <Fact name="区域与规则组">
                                  {current.rule.region} · {current.rule.group}
                                </Fact>
                                <Fact name="来源及目标端口">
                                  {current.rule.source}/32 → TCP {current.rule.port}
                                </Fact>
                                <Fact name="回收">独立到期 · 最长 5 分钟</Fact>
                              </>
                            ) : null}
                            <Fact name="审批截止">{time(current.expiresAt)}</Fact>
                          </dl>
                          <div className="flex flex-wrap gap-2">
                            {current.approvalId ? (
                              <>
                                <Button onClick={() => execute(() => decide(current, true))}>
                                  {current.networkChange
                                    ? "批准网络方案"
                                    : renew
                                      ? "批准续期"
                                      : current.grantRef
                                        ? "开启连接"
                                        : "批准并开启"}
                                </Button>
                                {!current.grantRef ? (
                                  <Button variant="outline" onClick={() => execute(() => decide(current, false))}>
                                    拒绝
                                  </Button>
                                ) : null}
                              </>
                            ) : (
                              <>
                                <Button onClick={() => execute(() => submit(current))}>
                                  {current.networkChange ? "查看网络方案" : "提交审批"}
                                </Button>
                                {current.scope.sessionId ? (
                                  <Button
                                    variant="ghost"
                                    onClick={() =>
                                      execute(async () => {
                                        await change("requests/" + current.previewId + "/dismiss", { confirm: true });
                                      })
                                    }
                                  >
                                    拒绝申请
                                  </Button>
                                ) : (
                                  <Button variant="ghost" onClick={() => setPreview(undefined)}>
                                    取消
                                  </Button>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      ) : null}
                      <AccessBindingsPanel
                        {...{
                          project,
                          env,
                          entry,
                          data,
                          onAsk,
                          allowClose,
                          setClose,
                          execute,
                          prepare,
                          review,
                          change,
                          tell,
                        }}
                      />
                      {entry.status === "enabled" ? (
                        <div className="flex flex-wrap gap-1">
                          {Object.values(data.controls ?? {})
                            .filter((c) => c.entryId === entry.id && c.state !== "managed")
                            .map((c) => (
                              <div className="w-full space-y-2" key={c.controlId}>
                                <StatusPill tone="warning">{label(c.state)}</StatusPill>
                                <dl>
                                  <Fact name="原版本">{c.initialRevision.slice(0, 12)}</Fact>
                                  <Fact name="当前版本">{c.currentRevision?.slice(0, 12) ?? "待核对"}</Fact>
                                </dl>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    review({
                                      title: "核对交还范围",
                                      detail: env.name + " · " + entry.name + "，仅在核对当前声明版本后恢复托管。",
                                      label: "确认",
                                      apply: async () => {
                                        await change("controls/" + c.controlId + "/return", {
                                          epoch: c.epoch,
                                          confirm: true,
                                          action: "adopt",
                                          sourceRevision: c.currentRevision,
                                        });
                                      },
                                    })
                                  }
                                >
                                  {c.state === "human" ? "交还控制" : c.currentRevision ? "采纳当前版本" : "核对差异"}
                                </Button>
                              </div>
                            ))}
                          {!Object.values(data.controls ?? {}).some((c) => c.state !== "managed") ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                review({
                                  title: "接管当前环境？",
                                  detail: "暂停此环境受管 v2 运行的启动与重试，不影响只读观察。外部控制器不在范围内。",
                                  label: "确认接管",
                                  apply: async () => {
                                    await change("controls/acquire", {
                                      entryId: entry.id,
                                      expectedRevision: entry.revision,
                                      confirm: true,
                                    });
                                  },
                                })
                              }
                            >
                              <Monitor />
                              人工接管
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                      {entry.status ? (
                        <div className="flex flex-wrap items-center gap-1">
                          {entry.status !== "retired" ? (
                            <Button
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
        <DialogContent className="max-h-[85vh] overflow-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{confirm?.title}</DialogTitle>
            <DialogDescription>{confirm?.detail}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(undefined)}>
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={!confirm || busy}
              onClick={() => {
                if (confirm) {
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
function AccessHistory({ data }: { data: AccessSnapshot }) {
  if (!data.events.length) return <Empty text="暂无操作记录" />;
  return (
    <div className="divide-y divide-border rounded-xl border border-border">
      {[...data.events].reverse().map((row) => (
        <div key={row.seq} className="flex flex-wrap items-center gap-3 px-4 py-3 text-ui-sm">
          <time className="tabular-nums text-foreground-subtle">{time(row.occurredAt)}</time>
          <div className="min-w-0 flex-1">
            <div className="break-all font-medium">{actions[row.action] ?? label(row.action)}</div>
            <div className="break-all text-ui-caption text-foreground-subtle">
              {row.actor} · {row.operationId.slice(-10)}
            </div>
          </div>
          <StatusPill tone={row.state === "failed" ? "danger" : "neutral"} className="text-ui-xs">
            {label(row.state)}
          </StatusPill>
        </div>
      ))}
    </div>
  );
}
