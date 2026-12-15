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
 * - 主进程按原始实体、时间及内容摘要去重，行号只用于定位；
 * - 任何异常都吞掉：调试镜像不能反过来影响会话。
 */
import type { ConversationProjectionStore } from "@/v4/conversationProjectionStore.js";
import { SessionDataLayer } from "@/v4/sessionDataLayer.js";

interface DebugLogEntry {
  at: string;
  kind: string;
  rowId?: string;
  text?: string;
  source?: string;
  createdAt?: number;
  seq?: number;
  startedAt?: number;
  endedAt?: number;
  assets?: DebugLogAsset[];
}

/** 二进制附件：name 是相对 assets/ 的文件名，主进程按它落盘。 */
interface DebugLogAsset {
  name: string;
  mime: string;
  base64: string;
}

type AttachmentReader = (ref: string) => Promise<{ bytes?: Uint8Array; mediaType?: string | null }>;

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
type Row = Record<string, unknown>;
type Seen = WeakMap<Row, readonly unknown[]>;
// 旧实现把已提交状态设在 IPC 前，并丢弃在途通知，失败的最后一批永远没有补发机会。
// 每个 store 仅缓存已确认的不可变投影，重开窗口由主进程的持久记录去重。
export function installSessionDebugMirror(): void {
  SessionDataLayer.onStoreAcquired = (sessionId, store, reader) => {
    if (installed.has(store)) return;
    installed.add(store);
    const seen: Seen = new WeakMap();
    let busy = false,
      dirty = false,
      attempt = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let enabledUntil = 0,
      checkAfter = 0;
    const pump = async () => {
      if (busy) return;
      busy = true;
      try {
        do {
          dirty = false;
          // 日志关闭时先探测开关，避免仅为镜像重新读取附件。
          if (Date.now() < checkAfter) return;
          if (Date.now() >= enabledUntil) {
            const ready = await window.rexyn?.debugLogAppend?.({
              sessionId,
              markdown: "",
              entries: [],
            });
            if (!ready?.ok) {
              if (ready?.reason === "journal_unavailable") throw new Error("mirror_retry");
              checkAfter = Date.now() + 3000;
              return;
            }
            enabledUntil = Date.now() + 3000;
          }
          const state = await mirror(sessionId, store, reader, seen);
          if (state === "disabled") {
            attempt = 0;
            enabledUntil = 0;
            checkAfter = Date.now() + 3000;
            return;
          }
          attempt = 0;
        } while (dirty);
      } catch {
        if (attempt < 5)
          retry = setTimeout(
            () => {
              retry = undefined;
              void pump();
            },
            Math.min(8000, 300 * 2 ** attempt++),
          );
      } finally {
        busy = false;
      }
    };
    const flush = () => {
      dirty = true;
      if (!busy && !retry) {
        attempt = 0;
        void pump();
      }
    };
    store.subscribe(flush);
    flush();
  };
}

function logicalKey(row: Row, rowId: string): string {
  const turn = row.productTurnId ?? row.turnId ?? "";
  const stable = row.toolCallId || row.sourceCommandId || row.entityId;
  if (stable) return JSON.stringify([turn, stable]);
  if (typeof row.createdAtSeq === "number")
    return JSON.stringify([turn, row.createdAtSeq, row.createdAt ?? null]);
  return JSON.stringify([turn, rowId, row.createdAt ?? null]);
}
async function mirror(
  sessionId: string,
  store: ConversationProjectionStore,
  reader: AttachmentReader,
  seen: Seen,
) {
  const write = window.rexyn?.debugLogAppend;
  if (!write) return "disabled";
  const rows = store.getState().snapshot?.rows?.window ?? [];
  const entries: DebugLogEntry[] = [];
  const updates: Array<[Row, readonly unknown[]]> = [];
  let bytes = 0;
  const flush = async () => {
    if (entries.length === 0) return true;
    const reply = await write({ sessionId, markdown: "", entries: [...entries] });
    if (!reply?.ok) {
      if (
        reply?.reason === "disabled" ||
        reply?.reason === "untrusted" ||
        reply?.reason === "invalid session id"
      )
        return false;
      throw new Error("mirror_retry");
    }
    for (const [row, stamp] of updates) seen.set(row, stamp);
    updates.length = 0;
    entries.length = 0;
    bytes = 0;
    return true;
  };
  for (const row of rows as Row[]) {
    const kind = String(row.kind ?? "");
    if (!Object.hasOwn(HEADINGS, kind) || !isTerminal(row)) continue;
    const rowId = String(row.rowId ?? row.id ?? row.toolCallId ?? "");
    if (!rowId) continue;
    const output = row.output as { text?: unknown; display?: unknown } | undefined;
    const fp = [
      row.entityId,
      row.toolCallId,
      row.sourceCommandId,
      row.text,
      row.status,
      row.state,
      row.input,
      row.inputText,
      output?.text,
      output?.display,
      row.attachments,
      row.ref,
      row.summary,
      row.endedAt,
    ];
    const memo = seen.get(row);
    if (memo && fp.every((v, i) => memo[i] === v)) continue;
    const rendered = await renderRow(kind, "entry", row, reader);
    const entry: DebugLogEntry = {
      at: formatLocal(new Date()),
      kind,
      rowId,
      text: rendered.text,
      source: logicalKey(row, rowId),
      createdAt: typeof row.createdAt === "number" ? row.createdAt : undefined,
      seq: typeof row.createdAtSeq === "number" ? row.createdAtSeq : undefined,
      startedAt: typeof row.startedAt === "number" ? row.startedAt : undefined,
      endedAt: typeof row.endedAt === "number" ? row.endedAt : undefined,
      assets: rendered.assets,
    };
    const size =
      rendered.text.length * 3 + rendered.assets.reduce((n, a) => n + a.base64.length, 0);
    if (bytes + size > 4 * 1024 * 1024 || entries.length >= 64) {
      if (!(await flush())) return "disabled";
    }
    entries.push(entry);
    updates.push([row, fp]);
    bytes += size;
  }
  return (await flush()) ? "ack" : "disabled";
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
  reader: AttachmentReader,
): Promise<RenderedRow> {
  const text = asText(row["text"]);
  switch (kind) {
    case "userInput": {
      const attachments = (row["attachments"] as Array<Record<string, unknown>> | undefined) ?? [];
      const fetched = await captureAttachments(rowId, attachments, reader);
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
      if (/rexyn_access_[a-z]+/iu.test(name))
        return { text: "rexyn_access_operation · 受管访问操作", assets: [] };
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
        const saved = await saveRef(reader, rowId, "output", outputRef, "text/plain");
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
        ? await saveRef(reader, rowId, "artifact", ref, mime, sanitizeFileName(name))
        : null;
      return {
        text: saved
          ? `${meta}\n\n[${name}](assets/${saved.asset.name})`
          : `${meta}\n\n（内容未取到）`,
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
  reader: AttachmentReader,
): Promise<{ notes: string[]; assets: DebugLogAsset[] }> {
  const notes: string[] = [];
  const assets: DebugLogAsset[] = [];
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
      if (result.bytes && result.bytes.byteLength > MAX_ASSET_BYTES) {
        notes.push("- 附件超过 20 MB，未复制");
        continue;
      }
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
  reader: AttachmentReader,
  rowId: string,
  role: string,
  ref: string,
  mime: string,
  preferredName?: string,
): Promise<{ asset: DebugLogAsset } | null> {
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
