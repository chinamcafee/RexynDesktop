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
   import {mainProcessOnly} from "./packages/desktop/src/main/consoleWorkflows.ts";
   import {executeAuthority,parseAuthorityTicket,authorityPageReady} from "./packages/desktop/src/main/rexyn-console-takeover/review.ts";
   app.setPath("userData",__dirname+"/profile");
   app.commandLine.appendSwitch("disable-background-networking");
   app.whenReady().then(async()=>{
     const root="https://console.cloud.tencent.com",start=root+"/cam",target=start+"/role",version=1;
     const policy={name:"rexyn-grant-demo1",account:"123456",role:"role-one",until:new Date(Date.now()+3600000).toISOString(),document:JSON.stringify({version:"2.0",statement:[{action:["example:read"],resource:["test"]}]})};
     const ticket={id:"authority-one",step:"inspect",job:"retire-one",session:"sess_demo",identity:"test:unit",region:"one",vendor:"tencent",start,target,login:"https://cloud.tencent.com/login",deploymentId:"source",label:"Role",driver:"cam-role-v1",version,expiresAt:new Date(Date.now()+114000).toISOString(),digest:"a".repeat(64),policy,owned:{id:"",name:""}};
     const owned={id:"99",name:policy.name,version:"1"};
     assert(mainProcessOnly("/api/v2/access/workspace/console/authority/claim"));
     assert(parseAuthorityTicket(ticket));
     for(const change of [{start:start+"/unknown"},{step:"other"},{expiresAt:new Date(0).toISOString()},{driver:"not-bound"},{session:""},{vendor:"other"}])assert(!parseAuthorityTicket({...ticket,...change}));
     let created=false,attached=false,mode="plain",writes=[];
     const link='<a href="/cam/policy/detail/99&rexyn-grant-demo1&2&Local">rexyn-grant-demo1</a>';
     const role='<a href="/cam/role/detail?roleId=42">role-one</a>';
     const button=(label,fn)=>'<button onclick="'+fn+'">'+label+'</button>';
     const send=action=>"fetch('/fixture/"+action+"')";
     const show="document.querySelector('section').hidden=false";
     const dialog=(step,body="")=>'<section role="dialog" hidden>'+body+" "+step+" 删除 解除 rexyn-grant-demo1 "+button("确定",send(step))+'</section>';
     await session.defaultSession.protocol.handle("https",req=>{
      const url=new URL(req.url);
      if(url.origin+url.pathname===ticket.login)return new Response("<body><input type=password></body>",{headers:{"Content-Type":"text/html"}});
      if(url.origin!==root)return new Response("",{status:403});
      let body="fixture";
      if(url.pathname.startsWith("/fixture/")){
       const step=url.pathname.split("/").pop();writes.push(step);
       if(step==="create")created=true;
       if(step==="attach")attached=true;
       if(step==="detach")attached=false;
       if(step==="delete")created=false;
       return new Response("ok");
      }
      if(url.pathname==="/cam/role")body=role;
      if(url.pathname==="/cam/role/detail")body="qcs::cam::uin/123456:roleName/role-one 共 "+Number(attached)+" 项"+
        (attached?'<table><tr><td>'+link+'</td><td>'+button("解除",show)+'</td></tr></table>'+dialog("detach"):
         button("授权",show)+dialog("attach",'<input placeholder="支持搜索策略名称/描述/备注"><table><tr><td>rexyn-grant-demo1</td><td><input type="checkbox"></td></tr></table>'));
      if(url.pathname==="/cam/policy")body='<input placeholder="搜索策略名称/描述/备注">共 '+Number(created)+' 项'+
        (created?'<table><tr><td>'+link+'</td><td>'+button("删除",show)+'</td></tr></table>'+dialog("delete"):"暂无数据");
      if(url.pathname.startsWith("/cam/policy/detail/"))body="版本 1（当前） rexyn-grant-demo1 <pre>"+policy.document+"</pre>"+button("策略用法","")+ "共 "+Number(attached)+" 项"+(attached?"<table><tr><td>"+role+"</td></tr></table>":"暂无数据");
      if(url.pathname==="/cam/policy/createV2")body='<label><input type="radio">空白模板</label>'+button("下一步","")+'<input placeholder="请输入策略名"><textarea aria-label="Editor content"></textarea>'+button("完成",send("create"));
      const real=mode==="virtual"||mode==="mixed"||mode==="ambiguous"||mode==="graphic"||mode==="obstructed";
      let banner=mode==="account"?"100000":"123456";
      if(real){
       // 角色详情展示 ARN，标题栏可能只有另一个口径的产品编号；登录后直接去已知角色。
       banner=url.pathname==="/cam/role/detail"?"APPID 234567":'<button aria-label="账号信息" onmouseover="document.querySelector(&quot;aside&quot;).hidden=false">账号</button><aside hidden data-uin="123456">UIN 123456</aside>';
       if(mode==="virtual")banner=banner.replace('<button aria-label="账号信息"','<p').replace('>账号</button>','>主账号</p>');
       if(url.pathname==="/cam/role")body="not the target";
       if(url.pathname==="/cam/role/detail" && !attached) body=body.replace("共 0 项","暂无关联");
       if(url.pathname.startsWith("/cam/policy/detail/")){
        const doc=JSON.stringify(policy.document);
        body='版本 1（当前） rexyn-grant-demo1 <button role="radio" onclick="document.getElementById(&quot;doc&quot;).hidden=false">{ } JSON</button><div id="doc" hidden class="monaco-editor"><div class="view-lines">{ &quot;vers</div><textarea aria-label="Editor content">truncated</textarea></div>'+
          '<script>const m={getValue:()=>'+doc+'};window.monaco={editor:{getModels:()=>'+(mode==="ambiguous"?'[m,m]':'[m]')+'}};<\/script>'+
          button("策略用法","")+'<table><tr><td>版本 1（当前）</td></tr></table><h3><span>作为权限策略使用</span></h3>'+
          (attached?"共 1 项<table><tr><td>"+role+"</td></tr></table>":"此策略尚未用作任何用户或用户组或角色的权限策略");
        if(mode==="mixed")body+="<table><tr><td>另一身份</td></tr></table>";
       }
      }
      if((mode==="graphic"||mode==="obstructed")&&url.pathname.startsWith("/cam/policy/detail/")){
        body=body.replace('<button role="radio" onclick="','<button type="button" aria-label="JSON" role="radio" onclick="if(event.isTrusted)').replace('>{ } JSON</button>','><svg height="20" width="28"></svg></button>');
        if(mode==="obstructed"){
         banner="123456";
         body+='<div style="position:fixed;inset:0;z-index:9999"></div>';
        }
      }
      return new Response('<!doctype html><body><header>'+banner+'</header>'+(mode==="mfa"?'<input type=password>':body)+'</body>',{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});
     });
     const win=new BrowserWindow({width:840,height:580,webPreferences:{webviewTag:true}});
     const mgr=new BrowserGuestManager();
     const ready=new Promise(resolve=>win.webContents.once("did-attach-webview",(_event,w)=>resolve(w)));
     await win.loadURL("data:text/html,"+encodeURIComponent('<webview style="width:100vw;height:100vh" src="'+start+'"></webview>'));
     const guest=await ready;
     assert(mgr.attachGuest("task",guest.id,{active:true,windowId:win.id,workspaceKey:"test",sessionId:ticket.session}).ok);
     win.show();win.focus();await new Promise(r=>setTimeout(r,350));
     const focused=win.isFocused();
     // 长场景只在隔离页模拟输入焦点，不改变产品的焦点门禁。真实宿主交还独立验证。
     if(!process.env.HANDOFF_ONLY) {
       if(!guest.debugger.isAttached()) guest.debugger.attach("1.3");
       await guest.debugger.sendCommand("Emulation.setFocusEmulationEnabled",{enabled:true});
     }
     const fixture={id:win.id,webContents:win.webContents,isDestroyed:()=>win.isDestroyed(),isVisible:()=>win.isVisible(),isMinimized:()=>false,isFocused:()=>true,on(){},off(){}};
     console.log("foreground fixture with real webview, initial native focus",focused);
     const noFocus={...fixture,isFocused:()=>false};
     assert.equal((await executeAuthority(ticket,noFocus,guest,mgr,()=>assert.fail("background"),()=>true)).result,"control_held");
     async function run(step,expected,phase="plain"){
      mode=phase; await guest.loadURL(start);guest.focus();
      const t={...ticket,step,roleId:step==="inspect"&&phase==="plain"?"":"42",owned:created?owned:ticket.owned};
      let began=false;
      const x=await executeAuthority(t,fixture,guest,mgr,async obs=>{
       assert.equal(began,false);began=true;assert(obs.complete);assert.equal(obs.roleId,"42");assert.equal(Boolean(obs.policy),created);return mode!=="refused";
      },()=>true);
      console.log(step,mode,x.result);
      assert.equal(x.result,expected);
      if(expected==="observed"){assert.equal(!!x.observation.policy,created);assert.equal(x.observation.relations.length,Number(attached));assert.equal(began,step!=="inspect")}
     }
     if(!process.env.HANDOFF_ONLY){
     await run("inspect","observed");
     await run("inspect","account_changed","account");
     await run("inspect","login_required","mfa");
     await run("create","control_held","refused");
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
     // 本人验证使用受控空白页面模拟，登录完成前不允许发出任何写操作。
     const marks=new Map(),key=randomBytes(32).toString("hex"),token=randomBytes(24).toString("hex");
     const attachedLogin=once(win.webContents,"did-attach-webview");
       await win.webContents.executeJavaScript("document.querySelector('webview').remove();const target=document.createElement('webview');target.style='width:100vw;height:100vh';target.src="+JSON.stringify(ticket.login)+";document.body.appendChild(target);");
     const [,landing]=await attachedLogin;
     await new Promise(r=>setTimeout(r,400));
     win.on("blur",()=>console.log("fixture window blur"));win.on("focus",()=>console.log("fixture window focus"));
     landing.on("did-navigate",(_e,url)=>console.log("fixture navigation",new URL(url).pathname));
     win.show();win.focus();landing.focus();
     const control=new BrowserGuestManager();
     const opens=[],outcomes=[],finished=Promise.withResolvers();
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
     let issue=true,rev=10;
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
          res.end(JSON.stringify({...ticket,roleId:"42",version:rev,expiresAt:new Date(Date.now()+110000).toISOString()}));return;
        }
        assert.equal(body.id,ticket.id);assert.equal(body.version,rev);assert.equal(body.digest,ticket.digest);
        if(stage==="returned"){
          assert.equal(body.session,ticket.session);
          assert.equal(landing.getURL(),root+"/?from=fixture");
          assert.deepEqual(outcomes,["login_required"]);
          outcomes.push("returned");issue=true;
          res.end(JSON.stringify({state:"queued",version:++rev}));return;
        }
        assert.equal(stage,"report");
        outcomes.push(body.result);
        if(outcomes.length===1){
          assert.equal(body.result,"login_required");
          res.end(JSON.stringify({state:"attention",version:++rev,issue:body.result}));
          setTimeout(async()=>{
            await landing.loadURL(root+"/?from=fixture");
            const visible=await authorityPageReady(ticket,landing);
            console.log("handoff flags",visible,win.isFocused(),control.isActiveLocalGuest(landing.id,win.id,ticket.session));
          },300);return;
        }
        assert.equal(body.result,"observed");assert.equal(body.observation.roleId,"42");assert.equal(landing.getURL(),start+"/policy");
        res.end(JSON.stringify({state:"review",version:++rev}));finished.resolve();
       }catch(err){finished.reject(err);res.writeHead(500);res.end()}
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
     assert.deepEqual(outcomes,["login_required","returned","observed"]);
     assert.equal(opens.length,2);
     assert.deepEqual(writes,previousWrites);
     console.log("signed login handoff: single original tab, observed role and policies, no extra grant");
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
        SKIP_HANDOFF: process.env.REXYN_SKIP_HANDOFF,
        HANDOFF_ONLY: process.env.REXYN_HANDOFF_ONLY,
      },
      stdio: "inherit",
      timeout: 100000,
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
