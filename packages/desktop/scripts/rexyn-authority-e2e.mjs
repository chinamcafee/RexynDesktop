import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
const require = createRequire(import.meta.url);

async function verify() {
  assert(
    !(process.env.REXYN_SKIP_HANDOFF && process.env.REXYN_HANDOFF_ONLY),
    "cannot skip both fixture sets",
  );
  const dir = await mkdtemp(join(tmpdir(), "rexyn-authority-"));
  try {
    const main = join(dir, "test.cjs");
    await build({
      bundle: true,
      platform: "node",
      target: "node22",
      format: "cjs",
      outfile: main,
      external: ["electron", "@napi-rs/keyring", "better-sqlite3"],
      define: {
        "import.meta.dirname": JSON.stringify(import.meta.dirname),
        "import.meta.url": JSON.stringify(import.meta.url),
      },
      stdin: {
        resolveDir: process.cwd(),
        loader: "ts",
        contents: `
   import assert from "node:assert/strict";
   import {app,BrowserWindow,session} from "electron";
   import {createServer} from "node:http";
   import {randomBytes} from "node:crypto";
   import {once} from "node:events";
   import {startRexynConsoleExecutor,stopRexynConsoleExecutor,drainPendingConsoleOpens} from "./packages/desktop/src/main/rexynConsoleExecutor.ts";
   import {signAccessRequest} from "./packages/desktop/src/main/rexynBridgeSupervisor.ts";
   import {BrowserGuestManager} from "./packages/desktop/src/main/browserView/browserGuestManager.ts";
   import {verifyConsoleIdentities} from "./packages/desktop/scripts/rexyn-browser-identity-checks.mjs";
   import {inspectConsoleIdentity,captureIdentityPage,executeManagedReview} from "./packages/desktop/src/main/rexyn-console-takeover/review.ts";
   import {mainProcessOnly} from "./packages/desktop/src/main/consoleWorkflows.ts";
   import {executeAuthority,parseAuthorityTicket,authorityPageReady,authorityPageStatus,ticketLocation} from "./packages/desktop/src/main/rexyn-console-takeover/review.ts";
   app.setPath("userData",__dirname+"/profile");
   app.commandLine.appendSwitch("disable-background-networking");
   if(!process.env.HANDOFF_ONLY)app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
   app.whenReady().then(async()=>{
     const root="https://console.cloud.tencent.com",start=root+"/cam",target=start+"/role",version=1;
     // 全部 HTTPS 由下方隔离页面接管。使用示例地域和文档测试地址，检查整份策略，不能扩到其它动作。
     const until=new Date(Date.now()+900000).toISOString();
     const statement={effect:"allow",action:["vpc:CreateVpc"],resource:["qcs::vpc:ap-test:uin/123456:vpc/*"],condition:{date_less_than:{"qcs:current_time":until},ip_equal:{"qcs:ip":["192.0.2.1/32"]}}};
     const policy={name:"rexyn-grant-demo1",account:"123456",role:"role-one",until,document:JSON.stringify({version:"2.0",statement:[statement]})};
     const ticket={id:"authority-one",step:"inspect",job:"delivery-one",session:"sess_demo",identity:"test:unit",region:"ap-test",vendor:"tencent",start,target,login:"https://cloud.tencent.com/login",deploymentId:"source",label:"Role",driver:"cam-role-v1",version,expiresAt:new Date(Date.now()+114000).toISOString(),digest:"a".repeat(64),policy,owned:{id:"",name:""}};
     const owned={id:"99",name:policy.name,version:"1"};
     assert(mainProcessOnly("/api/v2/access/workspace/console/authority/claim"));
     assert(parseAuthorityTicket(ticket));
     for(const change of [{start:start+"/unknown"},{step:"other"},{expiresAt:new Date(0).toISOString()},{driver:"not-bound"},{session:""},{vendor:"other"}])assert(!parseAuthorityTicket({...ticket,...change}));
     let created=false,attached=false,mode="plain",writes=[];
     const longRole="9210000000000000011";
     const compact=()=>mode.startsWith("compact-");
     const drawerOnly=process.env.ACCOUNT_DRAWER==="1";
     const drawerLogin=process.env.ACCOUNT_DRAWER==="handoff";
     let identityPage="";
     const delayed=process.env.LATE_ROLE==="1";
     const passiveLogin=process.env.PASSIVE_LOGIN==="1";
     const directoryOnReturn=process.env.DIRECTORY_ON_RETURN==="1";
     let loseFocus=false;
     const link='<a href="/cam/policy/detail/99&rexyn-grant-demo1&2&Local">rexyn-grant-demo1</a>';
     const role='<a href="/cam/role/detail?roleId=42">role-one</a>';
     const button=(label,fn)=>'<button onclick="'+fn+'">'+label+'</button>';
     const send=action=>"fetch('/fixture/"+action+"')";
     const show="document.querySelector('section').hidden=false";
     const dialog=(step,body="")=>'<section role="dialog" hidden>'+body+" "+step+" 删除 解除 rexyn-grant-demo1 "+button("确定",send(step))+'</section>';
     await session.defaultSession.protocol.handle("https",req=>{
      const url=new URL(req.url);
      if(identityPage)return new Response(identityPage,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});
      if(url.origin===new URL(ticket.login).origin)return new Response("<body><input type=password></body>",{headers:{"Content-Type":"text/html"}});
      if(url.origin!==root)return new Response("",{status:403});
      let body="fixture",portal="";
      if(url.pathname.startsWith("/fixture/")){
       const step=url.pathname.split("/").pop();writes.push(step);
       if(step==="create")created=true;
       if(step==="attach")attached=true;
       if(step==="detach")attached=false;
       if(step==="delete")created=false;
       return new Response("ok");
      }
      if(passiveLogin && url.pathname==="/")body='<script>window.inputs=[];for(const type of ["click","scroll","input","keydown","mousedown"])addEventListener(type,()=>inputs.push(type),true);</script>';
      if(url.pathname==="/cam/role")body=role;
      if(url.pathname==="/cam/role/detail")body="qcs::cam::uin/123456:roleName/role-one 共 "+Number(attached)+" 项"+
        (attached?'<table><tr><td>'+link+'</td><td>'+button("解除",show)+'</td></tr></table>'+dialog("detach"):
         button("授权",show)+dialog("attach",'<input placeholder="支持搜索策略名称/描述/备注"><table><tr><td>rexyn-grant-demo1</td><td><input type="checkbox"></td></tr></table>'));
      if(url.pathname==="/cam/policy")body='<input placeholder="搜索策略名称/描述/备注">共 '+Number(created)+' 项'+
        (created?'<table><tr><td>'+link+'</td><td>'+button("删除",show)+'</td></tr></table>'+dialog("delete"):"暂无数据");
      if(url.pathname.startsWith("/cam/policy/detail/"))body="版本 1（当前） rexyn-grant-demo1 <pre>"+policy.document+"</pre>"+button("策略用法","")+ "共 "+Number(attached)+" 项"+(attached?"<table><tr><td>"+role+"</td></tr></table>":"暂无数据");
      if(url.pathname==="/cam/policy/createV2")body='<label><input type="radio">空白模板</label>'+button("下一步","")+'<input placeholder="请输入策略名"><textarea aria-label="Editor content"></textarea>'+button("完成",send("create"));
      const real=mode==="virtual"||mode==="mixed"||mode==="ambiguous"||mode==="graphic"||mode==="obstructed";
      const mainAccount=id=>'<div data-account-id="'+id+'" data-user-id="'+id+'">主账号 账号 ID：'+id+'</div>';
      let banner=mainAccount(mode==="account"?"100000":"123456");
      if(mode==="role-only"&&url.pathname==="/cam/role/detail")banner="APPID 325888";
      if(mode==="missing-operator")banner='<div data-account-id="123456">所属账号 ID：123456</div>';
      if(mode==="changed-operator"&&url.pathname==="/cam/policy")banner='<div data-account-id="123456" data-user-id="456789">子用户</div>';
      if(mode==="semantic"){
        banner='<nav role="banner"><b>主账号</b><span>账号 ID：123456</span></nav>';
        if(url.pathname==="/cam/role/detail")body='<dl><dt>角色名称</dt><dd>role-one</dd><dt>Role ARN</dt><dd>qcs::cam::uin/123456:<br>roleName/role-one</dd><dt>Role ID</dt><dd>42</dd></dl>共 0 项';
      }
      if(mode.startsWith("drawer-")){
        // 腾讯云窄屏导航同时渲染两种入口。只有头像可见，点击才挂载抽屉，关闭后销毁。
        const owner=mode==="drawer-wrong"?"111222":"123456";
        const member=mode==="drawer-member"||mode==="drawer-drift";
        const values=member?["子用户 ID: "+(mode==="drawer-drift"&&url.pathname==="/cam/policy"?"999888":"778899"),"主账号 ID: "+owner]:["账号 ID: "+owner];
        const row=values.map(x=>'<span class="account-text">'+x+'</span>').join("");
        const panel='<div class="sdk-menus-overlay sdk-menus-drawer-open"><div class="sdk-menus-drawer sdk-nav-v2-nav-user-info__drawer-box" style="position:fixed;top:50px;right:0;width:70%;height:100%;background:white"><div class="sdk-nav-v2-account-panel__info"><div class="sdk-nav-v2-account-panel__info-left">主账号 ID: 887766</div><span class="sdk-nav-v2-account-panel__info-tag">'+(member?"子用户":"主账号")+'</span><div class="sdk-nav-v2-account-panel__info-account">'+row+'</div></div><button onclick="'+send("forbidden")+'">退出</button></div></div>';
        const avatar='<div class="sdk-nav-v2-nav-user-info-account-avatar" style="width:32px;height:32px" onclick="toggleAccount()"><span>示</span></div>';
        banner='<div class="qc-header-nav" style="height:50px"><div class="sdk-nav-v2-nav-user-info"><div class="sdk-menus-dropdown" hidden>隐藏入口</div>'+avatar+(mode==="drawer-duplicate"?avatar:"")+'</div></div>';
        portal='<script>window.toggles=0;function toggleAccount(){window.toggles++;const open=document.querySelector(".sdk-menus-overlay");if(open)open.remove();else document.body.insertAdjacentHTML("beforeend",'+JSON.stringify(panel)+')}</script>';
        if(mode==="drawer-cover")portal+='<div style="position:fixed;inset:0;z-index:999"></div>';
        if(mode==="drawer-mfa")portal+='<input type=password>';
      }
      if(mode==="denied")body='<div role="alert">当前用户没有权限访问该页面</div>';
      if(mode==="loading")body='<main aria-busy="true">正在加载</main>';
      if(real){
       // 角色详情展示 ARN，标题栏可能只有另一个口径的产品编号；登录后直接去已知角色。
       banner=url.pathname==="/cam/role/detail"?mainAccount("123456"):""+'<button aria-label="账号信息" onmouseover="document.querySelector(&quot;aside&quot;).hidden=false">账号</button><aside hidden data-uin="123456" data-user-id="123456">主账号 UIN 123456</aside>';
       if(mode==="virtual")banner=banner.replace('<button aria-label="账号信息"','<p').replace('>账号</button>','>主账号</p>');
       if(url.pathname==="/cam/role")body="not the target";
       if(url.pathname==="/cam/role/detail" && !attached) body=body.replace("共 0 项","暂无关联");
       if(url.pathname.startsWith("/cam/policy/detail/")){
        const doc=JSON.stringify(policy.document);
        body='版本 1（当前） rexyn-grant-demo1 <button role="radio" onclick="document.getElementById(&quot;doc&quot;).hidden=false">{ } JSON</button><div id="doc" hidden class="monaco-editor"><div class="view-lines">{ &quot;vers</div><textarea aria-label="Editor content">truncated</textarea></div>'+
          '<script>const m={getValue:()=>'+doc+'};window.monaco={editor:{getModels:()=>'+(mode==="ambiguous"?'[m,m]':'[m]')+'}};</script>'+
          button("策略用法","")+'<table><tr><td>版本 1（当前）</td></tr></table><h3><span>作为权限策略使用</span></h3>'+
          (attached?"共 1 项<table><tr><td>"+role+"</td></tr></table>":"此策略尚未用作任何用户或用户组或角色的权限策略");
        if(mode==="mixed")body+="<table><tr><td>另一身份</td></tr></table>";
       }
      }
      if((mode==="graphic"||mode==="obstructed")&&url.pathname.startsWith("/cam/policy/detail/")){
        body=body.replace('<button role="radio" onclick="','<button type="button" aria-label="JSON" role="radio" onclick="if(event.isTrusted)').replace('>{ } JSON</button>','><svg height="20" width="28"></svg></button>');
        if(mode==="obstructed"){
         banner=mainAccount("123456");
         body+='<div style="position:fixed;inset:0;z-index:9999"></div>';
        }
      }
      if(mode==="late"&&!roleReady&&url.pathname==="/cam/role/detail"){
       banner=mainAccount("123456");
       body="<div>角色信息</div>";
      }
      if(compact()){
       const rolePage=url.pathname==="/cam/role/detail";
       // 窄页头只有头像。策略页要通过实际的账号入口获取明确标记，不能使用 APPID。
       const uin=mode==="compact-wrong-menu"?"111122":"123456";
       banner='<div class="qc-header-nav"><div class="sdk-nav-v2-nav-user-info sdk-nav-v2-nav-user-info--compact"><div class="sdk-menus-dropdown sdk-nav-v2-nav-user-info-account-avatar" onmouseover="if(event.isTrusted)document.querySelector(&quot;aside&quot;).hidden=false" style="width:36px;height:36px">示</div></div><aside class="sdk-nav-v2-user-info" hidden>APPID 777788 主账号 账号 ID：'+uin+'</aside></div>';
       if(mode==="compact-portal"&&!rolePage){
         // 实际菜单可挂载在页面根节点。APPID 与账号不同，查找时只允许匹配明确的账号标记。
         banner=banner.slice(0,banner.indexOf("<aside"))+"</div>";
         portal='<aside class="sdk-menus-dropdown__overlay" hidden>APPID 777788 主账号 <span>账号 ID：</span><span>'+uin+'</span></aside>';
       }
       if(mode==="compact-duplicate" && rolePage)banner+="<span data-uin=111122>UIN 111122</span>";
       if(rolePage){
        const form=(label,value)=>'<div class="app-cam-form__item"><div class="app-cam-form__label">'+label+'</div><div class="app-cam-form__controls"><span class="app-cam-form__text">'+value+'</span></div></div>';
        const arn='qcs::cam::uin/123456:roleName/role-one';
        const detail=form("角色名称","role-one")+form("RoleArn",mode==="compact-wrong-role"?arn:arn.replace(':roleName/',':<br>roleName/'))+form("角色ID",mode==="compact-wrong-role"?"9210000000000000010":longRole);
        const entries=[1,2,3,4].map(n=>'<tr><td><a href="/cam/policy/detail/'+n+'&SampleRead'+n+'&2">SampleRead'+n+'</a></td></tr>').join("");
        const table=entries+(attached?'<tr><td>'+link+'</td><td>'+button("解除",show)+'</td></tr>':"");
        const prompt=attached?dialog("detach"):body.slice(body.indexOf("<button"));
        body='<div class="app-cam-form">'+detail+'</div><div>权限策略</div>'+prompt+'<div class="app-cam-table"><div class="app-cam-table__body"><table>'+table+'</table></div></div><div class="app-cam-pagination"><span class="app-cam-pagination__state">已选 0 项，共 '+(4+Number(attached))+' 项</span><button class="app-cam-pagination__nextbtn '+(mode==="compact-paged"?"":"is-disabled")+'">翻页</button></div>';
       }else if(url.pathname.startsWith("/cam/policy/detail/")){
        body=body.replace('roleId=42','roleId='+longRole);
       }
       if(mode==="compact-wrong-menu" && !rolePage)banner=banner.replace(" hidden>APPID",">APPID");
      }
      return new Response('<!doctype html><body><header>'+banner+'</header>'+portal+(mode==="mfa"?'<input type=password>':body)+'</body>',{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});
     });
     const win=new BrowserWindow({width:drawerOnly||drawerLogin?654:840,height:580,webPreferences:{webviewTag:true,backgroundThrottling:!process.env.SKIP_HANDOFF}});
     const mgr=new BrowserGuestManager();
     const ready=new Promise(resolve=>win.webContents.once("did-attach-webview",(_event,w)=>resolve(w)));
     await win.loadURL("data:text/html,"+encodeURIComponent('<webview style="width:100vw;height:100vh" src="'+start+'"></webview>'));
     const guest=await ready;
     assert(mgr.attachGuest("task",guest.id,{active:true,windowId:win.id,workspaceKey:"test",sessionId:ticket.session}).ok);
     win.show();win.focus();await new Promise(r=>setTimeout(r,350));
     const focused=win.isFocused();
     // 长场景只在隔离页模拟输入焦点，不改变产品的焦点门禁。真实宿主交还独立验证。
     if(!process.env.HANDOFF_ONLY) {
       // Only the synthetic foreground fixture opts out of macOS occlusion.
       // Native handoff tests keep the real window visibility and focus events.
       if(process.env.SKIP_HANDOFF)guest.setBackgroundThrottling(false);
       if(!guest.debugger.isAttached()) guest.debugger.attach("1.3");
       await guest.debugger.sendCommand("Emulation.setFocusEmulationEnabled",{enabled:true});
     }
     const fixture={id:win.id,webContents:win.webContents,isDestroyed:()=>win.isDestroyed(),isVisible:()=>win.isVisible(),isMinimized:()=>false,isFocused:()=>true,on(){},off(){}};
     console.log("foreground fixture with real webview, initial native focus",focused);
     const noFocus={...fixture,isFocused:()=>false};
     assert.equal((await executeAuthority(ticket,noFocus,guest,mgr,()=>assert.fail("background"),()=>true)).result,"window_inactive");
     async function run(step,expected,phase="plain"){
      mode=phase; await guest.loadURL(start);guest.focus();
      const t={...ticket,expiresAt:new Date(Date.now()+110000).toISOString(),step,roleId:compact()?longRole:step==="inspect"&&phase==="plain"?"":"42",owned:created?owned:ticket.owned};
      let began=false;
      const x=await executeAuthority(t,fixture,guest,mgr,async obs=>{
       assert.equal(began,false);assert.match(obs.operatorProof,/^[a-f0-9]{64}$/);
       if(phase==="drawer-replaced")await guest.executeJavaScript("const avatar=document.querySelector('.sdk-nav-v2-nav-user-info-account-avatar');avatar.replaceWith(avatar.cloneNode(true))");
       if(phase==="changed-while-begin")await guest.executeJavaScript("document.querySelector('header').innerHTML='<div data-account-id=123456 data-user-id=999999>子用户</div>'");
       if(step==="create"&&compact()){
         const entry=await guest.executeJavaScript("document.querySelector('textarea').value");
         assert.deepEqual(JSON.parse(entry),{version:"2.0",statement:[statement]});
       }
       began=true;assert(obs.complete);assert.equal(obs.roleId,compact()?longRole:"42");assert.equal(Boolean(obs.policy),created);return mode!=="refused";
      },()=>true);
      console.log(step,mode,x.result,x.readbackIssue??"");
      if(x.result!==expected)console.log("fixture state",new URL(guest.getURL()).pathname,await guest.executeJavaScript("document.visibilityState"),mgr.isActiveLocalGuest(guest.id,win.id,ticket.session));
      assert.equal(x.result,expected);
      if(phase==="changed-while-begin")assert.equal(x.readbackIssue,"operator_changed");
      if(phase==="drawer-replaced")assert.equal(x.readbackIssue,"account_unverified");
      if(expected==="observed"&&compact())assert.equal(x.observation.bindings.length,4+Number(attached));
      if(expected!=="observed"&&compact())assert.equal(began,false);
      if(expected==="observed"){assert.match(x.observation.operatorProof,/^[a-f0-9]{64}$/);assert.equal(!!x.observation.policy,created);assert.equal(x.observation.relations.length,Number(attached));assert.equal(began,step!=="inspect")}
     }
     if(drawerOnly){
       guest.setBackgroundThrottling(false);
       assert((await guest.executeJavaScript("innerWidth"))<=768);
       await run("inspect","observed","drawer-root");
       assert.equal(await guest.executeJavaScript("window.toggles"),2);
       await run("inspect","observed","drawer-member");
       await run("inspect","account_changed","drawer-wrong");
       await run("inspect","operator_changed","drawer-drift");
       for(const phase of ["drawer-cover","drawer-duplicate","drawer-mfa"]){
         await run("inspect",phase==="drawer-mfa"?"login_required":"account_unverified",phase);
         assert.equal(await guest.executeJavaScript("window.toggles"),0);
       }
       mode="drawer-root";await guest.loadURL(start);
       await guest.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
       const passive={...ticket,initial:true,roleId:"42",directory:{roleState:"verified",permissionState:"verified",bindings:[],policyState:"absent"}};
       assert.equal((await executeAuthority(passive,noFocus,guest,mgr,()=>assert.fail("unexpected"),()=>true)).result,"window_inactive");
       assert.equal(await guest.executeJavaScript("window.toggles"),0);
       assert.deepEqual(writes,[]);
       await run("create","submission_unknown","drawer-replaced");
       assert.deepEqual(writes,[]);
       for(const op of ["create","attach","detach","delete"])await run(op,"observed","drawer-root");
       assert.deepEqual(writes,["create","attach","detach","delete"]);
       console.log("654px: automatic account and actor, no extra effect");app.exit(0);return;
     }
     if(!process.env.HANDOFF_ONLY){
     // Ignore the real mouse in this isolated WebView while counting page and main-process inputs separately.
     win.setIgnoreMouseEvents(true);
     try{
       await verifyConsoleIdentities({win,fixture,guest,mgr,ticket,executeAuthority,inspectConsoleIdentity,captureIdentityPage,executeManagedReview,show:html=>identityPage=html});
     }finally{win.setIgnoreMouseEvents(false)}
     identityPage="";
     // The document can become hidden between the initial actor check
     // and the first read-only DOM call. Never retry a command after dispatch.
     const evaluate=guest.executeJavaScriptInIsolatedWorld;
     let paintGate=1;
     guest.executeJavaScriptInIsolatedWorld=async function(id,scripts,...extra){
       if(paintGate>0&&scripts[0].code.includes("const s=")&&scripts[0].code.includes("probeOnly")){
         paintGate--;
         return {error:"tab_inactive",commandStarted:false};
       }
       return evaluate.call(this,id,scripts,...extra);
     };
     try{
       await run("inspect","observed","semantic");
       assert.equal(paintGate,0);
       paintGate=100;
       await run("inspect","tab_inactive","semantic");
       assert(paintGate>85);
       assert.deepEqual(writes,[]);
     }finally{guest.executeJavaScriptInIsolatedWorld=evaluate}
     if(process.env.IDENTITY_ONLY){app.exit(0);return}
     if(process.env.REPEAT_AUTHORITY==="1"){
       for(let round=0;round<4;round++){
         for(const variant of ["plain","virtual","compact-ready"]){
           for(const op of ["create","attach","detach","delete"])await run(op,"observed",variant);
         }
       }
       assert.deepEqual(writes,Array.from({length:12},()=>["create","attach","detach","delete"]).flat());
       console.log("48 fixture operations, 48 matching effects and readbacks");
       app.exit(0);return;
     }
     await run("inspect","account_unverified","role-only");
     await run("inspect","operator_unverified","missing-operator");
     await run("inspect","operator_changed","changed-operator");
     await run("inspect","permission_denied","denied");
     await run("inspect","page_loading","loading");
     await run("inspect","observed","semantic");
     assert.deepEqual(writes,[]);
     await run("inspect","observed","compact-ready");
     await run("inspect","observed","compact-portal");
     await run("inspect","account_changed","compact-duplicate");
     await run("inspect","role_mismatch","compact-wrong-role");
     await run("inspect","account_changed","compact-wrong-menu");
     await run("inspect","inventory_incomplete","compact-paged");
     for(const op of ["create","attach","detach","delete"])await run(op,"observed","compact-ready");
     assert.deepEqual(writes.splice(0),["create","attach","detach","delete"]);
     console.log("compact role: four bindings, exact string role ID, trusted account hover, vpc:CreateVpc bounded policy round trip");
     await run("inspect","observed");
     await run("inspect","account_changed","account");
     await run("inspect","login_required","mfa");
     await run("create","control_held","refused");
     const prior=writes.length;
     await run("create","submission_unknown","changed-while-begin");
     assert.equal(writes.length,prior);
     assert.equal(writes.length,0);
     for(const op of ["create","attach","detach","delete"])await run(op,"observed");
     assert.deepEqual(writes,["create","attach","detach","delete"]);
     await run("inspect","observed","virtual");
     await run("create","observed","virtual");
     await run("inspect","editor_unverified","ambiguous");
     await run("inspect","inventory_incomplete","mixed");
     await run("inspect","observed","graphic");
     await run("inspect","navigation_changed","obstructed");
     for(const op of ["attach","detach","delete"])await run(op,"observed","virtual");
     mode="plain";
     assert.deepEqual(writes.splice(4),["create","attach","detach","delete"]);
     console.log("authority readbacks: verified, no live cloud");
     }
     if(process.env.SKIP_HANDOFF){app.exit(0);return}
     const previousWrites=writes.slice();
     if(drawerLogin)mode="drawer-root";
     if(delayed)mode="late";
     // 本人验证使用受控空白页面模拟，登录完成前不允许发出任何写操作。
     const marks=new Map(),key=randomBytes(32).toString("hex"),token=randomBytes(24).toString("hex");
     const attachedLogin=once(win.webContents,"did-attach-webview");
       await win.webContents.executeJavaScript("document.querySelector('webview').remove();const target=document.createElement('webview');target.style='width:100vw;height:100vh';target.src="+JSON.stringify(ticket.login)+";document.body.appendChild(target);");
     const [,landing]=await attachedLogin;
     await new Promise(r=>setTimeout(r,400));
     win.on("blur",()=>console.log("fixture window blur"));win.on("focus",()=>console.log("fixture window focus"));
     landing.on("did-navigate",(_e,url)=>console.log("fixture navigation",new URL(url).pathname));
     win.show();win.focus();landing.focus();
     if(passiveLogin){
       const focused=win.isFocused.bind(win);
       win.isFocused=()=>!loseFocus&&focused();
     }
     // 登录经过多个文档。挂载到原标签后逐页验证，登录中转和陌生网页均不允许注入探针。
     const switchWindow=process.env.SWITCH_WINDOW==="1";
     const closePanel=process.env.CLOSE_PANEL==="1";
     const returnURL=process.env.REDIRECT_LOGIN==="1"&&!passiveLogin&&!directoryOnReturn?start:root+"/?from=fixture";
     const redirects=["/forward","/verify","/callback"].map(path=>ticket.login+path+"?s_url=fixture");
     for(const url of redirects){
       assert.equal(ticketLocation(ticket.start,url,ticket.login,ticket.vendor),"login");
       assert.equal(ticketLocation(ticket.start,url,undefined,ticket.vendor),"other");
       assert.equal(ticketLocation(ticket.start,url,ticket.login,"aliyun"),"other");
     }
     for(const url of ["https://cloud.tencent.com:8443/login/verify","http://cloud.tencent.com/login/verify",ticket.login+"/verify/other",ticket.login+"/forwarded","https://cloud.tencent.com.invalid/login/verify"]){
       assert.equal(ticketLocation(ticket.start,url,ticket.login,ticket.vendor),"other");
     }
     if(!closePanel&&!switchWindow){
       const evaluate=landing.executeJavaScriptInIsolatedWorld;
       let reads=0;
       landing.executeJavaScriptInIsolatedWorld=async()=>{reads++;throw Error("unexpected probe")};
       try{
         for(const url of [...redirects,ticket.login+"/verify/other",ticket.login+"/forwarded","https://cloud.tencent.com.invalid/login/verify"]){
           await landing.loadURL(url);
           assert.equal(await authorityPageStatus(ticket,landing,false),redirects.includes(url)?"login":"changed",new URL(url).pathname);
         }
         assert.equal(reads,0);
       }finally{landing.executeJavaScriptInIsolatedWorld=evaluate}
       await landing.loadURL(ticket.login);
     }
     const control=new BrowserGuestManager();
     let roleLoads=0, pauseOnce=delayed, roleReady=false;
     landing.on("did-start-navigation",(_event,url)=>{
       if(url!==start+"/role/detail?roleId=42")return;
       roleLoads++;
       if(pauseOnce){
         pauseOnce=false;
         // 短暂失焦发生在角色页面跳转中。旧票据不得继续，原窗口恢复后只能领取一次盘点。
         win.emit("blur");
       }
     });
     const opens=[],outcomes=[],waits=[],finished=Promise.withResolvers();
     const expectedWaits=Array.from({length:directoryOnReturn?2:1},()=>["window_inactive","login_required"]).flat();
     const verified=()=>passiveLogin||directoryOnReturn&&(!delayed||roleReady);
     const notify=win.webContents.send.bind(win.webContents);
     win.webContents.send=(channel,payload,...args)=>{
       if(channel==="rexyn:console:open"){
         if(!payload.tab_id ||payload.session_id!==ticket.session){finished.reject(Error("missing original session tab"));return}
         if(opens.length===0) assert(control.attachGuest(payload.tab_id,landing.id,{active:true,windowId:win.id,workspaceKey:"test",sessionId:ticket.session}).ok);
         else assert.equal(opens[0],payload.tab_id);
         opens.push(payload.tab_id);
       }
       return notify(channel,payload,...args);
     };
     let issue=true,rev=10,blurCount=0,checkedBlur=0,policyRechecks=0;
     win.on("blur",()=>blurCount++);
     function restoreFixture(){
        assert(blurCount>checkedBlur,"lost focus without a native blur");
        checkedBlur=blurCount;
        assert(checkedBlur<=6,"unexpected focus loop");
        assert.deepEqual(writes,previousWrites);
        if(!win.isFocused())setTimeout(()=>{win.show();win.focus();landing.focus()},230);
     }
     const server=createServer(async(req,res)=>{
       try{
        if(!req.url.startsWith("/api/v2/access/workspace/console/authority/")){res.writeHead(204);res.end();return}
        let raw="";for await(const part of req)raw+=part;
        const proof=req.headers["x-rexyn-access"];
        assert.equal(req.headers.authorization,"Bearer "+token);
        assert.equal(marks.get(proof),[req.method,req.url,raw].join("|"));
        marks.delete(proof);
        const body=JSON.parse(raw),stage=req.url.split("/").at(-1);
        if(stage==="claim"){
          if(!issue){res.writeHead(204);res.end();return}
          assert.deepEqual(body.sessions,[ticket.session]);issue=false;
          const extra=verified()?{initial:true,directory:{roleState:"verified",permissionState:"verified",bindings:[],policyState:"absent"}}:{};
          res.end(JSON.stringify({...ticket,...extra,roleId:"42",version:rev,expiresAt:new Date(Date.now()+110000).toISOString()}));return;
        }
        assert.equal(body.id,ticket.id);assert.equal(body.version,rev);assert.equal(body.digest,ticket.digest);
        if(stage==="returned"){
          assert.equal(body.session,ticket.session);
          if(body.waitFor){
            assert(!passiveLogin,"passive inspection reported "+body.waitFor);
            if(!closePanel&&(!switchWindow||waits.length>=expectedWaits.length)){
              assert.equal(body.waitFor,"window_inactive");
              assert(!win.isFocused());
              restoreFixture();
              res.end(JSON.stringify({state:"attention",version:++rev,issue:body.waitFor}));
              return;
            }
            assert.equal(outcomes.length,1);
            waits.push(body.waitFor);
            res.end(JSON.stringify({state:"attention",version:++rev,issue:body.waitFor}));
            if(closePanel){
              assert.deepEqual(waits,["panel_unavailable"]);
              finished.resolve();
            }else{
              assert(switchWindow);
              assert.equal(body.waitFor,expectedWaits[waits.length-1]);
              assert.equal(landing.getURL(),ticket.login);
              assert.deepEqual(writes,previousWrites);
              if(body.waitFor==="window_inactive")setTimeout(()=>{win.show();win.focus();landing.focus()},230);
              else if(waits.length<expectedWaits.length)setTimeout(()=>win.hide(),230);
              else setTimeout(()=>landing.loadURL(returnURL),240);
            }
            return;
          }
          if(outcomes.length===1){
            assert.equal(landing.getURL(),returnURL);
            assert.equal(outcomes[0],"login_required");
          }else{
            const prior=outcomes.at(-1);
            assert(["window_inactive","role_unverified"].includes(prior));
            const url=landing.getURL();
            assert([returnURL,start+"/policy",start+"/role/detail?roleId=42"].includes(url));
            if(prior==="role_unverified"){
              assert(roleReady,"requeued without new evidence");
              assert.equal(url,start+"/role/detail?roleId=42");
            }
            if(url===start+"/policy")policyRechecks++;
            assert(win.isFocused()||verified());
          }
          outcomes.push("returned");issue=true;
          res.end(JSON.stringify({state:"queued",version:++rev}));return;
        }
        assert.equal(stage,"report");
        outcomes.push(body.result);
        if(outcomes.length===1){
          assert.equal(body.result,"login_required");
          res.end(JSON.stringify({state:"attention",version:++rev,issue:body.result}));
          if(closePanel){
            setTimeout(()=>win.webContents.executeJavaScript("document.querySelector('webview').remove()"),180);
            return;
          }
          if(switchWindow){setTimeout(()=>win.hide(),240);return}
          setTimeout(async()=>{
            loseFocus=passiveLogin;
            if(process.env.REDIRECT_LOGIN==="1"){
              for(const url of redirects.slice(0,2)){
                await landing.loadURL(url);
                // 每个中转页跨过一次桌面轮询，不能提前交还或销毁等待。
                await new Promise(r=>setTimeout(r,3400));
                assert.deepEqual(outcomes,["login_required"]);
                assert.deepEqual(writes,previousWrites);
              }
            }
            await landing.loadURL(returnURL);
            const visible=await authorityPageReady(ticket,landing);
            console.log("handoff flags",visible,win.isFocused(),control.isActiveLocalGuest(landing.id,win.id,ticket.session));
          },300);return;
        }
        assert.equal(outcomes.at(-2),"returned","report without versioned handoff");
        if(body.result==="window_inactive"){
          assert(!passiveLogin);
          restoreFixture();
          res.end(JSON.stringify({state:"attention",version:++rev,issue:body.result}));
          return;
        }
        if(delayed&&body.result==="role_unverified"){
          assert(!roleReady&&outcomes.includes("window_inactive"));
          assert.equal(roleLoads,1);
          res.end(JSON.stringify({state:"attention",version:++rev,issue:body.result}));
          setTimeout(async()=>{
             roleReady=true;
             await landing.executeJavaScript("document.body.insertAdjacentHTML('beforeend','<div>qcs::cam::uin/123456:roleName/role-one</div><div>共 0 项</div>')");
             landing.emit("did-stop-loading");
          },450);return;
        }
        assert.equal(body.result,"observed");assert.equal(body.observation.roleId,"42");
        if(passiveLogin){
          assert(!win.isFocused());
          assert.equal(landing.getURL(),returnURL);assert.equal(roleLoads,0);
          assert.deepEqual(await landing.executeJavaScript("window.inputs"),[]);
          assert.equal(body.observation.passive,true);
          assert.equal(body.observation.sdkBindings,true);
          assert.match(body.observation.operatorProof,/^[0-9a-f]{64}$/);
          console.log("signed passive login readback without navigation, events or writes");
        }else if(directoryOnReturn){
          assert.equal(landing.getURL(),delayed?start+"/role/detail?roleId=42":returnURL);
          assert.equal(roleLoads,delayed?1:0);
          assert.equal(body.observation.passive,true);
          assert.equal(body.observation.sdkBindings,true);
          assert.match(body.observation.operatorProof,/^[0-9a-f]{64}$/);
          console.log("signed SDK return observed on original document, no policy navigation");
        }else assert.equal(landing.getURL(),start+"/policy");
        res.end(JSON.stringify({state:"review",version:++rev}));finished.resolve();
       }catch(err){finished.reject(err);if(!res.headersSent)res.writeHead(500);if(!res.writableEnded)res.end()}
     });
     server.listen(0,"127.0.0.1");await once(server,"listening");
     process.env.REXYN_BRIDGE_PORT=String(server.address().port);
     process.env.REXYN_BRIDGE_TOKEN=token;
     drainPendingConsoleOpens(win.webContents.id,ticket.session);
     startRexynConsoleExecutor({manager:control,main:id=>id===win.webContents.id,supervisor:{status:()=>({mode:"managed",running:true,pid:process.pid}),sign:(m,u,b)=>{const tag=signAccessRequest(key,m,u,b);marks.set(tag,[m,u,b].join("|"));return tag;}}});
     let timer;
     try{
       await Promise.race([finished.promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("authority handoff timeout "+outcomes)),26000)})]);
     }finally{
       clearTimeout(timer);
       stopRexynConsoleExecutor();server.close();
     }
     if(switchWindow||closePanel)console.log("signed visibility without grant",waits.join(" -> "));
     if(switchWindow)assert.deepEqual(waits,expectedWaits);
     if(closePanel)assert.deepEqual(waits,["panel_unavailable"]);
     assert.equal(outcomes[0],"login_required");
     if(closePanel)assert.deepEqual(outcomes,["login_required"]);
     else{
       assert.equal(outcomes.at(-1),"observed");
       assert.equal(outcomes.filter(x=>x==="observed").length,1);
       assert.equal(outcomes.filter(x=>x==="role_unverified").length,Number(delayed));
       assert.equal(outcomes.filter(x=>x==="returned").length,1+Number(delayed)+outcomes.filter(x=>x==="window_inactive").length);
     }
     if(policyRechecks)console.log("signed policy readbacks after OS focus returns",policyRechecks);
     if(delayed){
       assert(roleReady&&outcomes.includes("window_inactive"));
       assert.equal(roleLoads,1+policyRechecks,"no reload while waiting for role evidence");
       console.log("late role proof: blur paused, no stale input, one readback after role became visible");
     }
     if(drawerLogin){
       assert.equal(await landing.executeJavaScript("window.toggles"),2);
       assert.equal(landing.getURL(),start+"/policy");
       assert.equal(outcomes.filter(x=>x==="login_required").length,1);
     }
     assert.equal(opens.length,1);
     assert.deepEqual(writes,previousWrites);
     if(!closePanel)console.log("signed login handoff: single original tab, observed role and policies, no extra grant");
     app.exit(0)
   }).catch(e=>{console.error(e);app.exit(1)});
   `,
      },
    });
    const p = spawn(require("electron"), [main], {
      env: {
        HOME: dir,
        PATH: process.env.PATH,
        TMPDIR: dir,
        LANG: "en_US.UTF-8",
        SWITCH_WINDOW: process.env.REXYN_SWITCH_WINDOW,
        REDIRECT_LOGIN: process.env.REXYN_REDIRECT_LOGIN,
        PASSIVE_LOGIN: process.env.REXYN_BACKGROUND,
        DIRECTORY_ON_RETURN: process.env.REXYN_HANDOFF_DIRECTORY,
        CLOSE_PANEL: process.env.REXYN_CLOSE_PANEL,
        IDENTITY_ONLY: process.env.REXYN_IDENTITY_ONLY,
        REPEAT_AUTHORITY: process.env.REXYN_REPEAT_AUTHORITY,
        LATE_ROLE: process.env.REXYN_DELAYED_ROLE,
        SKIP_HANDOFF: process.env.REXYN_SKIP_HANDOFF,
        HANDOFF_ONLY: process.env.REXYN_HANDOFF_ONLY,
        ACCOUNT_DRAWER: process.env.REXYN_ACCOUNT_DRAWER,
      },
      stdio: "inherit",
      timeout: process.env.REXYN_REPEAT_AUTHORITY==="1"?340000:175000,
    });
    const code = await new Promise((resolve, reject) => {
      p.once("exit", resolve);
      p.once("error", reject);
    });
    assert.equal(code, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
await verify();
