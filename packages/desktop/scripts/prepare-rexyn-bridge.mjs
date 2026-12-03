#!/usr/bin/env node
/**
 * 构建 Rexyn Bridge，并放到打包流程约定的位置。
 *
 * 为什么必须在打包期构建：正式版的 `Resources/rexyn-bridge` 由
 * `afterPack:copyRexynBridge` 复制而来；如果仓库里那份二进制过期，打出来的
 * 安装包就是一个"Bridge 能起来、但后端逻辑是旧版"的包，比缺文件更难排查。
 *
 * 约定位置：`{repoRoot}/../RexynControlPlane/rexyn-bridge`（submodule 布局）。
 * 找不到 Go 包或 Go 工具链时**不阻塞**（dev / 纯前端构建仍可继续），但会明确告警。
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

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
  return CONTROL_PLANE_CANDIDATES.find((dir) =>
    existsSync(resolve(dir, "cmd", "rexyn-bridge")),
  );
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

// 作为独立脚本运行（`pnpm prepare:rexyn-bridge`）时直接执行。
if (process.argv[1] && import.meta.url.endsWith(resolve(process.argv[1]).replaceAll("\\", "/"))) {
  buildRexynBridge({ required: false });
}
