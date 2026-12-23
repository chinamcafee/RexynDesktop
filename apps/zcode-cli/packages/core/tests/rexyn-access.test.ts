import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSessionId,
  REXYN_DESKTOP_INPUT,
  RexynProjectCreateInputSchema,
  RexynProjectCreateRuntimeInputSchema,
  type TurnInputIntentMetadata,
} from "@zcode/contracts";
import { createTestAgentRuntime } from "./test-agent-runtime.js";
import { createTestModelFactory } from "./test-runtime-model.js";
import { createTestSessionEventStore } from "./test-event-store.js";
import { createServer } from "node:http";
import { once } from "node:events";
import { registerBuiltInTools } from "../src/tool/handlers/index.js";
import { createToolRegistry } from "../src/tool/registry.js";
import {
  canUseRexynAccess,
  endAccessSession,
  localAccessEntries,
} from "../src/tool/rexyn-access/index.js";
import type { ToolExecutionContext } from "../src/tool/types.js";

const names = ["list", "preview", "open", "status", "inspect", "release"].map(
  (x) => "rexyn_access_" + x,
);
const input = { project_id: "demo", environment_id: "staging" };
function context(id = "local"): ToolExecutionContext {
  return {
    toolCallId: "t1",
    sessionId: id as ToolExecutionContext["sessionId"],
    traceId: "trace-1" as ToolExecutionContext["traceId"],
    clientMode: "desktop-continuous",
    runtimeScope: "main",
    workspaceRoot: "/fixture",
    workingDirectory: "/fixture",
    abortSignal: AbortSignal.timeout(4000),
  };
}
function registered(enabled = true) {
  const registry = createToolRegistry();
  registerBuiltInTools(registry);
  if (enabled) for (const entry of localAccessEntries(canUseRexynAccess)) registry.register(entry);
  return registry;
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
describe("local delegated access", () => {
  it("is restricted to a local, interactive primary session on both discovery paths", () => {
    vi.stubEnv("REXYN_BRIDGE_URL", "");
    expect(
      registered()
        .list()
        .filter((x) => names.includes(x)),
    ).toEqual([]);
    for (const url of [
      "https://example.invalid",
      "http://127.0.0.1:3000/evil",
      "http://127.0.0.1:80",
      "http://127.0.0.1:99999",
    ]) {
      vi.stubEnv("REXYN_BRIDGE_URL", url);
      expect(
        registered()
          .list()
          .filter((x) => names.includes(x)),
      ).toEqual([]);
    }
    vi.stubEnv("REXYN_BRIDGE_URL", "http://127.0.0.1:8080");
    const local = { clientMode: "desktop-continuous" };
    expect(canUseRexynAccess(local)).toBe(true);
    for (const taskType of ["subagent_child", "workflow_child", "automation"]) {
      expect(canUseRexynAccess({ ...local, taskType })).toBe(false);
    }
    expect(canUseRexynAccess({ clientMode: "web-remote-replayable" })).toBe(false);
    expect(
      registered(false)
        .list()
        .filter((x) => names.includes(x)),
    ).toEqual([]);
    const all = registered();
    expect(all.list().filter((x) => names.includes(x))).toEqual(names);
    for (const name of names) {
      const entry = all.get(name)!;
      expect(entry.metadata.shouldDefer).toBe(true);
      expect(entry.metadata.readOnly).toBe(!name.endsWith("_open") && !name.endsWith("_release"));
      expect(entry.metadata.maxOutputBytes).toBe(65536);
      expect(entry.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
      expect(entry.permission?.patternSources).toEqual(["toolName"]);
    }
  });
  it("allows an empty pre-approval reply without disclosing the state of a requested generation", async () => {
    vi.stubEnv("REXYN_BRIDGE_URL", "http://127.0.0.1:12342");
    vi.stubEnv("REXYN_BRIDGE_TOKEN", "synthetic-test-only-secret");
    const sessionId = "agent-0000111122223333";
    const inspect = registered().get("rexyn_access_inspect")!;
    const pending = {
      tool: "inspect",
      kind: "rexyn.access.v1",
      state: "delegation_required",
      sessionId,
      projectId: "demo",
      environmentId: "staging",
      operationId: "op-42",
      observedAt: new Date().toISOString(),
    };
    const args = { ...input, lease_id: "opaque", generation: 4 };
    for (const extra of [
      {},
      { generation: 4, leaseId: "opaque" },
      { result: { verifiedLevel: "service" } },
    ]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) =>
          Response.json(url.endsWith("/session") ? { sessionId } : { ...pending, ...extra }),
        ),
      );
      const answer = inspect.handler(args, context("pre-approval"));
      if (!Object.keys(extra).length) expect(await answer).toMatchObject(pending);
      else await expect(answer).rejects.toThrow("access_invalid_projection");
    }
  });
  it("never forwards arbitrary actions, origins, secondary callers or user-supplied authority", async () => {
    vi.stubEnv("REXYN_BRIDGE_URL", "http://127.0.0.1:8080");
    vi.stubEnv("REXYN_BRIDGE_TOKEN", "synthetic-private-marker");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const registry = registered();
    const inspect = registry.get("rexyn_access_inspect")!;
    for (const args of [
      { ...input, lease_id: "a", action: "sql" },
      { ...input, lease_id: "a", confirm: true },
      { ...input, lease_id: "../other" },
      { ...input, lease_id: "a", scope: "lease" },
    ]) {
      await expect(inspect.handler(args, context())).rejects.toThrow();
    }
    for (const overrides of [
      { runtimeScope: "subagent" as const },
      { automationTurn: true },
      { offPeakTurn: true },
      { clientMode: "web-remote-replayable" as const },
      { deliveryKind: "web-remote-replayable" as const },
    ]) {
      await expect(
        inspect.handler({ ...input, lease_id: "a" }, { ...context(), ...overrides }),
      ).rejects.toThrow();
    }
    expect(fetch).not.toHaveBeenCalled();
  });
  it("uses a loopback-only channel with per-workspace and per-session proofs, bounded results and cancellation", async () => {
    const headers: string[] = [];
    let mode = "ok";
    const secret = "synthetic-private-marker";
    const server = createServer(async (req, res) => {
      expect(req.headers.authorization).toBe("Bearer " + secret);
      expect(req.headers["x-rexyn-access"]).toBeUndefined();
      const id = String(req.headers["x-rexyn-access-session"]);
      expect(id).toMatch(/^[a-f0-9]{64}$/);
      headers.push(id);
      const sessionId = "agent-0000111122223333";
      if (req.url === "/api/v2/access/session/revoke") {
        res.end('{"revoked":true}');
        return;
      }
      if (req.url === "/api/v2/access/session") {
        res.end(JSON.stringify({ sessionId }));
        return;
      }
      if (mode === "abort") return;
      if (mode === "redirect") {
        res.writeHead(307, { Location: "/not-allowed" });
        res.end();
        return;
      }
      if (mode === "bad") {
        res.writeHead(403);
        res.end(secret);
        return;
      }
      if (mode === "huge") {
        res.end(secret.repeat(12000));
        return;
      }
      expect(req.url).toBe("/api/v2/projects/demo/environments/staging/access/tools/list");
      expect(req.method).toBe("POST");
      res.end(
        JSON.stringify({
          kind: "rexyn.access.v1",
          tool: "list",
          projectId: mode === "swap" ? "other" : "demo",
          environmentId: "staging",
          sessionId,
          state: "delegation_required",
          items: [],
          observedAt: new Date().toISOString(),
          operationId: "op_01",
          token: secret,
          localPort: 1180,
        }),
      );
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const address = server.address();
      if (typeof address !== "object" || !address) throw Error("no listener");
      vi.stubEnv("REXYN_BRIDGE_URL", "http://127.0.0.1:" + address.port);
      vi.stubEnv("REXYN_BRIDGE_TOKEN", secret);
      const list = registered().get("rexyn_access_list")!;
      for (const ctx of [
        context(),
        context(),
        context("other"),
        { ...context(), workspaceKey: "elsewhere" },
      ]) {
        const out = await list.handler(input, ctx);
        expect(out).toMatchObject({
          kind: "rexyn.access.v1",
          state: "delegation_required",
          items: [],
        });
        expect(JSON.stringify(out)).not.toMatch(/synthetic-private|localPort/);
      }
      expect(headers[0]).toBe(headers[1]);
      expect(headers[0]).toBe(headers[2]);
      expect(new Set(headers).size).toBe(3);
      await endAccessSession("/fixture", "local");
      expect(headers.at(-1)).toBe(headers[0]);
      await list.handler(input, context());
      expect(headers.at(-1)).not.toBe(headers[0]);
      for (mode of ["bad", "huge", "swap", "redirect", "abort"]) {
        await expect(
          list.handler(input, {
            ...context(),
            abortSignal: AbortSignal.timeout(mode === "abort" ? 70 : 1500),
          }),
        ).rejects.toThrow(/access_|cancel/i);
      }
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

function localIntent(): TurnInputIntentMetadata {
  return {
    [REXYN_DESKTOP_INPUT]: true,
    inputOrigin: "desktop",
    queueItemId: "queue-1",
    sourceCommandId: "cmd-1",
    clientId: "app",
    kind: "sendText",
    admissionSeq: 1,
    admittedAt: Date.now(),
    requestedDelivery: "auto",
    admittedDelivery: "startNow",
  };
}

describe("AgentRuntime tool delivery", () => {
  it("discovers, executes, isolates, and retires access per trusted V4 turn even without a startup clientMode", async () => {
    const calls: string[] = [];
    const secret = "synthetic-runtime-private-marker";
    const sessionId = "agent-0123456789abcdef";
    vi.stubEnv("REXYN_BRIDGE_URL", "http://127.0.0.1:12340");
    vi.stubEnv("REXYN_BRIDGE_TOKEN", secret);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const path = new URL(url).pathname;
        calls.push(path);
        if (path.endsWith("/session")) return Response.json({ sessionId });
        if (path.endsWith("/revoke")) return Response.json({ revoked: true });
        return Response.json({
          kind: "rexyn.access.v1",
          tool: "list",
          state: "delegation_required",
          projectId: "demo",
          environmentId: "staging",
          operationId: "op-agent",
          items: [],
          sessionId,
          observedAt: new Date().toISOString(),
          token: secret,
        });
      }),
    );
    const offerings: string[][] = [];
    const messages: string[] = [];
    const runtime = createTestAgentRuntime(
      createSessionId("local-turn"),
      {
        workingDirectory: "/tmp/isolated-access-test",
        taskType: "interactive",
        mode: "yolo",
        toolSearch: { mode: "off" },
      },
      {
        eventStore: createTestSessionEventStore(),
        modelFactory: createTestModelFactory({
          async generateText(req) {
            offerings.push((req.tools ?? []).map((t) => t.name).filter((n) => names.includes(n)));
            messages.push(JSON.stringify(req.messages));
            const issue = offerings.length === 1;
            return {
              finishReason: issue ? "tool-calls" : "stop",
              text: issue ? "" : "finished",
              toolCalls: issue ? [{ id: "call-1", name: names[0]!, input }] : [],
              usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
            };
          },
        }),
      },
    );
    const exposed = () =>
      runtime
        .getToolRegistry()
        .list()
        .filter((n) => names.includes(n));
    try {
      expect(exposed()).toEqual([]);
      const result = await runtime.executeTurn("test", undefined, { intent: localIntent() });
      expect(offerings[0]?.sort()).toEqual([...names].sort());
      expect(messages[1]).toContain("op-agent");
      expect(JSON.stringify(result.events)).toContain("rexyn.access.v1");
      expect(JSON.stringify(result.events)).not.toContain(secret);
      expect(exposed()).toEqual([]);
      const replay: TurnInputIntentMetadata = JSON.parse(JSON.stringify(localIntent()));
      for (const intent of [
        { ...localIntent(), inputOrigin: "mobile" as const },
        { ...localIntent(), clientId: "bot:app:room:001" },
        { ...localIntent(), source: { kind: "session" as const, sessionId: "elsewhere" } },
        replay,
        undefined,
      ]) {
        await runtime.executeTurn("keep isolated", undefined, { intent });
        expect(offerings.at(-1)).toEqual([]);
      }
      await runtime.executeTurn("restricted", undefined, {
        intent: localIntent(),
        toolDisallowlist: ["rexyn_access_list(*)"],
      });
      expect(offerings.at(-1)?.sort()).toEqual(names.slice(1).sort());
      expect(exposed()).toEqual([]);
    } finally {
      await runtime.close();
    }
    expect(calls).toEqual([
      "/api/v2/access/session",
      "/api/v2/projects/demo/environments/staging/access/tools/list",
      "/api/v2/access/session/revoke",
    ]);
  });
  it("drops the remaining capability when an inline guide is consumed", async () => {
    vi.stubEnv("REXYN_BRIDGE_URL", "http://127.0.0.1:12341");
    const exposure: boolean[] = [];
    const runtime = createTestAgentRuntime(
      createSessionId("guided-turn"),
      {
        mode: "yolo",
        workingDirectory: "/tmp/isolated-access-test",
        toolAllowlist: ["rexyn_access_list", "TodoWrite"],
      },
      {
        eventStore: createTestSessionEventStore(),
        modelFactory: createTestModelFactory({
          async generateText() {
            const registry = runtime.getToolRegistry();
            exposure.push(registry.has("rexyn_access_list"));
            const first = exposure.length === 1;
            if (first) {
              await runtime.steerTurn({
                expectedTurnId: runtime.getActiveTurnInfo()?.turnId,
                input: "guide",
                delivery: "guide",
              });
            }
            return {
              finishReason: first ? "tool-calls" : "stop",
              text: first ? "" : "finished",
              toolCalls: first ? [{ id: "todo", name: "TodoWrite", input: { todos: [] } }] : [],
              usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
            };
          },
        }),
      },
    );
    try {
      await runtime.executeTurn("test", undefined, { intent: localIntent() });
      expect(exposure).toEqual([true, false]);
    } finally {
      await runtime.close();
    }
  });
});

describe("managed project creation", () => {
  it("forwards structured template selections and rejects unknown templates before any request", async () => {
    vi.stubEnv("REXYN_BRIDGE_URL", "http://127.0.0.1:13456");
    vi.stubEnv("REXYN_BRIDGE_TOKEN", "isolated-synthetic");
    vi.stubEnv("ZCODE_REXYN_MCP_ENTRY", "/fixture/embedded/rexyn-mcp.mjs");
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options: RequestInit) => {
        if (url.endsWith("/api/providers"))
          return Response.json({ providers: [{ id: "test", status: "available" }] });
        const body = JSON.parse(String(options.body)) as Record<string, unknown>;
        bodies.push(body);
        return Response.json({
          project: {
            id: "d1",
            name: body.name,
            provider: "test",
            environment: "dev",
            status: "DRAFT",
            template: body.template,
          },
          workspace: { deploymentId: "d1", projectId: "p1", environmentId: "e1" },
        });
      }),
    );
    const args = {
      name: "tpl-sample",
      application_name: "tpl-sample",
      environment: "dev",
      provider: "test",
    };
    for (const template of ["k3s", "kkrepo", "blank"] as const) {
      expect(RexynProjectCreateInputSchema.parse({ ...args, template }).template).toBe(template);
      expect(RexynProjectCreateRuntimeInputSchema.parse({ ...args, template }).template).toBe(
        template,
      );
    }
    const tool = registered().get("RexynProjectCreate")!;
    for (const template of ["k3s", "kkrepo", "blank"] as const) {
      const result = await tool.handler({ ...args, template }, context("tpl-" + template));
      expect(result).toMatchObject({ project: { template } });
    }
    expect(bodies.map((body) => body.template)).toEqual(["k3s", "kkrepo", "blank"]);
    // Legacy call without template omits the field and keeps the blank default.
    const legacy = await tool.handler(args, context("legacy-call"));
    expect((legacy as { project: { template?: string } }).project.template).toBeUndefined();
    expect("template" in bodies[3]!).toBe(false);
    // Unknown or forged templates fail schema validation before any HTTP request.
    for (const template of ["k3s-injected", "K3S", "blank;drop", ""]) {
      await expect(tool.handler({ ...args, template }, context("bad-call"))).rejects.toThrow();
    }
    expect(bodies).toHaveLength(4);
    // Bridge rejection (unknown template / server error) surfaces as a tool error.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/api/providers"))
          return Response.json({ providers: [{ id: "test", status: "available" }] });
        return Response.json(
          { error: { code: "invalid_template", message: "项目模板无效", nextStep: "选择模板" } },
          { status: 400 },
        );
      }),
    );
    await expect(tool.handler({ ...args, template: "k3s" }, context("rejected"))).rejects.toThrow(
      /invalid_template/u,
    );
  });

  it("links both views in one idempotent request and never falls back after an incomplete receipt", async () => {
    vi.stubEnv("REXYN_BRIDGE_URL", "http://127.0.0.1:13456");
    vi.stubEnv("REXYN_BRIDGE_TOKEN", "isolated-synthetic");
    vi.stubEnv("ZCODE_REXYN_MCP_ENTRY", "/fixture/embedded/rexyn-mcp.mjs");
    const project = {
      id: "d1",
      name: "sample",
      provider: "test",
      environment: "dev",
      status: "DRAFT",
    };
    const workspace = { deploymentId: "d1", projectId: "p1", environmentId: "e1" };
    let intakeState = "accepted";
    const sent: RequestInit[] = [];
    const urls: string[] = [];
    let receipt: unknown = { project, workspace };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options: RequestInit) => {
        if (url.endsWith("/api/providers"))
          return Response.json({ providers: [{ id: "test", status: "available" }] });
        if (url.endsWith("/workspace/requirements")) {
          const q = JSON.parse(String(options.body));
          expect(q.requestId).toMatch(/^create-[a-f0-9]{64}$/u);
          expect(q.provider).toBe("test");
          expect(q.session).toBe(
            context(intakeState === "accepted" ? "compute" : "cancel").sessionId,
          );
          if (intakeState === "identity_required")
            return Response.json(
              { error: { code: intakeState, message: "untrusted-body" } },
              { status: 409 },
            );
          return Response.json({
            id: "choice_" + "c".repeat(32),
            state: intakeState,
            cloudWrite: false,
          });
        }
        urls.push(url);
        sent.push(options);
        return Response.json(receipt);
      }),
    );
    const tool = registered().get("RexynProjectCreate")!;
    const args = {
      name: "sample",
      application_name: "sample",
      environment: "dev",
      provider: "test",
    };
    for (const id of ["same", "same", "different"]) {
      const result = await tool.handler(args, context(id));
      expect(result).toMatchObject({ project, workspace });
    }
    const keys = sent.map((item) => JSON.parse(String(item.body)).request_id);
    expect(keys[0]).toMatch(/^create-[a-f0-9]{64}$/u);
    expect(keys[1]).toEqual(keys[0]);
    expect(keys[2]).not.toEqual(keys[0]);
    expect(sent[0]).toMatchObject({
      redirect: "error",
      headers: { Authorization: "Bearer isolated-synthetic" },
    });
    const accepted = await tool.handler({ ...args, collect_compute: true }, context("compute"));
    expect(accepted).toMatchObject({
      requirementsId: "choice_" + "c".repeat(32),
      project,
      workspace,
    });
    const count = sent.length;
    intakeState = "cancelled";
    await expect(
      tool.handler({ ...args, collect_compute: true }, context("cancel")),
    ).rejects.toThrow();
    expect(sent).toHaveLength(count);
    intakeState = "identity_required";
    await expect(
      tool.handler({ ...args, collect_compute: true }, context("cancel")),
    ).rejects.toThrow(/identity_required.*rexyn_cloud_identities/u);
    expect(sent).toHaveLength(count);
    for (receipt of [
      { project },
      { project, workspace: { ...workspace, deploymentId: "other" } },
    ]) {
      await expect(tool.handler(args, context())).rejects.toThrow();
    }
    expect(new Set(urls)).toEqual(new Set(["http://127.0.0.1:13456/api/v2/workspace/projects"]));
    await expect(
      tool.handler(args, {
        ...context(),
        remoteSessionId: "remote" as ToolExecutionContext["remoteSessionId"],
      }),
    ).rejects.toThrow();
    vi.stubEnv("REXYN_BRIDGE_URL", "https://other.invalid");
    await expect(tool.handler(args, context())).rejects.toThrow();
    expect(sent).toHaveLength(count + 2);
  });
});

describe("managed cloud plan and actual desktop approval", () => {
  const planInput = {
    project_id: "deploy",
    identity_id: "fourth:user",
    provider: "fourth",
    name: "example",
    region: "example-region",
    deployment_mode: "linux-bare",
    budget_cents: 2000,
    currency: "CNY",
    ssh_access_mode: "cloud_keypair",
  };
  const receipt = {
    request_id: "req",
    plan: {
      id: "plan-a",
      state: "PENDING",
      risk: "L2",
      cost: { currency: "CNY", delta_cents: 101 },
    },
    estimated: { currency: "CNY", delta_cents: 101 },
    cloud_plan: {
      id: "plan-a",
      state: "PENDING",
      project_id: "deploy",
      provider: "fourth",
      region: "example-region",
      expires_at: "2030-12-20T00:00:00Z",
      budget_cents: 2000,
      provider_plan: { request: "sensitive-marker" },
    },
    ssh_access: { mode: "cloud_keypair", password_file: "sensitive-marker" },
  };
  it("uses a neutral schema, returns the pending request id and excludes raw provider bodies", async () => {
    vi.stubEnv("REXYN_BRIDGE_URL", "http://127.0.0.1:13456");
    vi.stubEnv("REXYN_BRIDGE_TOKEN", "synthetic-session-token");
    const fetcher = vi.fn(async () => Response.json(receipt));
    vi.stubGlobal("fetch", fetcher);
    const tools = registered();
    const plan = tools.get("RexynCloudPlan")!;
    expect(plan.metadata.readOnly).toBe(false);
    expect(JSON.stringify(plan.inputSchema)).not.toMatch(/tencent|aliyun|volcengine/i);
    for (const invalid of [
      { identity_id: "" },
      { ssh_access_mode: "thirdparty_keypair" },
      { actor: "operator@desktop" },
    ]) {
      await expect(plan.handler({ ...planInput, ...invalid }, context())).rejects.toThrow();
    }
    expect(fetcher).not.toHaveBeenCalled();
    const result = await plan.handler(planInput, context());
    expect(result).toMatchObject({ request_id: "req", cloud_plan: { id: "plan-a" } });
    expect(JSON.stringify(result)).not.toContain("sensitive-marker");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(
      "http://127.0.0.1:13456/api/cloud/plan",
      expect.objectContaining({
        redirect: "error",
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer synthetic-session-token" }),
        body: expect.stringContaining('"identity_id":"fourth:user"'),
      }),
    );
    fetcher.mockImplementationOnce(async () =>
      Response.json({ ...receipt, cloud_plan: { ...receipt.cloud_plan, provider: "wrong" } }),
    );
    await expect(plan.handler(planInput, context())).rejects.toThrow();
    const execute = tools.get("RexynCloudExecute")!;
    expect(execute.permission.needsApproval).toBe(true);
    fetcher.mockImplementationOnce(async () =>
      Response.json({
        cloud_plan: { ...receipt.cloud_plan, state: "SUCCEEDED" },
        result: {
          status: "APPLIED",
          resources: [{ id: "vm", kind: "compute.instance", labels: { raw: "sensitive-marker" } }],
        },
      }),
    );
    const applied = await execute.handler({ plan_id: "plan-a", approval_id: "fee-a" }, context());
    expect(applied).toMatchObject({ result: { resources: [{ id: "vm" }] } });
    expect(JSON.stringify(applied)).not.toContain("sensitive-marker");
  });
  it("rejects non-local, stale or ambiguous calls and never replays a write", async () => {
    vi.stubEnv("REXYN_BRIDGE_URL", "http://127.0.0.1:13456");
    const call = registered().get("RexynCloudExecute")!;
    const input = { plan_id: "plan-a", approval_id: "fee-a" };
    vi.stubEnv("REXYN_BRIDGE_TOKEN", "synthetic-session-token");
    const fetcher = vi.fn(async () =>
      Response.json({ detail: "sensitive-marker" }, { status: 502 }),
    );
    vi.stubGlobal("fetch", fetcher);
    vi.stubEnv("REXYN_BRIDGE_URL", "https://outside.invalid");
    await expect(call.handler(input, context())).rejects.toThrow();
    vi.stubEnv("REXYN_BRIDGE_URL", "http://127.0.0.1:13456");
    await expect(call.handler(input, { ...context(), automationTurn: true })).rejects.toThrow();
    await expect(
      call.handler(input, { ...context(), abortSignal: AbortSignal.abort() }),
    ).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    vi.stubEnv("REXYN_BRIDGE_TOKEN", "");
    vi.stubEnv("REXYN_HOME", "");
    vi.stubEnv("REXYN_BRIDGE_DATA_DIR", "");
    await expect(call.handler(input, context())).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    vi.stubEnv("REXYN_BRIDGE_TOKEN", "synthetic-session-token");
    await expect(call.handler(input, context())).rejects.toThrow(/cloud_reconcile/);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
