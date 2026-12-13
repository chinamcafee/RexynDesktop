// Isolated Electron renderer + real local Bridge. Only synthetic fixtures.
import { build } from "esbuild";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import { readFile, mkdtemp, symlink, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { _electron } from "playwright-core";
import { createServer } from "vite";
import tailwind from "@tailwindcss/vite";
const require = createRequire(import.meta.url);
const out = process.env.REXYN_UI_LOG;
const origin = process.env.REXYN_FIXTURE_ORIGIN;
assert(out && /\/uiLog\//.test(out) && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin));
const base = resolve("packages/ui/src");
const temp = await mkdtemp(join(tmpdir(), "rexyn-window-"));
await symlink(resolve("node_modules"), join(temp, "node_modules"), "dir");
const server = await createServer({
  configFile: false,
  root: temp,
  resolve: { alias: { "@": base }, dedupe: ["react", "react-dom"] },
  esbuild: { jsx: "automatic" },
  plugins: [tailwind()],
  server: { host: "127.0.0.1", hmr: false, watch: null, fs: { allow: [temp, process.cwd()] } },
});
import { edgeCases, dualCases } from "./rexyn-access-edge.mjs";
let app;
let agent;
let lines;
async function invoke(action, input = {}) {
  if (!agent) {
    agent = spawn(process.execPath, [resolve("../RexynControlPlane/scripts/rexyn-mcp.mjs")], {
      env: { HOME: temp, REXYN_BRIDGE_URL: origin, REXYN_BRIDGE_TOKEN: "synthetic-test-local-token" },
      stdio: ["pipe", "pipe", "inherit"],
    });
    lines = createInterface({ input: agent.stdout })[Symbol.asyncIterator]();
  }
  agent.stdin.write(
    JSON.stringify({
      id: 1,
      jsonrpc: "2.0",
      method: "tools/call",
      params: { name: "rexyn_access_" + action, arguments: { project_id: "demo", environment_id: "preview", ...input } },
    }) + "\n",
  );
  const msg = JSON.parse((await lines.next()).value).result;
  assert(!msg.isError, msg.content[0].text);
  return JSON.parse(msg.content[0].text);
}

try {
  const cliFile = join(temp, "access-cli.mjs");
  await build({
    entryPoints: [resolve("apps/zcode-cli/packages/core/src/tool/rexyn-access/index.ts")],
    outfile: cliFile,
    platform: "node",
    format: "esm",
    bundle: true,
  });
  const tools = await import(pathToFileURL(cliFile).href);
  process.env.REXYN_BRIDGE_URL = origin;
  process.env.REXYN_BRIDGE_TOKEN = "synthetic-test-local-token";
  const runBuiltin = async (tool, args, sessionId, toolCallId) => {
    const entry = tools.localAccessEntries(tools.canUseRexynAccess).find((t) => t.metadata.name === tool);
    assert(entry);
    return entry.handler(
      { project_id: "demo", environment_id: "preview", ...args },
      {
        sessionId,
        toolCallId,
        runtimeScope: "main",
        workspaceRoot: "/isolated",
        clientMode: "desktop-continuous",
        traceId: "test",
        abortSignal: AbortSignal.timeout(4000),
      },
    );
  };
  await writeFile(
    join(temp, "index.html"),
    '<!doctype html><html lang="zh-CN"><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>',
  );
  await writeFile(
    join(temp, "entry.tsx"),
    `
import "@/styles.css";
import React from "react";
import {ZCodeIntlProvider} from "@/i18n/IntlProvider";
import {createRoot} from "react-dom/client";
import {AccessInbox} from "@/rexyn/workbench/access/AccessInbox";
import {useVaultAccessImpact} from "@/rexyn/workbench/access/VaultAccessLink";
import {ProjectAccessPanel} from "@/rexyn/workbench/access/ProjectAccessPanel";
import {KubeconfigActionButtons} from "@/rexyn/RexynVaultPanel";
import {RexynWorkbenchPage} from "@/rexyn/workbench/RexynWorkbenchPage";
import {useAccessNavigation} from "@/rexyn/access/rexynAccessStore";
const workbench=location.search==="?workbench";
useAccessNavigation.setState({navigate:focus=>useAccessNavigation.getState().setFocus(focus)});
const startAccess=async request=>{window.fixtureRequest=request};
function Matrix(){
 const [mode,choose]=React.useState("edge");
 React.useEffect(()=>{window.viewMode=choose},[]);
 const focus=useAccessNavigation(state=>state.focus);
 if (location.search==="?dual")return <ProjectAccessPanel projectId="demo" environments={[{id:"lab-a",name:"隔离 A"},{id:"lab-b",name:"隔离 B"}]}/>;
 const id=focus?.environmentId??(mode==="peer"?"twin":mode==="denied"?"not-member":mode==="late"?"preview":"edge");
 const project=mode==="peer"?"peer":"demo";
 return <>
   <KubeconfigActionButtons entry={{originKind:"project",originId:"demo",relPath:"shared.yaml"}} vaultRoot="/synthetic"/>
   <div className="py-4 text-ui-caption">demo · {project} / {id}</div>
   <ProjectAccessPanel key={project+mode+id} projectId={project} focus={focus} environments={[{id,name:"预发布"}]}/>
 </>
}
function Impact(){
 const [target,select]=React.useState();
 const status=useVaultAccessImpact(target);
 React.useEffect(()=>{window.previewImpact=visible=>select(visible?{origin:"project:demo",paths:["kube.yaml"]}:undefined)},[]);
 return target?<div className="my-2 flex flex-wrap items-center gap-3 rounded-xl border border-border p-3">
  <span className="text-ui-sm">{status.text}</span><button className="rounded border border-border p-2 text-ui-sm disabled:opacity-50" disabled={status.blocked}>确认移除登记</button>
 </div>:null;
}
function Cards(){
 const [payload,set]=React.useState();
 React.useEffect(()=>{window.renderReceipt=set;return()=>{delete window.renderReceipt}},[]);
 const [renderer,put]=React.useState();
 React.useEffect(()=>{if(payload&&!renderer)Promise.all([import("@/ToolCallBlocks"),import("@/v4/toolCallRowAdapter")]).then(([blocks,adapter])=>put({Render:blocks.ToolCallBlock,adapt:adapter.toolCallRowToLegacyNode})).catch(e=>{console.error(e);window.cardError=String(e)})},[payload,renderer]);
 if(!payload||!renderer)return null;
 const {Render,adapt}=renderer;
 const tree=adapt({toolName:payload.tool,toolCallId:payload.call,status:"success",inputText:"",output:{text:JSON.stringify(payload.value)}});
 return <div className="max-w-2xl mb-4"><Render key={payload.chat+payload.call} toolCallNode={tree} accessChatId={payload.chat} workspacePath="/isolated"/></div>;
}
const fixtureEntry={originKind:"project",originId:"demo",relPath:"kube.yaml"};
createRoot(document.getElementById("root")).render(<ZCodeIntlProvider initialLocale="zh-CN"><div className="bg-background text-foreground min-h-screen p-5"><AccessInbox/><Cards/>{location.search==="?workbench"?<><KubeconfigActionButtons entry={fixtureEntry} vaultRoot="/synthetic"/><Impact/><RexynWorkbenchPage onOpenDevices={()=>{}} onCreateDeployment={()=>{}} onOpenVault={()=>{}} onStartAccessVibe={startAccess}/></>:location.search?<Matrix/>:<ProjectAccessPanel projectId="demo" onStartAccessVibe={startAccess} environments={[{id:"preview",name:"预发布"},{id:"empty",name:"空环境"}]}/>}</div></ZCodeIntlProvider>);
 `,
  );
  await writeFile(
    join(temp, "preload.cjs"),
    `const {contextBridge,ipcRenderer}=require("electron");contextBridge.exposeInMainWorld("rexyn",{request:q=>ipcRenderer.invoke("test",q)})`,
  );
  const ts = require("typescript");
  const signer = await readFile(resolve("packages/desktop/src/main/rexynBridgeSupervisor.ts"), "utf8");
  await writeFile(
    join(temp, "supervisor.cjs"),
    ts.transpileModule(signer, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
      .outputText,
  );
  await writeFile(
    join(temp, "main.cjs"),
    `const {BrowserWindow,ipcMain,app}=require("electron");
app.setPath("userData",__dirname+"/profile");
ipcMain.handle("test",async(_,q)=>{if(q.path==="/local/kubeconfig/status")return {status:200,body:'{"default_active":false,"tunnel_active":false}'};if(!q.path.startsWith("/api/v2/"))throw Error("scope");
const mode = new URL(_.sender.getURL()).search;
if(mode==="?malformed"&&q.path.endsWith("/snapshot"))return {status:400,body:JSON.stringify({error:{code:"unrecognised",nextStep:"fake-private-marker"}})};
if(mode==="?legacy"&&q.path==="/api/v2/access/capabilities")return {status:200,body:'{"version":0}'};
if(mode==="?edge"&&q.path.includes("/preview/access/snapshot"))await new Promise(r=>setTimeout(r,1400));
const {signAccessRequest}=require("./supervisor.cjs");const r=await fetch(process.env.REXYN_FIXTURE_ORIGIN+q.path,{method:q.method,headers:{"X-Rexyn-Access":signAccessRequest(process.env.REXYN_FIXTURE_KEY,q.method,q.path,q.body&&JSON.stringify(q.body)),"Content-Type":"application/json"},body:q.body&&JSON.stringify(q.body)});let body=await r.text();
if(q.path.endsWith("/snapshot")&&r.ok){
 const obj=JSON.parse(body);
 if(mode==="?swapped")obj.environmentId="other";
 if(mode==="?large")obj.candidates=Array.from({length:48},(_,i)=>({...obj.candidates[0],id:"demo"+i,name:"合成服务 "+(i+1),protocol:i===47?"registry":"http"}));
 body=JSON.stringify(obj);
}
return {status:r.status,body}});
app.whenReady().then(()=>{const w=new BrowserWindow({width:1180,height:820,show:false,webPreferences:{preload:__dirname+"/preload.cjs"}});w.loadURL(process.env.TEST_URL)})`,
  );
  await server.listen();
  app = await _electron.launch({
    executablePath: require("electron"),
    args: [join(temp, "main.cjs")],
    env: { ...process.env, TEST_URL: server.resolvedUrls.local[0] },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(9000);
  page.on("pageerror", (e) => console.error(e.message));
  const click = async (name) => page.getByRole("button", { name, exact: true }).first().click();
  const shot = async (id) => {
    const dir = join(out, id.split("-")[0]);
    await mkdir(dir, { recursive: true });
    await page.waitForTimeout(300);
    assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth + 1));
    if (!(await page.getByRole("dialog").count()))
      await page.evaluate(() => {
        document.body.style.overflow = "visible";
        document.documentElement.style.overflow = "visible";
        const el = document.getElementById("root");
        el.style.height = "auto";
        el.style.overflow = "visible";
      });
    // Playwright's fullPage clip is expressed in CSS pixels. At Electron
    // zoom > 1 it cuts off the bottom and right of the compositor surface.
    // Request the real pixel extent from Chromium. No stitching or resizing.
    const zoom = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
    if (zoom > 1.01) {
      const clip = await page.evaluate(
        (z) => ({
          x: 0,
          y: 0,
          width: Math.ceil(document.documentElement.clientWidth * z),
          height: Math.ceil(Math.max(document.documentElement.scrollHeight, document.body.scrollHeight) * z),
          scale: 1,
        }),
        zoom,
      );
      const client = await page.context().newCDPSession(page);
      try {
        const { data } = await client.send("Page.captureScreenshot", {
          format: "png",
          clip,
          fromSurface: true,
          captureBeyondViewport: true,
        });
        await writeFile(join(dir, id + ".png"), Buffer.from(data, "base64"));
      } finally {
        await client.detach();
      }
      return;
    }
    await page.screenshot({
      scale: "css",
      path: join(dir, id + ".png"),
      animations: "disabled",
      fullPage: true,
    });
  };
  if (process.env.REXYN_E2E_DUAL_ONLY) {
    await dualCases({ page, click, shot, server });
    console.log("dual environment checks OK");
  } else if (process.env.REXYN_E2E_EDGE_ONLY) {
    await edgeCases({ page, app, click, shot, server, runBuiltin, tools });
    console.log("compact verification OK");
  } else {
    await page.getByText("选择环境", { exact: true }).first().waitFor();
    await shot("UI01-environments");
    await click("空环境");
    await page.getByText("未发现服务", { exact: true }).first().waitFor();
    await shot("UI01-empty");
    await click("预发布");
    await page.getByText("监控面板", { exact: true }).first().waitFor();
    await shot("UI02-discovered");
    await click("登记");
    await click("预检");
    await shot("UI03-preview");
    await click("提交审批");
    await page.getByText("待审批", { exact: true }).first().waitFor();
    await shot("UI03-approval");
    await click("批准并开启");
    await page.getByText("可用", { exact: true }).first().waitFor();
    await shot("UI04-ready");
    await click("空环境");
    await page.getByText("未发现服务", { exact: true }).first().waitFor();
    assert.equal(await page.getByText("本机端口").count(), 0);
    await shot("UI02-switched");
    await click("预发布");
    await page.getByText("可用", { exact: true }).first().waitFor();
    await shot("UI02-restored");
    const { sessionId } = await invoke("list");
    await click("发现服务");
    await click("委托 " + sessionId);
    await shot("UI05-delegate");
    await click("确认委托");
    await page.getByText("已委托 · " + sessionId).waitFor();
    const { items } = await invoke("list");
    assert.equal(items.length, 1);
    const { result } = await invoke("inspect", { lease_id: items[0].leaseId, action: "service.health" });
    assert.equal(result.verifiedLevel, "service");
    await shot("UI05-inspect");
    await click("撤销绑定");
    await page.getByRole("dialog").getByRole("button", { name: "撤销绑定" }).click();
    await page.getByText("使用者 · 0").waitFor();
    assert.equal((await invoke("list")).items.length, 0);
    await shot("UI06-after-detach");
    await click("交给 Vibe");
    await page.waitForFunction(() => !!window.fixtureRequest);
    const draft = await page.evaluate(() => window.fixtureRequest);
    assert(draft.handoffId && draft.generation && draft.leaseId === items[0].leaseId);
    const showReceipt = async (chat, call, tool, value) => {
      await page.evaluate((data) => window.renderReceipt(data), { chat, call, tool, value });
    };
    const chat = "isolated-thread";
    const open = await runBuiltin(
      "rexyn_access_open",
      { handoff_id: draft.handoffId, lease_id: draft.leaseId, generation: draft.generation },
      chat,
      "open-1",
    );
    assert.equal(open.state, "pending_review");
    const waiting = await runBuiltin(
      "rexyn_access_inspect",
      { lease_id: draft.leaseId, generation: draft.generation },
      chat,
      "inspect-pending",
    );
    assert.equal(waiting.state, "delegation_required");
    assert.equal(waiting.result, undefined);
    await showReceipt(chat, "open-1", "rexyn_access_open", open);
    await page
      .getByRole("button", { name: "查看申请", exact: true })
      .waitFor({ timeout: 18000 })
      .catch(async (err) => {
        console.error(await page.evaluate(() => window.cardError));
        throw err;
      });
    await shot("UI05-verified-request");
    await showReceipt("other-thread", "open-1", "rexyn_access_open", open);
    await page.getByText("未核验的访问记录", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "查看申请", exact: true }).count(), 0);
    await shot("UI05-other-chat");
    await showReceipt(chat, "open-1", "rexyn_access_open", open);
    await click("查看申请");
    await click("发现服务");
    await click("提交审批");
    await click("批准并开启");
    await page.getByText("使用者 · 1", { exact: true }).waitFor();
    const sample = await runBuiltin(
      "rexyn_access_inspect",
      { lease_id: draft.leaseId, generation: draft.generation, action: "service.health" },
      chat,
      "inspect-2",
    );
    assert.equal(sample.result.verifiedLevel, "service");
    assert.equal((await runBuiltin("rexyn_access_list", {}, "other-thread", "list-3")).items.length, 0);
    await showReceipt(chat, "inspect-2", "rexyn_access_inspect", sample);
    await page.getByRole("button", { name: "撤销本次委托", exact: true }).waitFor();
    await shot("UI05-verified-result");
    await click("撤销本次委托");
    await page.getByRole("dialog").getByRole("button", { name: "确认撤销" }).click();
    await page.getByRole("button", { name: "查看记录", exact: true }).waitFor();
    await page.getByText("使用者 · 0", { exact: true }).waitFor();
    await shot("UI05-readonly-replay");
    assert.equal((await runBuiltin("rexyn_access_list", {}, chat, "list-4")).items.length, 0);
    await tools.endAccessSession("/isolated", chat);
    await tools.endAccessSession("/isolated", "other-thread");
    await page.evaluate(() => window.renderReceipt(null));
    await click("发现服务");
    await click("人工接管");
    await click("确认接管");
    await page.getByRole("button", { name: "核对停写" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "交还控制" }).count(), 0);
    await shot("UI10-freezing");
    await click("核对停写");
    await click("确认");
    await page.getByRole("button", { name: "交还控制" }).waitFor();
    await shot("UI10-human");
    await click("交还控制");
    await click("确认");
    await page.getByText("写入者回执待核对", { exact: false }).first().waitFor();
    await shot("UI10-interrupted");
    assert.equal(await page.getByRole("button", { name: "采纳当前版本" }).count(), 0);
    await click("核对差异");
    await click("确认");
    await page.getByRole("button", { name: "采纳当前版本" }).waitFor();
    await page.getByText("spec.replicas", { exact: true }).first().waitFor();
    assert(!(await page.locator("body").innerText()).includes("must-never-be-projected"));
    await shot("UI10-reconcile");
    await click("规划恢复");
    await click("确认");
    await page.getByText("恢复计划", { exact: true }).first().waitFor();
    await shot("UI10-plan");
    await click("退出托管");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await click("采纳当前版本");
    await click("确认");
    await page.getByRole("button", { name: "人工接管" }).waitFor();
    await page.getByText("自动管理 · 2 个写入者", { exact: true }).waitFor();
    await shot("UI10-managed");
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.setViewportSize({ width: 580, height: 880 });
    await shot("UI04-compact-dark");
    await click("结束连接");
    await page.waitForFunction(() => document.activeElement?.textContent === "取消");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.textContent?.includes("结束连接"));
    await shot("UI06-refocus");
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").waitFor();
    await shot("UI06-confirm");
    await click("确认结束");
    await click("记录");
    await page.getByText("已关闭", { exact: true }).first().waitFor();
    await shot("UI05-history");
    await click("下一页");
    await page.getByRole("button", { name: "上一页" }).waitFor();
    await shot("UI05-older");
    await click("上一页");
    await page.getByLabel("记录阶段").selectOption("binding");
    await page.getByText("受控查询", { exact: true }).first().waitFor();
    await page.getByText("受控查询", { exact: true }).first().click();
    await page.getByText("操作编号", { exact: true }).first().waitFor();
    await shot("UI05-evidence");
    await click("服务");
    if (await page.getByRole("button", { name: "返回服务列表" }).isVisible()) await click("返回服务列表");
    await page.getByText("内部 API", { exact: true }).first().click();
    await click("登记");
    await page.getByLabel("访问用途").selectOption("debug");
    await click("预检");
    await click("提交审批");
    await click("批准并开启");
    await page.getByText("本机联调地址").waitFor();
    assert.equal(await page.getByRole("checkbox", { name: "允许会话结束此连接" }).count(), 0);
    const agentBindingDenied = await page.evaluate(async (sid) => {
      const root = "/api/v2/projects/demo/environments/preview/access/";
      const current = JSON.parse((await window.rexyn.request({ method: "GET", path: root + "snapshot" })).body);
      const debug = current.leases.find((l) => l.purpose === "debug");
      return (
        await window.rexyn.request({
          method: "POST",
          path: root + "leases/" + debug.leaseId + "/bindings",
          body: {
            requestId: crypto.randomUUID(),
            generation: debug.generation,
            expectedVersion: debug.version,
            clientKind: "agent",
            sessionId: sid,
            confirm: true,
          },
        })
      ).status;
    }, sessionId);
    assert.equal(agentBindingDenied, 403);
    await shot("UI09-devproxy");
    const route = await page.getByText(/^http:\/\/127\.0\.0\.1:\d+$/).textContent();
    const requestDebug = (token) =>
      fetch(route + "/api/test", {
        headers: { Origin: "http://127.0.0.1:4173", Authorization: "Bearer " + token, "X-Rexyn-Trace": "ui-sequence" },
        signal: AbortSignal.timeout(2000),
      });
    const granted = await requestDebug("synthetic-fixture");
    assert.equal(granted.status, 200);
    await granted.body.cancel();
    const denied = await requestDebug("synthetic-other");
    assert.equal(denied.status, 403);
    await denied.body.cancel();
    await click("发现服务");
    await page.getByText("联调请求", { exact: true }).first().waitFor();
    await shot("UI09-trace");
    await click("结束连接");
    await click("确认结束");
    await page.getByText("本机联调地址").waitFor({ state: "hidden" });
    await assert.rejects(requestDebug("synthetic-fixture"));
    await shot("UI09-closed");
    if (await page.getByRole("button", { name: "返回服务列表" }).isVisible()) await click("返回服务列表");
    await page.getByText("制品服务", { exact: true }).first().click();
    await click("登记");
    await click("预检");
    await click("提交审批");
    await click("批准并开启");
    await page.getByText("目标身份不符", { exact: false }).first().waitFor();
    await shot("UI04-failed");
    await page.setViewportSize({ width: 1160, height: 860 });
    await page.getByText("监控面板", { exact: true }).first().click();
    assert.equal((await invoke("open", { entry_id: "demo0" })).state, "pending_review");
    await click("发现服务");
    await page.getByText("申请会话").waitFor();
    await shot("UI05-request");
    await page.getByText("AI 申请只读访问", { exact: false }).waitFor();
    await shot("UI05-inbox");
    await click("前往访问页");
    await click("提交审批");
    await click("批准并开启");
    await page.getByText("可用", { exact: true }).first().waitFor();
    const delegated = (await invoke("list")).items[0];
    assert.equal(delegated.allowClose, false);
    assert.equal((await invoke("release", { lease_id: delegated.leaseId })).detached, true);
    await click("发现服务");
    await page.getByText("使用者 · 0").waitFor();
    await click("结束连接");
    await click("确认结束");
    await page.getByText("已有网络通路", { exact: true }).first().click();
    await click("登记");
    await click("预检");
    await page.getByText("外部已有 · 无需回收", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "查看网络方案" }).count(), 0);
    await shot("UI08-existing");
    await click("取消");
    await page.getByText("未配置执行器", { exact: true }).first().click();
    await click("登记");
    await click("预检");
    await page.getByText("当前目标缺少安全执行与回收能力。", { exact: false }).first().waitFor();
    assert.equal(await page.getByRole("button", { name: "批准网络方案" }).count(), 0);
    await shot("UI08-unavailable");
    await page.getByText("需网络授权的服务", { exact: true }).first().click();
    await click("登记");
    await click("预检");
    await click("查看网络方案");
    await page.getByText("待审批", { exact: true }).first().waitFor();
    await page.getByText("独立到期", { exact: false }).first().waitFor();
    await page.getByText("无新增资源 · 流量按实际计费", { exact: true }).first().waitFor();
    await shot("UI08-network");
    await click("批准网络方案");
    await page.getByText("临时规则已核验", { exact: false }).first().waitFor();
    await shot("UI08-confirmed");
    await click("预检");
    await click("提交审批");
    await click("批准并开启");
    await page.locator("aside").getByText("建立中", { exact: true }).first().waitFor();
    assert.equal(await page.getByText("本机端口", { exact: true }).count(), 0);
    await shot("UI04-opening");
    await page.getByText("可用", { exact: true }).first().waitFor();
    await shot("UI08-ssh");
    await click("结束连接");
    await click("确认结束");
    await page.getByRole("button", { name: "重试清理" }).waitFor();
    await shot("UI07-cleanup");
    await page.getByText("访问回收待核对", { exact: false }).waitFor();
    await shot("UI07-inbox");
    await page.goto(server.resolvedUrls.local[0] + "?workbench");
    await click("稍后提醒");
    await page.getByRole("button", { name: /运维/ }).first().click();
    await page.getByRole("button", { name: "查看残留", exact: true }).waitFor();
    await shot("UI07-operations");
    await click("查看残留");
    await click("重试清理");
    await click("核对并回收");
    await page.getByRole("button", { name: "重试清理" }).waitFor({ state: "hidden" });
    await shot("UI07-cleared");
    await click("返回访问回收");
    await page.getByText("没有待清理的访问", { exact: true }).waitFor();
    await shot("UI07-operations-cleared");
    await page.goto(server.resolvedUrls.local[0] + "?workbench");
    await click("关联访问");
    await page.getByRole("button", { name: "访问", exact: true }).waitFor();
    await page.getByRole("heading", { name: "集群 API" }).waitFor();
    assert.equal(await page.getByRole("button", { name: /空环境 · / }).count(), 3);
    await shot("UI01-workbench");
    await click("登记");
    await click("预检");
    await click("提交审批");
    await click("批准并开启");
    await page.getByText("可用", { exact: true }).first().waitFor();
    await page.getByText("连接中 · 1", { exact: true }).waitFor({ timeout: 12000 });
    await shot("UI05-vault-active");
    await page.getByLabel("允许会话结束此连接").check();
    await click("委托 " + sessionId);
    await click("确认委托");
    await page.getByText("已委托 · " + sessionId).waitFor();
    const cluster = (await invoke("list")).items[0];
    assert.equal(cluster.allowClose, true);
    const nodes = await invoke("inspect", { lease_id: cluster.leaseId, action: "cluster.nodes.summary" });
    assert.deepEqual(nodes.result, { total: 2, ready: 1, notReady: 1 });
    await shot("UI05-cluster");
    await page.evaluate(() => window.previewImpact(true));
    await page.getByText(/受管条目 1 · 活动连接 1 · 使用者 1/).waitFor();
    assert.equal(await page.getByRole("button", { name: "确认移除登记" }).isDisabled(), true);
    await shot("UI05-impact");
    await page.evaluate(() => window.previewImpact(false));
    // A second independent session shares this lease. Counts in the live
    // task card come from signed readback, not even the supplied tool output.
    const clusterChat = "isolated-cluster";
    const clusterAgent = await runBuiltin("rexyn_access_list", {}, clusterChat, "cluster-begin");
    await click("发现服务");
    await page.getByLabel("允许会话结束此连接").uncheck();
    await click("委托 " + clusterAgent.sessionId);
    await click("确认委托");
    await page.getByText("使用者 · 2", { exact: true }).waitFor();
    const answer = await runBuiltin(
      "rexyn_access_inspect",
      { lease_id: cluster.leaseId, generation: cluster.generation, action: "cluster.nodes.summary" },
      clusterChat,
      "cluster-nodes",
    );
    assert.deepEqual(answer.result, nodes.result);
    await showReceipt(clusterChat, "cluster-nodes", "rexyn_access_inspect", {
      ...answer,
      result: { total: 77, ready: 77, notReady: 0 },
    });
    await page.getByText("节点 2 · 就绪 1 · 未就绪 1", { exact: true }).waitFor();
    await shot("UI05-node-counts");
    await tools.endAccessSession("/isolated", clusterChat);
    await click("发现服务");
    await page.getByText("使用者 · 1", { exact: true }).waitFor();
    await page.getByText("历史记录", { exact: true }).first().waitFor();
    assert.equal(await page.getByText("节点 2 · 就绪 1 · 未就绪 1", { exact: true }).count(), 0);
    await page.evaluate(() => window.renderReceipt(null));
    assert.equal((await invoke("release", { lease_id: cluster.leaseId, scope: "lease" })).closed, true);
    await click("发现服务");
    await page.getByText("本机端口").waitFor({ state: "hidden" });
    await page.getByText("连接中 · 1", { exact: true }).waitFor({ state: "hidden", timeout: 12000 });
    await page.getByRole("button", { name: "开启默认 kubeconfig" }).waitFor();
    assert.equal(await page.getByText("已委托 · " + sessionId, { exact: true }).count(), 0);
    await shot("UI05-vault-closed");
    await page.getByRole("button", { name: "运维", exact: true }).last().click();
    const jump = page.getByRole("button", { name: "访问服务", exact: true });
    await jump.waitFor();
    assert.equal(await jump.isDisabled(), true);
    await page.getByRole("button", { name: "预发布", exact: true }).last().click();
    await jump.click();
    await page.getByRole("button", { name: "返回项目运维", exact: true }).waitFor();
    await shot("UI02-ops-explicit");
    await click("返回项目运维");
    await jump.waitFor();
    assert.equal(await jump.isDisabled(), false);
    await edgeCases({ page, app, click, shot, server, runBuiltin, tools });
    await dualCases({ page, click, shot, server });
    console.log("access renderer OK");
  }
} finally {
  agent?.kill();
  await app?.close();
  await server.close();
  await rm(temp, { recursive: true, force: true });
}
