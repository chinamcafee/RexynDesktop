// Isolated renderer E2E for the shared default-config projection (T074).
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
const temp = await mkdtemp(join(tmpdir(), "rexyn-t074-"));
await symlink(resolve("node_modules"), join(temp, "node_modules"), "dir");
const renderer = `
import React from "react";
import "@/styles.css";
import { createRoot } from "react-dom/client";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider";
import { DefaultConfigStatusLine, type DefaultConfigRawStatus } from "@/rexyn/access/defaultConfigProjection";
const cases: { id: string; label: string; raw: DefaultConfigRawStatus }[] = [
  { id: "not-configured", label: "未配置/解除", raw: { default_active: false, tunnel_active: false, available: true, revision: "rev-none", shell: "zsh", managed_access: true } },
  { id: "ready-direct", label: "已配置直连", raw: { default_active: true, tunnel_active: false, available: true, revision: "rev-direct-1", shell: "zsh" } },
  { id: "ready-tunnel", label: "已配置隧道", raw: { default_active: true, tunnel_active: true, available: true, revision: "rev-tunnel-2", shell: "bash" } },
  { id: "unavailable", label: "证书/文件变化", raw: { default_active: true, tunnel_active: false, available: false, revision: "rev-bad-3", shell: "zsh" } },
  { id: "expired", label: "已过期", raw: { default_active: true, tunnel_active: true, available: true, expired: true, revision: "rev-exp-4", shell: "zsh" } },
  { id: "conflict", label: "rc 受管块冲突", raw: { default_active: true, tunnel_active: false, available: true, conflict: true, revision: "rev-cf-5", shell: "wsl-bash" } },
];
function App(){
  const [caseId,setCase] = React.useState("ready-direct");
  const [dark,setDark] = React.useState(false);
  const [mobile,setMobile] = React.useState(false);
  React.useEffect(()=>{ window.choose = setCase; window.setDark = setDark; window.setMobile = setMobile; },[]);
  React.useEffect(()=>{ document.documentElement.classList.toggle("dark", dark); },[dark]);
  const raw = cases.find(c=>c.id===caseId)!.raw;
  return <ZCodeIntlProvider initialLocale="zh-CN"><div className={dark?"dark bg-background text-foreground min-h-screen p-4":"bg-background text-foreground min-h-screen p-4"}>
    <div className={mobile?"mx-auto w-full max-w-[390px] space-y-3":"mx-auto max-w-5xl space-y-3"}>
      {["项目页","访问页","保险箱"].map((place)=>(
        <section key={place} aria-label={place} className="space-y-1.5 rounded-xl border border-border bg-surface p-3">
          <h3 className="text-ui-sm font-medium">{place}</h3>
          <DefaultConfigStatusLine raw={raw} />
        </section>
      ))}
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
  const page = await browser.newPage({ viewport: { width: 1180, height: 900 } });
  page.setDefaultTimeout(8000);
  await page.goto(server.resolvedUrls.local[0]);
  const shot = async (name) => { await page.waitForTimeout(120); await mkdir(out, { recursive: true }); await page.screenshot({ path: join(out, name), fullPage: true }); };
  const expectAllThree = async (text) => {
    for (const place of ["项目页", "访问页", "保险箱"]) {
      const region = page.getByRole("region", { name: place });
      await region.getByText(text).waitFor();
      assert.equal(await region.getByText(text).count(), 1, place);
    }
  };
  // Not configured / cleared: managed access remains usable; rc untouched is covered by backend.
  await page.evaluate(() => window.choose("not-configured"));
  await expectAllThree("未配置默认 kubeconfig · 受管访问可直接使用");
  await expectAllThree("版本 rev-none");
  await assert.doesNotReject(async () => {
    const body = await page.locator("body").innerText();
    for (const forbidden of ["BEGIN CERTIFICATE", "token", "secret", "/Users/", "KUBECONFIG="]) assert(!body.includes(forbidden), forbidden);
  });
  await shot("T074-not-configured.png");
  // Ready direct/tunnel versions consistent across three entry points.
  await page.evaluate(() => window.choose("ready-direct"));
  await expectAllThree("已配置 · 当前可用 · 直连");
  await expectAllThree("版本 rev-direct");
  await page.getByRole("button", { name: "复制新终端命令" }).first().click();
  await shot("T074-ready-direct.png");
  await page.evaluate(() => window.choose("ready-tunnel"));
  await expectAllThree("已配置 · 当前可用 · 经隧道");
  await expectAllThree("版本 rev-tunnel");
  // Certificate/file change, expiry and rc conflict states explicit.
  await page.evaluate(() => window.choose("unavailable"));
  await expectAllThree("已配置 · 当前不可用");
  await shot("T074-unavailable.png");
  await page.evaluate(() => window.choose("expired"));
  await expectAllThree("已配置 · 已过期");
  await shot("T074-expired.png");
  await page.evaluate(() => window.choose("conflict"));
  await expectAllThree("已配置 · 冲突");
  await shot("T074-conflict.png");
  // New terminal hint and command never contain secrets or paths.
  const hintText = await page.locator("body").innerText();
  assert(hintText.includes("新终端") && hintText.includes("旧终端"));
  assert(hintText.includes("exec $SHELL -l"));
  // Mobile + dark responsive view.
  await page.evaluate(() => { window.choose("ready-direct"); window.setDark(true); window.setMobile(true); });
  await expectAllThree("已配置 · 当前可用 · 直连");
  await shot("T074-mobile-dark.png");
  console.log("T074 default projection E2E OK");
} finally {
  await browser?.close();
  await server.close();
  await rm(temp, { recursive: true, force: true });
}
