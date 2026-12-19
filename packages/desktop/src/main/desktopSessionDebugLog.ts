/**
 * 会话调试日志（AI 可读镜像）。
 *
 * 为什么单独做一份：原有会话存储是给程序用的（事件流、增量、索引），
 * 一个人或一个代码型 AI 想复查"这轮到底发生了什么"要翻几万条 delta。
 * 这里把同一批事实重新排成「按会话分目录 + 按轮次分段」的 Markdown，
 * 原存储完全不动，只额外写这一份。
 *
 * 数据来源：agent 运行时自己落盘的 transcript.jsonl（每会话每 agent 一个）。
 * 这里**不发明事实**：只做聚合与重排，事件先脱敏再写入 events.jsonl，
 * 结构化信息缺失时不补写原始密钥。
 *
 * 开关：设置 → 通用 → 日志调试模式（settings.json 的 sessionDebugLog）。
 * 关闭时不读不写，连轮询都会停。
 */
import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { debugJournal, oldKey } from "./rexyn-debug-journal/index.js";
import type { JournalAsset, JournalEntry } from "./rexyn-debug-journal/contract.js";
import { readFile, readdir, lstat, open } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import keyFormats from "./rexyn-cloud-adapters/key-formats.json" with { type: "json" };
import { basename, dirname, extname, join } from "node:path";

const POLL_INTERVAL_MS = 3000;
/** 单次最多追加这么多字节，避免一次打开超大历史文件时卡住主进程。 */
const MAX_READ_BYTES = 4 * 1024 * 1024;
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"]);

export interface SessionDebugLogOptions {
  /** Rexyn 数据根（~/.RexynDesktop）。 */
  rexynRoot: string;
  /** 桌面设置文件（~/.RexynDesktop/v2/settings.json）。 */
  settingsFile: string;
  /** agent 运行时 storage.dir；解析顺序见 resolveAgentStorageRoot。 */
  agentStorageRoot: string;
  logger?: { info: (...args: unknown[]) => void; warn: (...args: unknown[]) => void };
}

interface FileCursor {
  offset: number;
  ino?: number;
  anchor?: string;
}

interface LogState {
  files: Record<string, FileCursor>;
}

const TYPE_HEADINGS: Record<string, string> = {
  turn_started: "用户输入",
  model_complete: "模型回复",
  tool_call_scheduled: "工具调用",
  tool_batch_complete: "工具批次完成",
  turn_complete: "本轮结束",
};

/** 只把这些类型排进 Markdown；其余（含海量 delta）只进 events.jsonl。 */
const MARKDOWN_TYPES = new Set(Object.keys(TYPE_HEADINGS));

export class SessionDebugLog {
  private readonly options: SessionDebugLogOptions;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private state: LogState = { files: {} };
  /** 启动时刻：只镜像此后仍活跃的会话，避免把几个月的历史一次性搬进 80MB。 */
  private readonly startedAtMs = Date.now();
  private stateLoaded = false;
  private lastCursor = "";

  constructor(options: SessionDebugLogOptions) {
    this.options = options;
  }

  get root(): string {
    return join(this.options.rexynRoot, "debugLog");
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.schedule(0);
    this.options.logger?.info("[debug-log] 已启动", this.root);
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private schedule(delayMs: number): void {
    if (!this.running) return;
    this.timer = setTimeout(() => {
      void this.tick().finally(() => this.schedule(POLL_INTERVAL_MS));
    }, delayMs);
    this.timer.unref?.();
  }

  /** 开关每次轮询都重新读：改设置不需要重启应用，也不需要额外 IPC。 */
  private async enabled(): Promise<boolean> {
    try {
      const raw = await readFile(this.options.settingsFile, "utf8");
      const parsed = JSON.parse(raw) as { sessionDebugLog?: unknown };
      return parsed.sessionDebugLog === true;
    } catch {
      return false;
    }
  }

  private async tick(): Promise<void> {
    if (!(await this.enabled())) return;
    try {
      if (!this.stateLoaded) await this.loadState();
      await this.flushAll();
    } catch {
      this.options.logger?.warn("[debug-log] 轮询失败（下轮继续）");
    }
  }

  private async flushAll(): Promise<void> {
    const agentsRoot = join(this.options.agentStorageRoot, "agents");
    if (!existsSync(agentsRoot)) return;
    const sessions = await readdir(agentsRoot, { withFileTypes: true });
    for (const session of sessions) {
      if (!session.isDirectory() || !session.name.startsWith("sess_")) continue;
      const sessionDir = join(agentsRoot, session.name);
      const agents = await readdir(sessionDir, { withFileTypes: true });
      for (const agent of agents) {
        if (!agent.isDirectory() || !agent.name.startsWith("agent_")) continue;
        const transcript = join(sessionDir, agent.name, "transcript.jsonl");
        if (!existsSync(transcript)) continue;
        try {
          await this.flushFile(session.name, transcript);
        } catch {
          this.options.logger?.warn("[debug-log] 单个会话未完成，保留原游标");
        }
      }
    }
    if (!this.stateLoaded) return;
    const current = JSON.stringify(this.state);
    if (this.lastCursor !== current) {
      await debugJournal.saveCursor(this.root, current);
      this.lastCursor = current;
    }
  }

  private statePath(): string {
    return join(this.root, ".state.json");
  }

  private async loadState(): Promise<void> {
    try {
      if (!(await lstat(this.root)).isDirectory() || !(await lstat(this.statePath())).isFile())
        throw new Error("unsafe debug cursor");
      const raw = await readFile(this.statePath(), "utf8");
      this.state = JSON.parse(raw) as LogState;
      if (!this.state.files) this.state.files = {};
    } catch {
      this.state = { files: {} };
    }
    if ((await debugJournal.recover(this.root)) > 0)
      this.options.logger?.warn("[debug-log] 上轮存在未解决的追加冲突，保留写前记录");
    this.stateLoaded = true;
  }

  private async flushFile(sessionName: string, transcriptPath: string): Promise<void> {
    const info = await lstat(transcriptPath);
    if (!info.isFile() || info.nlink !== 1) return;
    const cursor = this.state.files[transcriptPath];
    const known = cursor?.offset ?? 0;
    if (known === 0 && info.mtimeMs < this.startedAtMs - 60000) return;
    const anchor = async (end: number) =>
      sha(await readRange(transcriptPath, Math.max(0, end - 256), end));
    // 轮转后路径相同、文件甚至更长。以原偏移之前的内容核对真实起点。
    const start =
      known > 0 &&
      known <= info.size &&
      (!cursor?.ino || cursor.ino === info.ino) &&
      (!cursor?.anchor || (await anchor(known)) === cursor.anchor)
        ? known
        : 0;
    if (info.size === start) return;
    let end = Math.min(info.size, start + MAX_READ_BYTES);
    let delta = await readRange(transcriptPath, start, end);
    while (!delta.includes("\n") && end < info.size && end - start < 32 * 1024 * 1024) {
      end = Math.min(info.size, end + MAX_READ_BYTES);
      delta = await readRange(transcriptPath, start, end);
    }
    const complete = delta.slice(0, delta.lastIndexOf("\n") + 1);
    if (!complete) {
      // 单行超过解析窗口时仍定位下一条完整记录；不把正文或截断片段写入日志。
      if (end < info.size) {
        let skipped = end;
        const input = createReadStream(transcriptPath, { start: end, end: info.size - 1 });
        for await (const bytes of input) {
          const buf = bytes as Buffer;
          const at = buf.indexOf(10);
          if (at < 0) {
            skipped += buf.length;
            continue;
          }
          const cursor = skipped + at + 1;
          const key = sha(
            JSON.stringify([
              "oversize",
              basename(dirname(transcriptPath)),
              start,
              cursor,
              sha(delta),
            ]),
          );
          await debugJournal.append(this.root, sessionName, this.header(sessionName), [
            {
              key,
              line: JSON.stringify({ type: "oversize_event", bytes: cursor - start }),
              markdown: "\n（单行过大，只记录长度）\n",
            },
          ]);
          this.state.files[transcriptPath] = {
            offset: cursor,
            ino: info.ino,
            anchor: await anchor(cursor),
          };
          break;
        }
      }
      return;
    }
    const agent = basename(dirname(transcriptPath));
    let offset = start;
    const rows: JournalEntry[] = [];
    for (const raw of complete.split("\n").slice(0, -1)) {
      const line = safeEventLine(raw.trim());
      if (line) {
        const event = JSON.parse(line) as { id?: unknown; sequenceNumber?: number };
        const key = sha(
          JSON.stringify(["cli", agent, event?.id ?? event?.sequenceNumber ?? offset, line]),
        );
        const assets: JournalAsset[] = [];
        rows.push({ line, key, markdown: await this.renderLine(agent, line, assets), assets });
      }
      offset += Buffer.byteLength(raw) + 1;
    }
    const digest = await anchor(offset);
    if (rows.length)
      await debugJournal.append(this.root, sessionName, this.header(sessionName), rows);
    this.state.files[transcriptPath] = { offset, ino: info.ino, anchor: digest };
  }

  private header(sessionId: string): string {
    return [
      `# 会话 ${sessionId}`,
      "",
      "> 本文件由「日志调试模式」生成，供人 / 代码型 AI 复查。",
      "> 脱敏事件逐行保存在同目录 `events.jsonl`；此处只做聚合与重排，不改写事实。",
      "",
    ].join("\n");
  }

  private async renderLine(
    agentName: string,
    line: string,
    assets: JournalAsset[],
  ): Promise<string> {
    let event: { type?: string; timestamp?: string; payload?: Record<string, unknown> };
    try {
      event = JSON.parse(line) as typeof event;
      if (!event || typeof event !== "object") return "";
    } catch {
      return `> 无法解析的事件行（保留在 events.jsonl）\n\n`;
    }
    const type = event.type ?? "";
    if (!MARKDOWN_TYPES.has(type)) return "";

    const at = event.timestamp
      ? new Date(event.timestamp).toLocaleString("zh-CN", { hour12: false })
      : "";
    const heading = TYPE_HEADINGS[type] ?? type;
    const agentTag = agentName.startsWith("agent_") ? `agent=${agentName.slice(-6)}` : agentName;
    const payload = event.payload ?? {};
    const out: string[] = [`\n### ${heading}${at ? ` · ${at}` : ""}`, `<!-- ${agentTag} -->`, ""];

    switch (type) {
      case "turn_started": {
        out.push(this.codeBlock(stringField(payload["input"])));
        break;
      }
      case "model_complete": {
        out.push(this.codeBlock(stringField(payload["content"])));
        const usage = payload["usage"];
        if (usage) out.push(`usage: \`${JSON.stringify(usage)}\``, "");
        break;
      }
      case "tool_call_scheduled": {
        const name = stringField(payload["toolName"]);
        out.push(`**${name || "unknown"}**`);
        const input = payload["input"];
        if (input !== undefined) out.push(this.codeBlock(summarize(input)));
        for (const path of collectImagePaths(input).slice(0, 24)) {
          try {
            const info = await lstat(path);
            if (!info.isFile() || info.nlink !== 1 || info.size > MAX_FILE) continue;
            const f = await open(path, "r");
            try {
              const st = await f.stat();
              if (st.ino !== info.ino || st.size > MAX_FILE) continue;
              const a = prepareAsset(
                await f.readFile(),
                "image/" + extname(path).slice(1).toLowerCase(),
              );
              if (a) {
                assets.push(a);
                out.push("![截图](assets/" + a.name + ")");
              }
            } finally {
              await f.close();
            }
          } catch {
            out.push("（图像不可读）");
          }
        }
        break;
      }
      case "tool_batch_complete": {
        out.push(
          `成功 ${String(payload["successCount"] ?? "?")} / 失败 ${String(payload["errorCount"] ?? "?")}`,
          "",
        );
        break;
      }
      case "turn_complete": {
        out.push(
          `耗时 ${String(payload["duration"] ?? "?")} ms · 工具 ${String(payload["toolCallCount"] ?? "?")} 次 · 结果 ${String(payload["resultType"] ?? "?")}`,
          "",
        );
        break;
      }
      default:
        break;
    }
    return `${out.join("\n")}\n`;
  }

  private codeBlock(text: string): string {
    if (!text) return "（空）\n";
    const fence = text.includes("```") ? "````" : "```";
    return `${fence}\n${text}\n${fence}\n`;
  }
}

/** 解析 agent 运行时的 storage 根：优先我们自己的配置，其次回退到运行时默认值。 */
export function resolveAgentStorageRoot(rexynRoot: string): string {
  const configPath = join(rexynRoot, "cli", "config.json");
  try {
    const raw = JSON.parse(readFileSync(configPath, "utf8")) as {
      storage?: { dir?: string };
    };
    const dir = raw.storage?.dir?.trim();
    if (dir) return dir.startsWith("~/") ? join(homedir(), dir.slice(2)) : dir;
  } catch {
    // 读不到就用默认
  }
  // 回退到 Rexyn 自己的 CLI 存储根；绝不落到 ~/.RexynDesktop（那是独立 ZCode 安装的目录）。
  return join(rexynRoot, "cli");
}

function readRange(path: string, start: number, end: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const stream = createReadStream(path, { start, end: end - 1 });
    stream.on("data", (chunk) => chunks.push(chunk as Buffer));
    stream.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    stream.on("error", reject);
  });
}

function stringField(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function summarize(value: unknown): string {
  const text = stringField(value);
  return text.length > 4000 ? `${text.slice(0, 4000)}\n…（已截断，完整内容见 events.jsonl）` : text;
}

function collectImagePaths(value: unknown, depth = 0): string[] {
  if (depth > 4 || value === null || value === undefined) return [];
  if (typeof value === "string") {
    return IMAGE_EXTENSIONS.has(extname(value).toLowerCase()) && value.startsWith("/")
      ? [value]
      : [];
  }
  if (Array.isArray(value)) return value.flatMap((item) => collectImagePaths(item, depth + 1));
  if (typeof value === "object") {
    return Object.values(value as Record<string, unknown>).flatMap((item) =>
      collectImagePaths(item, depth + 1),
    );
  }
  return [];
}

/** 渲染层提交的调试条目（见 ui/v4/sessionDebugMirror.ts）。 */
interface RendererDebugAsset {
  name?: string;
  mime?: string;
  base64?: string;
}

interface RendererDebugEntry {
  at?: string;
  kind?: string;
  rowId?: string;
  text?: string;
  source?: string;
  createdAt?: number;
  seq?: number;
  startedAt?: number;
  endedAt?: number;
  assets?: RendererDebugAsset[];
}
const MAX_FILE = 20 * 1024 * 1024;
const labels: Record<string, string> = {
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
function sha(bytes: string | Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}
function prepareAsset(raw: Buffer, mime: string): JournalAsset | undefined {
  if (!raw.length || raw.length > MAX_FILE) return;
  let bytes = raw;
  let ext = "";
  if (mime === "text/plain" || mime === "application/json" || mime === "text/markdown") {
    const text = new TextDecoder("utf8", { fatal: true }).decode(bytes);
    if (accessEvent.test(text)) return;
    bytes = Buffer.from(redactSecrets(text));
    ext = "txt";
    mime = "text/plain";
  } else if (mime.startsWith("image/")) {
    const start = raw.subarray(0, 12).toString("hex");
    if (start.startsWith("89504e470d0a1a0a")) ext = "png";
    else if (start.startsWith("ffd8ff")) ext = "jpg";
    else if (start.startsWith("474946383761") || start.startsWith("474946383961")) ext = "gif";
    else if (/^52494646.{8}57454250$/.test(start)) ext = "webp";
    else if (start.startsWith("424d")) ext = "bmp";
    if (!ext) return;
    mime = "image/" + (ext === "jpg" ? "jpeg" : ext);
  } else return;
  return { name: sha(bytes) + "." + ext, bytes, mime };
}
function cleanAsset(asset: RendererDebugAsset) {
  if (
    !asset ||
    typeof asset.name !== "string" ||
    !asset.name ||
    asset.name.length > 160 ||
    /[\\/]|\p{Cc}|\.\./u.test(asset.name) ||
    typeof asset.mime !== "string" ||
    typeof asset.base64 !== "string" ||
    asset.base64.length > 4 * Math.ceil(MAX_FILE / 3) ||
    !/^[\w+/]+={0,2}$/.test(asset.base64)
  )
    return;
  try {
    return prepareAsset(Buffer.from(asset.base64, "base64"), asset.mime);
  } catch {
    return;
  }
}
function stamp(value: unknown) {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value < 8640000000000000
    ? value
    : undefined;
}

export async function appendRendererDebugEntries(
  options: { rexynRoot: string; settingsFile: string },
  payload: { sessionId?: unknown; markdown?: unknown; entries?: unknown; assets?: unknown },
): Promise<{ ok: boolean; reason?: string; stored?: number }> {
  const id = payload.sessionId;
  if (typeof id !== "string" || !/^sess_[A-Za-z0-9_-]+$/.test(id) || id.length > 180)
    return { ok: false, reason: "invalid session id" };
  try {
    if (JSON.parse(await readFile(options.settingsFile, "utf8")).sessionDebugLog !== true)
      return { ok: false, reason: "disabled" };
  } catch {
    return { ok: false, reason: "disabled" };
  }
  const list: RendererDebugEntry[] = Array.isArray(payload.entries) ? payload.entries : [];
  const legacyAssets: RendererDebugAsset[] = Array.isArray(payload.assets) ? payload.assets : [];
  const legacyMarkdown = typeof payload.markdown === "string" ? payload.markdown : "";
  if (!list.length && legacyMarkdown) list.push({ text: legacyMarkdown, kind: "assistantText" });
  const guarded =
    accessEvent.test(legacyMarkdown) ||
    (legacyAssets.length > 0 &&
      list.some((item) => typeof item?.text === "string" && accessEvent.test(item.text)));
  const captured = Date.now();
  const rows: JournalEntry[] = [];
  for (const [i, item] of list.entries()) {
    if (!item || typeof item.text !== "string") continue;
    const kind =
      typeof item.kind === "string" && Object.hasOwn(labels, item.kind) ? item.kind : "event";
    const at =
      typeof item.at === "string" && /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d$/.test(item.at)
        ? item.at
        : new Date(captured).toISOString();
    const rowId =
      typeof item.rowId === "string" && /^[\w.-]{1,100}$/.test(item.rowId)
        ? redactSecrets(item.rowId)
        : undefined;
    const sourceAt = stamp(item.createdAt);
    const source =
      typeof item.source === "string" && item.source.length > 0 && item.source.length < 4096
        ? item.source
        : JSON.stringify([sourceAt, item.seq ?? null, rowId || i]);
    const identity = sha(JSON.stringify(["mirror.v2", id, kind, source]));
    const protect = guarded || accessEvent.test(item.text);
    const raw = protect ? "受管访问操作" : redactSecrets(item.text);
    let body = raw;
    const assets: JournalAsset[] = [];
    if (!protect)
      for (const a of Array.isArray(item.assets) ? item.assets : legacyAssets) {
        if (!a?.name || typeof a.name !== "string" || !raw.includes("assets/" + a.name)) continue;
        const file = cleanAsset(a);
        if (file) assets.push(file);
        body = body.replaceAll("assets/" + a.name, file ? "assets/" + file.name : "#unavailable");
      }
    // 旧 rowId 会在重连后重排。稳定来源、清洗后的正文和附件摘要共同决定一次修订。
    const key = sha(JSON.stringify([identity, body, assets.map((a) => a.name)]));
    const startedAt = stamp(item.startedAt),
      endedAt = stamp(item.endedAt);
    const validTime = startedAt && endedAt && endedAt >= startedAt;
    const line = JSON.stringify({
      kind,
      at,
      rowId,
      text: body,
      sourceAt,
      capturedAt: captured,
      sourceKey: identity,
      ...(validTime ? { startedAt, endedAt } : {}),
    });
    const markdown = "\n### " + (labels[kind] ?? "事件") + " · " + at + "\n\n" + body + "\n";
    rows.push({
      key,
      line,
      markdown,
      assets,
      sourceAt,
      legacy: assets.length ? undefined : oldKey(kind, raw),
    });
  }
  if (!rows.length) return { ok: true, stored: 0 };
  const header =
    "# 会话 " + id + "\n\n> 会话调试镜像。事件原时间与采集时间分别保存在 events.jsonl。\n";
  const stored = await debugJournal.append(join(options.rexynRoot, "debugLog"), id, header, rows);
  return { ok: true, stored };
}

/**
 * 调试日志唯一的硬规则：不落任何明文密钥。
 *
 * 这些日志会被直接喂给模型做复盘，明文 AccessKey 一旦进去就等于永久泄露
 * （备份、同步、分享都会带走它）。这里做的是"已知形态一律打掉"，
 * 不做启发式：漏一个比多误伤一个严重得多，所以宁可把可疑长串一起redact。
 */
const accessEvent =
  /rexyn_access_[a-z]+|\/api\/v2\/(?:projects\/[^/\s]+\/environments\/[^/\s]+\/)?access\//iu;
const secretField =
  /^(?:authorization|cookie|[a-z_-]*token|password|secret|secret[_-]?key|client-key-data|private[_-]?key|x-rexyn-(?:access(?:-session)?|local-token))$/iu;
function safeEventLine(raw: string): string {
  if (!raw) return "";
  try {
    const event = JSON.parse(raw) as { type?: unknown; timestamp?: unknown };
    if (accessEvent.test(raw))
      return JSON.stringify({
        type:
          typeof event.type === "string" && MARKDOWN_TYPES.has(event.type)
            ? event.type
            : "access_event",
        timestamp:
          typeof event.timestamp === "string" && Number.isFinite(Date.parse(event.timestamp))
            ? new Date(event.timestamp).toISOString()
            : undefined,
        payload: { toolName: "受管访问操作" },
      });
    return JSON.stringify(event, (key, value: unknown) =>
      secretField.test(key)
        ? "[REDACTED]"
        : typeof value === "string"
          ? redactSecrets(value)
          : value,
    );
  } catch {
    return JSON.stringify({ type: "invalid_event" });
  }
}

const SECRET_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  ...keyFormats.map(({ prefix, label }) => ({
    pattern: new RegExp(RegExp.escape(prefix) + "[A-Za-z0-9]{8,}", "gu"),
    label,
  })),
  // 显式字段：secret_key / secretkey / secret_access_key / access_key_secret ...
  {
    pattern:
      /("?(?:secret[_-]?key|secret[_-]?access[_-]?key|access[_-]?key[_-]?secret|secretid)"?\s*[:=]\s*)("?)([A-Za-z0-9/+=]{16,})\2/giu,
    label: "SECRET_VALUE",
  },
  // STS 临时票
  { pattern: /(?:sts|security)[-_.]?token["'\s:=]+([A-Za-z0-9/+=]{40,})/giu, label: "STS_TOKEN" },
];

function redactSecrets(text: string): string {
  let output = text
    .replace(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/gu,
      "[REDACTED:KEY]",
    )
    .replace(/\bBearer[ \t]+[^\s"'\x60,;]+/giu, "Bearer [REDACTED]")
    .replace(
      /((?:验证码|校验码|动态码|短信码|verification[ _-]?code|sms[ _-]?code|one[ _-]?time[ _-]?(?:code|password)|otp|passcode)[^\d\n]{0,16})(\d{4,8})/giu,
      "$1[REDACTED:OTP]",
    )
    .replace(
      /\b(\d{4,8})([^\d\n]{0,8}(?:是|为|作为|is)?[^\d\n]{0,4}(?:验证码|校验码|动态码|verification[ _-]?code|otp))/giu,
      "[REDACTED:OTP]$2",
    )
    .replace(
      /((?:x-rexyn-(?:access(?:-session)?|local-token)|client-key-data|cookie|(?:access|refresh|session)?[_-]?token|password|secret[_-]?key|secretid|private[_-]?key)["']?\s*[:=]\s*)(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s&;,}\]]+)/giu,
      "$1[REDACTED]",
    );
  for (const { pattern, label } of SECRET_PATTERNS) {
    output = output.replace(pattern, (_match, ...rest) => {
      // 带前缀分组的规则保留键名，只替换值；其余整串替换。
      const groups = rest.slice(0, -2) as string[];
      if (label === "SECRET_VALUE" && groups.length >= 3) {
        return `${groups[0]}"[REDACTED:${label}]"`;
      }
      return `[REDACTED:${label}]`;
    });
  }
  return output;
}

/** 供已有日志一次性清洗（见 scripts 里的迁移，不对外暴露为 IPC）。 */
export function redactSecretsInText(text: string): string {
  return redactSecrets(text);
}
