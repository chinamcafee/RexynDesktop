// 从 Desktop 根目录运行 node --import tsx scripts/check-rexyn-brand.mjs。
// 检查实际展示值和模板。不能要求二进制、域名、协议或用户内容中完全没有旧标识。
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractFile } from "@electron/asar";
import { installFinderOpenFolderWorkflow } from "../packages/desktop/src/main/desktopFinderOpenFolderWorkflow.ts";
import { buildWindowsOpenFolderRegistryOperations } from "../packages/desktop/src/main/desktopWindowsOpenFolderContextMenu.ts";
import { desktopMenuMessages } from "../packages/shared/src/desktopMenu.ts";
import {
  formatOfficialPluginCopy,
  resolvePluginDisplayName,
  resolvePluginAttribution,
} from "../packages/shared/src/plugin-display-name.ts";
import { FEEDBACK_TICKET_FRAMEWORK_OPTIONS } from "../packages/shared/src/feedback.ts";
import { ZCODE_AGENT_PROVIDER_LABEL } from "../packages/shared/src/zcode-agent-policy.ts";
import { ZCODE_OFFICIAL_PLUGIN_MARKETPLACE_ID } from "../packages/shared/src/plugin-marketplaces.ts";
import { formatBotMessage } from "../packages/services/src/bots/messages.ts";
import {
  buildWorkspaceFileSearchIgnoreTemplate,
  syncWorkspaceFileSearchIgnoreFromGitignore,
  resetWorkspaceFileSearchIgnoreDefaults,
} from "../packages/services/src/file/workspaceFileIgnore.ts";

const read = (path) => readFile(path, "utf8");
const brand = "RexynDesktop";
const stale = /(?<![a-z0-9_.@/-])z\s*code(?![a-z0-9_.@/-]|:share:)/iu;
const findings = new Set();
function check(label, text) {
  if (stale.test(text)) findings.add(label);
}
const homeDir = await mkdtemp(join(tmpdir(), "rx-brand-"));
try {
  for (const locale of ["zh-CN", "en-US"]) {
    check(locale + " menus", Object.values(desktopMenuMessages[locale]).join("\n"));
    check(
      locale + " bot",
      ["userNotBound", "helpTitle", "permissionExpired", "elicitationExpired"]
        .map((id) => formatBotMessage(locale, id))
        .join("\n"),
    );
    const ops = buildWindowsOpenFolderRegistryOperations({ executablePath: "app.exe", locale });
    for (const { args } of ops) {
      assert(args[1].includes("RexynDesktop.OpenInZCode"));
      if (args.includes("/ve") && !args[1].endsWith("\\command"))
        check(locale + " Windows", args[args.indexOf("/d") + 1]);
    }
    installFinderOpenFolderWorkflow({
      platform: "darwin",
      locale,
      homeDir,
      logger: { info() {}, warn: console.warn },
      refreshServicesIndex() {},
    });
    const file = join(homeDir, "Library/Services/Open in RexynDesktop.workflow/Contents");
    check(locale + " Finder", await read(join(file, "Info.plist")));
    assert((await read(join(file, "document.wflow"))).includes("zcode://workspace/open?"));
  }
} finally {
  await rm(homeDir, { recursive: true, force: true });
}
const framework = FEEDBACK_TICKET_FRAMEWORK_OPTIONS.find((item) => item.value === "zcode-agent");
assert(framework);
check("feedback", framework.label);
check("agent label", ZCODE_AGENT_PROVIDER_LABEL);
const plugin = { name: "zcode-guide", marketplace: ZCODE_OFFICIAL_PLUGIN_MARKETPLACE_ID };
check("plugin fallback", resolvePluginDisplayName(plugin, "en-US"));
for (const word of ["Z Code", "ZCode", "zcode"]) {
  assert.deepEqual(resolvePluginAttribution(plugin.marketplace, word), {
    source: true,
    text: brand,
  });
  assert.deepEqual(resolvePluginAttribution("private", word), { source: false, text: word });
  assert.equal(
    resolvePluginAttribution(plugin.marketplace, word + " community").text,
    word + " community",
  );
  const listing = {
    displayName: word + " Guide",
    displayNameI18n: { "zh-CN": "在" + word + "中" },
  };
  for (const locale of ["en-US", "zh-CN"]) {
    const label = resolvePluginDisplayName({ ...plugin, listing }, locale);
    if (!label.includes(brand)) findings.add("cached product listing");
  }
  assert.equal(
    resolvePluginDisplayName({ name: "third-party", marketplace: "custom", listing }, "en-US"),
    listing.displayName,
  );
}
assert.equal(
  resolvePluginDisplayName(
    {
      name: "zcode-site",
      id: "zcode-site@" + plugin.marketplace,
      listing: { displayName: "Z Code Sites" },
    },
    "en-US",
  ),
  "RexynDesktop Sites",
);
const untouched = "https://zcode.z.ai zcode://workspace .zcodeignore @zcode/shared zcode-guide";
assert.equal(formatOfficialPluginCopy(plugin.marketplace, untouched), untouched);
const template = buildWorkspaceFileSearchIgnoreTemplate(null);
check("new search template", template);
const old = template.replaceAll(brand, "ZCode") + "\n# User ZCode\nkeep-me/\n";
for (const update of [
  syncWorkspaceFileSearchIgnoreFromGitignore,
  resetWorkspaceFileSearchIgnoreDefaults,
]) {
  const result = update(old, "build/\n");
  assert(result.includes("# User ZCode\nkeep-me/"), "must preserve existing custom section");
}
const cli = "apps/zcode-cli/packages/";
for (const pkg of await readdir(cli)) {
  const commands = join(cli, pkg, "commands");
  const files = await readdir(commands).catch((e) => {
    if (e.code !== "ENOENT") throw e;
    return [];
  });
  for (const file of files.filter((name) => name.endsWith(".md"))) {
    const contents = await read(join(commands, file));
    check(pkg + " command " + file, contents.match(/^description:\s*(.*)$/mu)?.[1] ?? "");
  }
}
const localeRoot = "packages/ui/src/i18n/locales/";
const locales = (await readdir(localeRoot)).filter((file) => file.endsWith(".ts"));
for (const file of locales) {
  for (const line of (await read(localeRoot + file)).split("\n")) {
    if (/^\s*\/\//u.test(line)) continue;
    check(file, line.replace(/^\s*"[^"]+":/u, "").replace(/https?:\/\/\S+/gu, ""));
  }
}
for (const file of [
  "packages/desktop/src/renderer/cua-permission-panel.html",
  "packages/desktop/src/renderer/plugin-sandbox.html",
  "packages/web-share/index.html",
  "packages/web-share/src/main.tsx",
  "packages/android/app/src/main/res/values/strings.xml",
  "packages/android/app/src/main/res/values-zh-rCN/strings.xml",
  cli + "zcode-site-plugin/src/ui/i18n.ts",
  cli + "office-runtime/ui/i18n.ts",
  cli + "bootstrap/src/app/official-plugin-definitions.ts",
  cli + "tui/src/app-sidebar.tsx",
]) {
  for (const line of (await read(file)).split("\n")) {
    if (!/^\s*(?:\/\/|\*|\/\*|import )/u.test(line)) check(file, line);
  }
}
for (const file of [
  "packages/desktop/src/main/index.ts",
  "packages/desktop/src/main/desktopCommandHandlers.ts",
  "packages/desktop/build/installer.nsh",
]) {
  for (const line of (await read(file)).split("\n")) {
    if (
      /message:|detail:|[<>]title[<>]|<label|DetailPrint|MUI_HEADER_TEXT|CleanupErrorMessage|를 다시/u.test(
        line,
      )
    )
      check(file, line);
  }
}
const main = await read("packages/desktop/src/main/index.ts");
const confirm = main.slice(
  main.indexOf("function confirmAppQuit("),
  main.indexOf("async function executeDesktopCommandForApp("),
);
assert(confirm.includes("defaultId: 1") && confirm.includes("cancelId: 1"));
assert(
  confirm.includes("runningAgentSessionCount") && confirm.includes("getCreatingWorktreeCount"),
);
assert.equal(findings.size, 0, "unbranded display surfaces: " + [...findings].join(", "));
console.log(
  "Display copy OK:",
  locales.length,
  "locales, native menus, installer, helpers, plugins, sharing, remote, bot and data boundaries",
);

// 构建会单独准备 Agent 和内置插件，源码检查不能证明签名包里实际使用了新文案。
if (process.argv[2]) {
  const resources = process.argv[2];
  const archive = join(resources, "app.asar");
  const shell = extractFile(archive, "out/main/index.js").toString("utf8");
  const manifest = JSON.parse(extractFile(archive, "package.json"));
  const agent = await read(join(resources, "glm/zcode.cjs"));
  assert(manifest.productName.startsWith(brand));
  assert.equal(manifest.name, "@zcode/desktop");
  for (const text of ["Quit Z Code?", "ZCode Endpoint", "ZCode credentials are corrupt"])
    assert(!shell.includes(text), "outdated desktop: " + text);
  for (const text of [
    "ZCode Guide",
    "ZCode Sites",
    "Starting ZCode",
    "ZCode requested permissions to",
  ])
    assert(!agent.includes(text), "outdated bundled agent: " + text);
  assert(shell.includes("zcode://workspace/open?"));
  assert(agent.includes("zcode-plugins-official"));
  assert(agent.includes("RexynDesktop Guide"));
  const packages = join(resources, "glm/packages");
  let pluginCount = 0;
  let skillCount = 0;
  let commandCount = 0;
  for (const dir of await readdir(packages)) {
    const base = join(packages, dir);
    const file = await read(join(base, ".zcode-plugin/plugin.json")).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    if (file) {
      const entry = JSON.parse(file);
      pluginCount++;
      check(dir + " description", entry.description ?? "");
      if (entry.author?.name)
        check(
          dir + " source",
          resolvePluginAttribution(plugin.marketplace, entry.author.name).text,
        );
    }
    const commands = await readdir(join(base, "commands"), { withFileTypes: true }).catch((e) => {
      if (e.code !== "ENOENT") throw e;
      return [];
    });
    for (const command of commands) {
      if (!command.isFile() || !command.name.endsWith(".md")) continue;
      commandCount++;
      const content = await read(join(base, "commands", command.name));
      const description = content.match(/^description:\s*(.*)$/mu)?.[1] ?? "";
      check(dir + " command: " + command.name, description);
    }
    const skills = await readdir(join(base, "skills"), { withFileTypes: true }).catch((e) => {
      if (e.code !== "ENOENT") throw e;
      return [];
    });
    for (const skill of skills) {
      if (!skill.isDirectory()) continue;
      const doc = await read(join(base, "skills", skill.name, "SKILL.md")).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
      if (!doc) continue;
      skillCount++;
      check(dir + " skill", doc.match(/^description:\s*(.*)$/mu)?.[1] ?? "");
    }
  }
  assert(pluginCount > 0 && skillCount > 0 && commandCount > 0);
  assert.equal(findings.size, 0, "unbranded bundle text: " + [...findings].join(", "));
  console.log("Bundled manifests", pluginCount, "skills", skillCount, "commands", commandCount);
  console.log("Packaged display copy OK, retained product, plugin and workspace identities");
}
