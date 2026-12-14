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
import { appendFile, copyFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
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

  constructor(options: SessionDebugLogOptions) {
    this.options = options;
  }

  get root(): string {
    return join(this.options.rexynRoot, "debugLog");
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    await this.loadState();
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
      await this.flushAll();
    } catch (error) {
      this.options.logger?.warn("[debug-log] 轮询失败（下轮继续）", error);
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
        await this.flushFile(session.name, transcript);
      }
    }
    if (!this.stateLoaded) return;
    await writeFile(this.statePath(), JSON.stringify(this.state, null, 2), { mode: 0o600 });
  }

  private statePath(): string {
    return join(this.root, ".state.json");
  }

  private async loadState(): Promise<void> {
    try {
      const raw = await readFile(this.statePath(), "utf8");
      this.state = JSON.parse(raw) as LogState;
      if (!this.state.files) this.state.files = {};
    } catch {
      this.state = { files: {} };
    }
    this.stateLoaded = true;
    await mkdir(this.root, { recursive: true, mode: 0o700 });
  }

  private async flushFile(sessionName: string, transcriptPath: string): Promise<void> {
    const info = await stat(transcriptPath);
    const known = this.state.files[transcriptPath]?.offset ?? 0;
    // 历史上从未跟踪、且最后一次写入早于本次启动：属于旧会话，跳过。
    // 需要回填时删掉对应目录并重启应用即可（显式动作，不要默认搬全量）。
    if (known === 0 && info.mtimeMs < this.startedAtMs - 60_000) return;
    // 文件被截断/轮转：从头重读，宁可重复也不要漏掉最新事实。
    const start = info.size < known ? 0 : known;
    if (info.size === start) return;

    const delta = await readRange(transcriptPath, start, Math.min(info.size, start + MAX_READ_BYTES));
    const lines = delta.split("\n");
    // 最后一行可能不完整：把游标停在它之前，下轮重读。
    const tail: string[] = [];
    if (!delta.endsWith("\n")) {
      tail.push(lines.pop() ?? "");
    }

    const sessionId = sessionName;
    const agentName = basename(dirname(transcriptPath));
    const sessionRoot = join(this.root, sessionId);
    await mkdir(sessionRoot, { recursive: true, mode: 0o700 });

    let markdown = "";
    for (const line of lines) {
      const trimmed = safeEventLine(line.trim());
      if (!trimmed) continue;
      await appendFile(join(sessionRoot, "events.jsonl"), `${trimmed}\n`, { mode: 0o600 });
      const rendered = await this.renderLine(sessionId, agentName, trimmed, sessionRoot);
      if (rendered) markdown += rendered;
    }
    if (markdown) {
      if (!existsSync(join(sessionRoot, "transcript.md"))) {
        await appendFile(join(sessionRoot, "transcript.md"), this.header(sessionId), { mode: 0o600 });
      }
      await appendFile(join(sessionRoot, "transcript.md"), markdown, { mode: 0o600 });
    }

    // 重新读完整行后再推进游标：比按行长度累加可靠。
    const consumed = delta.length - (tail.length > 0 ? (tail[0]?.length ?? 0) : 0);
    this.state.files[transcriptPath] = { offset: start + Buffer.byteLength(delta.slice(0, consumed), "utf8") };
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

  private async renderLine(sessionId: string, agentName: string, line: string, sessionRoot: string): Promise<string> {
    let event: { type?: string; timestamp?: string; payload?: Record<string, unknown> };
    try {
      event = JSON.parse(line) as typeof event;
    } catch {
      return `> 无法解析的事件行（保留在 events.jsonl）\n\n`;
    }
    const type = event.type ?? "";
    if (!MARKDOWN_TYPES.has(type)) return "";

    const at = event.timestamp ? new Date(event.timestamp).toLocaleString("zh-CN", { hour12: false }) : "";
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
        await this.captureImages(sessionRoot, input);
        break;
      }
      case "tool_batch_complete": {
        out.push(`成功 ${String(payload["successCount"] ?? "?")} / 失败 ${String(payload["errorCount"] ?? "?")}`, "");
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

  /** 工具入参里出现本地图片路径时，复制一份到 assets/，方便回看截图类证据。 */
  private async captureImages(sessionRoot: string, input: unknown): Promise<void> {
    const paths = collectImagePaths(input);
    if (paths.length === 0) return;
    const assetsDir = join(sessionRoot, "assets");
    for (const path of paths) {
      if (!existsSync(path)) continue;
      try {
        await mkdir(assetsDir, { recursive: true, mode: 0o700 });
        const target = join(assetsDir, basename(path));
        if (!existsSync(target)) await copyFile(path, target);
      } catch {
        // 图拷不进来不影响文本记录。
      }
    }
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
    return IMAGE_EXTENSIONS.has(extname(value).toLowerCase()) && value.startsWith("/") ? [value] : [];
  }
  if (Array.isArray(value)) return value.flatMap((item) => collectImagePaths(item, depth + 1));
  if (typeof value === "object") {
    return Object.values(value as Record<string, unknown>).flatMap((item) => collectImagePaths(item, depth + 1));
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
}

/**
 * 追加渲染层镜像的条目。
 *
 * 为什么要有这条路径：新运行时不把会话落成 transcript.jsonl（那是旧 CLI 的布局），
 * 磁盘上根本没有可跟踪的文件。唯一完整的事实源是渲染层已经解码好的会话投影。
 *
 * 关闭开关时直接丢弃：渲染层不需要知道开关状态，也不该多发一次 IPC 来问。
 */
export async function appendRendererDebugEntries(
  options: { rexynRoot: string; settingsFile: string },
  payload: { sessionId?: unknown; markdown?: unknown; entries?: unknown; assets?: unknown },
): Promise<{ ok: boolean; reason?: string }> {
  const sessionId = typeof payload.sessionId === "string" ? payload.sessionId.trim() : "";
  if (!/^sess_[A-Za-z0-9_-]+$/.test(sessionId)) {
    return { ok: false, reason: "invalid session id" };
  }
  let enabled = false;
  try {
    const raw = await readFile(options.settingsFile, "utf8");
    enabled = (JSON.parse(raw) as { sessionDebugLog?: unknown }).sessionDebugLog === true;
  } catch {
    enabled = false;
  }
  if (!enabled) return { ok: false, reason: "disabled" };

  // 调试镜像不是授权通道。访问批次仅保留类型，禁止复制未审查的附件或请求体。
  const rawMarkdown = typeof payload.markdown === "string" ? payload.markdown : "";
  const rawEntries = Array.isArray(payload.entries) ? (payload.entries as RendererDebugEntry[]) : [];
  const protectedBatch =
    accessEvent.test(rawMarkdown) ||
    rawEntries.some((entry) => typeof entry?.text === "string" && accessEvent.test(entry.text));
  const markdown = protectedBatch ? "受管访问操作（详情见项目记录）\n" : redactSecrets(rawMarkdown);
  const entries = rawEntries.filter(Boolean).map((entry) => ({
    at: typeof entry.at === "string" ? redactSecrets(entry.at) : undefined,
    kind: typeof entry.kind === "string" ? redactSecrets(entry.kind) : undefined,
    rowId: typeof entry.rowId === "string" ? redactSecrets(entry.rowId) : undefined,
    text: protectedBatch ? "受管访问操作" : typeof entry.text === "string" ? redactSecrets(entry.text) : undefined,
  }));
  const assets = !protectedBatch && Array.isArray(payload.assets) ? (payload.assets as RendererDebugAsset[]) : [];
  if (!markdown && entries.length === 0 && assets.length === 0) return { ok: true };

  const sessionRoot = join(options.rexynRoot, "debugLog", sessionId);
  await mkdir(sessionRoot, { recursive: true, mode: 0o700 });
  const transcript = join(sessionRoot, "transcript.md");
  if (!existsSync(transcript)) {
    await appendFile(
      transcript,
      [
        `# 会话 ${sessionId}`,
        "",
        "> 本文件由「日志调试模式」生成，供人 / 代码型 AI 复查。",
        "> 内容来自渲染层已解码的会话投影（用户输入 / 回复 / 思考 / 工具调用及其输出）；",
        "> 脱敏条目逐行保存在同目录 events.jsonl。",
        `> 记录起点：${new Date().toLocaleString("zh-CN", { hour12: false })}。`,
        "> 若会话在此之前已经开始，早期内容不在本文件内。",
        "",
      ].join("\n"),
      { mode: 0o600 },
    );
  }
  // 二进制先落盘再写正文：正文里的 assets/xxx 引用必须指向已存在的文件。
  if (assets.length > 0) {
    const assetsDir = join(sessionRoot, "assets");
    await mkdir(assetsDir, { recursive: true, mode: 0o700 });
    for (const asset of assets) {
      const name = safeAssetName(asset?.name);
      const base64 = typeof asset?.base64 === "string" ? asset.base64 : "";
      if (!name || !base64) continue;
      const target = join(assetsDir, name);
      if (existsSync(target)) continue;
      try {
        await writeFile(target, Buffer.from(base64, "base64"), { mode: 0o600 });
        await appendFile(
          join(sessionRoot, "assets.jsonl"),
          `${JSON.stringify({ name, mime: asset?.mime ?? "", bytes: Buffer.byteLength(base64, "base64") })}\n`,
          { mode: 0o600 },
        );
      } catch {
        // 单个资产失败不影响文本记录
      }
    }
  }
  if (markdown) await appendFile(transcript, markdown, { mode: 0o600 });
  if (entries.length > 0) {
    const lines = entries.map((entry) => JSON.stringify(entry)).join("\n");
    await appendFile(join(sessionRoot, "events.jsonl"), `${lines}\n`, { mode: 0o600 });
  }
  return { ok: true };
}

/** 只允许单段文件名：拒绝路径分隔符与 ..，避免渲染层把文件写到 assets/ 之外。 */
function safeAssetName(name: unknown): string {
  const raw = typeof name === "string" ? name.trim() : "";
  if (!raw || raw.includes("/") || raw.includes("\\") || raw.includes("..")) return "";
  return raw.slice(-120);
}

/**
 * 调试日志唯一的硬规则：不落任何明文密钥。
 *
 * 这些日志会被直接喂给模型做复盘，明文 AccessKey 一旦进去就等于永久泄露
 * （备份、同步、分享都会带走它）。这里做的是"已知形态一律打掉"，
 * 不做启发式：漏一个比多误伤一个严重得多，所以宁可把可疑长串一起redact。
 */
const accessEvent = /rexyn_access_[a-z]+|\/api\/v2\/(?:projects\/[^/\s]+\/environments\/[^/\s]+\/)?access\//iu;
const secretField =
  /^(?:authorization|cookie|[a-z_-]*token|password|secret|secret[_-]?key|client-key-data|private[_-]?key|x-rexyn-(?:access(?:-session)?|local-token))$/iu;
function safeEventLine(raw: string): string {
  if (!raw) return "";
  try {
    const event = JSON.parse(raw) as { type?: unknown; timestamp?: unknown };
    if (accessEvent.test(raw))
      return JSON.stringify({
        type: typeof event.type === "string" && MARKDOWN_TYPES.has(event.type) ? event.type : "access_event",
        timestamp:
          typeof event.timestamp === "string" && Number.isFinite(Date.parse(event.timestamp))
            ? new Date(event.timestamp).toISOString()
            : undefined,
        payload: { toolName: "受管访问操作" },
      });
    return JSON.stringify(event, (key, value: unknown) =>
      secretField.test(key) ? "[REDACTED]" : typeof value === "string" ? redactSecrets(value) : value,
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
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/gu, "[REDACTED:KEY]")
    .replace(/\bBearer[ \t]+[^\s"'\x60,;]+/giu, "Bearer [REDACTED]")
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
