// Isolated renderer E2E for unified todo/retirement confirmation (T083).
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
const temp = await mkdtemp(join(tmpdir(), "rexyn-t083-"));
await symlink(resolve("node_modules"), join(temp, "node_modules"), "dir");
const renderer = `
import React from "react";
import "@/styles.css";
import { createRoot } from "react-dom/client";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider";
import { UnifiedTodoPanel, type UnifiedTodoViewData, type RetirementViewData } from "@/rexyn/delivery/UnifiedTodoPanel";
const make = () => ({
  projectId: "prj_t083", environmentId: "env_t083", taskRevision: 7, deploymentPhase: "installing", activeTab: "session", disconnected: false, cloudWrite: false,
  pendingCount: 4,
  upstreamImpact: ["project:prj_downstream:app → 依赖本项目的制品源"],
  items: [
    { id: "login-1", kind: "console_login", revision: 7, taskRevision: 7, owner: "alice", nextStep: "请本人在原会话完成登录；登录不代表授权，登录回读成功后重复待办自动销掉。", actionable: true, needsHuman: true, steps: [{ member: "cp-1", state: "pending" }, { member: "cp-2", state: "pending" }] },
    { id: "login-dup", kind: "console_login", revision: 7, taskRevision: 7, owner: "alice", nextStep: "重复待办仅在登录回读后销掉。", actionable: false, needsHuman: true },
    { id: "auto-1", kind: "auto_processing", revision: 7, taskRevision: 7, owner: "alice", nextStep: "桌面正在原任务自动处理；保留原任务编号，不另开新流程。", actionable: true },
    { id: "order-1", kind: "order_unknown", revision: 7, taskRevision: 7, owner: "alice", nextStep: "仅只读对账原订单与云端事实；禁止重复下单或重放写入。", actionable: true, readOnly: true },
    { id: "inv-1", kind: "inventory_expired", revision: 7, taskRevision: 7, owner: "alice", nextStep: "清单已过期，先重新只读盘点核对范围与费用，再确认一次新清单。", actionable: true },
    { id: "old-1", kind: "inventory_expired", revision: 5, taskRevision: 5, owner: "alice", nextStep: "旧版本待办只读展示，不能重新执行；请按当前任务版本核对。", actionable: false, blocked: true },
  ],
  retirement: {
    projectId: "prj_t083", environmentId: "env_t083", availableFromPhase: "installing", available: true,
    scopeDigest: "scope-v2", revision: 4, items: ["server:cp-1", "access:tunnel-1", "network:subnet-new"], retainsObjects: ["database:keep"],
    requiresConfirm: true, requiresSecondConfirm: true, confirmed: false,
    delta: [{ kind: "item", id: "network:subnet-new", change: "added", after: "network:subnet-new" }],
    nextStep: "范围已变化：请先核对差额，再由当前本人二次确认；未变化部分不重复确认。",
    recoveryRequired: true, actionable: true, cloudWrite: false,
  } as RetirementViewData,
}) as UnifiedTodoViewData;
function App(){
  const [data,setData] = React.useState<UnifiedTodoViewData>(make);
  const [dark,setDark] = React.useState(false);
  const [mobile,setMobile] = React.useState(false);
  const [log,setLog] = React.useState<string[]>([]);
  React.useEffect(()=>{ window.setDark=setDark; window.setMobile=setMobile; window.getLog=()=>log; }, [log]);
  React.useEffect(()=>{ document.documentElement.classList.toggle("dark", dark); },[dark]);
  return <ZCodeIntlProvider initialLocale="zh-CN"><div className={dark?"dark bg-background text-foreground min-h-screen p-4":"bg-background text-foreground min-h-screen p-4"}>
    <div className={mobile?"mx-auto w-full max-w-[390px] space-y-3":"mx-auto max-w-4xl space-y-3"}>
      <UnifiedTodoPanel data={data}
        onConfirmRetirement={async (view, second) => {
          setLog(l=>[...l, second ? "second-confirm" : "first-confirm"]);
          setData(d => ({ ...d, retirement: view ? { ...view, confirmed: true, requiresConfirm: false, requiresSecondConfirm: false, delta: undefined, confirmedBy: "alice", nextStep: "已按当前本人确认；按确认范围执行并独立复核。" } : undefined }));
        }}
        onMarkChatDeleted={async (view) => {
          setLog(l=>[...l, "chat-deleted"]);
          setData(d => ({ ...d, retirement: { ...view, chatDeleted: true, actionable: false, cloudWrite: false, recoveryRequired: true, recoverySteps: ["继续原退役核对清单", "保留仍需释放的资源与授权", "按原确认范围完成回收与复核"], nextStep: "删除聊天已记录，但资源回收/保留对象/授权清理仍须完成，不会触发云端动作。" } }));
        }} />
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
  const page = await browser.newPage({ viewport: { width: 1180, height: 1200 } });
  page.setDefaultTimeout(8000);
  await page.goto(server.resolvedUrls.local[0]);
  const shot = async (name) => { await page.waitForTimeout(120); await mkdir(out, { recursive: true }); await page.screenshot({ path: join(out, name), fullPage: true }); };
  await page.getByText("统一进度、待办与退役确认").waitFor();
  await page.getByText("任务修订 7 · 阶段 installing · 当前标签 session").waitFor();
  await page.getByText("订单未知").waitFor();
  await page.getByText("仅只读对账原订单与云端事实", { exact: false }).waitFor();
  await page.getByText("旧版本 5 · 不可执行").waitFor();
  await page.getByText("上游影响", { exact: true }).waitFor();
  await page.getByText("退役确认", { exact: true }).waitFor();
  await page.getByText("范围变化 · 需二次确认").waitFor();
  await page.getByText("新增").waitFor();
  await page.getByText("network:subnet-new").first().waitFor();
  await page.getByText("保留对象 database:keep", { exact: false }).waitFor();
  await shot("T083-unified-todos.png");
  // Second confirmation for changed scope; log one action.
  await page.getByRole("button", { name: "核对并确认退役" }).click();
  await page.getByRole("dialog", { name: "二次确认退役差额" }).waitFor();
  await page.getByRole("button", { name: "二次确认并执行" }).click();
  await page.getByText("已确认 alice").waitFor();
  assert.deepEqual(await page.evaluate(() => window.getLog()), ["second-confirm"]);
  await shot("T083-retirement-confirmed.png");
  // Deleting chat keeps recovery visible; no cloud write.
  await page.getByRole("button", { name: "删除聊天（不跳过回收）" }).click();
  await page.getByText("删除聊天已记录，但资源回收", { exact: false }).waitFor();
  await page.getByText("继续原退役核对清单", { exact: false }).waitFor();
  assert.equal(await page.getByRole("button", { name: "核对并确认退役" }).count(), 0);
  assert.deepEqual(await page.evaluate(() => window.getLog()), ["second-confirm", "chat-deleted"]);
  await shot("T083-chat-deleted.png");
  // Dark + mobile preserve state and pending todos.
  await page.evaluate(() => { window.setDark(true); window.setMobile(true); });
  await page.getByText("待办 4").waitFor();
  await shot("T083-mobile-dark.png");
  console.log("T083 unified todo E2E OK");
} finally {
  await browser?.close();
  await server.close();
  await rm(temp, { recursive: true, force: true });
}
