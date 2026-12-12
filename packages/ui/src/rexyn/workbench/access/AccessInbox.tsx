import { create } from "zustand";
import { useEffect, useState } from "react";
import { KeyRound, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog.js";
import { accessRequest } from "@/rexyn/access/useRexynAccess.js";
import { type AccessFocus, useAccessNavigation } from "@/rexyn/access/rexynAccessStore.js";

type Attention = AccessFocus & {
  ref: string;
  name: string;
  kind: "cleanup" | "review" | "network";
  checking?: boolean;
  sessionId?: string;
};

function identity(item: Attention) {
  return JSON.stringify([item.projectId, item.environmentId, item.kind, item.ref]);
}
const useAttention = create<{
  rows: Attention[];
  state: "loading" | "ready" | "unavailable";
  selected?: Attention;
}>(() => ({ rows: [], state: "loading" }));

function setSelected(selected?: Attention) {
  useAttention.setState({ selected });
}

function locate(item: Attention) {
  if (item.checking) return;
  if (item.kind === "network") {
    setSelected(item);
  } else {
    useAccessNavigation.getState().navigate?.({
      source: item.kind === "cleanup" ? "recovery" : undefined,
      projectId: item.projectId,
      environmentId: item.environmentId,
      entryId: item.entryId,
      approvalId: item.approvalId,
      previewId: item.kind === "review" ? item.ref : undefined,
      leaseId: item.kind === "cleanup" ? item.ref : undefined,
    });
  }
}

export function AccessRecoveryPanel() {
  const { rows, state } = useAttention();
  const pending = rows.filter((item) => item.kind !== "review");
  return (
    <section aria-label="访问回收" className="space-y-3 rounded-xl border border-border bg-background p-4">
      <h3 className="flex items-center gap-2 text-ui-base font-medium">
        <ShieldAlert size={16} />
        访问回收
        {state === "ready" ? (
          <span className="ml-auto text-ui-caption text-foreground-subtle">待清理 {pending.length}</span>
        ) : null}
      </h3>
      {state !== "ready" || !pending.length ? (
        <p role="status" className="text-ui-sm text-foreground-subtle">
          {state === "loading"
            ? "正在核对…"
            : state === "unavailable"
              ? "暂时无法核对，请检查本机 Bridge 连接"
              : "没有待清理的访问"}
        </p>
      ) : null}
      {pending.map((item) => (
        <div
          key={identity(item)}
          className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3"
        >
          <div className="min-w-0 flex-1 break-all">
            <div className="text-ui-sm font-medium">{item.name}</div>
            <div className="mt-1 text-ui-caption text-foreground-subtle">
              {item.projectId} · {item.environmentId}
            </div>
            <div className="mt-1 text-ui-caption">
              {item.kind === "cleanup" ? "连接残留" : item.checking ? "规则核销中" : "规则归属待核对"} · {item.ref}
            </div>
          </div>
          <Button size="sm" variant="outline" disabled={item.checking} onClick={() => locate(item)}>
            {item.checking ? "核销中" : item.kind === "network" ? "核对规则" : "查看残留"}
          </Button>
        </div>
      ))}
    </section>
  );
}

export function AccessInbox() {
  const { rows, selected } = useAttention();
  const [snoozed, setSnoozed] = useState<Record<string, number>>({});
  useEffect(() => {
    setError("");
  }, [selected]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let latest = 0;
    async function poll() {
      const seq = ++latest;
      clearTimeout(timer);
      try {
        const { items } = await accessRequest<{ items: Attention[] }>("access/inbox");
        if (
          !Array.isArray(items) ||
          items.some(
            (row) =>
              !row ||
              !row.ref ||
              !row.projectId ||
              !row.environmentId ||
              !["network", "review", "cleanup"].includes(row.kind),
          )
        )
          throw Error("invalid inbox");
        if (active && latest === seq)
          useAttention.setState((prev) => ({
            rows: items,
            state: "ready",
            selected:
              prev.selected && items.some((row) => identity(row) === identity(prev.selected!))
                ? prev.selected
                : undefined,
          }));
      } catch {
        if (active && latest === seq) useAttention.setState({ rows: [], selected: undefined, state: "unavailable" });
      }
      if (active && latest === seq) timer = setTimeout(() => void poll(), document.hidden ? 12000 : 3500);
    }
    const stop = useAccessNavigation.subscribe((next, prev) => {
      if (next.revision !== prev.revision) void poll();
    });
    void poll();
    return () => {
      stop();
      active = false;
      clearTimeout(timer);
      useAttention.setState({ rows: [], selected: undefined, state: "loading" });
    };
  }, []);
  const current = rows.find((v) => !(snoozed[identity(v)] && (snoozed[identity(v)] ?? 0) > Date.now()));
  const valid = rows.find((item) => selected && identity(item) === identity(selected));
  const hide = (item: Attention) => setSnoozed((prev) => ({ ...prev, [identity(item)]: Date.now() + 60000 }));
  async function reconcile(item: Attention) {
    if (busy || item.kind !== "network") return;
    setBusy(true);
    setError("");
    try {
      const root =
        "projects/" +
        encodeURIComponent(item.projectId) +
        "/environments/" +
        encodeURIComponent(item.environmentId) +
        "/access/";
      await accessRequest(root + "cleanup/" + encodeURIComponent(item.ref) + "/reconcile", {
        confirm: true,
        requestId: crypto.randomUUID(),
      });
      setSelected(undefined);
      useAccessNavigation.getState().invalidate();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {current ? (
        <aside
          role="status"
          className="fixed right-4 bottom-4 z-40 w-80 max-w-[calc(100vw-2rem)] space-y-2 rounded-xl border border-border bg-background p-4 text-ui-sm text-foreground shadow-lg"
        >
          <h3 className="flex items-center gap-2 font-medium">
            {current.kind === "review" ? <KeyRound size={16} /> : <ShieldAlert size={16} />}
            {current.kind === "review" ? "AI 申请只读访问" : "访问回收待核对"}
            <span className="ml-auto text-ui-caption tabular-nums">{rows.length} 项</span>
          </h3>
          <div className="break-all">{current.name}</div>
          <div className="break-all text-ui-caption text-foreground-subtle">
            {current.projectId} · {current.environmentId}
          </div>
          {current.sessionId ? <div className="break-all text-ui-caption">{current.sessionId} · 5 分钟</div> : null}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => hide(current)}>
              稍后提醒
            </Button>
            <Button
              size="sm"
              disabled={current.checking || busy}
              onClick={() => {
                locate(current);
                if (current.kind !== "network") hide(current);
              }}
            >
              {current.checking ? "核销中" : current.kind === "network" ? "核对规则" : "前往访问页"}
            </Button>
          </div>
        </aside>
      ) : null}
      <Dialog
        open={Boolean(valid)}
        onOpenChange={(open) => {
          if (!open) setSelected(undefined);
        }}
      >
        <DialogContent>
          <DialogTitle>核对并清理临时规则？</DialogTitle>
          <DialogDescription>
            {valid?.projectId} · {valid?.environmentId} · {valid?.ref}
            。仅撤销确认由该操作创建且无人使用的规则。外部规则保留。
          </DialogDescription>
          {error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSelected(undefined)}>
              取消
            </Button>
            <Button
              disabled={!valid || valid.checking || busy}
              variant="destructive"
              onClick={() => valid && void reconcile(valid)}
            >
              确认核销
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
