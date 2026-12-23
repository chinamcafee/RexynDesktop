// Focused isolated renderer E2E for the grouped tunnel panel (T073).
// Uses only synthetic state; no real bridge, cluster or personal files.
import { build } from "esbuild";
import { createServer } from "vite";
import tailwind from "@tailwindcss/vite";
import { chromium } from "playwright-core";
import { createRequire } from "node:module";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const out = process.env.REXYN_UI_LOG;
assert(out && /\/uiLog\//.test(out), "REXYN_UI_LOG must be under uiLog");
const base = resolve("packages/ui/src");
const temp = await mkdtemp(join(tmpdir(), "rexyn-t073-"));
await symlink(resolve("node_modules"), join(temp, "node_modules"), "dir");

const renderer = `
import React from "react";
import "@/styles.css";
import { createRoot } from "react-dom/client";
import { AccessTunnelsPanel } from "@/rexyn/workbench/access/AccessTunnelsPanel";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider";
import { PlatformProvider } from "@/hooks/usePlatform";
const platform = { openExternal: (u) => { window.lastOpenedUrl = u; }, on: ()=>()=>{}, invoke: async()=>{}, showSaveDialog: async()=>({canceled:true}), selectDirectory: async()=>null, openPath: async()=>"" };
const entries = [
  { id:"e1", name:"服务 A · 控制台", identity:"a", protocol:"web", source:"应用 A", resourceId:"app-a", route:"ssh", preferredPort:0, revision:1, sourceRevision:"r1", status:"enabled" },
  { id:"e2", name:"服务 B · 镜像仓库", identity:"b", protocol:"registry", source:"应用 B", resourceId:"app-b", route:"ssh", preferredPort:0, revision:1, sourceRevision:"r1", status:"enabled" },
  { id:"e3", name:"服务 C · 仪表盘", identity:"c", protocol:"grafana", source:"应用 C", resourceId:"app-c", route:"ssh", preferredPort:0, revision:1, sourceRevision:"r1", status:"enabled" },
  { id:"e4", name:"服务 D · 无 SSH", identity:"d", protocol:"http", source:"应用 D", resourceId:"app-d", route:"direct", preferredPort:0, revision:1, sourceRevision:"r1", status:"enabled" },
];
function Fixture(){
  const [leases,setLeases] = React.useState([]);
  const [busy,setBusy] = React.useState(false);
  const [readOnly,setReadOnly] = React.useState(false);
  const [empty,setEmpty] = React.useState(false);
  const [mobile,setMobile] = React.useState(false);
  const [dark,setDark] = React.useState(false);
  const [previewError,setPreviewError] = React.useState(false);
  const [retried,setRetried] = React.useState(false);
  const [seq,setSeq] = React.useState(0);
  const previewRef = React.useRef(null);
  const nextLease = (entryId, port, batchId) => ({ leaseId:"lease-"+entryId+"-"+(batchId?"b":"m"), entryId, state:"ready", generation:1, version:1, localPort:port, expiresAt:new Date(Date.now()+15*60000).toISOString(), purpose:"inspect", bindings:{}, cleanup:{}, operationId:"op-"+entryId, ...(batchId?{batchId}:{}) });
  const start = async (entryId) => { setSeq(s=>s+1); setLeases(ls=> ls.some(l=>l.entryId===entryId&&l.state!=="closed") ? ls : [...ls, nextLease(entryId, 20000+ Math.floor(Math.random()*1000))]); };
  const stop = async (leaseId) => { setLeases(ls=>ls.map(l=>l.leaseId===leaseId?{...l,state:"closed",localPort:undefined}:l)); };
  const preview = async (ids, ttl) => {
    await new Promise(r=>setTimeout(r,30));
    if(previewError) throw new Error("untrusted_config · 预览被拒绝");
    const p = { previewId:"tbatch_t073_fixture", digest:"abcdef0123456789", owner:"operator", entries:ids, ttlSeconds:ttl, expiresAt:new Date(Date.now()+5*60000).toISOString(), items: ids.map(id=>({ entryId:id, name:entries.find(e=>e.id===id)?.name, eligible:true, active: leases.some(l=>l.entryId===id&&l.state==="ready"), leaseId: leases.find(l=>l.entryId===id&&l.state==="ready")?.leaseId })) };
    previewRef.current = p; return p;
  };
  const startBatch = async (previewId,digest) => {
    await new Promise(r=>setTimeout(r,30));
    const p = previewRef.current; const retry = retried;
    const items=[]; let created=0,reused=0,succeeded=0,failed=0;
    const next=[...leases];
    for(const id of p.entries){
      const existing = next.find(l=>l.entryId===id&&l.state==="ready");
      if(existing){ items.push({entryId:id,status:"ready",reused:true,lease:existing}); reused++; succeeded++; continue; }
      const fail = !retry && id==="e3";
      if(fail){ items.push({entryId:id,status:"failed",code:"route_local_port_busy"}); failed++; continue; }
      const l = nextLease(id, 23000+next.length, previewId); next.push(l); created++; succeeded++; items.push({entryId:id,status:"ready",lease:l});
    }
    setLeases(next);
    return { previewId, digest, owner:"operator", items, succeeded, failed, created, reused };
  };
  const stopBatch = async (previewId) => {
    const stopped = leases.filter(l=>l.batchId===previewId&&l.state!=="closed").map(l=>l.leaseId);
    setLeases(prev=>prev.map(l=>l.batchId===previewId?{...l,state:"closed",localPort:undefined}:l));
    return { previewId, stopped, count: stopped.length };
  };
  React.useEffect(()=>{
    window.setBusy = setBusy; window.setReadOnly = setReadOnly; window.setEmpty = setEmpty;
    window.setMobile = setMobile; window.setDark = setDark; window.setPreviewError = setPreviewError;
    window.setRetried = setRetried; window.reset = ()=>{ setLeases([]); setRetried(false); setPreviewError(false); };
    window.expireManual = ()=> setLeases(ls=>ls.map(l=>!l.batchId?{...l,expiresAt:new Date(Date.now()-1000).toISOString()}:l));
    window.manualLease = ()=> setLeases(ls=> ls.some(l=>l.entryId==="e1") ? ls : [...ls, nextLease("e1", 20001)]);
  },[]);
  React.useEffect(()=>{ document.documentElement.classList.toggle("dark", dark); },[dark]);
  return <PlatformProvider platform={platform}><ZCodeIntlProvider initialLocale="zh-CN"><div className={dark?"dark bg-background text-foreground min-h-screen p-4":"bg-background text-foreground min-h-screen p-4"} data-theme={dark?"dark":"light"}><div className={mobile?"mx-auto w-full max-w-[390px] space-y-3":"mx-auto max-w-5xl space-y-3"}>
    <AccessTunnelsPanel entries={empty?[]:entries} leases={leases} busy={busy} disabled={readOnly} projectLabel="demo"
      onStart={start} onStop={stop} onPreviewBatch={preview} onStartBatch={startBatch} onStopBatch={stopBatch} />
  </div></div></ZCodeIntlProvider></PlatformProvider>;
}
createRoot(document.getElementById("root")).render(<Fixture/>);
`;
await writeFile(join(temp, "index.html"), `<div id="root"></div><script type="module" src="/main.tsx"></script>`);
await writeFile(join(temp, "main.tsx"), renderer);
const server = await createServer({
  configFile:false, root:temp, resolve:{alias:{"@":base},dedupe:["react","react-dom"]},
  esbuild:{jsx:"automatic"}, plugins:[tailwind()],
  server:{host:"127.0.0.1",hmr:false,watch:null,fs:{allow:[temp,process.cwd()]}},
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",headless:true});
  const page = await browser.newPage({viewport:{width:1180,height:900}});
  page.setDefaultTimeout(8000);
  page.on("console",m=>{if(m.type()==="error"||m.type()==="warning")console.error("browser",m.type(),m.text())});
  page.on("pageerror",e=>console.error("pageerror",e.message));
  await page.goto(server.resolvedUrls.local[0]);
  const shot = async (name) => {
    await page.waitForTimeout(120);
    await mkdir(out,{recursive:true});
    await page.screenshot({path:join(out,name),fullPage:true});
  };
  await page.getByRole("heading",{level:4,name:"Web 服务"}).waitFor();
  await page.getByRole("heading",{level:4,name:"镜像仓库"}).waitFor();
  await page.getByRole("heading",{level:4,name:"面板与可观测"}).waitFor();
  assert.equal(await page.getByText("服务 D · 无 SSH").count(),0,'non-SSH route must not appear');
  // Empty state + light/dark desktop screenshots.
  await page.evaluate(()=>window.setEmpty(true));
  await page.getByText("暂无可用 SSH 隧道路由").waitFor();
  await shot("T073-empty-light.png");
  await page.evaluate(()=>window.setEmpty(false));
  // Loading + read-only states never hang spinners.
  await page.evaluate(()=>window.setBusy(true));
  await page.getByText("正在刷新状态…").waitFor();
  await page.evaluate(()=>window.setBusy(false));
  await page.evaluate(()=>window.setReadOnly(true));
  await page.getByText(/只读状态 ·/).waitFor();
  assert.equal(await page.getByRole("button",{name:"预览批量"}).isDisabled(),true);
  assert.equal(await page.getByRole("button",{name:"确认启动所选"}).isDisabled(),true);
  await shot("T073-readonly.png");
  await page.evaluate(()=>window.setReadOnly(false));
  // Manual tunnel already open (A) and single start/stop on B.
  await page.evaluate(()=>window.manualLease());
  await page.getByText(/127\.0\.0\.1:20001/).waitFor();
  const rowB = page.locator("div.rounded-lg.border.border-border.bg-background.px-3.py-2").filter({hasText:"服务 B · 镜像仓库"});
  await rowB.getByRole("button",{name:"启动 SSH 隧道"}).click();
  await rowB.getByText(/127\.0\.0\.1:\d+/).waitFor();
  await rowB.getByRole("button",{name:"停止隧道"}).click();
  await rowB.getByRole("button",{name:"启动 SSH 隧道"}).waitFor();
  await page.getByText(/127\.0\.0\.1:20001/).waitFor();
  // Keyboard accessible batch preview and partial failure flow.
  await page.getByRole("checkbox",{name:"全选可启动隧道"}).check();
  await page.getByRole("button",{name:"预览批量"}).focus();
  await page.keyboard.press("Enter");
  await page.getByText(/批次 tbatch_t073_fi/).waitFor();
  await shot("T073-preview.png");
  await page.getByRole("button",{name:"确认启动所选"}).click();
  await page.getByText(/批量结果 · 成功 2 条 · 失败 1 条/).waitFor();
  await page.getByText(/e3：失败 · route_local_port_busy/).waitFor();
  await page.getByRole("button",{name:"仅重试失败"}).waitFor();
  await shot("T073-partial-failure.png");
  // Retry only failed item; manual A lease remains.
  await page.evaluate(()=>window.setRetried(true));
  await page.getByRole("button",{name:"仅重试失败"}).click();
  await page.getByText(/批量结果 · 成功 3 条 · 失败 0 条/).waitFor();
  await shot("T073-retry-success.png");
  // Stop batch only: batch leases removed, manual A still shows its port.
  await page.getByRole("button",{name:"停止本批次"}).click();
  await page.getByText(/已停止批次 2 条/).waitFor();
  await page.getByText(/127\.0\.0\.1:20001/).waitFor();
  assert.equal(await page.getByRole("button",{name:"打开面板"}).count(),1,'manual tunnel retained');
  await shot("T073-stopped.png");
  // Expiry state.
  await page.evaluate(()=>window.expireManual());
  await page.getByText("已到期").first().waitFor();
  await shot("T073-expired.png");
  // Dark + mobile width with preview rejection error.
  await page.evaluate(()=>{window.setDark(true); window.setMobile(true); window.setPreviewError(true);});
  await page.getByRole("checkbox",{name:"全选可启动隧道"}).uncheck();
  await page.getByRole("checkbox",{name:"全选可启动隧道"}).check();
  await page.getByRole("button",{name:"预览批量"}).click();
  await page.getByRole("alert").waitFor();
  await shot("T073-mobile-dark-rejected.png");
  await page.evaluate(()=>{window.setPreviewError(false); window.setDark(false); window.setMobile(false);});
  console.log("T073 tunnel panel E2E OK");
} finally {
  await browser?.close();
  await server.close();
  await rm(temp,{recursive:true,force:true});
}
