import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  preparePackagedPtyHelper,
  resolvePackagedNodePtyPrebuildPath,
  resolveSourceNodePtyPrebuildPath,
} from "../scripts/node-pty-package-assets.mjs";

describe("node-pty package assets", () => {
  it.skipIf(process.platform === "win32")(
    "stages an executable Mac helper without changing linked files",
    () => {
      const resourcesDir = mkdtempSync(join(tmpdir(), "pty-check-"));
      try {
        const platformKey = "darwin-arm64";
        const prebuild = resolvePackagedNodePtyPrebuildPath({ resourcesDir, platformKey });
        const helper = join(dirname(prebuild), "spawn-helper");
        const other = join(resourcesDir, "fixture");
        mkdirSync(dirname(helper), { recursive: true });
        writeFileSync(other, "fixture", { mode: 0o600 });
        const prepare = () => preparePackagedPtyHelper({ resourcesDir, platformKey });
        expect(prepare).toThrow();
        for (const link of [symlinkSync, linkSync]) {
          link(other, helper);
          expect(prepare).toThrow();
          expect(statSync(other).mode & 0o777).toBe(0o600);
          rmSync(helper);
        }
        writeFileSync(helper, "test-only", { mode: 0o644 });
        prepare();
        prepare();
        expect(statSync(helper).mode & 0o777).toBe(0o755);
      } finally {
        rmSync(resourcesDir, { recursive: true, force: true });
      }
    },
  );

  it("does not expect a macOS helper on other platforms", () => {
    for (const platformKey of ["win32-x64", "linux-arm64"]) {
      expect(() => preparePackagedPtyHelper({ resourcesDir: "absent", platformKey })).not.toThrow();
    }
  });

  it("resolves the unpacked node-pty prebuild path used by packaged Windows apps", () => {
    const resolvedPath = resolvePackagedNodePtyPrebuildPath({
      resourcesDir: "C:/Program Files/ZCode/resources",
      platformKey: "win32-x64",
    }).replaceAll("\\", "/");

    expect(resolvedPath).toContain("/resources/");
    expect(resolvedPath).toMatch(
      /app\.asar\.unpacked\/node_modules\/node-pty\/prebuilds\/win32-x64\/pty\.node$/,
    );
  });

  it("resolves linux source prebuilds through package exports compatible entrypoints", () => {
    for (const platformKey of ["linux-x64", "linux-arm64"]) {
      const resolvedPath = resolveSourceNodePtyPrebuildPath({
        sourcePackageName: `@lydell/node-pty-${platformKey}`,
        platformKey,
      }).replaceAll("\\", "/");

      expect(resolvedPath).toMatch(
        new RegExp(`@lydell/node-pty-${platformKey}/prebuilds/${platformKey}/pty\\.node$`),
      );
    }
  });

  it("resolves the unpacked node-pty prebuild path used by packaged Linux apps", () => {
    const resolvedPath = resolvePackagedNodePtyPrebuildPath({
      resourcesDir: "/opt/ZCode/resources",
      platformKey: "linux-x64",
    }).replaceAll("\\", "/");

    expect(resolvedPath).toContain("/opt/ZCode/resources/");
    expect(resolvedPath).toMatch(
      /app\.asar\.unpacked\/node_modules\/node-pty\/prebuilds\/linux-x64\/pty\.node$/,
    );
  });
});
