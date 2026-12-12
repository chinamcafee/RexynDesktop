/**
 * 会话调试镜像（渲染层）。
 *
 * 会话的权威投影是 `SessionDataLayer.acquire()` 出来的 store：其中 rows 已经
 * 解码成「用户输入 / 正文 / 思考 / 工具调用」。这里把新增的行渲染成 Markdown，
 * 通过 IPC 交给主进程写到 `~/.RexynDesktop/debugLog/<sessionId>/`。
 *
 * 原则：**不丢事实**。文本进 Markdown，二进制（截图、用户附件）一律落到同目录
 * `assets/` 并在正文里留引用；读不到内容时如实标注，不编造。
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

/** 二进制附件：name 是相对 assets/ 的文件名，主进程按它落盘。 */
interface DebugLogAsset {
  name: string;
  mime: string;
  base64: string;
}

interface DebugLogAppendPayload {
  sessionId: string;
  markdown: string;
  entries: DebugLogEntry[];
  assets: DebugLogAsset[];
}

type AttachmentReader = (
  ref: string,
) => Promise<{ bytes?: Uint8Array; mediaType?: string | null }>;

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
/** 单个附件上限：超过就只记元信息，避免把调试日志写成几百 MB。 */
const MAX_ASSET_BYTES = 20 * 1024 * 1024;
const installed = new WeakSet<ConversationProjectionStore>();
const inflight = new Set<string>();
/** sessionId -> 已写过的 rowId（按渲染内容指纹，允许内容追加后再写一次）。 */
const written = new Map<string, Map<string, number>>();
const readers = new Map<string, AttachmentReader>();

export function installSessionDebugMirror(): void {
  SessionDataLayer.onStoreAcquired = (sessionId, store, readAttachment) => {
    readers.set(sessionId, readAttachment);
    if (installed.has(store)) return;
    installed.add(store);
    const flush = () => {
      // 同一会话串行：附件读取是异步的，并发会让「已写行」的判断串台。
      if (inflight.has(sessionId)) return;
      inflight.add(sessionId);
      void mirror(sessionId, store)
        .catch(() => undefined)
        .finally(() => inflight.delete(sessionId));
    };
    store.subscribe(flush);
    flush();
  };
}

async function mirror(sessionId: string, store: ConversationProjectionStore): Promise<void> {
  if (!window.rexyn?.debugLogAppend) return;
  const rows = store.getState().snapshot?.rows?.window ?? [];
  if (rows.length === 0) return;
  const seen = written.get(sessionId) ?? new Map<string, number>();
  written.set(sessionId, seen);

  const entries: DebugLogEntry[] = [];
  const assets: DebugLogAsset[] = [];
  let markdown = "";

  for (const row of rows as Array<Record<string, unknown>>) {
    const kind = String(row["kind"] ?? "");
    if (!HEADINGS[kind]) continue;
    if (!isTerminal(row)) continue;

    const rowId = String(row["rowId"] ?? row["id"] ?? row["toolCallId"] ?? "");
    if (!rowId) continue;
    const rendered = await renderRow(kind, rowId, row, sessionId);
    const fingerprint = rendered.text.length + rendered.assets.length * 7919;
    // 同一行内容没变就跳过；流式文本增长或补到图片时允许再写一次。
    if (seen.get(rowId) === fingerprint) continue;
    seen.set(rowId, fingerprint);

    const at = formatLocal(new Date());
    entries.push({ at, kind, rowId, text: rendered.text });
    assets.push(...rendered.assets);
    markdown += `\n### ${HEADINGS[kind]} · ${at}\n\n${rendered.text}\n`;
  }

  if (entries.length === 0) return;
  const payload: DebugLogAppendPayload = { sessionId, markdown, entries, assets };
  void window.rexyn.debugLogAppend(payload);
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

interface RenderedRow {
  text: string;
  assets: DebugLogAsset[];
}

async function renderRow(
  kind: string,
  rowId: string,
  row: Record<string, unknown>,
  sessionId: string,
): Promise<RenderedRow> {
  const text = asText(row["text"]);
  switch (kind) {
    case "userInput": {
      const attachments = (row["attachments"] as Array<Record<string, unknown>> | undefined) ?? [];
      const fetched = await captureAttachments(rowId, attachments, sessionId);
      return {
        text: `${fence(text)}${fetched.notes.length ? `\n附件：\n${fetched.notes.join("\n")}` : ""}`,
        assets: fetched.assets,
      };
    }
    case "assistantText":
    case "reasoning":
      return { text: fence(text), assets: [] };
    case "toolCall": {
      const name = asText(row["toolName"]) || "unknown";
      // 访问工具可能关联临时认证材料。不要让日志镜像先取回附件再尝试清洗。
      if (/rexyn_access_[a-z]+/iu.test(name)) return { text:"rexyn_access_operation · 受管访问操作", assets:[] };
      const status = asText(row["status"]);
      const input = row["input"] ?? row["inputText"];
      const error = row["error"] as { message?: string } | undefined;
      const output = row["output"] as
        | { text?: string; display?: unknown; truncated?: { totalBytes?: number; ref?: string } }
        | undefined;
      const parts = [`**${name}** · ${status}`];
      const inputText = summarize(input);
      if (inputText) parts.push(fence(inputText));
      if (error?.message) parts.push(`错误：${error.message}`);

      const extraAssets: DebugLogAsset[] = [];
      const images = extractDisplayImages(output?.display).map((image, index) => {
        const ext = extensionFor(image.mimeType);
        const assetName = `${rowId}-img${index + 1}.${ext}`;
        return {
          asset: { name: assetName, mime: image.mimeType, base64: image.base64 },
          markdown: `![截图 ${index + 1}](assets/${assetName})`,
        };
      });

      const outputText = typeof output?.text === "string" ? output.text : "";
      if (outputText) {
        const truncated = output?.truncated?.totalBytes;
        parts.push(
          `输出${truncated ? `（截断前 ${Math.round(truncated / 1024)} KB）` : ""}：`,
          fence(truncate(outputText, 3000)),
        );
      }
      // 被截断的输出：原样再存一份，调试时不必回到 events.jsonl 里拼。
      const outputRef = asText(output?.truncated?.ref);
      if (outputRef && outputText.length > 3000) {
        const saved = await saveRef(sessionId, rowId, "output", outputRef, "text/plain");
        if (saved) {
          extraAssets.push(saved.asset);
          parts.push(`完整输出：[${saved.asset.name}](assets/${saved.asset.name})`);
        }
      }
      if (images.length > 0) parts.push(images.map((item) => item.markdown).join("\n\n"));
      return {
        text: parts.join("\n\n"),
        assets: [...images.map((item) => item.asset), ...extraAssets],
      };
    }
    case "artifact": {
      const name = asText(row["displayName"]) || "产物";
      const mime = asText(row["mimeType"]) || "application/octet-stream";
      const size = typeof row["sizeBytes"] === "number" ? row["sizeBytes"] : 0;
      const ref = asText(row["ref"]);
      const meta = `产物：${name}（${mime}${size ? ` · ${Math.round(size / 1024)} KB` : ""}）`;
      const saved = ref
        ? await saveRef(sessionId, rowId, "artifact", ref, mime, sanitizeFileName(name))
        : null;
      return {
        text: saved ? `${meta}\n\n[${name}](assets/${saved.asset.name})` : `${meta}\n\n（内容未取到）`,
        assets: saved ? [saved.asset] : [],
      };
    }
    default:
      return { text: fence(summarize(row["summary"] ?? row["text"] ?? "")), assets: [] };
  }
}

/** 把用户附件读成二进制；读不到就退化成一行元信息，不编造内容。 */
async function captureAttachments(
  rowId: string,
  attachments: Array<Record<string, unknown>>,
  sessionId: string,
): Promise<{ notes: string[]; assets: DebugLogAsset[] }> {
  const notes: string[] = [];
  const assets: DebugLogAsset[] = [];
  const reader = readers.get(sessionId);
  for (const [index, item] of attachments.entries()) {
    const name = asText(item["fileName"]) || `attachment-${index + 1}`;
    const mime = asText(item["mime"]) || "application/octet-stream";
    const bytes = typeof item["bytes"] === "number" ? item["bytes"] : 0;
    const ref = asText(item["ref"]);
    const meta = `${mime}${bytes ? ` · ${Math.round(bytes / 1024)} KB` : ""}`;
    if (!ref || !reader) {
      notes.push(`- ${name}（${meta} · 未取到内容）`);
      continue;
    }
    if (bytes > MAX_ASSET_BYTES) {
      notes.push(`- ${name}（${meta} · 超过 20 MB，未复制）`);
      continue;
    }
    try {
      const result = await reader(ref);
      if (!result.bytes || result.bytes.byteLength === 0) {
        notes.push(`- ${name}（${meta} · 内容为空）`);
        continue;
      }
      const assetName = `${rowId}-file${index + 1}-${sanitizeFileName(name)}`;
      const mediaType = result.mediaType ?? mime;
      assets.push({ name: assetName, mime: mediaType, base64: toBase64(result.bytes) });
      notes.push(
        isImageMime(mediaType)
          ? `![${name}](assets/${assetName})`
          : `- [${name}](assets/${assetName})（${meta}）`,
      );
    } catch {
      notes.push(`- ${name}（${meta} · 读取失败，原始记录见 events.jsonl）`);
    }
  }
  return { notes, assets };
}

function extractDisplayImages(display: unknown): Array<{ base64: string; mimeType: string }> {
  if (!display || typeof display !== "object") return [];
  const record = display as { kind?: string; images?: unknown };
  if (record.kind !== "node_repl_images" || !Array.isArray(record.images)) return [];
  return record.images.filter(
    (item): item is { base64: string; mimeType: string } =>
      Boolean(item) &&
      typeof (item as { base64?: unknown }).base64 === "string" &&
      typeof (item as { mimeType?: unknown }).mimeType === "string",
  );
}

function isImageMime(mime: string): boolean {
  return mime.startsWith("image/");
}

function extensionFor(mime: string): string {
  switch (mime.toLowerCase()) {
    case "image/png":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    default:
      return "bin";
  }
}

function sanitizeFileName(name: string): string {
  return name.replace(/[^\w.-]+/gu, "_").slice(-80);
}

/** Uint8Array → base64，分块避免超长参数导致栈溢出。 */
function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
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

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n…（已截断）` : text;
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

/** 按 ref 取回二进制并改名存进 assets/；取不到返回 null（调用方降级为元信息）。 */
async function saveRef(
  sessionId: string,
  rowId: string,
  role: string,
  ref: string,
  mime: string,
  preferredName?: string,
): Promise<{ asset: DebugLogAsset } | null> {
  const reader = readers.get(sessionId);
  if (!reader) return null;
  try {
    const result = await reader(ref);
    if (!result.bytes || result.bytes.byteLength === 0) return null;
    if (result.bytes.byteLength > MAX_ASSET_BYTES) return null;
    const mediaType = result.mediaType ?? mime;
    const fallback = `${rowId}-${role}.${isImageMime(mediaType) ? extensionFor(mediaType) : "txt"}`;
    const name = preferredName ? `${rowId}-${role}-${sanitizeFileName(preferredName)}` : fallback;
    return { asset: { name, mime: mediaType, base64: toBase64(result.bytes) } };
  } catch {
    return null;
  }
}
