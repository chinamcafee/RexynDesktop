// 隔离 Electron 窗口。使用真实组件与合成 IPC 回包，不读取用户数据或连接 SSH。
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron } from "playwright-core";
import { createServer } from "vite";
import tailwind from "@tailwindcss/vite";

const require = createRequire(import.meta.url);
const out = resolve(process.env.REXYN_UI_LOG || ".");
assert(out.includes("/uiLog/"));
await mkdir(out, { recursive: true });
const root = await mkdtemp(join(tmpdir(), "rexyn-machine-e2e-"));
await symlink(resolve("node_modules"), join(root, "node_modules"), "dir");
const server = await createServer({
  configFile: false,
  root,
  esbuild: { jsx: "automatic" },
  resolve: { alias: { "@": resolve("packages/ui/src") }, dedupe: ["react", "react-dom"] },
  plugins: [tailwind()],
  server: { host: "127.0.0.1", hmr: false, watch: null, fs: { allow: [root, process.cwd()] } },
});
let app;
try {
  await writeFile(
    join(root, "index.html"),
    '<html lang="zh-CN" class="dark theme-zai-dark"><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>',
  );
  await writeFile(
    join(root, "main.cjs"),
    `
 const {app,BrowserWindow}=require("electron");
 app.setPath("userData",__dirname+"/profile");
 app.whenReady().then(()=>{const w=new BrowserWindow({show:false,width:1090,height:800});w.loadURL(process.env.TEST_URL)});
 `,
  );
  await writeFile(
    join(root, "entry.tsx"),
    `
 import "@/styles.css";
 import {createRoot} from "react-dom/client";
 import {RexynMachinesPanel} from "@/rexyn/RexynMachinesPanel";
 import {ZCodeIntlProvider} from "@/i18n/IntlProvider";
 const root=createRoot(document.getElementById("root"));
 const live={id:"active",host:"192.0.2.10",user:"tester",port:22,name:"应用节点",auth_kind:"KEY",source:"PURCHASED",vendor_id:"cloud-a",region:"test-1",instance_id:"vm-current",status:"REACHABLE",last_probe_at:new Date().toISOString(),facts:{cpu:"2",mem_mb:"4096",os:"Ubuntu"}};
 const old={...live,id:"orphan",host:"192.0.2.11",name:"旧节点",instance_id:"vm-orphan"};
 const manual={...live,id:"manual",name:"自管主机",host:"192.0.2.20",vendor_id:undefined,source:"MANUAL",instance_id:undefined,last_probe_at:"2020-01-01T00:00:00Z"};
 const second={...live,id:"second",name:"服务节点",vendor_id:"cloud-b",instance_id:"vm-other",host:"192.0.2.30",status:"READY"};
 const reply=(value,status=200)=>({status,body:JSON.stringify(value)});
 window.scenario="standard";
 window.probes=0;
 window.reads=0;
 window.rexyn={request:async q=>{
  if(q.path.startsWith("/api/machines?")||q.path==="/api/machines"){
   window.reads++;
   if(window.scenario==="broken")return reply({error:{code:"bridge_offline",message:"读取失败",nextStep:"稍后重试"}},503);
   if(window.scenario==="changed")return reply({machines:[live,old],cloud_checks:{active:{state:"inactive"},orphan:{state:"address_changed"}}});
   if(window.scenario==="empty")return reply({machines:[]});
   const mixed=window.scenario==="mixed";
   return reply({machines:mixed?[live,old,manual,second]:[live,old],cloud_checks:window.scenario==="legacy"?undefined:{active:{state:"matched"},orphan:{state:mixed?"unknown":"missing",reason:mixed?"identity":undefined},second:{state:"matched"}}});
  }
  if(q.path==="/api/machines/probe"&&q.method==="POST"){
   if(q.body.id!=="active") throw Error("unexpected SSH target");
   window.probes++;
   if(window.scenario==="invalid")return reply({error:{reason:{private:"private-marker"},next_step:{}},readiness:{target_id:"other",checks:[{detail:"private-marker"}]}},502);
   if(window.scenario==="interrupted")return {status:0,body:"",error:"Request was aborted"};
   if(window.scenario==="sensitive")return reply({error:{reason:"/Users/private-marker/key",next_step:"检查密钥"},readiness:{target_id:live.id,ok:false,checks:[{name:"ssh",status:"FAIL",detail:"token=private-marker"}]}},502);
   if(window.scenario==="gone"){
    window.scenario="changed";
    return reply({error:{reason:"目标已变化，未发起 SSH"},readiness:{target_id:live.id,ok:false,checks:[{name:"inventory",status:"FAIL",detail:"实例未运行"}]}},403);
   }
   if(window.probes===1){
    await new Promise(r=>window.finishProbe=r);
    live.status="UNREACHABLE";
    live.last_probe_at=new Date().toISOString();
    return reply({readiness:{ok:false,target_id:live.id,checks:[{name:"ssh",status:"FAIL",detail:"SSH 连接超时",next_step:"检查出口地址和入站权限"}]},error:{code:"PROVIDER_ERROR",reason:"SSH 连接超时",next_step:"检查出口地址和入站权限",details:{key:"private-marker"}}},502);
   }
   live.status="REACHABLE";live.last_probe_at=new Date().toISOString();
   return reply({readiness:{ok:true,target_id:live.id,checks:[{name:"ssh",status:"PASS",detail:"SSH 已连接"},{name:"sudo",status:"WARN",detail:"sudo -n no"}]}});
  }
  if(q.path==="/api/cloud/vendors")return reply({vendors:[{vendor_id:"test",display_name:"测试云",status:"READY",capabilities:[],descriptor:{console:{},billing:{},regions:["lab"]}}]});
  if(q.path==="/api/cloud/vendors/test/identities")return reply({identities:["one","two"].map(key=>({identity:{id:"test:"+key,name:key,kind:"role"},grants:[],capabilities:[]}))});
  if(q.path==="/api/cloud/console/tasks")return reply({tasks:[]});
  if(q.path.startsWith("/api/cloud/regions?"))return reply({regions:[{id:"lab",label:"测试区"}]});
  if(q.path.startsWith("/api/cloud/instances?")){
    const id=new URL(q.path,location.origin).searchParams.get("identity_id");
    if(id==="test:one")await new Promise(r=>window.finishFirst=r);
    return reply({instances:[{id:"vm-"+id,name:"节点-"+id,status:"RUNNING",region:"lab",public_ip:"192.0.2.42"}]});
  }
  if(q.path==="/api/cloud/instances/adopt"){window.adopted=q.body;return reply({machines:[{}]})}
  if(q.path==="/api/v2/projects")return reply({projects:window.scenario==="project"?[{id:"demo",name:"验收项目",kind:"standard",createdAt:new Date().toISOString()}]:[]});
  if(q.path==="/api/v2/projects/demo")return reply({environments:[]});
  if(q.path.startsWith("/api/v2/"))return reply({});
  throw Error("unexpected route");
 }};
 const wrap=child=><ZCodeIntlProvider initialLocale="zh-CN"><div className="min-h-screen p-4 bg-background text-foreground">{child}</div></ZCodeIntlProvider>;
 window.showCloud=async()=>{
  const {RexynCloudPanel}=await import("@/rexyn/RexynCloudPanel");
  root.render(wrap(<RexynCloudPanel/>));
 };
 window.workbench=async mode=>{
  const {RexynWorkbenchPage}=await import("@/rexyn/workbench/RexynWorkbenchPage");
  window.scenario=mode;
  root.render(wrap(<RexynWorkbenchPage key={mode} onOpenCapabilities={()=>{}} onOpenVault={()=>{}}/>));
 };
 root.render(wrap(<RexynMachinesPanel/>));
 `,
  );
  await server.listen();
  app = await _electron.launch({
    executablePath: require("electron"),
    args: [join(root, "main.cjs")],
    env: { ...process.env, TEST_URL: server.resolvedUrls.local[0] },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(11000);
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  const text = (name) => page.getByText(name, { exact: true }).first();
  const button = (name) => page.getByRole("button", { name, exact: true }).first();
  const wait = async (name) => text(name).waitFor({ state: "visible" });
  const shot = async (name) => {
    await page.evaluate(() => {
      for (const el of [document.documentElement, document.body, document.getElementById("root")]) {
        el.style.height = "auto";
        el.style.overflow = "visible";
      }
    });
    await page.evaluate(() => document.fonts.ready);
    assert(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth + 1),
      "horizontal overflow " + name,
    );
    assert(
      !/\[object Object\]|private-marker|undefined/.test(await page.locator("body").innerText()),
    );
    await page.screenshot({
      path: join(out, name + ".png"),
      animations: "disabled",
      fullPage: true,
      scale: "css",
    });
  };
  const refresh = async (scenario) => {
    await page.evaluate((mode) => {
      window.scenario = mode;
    }, scenario);
    await button("刷新").click();
    await button("刷新").waitFor();
  };
  await wait("应用节点");
  await wait("1/1");
  assert.equal(await page.getByText("旧节点", { exact: true }).count(), 0);
  await shot("UI01-current");
  await page.getByRole("button", { name: /待核对/ }).click();
  await page
    .getByRole("article", { name: "旧节点" })
    .getByText("云端未找到", { exact: true })
    .waitFor();
  assert.equal(await page.getByRole("button", { name: "探活", exact: true }).count(), 1);
  await shot("UI02-missing");
  await page.getByRole("button", { name: /待核对/ }).click();
  await button("探活").press("Enter");
  await page.waitForFunction(() => !!window.finishProbe);
  await button("探活中…").waitFor();
  assert(await button("探活中…").isDisabled());
  await shot("UI03-running");
  await page.evaluate(() => window.finishProbe());
  await wait("SSH 不可达");
  await wait("0/1");
  assert.equal(await page.evaluate(() => window.probes), 1);
  assert((await page.evaluate(() => window.reads)) >= 2);
  assert.match(await page.getByRole("alert").first().innerText(), /SSH 连接超时/);
  assert.match(await page.locator("body").innerText(), /检查出口地址和入站权限/);
  await shot("UI04-failure");
  await button("探活").click();
  await wait("1/1");
  await page
    .getByRole("article", { name: "应用节点" })
    .getByText("SSH 可达", { exact: true })
    .waitFor();
  await page
    .getByText(/检查项/)
    .first()
    .click();
  await wait("sudo -n no");
  await shot("UI05-retry");
  await page.evaluate(() => {
    document.documentElement.className = "theme-zai-light";
  });
  await refresh("mixed");
  await wait("2/3");
  await wait("待探活");
  for (const label of ["自管主机", "服务节点", "应用节点"])
    assert.equal(await page.getByText(label, { exact: true }).count(), 1);
  await page.getByRole("button", { name: /待核对/ }).click();
  await page
    .getByRole("article", { name: "旧节点" })
    .getByText("身份待核对", { exact: true })
    .waitFor();
  await shot("UI06-groups");
  await page.setViewportSize({ width: 390, height: 820 });
  await shot("UI07-narrow");
  await refresh("invalid");
  await button("探活").click();
  await page.getByRole("alert").first().waitFor();
  await shot("UI08-malformed");
  await refresh("interrupted");
  await button("探活").click();
  await page.getByRole("alert").first().waitFor();
  assert.equal(await page.locator("article").getByText("SSH 可达", { exact: true }).count(), 0);
  await shot("UI09-interrupted");
  await refresh("sensitive");
  await button("探活").click();
  await page.getByRole("alert").first().waitFor();
  await page
    .getByText(/检查项/)
    .first()
    .click();
  assert.match(await page.getByRole("alert").first().innerText(), /已隐藏/);
  await shot("UI14-redaction");
  await refresh("gone");
  await button("探活").click();
  await wait("目标已变化，未发起 SSH");
  assert.equal(await page.getByRole("button", { name: "探活", exact: true }).count(), 0);
  await shot("UI15-changed");
  await refresh("broken");
  await page
    .getByText(/稍后重试/)
    .first()
    .waitFor();
  assert.equal(await page.locator("article").getByText("SSH 可达", { exact: true }).count(), 0);
  await shot("UI10-refresh-failed");
  await refresh("legacy");
  await page.getByRole("button", { name: /待核对/ }).waitFor();
  assert.equal(await page.getByRole("button", { name: "探活", exact: true }).count(), 0);
  await refresh("empty");
  await wait("还没有登记的机器");
  await shot("UI11-empty");
  await page.setViewportSize({ width: 1120, height: 840 });
  await page.evaluate(() => window.workbench("empty"));
  await page.getByText(/项目详情的「访问」/).waitFor();
  await shot("UI12-project-empty");
  await page.evaluate(() => window.workbench("project"));
  await page.getByRole("button", { name: /验收项目/ }).click();
  const nav = page.getByRole("navigation", { name: "项目视图" });
  assert.deepEqual(await nav.getByRole("button").allTextContents(), [
    "仪表盘",
    "资源",
    "访问",
    "运维",
    "团队",
    "中继",
  ]);
  await nav.getByRole("button", { name: "访问", exact: true }).click();
  await wait("当前项目暂无可用环境");
  await shot("UI13-access-location");
  await page.evaluate(() => window.showCloud());
  await wait("one");
  await button("读取实例").click();
  await page.waitForFunction(() => !!window.finishFirst);
  await button("选择子身份").click();
  await page.getByRole("menuitem", { name: "two" }).click();
  await button("读取实例").click();
  await page.getByRole("button", { name: /节点-test:two/ }).click();
  await page.evaluate(() => window.finishFirst());
  await page.getByRole("button", { name: /登记选中的 1 台/ }).click();
  const selected = await page.evaluate(() => window.adopted);
  assert.deepEqual(selected.instance_ids, ["vm-test:two"]);
  assert.equal(selected.identity_id, "test:two");
  assert.equal(await page.getByText("节点-test:one").count(), 0);
  await shot("UI16-identity");
  assert.deepEqual(errors, []);
  console.log(
    "machine pool, structured errors, guarded targets, recovery and access navigation passed",
  );
} finally {
  await app?.close();
  await server.close();
  await rm(root, { recursive: true, force: true });
}
