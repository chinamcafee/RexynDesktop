import { afterEach, describe, expect, it } from "vitest";
import { basename } from "node:path";
import {
  REXYN_DATA_ROOT_DIR_NAME,
  getAgentUserInstructionsFilePath,
  getAppConfigDir,
  getZCodeDataRootDir,
  setDataBaseDir,
} from "../../services/src/paths.js";

afterEach(() => setDataBaseDir(null));

describe("RexynDesktop data isolation", () => {
  it("uses ~/.RexynDesktop and never ~/.RexynDesktop", () => {
    setDataBaseDir("/tmp/rexyn-home");
    expect(REXYN_DATA_ROOT_DIR_NAME).toBe(".RexynDesktop");
    expect(basename(getZCodeDataRootDir())).toBe(".RexynDesktop");
    expect(getZCodeDataRootDir()).not.toContain(".RexynDesktop");
    expect(getAppConfigDir().endsWith("/.RexynDesktop/v2")).toBe(true);
  });

  it("resolves user instructions inside the Rexyn root", () => {
    const path = getAgentUserInstructionsFilePath({ HOME: "/tmp/rexyn-home" });
    expect(path).toBe("/tmp/rexyn-home/.RexynDesktop/AGENTS.md");
  });
});
