// 隔离 Electron 窗口。使用真实组件与合成 IPC 回包，不读取用户数据或连接 SSH。
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { verifyRetirement } from "./rexyn-retirement-checks.mjs";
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
 import { applyBrowserUseSidePaneVisibilityEvent as reveal, openOrActivateBrowserSidePaneByUrl as showConsole } from "@/lib/workspaceSidePane";
 window.checkTabs=()=>{
    const scope={workspaceKey:"w",ownerTaskId:"s"};
    const owned={workspaceKey:"w",sessionId:"s",tabOrigin:"user",tabId:"browser:policy",browserId:"engine",browserGeneration:8};
    const base={tabs:[
      {id:"browser:policy",type:"browser",initialUrl:"https://console.invalid/role",...scope},
      {id:"browser:overview",type:"browser",initialUrl:"https://console.invalid/",...scope},
      {id:"browser-use:agent",tabId:"agent",type:"browser-use",sessionId:"s",workspaceKey:"w",browserId:"engine",browserGeneration:8},
    ],activeTabId:"browser:overview"};
    const pick=(over,other={})=>reveal(base,{...owned,...over},{...scope,...other}).state.activeTabId;
    const activations=[pick({}),pick({sessionId:"foreign"}),pick({remoteSessionId:"r"}),pick({workspaceKey:"other"}),pick({tabId:"closed"}),pick({},{ownerTaskId:"foreign"}),
          pick({tabOrigin:"agent",tabId:"agent",browserGeneration:7}),pick({tabOrigin:"agent",tabId:"agent"})];
    const view=showConsole(base,{...scope,initialUrl:"https://console.invalid/",managedTabId:"browser:policy"});
    return [activations,view.activeTabId,view.tabs.length];
 };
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
 window.detachedRequests=[];
 window.rexyn={request:async q=>{
  if(q.path.startsWith("/api/v2/access/workspace/finish")){
   const f=window.localEvidence;
   if(q.method==="POST"){
    const b=q.body;
    if(b.session!==f.session||b.deploymentId!==f.deploymentId||b.digest!==f.digest||b.confirm!==true||b.confirmName!=="演练部署"||b.workspacePath)throw Error("foreign target");
    window.finishCalls.push(b.action+"."+b.mode);
    if(b.action==="report"&&window.dropFinish){window.dropFinish=false;return reply({error:{message:"模拟回执丢失"}},503)}
    if(b.action==="begin"){f.proof=b.proof;f.mode=b.mode;f.operationId="operation-"+b.mode;f.state="submitted";f.expiresAt=new Date(Date.now()+300000).toISOString()}
    else if(b.action==="report"&&b.operationId===f.operationId&&b.mode===f.mode&&!b.lastInWorkspace)f.state=b.outcome;
    else throw Error("wrong action");
    f.version++;f.digest="ticket"+f.version;
   }
   return reply(f)
  }
  if(q.path.split("?")[0]==="/api/v2/access/workspace/inbox"){
    if(window.inboxWatch){
      const x=window.inboxWatch;
      const cursor=new URL(q.path,"http://localhost").searchParams.get("after");
      if(cursor===x.cursor)await new Promise(r=>x.waiting.push(r));
      if(x.fail)return reply({error:{message:"模拟连接中断"}},503);
      return reply({items:x.rows,cursor:x.cursor,activity:x.activity||[]});
    }
    if(window.inboxLate){const old=window.inboxItems;await new Promise(r=>window.respondInbox=r);return reply({items:old})}
    return reply({items:window.inboxItems||[]})
  }
  if(window.scenario==="remove"){
   const project={id:"original",application_id:"sample",name:"示例服务",provider:"cloud-a",status:"DRAFT",environment:"dev"};
   const record={deploymentId:project.id,projectId:"scope-a",environmentId:"env-a",name:project.name,provider:project.provider,environment:project.environment,linked:true,revision:"version-2"};
   if(q.path==="/api/projects")return reply({retirementStates:window.projectRetirement?{original:window.projectRetirement}:{},projects:window.removed?[]:[project],applications:[{id:"sample",name:project.name}]});
   if(q.path==="/api/v2/access/workspace/deployments"){
    if(window.readConflict)return reply({error:{message:"工作台暂时不可读",nextStep:"请重新核对",details:"private-marker"}},503);
    if(window.legacy)return reply({deployments:[{...record,linked:false,projectId:"",environmentId:""}]});
    return reply({deployments:[{...record,deploymentId:"same-name",projectId:"wrong"},record]});
   }
   if(q.path==="/api/v2/access/workspace/orders/reconcile"){
     if(q.body.deploymentId!==record.deploymentId||q.body.projectId!==record.projectId||q.body.environmentId!==record.environmentId)throw Error("wrong order");
     return reply({checks:{"plan-demo":"order_partial"},cloudWrite:false});
   }
   if(q.path.startsWith("/api/v2/access/workspace/authority")){
     if(q.method==="GET")return reply({supported:true,items:window.grant?[window.grant]:[]});
     if(q.body.deploymentId!=="original"||q.body.projectId!=="scope-a"||q.body.job!==window.grant?.job)throw new Error("grant scope");
     window.grantCommand=q.body;
     return reply({...window.grant,state:"queued"});
   }
   if(q.path.startsWith("/api/v2/access/workspace/retirements")){
    const scope={deploymentId:record.deploymentId,projectId:record.projectId,environmentId:record.environmentId};
    const live=window.retirement;
    if(q.method==="GET"){
     for(const [key,id] of Object.entries(scope))if(new URL(q.path,location.origin).searchParams.get(key)!==id)throw Error("scope");
     return reply(live||{state:"idle"});
    }
    for(const [key,id] of Object.entries(scope))if(q.body[key]!==id)throw Error("scope");
    window.retireWrites.push(q.body);
    if(q.body.recheck){
      const r=q.body.recheck;
      if(!live||live.state!=="review"||r.id!==live.id||r.digest!==live.digest||live.version!==r.version||live.mode!==q.body.mode||Boolean(live.batch)!==Boolean(q.body.batch))throw Error("wrong refresh target");
      if(window.conflictPage){
        window.conflictPage=false;
        window.retirement={...live,id:"retire-new",version:1,digest:"new-proof",actions:[{kind:"workspace",id:"original",effect:"retain",state:"pending"}]};
        return reply(window.retirement,202);
      }
    }
    if(q.path.endsWith("/decide")){
     if(!live||q.body.id!==live.id||q.body.digest!==live.digest||q.body.version!==live.version||q.body.confirmName!==project.name||q.body.confirm!==true||q.body.destroy!==live.cloudWrite)throw Error("wrong decision");
     if(window.conflictPage)return reply({error:{code:"retirement_inventory_changed",message:"本机登记、工作目录或待回收项已变化"}},409);
     if(q.body.action==="pause"){
       if(!live.canPause||q.body.destroy)throw Error("unexpected pause");
       window.retirement={...live,id:"retire-after-pause",digest:"new-review-only",canApprove:true,canPause:false,blockers:[],actions:[{kind:"order_approval",id:"card-1",effect:"close",state:"pending"}]};
       return reply(window.retirement,202);
     }
     if(q.body.action==="reject"){window.retirement=null;return reply({...live,state:"rejected"})}
     if(q.body.action!==(live.state==="blocked"?"resume":"approve"))throw Error("unexpected action");
     live.version++;live.state="running";live.code="";live.completed=2;live.actions.forEach((item,i)=>item.state=i<2?"done":"pending");
     if(window.lostReceipt){
       window.lostReceipt=false;
       return reply({error:{code:"transport",message:"连接中断"}},503);
     }
     return reply(live,202);
    }
    const mode=q.body.mode,cloud=mode==="destroy";
    if(window.scopeDrift)return reply({...scope,projectId:"sibling",id:"foreign",state:"review"});
    const existing=!cloud&&window.stillPresent;
    const actions=[
     ["sessions","sample","retain"],["access","dev","close"],["service","artifact-source","unpublish"],
     ["compute","vm-01",cloud?"release":"verify_absent",existing?"cloud_still_present":cloud?"":"already_absent"],
     ["network","network-shared","retain","existing_or_unproven"],["bucket","store-private","retain","persistent_data"],
     ["ledger","order-01","settle"],["credential","key-01","remove"],["machine","node-01","remove"],["workspace","original","remove"],
    ].map(([kind,id,effect,reason])=>({kind,id,effect,reason,state:"pending",...(kind==="compute"?{vendor:"cloud-a",region:"area-one",identityId:"test:ops"}:{})}));
    window.retirement={...scope,id:"retire-10",digest:"hash-10",version:1,state:"review",mode,code:"",actions,
    blockers:existing?["cloud_still_present"]:[],completed:0,cloudWrite:cloud,canRemove:false,expiresAt:new Date(Date.now()+600000).toISOString()};
    return reply(window.retirement,202);
   }
   if(q.method==="DELETE"||q.method==="POST"){
    window.writes.push(q);
    if(q.method==="DELETE"&&window.legacy){window.removed=true;return reply({deleted:true,id:"original"})}
    if(!window.allowRemoval)return reply({error:{code:"workspace_in_use",message:"该环境仍有资源",nextStep:"请核对归属",details:"private-marker"}},409);
    await new Promise(resolve=>window.finishRemoval=resolve);
    window.removed=true;return reply({removed:true,deploymentId:record.deploymentId,projectId:record.projectId,environmentId:record.environmentId,projectRemoved:true});
   }
   throw Error("unexpected cleanup request");
  }
  if (["/api/v2/capabilities","/api/v2/inventory"].some(base=>q.path===base||q.path.startsWith(base+"/")||q.path.startsWith(base+"?")))window.detachedRequests.push(q.path);
  if(window.scenario==="workspace" || window.scenario==="diagnose"){
   const scope={deploymentId:"old",projectId:"p",environmentId:"e"};
   const project={id:"p",name:"示例服务",ownerId:"operator",visibility:"private",kind:"standard",createdAt:"2026-12-01T00:00:00Z"};
   const env={id:"e",name:"staging",profile:"single_linux",projectId:"p"};
   const picked={machineId:"active",identityId:"test:ops",instanceId:"vm-current",region:"test-1",vendor:"cloud-a",host:live.host,port:22};
   if(q.path==="/api/v2/access/workspace/deployments")return reply({deployments:[{...scope,name:project.name,environment:"staging",provider:"cloud-a",revision:"deploy-1",linked:!!window.linked}]});
   if(q.path==="/api/v2/access/workspace/link"){if(q.body.deploymentId!=="old"||q.body.revision!=="deploy-1"||!q.body.confirm)throw Error("bad link");window.linked=true;return reply({workspace:scope})}
   if(q.path==="/api/v2/projects")return reply({projects:window.linked?[project]:[]});
   if(q.path==="/api/v2/projects/p")return reply({project,environments:window.multiple?[env,{...env,id:"other",name:"prod"}]:[env]});
   if(q.path==="/api/v2/workspace/scopes"){
    window.scopesRead=true;
    return reply({scopes:[{workspace:{...scope,projectId:"different",deploymentId:"external"}},{workspace:scope}]});
   }
   if(q.path.startsWith("/api/v2/projects/p/dashboard"))return reply({error:{message:"合成环境暂无指标"}},503);
   if(q.path==="/api/v2/projects/p/capabilities")return reply({project,environments:[env],resources:window.bound?[{id:"res",kind:"compute",provider:"cloud-a",externalId:"vm-current",environmentId:"e",state:"active"}]:null,machines:window.bound?[live]:null,shared:null,summary:{shared:0,monthlyCents:0}});
   if(q.path.startsWith("/api/v2/access/workspace/machines?"))return reply({workspace:scope,machines:[{...picked,state:window.bound?"linked":"eligible",revision:"machine-1"}]});
   if(q.path.startsWith("/api/v2/workspace/orders?"))return reply({orders:[{planId:"plan-a",region:"test-1",identityId:"test:ops",state:"received",instances:["vm-current"]},{planId:"plan-ended",region:"test-1",identityId:"test:ops",state:"released",instances:["vm-retired"]}]});
   if(q.path==="/api/v2/access/workspace/claim"){
    if(!window.linked||!q.body.confirm||q.body.machineId!=="active"||q.body.revision!=="machine-1"||q.body.projectId!=="p"||q.body.environmentId!=="e")throw Error("bad claim");
    if(window.stale){window.stale=false;return reply({error:{code:"target_changed",message:"实例归属已变化"}},409)}
    window.bound=true;return reply({workspace:scope,machine:{...picked,state:"linked",resourceId:"res"}})
   }
   if(q.path.startsWith("/api/v2/workspace/diagnosis?"))return reply({machineId:"active",port:22,claimed:true,code:"ingress_missing",inventory:"matched",ingress:"no_allow",probe:"timeout",summary:"关联安全组未放行登记的 SSH 端口",nextStep:"核对独立到期保障后可预览短时复测"});
   if(q.path.startsWith("/api/v2/access/workspace/recovery/status"))return reply(window.outcome||{state:"none",machineId:"active"});
   if(q.path.endsWith("recovery/preview")){
    if(window.workerMissing)return reply({error:{code:"worker_required",message:"未登记独立到期执行器"}},409);
    return reply({previewId:"pr",machineId:"active",revision:"revision",existing:false,expiresAt:new Date(Date.now()+300000).toISOString(),rule:{...scope,provider:"cloud-a",identity:"test:ops",region:"test-1",instance:"vm-current",group:"sg-sample",networkId:"network",accountId:"account",instanceId:"vm-current",source:"192.0.2.30",targetIp:"192.0.2.10",port:22}});
   }
   if(q.path.endsWith("recovery/decide")){
    if(q.body.previewId!=="pr"||q.body.revision!=="revision"||q.body.machineId!=="active"||q.body.decision!=="approve")throw Error("bad decision");
    window.decisions=(window.decisions||0)+1;
    window.outcome={machineId:"active",operationId:"pr",state:"cleanup_pending",probe:"passed",cleanup:"pending"};
    return reply(window.outcome);
   }
   if(q.path.endsWith("recovery/reconcile")){window.outcome={...window.outcome,state:"complete",cleanup:"released"};return reply(window.outcome)}
  }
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
    return reply({complete:true,identity_id:id,vendor_id:"test",region:"lab",instances:[{id:"vm-"+id,name:"节点-"+id,status:"RUNNING",ssh_user:"demo",region:"lab",public_ip:"192.0.2.42"}]});
  }
  if(q.path==="/api/cloud/instances/adopt"){window.adopted=q.body;return reply({machines:[{}]})}
  if(q.path==="/api/v2/projects")return reply({projects:window.scenario==="project"?[{id:"demo",name:"验收项目",kind:"standard",createdAt:new Date().toISOString()}]:[]});
  if(q.path==="/api/v2/projects/demo")return reply({environments:[]});
  if(q.path.startsWith("/api/v2/"))return reply({});
  throw Error("unexpected route");
 }};
 const wrap=child=><ZCodeIntlProvider key={window.uiLocale||"zh-CN"} initialLocale={window.uiLocale||"zh-CN"}><div className="min-h-screen p-4 bg-background text-foreground">{child}</div></ZCodeIntlProvider>;
 window.showFinish=async(mode)=>{
   const {FinishContent}=await import("@/rexyn/retirement/LocalFinishDialog");
   const id="sess_example",dir="/sample/source";
   const project={id:"original",name:"演练部署",provider:"example",environment:"dev",source_session_id:id,source_workspace_path:dir};
   const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(dir))),v=>v.toString(16).padStart(2,"0")).join("");
   window.localEvidence={deploymentId:"original",projectId:"p",environmentId:"e",workspaceDigest:digest,session:id,retirementId:"retired",digest:"ticket0",version:0,state:"ready",preserveDebugLog:true,cloudWrite:false};
   window.dropFinish=false;window.finishCalls=[];window.localActions=[];window.moved=false;window.purged=false;
   const meta={taskId:id,workspacePath:dir,title:"演练记录",updatedAt:202612,createdAt:202611,traceId:"v1",status:"completed"};
   const pinned={...meta,taskId:"another"};
   const service={
     listActiveTaskIds:async()=>mode==="running"?[id]:[],
     listTasks:async()=>window.moved?[]:[meta],
     listPinnedTasks:async()=>[pinned],
     listArchivedTasks:async()=>window.moved&&!window.purged?[meta]:[],
     listPermanentlyDeletedTaskIds:async()=>window.purged?[id]:[],
     getTaskMeta:async()=>meta,
     archiveTask:async p=>{if(p.taskId!==id||p.workspacePath!==dir||window.moved)throw Error("archive");window.localActions.push("archive");window.moved=true;return meta},
     previewArchivedTaskDeletions:async()=>({results:[{preview:{sessionId:id,revision:"a".repeat(64),sessionIds:mode==="children"?[id,"other"]:[id],deletedFiles:2,retainedArtifacts:[{fileName:"shared"}],incomplete:false}}]}),
     permanentlyDeleteArchivedTask:async p=>{if(p.taskId!==id||p.workspacePath!==dir||!window.moved||window.purged||p.operationId!=="operation-delete"||p.revision!=="a".repeat(64))throw Error("wrong owner");window.localActions.push("delete");window.purged=true;return {sessionId:id,status:"deleted",sessionIds:[id],retainedArtifacts:1}}
   };
   window.uiLocale="zh-CN";
   root.render(wrap(<FinishContent key={mode} project={project} tasks={mode==="remote"?[{...meta,sourceServerId:"remote"}]:[]} service={service} refresh={async()=>{}} close={()=>window.doneFinish=true} remove={()=>window.wantsRemoval=true}/>));
 };
 window.showRemoval=async()=>{
  window.scenario="remove";window.removed=false;window.writes=[];window.confirm=()=>true;
  const {RexynProjectSections}=await import("@/rexyn/RexynProjectSections");
  const {TooltipProvider}=await import("@/components/ui/tooltip");
  const {useDeploymentProjects}=await import("@/rexyn/useDeploymentProjects");
  function Sidebar(){
   const state=useDeploymentProjects();
   return <div className="w-full max-w-xs"><RexynProjectSections {...state} tasks={[]} onReload={state.reload} onCreateProject={()=>{}} refreshTasks={async()=>{}} onDeleted={p=>window.done=p.id}/></div>;
  }
  root.render(wrap(<TooltipProvider><Sidebar/></TooltipProvider>));
 };
 window.showDiagnose=()=>{window.scenario="diagnose";live.project_id="p";live.deployment_id="old";live.environment_id="e";live.status="UNREACHABLE";live.identity_id="test:ops";root.render(wrap(<RexynMachinesPanel/>))};
 window.showCloud=async()=>{
  const {RexynCloudPanel}=await import("@/rexyn/RexynCloudPanel");
  root.render(wrap(<RexynCloudPanel/>));
 };
 window.workbench=async mode=>{
  const {RexynWorkbenchPage}=await import("@/rexyn/workbench/RexynWorkbenchPage");
  window.scenario=mode;
  root.render(wrap(<RexynWorkbenchPage key={mode} onOpenDevices={()=>window.deviceOpens=(window.deviceOpens||0)+1} onOpenVault={()=>{}}
   onStartVibe={(prompt,id)=>window.asked={prompt,id}} onCreateDeployment={()=>window.createCount=(window.createCount||0)+1}/>));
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
  const verifyRemoval = async () => {
    await page.setViewportSize({ width: 1090, height: 800 });
    await page.evaluate(() => (document.documentElement.className = "dark theme-zai-dark"));
    await page.evaluate(() => window.showRemoval());
    const menu = button("部署项目「示例服务」操作");
    const openRemoval = async () => {
      await menu.click();
      await page.getByRole("menuitem", { name: /^删除(部署项目)?$/ }).click();
      await page.locator('[role="dialog"],[role="alert"]').first().waitFor();
      assert.doesNotMatch(await page.locator("body").innerText(), /\[object Object\]/);
    };
    await openRemoval();
    await button("确认删除").waitFor();
    await shot("D01-confirm");
    await button("取消").click();
    assert.deepEqual(await page.evaluate(() => window.writes), []);
    await page.setViewportSize({ width: 390, height: 700 });
    await page.evaluate(() => {
      document.documentElement.className = "light theme-zai-light";
      window.readConflict = true;
    });
    await openRemoval();
    await page.getByText(/工作台暂时不可读/).waitFor();
    assert.deepEqual(await page.evaluate(() => window.writes), []);
    await shot("D02-lookup-failed");
    await page.evaluate(() => (window.readConflict = false));
    await button("重新核对").click();
    await button("确认删除").click();
    await page.getByText(/该环境仍有资源.*请核对归属/).waitFor();
    await shot("D03-conflict");
    const writes = await page.evaluate(() => window.writes);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].method, "POST");
    assert.equal(writes[0].path, "/api/v2/access/workspace/remove");
    assert.deepEqual(writes[0].body, {
      deploymentId: "original",
      projectId: "scope-a",
      environmentId: "env-a",
      revision: "version-2",
      confirmName: "示例服务",
      confirm: true,
    });
    await page.evaluate(() => (window.allowRemoval = true));
    await button("重新核对").click();
    await button("确认删除").click();
    await page.waitForFunction(() => Boolean(window.finishRemoval));
    assert.equal(await button("删除中…").isDisabled(), true);
    await shot("D04-pending");
    await page.evaluate(() => window.finishRemoval());
    await menu.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => window.done), "original");
    assert.equal(await page.evaluate(() => window.writes.length), 2);
    await shot("D05-removed");
    await page.evaluate(() => {
      window.legacy = true;
      return window.showRemoval();
    });
    await openRemoval();
    await page.getByText(/项目凭据/).waitFor();
    await button("确认删除").click();
    await menu.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => window.writes[0].path), "/api/projects?id=original");
    assert.deepEqual(errors, []);
    console.log("deployment removal: cancel, signed scope, error, retry, pending, legacy passed");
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
  const sections = page.getByRole("navigation", { name: "工作台分区" });
  assert.deepEqual(await sections.getByRole("button").allTextContents(), ["项目", "部署", "运维"]);
  const openSection = async (name) => {
    const entry = sections.getByRole("button", { name, exact: true });
    await entry.press("Enter");
    await sections.getByRole("button", { name, exact: true, pressed: true }).waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(), /能力台|独立调用|资源池与未归属|未归属产物/);
  };
  await openSection("部署");
  await page.getByText(/没有待审批事项/).waitFor();
  await shot("UI29-deploys");
  await openSection("运维");
  await button("打开 RexynOps").click();
  assert.equal(await page.evaluate(() => window.deviceOpens), 1);
  await shot("UI30-ops");
  await openSection("项目");
  await page.setViewportSize({ width: 420, height: 820 });
  await page.evaluate(() => (document.documentElement.className = "light theme-zai-light"));
  await shot("UI31-workbench-narrow");
  await page.evaluate(() => (document.documentElement.className = "dark theme-zai-dark"));
  await page.setViewportSize({ width: 1120, height: 840 });
  const createButtons = page.getByRole("button", { name: "新建项目", exact: true });
  assert.equal(await createButtons.count(), 2);
  for (const item of await createButtons.all()) await item.click();
  assert.equal(await page.evaluate(() => window.createCount), 2);
  assert.equal(await page.evaluate(() => window.asked), undefined);
  await shot("UI12-project-empty");
  await page.evaluate(() => window.workbench("project"));
  await page.getByRole("button", { name: /验收项目/ }).click();
  const nav = page.getByRole("navigation", { name: "项目视图" });
  assert.deepEqual(await nav.getByRole("button").allTextContents(), [
    "仪表盘",
    "交付",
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
  await button("选择子身份").waitFor();
  assert(await button("读取实例").isDisabled());
  await button("选择子身份").click();
  await page.getByRole("menuitem", { name: "one" }).click();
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
  await page.evaluate(() => window.workbench("workspace"));
  await button("接入工作台").waitFor();
  await shot("UI17-existing");
  await button("接入工作台").click();
  await button("确认接入").waitFor();
  assert.equal(await page.evaluate(() => Boolean(window.linked)), false);
  await shot("UI18-link-preview");
  await button("确认接入").click();
  await page
    .getByRole("button", { name: /示例服务/ })
    .first()
    .click();
  await nav.getByRole("button", { name: "资源", exact: true }).click();
  await button("关联机器").click();
  await wait("vm-current");
  await page.getByText(/已释放.*vm-retired/).waitFor();
  await shot("UI19-choose");
  await button("核对归属").click();
  await button("确认关联").waitFor();
  await shot("UI20-claim");
  await page.evaluate(() => {
    window.stale = true;
  });
  await button("确认关联").click();
  await page
    .getByText(/实例归属已变化/)
    .first()
    .waitFor();
  await shot("UI21-conflict");
  assert.equal(await page.evaluate(() => Boolean(window.bound)), false);
  await button("重新核对").click();
  await button("核对归属").click();
  await button("确认关联").click();
  await wait("关联访问");
  await shot("UI22-claimed");
  await page.waitForFunction(() => window.scopesRead);
  await button("健康巡检").click();
  const ask = await page.evaluate(() => window.asked);
  assert.equal(ask.id, "old");
  assert.match(ask.prompt, /工作台项目 p，环境 e，部署 old/);
  await page.evaluate(() => {
    window.multiple = true;
    window.asked = null;
    window.scopesRead = false;
  });
  await button("返回").click();
  await page.getByRole("button", { name: /示例服务/ }).first().click();
  await button("健康巡检").click();
  const ambiguous = await page.evaluate(() => window.asked);
  assert.equal(ambiguous.id, undefined);
  assert.match(ambiguous.prompt, /工作台项目 p。先核对部署与环境/);
  assert.equal(await page.evaluate(() => window.scopesRead), false);
  console.log("two creation actions, unique mapping and ambiguous workbench scopes passed");
  await page.evaluate(() => window.showDiagnose());
  await button("诊断").click();
  await wait("关联安全组未放行登记的 SSH 端口");
  await shot("UI23-diagnosis");
  await page.evaluate(() => {
    window.workerMissing = true;
  });
  await button("预览短时复测").click();
  await wait("选择执行器配置");
  await shot("UI24-worker");
  await page.evaluate(() => {
    window.workerMissing = false;
  });
  await button("预览短时复测").click();
  await button("批准并复测").waitFor();
  await shot("UI25-approval");
  await button("批准并复测").click();
  await wait("待核销");
  await shot("UI26-pending");
  await button("核对回收").click();
  await wait("已回收");
  await shot("UI27-recovered");
  assert.equal(await page.evaluate(() => window.decisions), 1);
  await page.setViewportSize({ width: 420, height: 700 });
  await page.evaluate(() => (document.documentElement.className = "light theme-zai-light"));
  await shot("UI28-narrow");
  assert.deepEqual(await page.evaluate(() => window.detachedRequests), []);
  console.log("three workbench sections, device shortcut and no global capability or inventory requests passed");
  assert.deepEqual(errors, []);
  console.log(
    "machine pool, structured errors, guarded targets, recovery and access navigation passed",
  );
  await verifyRemoval();
  const result=await page.evaluate(()=>window.checkTabs());
  assert.deepEqual(result,[["browser:policy",...Array(6).fill("browser:overview"),"browser-use:agent"],"browser:policy",3]);
  console.log("renderer follows claimed tab; stale, foreign, remote and closed tabs ignored");
  await verifyRetirement({ page, button, wait, shot, errors });
  await page.setViewportSize({width:392,height:760});
  await page.evaluate(()=>window.showFinish("remote"));
  await wait("存在其它来源或关联会话，已停止");
  assert.equal(await button("归档原会话").count(),0);
  await page.evaluate(()=>window.showFinish("running"));
  await wait("原会话仍有任务在运行或等待确认");
  assert.deepEqual(await page.evaluate(()=>window.finishCalls),[]);
  await page.evaluate(()=>window.showFinish("active"));
  await wait("原会话 · 已保留");
  await button("保留并关闭").click();
  assert.deepEqual(await page.evaluate(()=>window.localActions),[]);
  const archive=async()=>{
   await button("归档原会话").click();
   assert(await button("归档原会话").isDisabled());
   await page.getByRole("checkbox").check();
   await button("归档原会话").click();
  };
  await page.evaluate(()=>window.showFinish("children"));
  await archive();
  await wait("存在其它来源或关联会话，已停止");
  assert.equal(await button("永久删除原会话").count(),0);
  await page.evaluate(()=>window.showFinish("primary"));
  await wait("原会话 · 已保留");
  await shot("D03-keep");
  await archive();
  await wait("原会话 · 已归档");
  await button("永久删除原会话").click();
  await page.getByRole("checkbox").check();
  await page.getByRole("textbox").fill("另一部署");
  assert(await button("永久删除原会话").isDisabled());
  await page.getByRole("textbox").fill("演练部署");
  await shot("D03-delete");
  await page.evaluate(()=>window.dropFinish=true);
  await button("永久删除原会话").click();
  await button("重新核对").click();
  await button("核对本机回执").click();
  await shot("D03-recover");
  await page.getByRole("checkbox").check();
  await button("核对本机回执").click();
  await wait("原会话 · 已永久删除");
  assert.deepEqual(await page.evaluate(()=>window.localActions),["archive","delete"]);
  assert.deepEqual(await page.evaluate(()=>window.finishCalls),["begin.archive","report.archive","begin.delete","report.delete","report.delete"]);
  assert(!await page.evaluate(()=>window.wantsRemoval));
  await button("核对登记删除范围").click();
  assert(await page.evaluate(()=>window.wantsRemoval));
  console.log("finish session isolation: original archive, exact purge, receipt loss, separate removal passed");
  assert.deepEqual(errors,[]);
} finally {
  await app?.close();
  await server.close();
  await rm(root, { recursive: true, force: true });
}
