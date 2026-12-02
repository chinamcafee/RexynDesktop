import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import {
  ArrowLeftRight,
  ClipboardPaste,
  Copy,
  Inbox,
  Laptop,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText, formatBytes, formatTime } from "./bridge.js";
import { Empty, Notice, Panel } from "./ui.js";
import {
  AskDock,
  Callout,
  ChoiceDeck,
  EmptyAsk,
  FactSheet,
  PageHeader,
  Section,
  StatusPill,
  type Tone,
} from "./workbench/cards.js";

/**
 * 跨设备会话交接。
 *
 * 零表单：对端身份来自"设备卡"（一次复制/粘贴或对话里转交），集群来自项目，
 * 模式是三个选项，交接正文由系统按事实生成。人不需要知道 UUID 与公钥长什么样。
 *
 * 面板从不接触设备私钥或服务端令牌：它只描述意图，Bridge 负责
 * fetch → preflight → decrypt → apply。
 */

interface HandoffIdentity {
  deviceId: string;
  keyDeviceId?: string;
  publicKey: string;
  session: {
    loggedIn: boolean;
    deviceId?: string;
    serverUrl?: string;
    email?: string;
    team?: string;
  };
}

interface HandoffRow {
  id: string;
  clusterId: string;
  sourceDevice: string;
  targetDevice: string;
  mode: string;
  status: string;
  eventBytes: number;
  createdAt: string;
  expiresAt: string;
  requiresCredentials?: string[];
}

interface Preflight {
  ok: boolean;
  bundleId: string;
  blockers?: string[] | null;
  warnings?: string[] | null;
  missingCredentials?: string[] | null;
  alreadyApplied: boolean;
  requiredBytes: number;
  freeBytes: number;
}

interface ReceiveResponse {
  id: string;
  preflight: Preflight;
  applied: boolean;
  status?: string;
  result?: {
    applied: number;
    skipped: number;
    failed: number;
    byType: Record<string, number>;
    errors?: string[];
    durationMs?: number;
  };
  ackError?: string;
}

interface SendResponse {
  id: string;
  status?: string;
  eventBytes: number;
  expiresAt?: string;
  events: number;
}

interface Peer {
  deviceId: string;
  publicKey: string;
  addedAt: string;
}

const PEER_STORE_KEY = "rexyn.handoff.peers.v1";

const MODES = [
  { id: "co-work", title: "协同运维", detail: "会话 + 计划 + 知识；对端可以接着往下做。" },
  { id: "knowledge-only", title: "只传知识", detail: "只交接结论与知识条目，不带执行上下文。" },
  { id: "full", title: "全量上下文", detail: "包含完整事件流；包更大，适合彻底换机。" },
] as const;

const MODE_LABEL: Record<string, string> = {
  "co-work": "协同运维",
  "knowledge-only": "只传知识",
  full: "全量上下文",
};

const STATUS_LABEL: Record<string, string> = {
  pending: "待接收",
  fetched: "已下载",
  applied: "已应用",
  failed: "失败",
  revoked: "已撤回",
  expired: "已过期",
};

const STATUS_TONE: Record<string, Tone> = {
  pending: "warning",
  fetched: "warning",
  applied: "success",
  failed: "danger",
  revoked: "neutral",
  expired: "neutral",
};

function shortId(value: string): string {
  return value.length > 12 ? `${value.slice(0, 8)}…` : value;
}

function loadPeers(): Peer[] {
  try {
    const raw = window.localStorage.getItem(PEER_STORE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Peer[];
    return Array.isArray(parsed) ? parsed.filter((peer) => peer.deviceId && peer.publicKey) : [];
  } catch {
    return [];
  }
}

function savePeers(peers: Peer[]): void {
  try {
    window.localStorage.setItem(PEER_STORE_KEY, JSON.stringify(peers.slice(-12)));
  } catch {
    // 存储不可用时只影响下次启动，不影响本次发送。
  }
}

/** 解析对方复制的设备卡；只认这两个字段，多余内容忽略。 */
function parsePeerCard(text: string): Peer | null {
  const deviceMatch = text.match(/设备\s*ID\s*[:：]\s*([A-Za-z0-9_-]+)/i);
  const keyMatch = text.match(/公钥\s*[:：]\s*([A-Za-z0-9+/=_-]+)/);
  const deviceId = deviceMatch?.[1] ?? "";
  const publicKey = keyMatch?.[1] ?? "";
  if (!deviceId || !publicKey) return null;
  return { deviceId, publicKey, addedAt: new Date().toISOString() };
}

export function RexynHandoffPanel(props: {
  project?: { name: string; environment: string; cluster_id?: string };
  onAsk?: (prompt: string) => void;
}): ReactElement {
  const [identity, setIdentity] = useState<HandoffIdentity | null>(null);
  const [rows, setRows] = useState<HandoffRow[]>([]);
  const [viewer, setViewer] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [peers, setPeers] = useState<Peer[]>(() => loadPeers());
  const [peerId, setPeerId] = useState("");
  const [clusterId, setClusterId] = useState(props.project?.cluster_id ?? "");
  const [mode, setMode] = useState<string>("co-work");
  const [receiving, setReceiving] = useState<ReceiveResponse | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const nextIdentity = await bridge<HandoffIdentity>("/local/handoff/identity");
      setIdentity(nextIdentity);
      if (!nextIdentity.session.loggedIn) {
        setRows([]);
        setViewer(nextIdentity.deviceId);
        setError("");
        return;
      }
      const list = await bridge<{ handoffs: HandoffRow[]; viewerDeviceId: string }>("/local/handoff/list");
      setRows(list.handoffs ?? []);
      setViewer(list.viewerDeviceId || nextIdentity.deviceId);
      setError("");
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const copyCard = async (): Promise<void> => {
    if (!identity) return;
    const text = `设备 ID: ${identity.deviceId}\n公钥: ${identity.publicKey}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch (cause) {
      setError(`复制失败：${errorText(cause)}`);
    }
  };

  const pastePeer = async (): Promise<void> => {
    setError("");
    try {
      const text = await navigator.clipboard.readText();
      const peer = parsePeerCard(text);
      if (!peer) {
        setError("剪贴板里没有识别到设备卡。请让对方点「复制设备卡」，再复制他给你的那段文字。");
        return;
      }
      setPeers((current) => {
        const next = [...current.filter((item) => item.deviceId !== peer.deviceId), peer];
        savePeers(next);
        return next;
      });
      setPeerId(peer.deviceId);
      setNotice("已加入对端设备。");
    } catch (cause) {
      setError(`读取剪贴板失败：${errorText(cause)}`);
    }
  };

  const peer = useMemo(() => peers.find((item) => item.deviceId === peerId), [peers, peerId]);

  const clusterOptions = useMemo(() => {
    const ids = new Set<string>();
    if (props.project?.cluster_id) ids.add(props.project.cluster_id);
    if (clusterId) ids.add(clusterId);
    for (const row of rows) if (row.clusterId) ids.add(row.clusterId);
    return Array.from(ids).map((id) => ({
      id,
      title: id,
      meta: id === props.project?.cluster_id ? "当前项目绑定的集群" : "历史流转中出现过",
    }));
  }, [props.project?.cluster_id, clusterId, rows]);

  const draft = useMemo(() => {
    const project = props.project?.name || "当前项目";
    const environment = props.project?.environment || "默认环境";
    const target = peer ? `设备 ${shortId(peer.deviceId)}` : "尚未选择对端";
    return {
      title: `${project} · ${MODE_LABEL[mode] ?? mode}`,
      summary: `把 ${project} / ${environment} / ${clusterId || "未绑定集群"} 的运维上下文交给 ${target}`,
      markdown: [
        "## 交接范围",
        `- 项目：${project}`,
        `- 环境：${environment}`,
        `- 集群：${clusterId || "未绑定集群"}`,
        `- 模式：${MODE_LABEL[mode] ?? mode}`,
        `- 发起设备：${identity ? shortId(identity.deviceId) : "本机"}`,
        "",
        "## 接收端下一步",
        "1. 预检凭据、磁盘与是否已应用",
        "2. 应用事件与知识，打开「工作台 → 运维」继续",
      ].join("\n"),
    };
  }, [props.project?.name, props.project?.environment, peer, mode, clusterId, identity]);

  const send = async (): Promise<void> => {
    if (!peer) {
      setError("先选择或粘贴一张对端设备卡。");
      return;
    }
    if (!clusterId) {
      setError("这个项目还没绑定集群；先在 Vibe 里完成集群创建，或选一个历史集群。");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await bridge<SendResponse>("/local/handoff/send", "POST", {
        targetDevice: peer.deviceId,
        targetPublicKey: peer.publicKey,
        clusterId,
        project: props.project?.name ?? "",
        env: props.project?.environment ?? "",
        mode,
        requires: [],
        sessionTitle: draft.title,
        sessionSummary: draft.summary,
        sessionMarkdown: draft.markdown,
      });
      setNotice(`已创建交接包 ${shortId(result.id)}（${result.events} 个事件，${formatBytes(result.eventBytes)}）`);
      await load();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  const preflight = async (row: HandoffRow): Promise<void> => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await bridge<ReceiveResponse>("/local/handoff/receive", "POST", { id: row.id, apply: false });
      setReceiving(result);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  const apply = async (): Promise<void> => {
    if (!receiving) return;
    setBusy(true);
    try {
      const result = await bridge<ReceiveResponse>("/local/handoff/receive", "POST", { id: receiving.id, apply: true });
      setReceiving(result);
      if (result.applied) {
        const summary = result.result;
        setNotice(
          summary ? `已应用：新增 ${summary.applied}，跳过 ${summary.skipped}，失败 ${summary.failed}` : "已应用",
        );
      }
      await load();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  const incoming = useMemo(() => rows.filter((row) => row.targetDevice === viewer && row.status !== "applied"), [rows, viewer]);

  if (loading) {
    return (
      <Panel title="跨设备流转">
        <Empty>正在读取本机设备身份…</Empty>
      </Panel>
    );
  }

  if (!identity) {
    return (
      <Panel title="跨设备流转">
        <Notice tone="error">{error || "无法读取本机设备身份"}</Notice>
        <div className="mt-2">
          <Button variant="outline" size="sm" onClick={() => void load()}>
            重试
          </Button>
        </div>
      </Panel>
    );
  }

  const signedIn = identity.session.loggedIn;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="跨设备流转"
        title="把运维上下文交给另一台设备"
        description="对端身份用设备卡交换，集群来自项目，正文由系统按事实生成；你只选对端和模式。"
        actions={
          <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => void load()} disabled={busy}>
            <RefreshCw className="size-3.5" /> 刷新
          </Button>
        }
      />

      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-background p-4">
          <div className="flex items-start gap-2">
            <div className="flex size-8 items-center justify-center rounded-xl border border-border bg-surface text-primary">
              <Laptop className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-foreground">本机设备卡</div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-foreground-subtle">
                把它发给对端，对端点一次「粘贴设备卡」就能找到你。
              </p>
            </div>
            <StatusPill tone={signedIn ? "success" : "danger"} dot className="ml-auto">
              {signedIn ? "已登录服务端" : "未登录"}
            </StatusPill>
          </div>

          <FactSheet
            columns={1}
            rows={[
              { label: "设备 ID", value: identity.deviceId, mono: true, copy: identity.deviceId },
              { label: "公钥", value: `${identity.publicKey.slice(0, 24)}…`, mono: true, copy: identity.publicKey },
              { label: "服务端", value: identity.session.serverUrl || "未配置", mono: true, hint: identity.session.email },
            ]}
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" className="gap-1.5" onClick={() => void copyCard()}>
              {copied ? <ShieldCheck className="size-3.5" /> : <Copy className="size-3.5" />}
              {copied ? "已复制设备卡" : "复制设备卡"}
            </Button>
          </div>

          {!signedIn ? (
            <Callout tone="warning" title="流转需要先登录服务端">
              在「知识库」页完成浏览器登录，回来点刷新。离线时仍可导出加密包，由对端导入。
            </Callout>
          ) : null}
        </div>

        <Panel
          title="发起交接"
          description="先选对端，再选集群与模式；正文会在下方直接生成。"
          actions={<StatusPill tone="primary">{MODE_LABEL[mode] ?? mode}</StatusPill>}
        >
          <div className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-wide text-foreground-subtle">对端设备</span>
                <Button variant="ghost" size="xs" className="gap-1" onClick={() => void pastePeer()}>
                  <ClipboardPaste className="size-3" /> 粘贴设备卡
                </Button>
              </div>
              {peers.length ? (
                <ChoiceDeck
                  columns={3}
                  size="sm"
                  label="选择对端设备"
                  value={peerId}
                  onSelect={setPeerId}
                  options={peers.map((item) => ({
                    id: item.deviceId,
                    title: `设备 ${shortId(item.deviceId)}`,
                    meta: item.deviceId,
                    detail: `加入于 ${formatTime(item.addedAt)}`,
                    icon: <Laptop className="size-3" />,
                  }))}
                />
              ) : (
                <EmptyAsk
                  icon={<Inbox className="size-4" />}
                  title="还没有对端设备卡"
                  description="让对方在「跨设备流转」里点「复制设备卡」并发给你；复制后点右上角「粘贴设备卡」。"
                  action={
                    <Button size="sm" variant="outline" className="gap-1" onClick={() => void pastePeer()}>
                      <ClipboardPaste className="size-3.5" /> 粘贴设备卡
                    </Button>
                  }
                />
              )}
            </div>

            {clusterOptions.length ? (
              <div className="space-y-1.5">
                <span className="text-[10px] uppercase tracking-wide text-foreground-subtle">集群</span>
                <ChoiceDeck columns={2} size="sm" label="选择集群" value={clusterId} onSelect={setClusterId} options={clusterOptions} />
              </div>
            ) : (
              <Callout tone="warning" title="项目还没有绑定集群">
                先在 Vibe 里完成集群创建与审批；或者在下方让 Agent 从当前会话里找集群。
              </Callout>
            )}

            <div className="space-y-1.5">
              <span className="text-[10px] uppercase tracking-wide text-foreground-subtle">交接内容</span>
              <ChoiceDeck
                columns={3}
                size="sm"
                label="选择交接模式"
                value={mode}
                onSelect={setMode}
                options={MODES.map((item) => ({ id: item.id, title: item.title, detail: item.detail }))}
              />
            </div>

            <div className="rounded-xl border border-border bg-surface/60 p-3">
              <div className="text-[10px] uppercase tracking-wide text-foreground-subtle">将发送的内容（自动生成）</div>
              <div className="mt-1 text-xs font-medium text-foreground">{draft.title}</div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-foreground-subtle">{draft.summary}</p>
              <details className="mt-1.5">
                <summary className="cursor-pointer text-[10px] text-primary">查看正文</summary>
                <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-background p-2 text-[10px] leading-relaxed text-foreground-subtle">
                  {draft.markdown}
                </pre>
              </details>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-2">
              <Button size="sm" className="gap-1.5" disabled={busy || !signedIn || !peer || !clusterId} onClick={() => void send()}>
                <ArrowLeftRight className={cn("size-3.5", busy && "animate-pulse")} />
                {busy ? "处理中…" : "加密并发送"}
              </Button>
              <span className="text-[10px] text-foreground-subtle">用对端公钥封装；服务端只存密文，7 天后过期。</span>
            </div>
          </div>
        </Panel>
      </div>

      <Section
        title="流转记录"
        description={incoming.length ? `有 ${incoming.length} 个待接收包` : "发给本机且未应用的包才会出现「接收」。"}
        actions={<StatusPill tone={incoming.length ? "warning" : "neutral"}>{rows.length} 条</StatusPill>}
      >
        {rows.length === 0 ? (
          <Empty>{signedIn ? "还没有流转记录。" : "登录服务端后才会看到流转记录。"}</Empty>
        ) : (
          <div className="grid gap-2">
            {rows.map((row) => {
              const direction = row.targetDevice === viewer ? "接收" : row.sourceDevice === viewer ? "发出" : "其他设备";
              const actionable = row.targetDevice === viewer && row.status !== "applied";
              return (
                <div key={row.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-background px-3 py-2">
                  <StatusPill tone={direction === "接收" ? "primary" : "neutral"}>{direction}</StatusPill>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-1.5">
                      <span className="truncate text-xs font-medium text-foreground">{row.clusterId || "未命名集群"}</span>
                      <span className="text-[10px] text-foreground-subtle">{MODE_LABEL[row.mode] ?? row.mode}</span>
                      <span className="font-mono text-[10px] text-foreground-subtle">{shortId(row.id)}</span>
                    </div>
                    <div className="text-[10px] text-foreground-subtle">
                      {formatTime(row.createdAt)} · {formatBytes(row.eventBytes)} · 到期 {formatTime(row.expiresAt)}
                    </div>
                  </div>
                  <StatusPill tone={STATUS_TONE[row.status] ?? "neutral"} dot>
                    {STATUS_LABEL[row.status] ?? row.status}
                  </StatusPill>
                  {actionable ? (
                    <Button variant="outline" size="sm" disabled={busy} onClick={() => void preflight(row)}>
                      接收
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
        <p className="mt-2 text-[10px] leading-relaxed text-foreground-subtle">
          接收会先做预检（凭据、磁盘、是否已应用），预检通过后才下载并解密。
        </p>
      </Section>

      <AskDock
        title="让 Agent 处理交接"
        hint="起草、代收、撤回都可以一句话完成"
        suggestions={[
          { id: "draft", label: "起草交接", prompt: "把当前项目的运维上下文整理成一份交接摘要，列清已确认的事实、已排除的方向与下一步，然后创建交接包。需要我选对端时再问我。" },
          { id: "offline", label: "导出离线包", prompt: "把当前项目的运维上下文导出成加密离线包，供没有服务端连接的设备导入。" },
        ]}
        onSubmit={(prompt) => props.onAsk?.(prompt)}
      />

      <Dialog open={receiving !== null} onOpenChange={(value) => (value ? undefined : setReceiving(null))}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="size-4" aria-hidden="true" />
              {receiving?.applied ? "已应用" : "接收预检"}
            </DialogTitle>
            <DialogDescription className="break-all">{receiving?.id}</DialogDescription>
          </DialogHeader>
          {receiving ? (
            <div className="flex flex-col gap-3">
              <Callout tone={receiving.preflight.ok ? "ok" : "danger"} title={receiving.preflight.ok ? "预检通过" : "预检未通过"}>
                需要 {formatBytes(receiving.preflight.requiredBytes)} · 可用 {formatBytes(receiving.preflight.freeBytes)}
              </Callout>

              {receiving.preflight.blockers?.length ? (
                <ul className="list-disc pl-5 text-xs text-destructive">
                  {receiving.preflight.blockers.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ) : null}
              {receiving.preflight.warnings?.length ? (
                <ul className="list-disc pl-5 text-xs text-amber-600">
                  {receiving.preflight.warnings.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ) : null}
              {receiving.preflight.missingCredentials?.length ? (
                <Notice tone="error">
                  本机缺少凭据：{receiving.preflight.missingCredentials.join(" / ")}。不阻塞接收，补上后再操作集群。
                </Notice>
              ) : null}

              {receiving.result ? (
                <div className="grid grid-cols-4 gap-2 rounded-xl border border-border bg-background p-3 text-center">
                  {[
                    ["新增", receiving.result.applied],
                    ["跳过", receiving.result.skipped],
                    ["失败", receiving.result.failed],
                    ["耗时", `${receiving.result.durationMs ?? 0}ms`],
                  ].map(([label, value]) => (
                    <div key={String(label)}>
                      <div className="text-[10px] text-foreground-subtle">{label}</div>
                      <div className="text-lg font-semibold tabular-nums text-foreground">{value}</div>
                    </div>
                  ))}
                </div>
              ) : null}

              {receiving.result?.errors?.length ? (
                <ul className="list-disc pl-5 text-xs text-destructive">
                  {receiving.result.errors.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ) : null}

              {receiving.ackError ? <Notice tone="error">已落盘，但回执失败：{receiving.ackError}</Notice> : null}

              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                {!receiving.applied ? (
                  <Button size="sm" disabled={busy || !receiving.preflight.ok || receiving.preflight.alreadyApplied} onClick={() => void apply()}>
                    {busy ? "应用中…" : "确认接收（解密并写入本机）"}
                  </Button>
                ) : null}
                <span className="text-[10px] text-foreground-subtle">
                  事件写入 Bridge 的 handoff-applied；知识条目会转交服务端重建索引。
                </span>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
