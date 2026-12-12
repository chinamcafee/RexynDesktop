// Synthetic model with a production V4 admission, AgentRuntime and local Bridge.
// Only forked by the isolated desktop harness. No configured model or session
// data is used. Children have no Desktop signing material.
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const base = resolve(process.argv[2], "../../apps/zcode-cli/packages");
const load = (path) => import(pathToFileURL(join(base, path)).href);
assert(process.send && process.env.ZCODE_E2E_RUN_ID);
assert.match(process.env.REXYN_BRIDGE_URL ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
assert(!process.env.REXYN_ACCESS_DESKTOP_KEY && !process.env.REXYN_BRIDGE_TOKEN);
const { AgentRuntime } = await load("core/dist/runtime.js");
const { inputIntentMetadata } = await load("bootstrap/dist/zcode-protocol-v4/commands/input-intent.js");
const { SessionEventType, InMemorySessionEventStore, createSessionId } = await load("contracts/dist/index.js");
const { createTestModelFactory } = await load("core/tests/test-runtime-model.ts");
const privateValue = (await readFile(join(process.env.REXYN_BRIDGE_DATA_DIR, "bridge.token"), "utf8")).trim();
const events = [];
let step;
let seq = 0;
const runtime = new AgentRuntime(
  createSessionId("offline-local-turn"),
  {
    taskType: "interactive",
    mode: "yolo",
    workingDirectory: process.env.HOME,
    modelSelection: { providerId: "isolated", modelId: "offline" },
    toolSearch: { mode: "off" },
  },
  {
    eventSink: {
      onSessionEvent: (event) => {
        events.push(event);
      },
    },
    eventStore: new InMemorySessionEventStore({ retention: "unbounded" }),
    modelFactory: createTestModelFactory({
      async generateText({ messages, tools }) {
        assert(!JSON.stringify(messages).includes(privateValue));
        const tool = step;
        step = null;
        if (tool && !tools.some((x) => x.name === tool.name)) throw Error("No tool on the local turn");
        return {
          finishReason: tool ? "tool-calls" : "stop",
          text: tool ? "" : "done",
          toolCalls: tool ? [tool] : [],
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        };
      },
    }),
  },
);
process.on("message", async ({ verb, input }) => {
  try {
    if (verb === "close") {
      await runtime.close();
      process.send({ ok: true });
      process.disconnect();
      return;
    }
    if (!["open", "status", "inspect", "list"].includes(verb)) throw Error("no such probe");
    const id = "offline-call-" + ++seq;
    step = { id, name: "rexyn_access_" + verb, input };
    const intent = inputIntentMetadata(
      {
        commandId: id,
        sessionId: "offline-local-turn",
        clientId: "app",
        type: "sendText",
        issuedAt: Date.now(),
        inputOrigin: "desktop",
        payload: { text: "offline" },
      },
      { text: "offline", requestedDelivery: "startNow" },
    );
    const result = await runtime.executeTurn("offline", undefined, { intent });
    assert(!JSON.stringify(result.events).includes(privateValue));
    assert(!JSON.stringify(events).includes(privateValue));
    const event = events.find((v) => v.type === SessionEventType.ToolCallResult && v.payload.toolCallId === id);
    if (!event) {
      const code =
        JSON.stringify(events).match(
          /access_(?:unavailable|unknown|forbidden|invalid_[a-z_]+|scope_changed|target_mismatch|delegation_expired|cancelled|not_found)/,
        )?.[0] ?? "unknown";
      console.error("no matching tool event", code, events.map((v) => v.type).slice(-18));
      throw Error("no successful tool event");
    }
    const receipt = JSON.parse(event.payload.result.content);
    assert.equal(receipt.kind, "rexyn.access.v1");
    assert.equal(receipt.tool, verb);
    assert(!runtime.getToolRegistry().has("rexyn_access_" + verb));
    process.send({
      ok: true,
      state: receipt.state,
      level: receipt.result?.verifiedLevel,
      usage: receipt.items?.length,
      lease: receipt.leaseId ?? receipt.items?.[0]?.leaseId,
      generation: receipt.generation ?? receipt.items?.[0]?.generation,
    });
  } catch (e) {
    console.error(
      "agent fixture",
      e.name,
      e.stack
        ?.split("\n")
        .slice(1, 4)
        .join(" ")
        .replace(/[^ ]+\//g, ".../"),
    );
    process.send({ ok: false, name: e.name, phase: verb });
    process.exitCode = 1;
    process.disconnect();
  }
});
