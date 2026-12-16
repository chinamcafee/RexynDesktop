// Isolated native-command admission test. Only mock OS ports are linked.
// No installed IDE, terminal or data application may be launched by this test.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { build } from "esbuild";

const temp = await mkdtemp(join(tmpdir(), "rx-client test'-"));
try {
  assert.equal(process.platform, "darwin", "macOS admission path");
  process.env.REXYN_BRIDGE_DATA_DIR = temp;
  process.env.REXYN_BRIDGE_TOKEN = "isolated-fake-local-token";
  delete process.env.REXYN_BRIDGE_URL;
  process.env.ELECTRON_RENDERER_URL = "http://127.0.0.1:5174/";
  const clients = join(temp, "access", "clients");
  await mkdir(clients, { recursive: true });
  const path = join(clients, "bind_test.yaml");
  const config = "private-kubeconfig-synthetic";
  await writeFile(path, config, { mode: 0o600 });
  const vm = join(temp, "app.cjs");
  const electron = join(temp, "electron.cjs");
  await writeFile(
    electron,
    `const handlers={};const session={defaultSession:{}};
 module.exports={handlers,session,app:{isPackaged:false},ipcMain:{handle:(name,fn)=>{handlers[name]=fn}},
 BrowserWindow:{fromWebContents:webContents=>({webContents,isDestroyed:()=>false})},net:{fetch:async url=>new Response(JSON.stringify(url.endsWith("/identity-check")?global.sdk:url.endsWith("/launch")?global.receipt:{bindingId:"bind_test",launched:true}),{status:200})}};`,
  );
  const stub = join(temp, "ports.cjs");
  await writeFile(
    stub,
    `module.exports={execFile:(bin,args,cb)=>{global.launchCalls.push([bin,...args]);cb(null,{})}}`,
  );
  const shim = join(temp, "files.cjs");
  await writeFile(
    shim,
    `const fs=require("fs");
 module.exports={...fs,promises:{...fs.promises,lstat:async path=>path.endsWith(".app")?{isDirectory:()=>true}:fs.promises.lstat(path)}}`,
  );
  const entry = `import {registerRexynBridgeIpc} from "./packages/desktop/src/main/rexynBridgeIpc";
 import {handlers,session} from "electron";
  registerRexynBridgeIpc({sign:()=>"fixture",status:()=>({pid:global.fixturePid,mode:"managed",running:true})},id=>id===11,"/isolated/app/renderer/index.html",owner=>[{owner}],()=>({
   check:async(vendor,acct,live)=>{if(!live()||vendor!=="test"||acct!=="123456")throw Error("bad binding");if(global.changeProcess)global.fixturePid++;return {page:"ready",account:"verified",operator:"verified",login:"authenticated",focus:"background",actor:"not-returned"}},
   dispose:()=>global.disposed++
 }));
 export const request=(path,{id=11,url=process.env.ELECTRON_RENDERER_URL,child=false,partition=false}={})=>{
 const sender={id,mainFrame:{},isDestroyed:()=>false,session:partition?{}:session.defaultSession,getURL:()=>url};
 if(path==="drain")return handlers["rexyn:console:drain"]({sender,senderFrame:child?{}:sender.mainFrame});
 return handlers["rexyn:console:request"]({sender,senderFrame:child?{}:sender.mainFrame},{path,method:"POST",body:{vendor:"test",identityId:"test:demo"}});};`;
  // Alias all process-launch primitives at bundle time. Check the result before running.
  const built = await build({
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    stdin: { contents: entry, loader: "ts", resolveDir: process.cwd() },
    alias: {
      electron: electron,
      "node:child_process": stub,
      "node:fs/promises": "fs/promises",
      "node:fs": shim,
    },
  });
  const text = built.outputFiles[0].text;
  assert(!/require\(["'](?:node:)?child_process["']\)/.test(text), "native execution is forbidden");
  await writeFile(vm, text);
  const { request } = createRequire(import.meta.url)(vm);
  global.launchCalls = [];
  assert.deepEqual(await request("drain"), [{ owner: 11 }]);
  const run = async (kind, protocol, overrides = {}) => {
    global.receipt = {
      kind,
      protocol,
      port: 25252,
      bindingId: "bind_test",
      leaseId: "lease_test",
      generation: 1,
      bindingVersion: 1,
      expiresAt: new Date(Date.now() + 20000).toISOString(),
      configHash: createHash("sha256").update(config).digest("hex"),
      ...overrides,
    };
    return request("/api/v2/projects/p/environments/e/access/bindings/bind_test/launch");
  };
  for (const other of [
    { id: 12 },
    { child: true },
    { partition: true },
    { url: "http://127.0.0.1:5175/" },
    { url: "file:///other/renderer/index.html" },
    { url: "http://127.0.0.1:5174/guest" },
  ]) {
    assert.equal((await request("/api/v2/access/capabilities", other)).status, 403);
    assert.deepEqual(await request("drain", other), []);
  }
  for (const path of [
    "/api/v2/access/power",
    "/api/v2/access/%70ower",
    "/api/v2/access/workspace/console/claim",
    "/api/v2/access/workspace/console/begin",
    "/api/v2/access/workspace/console/report",
    "/api/v2/access/workspace/%63onsole/report",
  ]) {
    assert.equal((await request(path)).status, 403);
  }
  const check = "/api/v2/access/workspace/identity-check";
  global.fixturePid = 18;
  global.disposed = 0;
  global.sdk = {
    role: "verified",
    permission: "verified",
    targetAccount: "123456",
    vendor: "test",
    checkedAt: "2026-01-01T00:00:00Z",
    policyCount: 4,
    raw: "must-not-leak",
  };
  const view = await request(check);
  assert.equal(view.status, 200);
  assert(!/123456|not-returned|must-not-leak/.test(view.body));
  const details = JSON.parse(view.body);
  assert.equal(details.browser.focus, "background");
  assert.equal(details.browser.operator, "verified");
  assert.equal(details.policyCount, 4);
  assert.equal(global.disposed, 1);
  assert.equal((await request(check, { child: true })).status, 403);
  assert.equal((await request(check.replace("identity", "%69dentity"))).status, 403);
  assert.equal((await request(check + "?view=all")).status, 403);
  global.sdk.permission = "permission_denied";
  global.sdk.role = "not-returned";
  const limited = JSON.parse((await request(check)).body);
  assert.equal(limited.role, "unknown");
  assert.equal(limited.policyCount, undefined);
  assert.equal(limited.permission, "permission_denied");
  global.changeProcess = true;
  assert.equal((await request(check)).status, 409);
  assert.equal(global.disposed, 3);
  console.log(
    "identity projection: isolated sender, exact path, explicit permission, stale process and raw field filtering OK",
  );
  const before = process.env.KUBECONFIG;
  assert.equal((await run("ide", "kubernetes")).status, 200);
  assert.equal((await run("terminal", "kubernetes")).status, 200);
  assert.equal((await run("database", "postgres")).status, 200);
  const [ide, terminal, database] = global.launchCalls;
  assert(ide.includes("KUBECONFIG=" + path));
  assert(ide.includes("--new-window"));
  const script = await readFile(terminal.at(-1), "utf8");
  assert(
    script.includes("export KUBECONFIG=") &&
      script.includes("bind_test.yaml") &&
      !script.includes(config),
  );
  assert(database.at(-1).includes("host=127.0.0.1|port=25252|savePassword=false"));
  assert(!JSON.stringify(global.launchCalls).includes(config));
  assert.equal(process.env.KUBECONFIG, before);
  assert.equal(
    (await run("terminal", "kubernetes", { expiresAt: "2000-01-01T00:00:00Z" })).status,
    409,
  );
  assert.equal((await run("database", "kubernetes")).status, 409);
  await writeFile(path, randomUUID());
  assert.equal((await run("ide", "kubernetes")).status, 409);
  assert.equal(global.launchCalls.length, 3);
  console.log(
    "native adapter assertions OK: 3 admitted, 3 invalid clients, 12 sender and route denials, owner-only drain, zero external launches",
  );
} finally {
  delete global.launchCalls;
  delete global.receipt;
  await rm(temp, { recursive: true, force: true });
}
