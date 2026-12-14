// Build and verify a real release in a disposable tree. Never touch the installed app.
import assert from "node:assert/strict";
import { mkdtemp, rm, appendFile, symlink, rename, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildManagedBridge, checkManagedBridge } from "./prepare-rexyn-bridge.mjs";

const root = await mkdtemp(join(tmpdir(), "rexyn managed cloud "));
const platform = { os: process.platform, arch: process.arch };
try {
  const signed = [];
  const signBinary = (target) => {
    signed.push(target);
  };
  const release = await buildManagedBridge({ resourcesDir: root, platform, signBinary });
  const summary = checkManagedBridge(root, platform);
  assert.equal(summary.digest, release.digest);
  const tools = JSON.parse(await readFile(join(root, "cloud-tools", "release.json"), "utf8")).tools;
  assert.equal(signed.length, tools.length + 1);
  assert(signed.at(-1).endsWith(platform.os === "win32" ? "rexyn-bridge.exe" : "rexyn-bridge"));
  await assert.rejects(
    () => buildManagedBridge({ resourcesDir: root, platform, signBinary }),
    /fresh/i,
  );
  assert.throws(() => checkManagedBridge(root, { ...platform, arch: "unknown" }));
  const target = join(root, "cloud-tools", tools[0].program);
  await rename(target, target + ".original");
  assert.throws(() => checkManagedBridge(root, platform));
  if (platform.os !== "win32") {
    await symlink(target + ".original", target);
    assert.throws(() => checkManagedBridge(root, platform));
    await rm(target);
  }
  await rename(target + ".original", target);
  await appendFile(target, "modified");
  assert.throws(() => checkManagedBridge(root, platform));
  await writeFile(join(root, "cloud-tools/release.json"), "{}");
  assert.throws(() => checkManagedBridge(root, platform));
  console.log(
    "cloud release OK: native, paths with spaces, refusal of stale, missing, linked and modified files",
    tools.length,
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
