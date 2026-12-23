// Isolated renderer E2E for topology/cost/final-difference panel (T082).
import { createServer } from "vite";
import tailwind from "@tailwindcss/vite";
import { chromium } from "playwright-core";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
const out = process.env.REXYN_UI_LOG;
assert(out && /\/uiLog\//.test(out), "REXYN_UI_LOG must be under uiLog");
const base = resolve("packages/ui/src");
const temp = await mkdtemp(join(tmpdir(), "rexyn-t082-"));
await symlink(resolve("node_modules"), join(temp, "node_modules"), "dir");
const renderer = `
import React from "react";
import "@/styles.css";
import { createRoot } from "react-dom/client";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider";
import { TopologyCostPanel, type TopologyQuoteData } from "@/rexyn/delivery/TopologyCostPanel";
const base: TopologyQuoteData = {
  vendor: "tencent", account: "acct-t082", region: "ap-guangzhou", vpc: "vpc-t082",
  availabilityLevel: "multi_zone",
  members: [
    { slot: "cp-1", zone: "ap-guangzhou-3", kind: "existing", machineId: "m-1", address: "10.0.0.11", version: "3.22.1", arch: "arm64", faultTolerance: "zone_redundant" },
    { slot: "cp-2", zone: "ap-guangzhou-4", kind: "new", version: "3.22.1", arch: "arm64", faultTolerance: "zone_redundant" },
    { slot: "cp-3", zone: "ap-guangzhou-4", kind: "new", version: "3.22.1", arch: "arm64", faultTolerance: "zone_redundant" },
  ],
  zones: [{ zone: "ap-guangzhou-3", addressRemaining: 184, serverCount: 1 }, { zone: "ap-guangzhou-4", addressRemaining: 37, serverCount: 2 }],
  sshChoices: [
    { method: "local_new", available: true },
    { method: "cloud_new", available: true },
    { method: "local_existing", available: false, reason: "本机没有可用公钥" },
    { method: "password", available: false, reason: "目标镜像未启用密码登录" },
  ],
  sshMethod: "local_new", billing: "POSTPAID", unit: "yuan/hour", unitLabel: "元/小时",
  groupCapCents: 360, totalCommitmentCents: 635, entryFeeCents: 350,
  items: [
    { label: "按量实例", unitCents: 95, quantity: 3, totalCents: 285 },
    { label: "一次性入口费", unitCents: 350, quantity: 1, totalCents: 350 },
  ],
  previousTotalCents: 500, finalDifferenceCents: 135, currency: "CNY", quoteRevision: 1,
  comparedAt: "2026-12-23T21:00:00Z", sourceId: "kkrepo_pub", sourceSelectionLocked: true,
};
function App(){
  const [data,setData] = React.useState<TopologyQuoteData>(base);
  const [dark,setDark] = React.useState(false);
  const [mobile,setMobile] = React.useState(false);
  const [rechecks,setRechecks] = React.useState(0);
  React.useEffect(()=>{ window.setDark=setDark; window.setMobile=setMobile; window.getRechecks=()=>rechecks; window.makeStale=()=>setData(d=>({...d,stale:true,staleReason:"库存或报价已失效"})); }, [rechecks]);
  React.useEffect(()=>{ document.documentElement.classList.toggle("dark", dark); },[dark]);
  const changeBilling = (billing:string) => setData((d)=> billing==="PREPAID"
    ? { ...d, billing, periodMonths: 6, unit: "yuan/month", unitLabel: "元/月", groupCapCents: 600, totalCommitmentCents: 3590, finalDifferenceCents: 3090,
        items: [{ label: "包年包月实例 × 6 个月", unitCents: 180, quantity: 18, totalCents: 3240 }, { label: "一次性入口费", unitCents: 350, quantity: 1, totalCents: 350 }] }
    : { ...d, billing: "POSTPAID", periodMonths: undefined, unit: "yuan/hour", unitLabel: "元/小时", groupCapCents: 360, totalCommitmentCents: 635, finalDifferenceCents: 135,
        items: [{ label: "按量实例", unitCents: 95, quantity: 3, totalCents: 285 }, { label: "一次性入口费", unitCents: 350, quantity: 1, totalCents: 350 }] });
  return <ZCodeIntlProvider initialLocale="zh-CN"><div className={dark?"dark bg-background text-foreground min-h-screen p-4":"bg-background text-foreground min-h-screen p-4"}>
    <div className={mobile?"mx-auto w-full max-w-[390px]":"mx-auto max-w-5xl"}>
      <TopologyCostPanel data={data} onBillingChange={changeBilling} onSshChange={(m)=>setData(d=>({...d,sshMethod:m}))}
        onRecheck={()=>{ setRechecks((n)=>n+1); setData(d=>({...d,stale:false,staleReason:undefined,quoteRevision:d.quoteRevision+1,totalCommitmentCents:659,finalDifferenceCents:159,items:d.items.map((it,i)=>i===0?{...it,unitCents:103,totalCents:309}:it)})); }} />
    </div>
  </div></ZCodeIntlProvider>;
}
createRoot(document.getElementById("root")!).render(<App/>);
`;
await writeFile(join(temp, "index.html"), `<div id="root"></div><script type="module" src="/main.tsx"></script>`);
await writeFile(join(temp, "main.tsx"), renderer);
const server = await createServer({
  configFile: false, root: temp, resolve: { alias: { "@": base }, dedupe: ["react", "react-dom"] },
  esbuild: { jsx: "automatic" }, plugins: [tailwind()],
  server: { host: "127.0.0.1", hmr: false, watch: null, fs: { allow: [temp, process.cwd()] } },
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  const page = await browser.newPage({ viewport: { width: 1180, height: 1100 } });
  page.setDefaultTimeout(8000);
  await page.goto(server.resolvedUrls.local[0]);
  const shot = async (name) => { await page.waitForTimeout(120); await mkdir(out, { recursive: true }); await page.screenshot({ path: join(out, name), fullPage: true }); };
  // Cross-zone topology, addresses, existing/new, 4 SSH choices with reasons.
  await page.getByText("多可用区容错", { exact: true }).waitFor();
  await page.getByText("ap-guangzhou-3").first().waitFor();
  await page.getByText("地址余量 184 · 服务器 1").waitFor();
  await page.getByText("地址余量 37 · 服务器 2").waitFor();
  await page.getByText("原机").waitFor();
  await page.getByText("新机").first().waitFor();
  await page.getByText("3.22.1 · arm64").first().waitFor();
  await page.getByText("不可选 · 本机没有可用公钥").waitFor();
  await page.getByText("不可选 · 目标镜像未启用密码登录").waitFor();
  assert.equal(await page.getByRole("radio", { name: /使用本机已有密钥/ }).isDisabled(), true);
  // Postpaid cost: entry fee separate, final difference positive.
  await page.getByText("元/小时").waitFor();
  await page.getByText("¥3.50").first().waitFor();
  await page.getByText("¥1.35").waitFor();
  await page.getByText("需补差额", { exact: false }).waitFor();
  await shot("T082-crosszone-postpaid.png");
  // Prepaid: months, monthly group cap, total commitment, entry fee separate.
  await page.getByRole("button", { name: "包年包月" }).click();
  await page.getByText("6 个月").first().waitFor();
  await page.getByText("组上限 ¥6.00 / 月").waitFor();
  await page.getByText("¥35.90").waitFor();
  await page.getByText("¥30.90").waitFor();
  await page.getByText("¥3.50").first().waitFor();
  await page.getByText("包年包月实例 × 6 个月 · 单价 ¥1.80 × 18").waitFor();
  await shot("T082-prepaid.png");
  // Invalidate quote -> explicit one recheck updates revision and difference; old request cannot overwrite.
  await page.getByRole("button", { name: "按量付费" }).click();
  await page.evaluate(() => window.makeStale());
  await page.getByText("库存或报价已失效", { exact: false }).waitFor();
  await page.getByRole("button", { name: "重新核对一次" }).click();
  await page.getByText("已按最新库存与报价重新核对一次", { exact: false }).waitFor();
  await page.getByText("报价版本 2").waitFor();
  await page.getByText("¥1.59").waitFor();
  assert.equal(await page.evaluate(() => window.getRechecks()), 1);
  await shot("T082-stale-rechecked.png");
  // Mobile + dark.
  await page.evaluate(() => { window.setDark(true); window.setMobile(true); });
  await shot("T082-mobile-dark.png");
  console.log("T082 topology cost E2E OK");
} finally {
  await browser?.close();
  await server.close();
  await rm(temp, { recursive: true, force: true });
}
