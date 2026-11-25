import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { ArrowLeftRight, Copy, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog.js";
import { Input, inputVariants } from "@/components/ui/input.js";
import { Textarea } from "@/components/ui/textarea.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText, formatBytes, formatTime } from "./bridge.js";
import { Empty, Field, Notice, Panel, Stat, TABLE_CELL, TABLE_HEAD } from "./ui.js";

/**
 * Cross-device session handoff.
 *
 * The panel never touches a device private key or a server token: it describes
 * the intent and the Bridge runs fetch → preflight → decrypt → apply. Preflight
 * always runs first, so a device that lacks a credential finds out before it
 * downloads anything.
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

const MODE_LABEL: Record<string, string> = {
  "co-work": "协同运维（会话 + 计划 + 知识）",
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

const STATUS_CLASS: Record<string, string> = {
  pending: "border-warning/40 bg-warning/10 text-warning",
  fetched: "border-warning/40 bg-warning/10 text-warning",
  applied: "border-success/40 bg-success/10 text-success",
  failed: "border-destructive/40 bg-destructive/10 text-destructive",
};

const EMPTY_FORM = {
  targetDevice: "",
  targetPublicKey: "",
  clusterId: "",
  project: "",
  env: "",
  mode: "co-work",
  requires: "",
  sessionTitle: "",
  sessionSummary: "",
  sessionMarkdown: "",
};

type FormState = typeof EMPTY_FORM;

export function RexynHandoffPanel(props: {
  project?: { name: string; environment: string; cluster_id?: string };
}): ReactElement {
  const [identity, setIdentity] = useState<HandoffIdentity | null>(null);
  const [rows, setRows] = useState<HandoffRow[]>([]);
  const [viewer, setViewer] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<FormState>({
    ...EMPTY_FORM,
    clusterId: props.project?.cluster_id ?? "",
    project: props.project?.name ?? "",
    env: props.project?.environment ?? "",
  });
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

  const copyPairing = async () => {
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

  const send = async () => {
    if (!form.targetDevice.trim() || !form.targetPublicKey.trim() || !form.clusterId.trim()) {
      setError("目标设备 ID、目标公钥和集群 ID 是必填项");
      return;
    }
    if (!form.sessionTitle.trim() && !form.sessionMarkdown.trim()) {
      setError("至少要填写会话标题或正文，否则没有内容可流转");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await bridge<SendResponse>("/local/handoff/send", "POST", {
        targetDevice: form.targetDevice.trim(),
        targetPublicKey: form.targetPublicKey.trim(),
        clusterId: form.clusterId.trim(),
        project: form.project.trim(),
        env: form.env.trim(),
        mode: form.mode,
        requires: form.requires
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
        sessionTitle: form.sessionTitle.trim(),
        sessionSummary: form.sessionSummary.trim(),
        sessionMarkdown: form.sessionMarkdown,
      });
      setNotice(`已创建流转包 ${result.id}（${result.events} 个事件，${formatBytes(result.eventBytes)}）`);
      setForm((current) => ({
        ...EMPTY_FORM,
        clusterId: current.clusterId,
        project: current.project,
        env: current.env,
        mode: current.mode,
      }));
      await load();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  const preflight = async (row: HandoffRow) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await bridge<ReceiveResponse>("/local/handoff/receive", "POST", {
        id: row.id,
        apply: false,
      });
      setReceiving(result);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!receiving) return;
    setBusy(true);
    try {
      const result = await bridge<ReceiveResponse>("/local/handoff/receive", "POST", {
        id: receiving.id,
        apply: true,
      });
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

  const incoming = useMemo(
    () => rows.filter((row) => row.targetDevice === viewer && row.status !== "applied"),
    [rows, viewer],
  );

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
    <div className="flex flex-col gap-3">
      <Panel
        title="跨设备流转"
        description="会话、计划与知识加密后经服务端中转；凭据永不随包传输，接收端按清单自行准备。"
        actions={
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void load()}>
            刷新
          </Button>
        }
      >
        <div className="grid gap-3 xl:grid-cols-3">
          <Stat label="本机设备 ID" value={shortId(identity.deviceId)} hint={identity.deviceId} />
          <Stat label="公钥（交给对端）" value={`${identity.publicKey.slice(0, 16)}…`} hint={identity.publicKey} />
          <div className="flex flex-col justify-center gap-2 rounded-xl border border-border bg-surface p-4">
            <div className="text-[11px] tracking-wide text-foreground-subtle uppercase">服务端连接</div>
            <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <span className={cn("size-2 rounded-full", signedIn ? "bg-success" : "bg-destructive")} />
              {signedIn ? "已登录" : "未登录"}
            </div>
            <div className="truncate text-[11px] text-foreground-subtle">
              {identity.session.serverUrl || "未配置服务端"}
              {identity.session.email ? ` · ${identity.session.email}` : ""}
            </div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => void copyPairing()}>
            <Copy className="size-3.5" aria-hidden="true" />
            {copied ? "已复制" : "复制设备 ID + 公钥"}
          </Button>
          <span className="text-[11px] text-foreground-subtle">
            对端在「跨设备流转」里复制同一组值，填到下面的目标设备即可。
          </span>
        </div>

        {!signedIn ? (
          <div className="mt-3">
            <Notice tone="error">
              流转需要先登录服务端。请到「知识库」页完成浏览器登录后回来刷新。
            </Notice>
          </div>
        ) : null}
        {error ? (
          <div className="mt-3">
            <Notice tone="error">{error}</Notice>
          </div>
        ) : null}
        {notice ? (
          <div className="mt-3">
            <Notice>{notice}</Notice>
          </div>
        ) : null}
      </Panel>

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
        <Panel title="发起流转" description="填写式会话交接：只写已验证的事实，接收端按此继续。">
          <div className="grid gap-2 md:grid-cols-2">
            <Field label="目标设备 ID">
              <Input
                placeholder="设备 UUID"
                value={form.targetDevice}
                onChange={(event) => setForm({ ...form, targetDevice: event.target.value })}
              />
            </Field>
            <Field label="集群 ID">
              <Input
                placeholder="cls_xxx"
                value={form.clusterId}
                onChange={(event) => setForm({ ...form, clusterId: event.target.value })}
              />
            </Field>
          </div>
          <div className="mt-2">
            <Field label="目标公钥（base64）">
              <Input
                placeholder="X25519 public key"
                value={form.targetPublicKey}
                onChange={(event) => setForm({ ...form, targetPublicKey: event.target.value })}
              />
            </Field>
          </div>
          <div className="mt-2 grid gap-2 md:grid-cols-2">
            <Field label="项目">
              <Input value={form.project} onChange={(event) => setForm({ ...form, project: event.target.value })} />
            </Field>
            <Field label="环境">
              <Input value={form.env} onChange={(event) => setForm({ ...form, env: event.target.value })} />
            </Field>
          </div>
          <div className="mt-2 grid gap-2 md:grid-cols-2">
            <Field label="模式">
              <select
                className={inputVariants({ size: "default" })}
                value={form.mode}
                onChange={(event) => setForm({ ...form, mode: event.target.value })}
              >
                {Object.entries(MODE_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="对端需准备的凭据（逗号分隔）">
              <Input
                placeholder="ssh:link-u-test"
                value={form.requires}
                onChange={(event) => setForm({ ...form, requires: event.target.value })}
              />
            </Field>
          </div>
          <div className="mt-2">
            <Field label="会话标题">
              <Input
                placeholder="例如：NodePort 不通排查到一半"
                value={form.sessionTitle}
                onChange={(event) => setForm({ ...form, sessionTitle: event.target.value })}
              />
            </Field>
          </div>
          <div className="mt-2">
            <Field label="一句话交接（对端先看到这句）">
              <Input
                placeholder="已确认是 kube-proxy 未就绪，下一步查 CNI"
                value={form.sessionSummary}
                onChange={(event) => setForm({ ...form, sessionSummary: event.target.value })}
              />
            </Field>
          </div>
          <div className="mt-2">
            <Field label="会话正文（Markdown）">
              <Textarea
                rows={6}
                className="font-mono text-[12px]"
                placeholder={"## 现象\n…\n\n## 已排除\n…\n\n## 下一步\n…"}
                value={form.sessionMarkdown}
                onChange={(event) => setForm({ ...form, sessionMarkdown: event.target.value })}
              />
            </Field>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <Button size="sm" className="gap-1.5" disabled={busy || !signedIn} onClick={() => void send()}>
              <ArrowLeftRight className="size-3.5" aria-hidden="true" />
              {busy ? "处理中…" : "加密并发送"}
            </Button>
            <span className="text-[11px] text-foreground-subtle">用对端公钥封装，服务端只存密文；7 天后过期。</span>
          </div>
        </Panel>

        <Panel
          title="流转记录"
          description={incoming.length > 0 ? `有 ${incoming.length} 个待接收包` : "发给本机且未应用的包才会出现「接收」。"}
        >
          {rows.length === 0 ? (
            <Empty>{signedIn ? "还没有流转记录。" : "登录服务端后才会看到流转记录。"}</Empty>
          ) : (
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={TABLE_HEAD}>方向</th>
                  <th className={TABLE_HEAD}>集群 / 模式</th>
                  <th className={TABLE_HEAD}>状态</th>
                  <th className={TABLE_HEAD}>创建</th>
                  <th className={TABLE_HEAD}> </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const direction =
                    row.targetDevice === viewer ? "接收" : row.sourceDevice === viewer ? "发出" : "其他设备";
                  const actionable = row.targetDevice === viewer && row.status !== "applied";
                  return (
                    <tr key={row.id}>
                      <td className={TABLE_CELL}>
                        <Badge
                          variant="outline"
                          className={direction === "接收" ? "border-primary/40 text-primary" : ""}
                        >
                          {direction}
                        </Badge>
                        <div className="mt-1 font-mono text-[10.5px] break-all text-foreground-subtle">{row.id}</div>
                      </td>
                      <td className={TABLE_CELL}>
                        <div className="font-medium">{row.clusterId}</div>
                        <div className="text-[11px] text-foreground-subtle">{MODE_LABEL[row.mode] ?? row.mode}</div>
                      </td>
                      <td className={TABLE_CELL}>
                        <Badge variant="outline" className={STATUS_CLASS[row.status] ?? ""}>
                          {STATUS_LABEL[row.status] ?? row.status}
                        </Badge>
                        <div className="mt-1 text-[11px] text-foreground-subtle tabular-nums">
                          {formatBytes(row.eventBytes)}
                        </div>
                      </td>
                      <td className={cn(TABLE_CELL, "text-foreground-subtle")}>{formatTime(row.createdAt)}</td>
                      <td className={cn(TABLE_CELL, "text-right")}>
                        {actionable ? (
                          <Button variant="outline" size="sm" disabled={busy} onClick={() => void preflight(row)}>
                            接收
                          </Button>
                        ) : (
                          <span className="text-foreground-subtle">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-foreground-subtle">
            接收会先做预检（凭据、磁盘、是否已应用），预检通过后才下载并解密。
          </p>
        </Panel>
      </div>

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
              <div
                className={cn(
                  "flex flex-wrap items-baseline justify-between gap-2 rounded-lg border px-3 py-2 text-xs",
                  receiving.preflight.ok
                    ? "border-success/40 bg-success/10 text-success"
                    : "border-destructive/40 bg-destructive/10 text-destructive",
                )}
              >
                <strong>{receiving.preflight.ok ? "预检通过" : "预检未通过"}</strong>
                <span className="text-foreground-subtle">
                  需要 {formatBytes(receiving.preflight.requiredBytes)} · 可用{" "}
                  {formatBytes(receiving.preflight.freeBytes)}
                </span>
              </div>

              {receiving.preflight.blockers?.length ? (
                <ul className="list-disc pl-5 text-xs text-destructive">
                  {receiving.preflight.blockers.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ) : null}
              {receiving.preflight.warnings?.length ? (
                <ul className="list-disc pl-5 text-xs text-warning">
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
                <div className="grid grid-cols-4 gap-2 rounded-lg border border-border bg-background p-3 text-center">
                  <div>
                    <div className="text-[11px] text-foreground-subtle">新增</div>
                    <div className="text-lg font-semibold tabular-nums">{receiving.result.applied}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-foreground-subtle">跳过</div>
                    <div className="text-lg font-semibold tabular-nums">{receiving.result.skipped}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-foreground-subtle">失败</div>
                    <div className="text-lg font-semibold tabular-nums">{receiving.result.failed}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-foreground-subtle">耗时</div>
                    <div className="text-lg font-semibold tabular-nums">{receiving.result.durationMs ?? 0}ms</div>
                  </div>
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
                  <Button
                    size="sm"
                    disabled={busy || !receiving.preflight.ok || receiving.preflight.alreadyApplied}
                    onClick={() => void apply()}
                  >
                    {busy ? "应用中…" : "确认接收（解密并写入本机）"}
                  </Button>
                ) : null}
                <span className="text-[11px] text-foreground-subtle">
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

function shortId(value: string): string {
  return value.length > 12 ? `${value.slice(0, 8)}…` : value;
}
