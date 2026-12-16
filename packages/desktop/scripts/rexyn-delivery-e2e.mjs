// 隔离 Electron 窗口。使用真实组件与合成 IPC 回包，不读取用户数据或连接 SSH。
import assert from "node:assert/strict";
import {verifyConsoleCard,verifyGrantLabels,verifyIntakeRefresh} from "./rexyn-grant-sync-checks.mjs";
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
 import {RexynIdentitiesPanel} from "@/rexyn/RexynIdentitiesPanel";
 import {RexynCloudPanel} from "@/rexyn/RexynCloudPanel";
 import {CloudToolsPanel} from "@/rexyn/CloudToolsPanel";
 import {CreateEnvironmentDialog} from "@/rexyn/workbench/WorkbenchDialogs";
 import {buildTakeoverPrompt} from "@/rexyn/takeoverPrompt";
 import {RexynWorkbenchPage} from "@/rexyn/workbench/RexynWorkbenchPage";
 import {RexynPurchaseApproval} from "@/rexyn/RexynPurchaseApproval";
 import {ElicitationDialog} from "@/ElicitationDialog";
 import {ProjectDeliveryPanel} from "@/rexyn/delivery/ProjectDeliveryPanel";
 import {RequirementsInbox} from "@/rexyn/delivery/Requirements";
 import {workspaceChanged} from "@/rexyn/delivery/useDelivery";
 window.publishInbox=workspaceChanged;
 import {REXYN_TOOL_CATALOG} from "@/rexyn/toolCatalog";
 window.availableMcp=REXYN_TOOL_CATALOG.filter(x=>x.group==="mcp").map(x=>x.name);
 import {bindDeploymentTimes,observeDeploymentFact,observeDeploymentQuestions} from "@/rexyn/sessionTiming";
 window.emitCost=()=>{
  const first=Date.now()-10000, path="/fixture/home";
  const captured={kind:"model.request.status",status:"model_request_completed",durationMs:1000,occurredAt:first+1000,sessionId:"sess_demo",querySource:"main_turn",requestId:"private-marker"};
  observeDeploymentFact(path,captured);
  observeDeploymentFact(path,{...captured,sessionId:"sess_foreign"});
  observeDeploymentFact(path,{...captured,querySource:"session_title"});
  observeDeploymentQuestions(path,"sess_demo",[{interactionId:"input",kind:"userInput",createdAt:first+1300}],first+1300);
  observeDeploymentQuestions(path,"sess_demo",[],first+3300);
  observeDeploymentFact(path,{...captured,status:"model_retry_scheduled",occurredAt:first+4000});
  observeDeploymentFact(path,{...captured,status:"model_request_started",occurredAt:first+5000});
  bindDeploymentTimes([{id:"source-a",source_workspace_path:path,source_session_id:"sess_demo"}]);
 };
 import {focusDelivery} from "@/rexyn/delivery/useDelivery";
 window.openEgress=()=>{window.scenario="blocked";window.egressMode=true;window.showPanel();focusDelivery("job-1")};
 import {RexynDeliveryInbox} from "@/rexyn/delivery/RexynDeliveryInbox";
 import {REXYN_KKREPO_DEPLOY_VIBE_PROMPT} from "@/rexyn/creationPrompt";
 const root=createRoot(document.getElementById("root"));
 const scope={projectId:"project-a",environmentId:"env-a",sourceDeploymentId:"source-a"};
 const intent={...scope,projectName:"Package Hub",stageName:"dev",application:"kkrepo",vendor:"Example Cloud",region:"example-region",identityId:"example:deploy",pricing:{currency:"CNY",projectionHours:730},requirements:{os:"linux",architecture:"amd64",cpu:2,memoryMiB:3072,diskGiB:20},execution:"e2".repeat(32),mode:"all",ttl:900,manifestHash:"72fa036d00be".repeat(5),imageHash:"43f2eeed".repeat(8),image:"kkrepo-image-amd64.tar",storage:{bucket:"artifacts-77-example",prefix:"artifacts/",role:"runtime-example"},compute:{billing:"POSTPAID",sshMethod:"local_new",zone:"zone-a",user:"ubuntu",network:"vpc-example",subnetCidr:"10.44.2.0/24",sshCidr:"192.0.2.3/32",hourlyLimitCents:100,diskGB:50,bandwidthMbps:5,imageId:"img-test"}};
 const stages={install:["offers","network","purchase","ssh_login","install","receipt"],initialize:["verify_installation","storage_grant","storage_bucket","storage_runtime","storage_probe","repositories","reader","pull_verify","publish"],access:["access_identity","access_binding","access_lease"]};
 window.scenario="empty";window.decisions=[];window.proposals=[];window.vibe="";window.openings=0;window.promptText=REXYN_KKREPO_DEPLOY_VIBE_PROMPT;
 function makeView(){
  const state=window.scenario;
  const assistance=window.assist?{state:window.assist,step:"storage_grant",browser:1,computer:1,expiresAt:"2099-01-02T04:00:00Z"}:undefined;
  const current=state==="blocked"?"storage_grant":"repositories";
  let pending=false;
  const tasks=Object.entries(stages).flatMap(([phase,keys])=>keys.map(key=>{
   const active=key===current;
   if(active)pending=true;
   return {key,phase,evidence:key==="offers"?[{driver:"sdk",action:"ListOffers",result:"ok",count:4,requests:4},{driver:"cli",action:"PrepareOffers",result:"ok",count:4}]:active && state==="blocked"?[{driver:"sdk",action:"control.bind",result:"rejected",requestId:"req-sample",cloudCode:"AccessDenied",permissionAction:"example:Bind",count:1}]:[],state:state==="complete"?"complete":state==="review"?"pending":active?state:pending?"pending":"complete"};
  }));
  const facts={instanceType:"2C4G",eligible:5,excluded:1,compared:4,hourlyCents:31,projectedCents:22630,comparedAt:"2026-12-14T00:20:00Z",verified:state==="complete"?23:state==="blocked"?0:15,total:23,machineId:"vm-example",installationId:"dep-demo",checks:state==="complete"?["docker","helm","raw"]:[],...(state==="complete"?{localPort:18362,entryId:"entry-1",leaseId:"lease-1",serviceId:"service-1",leaseExpiresAt:"2099-01-02T04:00:00Z"}:{})};
  if(window.nativeIntake&&window.intakeChoice&&state==="review"){
    const choice=window.intakeChoice;
    return {job:{id:"job-1",version:1,digest:"snapshot1",intent:{...intent,requirementsId:"choice-demo",identityId:choice.identityId,region:choice.region,compute:{...intent.compute,hourlyLimitCents:choice.limitCents,zone:choice.zone,sshMethod:choice.sshMethod}},tasks,state,current:"",code:"",facts:{},updatedAt:"2026-12-14T00:24:00Z"}};
  }
  if(window.egressMode)return {egressEligible:true,job:{id:"job-1",version:4+(window.egress?1:0),digest:"snapshot1",intent,tasks,state:"blocked",current:"purchase",code:window.egress?.state==="submitted"?"ssh_egress_unconfirmed":"ssh_egress_changed",facts:{...facts,egress:window.egress},updatedAt:"2026-12-14T00:24:00Z"}};
  return {canRequestConsole:state==="blocked"&&!assistance&&!window.unknown,proof:{registered:true,sshVerified:true,readerVerified:state==="complete",published:state==="complete",pendingWrite:!!window.unknown,liveAccess:state==="complete"&&!window.expired,drivers:{cli:4,sdk:4,...(assistance?{browser:1,computer:1}:{})},requests:4},job:{console:assistance,id:"job-1",version:4,digest:"snapshot1",intent,tasks,state,current:state==="complete"||state==="review"?"":current,code:state==="blocked"?"storage_grant_authorization":"",facts:state==="review"?{}:facts,updatedAt:"2026-12-14T00:24:00Z"},providerPlan:{resources:{Group:"sg-example",Key:"key-example",Machine:"vm-example"},storage:{managementPolicy:"control-example",workloadPolicy:"read-write-example",managementDocument:"approved control",workloadDocument:"approved objects",trust:"trusted service"}}};
 }
 const reply=(data,status=200)=>({body:JSON.stringify(data),status});
 window.apiCalls=[];
 window.rexyn={request:async q=>{
  window.apiCalls.push(q);
  if(q.path==="/api/cloud/identities")return reply({vendors:[{vendor:{id:"example",display_name:"示例云"},status:"ACTIVE",identities:[{identity:{id:"example:deploy",name:"部署身份",purpose:"default",state:"ACTIVE",kind:"role"},capabilities:[],grants:[],missing_actions:0,unknown_capabilities:0,credential:{configured:true,source:"identity"}}]}]});
  if(q.path==="/api/v2/access/workspace/identity-check"){
    if(window.probeMode==="error")return reply({error:{code:"identity_scope"}},403);
    const limited=window.probeMode==="limited";
    return reply({checkedAt:"2026-12-16T01:23:45Z",role:"verified",permission:limited?"permission_denied":"verified",policyCount:limited?undefined:4,browser:{login:"authenticated",account:"verified",operator:"verified",page:"ready",focus:"background"}});
  }
  if(q.path==="/api/v2/access/workspace/timings"&&q.method==="POST"){window.duration=q.body;return reply({deploymentId:q.body.deploymentId,accepted:q.body.intervals.length})}
  if(q.path.startsWith("/api/v2/access/workspace/timings?")){
    const a=new URLSearchParams(q.path.split("?")[1]);
    if(a.get("deploymentId")!=="source-a"||a.get("projectId")!=="project-a"||a.get("environmentId")!=="env-a")throw Error("wrong time scope");
    return reply({deploymentId:"source-a",projectId:"project-a",environmentId:"env-a",report:{startMs:100,endMs:300100,totalMs:300000,nonHumanMs:210000,overlapMs:25670,unattributedMs:10000,intervals:165,byKind:{operator:90000,model:40000,cloud:120000,retry:10000,execution:30000},stages:[{step:"network",durationMs:120000},{step:"dialog.model",durationMs:40000},{step:"install",durationMs:30000},{step:"release",durationMs:10000}]}});
  }
  if(q.path==="/api/v2/access/workspace/inbox")return reply({items:[]});
  if(q.path.startsWith("/api/v2/workspace/delivery-preflight"))return reply({action:"plan_new",structuredIntake:!!window.nativeIntake,sourceDeploymentId:"source-a"});
  if(q.path.startsWith("/api/v2/access/workspace/requirements")){
    if(q.path==="/api/v2/access/workspace/requirements" && q.method==="POST"){
      if(q.body.deploymentId!=="source-a"||q.body.projectId!=="project-a"||q.body.environmentId!=="env-a")throw Error("bad request scope");
      window.intake=true;
      return reply({id:"choice-demo",state:"waiting",cloudWrite:false});
    }
    if(!window.intake)return reply({state:"idle"});
    if(q.path.endsWith("decide")){
      if(q.body.session!=="session-card"||q.body.digest!=="draft-v1"||q.body.version!==1)throw Error("wrong intake");
      window.intakeChoice=q.body.selection;window.intake=false;
      if(window.lateConfirm)await new Promise(resolve=>window.endConfirm=resolve);
      return reply({id:"choice-demo",state:q.body.action==="accept"?"accepted":"cancelled"});
    }
    const params=new URL(q.path,"https://example.invalid").searchParams;
    if(params.has("identityId")){
      const zone=params.has("region")&&params.get("region");
      return reply({id:"choice-demo",options:[{id:zone?"zone-b":"area-b",label:zone?"可用区 B":"区域 B"}]});
    }
    return reply({state:"waiting",version:1,id:"choice-demo",session:"session-card",name:"Package Hub",vendor:"Example Cloud",stage:"dev",digest:"draft-v1",expiresAt:new Date(Date.now()+840000).toISOString(),
      identities:[{id:"operator",label:"示例身份"}],billing:{hourly:true,periodMonths:[1,3,12]},ssh:{methods:["local_new","cloud_new","local_existing","password"],localKeys:window.useKeys?[{id:"pub_test",algorithm:"rsa",fingerprint:"fixture-fingerprint"}]:[]}});
  }
  if(q.path==="/api/v2/workspace/ssh-options")return reply({profiles:[{label:"第四云",methods:["local_new","cloud_new",...(window.withKey?["local_existing"]:[]),"password"]}]});
  if(q.path==="/api/cloud/vendors"){
    return reply({vendors:["fourth","read"].map((id,k)=>({
       vendor_id:id,display_name:k?"Inventory":"第四云",status:"READY",api:"READY",console:"ATTACHED",capabilities:[{capability:"compute.list",available:true,channel:"API"}],
       descriptor:{id,console:{home:"https://console.example.invalid/"},regions:["one"],billing:{postpaid_label:"PAYG"},identity:{grant_playbook:{configure_identity:false}},capabilities:[{capability:"compute.list",channels:["API"]}]}
    }))});
  }
  if(q.path==="/api/cloud/vendors/fourth/identities")return reply({identities:["Alpha","Beta"].map(name=>({identity:{id:"fourth:"+name.toLowerCase(),name,vendor_id:"fourth",environment:"dev",state:"ACTIVE"},grants:[],capabilities:[]}))});
  if(q.path.startsWith("/api/cloud/regions"))return reply({regions:[{id:"one",label:"一区"}]});
  if(q.path.startsWith("/api/cloud/instances?")){
    const who=new URL(q.path,"http://example.invalid").searchParams.get("identity_id");
    return reply({vendor_id:"fourth",identity_id:window.wrongUser?"fourth:alpha":who,region:"one",complete:!window.partial,instances:window.emptyInventory?[]:[{id:"vm1",region:"one",name:"Host E2E",os:"Ubuntu",status:"RUNNING",ssh_user:"ubuntu",public_ip:"192.0.2.1"}]});
  }
  if(q.path==="/api/cloud/verify")return reply({ok:true});
  if(q.path==="/api/providers")return reply({providers:[
    {id:"Example Cloud",label:"Example Cloud",status:"available",console_url:"https://cloud.example.invalid/"},
    {id:"fourth",label:"第四云",status:"available",console_url:"https://fourth.example.invalid/"},
    {id:"read",label:"Inventory",status:"adapting",console_url:"https://read.example.invalid/"}]});
  if(q.path.startsWith("/api/v2/workspace/cloud-tools")){
    if(window.toolsError)return reply({error:{message:"工具清单不可用",details:"private-marker"}},503);
    return reply({tools:[
      {vendor:"Example Cloud",label:"Example Cloud",state:window.tamper?"cloud_tool_integrity":"ready",digest:"1d".repeat(32),version:"3.1.2",inventory:true,actions:59,delivery:true},
      {vendor:"fourth",label:"第四云",state:"ready",digest:"2d".repeat(32),version:"1.6",inventory:true,actions:34,delivery:false},
      {vendor:"read",label:"Inventory",state:"cloud_tool_integrity",inventory:true,actions:0,delivery:false}]});
  }
  if(q.path.startsWith("/api/v2/access/workspace/authority")){
    if(q.method==="POST")throw new Error("unexpected automatic decision in renderer");
    return reply({supported:true,items:[{...window.recovery,id:"authority-1",version:9,job:"job-1",digest:"proof",trigger:"delivery",session:"sess_test",identity:"example:deploy",region:"region-test",vendor:"example",role:"deployment-role",account:"demo",name:"short-grant",reviewUntil:"2099-01-02T04:00:00Z",until:"2099-01-02T04:05:00Z",rights:[{action:"example:Import",resource:"*"}],wildcard:true}]});
  }
  if(q.path==="/api/v2/workspace/deliveries/console"){
    window.assist="inspecting";window.reviewRequest=q.body;return reply(makeView(),202)
  }
  if(q.path==="/api/cloud/compute/approve")return reply({requests:window.fees?[window.fees]:[]});
  if(q.path==="/api/cloud/compute/approve/decide"){window.paymentDecision=q.body;window.fees=null;return reply({})}
  if(q.path==="/api/projects")return reply({projects:[{id:scope.sourceDeploymentId,name:"Package Hub",provider:"example",status:"DRAFT",environment:"dev"}],applications:[],workspaceComputeCounts:{[scope.sourceDeploymentId]:1}});
  if(q.path==="/api/v2/projects")return reply({projects:[{id:scope.projectId,kind:"standard",name:"Package Hub",template:"kkrepo",visibility:"private",createdAt:"2026-12-13T08:00:00Z"}]});
  if(q.path==="/api/v2/projects/project-a")return reply({environments:[{id:scope.environmentId,projectId:scope.projectId,name:"dev",provider:"Example Cloud",region:"example-region"}]});
  if(q.path==="/api/v2/workspace/scopes")return reply({scopes:[{workspace:{...scope,deploymentId:scope.sourceDeploymentId}}]});
  if(q.path==="/api/v2/access/workspace/deliveries/egress"){
   if(q.body.action==="preview")window.egress={digest:"sampledigest",state:"review",before:{source:"192.0.2.1/32",port:22,version:"13"},after:"203.0.113.2/32",group:"sg-example",expiresAt:new Date(Date.now()+180000).toISOString(),jobVersion:5};
   if(q.body.action==="approve"){window.egressApproved=q.body;window.egress.state="submitted"}
   if(q.body.action==="recheck"){window.egressChecked=q.body;window.scenario="empty";window.egressMode=false;window.egress=null;focusDelivery("");return reply({})}
   return reply(makeView())
  }
  if(q.path==="/api/v2/access/workspace/deliveries/decide"){
    window.decisions.push(q.body);
    if(window.stale)return reply({error:{code:"delivery_stale",message:"交付范围已变化",details:"private-marker"}},409);
    window.scenario=q.body.action==="approve"?"running":q.body.action==="pause"?"blocked":"empty";
    return reply({job:makeView().job});
  }
  if(q.path.startsWith("/api/v2/access/workspace/deliveries")){
    if(q.method==="POST"){window.proposals.push(q.body);window.scenario="review";return reply(makeView(),202)}
    if(window.scenario==="error")return reply({error:{message:"交付服务不可用",details:"private-marker"}},503);
    if(window.retirementFrozen)return reply({retirementFrozen:true,deliveries:[]});
    if(window.recovery){
      const view=makeView();
      view.job.intent={...intent,recovery:{driver:"example-role",minutes:15,steps:["network"],actions:["private-network:Create","compute:CreateGroup"]}};
      if(view.job.state==="blocked"){
       view.authority=window.recovery;view.managedAuthority=true;view.recoverySession='sess_test';
       view.job.current="network";view.job.code="network_authorization";
       view.consolePanel={session:"sess_test",url:"https://cloud.example.invalid/identity",state:"subject_unverified"};
      }
      return reply({deliveries:[view]});
    }
    if(q.path.includes("sessionId=sess_test")&&window.needsPanel)return reply({deliveries:[{...makeView(),consolePanel:{session:"sess_test",url:"https://cloud.example.invalid/identity",state:window.handoffState||"panel_unavailable"}}]});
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
 window.showIdentity=()=>root.render(<ZCodeIntlProvider initialLocale="zh-CN"><main className="min-h-screen bg-background text-foreground p-4"><RexynIdentitiesPanel /></main></ZCodeIntlProvider>);
 window.showAccounts=()=>{root.render(<ZCodeIntlProvider initialLocale="zh-CN"><main className="bg-background p-4"><RexynCloudPanel embedded initialVendor="fourth"/></main></ZCodeIntlProvider>)};
 window.showDrivers=()=>{
  root.render(<ZCodeIntlProvider initialLocale="zh-CN"><div className="p-4 min-h-screen bg-background text-foreground"><CloudToolsPanel/></div></ZCodeIntlProvider>);
 };
 window.openOriginal=late=>{
   window.nativeIntake=true;window.intake=false;window.scenario="empty";window.proposals=[];window.tamper=false;window.toolsError=false;window.lateConfirm=late;
   root.render(<ZCodeIntlProvider key={"start-"+late} initialLocale="zh-CN"><main className="p-4"><RexynDeliveryInbox/>
    <ProjectDeliveryPanel projectId="project-a" environments={[{id:"env-a",name:"dev",provider:"Example Cloud"}]} onAsk={()=>{throw Error("unexpected extra question")}}/></main></ZCodeIntlProvider>);
 };
 window.showIntake=(keys)=>{
   window.intake=true;window.useKeys=keys;window.intakeChoice=undefined;
   root.render(<ZCodeIntlProvider key={"intake-"+keys} initialLocale="zh-CN"><RequirementsInbox session="session-card"/></ZCodeIntlProvider>);
 };
 window.showInput=(type,key=false)=>{
  window.withKey=key;
  const budget=type==="budget";
  const question=type==="billing"?"计费方式选哪一种？":type==="monthly"?"包年包月单台预算上限（元/月）":budget?"每小时按量预算上限设为多少？（单位：分/小时）":"请选择 SSH 登录方式";
  const options=(type==="billing"?["按量付费","包年包月"]:type==="monthly"?["10.00 元/月","20.00 元/月"]:budget?["50 分/小时（¥0.50/h）","100 分/小时（¥1.00/h）"]:["本机密钥","使用密码"]).map(value=>({value,label:value}));
  const request={requestId:type+"-"+key,questions:[{header:type==="billing"?"计费方式":type==="monthly"?"月预算":budget?"预算/小时":"SSH 登录方式",question,options}]};
  root.render(<ZCodeIntlProvider initialLocale="zh-CN"><div className="min-h-screen p-6 bg-background text-foreground"><ElicitationDialog request={request} onRespond={(_id,_action,body)=>{window.answer=body}} /></div></ZCodeIntlProvider>);
 };
 window.showRecovery=(state,progress)=>{
   window.scenario=state;window.recovery=progress;
   focusDelivery("");
   root.render(<ZCodeIntlProvider key={"grant-"+progress.state+progress.version} initialLocale="zh-CN"><RexynDeliveryInbox sessionId="sess_test" openPanel={()=>{throw new Error("legacy overview")}}/></ZCodeIntlProvider>);
 };
 window.showWaiting=()=>{
   window.needsPanel=true;window.scenario="blocked";
   root.render(<ZCodeIntlProvider key={window.handoffState} initialLocale="zh-CN"><RexynDeliveryInbox sessionId="sess_test" openPanel={url=>window.openedReview=url}/></ZCodeIntlProvider>);
 };
 window.showEnv=()=>{
   window.fourthPrompt=buildTakeoverPrompt({id:"fourth",name:"第四云"});
   root.render(<ZCodeIntlProvider initialLocale="zh-CN"><CreateEnvironmentDialog open projectName="Fixture" busy={false} onClose={()=>{}} onConfirm={v=>{window.env=v}} /></ZCodeIntlProvider>);
 };
 window.showFees=(monthly=false,lifetime=900000)=>{
  const details=[["部署项目","project-example-1234567890abcdef1234567890abcdef"],["环境","dev"],["云身份","example:deploy"],["地域","example-region"],["可用区","zone-a"],["规格","Standard 2C4G"],["镜像","Ubuntu Server LTS"],["计费","按量计费"],["数量","1 台"],["系统盘","50 GB"],["公网带宽","5 Mbps"],["公网地址","true"],["网络","vpc-example"],["子网","subnet-example"],["安全组","[group-example]"],["公钥","[key-example]"],["登录用户","ubuntu"]];
  window.fees={id:"example-fee",plan_id:"plan-example",vendor_id:"Example Cloud",cost_cents:22630,projection_hours:730,comparison:{eligible:5,compared:4,excluded:1,hourlyLimitCents:100,comparedAt:"2026-12-14T00:20:00Z"},currency:"CNY",expires_at:new Date(Date.now()+lifetime).toISOString(),details:details.map(([label,value])=>({label,value}))};
  if(monthly){window.fees={...window.fees,id:"prepaid",cost_cents:11999,projection_hours:undefined,comparison:{...window.fees.comparison,hourlyLimitCents:0,monthlyLimitCents:1000,periodMonths:12},details:[{label:"计费",value:"包年包月"},{label:"时长",value:"12 个月"}]};}
  root.render(<ZCodeIntlProvider initialLocale="zh-CN"><RexynPurchaseApproval key={window.fees.id}/></ZCodeIntlProvider>);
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
      scale: "css",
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
    await wait("3.1.2");
    await shot("D01-empty");
    await page.evaluate(()=>window.nativeIntake=true);
    await button("一键交付").click();
    await wait("确认新购需求");
    // Another window closed this card. A missing card is never accepted.
    await page.evaluate(()=>{window.intake=false;window.nativeIntake=false});
    await page.getByRole("dialog").waitFor({state:"hidden",timeout:6500});
    assert(await button("一键交付").isEnabled(),"stale intake blocked next action");
    await wait("原需求已结束或范围已变化，请重新核对。");
    assert.equal(await page.evaluate(()=>window.proposals.length),0);
    await shot("C01-retired-card");
    const names=await page.evaluate(()=>window.availableMcp);
    for (const name of ["rexyn_delivery_intake","rexyn_order_reconcile","rexyn_lifecycle_timing","rexyn_workspace_list","rexyn_workspace_orders"])
      assert.equal(names.filter(n=>n===name).length,1,name);
    console.log("expired workbench intake released and tools discoverable");
    await page.evaluate(() => (window.retirementFrozen = true));
    await wait("退役已开始，请在部署项目中查看进度");
    assert.equal(await button("一键交付").count(), 0);
    await shot("R10-forward-frozen");
    await page.evaluate(() => (window.retirementFrozen = false));
    await wait("一键交付");
    await page.evaluate(() => {
      window.tamper = true;
      window.showPanel("zh-CN");
    });
    await page.locator("button[aria-label='刷新']").last().click();
    await wait("签名或摘要不符");
    assert(await button("一键交付").isDisabled());
    await shot("D21-driver-blocked");
    await page.evaluate(() => {
      window.tamper = false;
    });
    await page.locator("button[aria-label='刷新']").last().click();
    await wait("已核验");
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
    assert.match(await page.locator("body").innerText(),/元\/小时/);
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
    await wait("报价 4 / 5 · 排除 1");
    await shot("D04-progress");
    await button("暂停任务").click();
    await wait("核对后继续");
    await page.getByText(/AccessDenied/).first().waitFor();
    assert.match(await page.locator("body").innerText(), /example:Bind/);
    await shot("D05-blocked");
    await button("只读核对控制台").click();
    await wait("正在核对控制台");
    assert(await button("核对后继续").isDisabled());
    assert.deepEqual(await page.evaluate(() => window.reviewRequest), {
      projectId: "project-a",
      environmentId: "env-a",
      id: "job-1",
      version: 4,
      digest: "snapshot1",
    });
    await shot("D13-held");
    await page.evaluate(() => {
      window.assist = "reviewed";
    });
    await wait("已核对角色页");
    await shot("D14-reviewed");
    await page.evaluate(() => {
      window.assist = null;
      window.unknown = true;
    });
    await wait("限原任务对账");
    assert(await button("一键交付").isDisabled());
    await shot("D15-pending");
    await page.evaluate(() => {
      window.unknown = false;
    });
    await wait("只读核对控制台");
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
    await wait("127.0.0.1:18362");
    await shot("D06-complete");
    await page.evaluate(()=>window.emitCost());
    await page.waitForFunction(()=>!!window.duration);
    const observed=await page.evaluate(()=>window.duration);
    assert.deepEqual(observed.intervals.map(r=>r.kind),["model","operator","retry"]);
    assert(!JSON.stringify(observed).includes("private-marker"));
    await page.getByTestId("deployment-timing").locator("summary").click();
    await wait("非人工耗时");
    await wait("3 分 30 秒");
    await shot("E02-durations");
    await page.evaluate(() => {
      window.expired = true;
    });
    await wait("受管连接未生效");
    assert(!(await page.locator("body").innerText()).includes(":18362"));
    await shot("D16-expired");
    await page.evaluate(() => {
      window.expired = false;
    });
    await wait("127.0.0.1:18362");
    await page.evaluate(() => (document.documentElement.className = "light theme-zai-light"));
    await page.setViewportSize({ width: 420, height: 800 });
    await shot("D07-narrow");
    await shot("E02-narrow");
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
    await page.getByTestId("deployment-timing").locator("summary").click();
    await wait("Time excluding user waits");
    await shot("E02-en");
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
    await wait("报价 4 / 5 · 排除 1");
    await wait("约 0.31 元/小时 · 公网流量另计");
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
    await page.evaluate(() => {
      window.fees.comparison.compared = 2;
      window.publishInbox("a".repeat(64));
    });
    await text("报价覆盖或费用口径不完整").waitFor({ timeout: 1400 });
    assert(await button("批准并购买").isDisabled());
    assert(
      await text("报价覆盖或费用口径不完整").evaluate((el) => {
        const box = el.getBoundingClientRect();
        return (
          box.y > 0 &&
          box.bottom <= innerHeight &&
          el.parentElement?.closest("[role=alertdialog]") === el.parentElement
        );
      }),
      "Missing comparison reason outside the scrolled area",
    );
    assert(await fit(), "decision hidden on missing evidence");
    await shot("D22-incomplete");
    await button("拒绝").click();
    await page.waitForFunction(
      () =>
        window.paymentDecision?.approved === false &&
        window.paymentDecision.request_id === "example-fee",
    );
    await page.setViewportSize({ width: 960, height: 640 });
    await page.evaluate(() => window.showDrivers());
    await wait("第四云");
    await wait("完整交付");
    await wait("签名或摘要不符");
    await shot("D17-cloud-tools");
    await page.setViewportSize({ width: 390, height: 810 });
    await page.evaluate(() => {
      document.documentElement.className = "dark theme-zai-dark";
    });
    await shot("D18-tools-narrow");
    await page.evaluate(() => {
      window.toolsError = true;
    });
    await button("复核云工具").click();
    await wait("工具清单不可用");
    await shot("D19-no-tools");
    await page.setViewportSize({width:940,height:720});
    for(const prepaid of [true,false]){
     await page.setViewportSize(prepaid?{width:1040,height:900}:{width:389,height:830});
     await page.evaluate((p)=>window.showIntake(p),prepaid);
     await wait("确认新购需求");
     assert.equal(await page.getByRole("textbox").count(),0);
     assert.equal(await page.getByRole("radio",{checked:true}).count(),0);
     assert.equal(await page.getByRole("radio").count(),prepaid?6:5);
     assert(await button("确认需求").isDisabled());
     await page.getByRole("radio",{name:prepaid?"包年包月":"按量付费"}).click();
     if(prepaid){
       assert.equal(await page.getByRole("textbox").count(),0);
       await page.getByRole("combobox",{name:"购买时长"}).selectOption("12");
     }
     await page.getByRole("textbox").fill("0.001");
     assert(await button("确认需求").isDisabled());
     await page.getByRole("textbox").fill(prepaid?"20.99":"0.29");
     await page.getByRole("combobox",{name:"云身份"}).selectOption("operator");
     await page.getByRole("combobox",{name:"地域"}).selectOption("area-b");
     await page.getByRole("combobox",{name:"可用区"}).selectOption("zone-b");
     await page.getByRole("radio",{name:prepaid?"使用本机已有密钥对":"本机新建密钥对"}).click();
     if(prepaid)await page.getByRole("combobox",{name:"本机公钥指纹"}).selectOption("pub_test");
     await verifyIntakeRefresh(page,prepaid);
     await shot(prepaid?"C01-term":"C01-hour");
     await button("确认需求").click();
     await page.waitForFunction(()=>!!window.intakeChoice);
     const sel=await page.evaluate(()=>window.intakeChoice);
     assert.deepEqual(sel,{billing:prepaid?"PREPAID":"POSTPAID",periodMonths:prepaid?12:0,limitCents:prepaid?2099:29,region:"area-b",zone:"zone-b",identityId:"operator",localKeyId:prepaid?"pub_test":"",sshMethod:prepaid?"local_existing":"local_new"});
     await page.getByRole("dialog").waitFor({state:"hidden"});
    }
    console.log("signed intake UI hourly + subscription, identity, placement and SSH passed");
    await page.setViewportSize({width:940,height:720});
    await page.evaluate(()=>window.showInput("billing"));
    await wait("按量付费");await wait("包年包月");await shot("K05-billing");
    await page.evaluate(()=>window.showInput("monthly"));
    await wait("10.00 元/月");await shot("K06-monthly");
    await page.locator("textarea").first().fill("99.99");
    await button("提交").click();
    await page.waitForFunction(()=>window.answer?.answer_0==="99.99 元/月");
    await page.evaluate(()=>window.showFees(true));
    await page.getByText(/月均 9.9992 元/).first().waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(),/小时|按量付费/);
    await shot("K07-term");
    await page.evaluate(()=>{window.paymentDecision=null;window.showFees(false,1500)});
    await button("批准并购买").waitFor();
    await wait("报价已过期，等待重新比价");
    assert(await button("批准并购买").isDisabled());
    assert(await button("拒绝").isDisabled());
    assert.equal(await page.evaluate(()=>window.paymentDecision),null);
    await shot("C02-expired");
    await page.evaluate(()=>window.openEgress());
    await button("核对本机出口").click();
    await wait("203.0.113.2/32");
    const commit=button("确认调整并按原授权继续");
    assert(await commit.isDisabled());
    await page.getByRole("checkbox",{name:/仅替换本部署/}).check();
    await commit.evaluate(el=>el.closest("section").scrollIntoView({block:"start"}));
    await shot("C03-source");
    await commit.click();
    await wait("提交结果待核对，不会再次写入");
    assert.equal(await page.evaluate(()=>window.egressApproved.egressDigest),"sampledigest");
    assert.equal(await page.evaluate(()=>window.egressApproved.confirm),true);
    await button("仅核对规则").evaluate(el=>el.closest("section").scrollIntoView({block:"start"}));
    await shot("C03-readback");
    await button("仅核对规则").click();
    await page.waitForFunction(()=>window.egressChecked?.confirm===false);
    await page.evaluate(()=>window.showInput("budget"));
    await wait("0.50 元/小时");
    assert(!(await page.locator("body").innerText()).includes("分/小时"));
    await shot("K02-budget");
    await page.locator("textarea").first().fill("0.29");
    await button("提交").click();
    await page.waitForFunction(()=>window.answer?.answer_0==="0.29 元/小时");
    await page.evaluate(()=>window.showInput("login"));
    await wait("第四云创建密钥对");
    await wait("本机新建密钥对");
    assert.equal(await text("使用本机已有密钥对").count(),0);
    await shot("K03-ssh-three");
    await page.evaluate(()=>window.showInput("login",true));
    await wait("使用本机已有密钥对");
    await wait("使用密码");
    await shot("K04-ssh-four");
    await page.evaluate(() => window.showWaiting());
    await button("打开控制台").waitFor();
    await shot("K01-missing-console");
    await button("打开控制台").click();
    assert.equal(await page.evaluate(()=>window.openedReview),"https://cloud.example.invalid/identity");
    await page.evaluate(()=>{window.needsPanel=false;window.scenario="empty";});
    await page.evaluate(()=>window.showRecovery("review",{state:"start",version:1}));
    const delegation=page.getByRole("checkbox",{name:"自动补齐本次创建所需的临时权限"});
    await delegation.waitFor({timeout:5000});
    assert(await delegation.isChecked());
    await wait("private-network:Create");
    await shot("C31-delegation");
    await button("授权并继续").click();
    await page.waitForFunction(()=>window.decisions.at(-1)?.delegateRecovery===true);
    await page.evaluate(()=>window.showRecovery("review",{state:"start",version:2}));
    await delegation.click();
    await button("授权并继续").click();
    await page.waitForFunction(()=>window.decisions.at(-1)?.delegateRecovery===false);
    await page.evaluate(()=>window.showRecovery("blocked",{state:"issued",step:"inspect",version:3,automatic:true}));
    await wait("正在核对原角色和权限");
    assert.equal(await button("打开控制台").count(),0);
    await page.evaluate(()=>window.showRecovery("blocked",{state:"attention",issue:"login_required",version:4}));
    await wait("请在右侧完成登录，完成后自动继续");
    assert.equal(await button("打开控制台").count(),0);
    await shot("C32-login");
    await verifyGrantLabels({page,button,wait});
    await verifyConsoleCard({page,button,wait,shot});
    await page.evaluate(()=>window.showRecovery("blocked",{state:"review",version:9}));
    await button("批准临时授权").waitFor();
    assert(await button("批准临时授权").isDisabled());
    assert.equal(await button("授权并继续").count(),0);
    assert.equal(await button("打开控制台").count(),0);
    await shot("C33-approval");
    await button("稍后处理").click();
    await button("查看授权").click();
    await button("批准临时授权").waitFor();
    assert(await button("批准临时授权").isDisabled());
    await page.evaluate(()=>window.showRecovery("blocked",{state:"active",validated:4,version:10,verifiedAt:new Date().toISOString()}));
    await button("核对交付范围").click();
    await button("授权并继续").waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-testid="authority-panel"]') && Array.from(document.querySelectorAll("button")).some(b=>b.textContent.trim()==="授权并继续"&&!b.disabled));
    assert.equal(await button("批准临时授权").count(),0);
    assert.equal(await button("打开控制台").count(),0);
    await button("稍后处理").click();
    console.log("active grant: original scope available, no duplicate grant or overview");
    await page.evaluate(()=>{window.recovery=null;window.scenario="empty"});
    console.log("delivery authority: signed choice, login handoff, review and defer, no competing overview");
    await page.evaluate(() => {
      window.toolsError = false;
      window.showEnv();
    });
    const picker = page.getByRole("combobox", { name: "云厂商" });
    assert(await button("创建环境").isDisabled());
    await picker.selectOption("fourth");
    await shot("D20-new-environment");
    await button("创建环境").click();
    assert.equal(await page.evaluate(() => window.env.provider), "fourth");
    assert.match(await page.evaluate(() => window.fourthPrompt), /第四云/);
    assert.doesNotMatch(
      await page.evaluate(() => window.fourthPrompt),
      /aliyun|tencent|https?:|Qcloud/i,
    );
    await page.setViewportSize({ width: 1000, height: 780 });
    await page.evaluate(() => window.showAccounts());
    const selectIdentity = button("选择子身份");
    await selectIdentity.waitFor();
    assert(await button("读取实例").isDisabled());
    assert(await button("验证 API").isDisabled());
    assert.equal(await button("在会话里购买").count(), 0);
    await selectIdentity.click();
    await page.getByRole("menuitem", { name: /Beta/ }).first().click();
    await wait("Beta");
    await wait("一区");
    await button("验证 API").click();
    await page.waitForFunction(() =>
      window.apiCalls.some(
        (q) => q.path === "/api/cloud/verify" && q.body.identity_id === "fourth:beta",
      ),
    );
    await button("读取实例").click();
    await wait("Host E2E");
    assert.equal(await text("购买云服务器").count(), 0);
    await text("Host E2E").click();
    assert.equal(await page.getByRole("textbox", { name: "SSH 用户" }).inputValue(), "ubuntu");
    assert(await button("登记选中的 1 台").isEnabled());
    await shot("D23-inventory");
    assert(
      await page.evaluate(() =>
        window.apiCalls.some(
          (q) => q.path.includes("/regions?") && q.path.includes("identity_id=fourth%3Abeta"),
        ),
      ),
    );
    for (const flag of ["partial", "wrongUser"]) {
      await page.evaluate((f) => (window[f] = true), flag);
      await button("读取实例").click();
      await page
        .getByText(/云实例清单不完整/)
        .first()
        .waitFor();
      assert.equal(await text("Host E2E").count(), 0);
      await page.evaluate((f) => (window[f] = false), flag);
    }
    await page.evaluate(() => (window.emptyInventory = true));
    await button("读取实例").click();
    await wait("当前身份在所选地域没有实例");
    await shot("D24-no-instances");
    await page.setViewportSize({ width: 390, height: 790 });
    await shot("D25-account-mobile");
    await page.setViewportSize({width:1024,height:850});
    for (const late of [true,false]) {
      await page.evaluate((v)=>window.openOriginal(v),late);
      await wait("3.1.2");
      await button("一键交付").click();
      await wait("确认新购需求");
      await page.getByRole("radio",{name:"按量付费"}).click();
      await page.getByRole("textbox").fill("0.34");
      for(const [name,id] of [["云身份","operator"],["地域","area-b"],["可用区","zone-b"]]){
        await page.getByRole("combobox",{name}).selectOption(id);
      }
      await page.getByRole("radio",{name:"本机新建密钥对"}).click();
      await button("确认需求").click();
      if(late){
        await page.waitForFunction(()=>typeof window.endConfirm==="function");
        await page.evaluate(()=>window.showDrivers());
        await page.getByRole("dialog").waitFor({state:"hidden"});
        await page.evaluate(async()=>{window.endConfirm();await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))});
        assert.deepEqual(await page.evaluate(()=>window.proposals),[]);
        continue;
      }
      await wait("确认交付范围");
      assert.deepEqual(await page.evaluate(()=>window.proposals),[{projectId:"project-a",environmentId:"env-a",sourceDeploymentId:"source-a",mode:"all",requirementsId:"choice-demo",application:"kkrepo"}]);
      const visiblePlan=await page.getByRole("alertdialog").innerText();
      for (const fact of ["0.34 元/小时","area-b","zone-b","operator"]) assert(visiblePlan.includes(fact),fact);
      await shot("C01-plan");
    }
    console.log("signed intake produces one scoped plan; late receipt after navigation ignored");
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
