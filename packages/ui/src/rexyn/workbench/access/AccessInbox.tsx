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
  sessionId?: string;
};

export function AccessInbox() {
  const [rows, setRows] = useState<Attention[]>([]);
  const [snoozed, setSnoozed] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<Attention>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const { items } = await accessRequest<{ items: Attention[] }>("access/inbox");
        if (active) setRows(Array.isArray(items) ? items : []);
      } catch {
        if (active) setRows([]);
      }
      if (active) timer = setTimeout(() => void poll(), document.hidden ? 12000 : 3500);
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);
  const current = rows.find((v) => !(snoozed[v.ref] && (snoozed[v.ref] ?? 0) > Date.now()));
  const valid = rows.find((item) => item.ref === selected?.ref);
  const hide = (item: Attention) => setSnoozed((prev) => ({ ...prev, [item.ref]: Date.now() + 60000 }));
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
      setRows((prev) => prev.filter((row) => row.ref !== item.ref));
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
              onClick={() => {
                if (current.kind === "network") {
                  setSelected(current);
                  setError("");
                  return;
                }
                useAccessNavigation
                  .getState()
                  .navigate?.({
                    projectId: current.projectId,
                    environmentId: current.environmentId,
                    entryId: current.entryId,
                    approvalId: current.approvalId,
                    previewId: current.kind === "review" ? current.ref : undefined,
                  });
                hide(current);
              }}
            >
              {current.kind === "network" ? "核对规则" : "前往访问页"}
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
            <Button disabled={!valid || busy} variant="destructive" onClick={() => valid && void reconcile(valid)}>
              确认核销
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
