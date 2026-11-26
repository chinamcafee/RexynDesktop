import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  installPrepackagedSkills,
  readPrepackagedSkillsStatus,
  restorePrepackagedSkills,
} from "../src/main/prepackagedSkills.ts";

async function writeSkill(root: string, name: string, body: string): Promise<void> {
  await mkdir(join(root, name), { recursive: true });
  await writeFile(join(root, name, "SKILL.md"), body, "utf8");
}

async function fixture(): Promise<{
  pack: string;
  skills: string;
  state: string;
}> {
  const root = await mkdtemp(join(tmpdir(), "rexyn-prepackaged-"));
  const pack = join(root, "pack");
  const skills = join(root, "skills");
  const state = join(root, "state", "prepackaged-skills.json");
  await writeSkill(pack, "rexyn-project-create", "# v1\n");
  return { pack, skills, state };
}

test("首启安装；目录存在但不是我们装的不碰", async () => {
  const { pack, skills, state } = await fixture();
  const result = await installPrepackagedSkills({ packRoot: pack, skillsRoot: skills, statePath: state });
  assert.deepEqual(result.installed, ["rexyn-project-create"]);
  assert.equal(await readFile(join(skills, "rexyn-project-create", "SKILL.md"), "utf8"), "# v1\n");

  // 再跑一次：已经是最新，不动。
  const again = await installPrepackagedSkills({ packRoot: pack, skillsRoot: skills, statePath: state });
  assert.deepEqual(again.installed, []);
  assert.deepEqual(again.skipped, ["rexyn-project-create"]);
});

test("用户删掉后不再装回来，并记住这个决定", async () => {
  const { pack, skills, state } = await fixture();
  await installPrepackagedSkills({ packRoot: pack, skillsRoot: skills, statePath: state });
  await rm(join(skills, "rexyn-project-create"), { recursive: true, force: true });

  const result = await installPrepackagedSkills({ packRoot: pack, skillsRoot: skills, statePath: state });
  assert.deepEqual(result.removed, ["rexyn-project-create"]);
  await assert.rejects(readFile(join(skills, "rexyn-project-create", "SKILL.md")));

  const persisted = JSON.parse(await readFile(state, "utf8")) as { removed: string[] };
  assert.deepEqual(persisted.removed, ["rexyn-project-create"]);

  const third = await installPrepackagedSkills({ packRoot: pack, skillsRoot: skills, statePath: state });
  assert.deepEqual(third.removed, []);
  assert.deepEqual(third.skipped, ["rexyn-project-create"]);
  await assert.rejects(readFile(join(skills, "rexyn-project-create", "SKILL.md")));
});

test("未改动的旧版本随包更新，用户改过的保持原样", async () => {
  const { pack, skills, state } = await fixture();
  await installPrepackagedSkills({ packRoot: pack, skillsRoot: skills, statePath: state });

  // 包升级到 v2：磁盘还是我们写的 v1 → 覆盖。
  await writeSkill(pack, "rexyn-project-create", "# v2\n");
  const updated = await installPrepackagedSkills({ packRoot: pack, skillsRoot: skills, statePath: state });
  assert.deepEqual(updated.updated, ["rexyn-project-create"]);
  assert.equal(await readFile(join(skills, "rexyn-project-create", "SKILL.md"), "utf8"), "# v2\n");

  // 用户改了本地技能，再升级：保留用户版本。
  await writeFile(join(skills, "rexyn-project-create", "SKILL.md"), "# mine\n", "utf8");
  await writeSkill(pack, "rexyn-project-create", "# v3\n");
  const kept = await installPrepackagedSkills({ packRoot: pack, skillsRoot: skills, statePath: state });
  assert.deepEqual(kept.skipped, ["rexyn-project-create"]);
  assert.equal(await readFile(join(skills, "rexyn-project-create", "SKILL.md"), "utf8"), "# mine\n");
});

test("恢复：清空移除记录后重新安装，状态归零", async () => {
  const { pack, skills, state } = await fixture();
  await installPrepackagedSkills({ packRoot: pack, skillsRoot: skills, statePath: state });
  await rm(join(skills, "rexyn-project-create"), { recursive: true, force: true });
  await installPrepackagedSkills({ packRoot: pack, skillsRoot: skills, statePath: state });
  assert.deepEqual((await readPrepackagedSkillsStatus(state)).removed, ["rexyn-project-create"]);

  const restored = await restorePrepackagedSkills({ packRoot: pack, skillsRoot: skills, statePath: state });
  assert.deepEqual(restored.installed, ["rexyn-project-create"]);
  assert.equal(await readFile(join(skills, "rexyn-project-create", "SKILL.md"), "utf8"), "# v1\n");
  const status = await readPrepackagedSkillsStatus(state);
  assert.deepEqual(status.removed, []);
  assert.deepEqual(status.installed, ["rexyn-project-create"]);
});
