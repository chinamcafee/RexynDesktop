import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, sep } from "node:path";

/**
 * Rexyn 专用技能包：预打包技能（prepackaged skills）。
 *
 * 产品决定：它们不是 runtime 的内置技能（那意味着不可卸载），而是随安装包一起发布的
 * 一份技能文件，首次启动时由主进程安装到用户技能目录 `~/.agents/skills`。装完之后
 * 就是一个普通技能：出现在设置页与 `$` 选择器里，用户可以像别的技能一样删掉。
 *
 * 三条必须守住的语义：
 *   1. **卸载要算数**：用户删掉后，下次启动不能又装回来。状态文件记着「我们装过」，
 *      启动时发现目录不见了就记为用户移除，不再安装。
 *   2. **不覆盖用户改动**：只有磁盘上的内容仍等于我们上次写入的版本时，才随新版本
 *      覆盖；用户改过的技能保持原样。
 *   3. **失败不影响启动**：这是附加能力，读写失败只记日志。
 *
 * 放在 `~/.agents/skills` 而不是 `~/.RexynDesktop/skills`：运行时扫描的是
 * `~/.RexynDesktop/skills` 与 `~/.agents/skills`，而设置页两个用户根都扫；只有 `.agents`
 * 同时满足「模型能加载」与「设置页能看见/能删」。
 */

const PACK_DIRECTORY_NAME = "rexyn-skills";
const STATE_FILE_NAME = "prepackaged-skills.json";

interface InstalledSkillState {
  /** 上次由我们写入的内容 hash；用来区分「用户改过」与「还是我们的版本」。 */
  hash: string;
  installedAt: string;
}

interface PrepackagedSkillsState {
  version: 1;
  installed: Record<string, InstalledSkillState>;
  /** 用户删除过的技能名：永久生效，直到应用提供显式的「恢复预装技能」。 */
  removed: string[];
}

export interface PrepackagedSkillsStatus {
  installed: string[];
  removed: string[];
}

export interface PrepackagedSkillsResult {
  installed: string[];
  updated: string[];
  removed: string[];
  skipped: string[];
  packRoot: string | null;
}

/** 开发态从仓库读，安装包从 `resources/rexyn-skills` 读。 */
export function resolvePrepackagedSkillsRoot(input: {
  resourcesPath: string;
  appPath: string;
  moduleDir: string;
}): string | null {
  const candidates = [
    join(input.resourcesPath, PACK_DIRECTORY_NAME),
    join(input.moduleDir, "..", "..", "resources", PACK_DIRECTORY_NAME),
    join(input.appPath, "resources", PACK_DIRECTORY_NAME),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

async function hashDirectory(root: string): Promise<string> {
  const files: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        files.push(full);
      }
    }
  };
  await walk(root);
  files.sort();
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(relative(root, file).split(sep).join("/"));
    hash.update("\0");
    hash.update(await readFile(file));
    hash.update("\0");
  }
  return hash.digest("hex");
}

async function readState(path: string): Promise<PrepackagedSkillsState> {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as Partial<PrepackagedSkillsState>;
    return {
      version: 1,
      installed: parsed.installed ?? {},
      removed: Array.isArray(parsed.removed) ? parsed.removed : [],
    };
  } catch {
    // 首次运行或文件损坏：按空状态处理；已有目录会被当作「用户自己的技能」保留。
    return { version: 1, installed: {}, removed: [] };
  }
}

async function writeState(path: string, state: PrepackagedSkillsState): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

export async function installPrepackagedSkills(input: {
  packRoot: string | null;
  /** 安装状态文件；由调用方给（主进程用 app 配置目录），单测传临时路径。 */
  statePath: string;
  skillsRoot?: string;
  log?: (message: string) => void;
}): Promise<PrepackagedSkillsResult> {
  const { packRoot } = input;
  const result: PrepackagedSkillsResult = {
    installed: [],
    updated: [],
    removed: [],
    skipped: [],
    packRoot,
  };
  if (!packRoot) return result;

  const skillsRoot = input.skillsRoot ?? join(homedir(), ".agents", "skills");
  const { statePath } = input;
  const log = input.log ?? (() => {});
  const state = await readState(statePath);
  const removed = new Set(state.removed);

  let names: string[];
  try {
    names = (await readdir(packRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return result;
  }

  for (const name of names) {
    if (removed.has(name)) {
      result.skipped.push(name);
      continue;
    }
    const source = join(packRoot, name);
    const target = join(skillsRoot, name);
    let sourceHash: string;
    try {
      sourceHash = await hashDirectory(source);
    } catch (error) {
      log(`prepackaged skill source unreadable: ${name}: ${String(error)}`);
      continue;
    }

    if (!existsSync(target)) {
      if (state.installed[name]) {
        // 我们装过、现在没了 —— 用户删掉的。记住，别装回来。
        removed.add(name);
        state.removed = [...removed];
        result.removed.push(name);
        continue;
      }
      try {
        await mkdir(dirname(target), { recursive: true });
        await cp(source, target, { recursive: true });
        state.installed[name] = { hash: sourceHash, installedAt: new Date().toISOString() };
        result.installed.push(name);
      } catch (error) {
        log(`prepackaged skill install failed: ${name}: ${String(error)}`);
      }
      continue;
    }

    const known = state.installed[name];
    if (!known) {
      // 目录已存在但不是我们装的：用户的技能，别碰。
      result.skipped.push(name);
      continue;
    }
    let currentHash: string;
    try {
      currentHash = await hashDirectory(target);
    } catch (error) {
      log(`prepackaged skill unreadable: ${name}: ${String(error)}`);
      continue;
    }
    if (currentHash !== known.hash) {
      // 用户改过：保留改动，也不再用后续版本覆盖它。
      result.skipped.push(name);
      continue;
    }
    if (currentHash === sourceHash) {
      result.skipped.push(name);
      continue;
    }
    try {
      await rm(target, { recursive: true, force: true });
      await cp(source, target, { recursive: true });
      state.installed[name] = { hash: sourceHash, installedAt: new Date().toISOString() };
      result.updated.push(name);
    } catch (error) {
      log(`prepackaged skill update failed: ${name}: ${String(error)}`);
    }
  }

  try {
    await writeState(statePath, state);
  } catch (error) {
    log(`prepackaged skill state write failed: ${String(error)}`);
  }
  return result;
}

/** 设置页用：哪些已经装好、哪些被用户移除。 */
export async function readPrepackagedSkillsStatus(statePath: string): Promise<PrepackagedSkillsStatus> {
  const state = await readState(statePath);
  const removed = new Set(state.removed);
  return {
    // installed 里保留着历史 hash 记录（用户删掉的也在），对外只报真正在磁盘上的。
    installed: Object.keys(state.installed)
      .filter((name) => !removed.has(name))
      .sort(),
    removed: [...removed].sort(),
  };
}

/**
 * 设置页「恢复预装技能」：清空 removed 记录后重跑一次安装。
 * 只恢复被移除的预装技能，不碰用户自己的技能；用户改过的预装技能仍按安装器的规则保留。
 */
export async function restorePrepackagedSkills(input: {
  packRoot: string | null;
  statePath: string;
  skillsRoot?: string;
  log?: (message: string) => void;
}): Promise<PrepackagedSkillsResult> {
  const state = await readState(input.statePath);
  // 只清 removed 不够：安装器看到「installed 里有、磁盘上没有」仍会判定为用户删除，
  // 于是恢复动作被自己刚清掉的记录再次拦下。把被移除条目的 installed 记录一起清掉，
  // 它们才会被当成首次安装；仍在磁盘上的技能保持原有 hash 记录。
  for (const name of state.removed) {
    delete state.installed[name];
  }
  state.removed = [];
  await writeState(input.statePath, state);
  return installPrepackagedSkills(input);
}
