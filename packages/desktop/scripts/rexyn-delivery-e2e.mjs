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
const root = await mkdtemp(join(tmpdir(), "rexyn-delivery-e2e-"));
await symlink(resolve("node_modules"), join(root, "node_modules"), "dir");
const server = await createServer({
  configFile: false,
  root,
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: { "@": resolve("packages/ui/src") },
    dedupe: ["react", "react-dom"],
  },
  plugins: [tailwind()],
  server: {
    host: "127.0.0.1",
    hmr: false,
    watch: null,
    fs: { allow: [root, process.cwd()] },
  },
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
 import {ZCodeIntlProvider} from "@/i18n/IntlProvider";
 import {RexynWorkbenchPage} from "@/rexyn/workbench/RexynWorkbenchPage";
 import {RexynPurchaseApproval} from "@/rexyn/RexynPurchaseApproval";
 import {RexynDeliveryInbox} from "@/rexyn/delivery/RexynDeliveryInbox";
 import {REXYN_KKREPO_DEPLOY_VIBE_PROMPT} from "@/rexyn/creationPrompt";
 const root=createRoot(document.getElementById("root"));
 const scope={projectId:"project-a",environmentId:"env-a",sourceDeploymentId:"source-a"};
 const intent={...scope,projectName:"Package Hub",stageName:"dev",application:"kkrepo",vendor:"Example Cloud",region:"example-region",identityId:"example:deploy",mode:"all",ttl:900,manifestHash:"72fa036d00be".repeat(5),imageHash:"43f2eeed".repeat(8),image:"kkrepo-image-amd64.tar",storage:{bucket:"artifacts-77-example",prefix:"artifacts/",role:"runtime-example"},compute:{zone:"zone-a",user:"ubuntu",network:"vpc-example",subnetCidr:"10.44.2.0/24",sshCidr:"192.0.2.3/32",hourlyLimitCents:100,diskGB:50,bandwidthMbps:5,imageId:"img-test"}};
 const stages={install:["offers","network","purchase","ssh_login","install","receipt"],initialize:["verify_installation","storage_grant","storage_bucket","storage_runtime","storage_probe","repositories","reader","pull_verify","publish"],access:["access_identity","access_binding","access_lease"]};
 window.scenario="empty";window.decisions=[];window.proposals=[];window.vibe="";window.openings=0;window.promptText=REXYN_KKREPO_DEPLOY_VIBE_PROMPT;
 function makeView(){
  const state=window.scenario;
  const current=state==="blocked"?"storage_grant":"repositories";
  let pending=false;
  const tasks=Object.entries(stages).flatMap(([phase,keys])=>keys.map(key=>{
   const active=key===current;
   if(active)pending=true;
   return {key,phase,state:state==="complete"?"complete":state==="review"?"pending":active?state:pending?"pending":"complete"};
  }));
  const facts={verified:state==="complete"?23:state==="blocked"?0:15,total:23,machineId:"vm-example",installationId:"dep-demo",checks:state==="complete"?["docker","helm","raw"]:[],...(state==="complete"?{localPort:18362,entryId:"entry-1",leaseId:"lease-1",serviceId:"service-1",leaseExpiresAt:"2099-01-02T04:00:00Z"}:{})};
  return {job:{id:"job-1",version:4,digest:"snapshot1",intent,tasks,state,current:state==="complete"||state==="review"?"":current,code:state==="blocked"?"storage_grant_authorization":"",facts:state==="review"?{}:facts,updatedAt:"2026-12-14T00:24:00Z"},providerPlan:{resources:{Group:"sg-example",Key:"key-example",Machine:"vm-example"},storage:{managementPolicy:"control-example",workloadPolicy:"read-write-example",managementDocument:"approved control",workloadDocument:"approved objects",trust:"trusted service"}}};
 }
 const reply=(data,status=200)=>({body:JSON.stringify(data),status});
 window.rexyn={request:async q=>{
  if(q.path==="/api/cloud/compute/approve")return reply({requests:window.fees?[window.fees]:[]});
  if(q.path==="/api/cloud/compute/approve/decide"){window.paymentDecision=q.body;window.fees=null;return reply({})}
  if(q.path==="/api/projects")return reply({projects:[{id:scope.sourceDeploymentId,name:"Package Hub",provider:"example",status:"DRAFT",environment:"dev"}],applications:[],workspaceComputeCounts:{[scope.sourceDeploymentId]:1}});
  if(q.path==="/api/v2/projects")return reply({projects:[{id:scope.projectId,kind:"standard",name:"Package Hub",template:"kkrepo",visibility:"private",createdAt:"2026-12-13T08:00:00Z"}]});
  if(q.path==="/api/v2/projects/project-a")return reply({environments:[{id:scope.environmentId,projectId:scope.projectId,name:"dev",provider:"Example Cloud",region:"example-region"}]});
  if(q.path==="/api/v2/workspace/scopes")return reply({scopes:[{workspace:{...scope,deploymentId:scope.sourceDeploymentId}}]});
  if(q.path==="/api/v2/access/workspace/deliveries/decide"){
    window.decisions.push(q.body);
    if(window.stale)return reply({error:{code:"delivery_stale",message:"交付范围已变化",details:"private-marker"}},409);
    window.scenario=q.body.action==="approve"?"running":q.body.action==="pause"?"blocked":"empty";
    return reply({job:makeView().job});
  }
  if(q.path.startsWith("/api/v2/access/workspace/deliveries")){
    if(q.method==="POST"){window.proposals.push(q.body);window.scenario="review";return reply(makeView(),202)}
    if(window.scenario==="error")return reply({error:{message:"交付服务不可用",details:"private-marker"}},503);
    return reply({deliveries:window.scenario==="empty"||q.path.includes("active=1")&&window.scenario!=="review"?[]:[makeView()]});
  }
  return reply({});
 }};
 window.showPanel=async(locale="zh-CN")=>{
   root.render(<ZCodeIntlProvider key={locale} initialLocale={locale}>
    <main className="min-h-screen bg-background text-foreground p-4">
     <RexynDeliveryInbox/>
     <RexynWorkbenchPage onOpenDevices={()=>{}} onOpenVault={()=>window.openings++} onCreateDeployment={()=>{}} onStartVibe={prompt=>window.vibe=prompt}/>
    </main></ZCodeIntlProvider>);
 };
 window.showFees=()=>{
  const details=[["部署项目","project-example-1234567890abcdef1234567890abcdef"],["环境","dev"],["云身份","example:deploy"],["地域","example-region"],["可用区","zone-a"],["规格","Standard 2C4G"],["镜像","Ubuntu Server LTS"],["计费","按量计费"],["数量","1 台"],["系统盘","50 GB"],["公网带宽","5 Mbps"],["公网地址","true"],["网络","vpc-example"],["子网","subnet-example"],["安全组","[group-example]"],["公钥","[key-example]"],["登录用户","ubuntu"]];
  window.fees={id:"example-fee",plan_id:"plan-example",vendor_id:"Example Cloud",cost_cents:22630,projection_hours:730,currency:"CNY",expires_at:new Date(Date.now()+900000).toISOString(),details:details.map(([label,value])=>({label,value}))};
  root.render(<ZCodeIntlProvider initialLocale="zh-CN"><RexynPurchaseApproval/></ZCodeIntlProvider>);
 };
 window.showSidebar=async()=>{
  const {RexynProjectSections}=await import("@/rexyn/RexynProjectSections");
  const {TooltipProvider}=await import("@/components/ui/tooltip");
  const {useDeploymentProjects}=await import("@/rexyn/useDeploymentProjects");
  function Sidebar(){
   const state=useDeploymentProjects();
   return <RexynProjectSections {...state} tasks={[]} onReload={state.reload} onCreateProject={()=>{}} refreshTasks={async()=>{}}/>;
  }
  root.render(<ZCodeIntlProvider initialLocale="zh-CN"><TooltipProvider><div className="p-6 max-w-sm bg-background text-foreground"><Sidebar/></div></TooltipProvider></ZCodeIntlProvider>);
 };
 window.showPanel();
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
    });
  };
  try {
    await page
      .getByRole("button", { name: /Package Hub/ })
      .first()
      .click();
    const nav = page.getByRole("navigation", { name: "项目视图" });
    await nav.getByRole("button", { name: "交付", exact: true }).click();
    await wait("一键交付");
    await shot("D01-empty");
    await button("一键交付").click();
    await page.waitForFunction(
      () => window.vibe.includes("rexyn_delivery_start") && window.vibe.includes("project-a"),
    );
    assert(
      await page.evaluate(
        () =>
          window.promptText.includes("rexyn_delivery_preflight") &&
          window.promptText.includes("delivery_id") &&
          window.promptText.includes("rexyn_delivery_start") &&
          window.promptText.includes("rexyn_delivery_status") &&
          window.promptText.includes("all"),
      ),
    );
    await button("单独初始化").click();
    await wait("确认交付范围");
    assert.equal(await page.evaluate(() => window.proposals[0].mode), "initialize");
    await shot("D02-scope");
    await button("稍后处理").click();
    assert.equal(await page.evaluate(() => window.decisions.length), 0);
    await button("核对范围").click();
    await page.evaluate(() => (window.stale = true));
    await button("授权并继续").click();
    await page
      .getByText(/交付范围已变化/)
      .first()
      .waitFor();
    await shot("D03-stale");
    await page.evaluate(() => (window.stale = false));
    await button("授权并继续").click();
    assert(
      await page.evaluate(() =>
        window.decisions.every(
          (x) =>
            x.confirm &&
            x.digest === "snapshot1" &&
            x.version === 4 &&
            x.projectId === "project-a" &&
            x.environmentId === "env-a",
        ),
      ),
    );
    await wait("暂停任务");
    await shot("D04-progress");
    await button("暂停任务").click();
    await wait("核对后继续");
    await shot("D05-blocked");
    await button("核对后继续").click();
    await wait("确认交付范围");
    await button("拒绝").click();
    await page.waitForFunction(() => window.scenario === "empty");
    await button("单独配置访问").click();
    await wait("确认交付范围");
    assert.equal(await page.evaluate(() => window.proposals.at(-1).mode), "access");
    await button("拒绝").click();
    await page.evaluate(() => (window.scenario = "complete"));
    await wait("查看受管访问");
    await shot("D06-complete");
    await page.evaluate(() => (document.documentElement.className = "light theme-zai-light"));
    await page.setViewportSize({ width: 420, height: 800 });
    await shot("D07-narrow");
    await button("查看受管访问").click();
    assert.equal(
      await nav.getByRole("button", { name: "访问", exact: true }).getAttribute("aria-pressed"),
      "true",
    );
    await page.evaluate(() => window.showPanel("en-US"));
    await page
      .getByRole("button", { name: /Package Hub/ })
      .first()
      .click();
    await nav.getByRole("button", { name: "Delivery", exact: true }).click();
    await wait("View managed access");
    await shot("D08-en");
    await page.evaluate(() => (window.scenario = "error"));
    await page
      .getByText(/交付服务不可用/)
      .first()
      .waitFor();
    await shot("D09-error");
    await page.evaluate(() => window.showSidebar());
    await page
      .getByText(/已关联主机.*1/)
      .first()
      .waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(), /待添加计算资源/);
    await shot("D10-linked");
    await page.setViewportSize({ width: 420, height: 590 });
    await page.evaluate(() => window.showFees());
    await wait("批准并购买");
    await wait("730 小时估算");
    await wait("约 0.3100 CNY/小时 · 公网流量另计");
    const approval = page.getByTestId("rexyn-purchase-approval");
    await approval.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((a) => a.finished));
    });
    const fit = () =>
      approval.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          el.getBoundingClientRect().top >= 0 &&
          el.getBoundingClientRect().bottom <= innerHeight &&
          Array.from(el.querySelectorAll("button")).every(
            (btn) => btn.getBoundingClientRect().bottom <= innerHeight,
          ),
      );
    assert(await fit(), "fee decision outside small window");
    await shot("D11-fee");
    await text("ubuntu").scrollIntoViewIfNeeded();
    assert(await fit(), "fee decision hidden after scrolling");
    await shot("D12-fee-tail");
    await button("拒绝").click();
    await page.waitForFunction(
      () =>
        window.paymentDecision?.approved === false &&
        window.paymentDecision.request_id === "example-fee",
    );
    assert.deepEqual(errors, []);
    console.log(
      "delivery template, approval, stale, pause, resume, decline, scopes, access and responsive locales OK",
    );
  } catch (error) {
    console.error((await page.locator("body").innerText()).slice(-740));
    throw error;
  }
} finally {
  await app?.close();
  await server.close();
  await rm(root, { recursive: true, force: true });
}
