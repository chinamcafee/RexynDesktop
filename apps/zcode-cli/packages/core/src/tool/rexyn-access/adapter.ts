import { createHash, createHmac, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import {
  RexynAccessOutputSchema,
  type RexynAccessAction,
  type RexynAccessInput,
  type RexynAccessOutput,
} from "@zcode/contracts";
import {
  ACCESS_TIMEOUT_MS,
  MAX_ACCESS_BYTES,
  type AccessCaller,
  type AccessPort,
} from "./contract.js";

// Same operation device, different workspaces or sessions: never share a
// delegation. Process restart deliberately discards the derivation secret.
const secret = randomBytes(32);
const sign = (parts: readonly string[]) =>
  createHmac("sha256", secret).update(JSON.stringify(parts)).digest("hex");
const prefix = "/api/v2";
const retirementTimeout = 2000;
type AccessSession = { salt: string; actors: Set<string>; origin: string };
const sessions = new Map<string, AccessSession>();
function scopeKey(workspace: string, session: string) {
  return sign([workspace, session]);
}
function sessionActor(caller: AccessCaller, base: string, origin: string) {
  const key = scopeKey(caller.workspace, caller.sessionId);
  let active = sessions.get(key);
  if (!active) {
    active = { salt: randomBytes(32).toString("hex"), actors: new Set(), origin };
    sessions.set(key, active);
  }
  if (active.origin !== origin) throw Error("access_scope_changed");
  const id = sign([active.salt, base]);
  active.actors.add(id);
  return id;
}
// Closing the runtime invalidates this local capability even when the
// Bridge is unreachable. Transport loss cannot transfer it to a new session.
export async function endAccessSession(workspace: string, session: string) {
  const key = scopeKey(workspace, session);
  const active = sessions.get(key);
  if (!active) return;
  sessions.delete(key);
  if (active.origin !== accessOrigin()) return;
  const token = await bridgeToken().catch(() => "");
  if (!token) return;
  const signal = AbortSignal.timeout(retirementTimeout);
  await Promise.allSettled(
    [...active.actors].map(async (actor) => {
      const response = await fetch(active.origin + prefix + "/access/session/revoke", {
        method: "POST",
        redirect: "error",
        signal,
        headers: {
          Authorization: "Bearer " + token,
          "X-Rexyn-Access-Session": actor,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ requestId: sign(["revoke", actor]) }),
      });
      await response.body?.cancel();
    }),
  );
}
const allowedErrors = new Set([
  "forbidden",
  "desktop_required",
  "not_found",
  "delegation_expired",
  "lease_expired",
  "stale_revision",
  "target_mismatch",
  "lease_generation_conflict",
  "control_conflict",
  "network_plan_required",
  "request_conflict",
  "invalid_request",
  "probe_failed",
]);
const MIN_PORT = 1024;
const MAX_PORT = 65535;
const TOKEN_LIMIT = 4096;
export function accessOrigin(): string | undefined {
  const origin = process.env.REXYN_BRIDGE_URL?.trim().replace(/\/+$/u, "");
  const match = origin?.match(/^http:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})$/u);
  if (!match || Number(match[1]) < MIN_PORT || Number(match[1]) > MAX_PORT) return undefined;
  return origin;
}
async function bridgeToken(): Promise<string> {
  const explicit = process.env.REXYN_BRIDGE_TOKEN?.trim();
  if (explicit) return explicit;
  const home = process.env.REXYN_HOME?.trim();
  const root =
    process.env.REXYN_BRIDGE_DATA_DIR?.trim() || (home ? join(home, "bridge") : undefined);
  if (!root || !isAbsolute(root)) throw Error("access_unavailable");
  const file = await open(
    join(root, "bridge.token"),
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    const st = await file.stat();
    if (
      !st.isFile() ||
      st.size > TOKEN_LIMIT ||
      (process.platform !== "win32" && ((st.mode & 0o077) !== 0 || st.uid !== process.getuid?.()))
    )
      throw Error("access_unavailable");
    return (await file.readFile("utf8")).trim();
  } finally {
    await file.close();
  }
}
const REQUIREMENTS_DEADLINE_MS = 14 * 60 * 1000;
const CHOICE_ID = /^choice_[a-f0-9]{32}$/u;

// An intake is not a purchase decision. The local desktop signs it separately.
// Waiting and retries share one host-derived creation key. The command does
// not create project metadata until that exact request has been accepted.
async function waitForCompute(
  origin: string,
  token: string,
  signal: AbortSignal,
  scope: Record<string, unknown>,
): Promise<string> {
  const stop = AbortSignal.any([signal, AbortSignal.timeout(REQUIREMENTS_DEADLINE_MS)]);
  let id: string | undefined;
  while (!stop.aborted) {
    const resp = await fetch(origin + prefix + "/workspace/requirements", {
      method: "POST",
      redirect: "error",
      signal: stop,
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ ...scope, id, wait: true }),
    });
    const row = await body(resp, intakeErrors);
    if (
      !row ||
      typeof row !== "object" ||
      !("state" in row) ||
      !("id" in row) ||
      !("cloudWrite" in row) ||
      row.cloudWrite !== false ||
      typeof row.id !== "string" ||
      !CHOICE_ID.test(row.id) ||
      (id && row.id !== id)
    )
      throw Error("requirements_invalid");
    if (row.state === "accepted" && !stop.aborted) return row.id;
    if (row.state !== "waiting") throw Error("requirements_cancelled_or_expired");
    id = row.id;
  }
  throw Error("requirements_cancelled_or_expired");
}
export async function createLocalProject(
  project: Record<string, unknown>,
  caller: { sessionId: string; toolCallId: string; abortSignal: AbortSignal },
  collectCompute = false,
) {
  const origin = accessOrigin();
  if (!origin || !caller.sessionId || !caller.toolCallId) throw Error("project_invalid_scope");
  const token = await bridgeToken().catch(() => "");
  if (!token) throw Error("project_bridge_unavailable");
  const key = createHash("sha256")
    .update(JSON.stringify([caller.sessionId, caller.toolCallId]))
    .digest("hex");
  const requirementsId = collectCompute
    ? await waitForCompute(origin, token, caller.abortSignal, {
        requestId: "create-" + key,
        session: caller.sessionId,
        name: project.name,
        stage: project.environment,
        provider: project.provider,
      })
    : undefined;
  if (caller.abortSignal.aborted) throw Error("project_cancelled");
  const response = await fetch(origin + prefix + "/workspace/projects", {
    method: "POST",
    signal: caller.abortSignal,
    redirect: "error",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ ...project, request_id: "create-" + key }),
  });
  return { response, requirementsId };
}
// 旧独立采购与工作台共用本机通道。这里只传意图，永不接受路径、凭据或批准人。
export async function postLocalCloud(
  action: "plan" | "execute",
  intent: Record<string, unknown>,
  signal: AbortSignal,
) {
  const origin = accessOrigin();
  if (!origin || signal.aborted) throw Error("cloud_invalid_scope");
  const token = await bridgeToken().catch(() => "");
  if (!token || signal.aborted) throw Error("cloud_unavailable");
  const response = await fetch(
    origin + (action === "plan" ? "/api/cloud/plan" : "/api/cloud/execute"),
    {
      method: "POST",
      redirect: "error",
      signal,
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ ...intent, actor: "rexyn-agent@local" }),
    },
  );
  return body(response);
}

// 原回执可能携带云端错误详情。原会话只接收本地约定的恢复动作。
const intakeErrors = new Map([
  [
    "identity_required",
    "请在原会话用 rexyn_cloud_identities 核对已有身份与环境，确需接管时经授权用 rexyn_console_takeover 完成后再继续。尚未建项。",
  ],
  ["identity_inventory_unavailable", "先恢复本机身份清单读取，不要接管新身份。"],
  ["requirements_changed", "先核对原会话与范围，勿重复创建。"],
  ["placement_unavailable", "当前云暂不支持受管新购，先核对云工具与支持能力。"],
]);

async function body(response: Response, guidance?: ReadonlyMap<string, string>): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw Error("access_unavailable");
  const chunks: Buffer[] = [];
  let n = 0;
  try {
    for (;;) {
      const b = await reader.read();
      if (b.done) break;
      n += b.value.length;
      if (n > MAX_ACCESS_BYTES) {
        await reader.cancel();
        throw Error("access_budget");
      }
      chunks.push(Buffer.from(b.value));
    }
  } finally {
    reader.releaseLock();
  }
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!response.ok) {
    if (value && typeof value === "object" && "error" in value) {
      const err = value.error;
      if (err && typeof err === "object" && "code" in err && typeof err.code === "string") {
        const hint = guidance?.get(err.code);
        if (hint) throw Error(err.code + " · " + hint);
        if (allowedErrors.has(err.code)) throw Error("access_" + err.code);
      }
    }
    throw Error("access_unavailable");
  }
  return value;
}
function validResult(
  out: RexynAccessOutput,
  verb: RexynAccessAction,
  input: RexynAccessInput,
  actor: string,
) {
  if (
    out.tool !== verb ||
    out.projectId !== input.project_id ||
    out.environmentId !== input.environment_id ||
    out.sessionId !== actor
  )
    return false;
  // 审批期间 Bridge 故意不回显未授权的目标或代次，不能把没有权限误判为投影损坏。
  if (out.state === "delegation_required") {
    return (
      out.leaseId === undefined &&
      out.generation === undefined &&
      out.bindingId === undefined &&
      out.entryId === undefined &&
      out.lease === undefined &&
      out.result === undefined &&
      out.expiresAt === undefined &&
      out.previewId === undefined &&
      out.action === undefined &&
      !out.closed &&
      !out.detached &&
      (verb === "list" || verb === "status" ? out.items?.length === 0 : out.items === undefined)
    );
  }
  if ("lease_id" in input && input.lease_id && input.lease_id !== out.leaseId) return false;
  if ("generation" in input && input.generation && out.generation !== input.generation)
    return false;
  if ("entry_id" in input && input.entry_id && out.entryId && input.entry_id !== out.entryId)
    return false;
  if (verb === "list" || verb === "status")
    return (
      out.state === "ready" &&
      Array.isArray(out.items) &&
      out.items.length > 0 &&
      out.items.every(
        (v) =>
          (!("lease_id" in input && input.lease_id) || v.leaseId === input.lease_id) &&
          (!("generation" in input && input.generation) || v.generation === input.generation),
      )
    );
  if (verb === "inspect") {
    if (
      out.state !== "verified" ||
      !out.result ||
      out.action !== (("action" in input && input.action) || "service.health")
    )
      return false;
    return "ready" in out.result
      ? out.action === "cluster.nodes.summary" &&
          out.result.total === out.result.ready + out.result.notReady
      : out.action === "service.health";
  }
  if (verb === "release")
    return "scope" in input && input.scope === "lease"
      ? out.closed === true && out.state === "closed"
      : out.detached === true && out.state === "detached";
  return out.state === "pending_review"
    ? verb === "open" && !!out.previewId
    : out.state === "ready" && !!out.lease && out.lease.leaseId === out.leaseId;
}
export const bridgePort: AccessPort = {
  async run(verb, input, caller: AccessCaller) {
    const origin = accessOrigin();
    if (!origin) throw Error("access_unavailable");
    const signal = AbortSignal.any([caller.signal, AbortSignal.timeout(ACCESS_TIMEOUT_MS)]);
    try {
      signal.throwIfAborted();
      const token = await bridgeToken();
      if (!/^[\x21-\x7e]{16,4096}$/u.test(token)) throw Error("access_unavailable");
      const base =
        prefix +
        "/projects/" +
        encodeURIComponent(input.project_id) +
        "/environments/" +
        encodeURIComponent(input.environment_id) +
        "/access";
      const actor = sessionActor(caller, base, origin);
      const headers = {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        "X-Rexyn-Access-Session": actor,
        "X-Rexyn-Trace": sign(["trace", caller.trace]),
      };
      const request = async (path: string, payload?: unknown) =>
        body(
          await fetch(origin + path, {
            method: payload ? "POST" : "GET",
            headers,
            body: payload ? JSON.stringify(payload) : undefined,
            redirect: "error",
            signal,
          }),
        );
      const auth = await request(prefix + "/access/session");
      if (
        !auth ||
        typeof auth !== "object" ||
        !("sessionId" in auth) ||
        typeof auth.sessionId !== "string" ||
        !/^agent-[0-9a-f]{16}$/u.test(auth.sessionId)
      )
        throw Error("access_unavailable");
      const raw = await request(base + "/tools/" + verb, {
        requestId:
          "chat-" +
          createHash("sha256")
            .update(JSON.stringify(["rexyn.access.v1", caller.sessionId, caller.call]))
            .digest("hex"),
        ...("handoff_id" in input ? { handoffId: input.handoff_id } : {}),
        ...("lease_id" in input ? { leaseId: input.lease_id } : {}),
        ...("entry_id" in input ? { entryId: input.entry_id } : {}),
        ...("generation" in input ? { generation: input.generation } : {}),
        ...("action" in input ? { action: input.action } : {}),
        ...("scope" in input ? { scope: input.scope } : {}),
      });
      const out = RexynAccessOutputSchema.parse(raw);
      if (!validResult(out, verb, input, auth.sessionId)) throw Error("access_invalid_projection");
      return out;
    } catch (e) {
      // Never copy a response body, request, path, headers or credentials into
      // an exception returned to the model.
      if (signal.aborted) throw Error("access_cancelled");
      if (e instanceof Error && /^access_[a-z_]+$/u.test(e.message)) throw e;
      throw Error("access_unavailable");
    }
  },
};
