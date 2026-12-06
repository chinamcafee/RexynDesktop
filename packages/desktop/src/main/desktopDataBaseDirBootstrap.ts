import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setDataBaseDir } from "@zcode/services/node";
import { ZCODE_CREDENTIALS_FILE_ENV } from "@zcode/shared/credential-security";

/** 与 settingService 的 resolveUserHomeDir 保持同一优先级，避免隔离 Dev 实例读真实 Home。 */
export function resolveBootstrapHomeDir(): string {
  const envHome =
    process.env.ZCODE_DESKTOP_HOME_DIR?.trim() ||
    process.env.HOME?.trim() ||
    process.env.USERPROFILE?.trim();
  return envHome && envHome.length > 0 ? envHome : homedir();
}

/** Rexyn 数据根：显式 REXYN_HOME 优先，否则为 `{home}/.RexynDesktop`。 */
export function resolveBootstrapRexynRootDir(homePath: string = resolveBootstrapHomeDir()): string {
  const explicit = process.env.REXYN_HOME?.trim();
  return explicit ? resolve(explicit) : join(homePath, ".RexynDesktop");
}

export function resolveBootstrapSettingsFile(
  homePath: string = resolveBootstrapHomeDir(),
): string {
  return join(resolveBootstrapRexynRootDir(homePath), "v2", "settings.json");
}

/**
 * 一次性迁移上游的 CLI 配置到 RexynDesktop 自己的目录。
 *
 * 背景：早期版本把配置读写在上游的 ~/.zcode/cli/config.json。现在配置根改为
 * ~/.RexynDesktop/cli，若不迁移，用户此前的 MCP 服务器、插件开关会"凭空消失"。
 *
 * 规则：
 * - 新文件已存在 → 什么都不做（绝不覆盖用户已经改过的配置）；
 * - 旧文件存在 → 复制过去，旧文件保留（不删，避免误伤仍在使用上游 CLI 的场景）；
 * - 迁移结果写一条日志，便于排查"为什么会话里的工具和上次不一样"。
 */
export function migrateLegacyAgentConfig(options?: {
  homePath?: string;
  log?: (message: string) => void;
}): "copied" | "skipped" | "absent" {
  const homePath = options?.homePath ?? resolveBootstrapHomeDir();
  const target = join(resolveBootstrapRexynRootDir(homePath), "cli", "config.json");
  const legacy = join(homePath, ".zcode", "cli", "config.json");
  try {
    if (existsSync(target)) return "skipped";
    if (!existsSync(legacy)) return "absent";
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(legacy, target);
    options?.log?.(`[agent-config] 已把 ${legacy} 迁移到 ${target}`);
    return "copied";
  } catch (error) {
    options?.log?.(
      `[agent-config] 迁移失败（保留旧文件，应用照常启动）: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return "absent";
  }
}

export function extractBootstrapDataBaseDir(rawValue: unknown): string | null {
  if (!rawValue || typeof rawValue !== "object") {
    return null;
  }

  const dataBaseDir = (rawValue as { dataBaseDir?: unknown }).dataBaseDir;
  if (typeof dataBaseDir !== "string") {
    return null;
  }

  const trimmed = dataBaseDir.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readBootstrapDataBaseDirFromDisk(
  settingsFile: string = resolveBootstrapSettingsFile(),
): string | null {
  if (!existsSync(settingsFile)) {
    return null;
  }

  try {
    const raw = readFileSync(settingsFile, "utf-8");
    return extractBootstrapDataBaseDir(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function applyEarlyDataBaseDirBootstrap(): string | null {
  // Bug 原因（评审 CR-01）：ZCODE_CREDENTIALS_FILE 是 Source Server Core 的进程装配，凭据路径解析
  // 会优先采用它。Desktop 从设置了该变量的 shell / launchctl 环境启动时，Main cipher、Host 凭据服务
  // 与 Agent 会整体改用外部指定的凭据库（例如 Server 自有库）。Desktop 不是该变量的合法来源，
  // 在任何凭据读写方创建、Host fork 之前删除一次，Main、Host 与 Agent 都只用 Desktop 数据根。
  delete process.env[ZCODE_CREDENTIALS_FILE_ENV];
  const dataBaseDir = readBootstrapDataBaseDirFromDisk();
  if (dataBaseDir) {
    // 启动早期就把 dataBaseDir 注入进来，避免 logger / crashReporter 先按默认 HOME 建目录，
    // 导致后续再切换到自定义目录时，日志和 crash dump 落在两套路径里。
    setDataBaseDir(dataBaseDir);
  }
  return dataBaseDir;
}
