import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rename, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

const exec = promisify(execFile);
const script = fileURLToPath(new URL("../scripts/audit-bundle-size.mjs", import.meta.url));

describe("安装包体积报告", () => {
  it("所有格式超过原 500 MiB 后仍报告实际体积且成功退出", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bundle-size-"));
    try {
      // 复用同一个稀疏文件，避免为每种格式写入整包数据。
      let file = join(dir, "fixture");
      await writeFile(file, "");
      await truncate(file, 576.25 * 1024 * 1024);
      for (const suffix of [".zip", ".dmg", ".exe", ".AppImage", ".deb", ".other", ""]) {
        const artifact = join(dir, `package${suffix}`);
        await rename(file, artifact);
        file = artifact;
        const { stdout, stderr } = await exec(process.execPath, [script, "--artifact-path", file]);
        expect(stdout).toContain(`Artifact: ${file}`);
        expect(stdout).toContain(`Type: ${suffix.toLowerCase() || "<no-extension>"}`);
        expect(stdout).toContain("Size: 576.3 MiB");
        expect(stdout).not.toContain("Limit:");
        expect(stderr).toBe("");
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("缺少制品参数仍失败", async () => {
    await expect(exec(process.execPath, [script])).rejects.toMatchObject({
      stderr: expect.stringContaining("Usage:"),
    });
  });

  it("制品不存在仍失败", async () => {
    const missing = join(tmpdir(), `missing-${randomUUID()}.zip`);
    await expect(
      exec(process.execPath, [script, "--artifact-path", missing]),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining("ENOENT"),
    });
  });
});
