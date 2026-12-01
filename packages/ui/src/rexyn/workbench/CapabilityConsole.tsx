import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { Boxes, Play, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText } from "../bridge.js";
import { Empty, Notice, Panel, TABLE_CELL, TABLE_HEAD } from "../ui.js";

/**
 * 能力台：同一个能力既能被计划调用，也能在这里单独使用。
 *
 * 单独调用的产物进入「未归属」，必须显式收编到某个项目环境才算有主；这是
 * 「资源必须回答我是谁的」在 UI 上的落地。
 */

interface InventoryItem {
  id: string;
  kind: string;
  name?: string;
  region?: string;
  status?: string;
  assigned: boolean;
  ownership: { project?: string; env?: string; run?: string };
}

interface Environment {
  id: string;
  name: string;
}

const DESTRUCTIVE_ACTIONS = new Set(["buy", "release", "terminate"]);

export function CapabilityConsole(props: {
  projects: { id: string; name: string }[];
  onOpenExisting: () => void;
  onOpenVault: () => void;
}): ReactElement {
  const [capabilities, setCapabilities] = useState<string[]>([]);
  const [matrix, setMatrix] = useState<Record<string, Record<string, string>>>({});
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [selectedCapability, setSelectedCapability] = useState("");
  const [action, setAction] = useState("list");
  const [input, setInput] = useState("{}");
  const [result, setResult] = useState("");
  const [projectId, setProjectId] = useState(props.projects[0]?.id ?? "");
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [envId, setEnvId] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const reload = useCallback(async () => {
    setError("");
    try {
      const [capabilityPayload, inventoryPayload] = await Promise.all([
        bridge<{ capabilities: string[]; matrix: Record<string, Record<string, string>> }>("/api/v2/capabilities"),
        bridge<{ items: InventoryItem[] }>("/api/v2/inventory").catch(() => ({ items: [] })),
      ]);
      setCapabilities(capabilityPayload.capabilities ?? []);
      setMatrix(capabilityPayload.matrix ?? {});
      setItems(inventoryPayload.items ?? []);
      const first = capabilityPayload.capabilities?.[0];
      if (!selectedCapability && first) {
        setSelectedCapability(first);
      }
    } catch (cause) {
      setError(errorText(cause));
    }
  }, [selectedCapability]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!projectId) {
      setEnvironments([]);
      setEnvId("");
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const payload = await bridge<{ environments: Environment[] }>(
          `/api/v2/projects/${encodeURIComponent(projectId)}/environments`,
        );
        if (!alive) return;
        setEnvironments(payload.environments ?? []);
        setEnvId(payload.environments?.[0]?.id ?? "");
      } catch {
        if (alive) setEnvironments([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [projectId]);

  const actions = useMemo(() => Object.keys(matrix[selectedCapability] ?? {}), [matrix, selectedCapability]);
  const unassigned = useMemo(() => items.filter((item) => !item.assigned), [items]);

  const invoke = useCallback(async () => {
    if (!selectedCapability || !action) return;
    setBusy("invoke");
    setError("");
    setResult("");
    try {
      let payload: Record<string, unknown> = {};
      if (input.trim()) {
        payload = JSON.parse(input) as Record<string, unknown>;
      }
      const response = await bridge<{ result: unknown }>(
        `/api/v2/capabilities/${encodeURIComponent(selectedCapability)}/${encodeURIComponent(action)}`,
        "POST",
        payload,
      );
      setResult(JSON.stringify(response.result, null, 2));
      await reload();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy("");
    }
  }, [action, input, reload, selectedCapability]);

  const adopt = useCallback(
    async (id: string) => {
      if (!projectId || !envId) {
        setError("先选择项目与环境，未归属资源才能收编");
        return;
      }
      setBusy("adopt:" + id);
      try {
        await bridge(`/api/v2/inventory/${encodeURIComponent(id)}/assign`, "POST", {
          projectId,
          environmentId: envId,
        });
        setNotice("资源已收编；现在它能回答自己属于哪个项目环境。");
        await reload();
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        setBusy("");
      }
    },
    [envId, projectId, reload],
  );

  return (
    <div className="space-y-3">
      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="ok">{notice}</Notice> : null}

      <Panel
        title="独立调用"
        description="购买与释放不能在这里直接执行：它们必须走计划与审批。其余动作可以单独用，产物进入未归属。"
        actions={
          <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => void reload()}>
            <RefreshCw className="size-3.5" />
            刷新
          </Button>
        }
      >
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-[11px] text-foreground-subtle">
            能力
            <select
              value={selectedCapability}
              onChange={(event) => {
                setSelectedCapability(event.target.value);
                const first = Object.keys(matrix[event.target.value] ?? {})[0] ?? "";
                setAction(first);
              }}
              className="ml-2 rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
            >
              {capabilities.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-[11px] text-foreground-subtle">
            动作
            <select
              value={action}
              onChange={(event) => setAction(event.target.value)}
              className="ml-2 rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
            >
              {(actions.length ? actions : ["default"]).map((name) => (
                <option key={name} value={name}>
                  {name} {matrix[selectedCapability]?.[name] ? `· ${matrix[selectedCapability][name]}` : ""}
                </option>
              ))}
            </select>
          </label>
          {DESTRUCTIVE_ACTIONS.has(action) ? (
            <Badge variant="outline" className="text-[10px] border-destructive/40 text-destructive">
              需要审批
            </Badge>
          ) : null}
        </div>
        <textarea
          value={input}
          onChange={(event) => setInput(event.target.value)}
          rows={5}
          spellCheck={false}
          className="mt-2 w-full rounded-md border border-border bg-background px-2 py-1.5 font-mono text-[11px] text-foreground"
          placeholder='{"region": "ap-guangzhou"}'
        />
        <div className="mt-2 flex items-center gap-2">
          <Button type="button" size="sm" className="gap-1.5" disabled={busy === "invoke" || !selectedCapability} onClick={() => void invoke()}>
            <Play className="size-3.5" />
            执行
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={props.onOpenExisting}>
            打开完整控制台
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={props.onOpenVault}>
            查看凭据
          </Button>
        </div>
        {result ? (
          <pre className="mt-2 max-h-64 overflow-auto rounded-md border border-border bg-surface p-2 text-[11px] text-foreground">
            {result}
          </pre>
        ) : null}
      </Panel>

      <Panel
        title="未归属产物"
        description="能力台单独创建的资源没有项目归属；选中项目与环境后可以收编。"
        actions={
          <div className="flex items-center gap-1.5">
            <select
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              className="rounded-md border border-border bg-background px-2 py-1 text-[11px] text-foreground"
            >
              <option value="">选择项目</option>
              {props.projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
            <select
              value={envId}
              onChange={(event) => setEnvId(event.target.value)}
              className="rounded-md border border-border bg-background px-2 py-1 text-[11px] text-foreground"
            >
              <option value="">选择环境</option>
              {environments.map((env) => (
                <option key={env.id} value={env.id}>
                  {env.name}
                </option>
              ))}
            </select>
          </div>
        }
      >
        {unassigned.length === 0 ? (
          <Empty>没有未归属资源。</Empty>
        ) : (
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>资源</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>类型</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>状态</th>
                <th className={cn(TABLE_HEAD, "px-2 py-1.5")}>操作</th>
              </tr>
            </thead>
            <tbody>
              {unassigned.map((item) => (
                <tr key={item.id}>
                  <td className={cn(TABLE_CELL, "px-2 py-1 font-mono text-[10px]")}>{item.id}</td>
                  <td className={cn(TABLE_CELL, "px-2 py-1 text-[11px]")}>{item.kind}</td>
                  <td className={cn(TABLE_CELL, "px-2 py-1 text-[11px]")}>{item.status || "—"}</td>
                  <td className={cn(TABLE_CELL, "px-2 py-1")}>
                    <Button type="button" variant="outline" size="sm" disabled={busy === "adopt:" + item.id} onClick={() => void adopt(item.id)}>
                      <Boxes className="size-3.5" />
                      收编
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}
