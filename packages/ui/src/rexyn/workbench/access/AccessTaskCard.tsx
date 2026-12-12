import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { History, ShieldCheck, ArrowUpRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogHeader,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog.js";
import { useAccessNavigation } from "@/rexyn/access/rexynAccessStore.js";
import { accessRequest } from "@/rexyn/access/useRexynAccess.js";
import { StatusPill } from "../cards.js";
import { time } from "./accessPresentation.js";

const names: Record<string, string> = {
  list: "访问目录",
  open: "申请访问",
  preview: "访问预检",
  status: "委托状态",
  inspect: "只读检查",
  release: "结束委托",
};
const labels: Record<string, string> = {
  ready: "可用",
  pending_review: "待审批",
  verified: "已核验",
  detached: "已撤销",
  closed: "已关闭",
  delegation_required: "需要委托",
};
const valid = (input: unknown): input is string =>
  typeof input === "string" && /^[A-Za-z0-9_:@.-]{1,128}$/u.test(input) && input !== ".." && input !== ".";
const session = (input: unknown): input is string => typeof input === "string" && /^agent-[a-f0-9]{16}$/u.test(input);
type Receipt = {
  kind: string;
  tool: string;
  projectId: string;
  environmentId: string;
  sessionId: string;
  operationId: string;
  entryId?: string;
  leaseId?: string;
  bindingId?: string;
  previewId?: string;
  generation?: number;
  state: string;
  observedAt: string;
  expiresAt?: string;
};
type Resolved = {
  nodes?: { total: number; ready: number; notReady: number };
  task: Receipt;
  name?: string;
  environmentName?: string;
  live: boolean;
  version: number;
  users: number;
  verifiedLevel?: string;
};
export function isAccessTool(name?: string) {
  return !!name && /^rexyn_access_(list|preview|open|status|inspect|release)$/u.test(name);
}

function reference(input: unknown, name: string): Receipt | undefined {
  if (!isAccessTool(name)) return;
  try {
    if (typeof input === "string" && input.length > 65536) return;
    if (typeof input !== "string" && (!input || typeof input !== "object")) return;
    const body: Partial<Receipt> = typeof input === "string" ? JSON.parse(input) : (input as Partial<Receipt>);
    if (
      body?.kind !== "rexyn.access.v1" ||
      "rexyn_access_" + body.tool !== name ||
      !session(body.sessionId) ||
      !valid(body.projectId) ||
      !valid(body.environmentId) ||
      !valid(body.operationId)
    )
      return;
    // The chat result is only a lookup key. State and names below come from
    // an authenticated read, never from a model's rendering of the payload.
    return {
      kind: body.kind,
      tool: name.slice(13),
      projectId: body.projectId,
      environmentId: body.environmentId,
      operationId: body.operationId,
      sessionId: body.sessionId,
      observedAt: "",
      state: "",
    };
  } catch {
    return;
  }
}
function base(ref: Receipt) {
  return (
    "projects/" +
    encodeURIComponent(ref.projectId) +
    "/environments/" +
    encodeURIComponent(ref.environmentId) +
    "/access/"
  );
}
async function resolve(ref: Receipt, chat: string, call: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([ref.kind, chat, call]));
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
  const value = await accessRequest<Resolved>(
    base(ref) +
      "tasks/" +
      encodeURIComponent(ref.operationId) +
      "?sessionId=" +
      encodeURIComponent(ref.sessionId) +
      "&call=" +
      hash,
  );
  const actual = value.task;
  if (
    !actual ||
    actual.projectId !== ref.projectId ||
    actual.environmentId !== ref.environmentId ||
    actual.sessionId !== ref.sessionId ||
    actual.kind !== ref.kind ||
    actual.tool !== ref.tool ||
    actual.operationId !== ref.operationId ||
    !Object.hasOwn(labels, actual.state) ||
    !Number.isFinite(Date.parse(actual.observedAt)) ||
    [actual.leaseId, actual.bindingId, actual.previewId, actual.entryId].some((id) => id !== undefined && !valid(id))
  ) {
    throw Error("未核验的访问记录");
  }
  if (
    value.nodes &&
    (actual.tool !== "inspect" ||
      actual.state !== "verified" ||
      value.live !== true ||
      ![value.nodes.total, value.nodes.ready, value.nodes.notReady].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      value.nodes.ready + value.nodes.notReady !== value.nodes.total)
  )
    throw Error("摘要待核对");
  return value;
}
type Props = { name: string; chat?: string; call: string; output: unknown; status: string };
export function AccessTaskCard({ name, chat, call, output, status }: Props) {
  const ref = useMemo(() => reference(output, name), [output, name]);
  const navigate = useAccessNavigation((s) => s.navigate);
  const [data, set] = useState<Resolved>();
  const [loading, wait] = useState(true);
  const [review, ask] = useState(false);
  const [busy, lock] = useState(false);
  const [error, fail] = useState("");
  const attempt = useRef({ version: 0 });
  const update = useCallback(async () => {
    const id = ++attempt.current.version;
    let value: Resolved | undefined;
    try {
      if (ref && chat && call && status === "completed" && navigate && window.rexyn)
        value = await resolve(ref, chat, call);
    } catch {
      value = undefined;
    }
    if (id !== attempt.current.version) return;
    set(value);
    wait(false);
    return value;
  }, [ref, call, chat, navigate, status]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = true;
    const sequence = attempt.current;
    const refresh = async () => {
      const row = await update();
      if (active && row?.live) timer = setTimeout(() => void refresh(), document.hidden ? 30000 : 5000);
    };
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
      sequence.version++;
    };
  }, [update]);
  const task = data?.task;
  const live = Boolean(data?.live && task?.expiresAt && Date.parse(task.expiresAt) > Date.now());
  const pending = live && task?.state === "pending_review";
  const cancellable = live && !pending && task?.bindingId && task.leaseId && task.generation && data?.version;
  const open = async () => {
    if (busy) return;
    lock(true);
    fail("");
    try {
      const latest = await update();
      if (!latest || !task || !navigate) return;
      const active = latest.live && !!latest.task.expiresAt && Date.parse(latest.task.expiresAt) > Date.now();
      navigate({
        source: "chat",
        chatId: chat,
        projectId: task.projectId,
        environmentId: task.environmentId,
        operationId: task.operationId,
        entryId: latest.task.entryId,
        previewId: active ? latest.task.previewId : undefined,
        leaseId: latest.task.leaseId,
        generation: latest.task.generation,
        showHistory: !active,
      });
    } finally {
      lock(false);
    }
  };
  const revoke = async () => {
    if (!ref || !task || !cancellable || busy || !data) return;
    lock(true);
    ask(false);
    fail("");
    try {
      const current = await update();
      if (
        !current?.live ||
        current.task.bindingId !== task.bindingId ||
        current.version !== data.version ||
        current.task.generation !== task.generation
      )
        throw Error();
      await accessRequest(base(ref) + "bindings/" + encodeURIComponent(task.bindingId!) + "/detach", {
        requestId: crypto.randomUUID(),
        generation: task.generation,
        expectedVersion: data.version,
        confirm: true,
      });
      useAccessNavigation.getState().invalidate();
    } catch {
      fail("委托已变化，请核对当前访问记录。");
    } finally {
      await update();
      lock(false);
    }
  };
  const running = status === "pending" || status === "in_progress";
  if (!task || !data)
    return (
      <div className="flex items-center gap-2 py-2 text-ui-sm text-foreground-subtle" role="status">
        {loading || running ? (
          <Loader2 className="animate-spin motion-reduce:animate-none" size={14} />
        ) : (
          <History size={14} />
        )}
        {running
          ? "正在处理访问请求"
          : loading
            ? "正在核对访问记录"
            : status === "failed"
              ? "访问请求未完成"
              : "未核验的访问记录"}
      </div>
    );
  return (
    <section
      aria-label="访问任务"
      className="my-2 max-w-xl space-y-2 rounded-xl border border-border bg-surface px-3 py-3 text-ui-sm"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex min-w-0 items-center gap-2 font-medium">
          <ShieldCheck className="shrink-0" size={16} />
          <span className="break-all">
            {data.environmentName || task.environmentId} · {data.name || names[task.tool]}
          </span>
        </span>
        <StatusPill tone={pending ? "warning" : live ? "success" : "neutral"}>
          {live ? labels[task.state] : "历史记录"}
        </StatusPill>
      </header>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-ui-caption text-foreground-subtle">
        <span>{names[task.tool]}</span>
        <time>{time(task.observedAt)}</time>
        {task.generation ? <span>第 {task.generation} 代</span> : null}
        {live && !pending ? <span>{data.users} 个使用者</span> : null}
        {live && task.expiresAt ? <span>{time(task.expiresAt)} 到期</span> : null}
      </div>
      {live && data.nodes ? (
        <div className="text-ui-sm tabular-nums">
          节点 {data.nodes.total} · 就绪 {data.nodes.ready} · 未就绪 {data.nodes.notReady}
        </div>
      ) : null}
      <div className="break-all font-mono text-ui-caption text-foreground-subtle">
        {task.sessionId} · {task.operationId.slice(-12)}
      </div>
      {error ? (
        <div role="alert" className="text-destructive">
          {error}
        </div>
      ) : null}
      <footer className="flex flex-wrap items-center gap-2">
        <Button disabled={busy} size="sm" variant="outline" onClick={() => void open()}>
          {pending ? "查看申请" : live ? "查看连接" : "查看记录"}
          <ArrowUpRight size={14} />
        </Button>
        {cancellable ? (
          <Button disabled={busy} variant="ghost" size="sm" onClick={() => ask(true)}>
            撤销本次委托
          </Button>
        ) : null}
      </footer>
      <Dialog open={review} onOpenChange={ask}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>撤销本次委托？</DialogTitle>
            <DialogDescription>
              {task.sessionId} · 终止当前会话的只读权限。保留其他使用者的连接和云资源。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => ask(false)}>
              取消
            </Button>
            <Button disabled={!cancellable || busy} variant="destructive" onClick={() => void revoke()}>
              确认撤销
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
