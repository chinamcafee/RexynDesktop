import { afterEach, describe, expect, it, vi } from "vitest";
import { createInstallerMetadata, getBuildMetadata } from "../scripts/build-metadata.mjs";
import {
  createDesktopProductionBuildPlan,
  resolveDesktopBuildCwd,
  resolveDesktopProductionCleanPaths,
} from "../scripts/run-production-build.mjs";

// Windows 上 normalize会把 /repo/ 前缀转成 E:\repo\，导致路径匹配失败
const isWindows = process.platform === "win32";

describe("RexynDesktop 安装包快照", () => {
  const build = {
    appVersion: "5.2.1",
    minCompatibleVersion: "4.1.0",
    buildCommitId: "0123abcd",
    buildTime: "2026-01-01T00:00:00.000Z",
  };

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each([
    ["2026-12-31T15:59:59.999Z", "202612312359"],
    ["2026-12-31T16:00:00.000Z", "202701010000"],
    ["2028-02-28T16:07:35.000Z", "202802290007"],
    ["2026-03-02T01:05:00.000Z", "202603020905"],
  ])("按北京时间转换 %s，编译与兼容版本保持不变", (time, stamp) => {
    expect(createInstallerMetadata(build, time, "5.2.1")).toEqual({
      ...build,
      productVersion: "5.2.1",
      appVersion: `5.2.1-SNAPSHOT-${stamp}`,
      packagedAt: time,
    });
    expect(build.appVersion).toBe("5.2.1");
  });

  it("同一分钟同号，跳过编译在下一分钟重打包时取新号", () => {
    const version = (time: string) => createInstallerMetadata(build, time, "5.2.1").appVersion;
    const first = version("2026-01-01T08:00:00.000Z");
    expect(version("2026-01-01T08:00:59.999Z")).toBe(first);
    expect(version("2026-01-01T08:01:00.000Z")).not.toBe(first);
  });

  it("拒绝过期主版本、叠加快照和非法日期", () => {
    expect(() => createInstallerMetadata(build, build.buildTime, "5.2.2")).toThrow(/重新编译/);
    const old = createInstallerMetadata(build, build.buildTime, "5.2.1");
    expect(() => createInstallerMetadata(old, build.buildTime, old.appVersion)).toThrow(/主版本/);
    for (const time of ["", "2026-03-01", "2026-02-30T00:00:00.000Z", "invalid"]) {
      expect(() => createInstallerMetadata(build, time, "5.2.1")).toThrow(/打包时间/);
    }
  });

  it("直接打包按当前时间取号，跨分钟重试沿用入口冻结的 UTC 时刻", async () => {
    vi.stubEnv("REXYN_DESKTOP_PACKAGED_AT", undefined);
    vi.useFakeTimers({ toFake: ["Date"] });
    const readVersion = async () => {
      vi.resetModules();
      return (await import("../electron-builder.config.js")).default.extraMetadata.version;
    };
    const start = "2026-12-31T15:59:59.000Z";
    vi.setSystemTime(new Date(start));
    const first = await readVersion();
    expect(first).toMatch(/-SNAPSHOT-202612312359$/);
    vi.setSystemTime(new Date("2026-12-31T16:01:00.000Z"));
    expect(await readVersion()).toMatch(/-SNAPSHOT-202701010001$/);
    vi.stubEnv("REXYN_DESKTOP_PACKAGED_AT", start);
    expect(await readVersion()).toBe(first);
  });

  it.each([
    ["production", "0", "RexynDesktop", ""],
    ["production", "1", "RexynDesktop Preview", ""],
    ["test", "0", "RexynDesktop Preview", "_TEST"],
  ])("构建器为 %s 环境和 Preview=%s 生成同批平台版本", async (env, preview, product, suffix) => {
    vi.stubEnv("ZCODE_ENV", env);
    vi.stubEnv("ZCODE_PREVIEW_IDENTITY", preview);
    vi.stubEnv("REXYN_DESKTOP_PACKAGED_AT", "2026-12-31T16:07:00.000Z");
    const { default: config } = await import("../electron-builder.config.js");
    const version = `${getBuildMetadata().appVersion}-SNAPSHOT-202701010007`;
    expect(config.extraMetadata.version).toBe(version);
    expect(config.productName).toBe(product);
    expect(config.detectUpdateChannel).toBe(false);
    for (const [os, pattern, ext] of [
      ["mac", config.mac.artifactName, "dmg"],
      ["mac", config.mac.artifactName, "zip"],
      ["win", config.win.artifactName, "exe"],
      ["linux", config.linux.artifactName, "AppImage"],
      ["linux", config.linux.artifactName, "deb"],
      ["linux", config.linux.artifactName, "rpm"],
      ["linux", config.pacman.artifactName, "pkg.tar.zst"],
    ]) {
      const filename = pattern
        .replace("${productName}", config.productName)
        .replace("${version}", config.extraMetadata.version)
        .replace("${arch}", "arm64")
        .replace("${ext}", ext);
      expect(filename).toBe(`${product}-${version}-${os}-arm64${suffix}.${ext}`);
    }
  });
});

describe("createDesktopProductionBuildPlan", () => {
  it("应通过显式环境变量在各平台统一开启 production 构建", () => {
    const plan = createDesktopProductionBuildPlan({
      cwd: "/repo/packages/desktop",
      baseEnv: { PATH: "/usr/bin" },
    });

    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({
      label: "desktop production bundles",
      parallel: [
        {
          command: "pnpm",
          args: ["exec", "tsup"],
          env: {
            PATH: "/usr/bin",
            NODE_ENV: "production",
          },
        },
        {
          command: "pnpm",
          args: ["exec", "vite", "build"],
          env: {
            PATH: "/usr/bin",
            NODE_ENV: "production",
          },
        },
      ],
    });
  });

  it("默认构建 cwd 应落在 desktop 包根目录，而不是 scripts 子目录", () => {
    expect(resolveDesktopBuildCwd()).toMatch(/packages[\\/]desktop$/);
  });

  (isWindows ? it.skip : it)("生产构建前应清理会进入 app.asar 的旧 out 产物但保留 metadata", () => {
    expect(resolveDesktopProductionCleanPaths("/repo/packages/desktop")).toEqual([
      "/repo/packages/desktop/out/main",
      "/repo/packages/desktop/out/host",
      "/repo/packages/desktop/out/preinstalled-tools",
      "/repo/packages/desktop/out/preload",
      "/repo/packages/desktop/out/renderer",
      "/repo/packages/desktop/out/plugin-sandbox",
      "/repo/packages/desktop/out/extension-host",
      "/repo/packages/desktop/out/.main-build-ready",
      "/repo/packages/desktop/out/.host-build-ready",
      "/repo/packages/desktop/out/.preload-build-ready",
      "/repo/packages/desktop/out/.extension-host-build-ready",
    ]);
  });
});
