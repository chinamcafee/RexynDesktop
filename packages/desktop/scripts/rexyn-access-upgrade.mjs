// Isolated two-version exercise. The old executable only sees a fresh profile.
// Never launch an old writer on a live or pending lease store.
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { mkdtemp, rm, writeFile, readFile, mkdir, cp } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { RexynBridgeSupervisor, readBridgeToken } from "../src/main/rexynBridgeSupervisor.ts";

const [prior, next] = process.argv.slice(2).map((file) => resolve(file));
assert(prior && next && prior !== next);
const root = await mkdtemp(join(tmpdir(), "rx-upgrade-"));
const dataDir = join(root, "bridge");
const backend = createServer((_, res) => res.end('{"health":"synthetic-ok"}'));
backend.listen(0, "127.0.0.1");
await once(backend, "listening");
let active;
try {
  const reserve = createServer();
  reserve.listen(0, "127.0.0.1");
  await once(reserve, "listening");
  const port = reserve.address().port;
  await new Promise((resolve) => reserve.close(resolve));
  const origin = "http://127.0.0.1:" + port;
  async function start(bin, drain = false) {
    const controller = new RexynBridgeSupervisor({
      env: {
        PATH: process.env.PATH,
        HOME: root,
        REXYN_HOME: root,
        REXYN_BRIDGE_BIN: bin,
        REXYN_BRIDGE_DATA_DIR: dataDir,
        REXYN_BRIDGE_PORT: String(port),
        REXYN_ACCESS_DRAIN: drain ? "1" : "",
      },
      log: () => {},
    });
    active = controller;
    assert.equal(controller.status().origin, origin);
    const status = await controller.start();
    assert(status.running);
    for (let i = 0; i < 120; i++) {
      const token = readBridgeToken(dataDir);
      if (token) {
        const r = await fetch(origin + "/api/v2/projects", {
          headers: { "X-Rexyn-Local-Token": token },
          signal: AbortSignal.timeout(1000),
        }).catch(() => null);
        if (r?.ok) {
          await r.body?.cancel();
          return;
        }
      }
      await wait(50);
    }
    throw new Error("startup timeout");
  }
  async function request(path, body, status = 200, raw = false) {
    const method = body ? "POST" : "GET";
    const text = body ? JSON.stringify(body) : undefined;
    const headers = { "X-Rexyn-Local-Token": readBridgeToken(dataDir), "Content-Type": "application/json" };
    if (!raw && path.includes("/access/")) headers["X-Rexyn-Access"] = active.sign(method, path, text);
    const res = await fetch(origin + path, {
      method,
      body: text,
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(res.status, status, path + " returned " + res.status);
    const value = await res.text();
    if (status >= 400) return;
    return JSON.parse(value);
  }
  await start(prior);
  const project = await request("/api/v2/projects", { name: "migration", ownerId: "operator@desktop" }, 201);
  const env = await request("/api/v2/projects/" + project.id + "/environments", { name: "offline" }, 201);
  await request("/api/v2/access/capabilities", undefined, 404);
  await active.shutdown();
  await cp(dataDir, join(root, "pre-upgrade"), { recursive: true });
  await start(next);
  const base = "/api/v2/projects/" + project.id + "/environments/" + env.id + "/access/";
  const post = (path, body, status) => request(base + path, { ...body, requestId: randomUUID() }, status);
  assert.equal((await request(base + "snapshot")).entries.length, 0);
  await request("/local/kubeconfig/tunnel", { path: "synthetic" }, 409, true);
  await request("/api/v2/access/capabilities", undefined, 403, true);
  const definition = {
    id: "test",
    name: "Probe",
    protocol: "web",
    projectId: project.id,
    environmentId: env.id,
    address: "127.0.0.1:" + backend.address().port,
    identity: "fixture",
    probe: "/ready",
    marker: "synthetic-ok",
    clientAuth: true,
  };
  const targetFile = join(dataDir, "access", "targets.json");
  await mkdir(join(dataDir, "access"), { recursive: true, mode: 0o700 });
  await writeFile(targetFile, JSON.stringify([definition]), { mode: 0o600 });
  const { candidates } = await request(base + "snapshot");
  assert.equal(candidates.length, 1);
  const entry = await post("entries", { candidateId: "test", sourceRevision: candidates[0].sourceRevision }, 201);
  const intent = { entryId: entry.id, expectedRevision: entry.revision };
  const preview = await post("previews", intent);
  const ref = { ...intent, previewId: preview.previewId };
  const plan = await post("access-plans", ref, 201);
  const grant = await post("decisions", { ...ref, action: "approve", confirm: true, grantRef: plan.approvalId });
  const lease = await post("leases", { ...ref, grantRef: grant.grantRef }, 202);
  let ready;
  for (let i = 0; i < 80; i++) {
    ready = await request(base + "leases/" + lease.leaseId);
    if (ready.state === "ready") break;
    await wait(50);
  }
  assert.equal(ready.state, "ready");
  assert.equal(await active.power("suspend"), true);
  assert.equal((await request(base + "leases/" + lease.leaseId)).state, "closed");
  assert.equal(await active.power("resume"), true);
  assert.equal((await request(base + "snapshot")).leases.length, 0);
  await active.shutdown();
  await start(next, true);
  assert.equal((await request("/api/v2/access/capabilities")).draining, true);
  await post("previews", intent, 409);
  assert.equal((await request(base + "snapshot")).entries.length, 1);
  assert.deepEqual((await request("/api/v2/access/cleanup")).items, []);
  assert.equal(await readFile(targetFile, "utf8"), JSON.stringify([definition]));
  await active.shutdown();
  await rm(dataDir, { force: true, recursive: true });
  await cp(join(root, "pre-upgrade"), dataDir, { recursive: true });
  await start(prior);
  const restored = await request("/api/v2/projects/" + project.id);
  assert.equal(restored.environments[0].id, env.id);
  console.log("signed Bridge OK: v5 -> v6 -> suspend/resume -> drain -> restore v5 copy");
} finally {
  await active?.shutdown();
  backend.closeAllConnections();
  backend.close();
  await rm(root, { force: true, recursive: true });
}
