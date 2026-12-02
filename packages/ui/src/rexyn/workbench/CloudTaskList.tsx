import type { ReactElement } from "react";
import { KeyRound, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import { formatTime } from "../bridge.js";
import { Section, StatusPill, type Tone } from "./cards.js";

/**
 * 控制台任务列表：浏览器里发生的事，进度在这里。
 *
 * 拆成独立组件有两个原因：RexynCloudPanel 已经太长；任务卡是纯展示 + 一个
 * "我已完成"，不该和采购状态机混在一个文件里。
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
};

const STATUS_TONE: Record<string, Tone> = {
  DONE: "success",
  SUCCEEDED: "success",
  FAILED: "danger",
  PENDING: "primary",
  CLAIMED: "primary",
  RUNNING: "primary",
  AWAITING_OPERATOR: "warning",
};

export function CloudTaskList(props: {
  tasks: ConsoleTask[];
  busy: string;
  onAdvance: (task: ConsoleTask) => void;
}): ReactElement | null {
  if (!props.tasks.length) return null;
  return (
    <Section title="控制台任务" description="浏览器里发生的事，进度在这里；需要你动手的步骤会标出来。">
      <div className="grid gap-2">
        {props.tasks.slice(0, 6).map((task) => {
          const steps = task.steps ?? [];
          const done = task.progress?.filter((item) => item.status === "DONE").length ?? task.current_step;
          return (
            <div key={task.id} className="rounded-xl border border-border bg-background p-3">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill tone={STATUS_TONE[task.status] ?? "neutral"} dot>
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
              {task.result?.error ? <p className="mt-2 text-[10px] text-destructive">{task.result.error}</p> : null}
            </div>
          );
        })}
      </div>
    </Section>
  );
}
