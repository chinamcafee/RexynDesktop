// Isolated Electron renderer + real local Bridge. Only synthetic fixtures.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import { mkdtemp, symlink, writeFile, mkdir, rm } from "node:fs/promises";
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
  server: { host: "127.0.0.1", fs: { allow: [temp, process.cwd()] } },
});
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
  await writeFile(
    join(temp, "index.html"),
    '<html lang="zh-CN"><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>',
  );
  await writeFile(
    join(temp, "entry.tsx"),
    `
import "@/styles.css";
import React from "react";
import {ZCodeIntlProvider} from "@/i18n/IntlProvider";
import {createRoot} from "react-dom/client";
import {AccessInbox} from "@/rexyn/workbench/access/AccessInbox";
import {ProjectAccessPanel} from "@/rexyn/workbench/access/ProjectAccessPanel";
import {KubeconfigActionButtons} from "@/rexyn/RexynVaultPanel";
import {RexynWorkbenchPage} from "@/rexyn/workbench/RexynWorkbenchPage";
import {useAccessNavigation} from "@/rexyn/access/rexynAccessStore";
const workbench=location.search==="?workbench";
useAccessNavigation.setState({navigate:focus=>useAccessNavigation.getState().setFocus(focus)});
const fixtureEntry={originKind:"project",originId:"demo",relPath:"kube.yaml"};
createRoot(document.getElementById("root")).render(<ZCodeIntlProvider initialLocale="zh-CN"><div className="bg-background text-foreground min-h-screen p-5"><AccessInbox/>{workbench?<><KubeconfigActionButtons entry={fixtureEntry} vaultRoot="/synthetic"/><RexynWorkbenchPage onOpenCapabilities={()=>{}} onOpenVault={()=>{}} onAccessVibe={()=>{}}/></>:<ProjectAccessPanel projectId="demo" environments={[{id:"preview",name:"预发布"},{id:"empty",name:"空环境"}]}/>}</div></ZCodeIntlProvider>);
 `,
  );
  await writeFile(
    join(temp, "preload.cjs"),
    `const {contextBridge,ipcRenderer}=require("electron");contextBridge.exposeInMainWorld("rexyn",{request:q=>ipcRenderer.invoke("test",q)})`,
  );
  await writeFile(
    join(temp, "main.cjs"),
    `const {BrowserWindow,ipcMain,app}=require("electron");
app.setPath("userData",__dirname+"/profile");
ipcMain.handle("test",async(_,q)=>{if(q.path==="/local/kubeconfig/status")return {status:200,body:'{"default_active":false,"tunnel_active":false}'};if(!q.path.startsWith("/api/v2/"))throw Error("scope");
const r=await fetch(process.env.REXYN_FIXTURE_ORIGIN+q.path,{method:q.method,headers:{"X-Rexyn-Access":process.env.REXYN_FIXTURE_KEY,"Content-Type":"application/json"},body:q.body&&JSON.stringify(q.body)});return {status:r.status,body:await r.text()}});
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
    await page.screenshot({
      scale: "css",
      path: join(dir, id + ".png"),
      animations: "disabled",
      fullPage: true,
    });
  };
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
  await click("人工接管");
  await click("确认接管");
  await page.getByRole("button", { name: "交还控制" }).waitFor();
  await shot("UI10-human");
  await click("交还控制");
  await click("确认");
  await click("核对差异");
  await click("确认");
  await page.getByRole("button", { name: "采纳当前版本" }).waitFor();
  await shot("UI10-reconcile");
  await click("采纳当前版本");
  await click("确认");
  await page.getByRole("button", { name: "人工接管" }).waitFor();
  await shot("UI10-managed");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.setViewportSize({ width: 580, height: 880 });
  await shot("UI04-compact-dark");
  await click("结束连接");
  await shot("UI06-confirm");
  await click("确认结束");
  await click("记录");
  await page.getByText("已关闭", { exact: true }).first().waitFor();
  await shot("UI05-history");
  await click("服务");
  await page.getByText("内部 API", { exact: true }).first().click();
  await click("登记");
  await page.getByLabel("访问用途").selectOption("debug");
  await click("预检");
  await click("提交审批");
  await click("批准并开启");
  await page.getByText("本机联调地址").waitFor();
  await shot("UI09-devproxy");
  await click("结束连接");
  await click("确认结束");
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
  await page.getByText("需网络授权的服务", { exact: true }).first().click();
  await click("登记");
  await click("预检");
  await click("查看网络方案");
  await page.getByText("待审批", { exact: true }).first().waitFor();
  await shot("UI08-network");
  await click("批准网络方案");
  await click("预检");
  await click("提交审批");
  await click("批准并开启");
  await page.getByText("可用", { exact: true }).first().waitFor();
  await shot("UI08-ssh");
  await click("结束连接");
  await click("确认结束");
  await page.getByRole("button", { name: "重试清理" }).waitFor();
  await shot("UI07-cleanup");
  await page.getByText("访问回收待核对", { exact: false }).waitFor();
  await shot("UI07-inbox");
  await click("前往访问页");
  await click("重试清理");
  await click("核对并回收");
  await page.getByRole("button", { name: "重试清理" }).waitFor({ state: "hidden" });
  await shot("UI07-cleared");
  await page.goto(server.resolvedUrls.local[0] + "?workbench");
  await click("关联访问");
  await page.getByRole("button", { name: "访问", exact: true }).waitFor();
  await page.getByRole("heading", { name: "集群 API" }).waitFor();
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
  assert.equal((await invoke("release", { lease_id: cluster.leaseId, scope: "lease" })).closed, true);
  await click("发现服务");
  await page.getByText("本机端口").waitFor({ state: "hidden" });
  await page.getByText("连接中 · 1", { exact: true }).waitFor({ state: "hidden", timeout: 12000 });
  await page.getByRole("button", { name: "开启默认 kubeconfig" }).waitFor();
  await shot("UI05-vault-closed");
  console.log("access renderer OK");
} finally {
  agent?.kill();
  await app?.close();
  await server.close();
  await rm(temp, { recursive: true, force: true });
}
