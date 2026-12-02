import { useMemo, useState, type ReactElement } from "react";
import { ChevronDown, ChevronUp, KeyRound, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { formatTime } from "../bridge.js";
import { Section, StatusPill, type Tone } from "./cards.js";

/**
 * 控制台任务列表：浏览器里发生的事，进度在这里。
 *
 * 它是"过程信息"，不是主功能：默认只显示 3 条，且需要你动手的任务排在最前。
 * 购买/收编这类功能区永远在它上面，避免一屏都是历史登录任务。
 */

export interface ConsoleTaskStep {
  id: string;
  title: string;
  detail?: string;
  channel: string;
  url?: string;
  manual?: boolean;
  expect?: string;
}

export interface ConsoleTask {
  id: string;
  kind: string;
  vendor_id: string;
  title: string;
  status: string;
  current_step: number;
  steps?: ConsoleTaskStep[];
  progress?: { step_id: string; status: string; note?: string; error?: string }[];
  result?: { ok: boolean; error?: string; artifacts?: Record<string, string> };
  created_at?: string;
}

const STATUS_LABEL: Record<string, string> = {
  DONE: "已完成",
  SUCCEEDED: "成功",
  FAILED: "失败",
  PENDING: "排队中",
  CLAIMED: "已领取",
  RUNNING: "执行中",
  AWAITING_OPERATOR: "等你确认",
  EXPIRED: "已过期",
  CANCELLED: "已取消",
  CANCELED: "已取消",
};

const STATUS_TONE: Record<string, Tone> = {
  DONE: "success",
  SUCCEEDED: "success",
  FAILED: "danger",
  PENDING: "primary",
  CLAIMED: "primary",
  RUNNING: "primary",
  AWAITING_OPERATOR: "warning",
  EXPIRED: "neutral",
  CANCELLED: "neutral",
  CANCELED: "neutral",
};

/** 需要人动手的排最前，其余按时间倒序；历史任务不抢注意力。 */
const STATUS_WEIGHT: Record<string, number> = {
  AWAITING_OPERATOR: 0,
  RUNNING: 1,
  CLAIMED: 2,
  PENDING: 3,
};

const ACTIVE_STATUSES = new Set(["AWAITING_OPERATOR", "RUNNING", "CLAIMED", "PENDING"]);

export function CloudTaskList(props: {
  tasks: ConsoleTask[];
  busy: string;
  onAdvance: (task: ConsoleTask) => void;
}): ReactElement | null {
  const [expanded, setExpanded] = useState(false);

  const sorted = useMemo(
    () =>
      [...props.tasks].sort((left, right) => {
        const weight = (STATUS_WEIGHT[left.status] ?? 9) - (STATUS_WEIGHT[right.status] ?? 9);
        if (weight !== 0) return weight;
        return (right.created_at ?? "").localeCompare(left.created_at ?? "");
      }),
    [props.tasks],
  );

  if (!sorted.length) return null;

  const activeCount = sorted.filter((task) => ACTIVE_STATUSES.has(task.status)).length;
  const visible = expanded ? sorted : sorted.slice(0, 3);

  return (
    <Section
      title="控制台任务"
      description={
        activeCount
          ? `${activeCount} 个任务需要你确认；其余是历史记录。`
          : "历史记录；需要你动手的任务会排在最前。"
      }
      actions={<StatusPill tone={activeCount ? "warning" : "neutral"}>{activeCount ? `${activeCount} 待处理` : `${sorted.length} 条`}</StatusPill>}
    >
      <div className="grid gap-2">
        {visible.map((task) => {
          const steps = task.steps ?? [];
          const done = task.progress?.filter((item) => item.status === "DONE").length ?? task.current_step;
          const fatal = task.status === "FAILED";
          // 旧任务会把状态前缀写进 error（如 "AWAITING_OPERATOR: …"）；去掉前缀再展示。
          const note = (task.result?.error ?? "").replace(/^[A-Z_]{3,}:\s*/, "");
          return (
            <div key={task.id} className="rounded-xl border border-border bg-background p-3">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill tone={STATUS_TONE[task.status] ?? "neutral"} dot={task.status !== "DONE" && task.status !== "SUCCEEDED"}>
                  {STATUS_LABEL[task.status] ?? task.status}
                </StatusPill>
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{task.title}</span>
                <span className="text-[10px] text-foreground-subtle">{formatTime(task.created_at)}</span>
                {task.status === "AWAITING_OPERATOR" ? (
                  <Button size="sm" variant="outline" onClick={() => props.onAdvance(task)} disabled={props.busy === task.id}>
                    我已完成
                  </Button>
                ) : null}
              </div>
              {steps.length ? (
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  {steps.map((step, index) => {
                    const state = index < done ? "done" : index === done ? "active" : "todo";
                    return (
                      <span
                        key={step.id}
                        title={step.detail || step.expect}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px]",
                          state === "done" && "border-emerald-500/30 bg-emerald-500/10 text-emerald-600",
                          state === "active" && "border-primary/40 bg-primary/10 text-primary",
                          state === "todo" && "border-border text-foreground-subtle",
                        )}
                      >
                        {step.manual ? <KeyRound className="size-2.5" /> : <Terminal className="size-2.5" />}
                        {step.title}
                      </span>
                    );
                  })}
                </div>
              ) : null}
              {note ? (
                <p className={cn("mt-2 text-[10px] leading-relaxed", fatal ? "text-destructive" : "text-amber-600")}>
                  {note}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>

      {sorted.length > 3 ? (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="mt-2 inline-flex items-center gap-1 text-[10px] text-foreground-subtle transition-colors hover:text-foreground"
        >
          {expanded ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
          {expanded ? "收起历史任务" : `展开全部（${sorted.length}）`}
        </button>
      ) : null}
    </Section>
  );
}
