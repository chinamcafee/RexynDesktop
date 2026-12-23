// T007 隔离界面验收：真实 RexynProjectComposerMenu + 真实本地 Bridge + 隔离 Electron 窗口。
// 仅创建临时数据根中的合成项目，不连接真实云、不读取个人数据。
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { build } from "esbuild";
import { _electron } from "playwright-core";
import { createServer as createHttpServer } from "node:http";
import { once } from "node:events";
import { createServer } from "vite";
import tailwind from "@tailwindcss/vite";

const require = createRequire(import.meta.url);
const out = resolve(process.env.REXYN_UI_LOG || ".");
assert(out.includes("/uiLog/"), "REXYN_UI_LOG must point inside uiLog");
await mkdir(out, { recursive: true });
const bridgeBin = resolve(
  process.env.REXYN_BRIDGE_BIN || process.argv[2] || "../RexynControlPlane/rexyn-bridge",
);
const root = await mkdtemp(join(tmpdir(), "rexyn-template-menu-e2e-"));
await symlink(resolve("node_modules"), join(root, "node_modules"), "dir");
const pageServer = createHttpServer((_, res) => res.end("ok"));
pageServer.listen(0, "127.0.0.1");
await once(pageServer, "listening");
const portProbe = createHttpServer((_, res) => res.end());
portProbe.listen(0, "127.0.0.1");
await once(portProbe, "listening");
const bridgePort = portProbe.address().port;
await new Promise((done) => portProbe.close(done));

const vite = await createServer({
  configFile: false,
  root,
  esbuild: { jsx: "automatic" },
  resolve: { alias: { "@": resolve("packages/ui/src") }, dedupe: ["react", "react-dom"] },
  plugins: [tailwind()],
  server: { host: "127.0.0.1", hmr: false, watch: null, fs: { allow: [root, process.cwd()] } },
});
let app;
try {
  await writeFile(
    join(root, "index.html"),
    '<html lang="zh-CN" class="dark theme-zai-dark"><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>',
  );
  await writeFile(
    join(root, "entry.tsx"),
    `
import "@/styles.css";
import React, { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider";
import { RexynProjectComposerMenu } from "@/rexyn/RexynProjectComposerMenu";
import { REXYN_KKREPO_DEPLOY_VIBE_PROMPT, rexynProjectCreatePrompt } from "@/rexyn/creationPrompt";

const request = (q: any) => (window as any).rexyn.request(q);
const parse = (r: any) => JSON.parse(r.body);

function Harness() {
  const [projects, setProjects] = useState<any[]>([]);
  const [activeId, setActiveId] = useState<string | undefined>();
  const [pending, setPending] = useState<any>(undefined);
  const [receipt, setReceipt] = useState<any>(null);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    const body = parse(await request({ path: "/api/projects", method: "GET" }));
    setProjects(body.projects || []);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const onCreateProject = useCallback(async (template: any) => {
    setPending(template);
    setError("");
    const prompt = template === "kkrepo"
      ? REXYN_KKREPO_DEPLOY_VIBE_PROMPT
      : rexynProjectCreatePrompt(template);
    (window as any).lastTemplate = template;
    (window as any).lastPrompt = prompt;
    const name = "ui-" + template + "-app";
    const response = await request({
      path: "/api/v2/workspace/projects",
      method: "POST",
      body: {
        name,
        application_name: "app-" + template,
        environment: "dev",
        provider: "test",
        template,
        request_id: "ui-tpl-" + template + "-001",
      },
    });
    if (response.status !== 201) {
      setError("创建失败 " + response.status + " " + response.body);
      return null;
    }
    const created = parse(response);
    const stored = parse(await request({ path: "/api/v2/projects/" + created.workspace.projectId, method: "GET" }));
    const next = {
      template,
      status: response.status,
      storedTemplate: stored.project.template ?? "",
      deploymentId: created.workspace.deploymentId,
      projectId: created.workspace.projectId,
      environmentId: created.workspace.environmentId,
    };
    (window as any).receipt = next;
    setReceipt(next);
    setPending(undefined);
    setActiveId(created.workspace.deploymentId);
    await refresh();
    return next;
  }, [refresh]);
  return React.createElement("div", { className: "min-h-screen bg-background p-6 text-foreground" },
    React.createElement("div", { className: "mb-4 text-ui-sm text-foreground-subtle" }, "Rexyn 建项模板菜单 · 隔离验收"),
    React.createElement(RexynProjectComposerMenu, {
      projects,
      activeProjectId: activeId,
      pendingTemplate: pending,
      onSelectProject: () => {},
      onCreateProject,
      onStartScratch: () => {},
      onChooseBackupDir: () => {},
    }),
    error ? React.createElement("div", { "data-testid": "error", className: "mt-3 text-ui-caption text-destructive" }, error) : null,
    React.createElement("div", { className: "mt-6 space-y-2" },
      React.createElement("div", { className: "text-ui-caption text-foreground-subtle" }, "工作台项目（刷新回读）"),
      React.createElement("table", { className: "w-full max-w-[42rem] border border-border text-left text-ui-caption" },
        React.createElement("thead", null, React.createElement("tr", null,
          React.createElement("th", { className: "border-b border-border px-2 py-1" }, "项目"),
          React.createElement("th", { className: "border-b border-border px-2 py-1" }, "环境"),
          React.createElement("th", { className: "border-b border-border px-2 py-1" }, "模板"),
        )),
        React.createElement("tbody", null, projects.map((p: any) => React.createElement("tr", {
          key: p.id, "data-testid": "project-row", "data-project-name": p.name, "data-template": p.template ?? "",
        },
          React.createElement("td", { className: "border-b border-border px-2 py-1" }, p.name),
          React.createElement("td", { className: "border-b border-border px-2 py-1" }, p.environment),
          React.createElement("td", { className: "border-b border-border px-2 py-1 font-mono" }, p.template || "(blank)"),
        ))),
      ),
    ),
    receipt ? React.createElement("div", {
      "data-testid": "receipt",
      "data-template": receipt.template,
      "data-stored-template": receipt.storedTemplate,
      className: "mt-4 rounded-lg border border-border bg-card p-3 text-ui-caption leading-relaxed",
    },
      "回执：模板 " + receipt.template + " · 存储 " + receipt.storedTemplate + " · 状态 " + receipt.status +
      " · projectId " + receipt.projectId + " · environmentId " + receipt.environmentId,
    ) : null,
  );
}
createRoot(document.getElementById("root")!).render(
  React.createElement(ZCodeIntlProvider, { initialLocale: "zh-CN" }, React.createElement(Harness)),
);
window.requestConsole = request;
`,
  );
  await writeFile(
    join(root, "preload.cjs"),
    'const { contextBridge, ipcRenderer } = require("electron"); contextBridge.exposeInMainWorld("rexyn", { request: (q) => ipcRenderer.invoke("rexyn:console:request", q) });',
  );
  await build({
    stdin: {
      contents: `
import { app, BrowserWindow } from "electron";
import { RexynBridgeSupervisor } from "./packages/desktop/src/main/rexynBridgeSupervisor";
import { registerRexynBridgeIpc } from "./packages/desktop/src/main/rexynBridgeIpc";
app.setPath("userData", __dirname + "/profile");
app.whenReady().then(async () => {
  app.dock?.hide();
  const supervisor = new RexynBridgeSupervisor({ log: () => {} });
  app.once("before-quit", () => supervisor.dispose());
  await supervisor.start();
  const primary = new BrowserWindow({
    width: 1120,
    height: 820,
    show: false,
    webPreferences: { preload: __dirname + "/preload.cjs" },
  });
  registerRexynBridgeIpc(supervisor, (id) => id === primary.webContents.id, __dirname + "/renderer/index.html", () => []);
  primary.loadURL(process.env.TEST_PAGE);
});
`,
      resolveDir: process.cwd(),
      loader: "ts",
    },
    outfile: join(root, "main.cjs"),
    bundle: true,
    format: "cjs",
    platform: "node",
    external: ["electron"],
    logLevel: "silent",
  });
  await vite.listen();
  const pageOrigin = vite.resolvedUrls.local[0].replace(/\/+$/u, "") + "/";
  const bridgeData = join(root, "bridge");
  app = await _electron.launch({
    executablePath: require("electron"),
    args: ["--no-sandbox", "--disable-gpu", join(root, "main.cjs")],
    env: {
      PATH: process.env.PATH,
      HOME: root,
      REXYN_HOME: root,
      REXYN_BRIDGE_PORT: String(bridgePort),
      REXYN_BRIDGE_DATA_DIR: bridgeData,
      REXYN_BRIDGE_BIN: bridgeBin,
      TEST_PAGE: pageOrigin,
      ELECTRON_RENDERER_URL: pageOrigin,
    },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => console.error(error));
  await page.getByTestId("rexyn-project-composer-trigger").waitFor();
  let ready = false;
  for (let n = 0; n < 100; n++) {
    const status = await page.evaluate(async () => {
      const response = await window.requestConsole({ path: "/api/status", method: "GET" });
      return response.status;
    });
    if (status === 200) {
      ready = true;
      break;
    }
    await wait(80);
  }
  assert(ready, "isolated Bridge did not become ready");

  const shot = async (name) => {
    await mkdir(out, { recursive: true });
    await wait(250);
    assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: join(out, name + ".png"), animations: "disabled", fullPage: true });
  };

  const pickTemplate = async (template) => {
    await page.getByTestId("rexyn-project-composer-trigger").click();
    await page.getByTestId("rexyn-project-composer-menu").waitFor();
    await page.getByTestId("rexyn-new-project-entry").click();
    await page.getByTestId("rexyn-new-project-templates").waitFor();
    if (template === "k3s") {
      await shot("01-template-menu");
      const theme = await page.evaluate(() => {
        const root = document.documentElement;
        root.classList.remove("dark", "theme-zai-dark");
        root.classList.add("theme-zai-light");
        return root.className;
      });
      assert(theme.includes("theme-zai-light"));
      await shot("01-template-menu-light");
      await page.evaluate(() => {
        const root = document.documentElement;
        root.classList.remove("theme-zai-light");
        root.classList.add("dark", "theme-zai-dark");
      });
    }
    await page.getByTestId("rexyn-new-project-template-" + template).click();
    await page.waitForFunction(
      (expected) => window.receipt?.template === expected,
      template,
    );
    const receipt = await page.evaluate(() => window.receipt);
    const prompt = await page.evaluate(() => window.lastPrompt);
    assert.equal(receipt.storedTemplate, template, "stored template mismatch: " + template);
    assert(prompt.includes("template=" + template), "prompt missing structured template hint: " + template);
    await page.getByTestId("project-row").first().waitFor();
    await shot("0" + (template === "k3s" ? "2" : template === "kkrepo" ? "3" : "4") + "-created-" + template);
    return receipt;
  };

  await pickTemplate("k3s");
  await pickTemplate("kkrepo");
  await pickTemplate("blank");

  // 旧工具调用：省略 template；同一创建键重复提交只产生一个项目。
  const legacy = await page.evaluate(async () => {
    const request = window.requestConsole;
    const body = {
      name: "ui-legacy-app",
      application_name: "ui-legacy",
      environment: "dev",
      provider: "test",
      request_id: "ui-tpl-legacy-001",
    };
    const first = await request({ path: "/api/v2/workspace/projects", method: "POST", body });
    const replay = await request({ path: "/api/v2/workspace/projects", method: "POST", body });
    const forged = await request({
      path: "/api/v2/workspace/projects",
      method: "POST",
      body: { ...body, template: "kkrepo;forged", request_id: "ui-tpl-forged-001" },
    });
    return {
      firstStatus: first.status,
      first: JSON.parse(first.body),
      replayStatus: replay.status,
      replay: JSON.parse(replay.body),
      forgedStatus: forged.status,
      forgedBody: forged.body,
    };
  });
  assert.equal(legacy.firstStatus, 201);
  assert.equal(legacy.replayStatus, 200);
  assert.equal(legacy.first.workspace.projectId, legacy.replay.workspace.projectId);
  assert.equal(legacy.first.project.template ?? "", "");
  assert.equal(legacy.forgedStatus, 400);
  assert(legacy.forgedBody.includes("invalid_template"));
  await page.reload();
  await page.getByTestId("rexyn-project-composer-trigger").waitFor();
  let rows = [];
  for (let n = 0; n < 80; n++) {
    rows = await page.locator('[data-testid="project-row"]').evaluateAll((items) =>
      items.map((item) => ({
        name: item.getAttribute("data-project-name") ?? "",
        template: item.getAttribute("data-template") ?? "",
      })),
    );
    if (rows.length === 4) break;
    await wait(80);
  }
  assert.equal(rows.length, 4, "refreshed workbench project list mismatch: " + JSON.stringify(rows));
  const byName = Object.fromEntries(rows.map((row) => [row.name, row.template]));
  assert.deepEqual(
    {
      k3s: byName["ui-k3s-app"],
      kkrepo: byName["ui-kkrepo-app"],
      blank: byName["ui-blank-app"],
      legacy: byName["ui-legacy-app"] ?? "",
    },
    { k3s: "k3s", kkrepo: "kkrepo", blank: "blank", legacy: "" },
  );
  await shot("05-refreshed-workbench");
  console.log(JSON.stringify({ templates: ["k3s", "kkrepo", "blank"], legacy: "blank", rows }));
} finally {
  if (app) await app.close().catch(() => {});
  await vite.close().catch(() => {});
  await new Promise((done) => pageServer.close(done));
  await rm(root, { recursive: true, force: true });
}
