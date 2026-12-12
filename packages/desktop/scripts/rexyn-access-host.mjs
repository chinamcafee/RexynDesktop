// Exercise the shipped browser executor inside an isolated Electron process.
// Never attach to an existing window, visit a cloud site or use OS input.
import { _electron } from "playwright-core";
import { createRequire } from "node:module";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { build } from "esbuild";
const require = createRequire(import.meta.url);
const root = await mkdtemp(join(tmpdir(), "rexyn-host-check-"));
let shell;
try {
  const contents = `
 import {app,BrowserWindow} from "electron";
 import {createBrowserStepDriver,createInPageComputerDriver} from "./packages/desktop/src/main/consolePorts";
 import {executeBrowserCommandOnView} from "./packages/desktop/src/main/browserView/browserCommandExecutor";
 app.setPath("userData",__dirname+"/profile");
 app.dock?.hide();
 app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:600,height:460,webPreferences:{sandbox:true,contextIsolation:true,backgroundThrottling:false}});
  const wc=win.webContents;
  const sample='<html><body><input id="name" style="position:absolute;left:0;top:0;width:260px;height:80px"/><select id="choice" style="margin-top:140px"><option>A</option><option>B</option></select></body></html>';
  await win.loadURL("data:text/html;charset=utf-8,"+encodeURIComponent(sample));
  wc.debugger.attach();
  globalThis.rexynHostCheck=async()=>{
    await wc.executeJavaScript('window.__zcodeRefs=new Map([["menu",document.getElementById("choice")]]); true');
    const stages=[];
    let mode="cdp";
    const view={
      webContents:{
       sendInputEvent:e=>wc.sendInputEvent(e),getTitle:()=>wc.getTitle(),getURL:()=>wc.getURL(),canGoBack:()=>false,canGoForward:()=>false,
       executeJavaScript:script=>wc.executeJavaScript(script,true),
       capturePage:async rect=>{stages.push("native");if(mode==="none")throw Error("test rejection");return (await wc.capturePage(rect)).toPNG()}
      },
      captureViewportScreenshot:async()=>{stages.push("surface");throw Error("test fallback")},
      cdp:{send:async(method,params,sessionId)=>{
        if(method==="Page.captureScreenshot"){
          stages.push("cdp");
          if(mode!=="cdp")throw Error("test fallback");
        }
        if(method==="Page.getLayoutMetrics"&&mode==="none")throw Error("test metrics");
        return wc.debugger.sendCommand(method,params,sessionId);
      }}
    };
    const driver=createBrowserStepDriver(view);
    const selected=await driver.run({method:"select",ref:"menu",value:"B"});
    const focused=createInPageComputerDriver(view);
    await focused.click({x:40,y:35});
    await focused.typeText("isolated-operator");
    await focused.pressKey(["ArrowLeft"]);
    const value=await wc.executeJavaScript('[document.querySelector("select").value,document.querySelector("input").value]');
    const captures=[];
    for(mode of ["cdp","native","none"]){
      view.normalizeScreenshotToCssPixels=mode==="none";
      const res=await executeBrowserCommandOnView(view,{method:"screenshot"});
      captures.push(res.ok?Buffer.from(res.image.base64,"base64").subarray(1,4).toString():res.error?.code);
    }
    wc.debugger.detach();
    return {selected:selected.ok,value,captures,stages};
  };
 });
 `;
  const file = join(root, "host.cjs");
  await symlink(join(process.cwd(), "node_modules"), join(root, "node_modules"), "dir");
  await build({
    stdin: { contents, resolveDir: process.cwd(), loader: "ts" },
    platform: "node",
    bundle: true,
    format: "cjs",
    external: ["electron", "@napi-rs/keyring", "better-sqlite3", "playwright-core"],
    define: { "import.meta.url": "__url", "import.meta.dirname": "__dirname", "import.meta.filename": "__filename" },
    banner: { js: 'const __url=require("node:url").pathToFileURL(__filename).href;' },
    outfile: file,
  });
  shell = await _electron.launch({
    executablePath: require("electron"),
    args: [file, "--disable-background-networking"],
    env: { HOME: root, PATH: process.env.PATH, TMPDIR: tmpdir(), REXYN_HOME: root },
  });
  await shell.firstWindow();
  const result = await shell.evaluate(async () => {
    for (let n = 0; n < 100 && !globalThis.rexynHostCheck; n++) await new Promise((r) => setTimeout(r, 50));
    return globalThis.rexynHostCheck();
  });
  assert.equal(result.selected, true);
  assert.deepEqual(result.value, ["B", "isolated-operator"]);
  assert.deepEqual(result.captures, ["PNG", "PNG", "execution_error"]);
  assert.deepEqual(result.stages, ["surface", "cdp", "surface", "cdp", "native", "surface", "cdp", "native"]);
  console.log("isolated browser host OK: selection, focused input, ordered PNG fallbacks and explicit failure");
} finally {
  await shell?.close();
  await rm(root, { recursive: true, force: true });
}
