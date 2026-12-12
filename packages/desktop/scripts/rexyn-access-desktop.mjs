// Run the production bundles from a disposable build tree. The launcher
// isolates OS registration, authentication, telemetry and external navigation.
// Actual access commands use the production main/preload and Go supervisor.
import { _electron } from "playwright-core";
import { fork } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, mkdir, writeFile, rm, access } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const desktop = resolve(process.argv[2] ?? "packages/desktop");
const binary = resolve(process.argv[3] ?? "../RexynControlPlane/rexyn-bridge");
const main = join(desktop, "out/main/index.js");
const out = process.env.REXYN_UI_LOG;
assert(out && /[\\/]uiLog[\\/]/.test(out));
await access(main);
await access(binary);
const root = await mkdtemp(join(tmpdir(), "rexyn-full-"));
const home = join(root, ".RexynDesktop");
const data = join(home, "bridge");
const profile = join(root, "profile");
const api = createServer((req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.url === "/health") {
    res.end("fixture-healthy");
    return;
  }
  res.setHeader("Content-Type", "text/html;charset=utf-8");
  res.end("<!doctype html><html><body>本机合成服务</body></html>");
});
async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}
const svcPort = await listen(api);
const reserve = createServer();
const port = await listen(reserve);
await new Promise((resolve) => reserve.close(resolve));
let electron;
let appWindow;
let agent;
const argv = join(root, "launcher.cjs");
try {
  await mkdir(join(data, "access"), { mode: 0o700, recursive: true });
  await mkdir(profile, { mode: 0o700 });
  await writeFile(
    argv,
    `
 const {app,shell,session,systemPreferences,dialog,desktopCapturer}=require("electron");
 const net=require("node:net");
 const connect=net.Socket.prototype.connect;
 net.Socket.prototype.connect=function(...args){
  const opts=Array.isArray(args[0])?args[0][0]:args[0];
  const host=typeof opts==="object"?opts?.host:typeof opts==="number"?args[1]:undefined;
  if(typeof host==="string"&&!["127.0.0.1","localhost","::1"].includes(host)){
   queueMicrotask(()=>this.destroy(Object.assign(Error("offline"),{code:"ENETUNREACH"})));return this;
  }
  return connect.apply(this,args)
 };
 app.setAppPath(${JSON.stringify(desktop)});
 app.setPath("userData",${JSON.stringify(profile)});
 app.setPath("home",__dirname);
 app.setPath("appData",__dirname);
 app.setAsDefaultProtocolClient=()=>false;
 app.removeAsDefaultProtocolClient=()=>false;
 app.setLoginItemSettings=()=>{};
 shell.openExternal=async()=>{throw Error("offline")};
 shell.openPath=async()=>"offline";
 app.dock?.hide();
 if(systemPreferences.askForMediaAccess)systemPreferences.askForMediaAccess=async()=>false;
 desktopCapturer.getSources=async()=>[];
 dialog.showErrorBox=(title)=>console.error("offline app dialog",String(title).slice(0,48));
 dialog.showMessageBox=async()=>({response:1,checkboxChecked:false});
 app.on("session-created",session=>{
   session.webRequest.onBeforeRequest({urls:["http://*/*","https://*/*","ws://*/*","wss://*/*"]}, (d,cb)=>{
    const u=new URL(d.url);
    cb({cancel:!["127.0.0.1","localhost","[::1]"].includes(u.hostname)});
   });
 });
 process.on("uncaughtException",e=>console.error("isolated main error",e.name,String(e.message).slice(0,115)));
 import(${JSON.stringify(pathToFileURL(main).href)}).catch(e=>{console.error("main import failed",e.name,String(e.message).slice(0,125));app.exit(1)});
 `,
  );
  const run = randomBytes(8).toString("hex");
  const env = {
    PATH: process.env.PATH,
    LANG: "zh_CN.UTF-8",
    TZ: "Asia/Shanghai",
    HOME: root,
    TMPDIR: tmpdir(),
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_CACHE_HOME: join(root, "cache"),
    REXYN_HOME: home,
    REXYN_BRIDGE_DATA_DIR: data,
    REXYN_BRIDGE_PORT: String(port),
    REXYN_BRIDGE_BIN: binary,
    ZCODE_CREDENTIAL_SECRET: randomBytes(40).toString("hex"),
    ZCODE_DESKTOP_APPLICATION_NAME: "RexynDesktop Fixture " + run,
    ZCODE_DESKTOP_USER_DATA_DIR: profile,
    ZCODE_DESKTOP_HOME_DIR: root,
    ZCODE_DESKTOP_SESSION_DATA_DIR: join(profile, "session"),
    ZCODE_E2E_RUN_ID: run,
    DO_NOT_TRACK: "1",
    NO_PROXY: "localhost,127.0.0.1,::1",
    HTTPS_PROXY: "http://127.0.0.1:1",
    HTTP_PROXY: "http://127.0.0.1:1",
  };
  electron = await _electron.launch({
    executablePath: require("electron"),
    cwd: desktop,
    args: [
      argv,
      "--lang=zh-CN",
      "--disable-background-networking",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
      "--user-data-dir=" + profile,
    ],
    env,
    timeout: 25000,
  });
  electron.process().stderr.on("data", (chunk) => {
    if (/main import failed|isolated main error|offline app dialog/.test(String(chunk)))
      console.error(
        String(chunk)
          .split("\n")
          .find((v) => /main import failed|isolated main error|offline app dialog/.test(v))
          ?.slice(0, 155),
      );
  });
  let readable = false;
  for (let round = 0; round < 120; round++) {
    for (const page of electron.windows()) {
      if (page.url().startsWith("file:") && (await page.evaluate(() => !!window.rexyn).catch(() => false))) {
        appWindow = page;
        readable = await page
          .evaluate(async () => {
            const v = await window.rexyn.request({ path: "/api/v2/access/capabilities", method: "GET" });
            return v.status === 200 && JSON.parse(v.body).desktop === true;
          })
          .catch(() => false);
        if (readable) break;
      }
    }
    if (readable) break;
    await wait(240);
  }
  if (!appWindow || !readable) {
    console.error(
      "isolated startup missing main window",
      electron.windows().map((p) => new URL(p.url()).protocol),
    );
    throw Error("production renderer or signed IPC unavailable");
  }
  const page = appWindow;
  page.on("console", (msg) => {
    const text = msg.text();
    if (msg.type() === "error" && /Cannot read properties|TypeError:|ErrorBoundary/.test(text))
      console.error("renderer failure", text.replaceAll(root, "[fixture]").slice(0, 920));
  });
  page.setDefaultTimeout(12000);
  await page.setViewportSize({ width: 1376, height: 900 });
  const request = async (path, body) => {
    const res = await page.evaluate((q) => window.rexyn.request(q), {
      path: "/api/v2/" + path,
      method: body ? "POST" : "GET",
      body,
    });
    assert(res.status >= 200 && res.status < 300, "fixture request " + res.status + " " + path.split("/").at(-1));
    return JSON.parse(res.body);
  };
  const made = await request("projects", { name: "isolated-demo", ownerId: "operator@desktop" });
  const project = made.project ?? made;
  assert(project.id);
  const created = await request("projects/" + project.id + "/environments", { name: "staging" });
  const environment = created.environment ?? created;
  assert(environment.id);
  const path = "projects/" + project.id + "/environments/" + environment.id + "/access/";
  const declaration = {
    projectId: project.id,
    environmentId: environment.id,
    id: "monitor",
    name: "预发布监控",
    protocol: "web",
    address: "127.0.0.1:" + svcPort,
    identity: "service-viewer",
    clientAuth: true,
    probe: "/health",
    marker: "fixture-healthy",
    managed: true,
  };
  await writeFile(join(data, "access", "targets.json"), JSON.stringify([declaration]), { mode: 0o600 });
  const snapshot = await request(path + "snapshot");
  assert.equal(snapshot.candidates[0]?.id, declaration.id);
  await wait(2000);
  console.log("isolated main and renderer ready; signed IPC, disposable project and environment verified");
  const hidePrompt = async () => {
    const warning = page.getByRole("region", { name: "系统权限自检" });
    if (await warning.isVisible()) {
      const close = warning.getByRole("button", { name: "关闭", exact: true });
      if (await close.isVisible()) await close.click();
      else await warning.getByRole("button", { name: "稍后处理", exact: true }).click();
    }
  };
  const click = async (name) => {
    await hidePrompt();
    await page.getByRole("button", { name, exact: true }).first().click();
  };
  await hidePrompt();
  const capture = async (label) => {
    await hidePrompt();
    const dir = join(out, label.slice(0, 4));
    await mkdir(dir, { recursive: true });
    const visible = await page.locator("body").innerText();
    assert(
      !visible.includes(root) &&
        !visible.includes("private-marker") &&
        !visible.includes(process.env.HOME ?? "/nonexistent-profile") &&
        !visible.includes("-----BEGIN"),
    );
    await page.screenshot({ path: join(dir, label + ".png"), animations: "disabled", scale: "css" });
  };
  await page.getByText("工作台", { exact: true }).first().click();
  await page.getByText("isolated-demo", { exact: true }).first().click();
  await wait(600);
  const detail = page.getByText("查看组件堆栈", { exact: true });
  if (await detail.isVisible()) {
    await detail.click();
    console.log("boundary", (await page.locator("body").innerText()).slice(-1450).replaceAll(root, "[profile]"));
    throw Error("project detail boundary");
  }
  await page.getByRole("button", { name: "访问服务", exact: true }).first().scrollIntoViewIfNeeded();
  await capture("UI01-desktop-dashboard");
  await click("访问服务");
  await click("返回仪表盘");
  await click("访问服务");
  await page.getByText("请选择服务", { exact: true }).waitFor();
  await page.getByText("预发布监控", { exact: true }).first().click();
  await page.getByRole("heading", { name: "预发布监控" }).waitFor();
  await capture("UI01-desktop-project");
  const services = page.getByRole("button", { name: "服务", exact: true });
  await services.focus();
  await page.keyboard.press("ArrowRight");
  await page.getByText("暂无使用中的连接").waitFor();
  await page.keyboard.press("ArrowLeft");
  assert.equal(await services.evaluate((el) => document.activeElement === el), true);
  await click("登记");
  await click("预检");
  await page.getByText("核对访问范围", { exact: true }).waitFor();
  await page.getByRole("button", { name: "提交审批", exact: true }).scrollIntoViewIfNeeded();
  await capture("UI03-desktop-preview");
  await click("提交审批");
  await page.getByText("待审批", { exact: true }).first().waitFor();
  await capture("UI03-desktop-approval");
  await click("批准并开启");
  await page.getByText("可用", { exact: true }).first().waitFor();
  const live = (await request(path + "snapshot")).leases[0];
  assert.equal(live.state, "ready");
  assert.equal(live.verifiedLevel, "service");
  await capture("UI04-desktop-live");
  await click("交给 Vibe");
  // An isolated, unsent draft must reach the actual composer. The external
  // model and real user sessions are never contacted.
  const draft = await page
    .waitForFunction(
      () => {
        for (const el of document.querySelectorAll("[contenteditable=true], textarea")) {
          const match = (el.value ?? el.textContent ?? "").match(/\{[^{}]*"handoff_id"[^{}]*\}/);
          if (match && el.getClientRects().length) return JSON.parse(match[0]);
        }
        return null;
      },
      undefined,
      { timeout: 18000 },
    )
    .then((v) => v.jsonValue());
  const scope = { project_id: project.id, environment_id: environment.id };
  const expected = { ...scope, lease_id: live.leaseId, generation: live.generation };
  assert(draft.handoff_id);
  assert.deepEqual(draft, { ...expected, handoff_id: draft.handoff_id });
  assert.equal((await request("access/inbox")).items?.length ?? 0, 0);
  console.log("local draft OK: scoped, visible, unsubmitted");
  agent = fork(new URL("./rexyn-access-agent.mjs", import.meta.url), [desktop], {
    env: { ...env, REXYN_BRIDGE_URL: "http://127.0.0.1:" + port },
    stdio: ["ignore", "ignore", "inherit", "ipc"],
    execArgv: ["--import", "tsx"],
  });
  const invoke = async (verb, input) => {
    const response = once(agent, "message", { signal: AbortSignal.timeout(20000) });
    agent.send({ verb, input });
    const [result] = await response;
    assert.equal(result.ok, true, "isolated Agent " + verb + " failed: " + (result.name ?? "no result"));
    return result;
  };
  const resp = await invoke("open", draft);
  assert.equal(resp.state, "pending_review");
  assert.equal(resp.lease, live.leaseId);
  assert.equal((await invoke("list", scope)).usage, 0);
  await click("前往访问页");
  await page.getByRole("button", { name: "提交审批", exact: true }).waitFor();
  await page.getByRole("button", { name: "提交审批", exact: true }).scrollIntoViewIfNeeded();
  await capture("UI03-desktop-application");
  await click("提交审批");
  await click("批准并开启");
  await page.getByText("使用者 · 1").waitFor();
  await capture("UI05-desktop-delegated");
  const verified = await invoke("status", { ...scope, lease_id: live.leaseId });
  assert.equal(verified.usage, 1);
  assert.equal(verified.generation, live.generation);
  assert.equal((await invoke("inspect", { ...expected, action: "service.health" })).level, "service");
  await invoke("close");
  await page.getByText("使用者 · 0").waitFor();
  await capture("UI06-desktop-detached");
  assert.equal((await request(path + "snapshot")).leases[0].leaseId, live.leaseId);
  console.log(
    "production AgentRuntime OK: request, wait, human approval, status, inspect, close revoked, human lease intact",
  );
  await click("结束连接");
  await page.getByRole("dialog").getByRole("button", { name: "取消" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal((await request(path + "snapshot")).leases[0].leaseId, live.leaseId);
  await click("结束连接");
  await capture("UI06-desktop-confirm");
  await page.getByRole("dialog").getByRole("button", { name: "确认结束", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.getByText("本机端口").waitFor({ state: "hidden" });
  assert.equal((await request(path + "snapshot")).leases.length, 0);
  await assert.rejects(fetch("http://127.0.0.1:" + live.localPort + "/health", { signal: AbortSignal.timeout(800) }));
  await click("记录");
  await page.getByText("已关闭", { exact: true }).first().waitFor();
  await capture("UI05-desktop-closed");
  console.log("production window OK: display, scoped approval, availability, cancellation, close, rejected stale port");
} catch (error) {
  if (appWindow)
    console.error(
      "last stage",
      (
        await appWindow
          .locator("body")
          .innerText({ timeout: 1000 })
          .catch(() => "")
      )
        .replaceAll(root, "[profile]")
        .replace(/请用 rexyn_access_open[\s\S]*/u, "[unsent draft]")
        .split("\n")
        .slice(-18)
        .join(" ")
        .slice(0, 200),
    );
  throw error;
} finally {
  if (agent?.connected) agent.kill();
  if (electron) await electron.close().catch(() => {});
  api.closeAllConnections();
  api.close();
  await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 300 });
}
