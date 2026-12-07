/**
 * 会话调试镜像（渲染层）。
 *
 * 会话的权威投影是 `SessionDataLayer.acquire()` 出来的 store：其中 rows 已经
 * 解码成「用户输入 / 正文 / 思考 / 工具调用」。这里把新增的行渲染成 Markdown，
 * 通过 IPC 交给主进程写到 `~/.RexynDesktop/debugLog/<sessionId>/`。
 *
 * 设计取舍：
 * - 只写终态行（streaming 中间态跳过），否则一个回答会被逐字追加几十次；
 * - 按 rowId 去重，同一行重复渲染不会重复落盘；
 * - 任何异常都吞掉：调试镜像不能反过来影响会话。
 */
import type { ConversationProjectionStore } from "@/v4/conversationProjectionStore.js";
import { SessionDataLayer } from "@/v4/sessionDataLayer.js";

interface DebugLogEntry {
  at: string;
  kind: string;
  rowId?: string;
  text?: string;
}

interface DebugLogAppendPayload {
  sessionId: string;
  markdown: string;
  entries: DebugLogEntry[];
}

const HEADINGS: Record<string, string> = {
  userInput: "用户输入",
  assistantText: "助手回复",
  reasoning: "思考过程",
  toolCall: "工具调用",
  artifact: "产物",
  subagent: "子代理",
  hookInvocation: "Hook",
  turnHeader: "轮次",
  timelineMarker: "时间线标记",
};

const TERMINAL_TOOL_STATUS = new Set(["success", "error", "cancelled"]);
const installed = new WeakSet<ConversationProjectionStore>();
/** sessionId -> 已写过的 rowId（按渲染内容指纹，允许内容追加后再写一次）。 */
const written = new Map<string, Map<string, number>>();

export function installSessionDebugMirror(): void {
  SessionDataLayer.onStoreAcquired = (sessionId, store) => {
    if (installed.has(store)) return;
    installed.add(store);
    const flush = () => {
      try {
        mirror(sessionId, store);
      } catch {
        // 静默：调试镜像的失败不该冒泡到会话。
      }
    };
    store.subscribe(flush);
    flush();
  };
}

function mirror(sessionId: string, store: ConversationProjectionStore): void {
  if (!window.rexyn?.debugLogAppend) return;
  const rows = store.getState().snapshot?.rows?.window ?? [];
  if (rows.length === 0) return;
  const seen = written.get(sessionId) ?? new Map<string, number>();
  written.set(sessionId, seen);

  const entries: DebugLogEntry[] = [];
  let markdown = "";
  for (const row of rows as Array<Record<string, unknown>>) {
    const kind = String(row["kind"] ?? "");
    if (!HEADINGS[kind]) continue;
    if (!isTerminal(row)) continue;

    const rowId = String(row["rowId"] ?? row["id"] ?? row["toolCallId"] ?? "");
    if (!rowId) continue;
    const text = renderRow(kind, row);
    const fingerprint = text.length;
    // 同一行内容没变就跳过；流式文本增长时允许补写一次最终态。
    if (seen.get(rowId) === fingerprint) continue;
    seen.set(rowId, fingerprint);

    const at = formatLocal(new Date());
    entries.push({ at, kind, rowId, text });
    markdown += `\n### ${HEADINGS[kind]} · ${at}\n\n${text}\n`;
  }
  if (entries.length === 0) return;
  void window.rexyn.debugLogAppend({ sessionId, markdown, entries });
}

function isTerminal(row: Record<string, unknown>): boolean {
  const kind = String(row["kind"] ?? "");
  const state = String(row["state"] ?? "");
  const status = String(row["status"] ?? "");
  if (kind === "toolCall") return TERMINAL_TOOL_STATUS.has(status);
  if (kind === "artifact" || kind === "subagent" || kind === "hookInvocation") {
    return status === "" || status === "success" || status === "error";
  }
  return state === "complete" || state === "interrupted" || state === "failed" || state === "";
}

function renderRow(kind: string, row: Record<string, unknown>): string {
  const text = asText(row["text"]);
  switch (kind) {
    case "userInput": {
      const attachments = (row["attachments"] as Array<Record<string, unknown>> | undefined) ?? [];
      const lines = attachments.map((item) => {
        const name = asText(item["fileName"]) || "附件";
        const mime = asText(item["mime"]);
        const bytes = typeof item["bytes"] === "number" ? `${Math.round(item["bytes"] / 1024)} KB` : "";
        const ref = asText(item["ref"]);
        return `- ${name} ${mime}${bytes ? ` · ${bytes}` : ""}${ref ? ` · ref=${ref}` : ""}`;
      });
      return `${fence(text)}${lines.length ? `\n附件：\n${lines.join("\n")}` : ""}`;
    }
    case "assistantText":
    case "reasoning":
      return fence(text);
    case "toolCall": {
      const name = asText(row["toolName"]) || "unknown";
      const status = asText(row["status"]);
      const input = row["input"] ?? row["inputText"];
      const error = row["error"] as { message?: string } | undefined;
      const output = row["output"] as { text?: string; truncated?: { totalBytes?: number } } | undefined;
      const head = `**${name}** · ${status}`;
      const parts = [head];
      const inputText = summarize(input);
      if (inputText) parts.push(fence(inputText));
      if (error?.message) parts.push(`错误：${error.message}`);
      const outputText = typeof output?.text === "string" ? output.text : "";
      if (outputText) {
        const truncated = output?.truncated?.totalBytes;
        parts.push(
          `输出${truncated ? `（截断前 ${Math.round(truncated / 1024)} KB）` : ""}：`,
          fence(truncate(outputText, 3000)),
        );
      }
      return parts.join("\n\n");
    }
    default:
      return fence(summarize(row["summary"] ?? row["text"] ?? ""));
  }
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function summarize(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  try {
    const text = JSON.stringify(value, null, 2);
    return text.length > 4000 ? `${text.slice(0, 4000)}\n…（截断，完整内容见 events.jsonl）` : text;
  } catch {
    return String(value);
  }
}

function fence(text: string): string {
  if (!text) return "（空）";
  const mark = text.includes("```") ? "````" : "```";
  return `${mark}\n${text}\n${mark}`;
}

/** 本地时间（秒级）。日志是给人读的，UTC 的 Z 只会增加换算成本。 */
function formatLocal(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n…（已截断）` : text;
}
