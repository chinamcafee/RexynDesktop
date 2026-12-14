// 开发态可单独编译；安装包必须在全新目录同时构建云程序和固定摘要的 Bridge。
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdtempSync, rmSync, readFileSync, renameSync } from "node:fs";
import { resolve, delimiter, dirname, join, basename } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";


// 本文件在 packages/desktop/scripts，往上三层才是仓库根。
const repoRoot = resolve(import.meta.dirname, "../../..");

const CONTROL_PLANE_CANDIDATES = [
  resolve(repoRoot, "RexynControlPlane"),
  resolve(repoRoot, "..", "RexynControlPlane"),
];

const GO_CANDIDATES = [
  "go",
  "/opt/homebrew/bin/go",
  "/usr/local/bin/go",
  `${process.env["HOME"] ?? ""}/.vfox/sdks/golang/bin/go`,
  `${process.env["HOME"] ?? ""}/go/bin/go`,
];

function findControlPlane() {
  return CONTROL_PLANE_CANDIDATES.find((dir) => existsSync(resolve(dir, "cmd", "rexyn-bridge")));
}

function findGo() {
  for (const candidate of GO_CANDIDATES) {
    if (!candidate) continue;
    try {
      execFileSync(candidate, ["version"], { stdio: "ignore" });
      return candidate;
    } catch {
      // 继续试下一个
    }
  }
  return null;
}

export function buildRexynBridge({ required = false } = {}) {
  const controlPlane = findControlPlane();
  if (!controlPlane) {
    const message = "[rexyn-bridge] 未找到 RexynControlPlane/cmd/rexyn-bridge，跳过构建";
    if (required) throw new Error(message);
    console.warn(message);
    return null;
  }
  const go = findGo();
  if (!go) {
    const message = "[rexyn-bridge] 未找到 Go 工具链，跳过构建（安装包将缺少 Bridge）";
    if (required) throw new Error(message);
    console.warn(message);
    return null;
  }
  const target = resolve(controlPlane, "rexyn-bridge");
  console.log(`[rexyn-bridge] ${go} build -o ${target} ./cmd/rexyn-bridge`);
  execFileSync(go, ["build", "-o", target, "./cmd/rexyn-bridge"], {
    cwd: controlPlane,
    stdio: "inherit",
  });
  console.log(`[rexyn-bridge] 构建完成: ${target}`);
  return target;
}

function buildPlatform(platform) {
  const os = { darwin: "darwin", linux: "linux", win32: "windows" }[platform.os];
  const arch = { arm64: "arm64", x64: "amd64" }[platform.arch];
  if (!os || !arch) throw new Error("Unsupported cloud runtime target");
  return { os, arch, program: platform.os === "win32" ? "rexyn-bridge.exe" : "rexyn-bridge" };
}

function fileHash(file) {
  if (!lstatSync(file).isFile()) throw new Error("Unsupported release file");
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

export function checkManagedBridge(resourcesDir, platform) {
  const { os, arch, program } = buildPlatform(platform);
  const bin = join(resourcesDir, program);
  const tools = join(resourcesDir, "cloud-tools");
  if (!lstatSync(tools).isDirectory() || !lstatSync(bin).isFile())
    throw new Error("Missing managed bridge");
  const file = join(tools, "release.json");
  const digest = fileHash(file);
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  if (
    manifest.protocol !== 1 ||
    manifest.os !== os ||
    manifest.arch !== arch ||
    !manifest.tools?.length ||
    !lstatSync(join(tools, "release.sig")).isFile() ||
    lstatSync(join(tools, "release.sig")).size !== 64
  )
    throw new Error("Invalid cloud release");
  const seen = new Set();
  for (const row of manifest.tools) {
    if (
      !/^[A-Za-z0-9][A-Za-z0-9._-]+$/.test(row.program) ||
      basename(row.program) !== row.program ||
      !row.vendor ||
      seen.has(row.vendor) ||
      !row.actions?.length ||
      fileHash(join(tools, row.program)) !== row.sha256
    )
      throw new Error("Invalid cloud program");
    seen.add(row.vendor);
  }
  const native = platform.os === process.platform && platform.arch === process.arch;
  if (native) {
    const home = mkdtempSync(join(tmpdir(), "rexyn-deploy-check-"));
    try {
      const result = JSON.parse(
        execFileSync(bin, ["cloud-tools-check"], {
          cwd: home,
          encoding: "utf8",
          timeout: 50000,
          maxBuffer: 1024 * 1024,
          stdio: ["ignore", "pipe", "pipe"],
          env: {
            HOME: home,
            USERPROFILE: home,
            REXYN_HOME: home,
            TEMP: home,
            TMP: home,
            TMPDIR: home,
            PATH: "",
            LANG: "C",
            ...(os === "windows" ? { SystemRoot: process.env.SystemRoot } : {}),
          },
        }),
      );
      if (
        result.ready !== true ||
        result.digest !== digest ||
        result.tools?.length !== seen.size ||
        !manifest.tools.every((tool) =>
          result.tools.some(
            (v) =>
              v.vendor === tool.vendor &&
              v.state === "ready" &&
              v.actions === tool.actions.length &&
              v.digest === tool.sha256 &&
              v.version === tool.version,
          ),
        )
      )
        throw new Error("Bridge and cloud release disagree");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }
  return { digest, native, programs: manifest.tools.map((t) => t.program) };
}

export async function buildManagedBridge({ resourcesDir, platform, signBinary }) {
  const controlPlane = findControlPlane();
  const go = findGo();
  if (!controlPlane || !go)
    throw new Error("Managed builds need the control plane checkout and Go");
  const { os, arch, program } = buildPlatform(platform);
  const target = join(resourcesDir, program);
  const dest = join(resourcesDir, "cloud-tools");
  if (existsSync(target) || existsSync(dest))
    throw new Error("Managed bridge requires a fresh staging area");
  const entry = join(controlPlane, "scripts", "build-cloud-tools.mjs");
  const { buildCloudTools } = await import(pathToFileURL(entry).href);
  const environment = {
    ...process.env,
    GOWORK: "off",
    GOFLAGS: "",
    GOENV: "off",
    GOTOOLCHAIN: "local",
  };
  if (go !== "go") environment.PATH = dirname(go) + delimiter + (environment.PATH ?? "");
  const temp = mkdtempSync(join(resourcesDir, ".managed-build-"));
  try {
    const release = buildCloudTools({
      destination: join(temp, "cloud-tools"),
      targetOS: os,
      targetArch: arch,
      signBinary,
      environment,
    });
    const bin = join(temp, program);
    execFileSync(
      go,
      [
        "build",
        "-trimpath",
        "-mod=readonly",
        "-buildvcs=false",
        "-ldflags",
        "-s -w " + release.ldflags,
        "-o",
        bin,
        "./cmd/rexyn-bridge",
      ],
      {
        cwd: controlPlane,
        stdio: "inherit",
        env: { ...environment, GOOS: os, GOARCH: arch, CGO_ENABLED: "0" },
      },
    );
    signBinary?.(bin);
    const summary = checkManagedBridge(temp, platform);
    if (summary.digest !== release.digest)
      throw new Error("Cloud release changed during packaging");
    renameSync(join(temp, "cloud-tools"), dest);
    renameSync(bin, target);
    console.log(
      "[rexyn-bridge] " +
        os +
        "/" +
        arch +
        " cloud release " +
        summary.digest +
        (summary.native ? " verified" : " cross-compiled"),
    );
    return summary;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

// 作为独立脚本运行（`pnpm prepare:rexyn-bridge`）时直接执行。
if (process.argv[1] && import.meta.url.endsWith(resolve(process.argv[1]).replaceAll("\\", "/"))) {
  buildRexynBridge({ required: false });
}
