import assert from "node:assert/strict";
import { mkdtemp, writeFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createComputerUseRuntime } from "../dist/index.js";

const fakeDriver = `#!/usr/bin/env node
import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method === "initialize") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } } }));
    return;
  }
  if (msg.method === "tools/call") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "ok" }], structuredContent: { tool: msg.params.name, arguments: msg.params.arguments } } }));
  }
});
`;

async function fakeCommand() {
  const dir = await mkdtemp(join(tmpdir(), "rexyn-cua-"));
  const path = join(dir, "fake-cua-driver.mjs");
  await writeFile(path, fakeDriver, "utf8");
  await chmod(path, 0o755);
  return path;
}

test("runtime handshakes with a cua-driver MCP process and executes a tool", async () => {
  const command = await fakeCommand();
  const runtime = createComputerUseRuntime({ env: { ...process.env, REXYN_CUA_DRIVER: command } });
  try {
    const result = await runtime.execute({
      toolName: "left_click",
      arguments: { pid: 7, window_id: 3, x: 10, y: 20 },
      context: { sessionId: "s1", runtimeScope: "main", workspaceKey: "w" },
    });
    assert.equal(result.isError, undefined);
    assert.equal(result.structuredContent.tool, "click");
    assert.deepEqual(result.structuredContent.arguments.target, { kind: "window", pid: 7, window_id: 3 });
    assert.equal(result.structuredContent.arguments.delivery_mode, "background");
  } finally {
    await runtime.dispose();
  }
});

test("subagent calls are rejected before spawning the driver", async () => {
  const runtime = createComputerUseRuntime({ env: { ...process.env, REXYN_CUA_DRIVER: "/nonexistent/cua-driver" } });
  try {
    const result = await runtime.execute({
      toolName: "left_click",
      arguments: { x: 1, y: 2 },
      context: { sessionId: "s2", runtimeScope: "subagent", workspaceKey: "w" },
    });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /subagent/);
  } finally {
    await runtime.dispose();
  }
});
