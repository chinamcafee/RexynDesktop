// Isolated renderer E2E for two autonomous delivery trajectories (T084).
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
const temp = await mkdtemp(join(tmpdir(), "rexyn-t084-"));
await symlink(resolve("node_modules"), join(temp, "node_modules"), "dir");
const renderer = `
import React from "react";
import "@/styles.css";
import { createRoot } from "react-dom/client";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider";
import { AutonomousTrajectoryPanel } from "@/rexyn/delivery/AutonomousTrajectoryPanel";
const steps = [
  { key: "preflight", detail: "workspace and template preflight; explicit source before region/purchase", state: "complete", readback: true },
  { key: "source", detail: "来源确认", state: "complete", readback: true },
  { key: "requirements", detail: "本人唯一决定卡确认预算与范围", state: "complete", readback: true },
  { key: "purchase", detail: "采购模拟提交（同幂等键，仅一次）", state: "complete", readback: true },
  { key: "install", detail: "主机安装完成；安装证据可回读", state: "interrupted", readback: true },
  { key: "grant", detail: "受限授权任务领取并补齐最小权限；越界动作拒绝", state: "complete", readback: true },
  { key: "initialize", detail: "仓库初始化、配置与内容验证完成", state: "complete", readback: true },
  { key: "publish", detail: "服务发布回执与只读凭据验证完成", state: "complete", readback: true },
  { key: "access", detail: "受管 SSH 访问租约与回环端口生效", state: "complete", readback: true },
  { key: "receipt", detail: "最终回执独立回读并核对服务/访问/费用/授权/退出", state: "complete", readback: true },
];
const runs = [
  { runId: "run080a", sessionId: "sess_same_084a", template: "kkrepo", sourceMode: "independent", passed: true, sameSession: true, taskRevision: 1, repoReads: 0, repoAuths: 0, resumedInterrupt: true,
    permissionTaskId: "task_grant_run080a", permissionClaimed: true, permissionReported: true, permissionRejectedOutOfBound: true,
    manualCards: [{ id: "card_choice_1", kind: "fee_authorization", reason: "确认预算与范围" }],
    steps: steps.map((s, i) => i === 1 ? { ...s, detail: "明确独立：不读取任何制品库，不发送仓库凭据" } : s),
    receipt: { deliveryId: "del_run080a", service: "service:run080a:published", access: "access:run080a:managed", cost: "cost:run080a:confirmed", grants: ["grant:run080a:scoped"], exit: "exit:run080a:cleanup-plan", sanitized: true, readbackDigests: ["a","b","c","d","e"] },
    logs: ["preflight: sanitized", "install: interrupted then resumed"] },
  { runId: "run080b", sessionId: "sess_same_084b", template: "k3s", sourceMode: "bound_kkrepo", sourceId: "kkrepo_bound_084", passed: true, sameSession: true, taskRevision: 1, repoReads: 1, repoAuths: 1, resumedInterrupt: true,
    permissionTaskId: "task_grant_run080b", permissionClaimed: true, permissionReported: true, permissionRejectedOutOfBound: true,
    manualCards: [],
    steps: steps.map((s, i) => i === 1 ? { ...s, detail: "绑定已有 kkRepo：kkrepo_bound_084（环境/用途/版本/硬约束已确认）" } : i === 4 ? { ...s, state: "complete", detail: "主机安装完成；安装证据可回读" } : i === 8 ? { ...s, state: "interrupted", detail: "受管 SSH 访问租约与回环端口生效" } : s),
    receipt: { deliveryId: "del_run080b", service: "service:run080b:published", access: "access:run080b:managed", cost: "cost:run080b:confirmed", grants: ["grant:run080b:scoped"], exit: "exit:run080b:cleanup-plan", sanitized: true, readbackDigests: ["a","b","c","d","e"] },
    logs: ["source: bound sanitized", "access: interrupted then resumed"] },
];
function App(){
  const [dark,setDark]=React.useState(false);
  const [mobile,setMobile]=React.useState(false);
  React.useEffect(()=>{window.setDark=setDark; window.setMobile=setMobile;},[]);
  React.useEffect(()=>{document.documentElement.classList.toggle("dark", dark);},[dark]);
  return <ZCodeIntlProvider initialLocale="zh-CN"><div className={dark?"dark bg-background text-foreground min-h-screen p-4":"bg-background text-foreground min-h-screen p-4"}>
    <div className={mobile?"mx-auto w-full max-w-[390px]":"mx-auto max-w-6xl"}><AutonomousTrajectoryPanel runs={runs}/></div>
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
  const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } });
  page.setDefaultTimeout(8000);
  await page.goto(server.resolvedUrls.local[0]);
  const shot = async (name) => { await page.waitForTimeout(120); await mkdir(out, { recursive: true }); await page.screenshot({ path: join(out, name), fullPage: true }); };
  await page.getByText("两次隔离自主交付轨迹").waitFor();
  await page.getByText("run080a", { exact: true }).waitFor();
  await page.getByText("run080b", { exact: true }).waitFor();
  await page.getByText("明确独立").first().waitFor();
  await page.getByText("绑定已有 kkRepo").first().waitFor();
  await page.getByText("仓库读取 / 授权").first().waitFor();
  await page.getByText("0 / 0").waitFor();
  await page.getByText("1 / 1").waitFor();
  await page.getByText("必要人工卡 · 1").waitFor();
  await page.getByText("必要人工卡 · 0").waitFor();
  await page.getByText("受限权限任务 task_grant_run080a").waitFor();
  await page.getByText("越界动作拒绝 true").first().waitFor();
  await page.getByText("同修订续办").first().waitFor();
  await page.getByText("service:run080a:published").waitFor();
  await page.getByText("脱敏 true · 回读摘要 5 项", { exact: false }).first().waitFor();
  const body = await page.locator("body").innerText();
  for (const bad of ["secret=", "password", "token=", "/Users/", "cookie"]) assert(!body.toLowerCase().includes(bad.toLowerCase()), "sensitive leaked: " + bad);
  await shot("T084-two-runs.png");
  await page.evaluate(()=>{window.setDark(true); window.setMobile(true);});
  await page.getByText("两次隔离自主交付轨迹").waitFor();
  await shot("T084-mobile-dark.png");
  console.log("T084 autonomous runs E2E OK");
} finally {
  await browser?.close();
  await server.close();
  await rm(temp, { recursive: true, force: true });
}
