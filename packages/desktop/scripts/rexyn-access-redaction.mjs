// Synthetic markers only. This exercises both actual on-disk debug projections.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import {register} from "tsx/esm/api";
const unregister=register();
const {appendRendererDebugEntries,SessionDebugLog,redactSecretsInText}=await import("../src/main/desktopSessionDebugLog.ts");
unregister();

const root = await mkdtemp(join(tmpdir(), "rexyn-access-redact-"));
const options = { rexynRoot: root, settingsFile: join(root, "settings.json"), agentStorageRoot: join(root, "runtime") };
const logger = new SessionDebugLog(options);
const marker = "SENTINEL-ACCESS-TEST-NOT-A-SECRET";
try {
  await writeFile(options.settingsFile, JSON.stringify({ sessionDebugLog: true }), { mode: 0o600 });
  const secrets = [
    "Authorization: Bearer " + marker,
    "X-Rexyn-Access: " + marker,
    "X-Rexyn-Access-Session: " + marker,
    "client-key-data: " + marker,
    "password=" + marker,
    "-----BEGIN OPENSSH PRIVATE KEY-----\n" + marker + "\n-----END OPENSSH PRIVATE KEY-----",
    JSON.stringify({ token: marker }),
    "http://127.0.0.1:44000/?token=" + marker,
  ];
  for (const source of secrets) assert(!redactSecretsInText(source).includes(marker), "sensitive marker retained");
  const identifierMarkers = ["AKLT", "AKTP", "AKID", "LTAI", "AKIA"].map(prefix => prefix + "SENTINELONLY1234567890");
  for (const id of identifierMarkers) assert(!redactSecretsInText(id).includes(id));
  secrets.push(...identifierMarkers);
  const sessionId = "sess_isolated";
  const rawPath = join(root, "runtime", "agents", sessionId, "agent_access");
  await mkdir(rawPath, { recursive: true });
  const testEvents = [
    { type: "tool_call_scheduled", payload: { toolName: "rexyn_access_inspect", input: { unknown: marker } } },
    { type: "turn_started", payload: { input: secrets.join("\n"), accessToken: marker } },
    { type: "model_complete", payload: { content: "retained normal result" } },
  ];
  await writeFile(join(rawPath, "transcript.jsonl"), testEvents.map((v) => JSON.stringify(v)).join("\n") + "\n");
  await logger.start();
  const output = join(root, "debugLog", sessionId);
  let mirrored = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if ((await readFile(join(output, "transcript.md"), "utf8").catch(() => "")).includes("retained normal result")) {
      mirrored = true;
      break;
    }
    await wait(50);
  }
  assert(mirrored);
  logger.stop();
  await appendRendererDebugEntries(options, {
    sessionId,
    markdown: "rexyn_access_status " + marker,
    entries: [{ rowId: "safe", text: "rexyn_access_list " + marker, role: marker }],
    assets: [{ name: "sensitive.txt", base64: Buffer.from(marker).toString("base64") }],
  });
  await appendRendererDebugEntries(options, {
    sessionId,
    markdown: "auth " + secrets.join("\n"),
    entries: [{ rowId: "safe", text: "Bearer " + marker, password: marker }],
  });
  assert(!(await readdir(output)).includes("assets"));
  const events = await readFile(join(output, "events.jsonl"), "utf8");
  for (const row of events.trim().split("\n")) JSON.parse(row);
  for (const s of [events, await readFile(join(output, "transcript.md"), "utf8")])
    assert(!s.includes(marker) && !identifierMarkers.some(id=>s.includes(id)), "sensitive marker on disk");
  console.log("access redaction OK: CLI + renderer, no raw payload or attachments");
} finally {
  logger.stop();
  await rm(root, { force: true, recursive: true });
}
