import type { ConversationTelemetryInput } from "@zcode/shared/zcode-protocol-v4";
import { bridge } from "./bridge.js";
import type { DeploymentProject } from "./useDeploymentProjects.js";

type Kind = "model" | "execution" | "operator" | "retry";
type Span = {
  kind: Kind;
  step: string;
  startMs: number;
  endMs: number;
  outcome: "ok" | "failed" | "observed" | "retry";
};
type Times = {
  id: string;
  path: string;
  deployment?: string;
  events: Span[];
  starts: Map<string, number>;
  timer?: ReturnType<typeof setTimeout>;
  busy: boolean;
  errors: number;
};
const buffers = new Map<string, Times>();
const bindings = new Map<string, string>();
const index = (path: string, session: string) => JSON.stringify([path, session]);

// Only bounded intervals are buffered before project creation. No payload,
// provider name, command, tool argument or chat content is copied.
function buffer(path: string, id: string) {
  const key = index(path, id);
  let row = buffers.get(key);
  if (!row) {
    if (buffers.size >= 64) {
      const first = Array.from(buffers.entries()).find(([, v]) => !v.busy && !v.deployment);
      if (first) buffers.delete(first[0]);
      else {
        const idle = Array.from(buffers.entries()).find(
          ([, v]) => !v.busy && !v.starts.size && !v.events.length,
        );
        if (idle) buffers.delete(idle[0]);
        else return;
      }
    }
    row = {
      id,
      path,
      deployment: bindings.get(key),
      events: [],
      starts: new Map(),
      busy: false,
      errors: 0,
    };
    buffers.set(key, row);
  }
  return row;
}
async function pathHash(path: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(path));
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("");
}
function schedule(target: Times) {
  if (
    !target.deployment ||
    !target.events.length ||
    target.timer ||
    target.busy ||
    target.errors >= 5
  )
    return;
  target.timer = setTimeout(
    () => {
      target.timer = undefined;
      void flush(target);
    },
    500 * 2 ** target.errors,
  );
}
async function flush(target: Times) {
  const deploymentId = target.deployment;
  if (!deploymentId || target.busy || !target.events.length) return;
  target.busy = true;
  const batch = target.events.slice(0, 96);
  try {
    const workspaceDigest = await pathHash(target.path);
    if (target.deployment !== deploymentId) return;
    const reply = await bridge<{ deploymentId: string; accepted: number }>(
      "/api/v2/access/workspace/timings",
      "POST",
      { deploymentId, session: target.id, workspaceDigest, intervals: batch },
    );
    if (reply.deploymentId !== deploymentId || reply.accepted !== batch.length)
      throw new Error("scope");
    if (target.deployment === deploymentId) {
      target.events = target.events.filter((s) => !batch.includes(s));
      target.errors = 0;
    }
  } catch {
    target.errors++;
  } finally {
    target.busy = false;
    schedule(target);
  }
}
export function bindDeploymentTimes(projects: DeploymentProject[]) {
  const duplicates = new Set<string>();
  bindings.clear();
  for (const p of projects) {
    if (!p.id || !p.source_session_id || !p.source_workspace_path) continue;
    const key = index(p.source_workspace_path, p.source_session_id);
    if (bindings.has(key)) duplicates.add(key);
    bindings.set(key, p.id);
  }
  for (const key of duplicates) bindings.delete(key);
  for (const [key, target] of buffers) {
    const current = bindings.get(key);
    if (target.deployment && current !== target.deployment) {
      clearTimeout(target.timer);
      target.deployment = undefined;
      buffers.delete(key);
      continue;
    }
    target.deployment = current;
    target.errors = 0;
    schedule(target);
  }
}
function add(
  t: Times,
  kind: Kind,
  step: string,
  start: number | undefined,
  end: number,
  outcome: Span["outcome"],
) {
  if (
    !start ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    Math.trunc(end) <= Math.trunc(start)
  )
    return;
  const span = { kind, step, startMs: Math.trunc(start), endMs: Math.trunc(end), outcome };
  if (t.events.length >= 512) t.events.shift();
  t.events.push(span);
  schedule(t);
}
function take(t: Times, key: string) {
  const start = t.starts.get(key);
  t.starts.delete(key);
  return start;
}
function start(t: Times, key: string, time: number) {
  if (t.starts.size >= 512) t.starts.delete(t.starts.keys().next().value ?? "");
  t.starts.set(key, time);
}

// The host's existing local attachment is the only live model timing source.
// Replay snapshots and token counts cannot establish a request duration.
export function observeDeploymentFact(path: string, fact: ConversationTelemetryInput) {
  if (typeof window === "undefined" || !window.rexyn || !path || !fact.sessionId) return;
  if (
    fact.kind !== "model.request.status" &&
    fact.kind !== "permission.lifecycle" &&
    fact.kind !== "tool.lifecycle"
  )
    return;
  const t = buffer(path, fact.sessionId);
  if (!t) return;
  const at = fact.occurredAt;
  if (fact.kind === "model.request.status") {
    if (fact.querySource && fact.querySource !== "main_turn") return;
    const key = "model/" + fact.requestId + "/" + fact.attempt;
    const backoff = "retry/" + (fact.queryId || fact.requestId);
    if (fact.status === "model_retry_scheduled") {
      start(t, backoff, at);
      return;
    }
    if (fact.status === "model_request_started") {
      add(t, "retry", "dialog.retry", take(t, backoff), at, "retry");
      start(t, key, at);
      return;
    }
    if (fact.status === "model_request_completed" || fact.status === "model_request_failed") {
      const a = take(t, key);
      add(
        t,
        "model",
        "dialog.model",
        fact.durationMs !== undefined ? at - fact.durationMs : a,
        at,
        fact.status === "model_request_completed" ? "ok" : "failed",
      );
    }
  } else if (fact.kind === "permission.lifecycle") {
    const key = "permission/" + fact.toolCallId;
    if (fact.phase === "requested") start(t, key, at);
    else add(t, "operator", "dialog.permission", take(t, key), at, "observed");
  } else {
    if (fact.background || fact.parentToolCallId || fact.childSessionId) return;
    const key = "tool/" + fact.toolCallId;
    if (fact.phase === "started") start(t, key, at);
    if (fact.phase === "completed" || fact.phase === "failed") {
      const a = take(t, key);
      if (/(?:delivery|retirement|approval)_status$/i.test(fact.toolName ?? "")) return;
      add(
        t,
        "execution",
        "dialog.tool",
        fact.durationMs !== undefined ? at - fact.durationMs : a,
        at,
        fact.phase === "completed" ? "ok" : "failed",
      );
    }
  }
}

type Question = {
  interactionId: string;
  kind: string;
  createdAt: number;
  autoResolution?: unknown;
};
export function observeDeploymentQuestions(
  path: string,
  session: string,
  items: readonly Question[],
  now: number,
) {
  if (typeof window === "undefined" || !window.rexyn || !session) return;
  const t = buffer(path, session);
  if (!t) return;
  const pending = new Set<string>();
  for (const item of items) {
    if (item.kind !== "userInput") continue;
    const key = "input/" + item.interactionId;
    if (item.autoResolution) {
      t.starts.delete(key);
      continue;
    }
    pending.add(key);
    if (!t.starts.has(key)) start(t, key, item.createdAt);
  }
  for (const key of t.starts.keys()) {
    if (key.startsWith("input/") && !pending.has(key))
      add(t, "operator", "dialog.input", take(t, key), now, "observed");
  }
}
