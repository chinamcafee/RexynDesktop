/**
 * 消息里的工具名 chip。
 *
 * 背景：会话文本里经常出现 `AskUserQuestion`、`rexyn_cloud_approve` 这类工具名，
 * 默认渲染成行内代码后，和普通代码片段长得一模一样——用户看不出「这里会弹提问卡」
 * 还是「这里会弹审批卡」。这里按工具类型给出稳定的视觉标识：
 *
 * - 提问类（AskUserQuestion）：会打断当前流程、需要用户回答；
 * - 审批类（rexyn_cloud_approve）：会弹审批卡，涉及花钱或不可逆操作；
 * - 普通工具：中性色，仅做「这是一个工具」的提示。
 *
 * 只识别白名单里的名字，其余行内代码原样渲染，不改变既有排版。
 */
import { MessageCircleQuestion, ShieldCheck, Wrench } from "lucide-react";
import type { ReactElement } from "react";
import { cn } from "@/components/lib/utils.js";

export type RexynToolTone = "ask" | "approve" | "tool";

interface RexynToolMeta {
  tone: RexynToolTone;
  /** 悬停说明，告诉用户点下去会发生什么。 */
  hint: string;
}

const TOOL_META: Record<string, RexynToolMeta> = {
  rexyn_access_list: {tone:"tool",hint:"核对受托会话与可见服务"},
  rexyn_access_preview: {tone:"tool",hint:"预检委托范围"},
  rexyn_access_open: {tone:"tool",hint:"接入已授权连接"},
  rexyn_access_inspect: {tone:"tool",hint:"受限查询"},
  rexyn_access_status: {tone:"tool",hint:"查看访问状态"},
  rexyn_access_release: {tone:"tool",hint:"释放受托访问"},
  AskUserQuestion: { tone: "ask", hint: "会弹出提问卡，需要你回答后才继续" },
  rexyn_cloud_approve: { tone: "approve", hint: "会弹出审批卡，需要你批准后才执行" },
  rexyn_cloud_verify: { tone: "tool", hint: "校验云账号密钥是否可用" },
  rexyn_project_dependencies: { tone: "tool", hint: "读取项目依赖关系" },
  rexyn_project_providers: { tone: "tool", hint: "列出可提供依赖的项目" },
  rexyn_preview_dependency: { tone: "tool", hint: "预览依赖绑定结果" },
  rexyn_bind_dependency: { tone: "tool", hint: "绑定项目依赖" },
  rexyn_publish_service: { tone: "tool", hint: "发布可被其它项目依赖的服务" },
};

const TONE_CLASS: Record<RexynToolTone, string> = {
  ask: "border-sky-500/40 bg-sky-500/10 text-sky-600 dark:text-sky-300",
  approve: "border-amber-500/45 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  tool: "border-border bg-surface text-foreground-subtle",
};

const TONE_ICON = {
  ask: MessageCircleQuestion,
  approve: ShieldCheck,
  tool: Wrench,
} as const;

/** 命中白名单时返回元数据，否则返回 null（调用方保持原样渲染）。 */
export function rexynToolMetaFor(text: string): RexynToolMeta | null {
  return TOOL_META[text.trim()] ?? null;
}

export function RexynToolChip({
  name,
  tone,
  hint,
}: {
  name: string;
  tone: RexynToolTone;
  hint?: string;
}): ReactElement {
  const Icon = TONE_ICON[tone];
  return (
    <span
      title={hint}
      className={cn(
        "mx-0.5 inline-flex max-w-full items-center gap-1 rounded-full border px-1.5 py-0.5 align-baseline font-mono text-[11px] leading-[1.5] whitespace-nowrap",
        TONE_CLASS[tone],
      )}
    >
      <Icon className="size-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{name}</span>
    </span>
  );
}
