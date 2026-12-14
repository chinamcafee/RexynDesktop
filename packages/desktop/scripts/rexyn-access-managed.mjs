// Only loopback and a disposable profile. Runs the production supervisor,
// authenticated Electron IPC and BrowserWindow bindings with a local Bridge.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { build } from "esbuild";
import { _electron } from "playwright-core";
const require = createRequire(import.meta.url);
const bin = resolve(process.argv[2]);
const root = await mkdtemp(join(tmpdir(), "rexyn-managed-"));
const data = join(root, "bridge");
const server = async (handler) => {
  const srv = createServer(handler);
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  return srv;
};
const allocate = await server((_, res) => res.end());
const port = allocate.address().port;
await new Promise((resolve) => allocate.close(resolve));
const pageServer = await server((_, res) => {
  res.setHeader("Content-Type", "text/html");
  res.end("<html><body>Offline workspace</body></html>");
});
const sent = [];
const secretMarker = "isolated-synthetic-cookie";
const svc = await server((req, res) => {
  if (req.url === "/health") {
    res.end("fixture-healthy");
    return;
  }
  assert(!req.headers["x-rexyn-browser"] && !req.headers["x-rexyn-access"]);
  sent.push(req.headers.cookie ?? "");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end("<html lang='zh-CN'><title>隔离服务</title><main>会话已连接</main></html>");
});
let app;
try {
  await writeFile(
    join(root, "preload.cjs"),
    'const {contextBridge,ipcRenderer}=require("electron");contextBridge.exposeInMainWorld("rexyn",{request:q=>ipcRenderer.invoke("rexyn:console:request",q)})',
  );
  const entry = `
 import {app,BrowserWindow} from "electron";
 import {RexynBridgeSupervisor} from "./packages/desktop/src/main/rexynBridgeSupervisor";
 import {registerRexynBridgeIpc} from "./packages/desktop/src/main/rexynBridgeIpc";
 app.setPath("userData",__dirname+"/profile");
 app.whenReady().then(async()=>{
 app.dock?.hide();
 const supervisor=new RexynBridgeSupervisor({log:()=>{}});
 app.once("before-quit",()=>supervisor.dispose());
 await supervisor.start();
 const primary=new BrowserWindow({width:960,height:720,show:false,webPreferences:{preload:__dirname+"/preload.cjs"}});
 registerRexynBridgeIpc(supervisor,id=>id===primary.webContents.id,__dirname+"/renderer/index.html",()=>[]);
 primary.loadURL(process.env.TEST_PAGE);
 });
 `;
  await build({
    stdin: { contents: entry, resolveDir: process.cwd(), loader: "ts" },
    outfile: join(root, "main.cjs"),
    bundle: true,
    format: "cjs",
    platform: "node",
    external: ["electron"],
    logLevel: "silent",
  });
  app = await _electron.launch({
    executablePath: require("electron"),
    args: [join(root, "main.cjs")],
    env: {
      PATH: process.env.PATH,
      HOME: root,
      REXYN_HOME: root,
      REXYN_BRIDGE_PORT: String(port),
      REXYN_BRIDGE_DATA_DIR: data,
      REXYN_BRIDGE_BIN: bin,
      TEST_PAGE: "http://127.0.0.1:" + pageServer.address().port + "/",
      ELECTRON_RENDERER_URL: "http://127.0.0.1:" + pageServer.address().port + "/",
    },
  });
  const shell = await app.firstWindow();
  await shell.getByText("Offline workspace").waitFor({ timeout: 10000 });
  const send = (path, body) =>
    shell.evaluate((q) => window.rexyn.request(q), { path, body, method: body ? "POST" : "GET" });
  const call = async (path, body, status = 200) => {
    const response = await send(path, body);
    assert.equal(response.status, status, path + " HTTP " + response.status);
    assert(!response.body.includes("browserProof") && !response.body.includes(secretMarker));
    return JSON.parse(response.body);
  };
  let startup = false;
  for (let n = 0; n < 100; n++) {
    if ((await send("/api/v2/access/capabilities")).status === 200) {
      startup = true;
      break;
    }
    await wait(60);
  }
  assert(startup, "signed IPC not available");
  // Locally blocked main-only calls stop before JSON forwarding.
  for (const route of [
    "power",
    "workspace/console/claim",
    "workspace/console/begin",
    "workspace/console/report",
  ]) {
    const reply = await send("/api/v2/access/" + route, {
      requestId: randomUUID(),
      epoch: 1,
      action: "suspend",
    });
    assert.equal(reply.status, 403);
    assert.equal(reply.body, "");
  }
  const project = await call(
    "/api/v2/projects",
    { name: "isolated", ownerId: "operator@desktop" },
    201,
  );
  const env = await call("/api/v2/projects/" + project.id + "/environments", { name: "test" }, 201);
  const target = {
    id: "board",
    name: "监控服务",
    protocol: "web",
    projectId: project.id,
    environmentId: env.id,
    address: "127.0.0.1:" + svc.address().port,
    identity: "fixture",
    probe: "/health",
    marker: "fixture-healthy",
    clientAuth: true,
  };
  await writeFile(join(data, "access", "targets.json"), JSON.stringify([target]), { mode: 0o600 });
  const base = "/api/v2/projects/" + project.id + "/environments/" + env.id + "/access/";
  const run = (action, body, status) =>
    call(base + action, { ...body, requestId: randomUUID() }, status);
  const snap = () => call(base + "snapshot");
  const { candidates } = await snap();
  const entryRef = await run(
    "entries",
    { candidateId: target.id, sourceRevision: candidates[0].sourceRevision },
    201,
  );
  const intent = { entryId: target.id, expectedRevision: entryRef.revision };
  const pre = await run("previews", intent);
  const ref = { ...intent, previewId: pre.previewId };
  const plan = await run("access-plans", ref, 201);
  const authorization = await run("decisions", {
    ...ref,
    action: "approve",
    grantRef: plan.approvalId,
    confirm: true,
  });
  const lease = await run("leases", { ...ref, grantRef: authorization.grantRef }, 202);
  for (let n = 0; n < 100 && (await snap()).leases[0]?.state !== "ready"; n++) await wait(50);
  const attach = async () => {
    const latest = (await snap()).leases[0];
    const opts = {
      generation: lease.generation,
      expectedVersion: latest.version,
      confirm: true,
      clientKind: "browser",
    };
    const binding = await run("leases/" + lease.leaseId + "/bindings", opts, 201);
    const action = "bindings/" + binding.bindingId + "/launch";
    const ready = app.waitForEvent("window", { timeout: 12000 });
    const result = await run(action, { ...opts, expectedVersion: binding.version });
    assert.deepEqual(result, { launched: true });
    const win = await ready;
    await win.getByText("会话已连接").waitFor({ timeout: 5000 });
    assert(!(await win.evaluate(() => Boolean(window.rexyn))));
    return { binding, win };
  };
  const first = await attach();
  await first.win.evaluate((value) => (document.cookie = "sample=" + value), secretMarker);
  assert(await first.win.evaluate(() => document.cookie.includes("sample")));
  const second = await attach();
  assert.equal(await second.win.evaluate(() => document.cookie), "");
  assert(!sent.some((value) => value.includes(secretMarker)));
  const address = first.win.url();
  const naked = await fetch(address, { redirect: "manual" });
  assert.equal(naked.status, 403);
  await naked.body.cancel();
  const closed = first.win.waitForEvent("close", { timeout: 7000 });
  await run("bindings/" + first.binding.bindingId + "/detach", {
    generation: lease.generation,
    expectedVersion: first.binding.version,
    confirm: true,
  });
  await closed;
  assert(!second.win.isClosed());
  await second.win.reload();
  await second.win.getByText("会话已连接").waitFor();
  const end = second.win.waitForEvent("close", { timeout: 7000 });
  const latest = (await snap()).leases[0];
  await run("leases/" + lease.leaseId + "/close", {
    generation: lease.generation,
    expectedVersion: latest.version,
    confirm: true,
  });
  await end;
  assert.equal((await snap()).leases.length, 0);
  const log = await readFile(join(data, "bridge.log"), "utf8");
  assert(!log.includes(secretMarker) && !log.includes("browserProof"));
  console.log(
    "managed Electron IPC OK: signed Bridge, isolated cookies, independent revocation, full shutdown",
  );
} finally {
  await app?.close();
  for (const s of [svc, pageServer]) {
    s.closeAllConnections();
    s.close();
  }
  await rm(root, { recursive: true, force: true });
}
