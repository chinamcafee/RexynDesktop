import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
const require = createRequire(import.meta.url);

async function verify() {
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
   import {BrowserGuestManager} from "./packages/desktop/src/main/browserView/browserGuestManager.ts";
   import {mainProcessOnly} from "./packages/desktop/src/main/consoleWorkflows.ts";
   import {executeAuthority,parseAuthorityTicket} from "./packages/desktop/src/main/rexyn-console-takeover/review.ts";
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
      return new Response('<!doctype html><body><header>'+(mode==="account"?"100000":"123456")+'</header>'+(mode==="mfa"?'<input type=password>':body)+'</body>',{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});
     });
     const win=new BrowserWindow({width:840,height:580,webPreferences:{webviewTag:true}});
     const mgr=new BrowserGuestManager();
     const ready=new Promise(resolve=>win.webContents.once("did-attach-webview",(_event,w)=>resolve(w)));
     await win.loadURL("data:text/html,"+encodeURIComponent('<webview style="width:100vw;height:100vh" src="'+start+'"></webview>'));
     const guest=await ready;
     assert(mgr.attachGuest("task",guest.id,{active:true,windowId:win.id,workspaceKey:"test",sessionId:ticket.session}).ok);
     win.show();win.focus();await new Promise(r=>setTimeout(r,350));
     const focused=win.isFocused();
     const fixture={id:win.id,webContents:win.webContents,isDestroyed:()=>win.isDestroyed(),isVisible:()=>win.isVisible(),isMinimized:()=>false,isFocused:()=>true,on(){},off(){}};
     console.log("foreground fixture with real webview, initial native focus",focused);
     const noFocus={...fixture,isFocused:()=>false};
     assert.equal((await executeAuthority(ticket,noFocus,guest,mgr,()=>assert.fail("background"),()=>true)).result,"control_held");
     async function run(step,expected,phase="plain"){
      mode=phase; await guest.loadURL(start);guest.focus();
      const t={...ticket,step,roleId:step==="inspect"?"":"42",owned:created?owned:ticket.owned};
      let began=false;
      const x=await executeAuthority(t,fixture,guest,mgr,async obs=>{
       assert.equal(began,false);began=true;assert(obs.complete);assert.equal(obs.roleId,"42");assert.equal(Boolean(obs.policy),created);return mode!=="refused";
      },()=>true);
      console.log(step,mode,x.result);
      assert.equal(x.result,expected);
      if(expected==="observed"){assert.equal(!!x.observation.policy,created);assert.equal(x.observation.relations.length,Number(attached));assert.equal(began,step!=="inspect")}
     }
     await run("inspect","observed");
     await run("inspect","account_changed","account");
     await run("inspect","login_required","mfa");
     await run("create","control_held","refused");
     assert.equal(writes.length,0);
     for(const op of ["create","attach","detach","delete"])await run(op,"observed");
     assert.deepEqual(writes,["create","attach","detach","delete"]);
     console.log("authority readbacks: verified, no live cloud");
     app.exit(0)
   }).catch(e=>{console.error(e);app.exit(1)});
   `,
      },
    });
    const p = spawn(require("electron"), [main], {
      env: { HOME: dir, PATH: process.env.PATH, TMPDIR: dir, LANG: "en_US.UTF-8" },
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
