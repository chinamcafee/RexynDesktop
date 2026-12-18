import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  clearPersistedSessionCookies,
  EmbeddedSessionCookiePersistence,
  EMBEDDED_SESSION_COOKIES_FILENAME,
  restorePersistedSessionCookies,
} from "../src/main/embeddedSessionCookies.js";

type FakeCookie = {
  name: string;
  value: string;
  domain: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite: "unspecified" | "no_restriction" | "lax" | "strict";
  session?: boolean;
  hostOnly?: boolean;
  expirationDate?: number;
};

class FakeCookieJar extends EventEmitter {
  readonly store: FakeCookie[] = [];
  readonly setCalls: Record<string, unknown>[] = [];
  async get() {
    return this.store.map((c) => ({ ...c }));
  }
  async set(details: Record<string, unknown>) {
    this.setCalls.push(details);
    this.store.push({
      name: String(details.name),
      value: String(details.value ?? ""),
      domain: String(details.domain ?? ""),
      path: String(details.path ?? "/"),
      secure: details.secure === true,
      httpOnly: details.httpOnly === true,
      sameSite: (details.sameSite ?? "unspecified") as FakeCookie["sameSite"],
      session: details.expirationDate === undefined,
    });
  }
  async flushStore() {}
}

const dirs: string[] = [];
function tempFile() {
  const dir = mkdtempSync(join(tmpdir(), "rexyn-session-cookie-"));
  dirs.push(dir);
  return join(dir, EMBEDDED_SESSION_COOKIES_FILENAME);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("embedded browser session cookies", () => {
  it("persists only session cookies and restores them with original attributes", async () => {
    const file = tempFile();
    const jar = new FakeCookieJar();
    jar.store.push(
      {
        name: "nodesess",
        value: "session-token",
        domain: ".console.cloud.tencent.com",
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "lax",
        session: true,
        hostOnly: false,
      },
      {
        name: "host-only-key",
        value: "host-token",
        domain: "cloud.tencent.com",
        path: "/console",
        secure: true,
        httpOnly: false,
        sameSite: "no_restriction",
        session: true,
        hostOnly: true,
      },
      {
        name: "persistent",
        value: "already-on-disk",
        domain: ".cloud.tencent.com",
        path: "/",
        sameSite: "lax",
        session: false,
        expirationDate: 4_000_000_000,
      },
    );
    const persistence = new EmbeddedSessionCookiePersistence(jar as never, file);
    await persistence.start();
    await persistence.flush();
    const written = JSON.parse(readFileSync(file, "utf8")) as FakeCookie[];
    expect(written.map((c) => c.name).sort()).toEqual(["host-only-key", "nodesess"]);
    expect(statSync(file).mode & 0o777).toBe(0o600);

    const nextJar = new FakeCookieJar();
    const restored = await restorePersistedSessionCookies(nextJar as never, file);
    expect(restored).toBe(2);
    expect(nextJar.setCalls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          url: "https://console.cloud.tencent.com/",
          name: "nodesess",
          value: "session-token",
          domain: ".console.cloud.tencent.com",
          path: "/",
          secure: true,
          httpOnly: true,
          sameSite: "lax",
        }),
        expect.objectContaining({
          url: "https://cloud.tencent.com/console",
          name: "host-only-key",
          path: "/console",
          secure: true,
          httpOnly: false,
          sameSite: "no_restriction",
        }),
      ]),
    );
    for (const call of nextJar.setCalls) {
      expect("expirationDate" in call).toBe(false);
    }
    const hostOnlyCall = nextJar.setCalls.find((c) => c.name === "host-only-key");
    expect(hostOnlyCall && "domain" in hostOnlyCall).toBe(false);
    persistence.dispose();
  });

  it("reflects logout deletions and keeps clear from resurrecting old cookies", async () => {
    const file = tempFile();
    const jar = new FakeCookieJar();
    jar.store.push({
      name: "nodesess",
      value: "token",
      domain: ".console.cloud.tencent.com",
      sameSite: "lax",
      session: true,
      hostOnly: false,
    });
    const persistence = new EmbeddedSessionCookiePersistence(jar as never, file);
    await persistence.start();
    await persistence.flush();
    expect(JSON.parse(readFileSync(file, "utf8"))).toHaveLength(1);

    jar.store.length = 0;
    await persistence.flush();
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual([]);

    jar.store.push({
      name: "nodesess",
      value: "token-again",
      domain: ".console.cloud.tencent.com",
      sameSite: "lax",
      session: true,
      hostOnly: false,
    });
    await persistence.flush();
    // 真实「全部清除」先清空 session，再让控制器删文件；之后刷新不得复活旧值。
    jar.store.length = 0;
    await persistence.clear();
    expect(() => readFileSync(file, "utf8")).toThrow(/ENOENT/);
    await persistence.flush();
    expect(() => readFileSync(file, "utf8")).toThrow(/ENOENT/);
    const afterClear = new FakeCookieJar();
    expect(await restorePersistedSessionCookies(afterClear as never, file)).toBe(0);
    expect(afterClear.setCalls).toEqual([]);
    persistence.dispose();
    await clearPersistedSessionCookies(file);
  });
});
