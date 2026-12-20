import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * 把 Bridge 的 shell 事件转给渲染层。
 *
 * 为什么走 main 代理：bridge.token 只应停在主进程；渲染层即使被插件/XSS 影响，
 * 也不该直接拿到本机运维令牌。
 */
let cachedToken = "";

function bridgeToken(): string {
  if (cachedToken) return cachedToken;
  try {
    cachedToken = readFileSync(join(homedir(), ".RexynDesktop", "bridge", "bridge.token"), "utf8").trim();
  } catch {
    cachedToken = "";
  }
  return cachedToken;
}

async function bridgeFetch(path: string, timeoutMs = 5000): Promise<unknown> {
  const token = bridgeToken();
  if (!token) return { seq: 0, events: [] };
  const response = await fetch(`http://127.0.0.1:8787${path}`, {
    headers: { "X-Rexyn-Local-Token": token },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) return { seq: 0, events: [] };
  return response.json();
}

export function getRexynShellEvents(since: number): Promise<{ seq: number; events: unknown[] }> {
  return bridgeFetch(`/api/shell/events?since=${encodeURIComponent(String(since))}&limit=400`) as Promise<{
    seq: number;
    events: unknown[];
  }>;
}

export async function cancelRexynShellCommand(commandId: string): Promise<{ cancelled: boolean }> {
  const result = (await bridgeFetch(
    `/api/shell/cancel?command_id=${encodeURIComponent(commandId)}`,
  )) as { cancelled?: boolean };
  return { cancelled: Boolean(result?.cancelled) };
}

/**
 * 镜像事件落盘：~/.RexynDesktop/debugLog/<session>/shell-mirror.jsonl
 *
 * 为什么要单独一条线：AI 只读终端是给"看"的，排查时需要能 grep 的原始行；
 * 与 agent 事件分开存，避免把两种时间轴混在一个文件里。
 */
export function appendRexynShellDebug(sessionId: string, events: unknown[]): void {
  const raw = String(sessionId ?? "").trim();
  // debugLog 只允许按真实会话 id 分目录；没有会话或调用方传入占位值时直接丢弃，
  // 绝不生成 unscoped 之类的目录。
  if (!raw || raw === "unscoped") return;
  const safeSession = raw.replace(/[^A-Za-z0-9_.-]/g, "");
  if (!safeSession || safeSession === "unscoped" || !Array.isArray(events) || events.length === 0) return;
  const dir = join(homedir(), ".RexynDesktop", "debugLog", safeSession);
  try {
    mkdirSync(dir, { recursive: true });
    const lines = events
      .map((event) => JSON.stringify({ logged_at: new Date().toISOString(), ...(event as object) }))
      .join("\n");
    appendFileSync(join(dir, "shell-mirror.jsonl"), lines + "\n");
  } catch {
    // debugLog 失败不能影响终端显示
  }
}
