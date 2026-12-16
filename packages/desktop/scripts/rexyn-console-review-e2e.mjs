// Real Electron guest, isolated profile, in-memory HTTPS fixture. No cloud credentials or network.
import { build } from "esbuild";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const dir = await mkdtemp(join(tmpdir(), "rexyn-review-"));
const main = join(dir, "review.cjs");
try {
  await build({
    bundle: true,
    platform: "node",
    target: "node22",
    outfile: main,
    external: ["electron", "@napi-rs/keyring", "better-sqlite3"],
    define: {
      "import.meta.dirname": JSON.stringify(import.meta.dirname),
      "import.meta.url": JSON.stringify(import.meta.url),
    },
    format: "cjs",
    stdin: {
      resolveDir: process.cwd(),
      loader: "ts",
      contents: `
import assert from "node:assert/strict";
import {app,BrowserWindow,session} from "electron";
import {createServer} from "node:http";
import {once} from "node:events";
import {randomBytes} from "node:crypto";
import {startRexynConsoleExecutor,drainPendingConsoleOpens} from "./packages/desktop/src/main/rexynConsoleExecutor.ts";
import {resolveBridgeBinary,signAccessRequest} from "./packages/desktop/src/main/rexynBridgeSupervisor.ts";
import {BrowserGuestManager} from "./packages/desktop/src/main/browserView/browserGuestManager.ts";
import {applyEmbeddedBrowserPermissionPolicy} from "./packages/desktop/src/main/embeddedBrowserPermissionPolicy.ts";
import {executeManagedReview} from "./packages/desktop/src/main/rexyn-console-takeover/review.ts";
import {consoleLocation,parseReviewTicket} from "./packages/desktop/src/main/consoleWorkflows.ts";
app.setPath("userData",__dirname+"/profile");
assert.equal(resolveBridgeBinary({resourcesDir:__dirname,env:{REXYN_BRIDGE_BIN:process.execPath}}),null);
assert.equal(resolveBridgeBinary({env:{REXYN_BRIDGE_BIN:process.execPath}}),process.execPath);
app.commandLine.appendSwitch("disable-background-networking");
const base="https://control.fixture.invalid";
const ticket={job:"delivery-fixture",id:"assist-a",version:6,digest:"1".repeat(64),vendor:"fourth",identity:"fourth:id",step:"roles",region:"one",session:"sess_1",start:base+"/identity",target:base+"/identity/roles",label:"Roles",account:"100001",subject:"project-role"};
const separateLogin=process.env.REXYN_TEST_SEPARATE_LOGIN==="1";
const entry="https://account.fixture.invalid/login";
const sample={...ticket,login:entry,expiresAt:new Date(Date.now()+50000).toISOString()};
assert(parseReviewTicket(sample));
for(const login of ["http://account.fixture.invalid/login",entry+"?nested",entry+"#hash","https://user@account.fixture.invalid/login","https://account.fixture.invalid:8888/login"])assert(!parseReviewTicket({...sample,login}));
assert.equal(consoleLocation(ticket.start,entry+"?next=app",entry),"login");
for(const url of [entry+"/other","https://account.fixture.invalid.evil/login","https://user@account.fixture.invalid/login","https://account.fixture.invalid/%6cogin"])assert.equal(consoleLocation(ticket.start,url,entry),"other");
assert.equal(consoleLocation(ticket.start,entry),"other");
app.whenReady().then(async()=>{
 // Never touch the real clipboard. Exercise the installed handlers with
 // synthetic permission requests and an isolated store.
 let read,check,prompts=0;
 const control="https://console.cloud.tencent.com";
 await applyEmbeddedBrowserPermissionPolicy({
   setPermissionRequestHandler(fn){read=fn},setPermissionCheckHandler(fn){check=fn},
   setDisplayMediaRequestHandler(){},setDevicePermissionHandler(){},on(){}
 },{
   store:{async load(){return {}},async persist(){assert.fail("unexpected persistence")}},
   logger:{info(){},warn(){}},
   async prompt(q){prompts++;assert.equal(q.permission,"clipboard-read");return q.origin===base?"allow-session":"dismiss"}
 });
 const ask=u=>new Promise(resolve=>read({id:12},"clipboard-read",resolve,{requestingUrl:u}));
 assert.equal(await ask(control+"/home"),false);
 assert.equal(await ask("https://sub.console.cloud.tencent.com/"),false);
 assert.equal(await ask("data:text/plain,synthetic"),false);
 assert.equal(await ask(base+"/view"),true);
 assert.equal(check(null,"clipboard-read",base),true);
 assert.equal(check(null,"clipboard-read",control),false);
 assert.equal(await ask(base+"/next"),true);
 assert.equal(await ask(base+":8080/"),false);
 assert.equal(prompts,4);
 console.log("clipboard: no implicit grant, origin isolation OK");
 let scenario="plain",targets=0;
 await session.defaultSession.protocol.handle("https",req=>{
   const u=new URL(req.url);
   if(u.origin+u.pathname===entry)return new Response("<input type=password>",{headers:{"Content-Type":"text/html"}});
   if(u.origin!==base)return new Response("",{status:403});
   const reached=u.pathname==="/identity/roles";
   if(reached)targets++;
   const art=scenario==="graphical"||scenario==="covered";
   const id=scenario==="wrong-account"?"1100001":"100001";
   const subject=scenario==="wrong-role"?"project-role-copy":"project-role";
   return new Response('<!doctype html><html><body><header>Account <strong>'+id+'</strong></header>'+
     (reached?'<table><tr><td>'+subject+'</td></tr></table>':
        scenario==="login"?'<input type=password>':
        '<a style="display:block;width:100px;height:50px;background:#369;color:white" href="/identity/roles" aria-label="Roles">'+(art?'<svg height="40" width="40"><circle r="12" cx="20" cy="20" fill="white"/></svg>':"Roles")+'</a>')+
     (scenario==="covered"?'<div style="position:absolute;left:0;top:30px;width:150px;height:80px"></div>':"")+
     '</body></html>',{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});
 });
 const background=process.env.REXYN_TEST_REVIEW_BACKGROUND==="1";
 const win=new BrowserWindow({width:560,height:340,show:!background,focusable:!background,title:"Rexyn • isolated guest",webPreferences:{webviewTag:true}});
 let autoSelect=false;
 const signals=[];
 const viewed={windowId:win.id,workspaceKey:"test",sessionId:ticket.session,tabId:"tab",loading:false,currentTask:true};
 const mgr=new BrowserGuestManager(undefined,undefined,undefined,undefined,(visible,owner,tabId,origin)=>{
   signals.push({visible,owner,tabId,origin});
   if(autoSelect && visible && tabId==="tab"){
     setTimeout(async()=>{
       await win.webContents.executeJavaScript("document.querySelector('webview').style.display='flex';document.getElementById('overview').style.display='none'");
       await mgr.reportResidency({...viewed,selected:true,visible:true});
     },75);
   }
 });
 const attached= new Promise(resolve=>win.webContents.once("did-attach-webview",(_event,w)=>resolve(w)));
 await win.loadURL("data:text/html,"+encodeURIComponent('<body style="margin:0"><webview style="width:100vw;height:100vh" src="'+ticket.start+'"></webview></body>'));
 const guest=await attached;
 assert(mgr.attachGuest("tab",guest.id,{active:true,windowId:win.id,workspaceKey:"test",sessionId:ticket.session}).ok);
 if(background){
   win.showInactive();
   assert(!win.isFocused());
 }else{
   win.show();win.focus();
   for(let i=0;i<40&&!win.isFocused();i++)await new Promise(r=>setTimeout(r,50));
 }
 let fixture=win;
 if(!win.isFocused()){
   const locked=await executeManagedReview({...ticket,expiresAt:new Date(Date.now()+60000).toISOString()},win,guest,mgr,async()=>assert.fail("unfocused guest claimed"),()=>true);
   assert.equal(locked.result,"window_changed");
   // Only this fixture simulates a foreground window on a locked/CI Mac.
   // Keep the actual guest, navigation, CDP, hit testing and ownership checks.
   fixture={id:win.id,webContents:win.webContents,isDestroyed:()=>win.isDestroyed(),isVisible:()=>win.isVisible(),isMinimized:()=>win.isMinimized(),isFocused:()=>true,on:win.on.bind(win),off:win.off.bind(win)};
   console.log("review unfocused rejected, foreground simulated in fixture only");
 }else console.log("review native foreground");

 for(const [name,expected,visits] of [
   ["plain","reviewed",1],["graphical","reviewed",1],["covered","control_unavailable",0],
   ["wrong-account","subject_unverified",0],["wrong-role","subject_unverified",1],["login","login_required",0],
   ["session","window_changed",0],["stale","window_changed",0],["drift","window_changed",0]
 ]){
  scenario=name;
  await guest.loadURL(ticket.start);
  await win.webContents.executeJavaScript("document.querySelector('webview').focus()");
  guest.focus();
  if(fixture!==win){
   if(!guest.debugger.isAttached())guest.debugger.attach("1.3");
   await guest.debugger.sendCommand("Emulation.setFocusEmulationEnabled",{enabled:true});
  }
  const before=targets;
  // Chromium can finish navigation before giving the new renderer focus.
  // Wait only for the initial fixture, never reacquire after begin/dispatch.
  const ready=()=>guest.executeJavaScript("document.readyState==='complete'&&document.hasFocus()&&document.visibilityState==='visible'");
  for(let i=0;i<30&&!(await ready());i++)await new Promise(resolve=>setTimeout(resolve,50));
  assert(await ready(),"guest not ready: "+name);
  assert(fixture.isFocused(),"foreground lost before "+name);
  let begins=0;
  const result=await executeManagedReview({...ticket,session:name==="session"?"other":ticket.session,expiresAt:new Date(Date.now()+60000).toISOString()},fixture,guest,mgr,async (w,g)=>{
    begins++;
    assert.equal(w,win.id);assert.equal(g,guest.id);
    assert(!mgr.reserveConsoleGuest(g,w,ticket.session,()=>true));
    const command=await mgr.execute({...mgr.getTabOwner("tab"),requestId:"test",...{browserId:"legacy-iab"}},{method:"snapshot",tabId:"tab"});
    assert.equal(command.error?.sideEffect,"none");
    if(name==="drift") await guest.loadURL(base+"/untrusted");
    return name!=="stale";
  },()=>true);
  if(result.result!==expected)console.log("fixture state",name,"begins",begins,"window",fixture.isFocused(),"guest",await ready());
  assert.equal(result.result,expected,name+" got "+JSON.stringify(result));
  assert.equal(targets-before,visits);
  assert.equal(result.computer,name==="graphical"?1:0);
  assert.equal(begins,name==="session"?0:1);
  assert.deepEqual(Object.keys(result).sort(),["browser","computer","result"]);
  console.log("review",name,result.result,"navigations",targets-before);
 }
 // A normal tab acquired by Browser Use must become visible again even if
 // another same-origin overview was selected after the initial claim.
 if(!background){
  const owner={...mgr.getTabOwner("tab"),browserId:"legacy-iab",browserGeneration:0};
  const issue=(id,method,extra={})=>mgr.execute({...owner,requestId:id},{method,tabId:"tab",...extra});
  assert((await issue("claim","claimTab")).ok);
  await win.webContents.executeJavaScript("document.body.insertAdjacentHTML('beforeend','<main id=overview>Overview</main>');document.querySelector('webview').style.display='none'");
  await mgr.reportResidency({...viewed,selected:false,visible:false});
  signals.length=0;
  await issue("query","getState");
  assert.equal(signals.length,0);
  autoSelect=true;
  const checked=await issue("action","evaluate",{expression:"document.visibilityState"});
  assert.equal(signals.length,1,"foreground request must select actual guest");
  assert.equal(signals[0].origin,"user");
  assert.equal(signals[0].tabId,"tab");
  assert(checked.ok && checked.value==="visible",JSON.stringify(checked));
  autoSelect=false;
  await mgr.reportResidency({...viewed,selected:false,visible:false});
  const blocked=await issue("no-ack","evaluate",{expression:"window.neverSent=1"});
  assert.equal(blocked.error?.sideEffect,"none");
  assert(!await guest.executeJavaScript("window.neverSent"));
  signals.length=0;
  await mgr.reportResidency({...viewed,currentTask:false,selected:false,visible:false});
  await issue("background","evaluate",{expression:"document.title"});
  assert.equal(signals.length,0,"other conversation must not be revealed");
  await mgr.reportResidency({...viewed,selected:true,visible:true});
  console.log("follow: current human tab, visibility barrier, no-input on lost acknowledgement, background isolation");
 }
 // Real loopback fetch + signature bytes, while using a disposable local Bridge fixture.
 scenario="plain";
 if(separateLogin) ticket.login=entry;
 await guest.loadURL(separateLogin?entry+"?next=app":ticket.start);
 const token=randomBytes(24).toString("hex");
 const signingKey=randomBytes(32).toString("hex");
 const marks=new Map();
 const paths=[];
 const complete=Promise.withResolvers();
 const opened=[];
 const send=win.webContents.send.bind(win.webContents);
 win.webContents.send=(channel,payload,...rest)=>{
   if(channel==="rexyn:console:open"){
     assert.equal(payload.session_id,ticket.session);
     assert.equal(payload.url,ticket.start);
     assert.equal(payload.task_id,ticket.id);
     opened.push(payload.task_id);
   }
   return send(channel,payload,...rest);
 };
 drainPendingConsoleOpens(win.webContents.id,"other-session");
 setTimeout(()=>drainPendingConsoleOpens(win.webContents.id,ticket.session),160);
 const navigationCount=targets;
 const server=createServer(async(req,res)=>{
  try{
    const phase=req.url.split("/").at(-1);
    if(!["claim","begin","report"].includes(phase)||paths.includes("report")){res.writeHead(204);res.end();return;}
    assert.equal(req.headers.authorization,"Bearer "+token);
    let raw="";for await(const part of req)raw+=part;
    const proof=req.headers["x-rexyn-access"];
    assert.equal(marks.get(proof),[req.method,req.url,raw].join("|"));
    marks.delete(proof);
    const body=JSON.parse(raw);
    paths.push(phase);
    if(phase==="claim"){
      assert.deepEqual(body,{});
      res.end(JSON.stringify({...ticket,expiresAt:new Date(Date.now()+60000).toISOString()}));
    }else if(phase==="begin"){
      assert.equal(body.window,win.id);assert.equal(body.guest,guest.id);assert.equal(body.version,ticket.version);
      res.end(JSON.stringify({version:ticket.version+1}));
    }else{
      assert.equal(body.job,ticket.job);assert.equal(body.digest,ticket.digest);
      assert(!raw.includes(ticket.start));assert(!raw.includes(ticket.account));
      if(fixture===win){assert.equal(body.version,ticket.version+1);assert.equal(body.result,separateLogin?"login_required":"reviewed");if(separateLogin){assert.equal(body.computer,0);assert.equal(body.browser,1);assert.equal(targets,navigationCount);}}
      else {assert.equal(body.window,0); assert.equal(body.result,"window_inactive");assert.equal(body.browser,0);assert.equal(targets,navigationCount);}
      res.end(JSON.stringify({state:body.result}));complete.resolve(body.result);
    }
  }catch(e){complete.reject(e);res.writeHead(500);res.end();}
 });
 server.listen(0,"127.0.0.1");await once(server,"listening");
 process.env.REXYN_BRIDGE_PORT=String(server.address().port);
 process.env.REXYN_BRIDGE_TOKEN=token;
 startRexynConsoleExecutor({manager:mgr,main:id=>id===win.webContents.id,supervisor:{
    status:()=>({mode:"managed",running:true,pid:process.pid}),
    sign:(method,path,raw)=>{const proof=signAccessRequest(signingKey,method,path,raw);marks.set(proof,[method,path,raw].join("|"));return proof;}
 }});
 // 用户点取消后不能丢掉会话绑定。此处只回放已取消的事件，原生对话框由签名包场景验证。
 const cancelled={defaultPrevented:true,preventDefault(){}};
 app.emit("before-quit",cancelled);
 const result=await Promise.race([complete.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error("signed report timeout "+paths)),15000))]);
 assert.deepEqual(paths,fixture===win?["claim","begin","report"]:["claim","report"]);
 assert.deepEqual(opened,fixture===win?[ticket.id]:[]);console.log("review signed",paths.join("/"),result,"session opens",opened.length);
 server.close();
 win.destroy();
 app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
`,
    },
  });
  const child = spawn(require("electron"), [main], {
    env: {
      HOME: dir,
      PATH: process.env.PATH,
      TMPDIR: dir,
      LANG: "en_US.UTF-8",
      REXYN_TEST_SEPARATE_LOGIN: process.env.REXYN_TEST_SEPARATE_LOGIN==="1"?"1":"0",
      REXYN_TEST_REVIEW_BACKGROUND: process.env.REXYN_TEST_REVIEW_BACKGROUND === "1" ? "1" : "0",
    },
    stdio: "inherit",
    timeout: 60000,
  });
  const code = await new Promise((resolve, reject) => {
    child.once("exit", resolve);
    child.once("error", reject);
  });
  assert.equal(code, 0);
} finally {
  await rm(dir, { recursive: true, force: true });
}
