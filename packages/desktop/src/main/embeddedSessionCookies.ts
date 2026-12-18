import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Cookie, CookiesSetDetails, Session } from "electron";

/**
 * 内置浏览器分区（persist:zcode-embedded-browser）的普通 cookie 由 Chromium
 * 自己持久化，但站点用「会话 cookie」（无 Expires/Max-Age，如腾讯云控制台
 * 的登录态）不会写入 Cookies SQLite，进程退出即随内存消失。
 *
 * 这里在运行期间跟踪该分区的会话 cookie，原子写入一个 0600 私有文件；下次
 * 启动、任何 webview 加载前按原域名/路径/属性重新注入（仍为会话 cookie）。
 * 站点主动登出/删除 cookie 时，变更事件会把快照同步更新为空或最新状态；
 * 用户执行「全部清除」时必须删除此文件，否则会把已清理的登录态复活。
 */
export const EMBEDDED_SESSION_COOKIES_FILENAME = "embedded-browser-session-cookies.json";
const MAX_COOKIES = 2048;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const SNAPSHOT_DEBOUNCE_MS = 400;
const SNAPSHOT_INTERVAL_MS = 8000;

type StoredSessionCookie = {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: "unspecified" | "no_restriction" | "lax" | "strict";
  hostOnly: boolean;
};

type CookieLogger = {
  info?: (...args: unknown[]) => void;
  warn?: (...args: unknown[]) => void;
};

type CookieJar = Session["cookies"];

function isSessionCookie(cookie: Cookie): boolean {
  return cookie.session === true || cookie.expirationDate === undefined;
}

function toStored(cookie: Cookie): StoredSessionCookie | undefined {
  const name = typeof cookie.name === "string" ? cookie.name : "";
  const domain = typeof cookie.domain === "string" ? cookie.domain : "";
  if (!name || !domain) return undefined;
  const sameSite: StoredSessionCookie["sameSite"] =
    cookie.sameSite === "no_restriction" ||
    cookie.sameSite === "lax" ||
    cookie.sameSite === "strict"
      ? cookie.sameSite
      : "unspecified";
  return {
    name,
    value: typeof cookie.value === "string" ? cookie.value : "",
    domain,
    path: typeof cookie.path === "string" && cookie.path.startsWith("/") ? cookie.path : "/",
    secure: cookie.secure === true,
    httpOnly: cookie.httpOnly === true,
    sameSite,
    hostOnly: cookie.hostOnly === true,
  };
}

function validStored(value: unknown): value is StoredSessionCookie {
  if (!value || typeof value !== "object") return false;
  const c = value as Record<string, unknown>;
  return (
    typeof c.name === "string" &&
    c.name.length > 0 &&
    c.name.length <= 4096 &&
    typeof c.value === "string" &&
    c.value.length <= 65536 &&
    typeof c.domain === "string" &&
    c.domain.length > 0 &&
    c.domain.length <= 1024 &&
    typeof c.path === "string" &&
    c.path.startsWith("/") &&
    typeof c.secure === "boolean" &&
    typeof c.httpOnly === "boolean" &&
    (c.sameSite === "unspecified" ||
      c.sameSite === "no_restriction" ||
      c.sameSite === "lax" ||
      c.sameSite === "strict") &&
    typeof c.hostOnly === "boolean"
  );
}

function parseStored(raw: string): StoredSessionCookie[] {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) return [];
  const result: StoredSessionCookie[] = [];
  for (const item of parsed) {
    if (result.length >= MAX_COOKIES) break;
    if (validStored(item)) result.push(item);
  }
  return result;
}

function serialize(cookies: StoredSessionCookie[]): string {
  const sorted = [...cookies].sort((a, b) =>
    `${a.domain}\n${a.path}\n${a.name}`.localeCompare(`${b.domain}\n${b.path}\n${b.name}`),
  );
  return JSON.stringify(sorted);
}

function setDetails(cookie: StoredSessionCookie): CookiesSetDetails | undefined {
  const host = cookie.domain.replace(/^\./, "");
  if (!host || /[\s/@]/.test(host)) return undefined;
  const details: CookiesSetDetails = {
    url: `${cookie.secure ? "https" : "http"}://${host}${cookie.path}`,
    name: cookie.name,
    value: cookie.value,
    path: cookie.path,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    sameSite: cookie.sameSite,
  };
  // host-only cookie 不带 Domain 属性；带 Domain 的 cookie 保留前导点。
  if (!cookie.hostOnly) {
    details.domain = cookie.domain.startsWith(".") ? cookie.domain : `.${cookie.domain}`;
  }
  return details;
}

async function readStoredFile(filePath: string): Promise<StoredSessionCookie[]> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch {
    return [];
  }
  if (raw.length > MAX_FILE_BYTES) return [];
  try {
    return parseStored(raw);
  } catch {
    return [];
  }
}

async function writeStoredFile(filePath: string, data: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(tmp, data, { encoding: "utf8", mode: 0o600 });
    await rename(tmp, filePath);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function readPersistedSessionCookies(filePath: string): Promise<number> {
  return (await readStoredFile(filePath)).length;
}

export async function restorePersistedSessionCookies(
  cookies: CookieJar,
  filePath: string,
  logger?: CookieLogger,
): Promise<number> {
  const stored = await readStoredFile(filePath);
  if (stored.length === 0) return 0;
  let restored = 0;
  for (const cookie of stored) {
    const details = setDetails(cookie);
    if (!details) continue;
    try {
      await cookies.set(details);
      restored++;
    } catch {
      // 单条损坏/已不接受的属性不阻断其它登录态恢复。
    }
  }
  if (restored > 0) {
    await cookies.flushStore().catch(() => undefined);
  }
  logger?.info?.("[embedded-session-cookies] 已恢复会话级 Cookie", {
    stored: stored.length,
    restored,
  });
  return restored;
}

export async function clearPersistedSessionCookies(filePath: string): Promise<void> {
  await rm(filePath, { force: true }).catch(() => undefined);
}

let activeController: EmbeddedSessionCookiePersistence | undefined;

/**
 * 维护一个分区会话 cookie 的持久化快照。运行期间通过 Cookie 变更事件和
 * 周期兜底刷新文件；退出前调用 flush() 保证最后一批登录 cookie 已落盘。
 */
export class EmbeddedSessionCookiePersistence {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private interval: ReturnType<typeof setInterval> | undefined;
  private chain: Promise<void> = Promise.resolve();
  private lastSerialized = "";
  private disposed = false;
  private readonly onChanged = () => this.schedule();

  constructor(
    private readonly cookies: CookieJar,
    readonly filePath: string,
    private readonly logger?: CookieLogger,
  ) {}

  async start(): Promise<number> {
    const restored = await restorePersistedSessionCookies(
      this.cookies,
      this.filePath,
      this.logger,
    );
    this.cookies.on("changed", this.onChanged);
    this.interval = setInterval(() => {
      this.enqueueFlush();
    }, SNAPSHOT_INTERVAL_MS);
    this.interval.unref?.();
    return restored;
  }

  private schedule(): void {
    if (this.disposed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.enqueueFlush();
    }, SNAPSHOT_DEBOUNCE_MS);
    this.timer.unref?.();
  }

  private enqueueFlush(): void {
    if (this.disposed) return;
    this.chain = this.chain.then(() => this.flushNow()).catch((error: unknown) => {
      this.logger?.warn?.("[embedded-session-cookies] 写入失败", {
        name: error instanceof Error ? error.name : "UnknownError",
      });
    });
  }

  private async flushNow(): Promise<void> {
    const all = await this.cookies.get({});
    const sessionCookies: StoredSessionCookie[] = [];
    for (const cookie of all) {
      if (!isSessionCookie(cookie)) continue;
      const stored = toStored(cookie);
      if (stored) sessionCookies.push(stored);
      if (sessionCookies.length >= MAX_COOKIES) break;
    }
    const serialized = serialize(sessionCookies);
    if (serialized === this.lastSerialized) return;
    if (serialized.length > MAX_FILE_BYTES) {
      this.logger?.warn?.("[embedded-session-cookies] 快照超过上限，跳过写入", {
        bytes: serialized.length,
      });
      return;
    }
    await writeStoredFile(this.filePath, serialized);
    this.lastSerialized = serialized;
  }

  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    await this.chain;
    this.chain = this.chain.then(() => this.flushNow());
    await this.chain.catch((error: unknown) => {
      this.logger?.warn?.("[embedded-session-cookies] 退出前写入失败", {
        name: error instanceof Error ? error.name : "UnknownError",
      });
    });
  }

  /** 清理全部浏览器数据时调用：等待在途写入后删除文件并重置比较基线。 */
  async clear(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    await this.chain;
    await clearPersistedSessionCookies(this.filePath);
    this.lastSerialized = "[]";
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.interval) clearInterval(this.interval);
    this.timer = undefined;
    this.interval = undefined;
    this.cookies.removeListener("changed", this.onChanged);
    if (activeController === this) activeController = undefined;
  }
}

export async function createEmbeddedSessionCookiePersistence(options: {
  cookies: CookieJar;
  filePath: string;
  logger?: CookieLogger;
}): Promise<EmbeddedSessionCookiePersistence> {
  const persistence = new EmbeddedSessionCookiePersistence(
    options.cookies,
    options.filePath,
    options.logger,
  );
  await persistence.start();
  activeController = persistence;
  return persistence;
}

/** 供 browserDataManager 的「全部清除」调用，确保与运行中的刷新队列串行。 */
export async function clearActiveEmbeddedSessionCookies(filePath: string): Promise<void> {
  if (activeController && activeController.filePath === filePath) {
    await activeController.clear();
    return;
  }
  await clearPersistedSessionCookies(filePath);
}
