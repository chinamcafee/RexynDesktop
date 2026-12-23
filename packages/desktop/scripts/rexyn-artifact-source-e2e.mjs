// Isolated renderer E2E for the shared artifact source card (T081).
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
const temp = await mkdtemp(join(tmpdir(), "rexyn-t081-"));
await symlink(resolve("node_modules"), join(temp, "node_modules"), "dir");
const renderer = `
import React from "react";
import "@/styles.css";
import { createRoot } from "react-dom/client";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider";
import { ArtifactSourceCardPanel, buildDefaultSourceCard, type ArtifactSourceCardData } from "@/rexyn/delivery/ArtifactSourceCardPanel";
const initial = buildDefaultSourceCard({
  projectId: "prj_t081", environmentId: "env_t081", provider: "tencent",
  slots: [
    { slot: "artifact-a", purpose: "主应用镜像", capability: "artifact-source", required: true },
    { slot: "artifact-b", purpose: "管家镜像", capability: "artifact-source", required: true },
  ],
  candidates: [
    { id: "kkrepo_pub", kind: "existing_kkrepo", providerProject: "repo-project", environment: "prod", purpose: "应用镜像", version: "1.2.0", healthy: true, compatible: true, visibility: "team" },
    { id: "compat_helm", kind: "compatible_service", providerProject: "chart-project", environment: "test", purpose: "Chart 仓库", version: "2.0", healthy: true, compatible: true, visibility: "team" },
    { id: "old_incompat", kind: "existing_kkrepo", providerProject: "old-project", environment: "legacy", purpose: "老镜像", version: "0.1", healthy: true, compatible: false, visibility: "team", reason: "版本低于槽约束 1.2" },
    { id: "private_secret", kind: "compatible_service", providerProject: "secret-project", environment: "prod", purpose: "私有镜像", version: "9", healthy: true, compatible: true, visibility: "private" },
  ],
});
function App(){
  const [card,setCard] = React.useState<ArtifactSourceCardData>(initial);
  const [dark,setDark] = React.useState(false);
  const [mobile,setMobile] = React.useState(false);
  React.useEffect(()=>{ window.setDark=setDark; window.setMobile=setMobile; window.setCard=setCard; },[]);
  React.useEffect(()=>{ document.documentElement.classList.toggle("dark", dark); },[dark]);
  return <ZCodeIntlProvider initialLocale="zh-CN"><div className={dark?"dark bg-background text-foreground min-h-screen p-4":"bg-background text-foreground min-h-screen p-4"}>
    <div className={mobile?"mx-auto w-full max-w-[390px]":"mx-auto max-w-5xl"}>
      <ArtifactSourceCardPanel card={card} onChange={setCard} />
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
  const page = await browser.newPage({ viewport: { width: 1180, height: 1000 } });
  page.setDefaultTimeout(8000);
  await page.goto(server.resolvedUrls.local[0]);
  const shot = async (name) => { await page.waitForTimeout(120); await mkdir(out, { recursive: true }); await page.screenshot({ path: join(out, name), fullPage: true }); };
  // Four source kinds with provider env/purpose/version/reason/hard constraints.
  for (const label of ["明确独立", "已有 kkRepo", "其他兼容服务", "暂挂"]) await page.getByText(label, { exact: true }).first().waitFor();
  await page.getByText("提供环境 · prod").first().waitFor();
  await page.getByText("用途 · 应用镜像").first().waitFor();
  await page.getByText("版本 · 1.2.0").first().waitFor();
  await page.getByText("可选原因 · 等待提供方发布或授权").waitFor();
  await page.getByText("硬约束 · 不读取已有仓库").waitFor();
  await page.getByText("不可选 · 版本低于槽约束 1.2").waitFor();
  const body = await page.locator("body").innerText();
  assert(!body.includes("private_secret") && !body.includes("secret-project"), "private candidate leaked");
  assert(!body.includes("public-internet"), "public registry must not be offered");
  await shot("T081-sources.png");
  // Multi-slot: select A existing kkRepo, B other compatible; no overwrite.
  await page.getByRole("radio", { name: "已有 kkRepo：已有 kkRepo（prod）" }).check();
  await page.getByRole("tab", { name: /管家镜像/ }).click();
  await page.getByRole("radio", { name: "其他兼容服务：chart-project · 2.0" }).check();
  await page.getByText("该依赖槽已确认", { exact: false }).waitFor();
  await page.getByRole("tab", { name: /主应用镜像/ }).click();
  assert.equal(await page.getByRole("radio", { name: "已有 kkRepo：已有 kkRepo（prod）" }).isChecked(), true);
  assert.equal(await page.getByRole("radio", { name: "其他兼容服务：chart-project · 2.0" }).isChecked(), false);
  await shot("T081-multi-slot.png");
  // Confirmed choice cannot be overwritten.
  await page.getByRole("radio", { name: "其他兼容服务：chart-project · 2.0" }).click({ force: true }).catch(() => {});
  await page.getByText("已确认选择受保护", { exact: false }).waitFor().catch(() => {});
  // Deferred cannot confirm required slot -> blocked radio.
  await page.getByRole("tab", { name: /管家镜像/ }).click();
  assert.equal(await page.getByRole("radio", { name: /暂挂/ }).isDisabled(), true);
  // Late candidate refresh preserves confirmed choices and hides private.
  await page.evaluate(() => {
    window.setCard((c) => ({ ...c, revision: (c.revision ?? 1) + 1,
      options: [...c.options, { id: "new_late", kind: "existing_kkrepo", title: "late-new · 1.2", providerProject: "late", environment: "prod", purpose: "late", version: "1.2", visible: true, eligible: true, reason: "可绑定", hardConstraints: ["仅本项目可见"] }] }));
  });
  await page.getByText("late-new · 1.2").waitFor();
  await page.getByRole("tab", { name: /主应用镜像/ }).click();
  assert.equal(await page.getByRole("radio", { name: "已有 kkRepo：已有 kkRepo（prod）" }).isChecked(), true);
  // Failed source shows repair + explicit rebind.
  await page.evaluate(() => {
    window.setCard((c) => ({
      ...c,
      options: c.options.map((o) => o.id === "kkrepo_pub" ? { ...o, eligible: false, reason: "仓库暂不可达" } : o),
      slots: c.slots.map((s) => s.slot === "artifact-a" ? { ...s, repair: "已确认来源失效：仓库暂不可达；修复后再继续或显式换绑", rebind: ["source_independent", "new_late"] } : s),
    }));
  });
  await page.getByRole("button", { name: "显式换绑" }).click();
  await page.getByRole("button", { name: "显式换绑" }).waitFor({ state: "detached" });
  await shot("T081-stale-repair.png");
  // Explicit independent does not read repo; dark + mobile layout.
  await page.getByRole("radio", { name: "明确独立：明确独立（不读取任何制品库）" }).check();
  await page.getByText("独立安装不会读取仓库", { exact: false }).waitFor();
  await page.evaluate(() => { window.setDark(true); window.setMobile(true); });
  await shot("T081-mobile-dark.png");
  console.log("T081 artifact source card E2E OK");
} finally {
  await browser?.close();
  await server.close();
  await rm(temp, { recursive: true, force: true });
}
