import { useEffect, useState } from "react";
import { ChevronRight, History, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import type { AccessEvent } from "@/rexyn/access/rexynAccessStore.js";
import { accessRequest, problem } from "@/rexyn/access/useRexynAccess.js";
import { StatusPill } from "../cards.js";
import { Fact, actions, label, time } from "./accessPresentation.js";

const phases = [
  ["", "全部阶段"],
  ["entry", "登记"],
  ["approval", "审批"],
  ["connection", "连接"],
  ["binding", "委托与客户端"],
  ["network", "网络"],
  ["control", "控制权"],
];
const outcomes = [
  ["", "全部结果"],
  ["attention", "需核对"],
  ["pending", "进行中"],
  ["settled", "已处理"],
];
const ranges = [
  ["", "全部时间"],
  ["1", "最近一小时"],
  ["24", "最近一天"],
  ["168", "最近七天"],
];
const PAGE_SIZE = 20;
type Page = { items: AccessEvent[]; total: number; nextCursor: string; eventWatermark: number };

function HistoryFilter({
  name,
  choices,
  value,
  choose,
}: {
  name: string;
  choices: string[][];
  value: string;
  choose: (value: string) => void;
}) {
  return (
    <select
      className="min-h-8 max-w-full rounded-md border border-border bg-background px-2 py-1 text-ui-sm"
      value={value}
      aria-label={name}
      onChange={(e) => choose(e.target.value)}
    >
      {choices.map(([id, title]) => (
        <option value={id} key={id}>
          {title}
        </option>
      ))}
    </select>
  );
}
function source(actor: string) {
  return actor === "system"
    ? "系统"
    : actor === "gateway"
      ? "联调代理"
      : actor?.startsWith("agent-")
        ? "会话 " + actor.slice(-8)
        : "本机操作员";
}

export function AccessHistory({
  project,
  env,
  operation,
  watermark,
}: {
  project: string;
  env: string;
  operation?: string;
  watermark: number;
}) {
  const [phase, setPhase] = useState("");
  const [outcome, setOutcome] = useState("");
  const [range, setRange] = useState("");
  const [since, setSince] = useState("");
  const [cursor, setCursor] = useState(0);
  const [through, setThrough] = useState(watermark);
  const [op, show] = useState(operation);
  const [request, setRequest] = useState(0);
  const [result, finish] = useState<Page>();
  const [message, explain] = useState("");
  const reset = () => {
    setCursor(0);
    setThrough(watermark);
    setRequest((v) => v + 1);
  };
  const change = (set: (x: string) => void) => (v: string) => {
    reset();
    show(undefined);
    set(v);
  };
  useEffect(() => {
    let current = true;
    finish(undefined);
    explain("");
    const query = new URLSearchParams({
      order: "desc",
      phase: op ? "" : phase,
      outcome: op ? "" : outcome,
      since: op ? "" : since,
      operationId: op ?? "",
      through: String(through),
      cursor: String(cursor),
      limit: String(PAGE_SIZE),
    });
    const url =
      "projects/" +
      encodeURIComponent(project) +
      "/environments/" +
      encodeURIComponent(env) +
      "/access/events?" +
      query.toString();
    void accessRequest<Page>(url)
      .then((page) => {
        if (!current) return;
        if (
          page.eventWatermark !== through ||
          !Array.isArray(page.items) ||
          !Number.isSafeInteger(page.total) ||
          page.items.some((e) => e.seq > through || (op && e.operationId !== op))
        ) {
          explain("当前版本无法核实事件水位，请刷新记录。");
          return;
        }
        finish(page);
      })
      .catch(() => {
        if (current) explain("记录暂不可用，重新读取当前环境后再核对。");
      });
    return () => {
      current = false;
    };
  }, [phase, outcome, since, through, cursor, project, env, op, request]);
  return (
    <section aria-label="操作记录" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {op ? (
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                show(undefined);
                reset();
              }}
            >
              全部记录
            </Button>
            <span className="break-all text-ui-caption">操作 {op}</span>
          </>
        ) : (
          <>
            <HistoryFilter name="记录阶段" choices={phases} value={phase} choose={change(setPhase)} />
            <HistoryFilter name="记录结果" choices={outcomes} value={outcome} choose={change(setOutcome)} />
            <HistoryFilter
              name="记录时间"
              choices={ranges}
              value={range}
              choose={change((v) => {
                setRange(v);
                setSince(v ? new Date(Date.now() - Number(v) * 3600000).toISOString() : "");
              })}
            />
          </>
        )}
        {result ? <span className="text-ui-caption text-foreground-subtle">{result.total} 条</span> : null}
        {(watermark > through || message) && (
          <Button size="sm" variant="outline" onClick={reset}>
            刷新记录
          </Button>
        )}
      </div>
      {message ? (
        <div role="alert">{message}</div>
      ) : !result ? (
        <div className="flex items-center gap-1.5" role="status">
          <Loader2 size={14} className="animate-spin motion-reduce:animate-none" />
          读取记录…
        </div>
      ) : !result.items.length ? (
        <div className="rounded-xl border border-border p-4 text-ui-sm">{op ? "未找到对应操作" : "暂无操作记录"}</div>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {result.items.map((event) => {
            const detail = op === event.operationId;
            const bad = ["failed", "denied", "unknown", "cleanup_pending"].includes(event.state);
            return (
              <article key={event.seq}>
                <button
                  type="button"
                  className="flex min-h-12 w-full flex-wrap items-center gap-3 px-3 py-2 text-left text-ui-sm hover:bg-surface focus-visible:outline-offset-[-3px]"
                  aria-expanded={detail}
                  onClick={() => {
                    show(detail ? undefined : event.operationId);
                    setCursor(0);
                  }}
                >
                  <time dateTime={event.occurredAt} className="tabular-nums text-foreground-subtle">
                    {time(event.occurredAt)}
                  </time>
                  <div className="min-w-24 flex-1 break-all">
                    <div className="font-medium">{actions[event.action] ?? label(event.action)}</div>
                    <span className="text-ui-caption text-foreground-subtle">
                      {source(event.actor)} · {event.operationId.slice(-10)}
                    </span>
                  </div>
                  <StatusPill tone={bad ? "warning" : "neutral"} className="text-ui-xs">
                    {label(event.state)}
                  </StatusPill>
                  <ChevronRight size={14} className={detail ? "rotate-90" : undefined} />
                </button>
                {detail ? (
                  <dl className="space-y-1 bg-surface px-4 py-2">
                    <Fact name="操作编号">{event.operationId}</Fact>
                    <Fact name="证据时间">{new Date(event.occurredAt).toLocaleString("zh-CN", { hour12: false })}</Fact>
                    {event.generation ? (
                      <Fact name="连接">
                        {event.leaseId} · 第 {event.generation} 代
                      </Fact>
                    ) : null}
                    {event.reason ? <Fact name="结果依据">{actions[event.reason] ?? problem(event.reason)}</Fact> : null}
                    {bad ? (
                      <Fact name="下一步">
                        {event.state === "cleanup_pending" || event.reason === "network_unknown"
                          ? "先核对待清理项"
                          : "刷新服务并重新预检"}
                      </Fact>
                    ) : null}
                  </dl>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
      {result && result.total > PAGE_SIZE ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <History size={14} />
          <span className="text-ui-caption">
            {1 + Math.floor(cursor / PAGE_SIZE)} / {Math.ceil(result.total / PAGE_SIZE)}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={!cursor}
            onClick={() => setCursor(Math.max(0, cursor - PAGE_SIZE))}
          >
            上一页
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!result.nextCursor}
            onClick={() => setCursor(Number(result.nextCursor))}
          >
            下一页
          </Button>
        </div>
      ) : null}
    </section>
  );
}
