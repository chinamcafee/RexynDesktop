import { readFileSync } from "node:fs";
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
