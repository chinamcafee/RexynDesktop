import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Dialog, DialogHeader, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog.js";
import { accessRequest } from "@/rexyn/access/useRexynAccess.js";
import { type AccessFocus, useAccessNavigation } from "@/rexyn/access/rexynAccessStore.js";

type Hit = AccessFocus & { name: string; projectName: string; environmentName: string; active: number; pending: number };
function state(hit: Hit) {
  return hit.pending ? "待清理" : hit.active ? "连接中 · " + hit.active : "未连接";
}
export function VaultAccessLink({ entryRef }: { entryRef: string }) {
  const navigate = useAccessNavigation((s) => s.navigate);
  const [matches, show] = useState<Hit[]>([]);
  const [hint, report] = useState("检查中");
  const [open, choose] = useState(false);
  const mounted = useRef(false);
  const request = useRef(0);
  const lookup = useCallback(
    async (enter?: boolean) => {
      const id = ++request.current;
      try {
        const { items } = await accessRequest<{ items: Hit[] }>("access/resolve", {
          entryId: entryRef,
          requestId: crypto.randomUUID(),
        });
        if (!mounted.current || request.current !== id) return;
        if (!Array.isArray(items)) throw Error("invalid response");
        const sorted = items
          .slice()
          .sort((a, b) =>
            [a.projectId, a.environmentId, a.entryId]
              .join("/")
              .localeCompare([b.projectId, b.environmentId, b.entryId].join("/")),
          );
        show(sorted);
        const first = sorted[0];
        report(sorted.length > 1 ? "多个环境" : !first ? (enter ? "暂无关联" : "") : state(first));
        if (!enter || !first) return;
        if (sorted.length === 1)
          navigate?.({
            source: "vault",
            projectId: first.projectId,
            environmentId: first.environmentId,
            entryId: first.entryId,
          });
        else choose(true);
      } catch {
        if (mounted.current && id === request.current) {
          report("旧版或离线");
          show([]);
          choose(false);
        }
      }
    },
    [navigate, entryRef],
  );
  useEffect(() => {
    mounted.current = true;
    let timer: ReturnType<typeof setTimeout>;
    let alive = true;
    const poll = async () => {
      await lookup();
      if (alive) timer = setTimeout(() => void poll(), 8000);
    };
    const stop = useAccessNavigation.subscribe((next, prev) => {
      if (next.revision !== prev.revision) void lookup();
    });
    void poll();
    return () => {
      mounted.current = false;
      alive = false;
      stop();
      clearTimeout(timer);
    };
  }, [lookup]);
  return (
    <>
      <button
        type="button"
        disabled={!navigate}
        className="rounded-md border border-white/20 px-2 py-1 text-xs text-zinc-100 hover:bg-white/10 focus-visible:outline-2"
        onClick={(e) => {
          e.stopPropagation();
          void lookup(true);
        }}
      >
        关联访问
      </button>
      <span role="status" className="text-xs text-zinc-200">
        {hint}
      </span>
      <Dialog open={open} onOpenChange={choose}>
        <DialogContent className="max-h-[85vh] overflow-auto sm:max-w-lg" onClick={(e) => e.stopPropagation()}>
          <DialogHeader>
            <DialogTitle>选择关联环境</DialogTitle>
            <DialogDescription>仅定位到所选服务，默认 kubeconfig 保持不变。</DialogDescription>
          </DialogHeader>
          {matches.map((hit) => (
            <button
              key={[hit.projectId, hit.environmentId, hit.entryId].join("/")}
              className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-border p-3 text-left hover:bg-surface focus-visible:outline-2"
              onClick={() => {
                choose(false);
                navigate?.({
                  source: "vault",
                  projectId: hit.projectId,
                  environmentId: hit.environmentId,
                  entryId: hit.entryId,
                });
              }}
            >
              <span className="min-w-0 space-y-1">
                <span className="block break-all text-ui-sm font-medium">
                  {hit.projectName} · {hit.environmentName} · {hit.name}
                </span>
                <span className="block break-all font-mono text-ui-caption text-foreground-subtle">
                  {hit.projectId} / {hit.environmentId} / {hit.entryId}
                </span>
              </span>
              <span className="shrink-0 text-ui-caption">{state(hit)}</span>
              <ChevronRight size={14} />
            </button>
          ))}
        </DialogContent>
      </Dialog>
    </>
  );
}

type DeleteTarget = { origin: string; paths: string[] };
// Only project-owned entries are eligible for managed service bindings.
// A preview never authorizes a delete. Bridge repeats its own dependency check.
export function useVaultAccessImpact(target: DeleteTarget | null | undefined) {
  const [result, report] = useState<{ target: DeleteTarget; text: string; blocked: boolean }>();
  useEffect(() => {
    if (!target || !target.origin.startsWith("project:")) {
      report(undefined);
      return;
    }
    let active = true;
    const refresh = async () => {
      let activeCount = 0,
        registered = 0,
        pending = 0,
        bindings = 0;
      const refs = new Set<string>();
      for (const path of new Set(target.paths)) {
        if (!active) return;
        const response = await accessRequest<{ items: (Hit & { registered: boolean; bindings: number })[] }>(
          "access/resolve",
          {
            entryId: target.origin + "\u0000" + path,
            requestId: crypto.randomUUID(),
          },
        );
        if (!Array.isArray(response.items)) throw Error("unavailable");
        for (const item of response.items) {
          if (
            !item.entryId ||
            !item.environmentId ||
            "project:" + item.projectId !== target.origin ||
            typeof item.registered !== "boolean" ||
            ![item.bindings, item.active, item.pending].every((n) => Number.isSafeInteger(n) && n >= 0)
          )
            throw Error("invalid impact");
          const key = JSON.stringify([item.projectId, item.environmentId, item.entryId]);
          if (refs.has(key)) continue;
          refs.add(key);
          activeCount += item.active;
          registered += Number(item.registered);
          pending += item.pending;
          bindings += item.bindings;
        }
      }
      const blocked = registered + activeCount + bindings + pending > 0;
      const text =
        "受管条目 " +
        registered +
        " · 活动连接 " +
        activeCount +
        " · 使用者 " +
        bindings +
        " · 待清理 " +
        pending +
        (blocked ? "。请先回收连接并退役关联条目。" : "");
      if (active) report({ target, text, blocked });
    };
    void refresh().catch(() => {
      if (active) report({ target, text: "无法核对访问关联，请检查本机 Bridge 后重试。", blocked: true });
    });
    return () => {
      active = false;
    };
  }, [target]);
  if (!target?.origin.startsWith("project:")) return { text: "", blocked: false };
  if (!result || result.target !== target) return { text: "正在核对关联访问…", blocked: true };
  return result;
}
