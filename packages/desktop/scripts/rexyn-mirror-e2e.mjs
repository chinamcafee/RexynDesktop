// 故障播种和回放均局限于临时目录。可选输入只允许三段非负整数序列。
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, mkdir, readdir, rm, symlink, link } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as pause } from "node:timers/promises";
import { promisify } from "node:util";
import { build } from "esbuild";
import { register } from "tsx/esm/api";
const done = register();
const { appendRendererDebugEntries: write, SessionDebugLog } =
  await import("../src/main/desktopSessionDebugLog.ts");
done();
const inside = process.argv[2] === "--reopen";
const root = inside ? resolve(process.argv[3]) : await mkdtemp(join(tmpdir(), "rexyn-journal-"));
assert(root.startsWith(resolve(tmpdir()) + "/rexyn-journal-"));
const settingsFile = join(root, "settings.json");
const options = { settingsFile, rexynRoot: root };
const home = (s) => join(root, "debugLog", "sess_" + s);
const digest = (data) => createHash("sha256").update(data).digest("hex");
const draft = (rowId, text = "event", source = "entity-1", extras = {}) => ({
  kind: "assistantText",
  rowId: String(rowId),
  text,
  at: "2026-01-03 00:01:00",
  source,
  createdAt: Date.parse("2026-01-03T00:00:00"),
  ...extras,
});
const send = (s, entries) => write(options, { sessionId: "sess_" + s, markdown: "", entries });
const events = async (s) =>
  (await readFile(join(home(s), "events.jsonl"), "utf8"))
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
if (inside) {
  assert.equal((await send("modern", [draft(733)])).stored, 0);
  assert.equal(
    (await send("legacy", JSON.parse(await readFile(join(root, "replay.json"))))).stored,
    0,
  );
  console.log("restart accepted without duplicates");
  process.exit(0);
}
try {
  await writeFile(settingsFile, "{}");
  assert.equal((await send("modern", [draft(1)])).reason, "disabled");
  assert.deepEqual(await readdir(root), ["settings.json"]);
  await writeFile(settingsFile, JSON.stringify({ sessionDebugLog: true }));
  assert.equal((await send("../escape", [draft(1)])).ok, false);
  const submitted = await Promise.all(
    Array.from({ length: 12 }, (_, i) => send("modern", [draft(i)])),
  );
  assert.equal(
    submitted.reduce((n, e) => n + e.stored, 0),
    1,
  );
  assert.equal(
    (await send("modern", [draft(22, "EVENT"), draft(23, "event", "entity-2")])).stored,
    2,
  );
  assert.equal((await events("modern")).length, 3);
  const shape = process.env.REXYN_SEQUENCE
    ? JSON.parse(await readFile(process.env.REXYN_SEQUENCE, "utf8"))
    : [
        [0, 1, 2, 1],
        [1, 1, 2],
        [1, 3],
      ];
  assert(
    Array.isArray(shape) &&
      shape.length === 3 &&
      shape.every(
        (v) =>
          Array.isArray(v) && v.length <= 5000 && v.every((n) => Number.isSafeInteger(n) && n >= 0),
      ),
  );
  const [a, b, c] = shape;
  await mkdir(home("legacy"));
  const prior =
    a
      .map((value, i) =>
        JSON.stringify({
          kind: "assistantText",
          at: "2026-01-03 00:00:00",
          rowId: "" + i,
          text: "event-" + value,
        }),
      )
      .join("\n") + "\n";
  await writeFile(join(home("legacy"), "events.jsonl"), prior);
  const replay = b.map((v, i) => draft(550 - i, "event-" + v, "replay-" + i));
  await writeFile(join(root, "replay.json"), JSON.stringify(replay));
  assert.equal((await send("legacy", replay)).stored, 0);
  assert.equal(await readFile(join(home("legacy"), "events.jsonl"), "utf8"), prior);
  const fresh = c.map((v, i) =>
    draft(i, "event-" + v, "fresh-" + i, { createdAt: Date.parse("2026-01-03T00:02:00") }),
  );
  assert.equal((await send("legacy", fresh)).stored, c.length);
  assert.equal((await events("legacy")).length, a.length + c.length);
  const res = await promisify(execFile)(process.execPath, [
    fileURLToPath(import.meta.url),
    "--reopen",
    root,
  ]);
  assert.match(res.stdout, /restart accepted/);
  console.log(
    "projection replay",
    a.length,
    "replayed",
    b.length,
    "new",
    c.length,
    "written",
    a.length + c.length,
  );
  // A complete intent and an interrupted UTF-8 write must recover in place.
  const before = "中断后恢复";
  const line =
    JSON.stringify({ kind: "assistantText", text: before, mirrorKey: digest("sample") }) + "\n";
  const partial = Buffer.from(line).subarray(0, Buffer.byteLength(line.split(before)[0]) + 2);
  const wal = (name, bytes) => ({
    name,
    bytes,
    digest: digest(bytes),
    anchor: digest(""),
    offset: 0,
    ino: 0,
  });
  await mkdir(home("crash"));
  await writeFile(join(home("crash"), "events.jsonl"), partial);
  await writeFile(
    join(home("crash"), ".append-v1.json"),
    JSON.stringify([wal("events.jsonl", line), wal("transcript.md", before + "\n")]),
  );
  await send("crash", [draft(1)]);
  assert.deepEqual(
    (await events("crash")).map((e) => e.text),
    [before, "event"],
  );
  assert.equal(
    (await readFile(join(home("crash"), "transcript.md"), "utf8")).split(before).length,
    2,
  );
  await mkdir(home("tamper"));
  await writeFile(join(home("tamper"), "events.jsonl"), "external");
  await writeFile(
    join(home("tamper"), ".append-v1.json"),
    JSON.stringify([wal("events.jsonl", line)]),
  );
  await assert.rejects(send("tamper", [draft(1)]));
  assert.equal(await readFile(join(home("tamper"), "events.jsonl"), "utf8"), "external");
  const target = join(root, "guarded");
  await writeFile(target, "safe");
  for (const [id, create] of [
    ["soft", symlink],
    ["hard", link],
  ]) {
    await mkdir(home(id));
    await create(target, join(home(id), "transcript.md"));
    await assert.rejects(send(id, [draft(1)]));
  }
  await symlink(root, home("alias"));
  await assert.rejects(send("alias", [draft(1)]));
  assert.equal(await readFile(target, "utf8"), "safe");
  const marker = "test-secret-not-live";
  const asset = (raw, name = "a.txt") => ({
    name,
    mime: "text/plain",
    base64: Buffer.from(raw).toString("base64"),
  });
  const assetEvent = (raw) => draft(1, "[file](assets/a.txt)", "asset", { assets: [asset(raw)] });
  await send("files", [
    assetEvent("token=" + marker),
    assetEvent("second"),
    draft(2, "rexyn_access_status " + marker, "private", { assets: [asset(marker)] }),
    draft(3, "[bad](assets/../x)", "bad", { assets: [asset(marker, "../x")] }),
  ]);
  const dir = join(home("files"), "assets");
  const names = await readdir(dir);
  assert.equal(names.length, 2);
  for (const file of names) assert(!(await readFile(join(dir, file), "utf8")).includes(marker));
  assert(!JSON.stringify(await events("files")).includes(marker));
  assert(!JSON.stringify(await readdir(home("files"))).includes("x.txt"));
  // A legacy CLI rotation may reuse the inode while increasing file size.
  const legacyDir = join(root, "agent-data", "agents", "sess_rot", "agent_a");
  await mkdir(legacyDir, { recursive: true });
  const sourceFile = join(legacyDir, "transcript.jsonl");
  const raw = (id) =>
    JSON.stringify({ type: "turn_started", id, payload: { input: "x".repeat(id) } }) + "\n";
  const tick = async () => {
    const scanner = new SessionDebugLog({ ...options, agentStorageRoot: join(root, "agent-data") });
    await scanner.tick();
    scanner.stop();
  };
  await writeFile(sourceFile, raw(1) + raw(2).slice(0, -2));
  await tick();
  assert.equal((await events("rot")).length, 1);
  await writeFile(sourceFile, raw(1) + raw(2));
  await tick();
  assert.equal((await events("rot")).length, 2);
  await writeFile(sourceFile, raw(2) + raw(3) + raw(4));
  await tick();
  assert.deepEqual(
    (await events("rot")).map((r) => r.id),
    [1, 2, 3, 4],
  );
  // Load the real renderer adapter and a controlled snapshot source.
  const js = await build({
    entryPoints: ["packages/ui/src/v4/sessionDebugMirror.ts"],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    plugins: [
      {
        name: "projection",
        setup(b) {
          b.onResolve({ filter: /sessionDataLayer\.js$/ }, () => ({
            path: "state",
            namespace: "fixture",
          }));
          b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
            contents: "export const SessionDataLayer=globalThis.layer;",
          }));
        },
      },
    ],
  });
  let calls = 0,
    notify,
    receipts = 0;
  const rows = [
    {
      kind: "assistantText",
      entityId: "source",
      turnId: "t",
      createdAt: 100,
      rowId: 3,
      text: "aa",
      state: "complete",
    },
  ];
  globalThis.layer = {};
  globalThis.window = {
    rexyn: {
      debugLogAppend: async (payload) => {
        if (!payload.entries.length) return write(options, payload);
        calls++;
        if (calls === 1) {
          rows.push({ ...rows[0], entityId: "second", rowId: 4 });
          notify();
          return { ok: false };
        }
        const ack = await write(options, payload);
        if (calls === 2) throw new Error("ack lost");
        receipts++;
        return ack;
      },
    },
  };
  const mod = await import(
    "data:text/javascript;base64," + Buffer.from(js.outputFiles[0].contents).toString("base64")
  );
  mod.installSessionDebugMirror();
  layer.onStoreAcquired(
    "sess_renderer",
    {
      getState: () => ({ snapshot: { rows: { window: rows } } }),
      subscribe: (handler) => {
        notify = handler;
      },
    },
    async () => ({}),
  );
  for (let i = 0; i < 100 && receipts < 1; i++) await pause(40);
  assert.equal((await events("renderer")).length, 2);
  rows[0].text = "bb";
  notify();
  for (let i = 0; i < 100 && receipts < 2; i++) await pause(30);
  assert.equal((await events("renderer")).length, 3);
  assert.equal(calls, 4);
  console.log(
    "journal IPC retry, row drift, same length edits, concurrent windows, partial UTF-8, redaction and unsafe files OK",
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
