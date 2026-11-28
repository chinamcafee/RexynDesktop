import { afterEach, describe, expect, it } from "vitest";
import {
  REXYN_HOME_ENV,
  getAppConfigDir,
  getZCodeDataRootDir,
  setDataBaseDir,
} from "../../services/src/paths.js";
import { resolveBootstrapSettingsFile } from "../src/main/desktopDataBaseDirBootstrap.js";

const previousRexynHome = process.env[REXYN_HOME_ENV];

afterEach(() => {
  setDataBaseDir(null);
  if (previousRexynHome === undefined) delete process.env[REXYN_HOME_ENV];
  else process.env[REXYN_HOME_ENV] = previousRexynHome;
});

describe("Rexyn explicit data root", () => {
  it("uses REXYN_HOME as the whole data root", () => {
    process.env[REXYN_HOME_ENV] = "/tmp/rexyn-profile";
    setDataBaseDir("/tmp/rexyn-other-home");
    expect(getZCodeDataRootDir()).toBe("/tmp/rexyn-profile");
    expect(getAppConfigDir()).toBe("/tmp/rexyn-profile/v2");
  });

  it("falls back to {dataBaseDir}/.RexynDesktop without REXYN_HOME", () => {
    delete process.env[REXYN_HOME_ENV];
    setDataBaseDir("/tmp/rexyn-home");
    expect(getZCodeDataRootDir()).toBe("/tmp/rexyn-home/.RexynDesktop");
    expect(getAppConfigDir()).toBe("/tmp/rexyn-home/.RexynDesktop/v2");
  });

  it("bootstraps settings from the same explicit root", () => {
    process.env[REXYN_HOME_ENV] = "/tmp/rexyn-profile";
    expect(resolveBootstrapSettingsFile("/tmp/ignored-home")).toBe(
      "/tmp/rexyn-profile/v2/settings.json",
    );
  });
});