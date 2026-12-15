import { constants } from "node:fs";
import { open, readdir } from "node:fs/promises";
import { createInterface } from "node:readline";
import { join } from "node:path";
import type { JournalAsset, JournalEntry, RexynDebugJournalContract } from "./contract.js";
import { hash, regular, readRegular, publish, directory, recover, commit } from "./files.js";

// 多窗口共用同一主进程。只缓存已落盘的键；换进程后由事件流和旧记录认领表重建。
type Index = {
  stamp: string;
  keys: Set<string>;
  legacy: Map<string, number[]>;
  assets: Set<string>;
};
const cache = new Map<string, Index>();
const queues = new Map<string, Promise<number>>();
const valid = (key: unknown): key is string =>
  typeof key === "string" && /^[0-9a-f]{64}$/.test(key);
export function oldKey(kind: string, text: string) {
  return hash(JSON.stringify([kind, text]));
}
async function stamp(root: string) {
  return Promise.all(
    ["events.jsonl", ".accepted.jsonl", "assets.jsonl"].map(async (p) => {
      const st = await regular(join(root, p));
      return st ? [st.dev, st.ino, st.size, st.mtimeMs].join(":") : "";
    }),
  ).then((v) => v.join("|"));
}
async function visit(root: string, name: string, onRow: (row: Record<string, unknown>) => void) {
  const path = join(root, name);
  if (!(await regular(path))) return;
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  const input = file.createReadStream({ encoding: "utf8", autoClose: false });
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line) continue;
      let row: unknown;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      if (row && typeof row === "object") onRow(row as Record<string, unknown>);
    }
  } finally {
    lines.close();
    input.destroy();
    await file.close();
  }
}
function consume(index: Index, key: string, at: number, exact = false) {
  const times = index.legacy.get(key);
  if (!times) return;
  const position = times.findIndex((t) => (exact ? t === at : t >= at - 999));
  if (position < 0) return;
  const result = times.splice(position, 1)[0];
  if (!times.length) index.legacy.delete(key);
  return result;
}
async function load(root: string): Promise<Index> {
  const hit = cache.get(root);
  cache.delete(root);
  const revision = await stamp(root);
  if (hit?.stamp === revision) return hit;
  const index: Index = { stamp: revision, keys: new Set(), legacy: new Map(), assets: new Set() };
  await visit(root, "events.jsonl", (r) => {
    if (valid(r.mirrorKey)) {
      index.keys.add(r.mirrorKey);
      return;
    }
    if (typeof r.kind !== "string" || typeof r.text !== "string" || typeof r.at !== "string")
      return;
    const when = Date.parse(r.at.replace(" ", "T"));
    if (!Number.isFinite(when)) return;
    const key = oldKey(r.kind, r.text);
    const times = index.legacy.get(key) ?? [];
    times.push(when);
    index.legacy.set(key, times);
  });
  await visit(root, ".accepted.jsonl", (r) => {
    if (valid(r.key) && valid(r.legacy) && typeof r.at === "number" && !index.keys.has(r.key)) {
      consume(index, r.legacy, r.at, true);
      index.keys.add(r.key);
    }
  });
  await visit(root, "assets.jsonl", (r) => {
    if (typeof r.name === "string") index.assets.add(r.name);
  });
  return index;
}

async function storeAsset(root: string, asset: JournalAsset) {
  if (
    !/^[0-9a-f]{64}\.[a-z0-9]{1,8}$/.test(asset.name) ||
    asset.name.slice(0, 64) !== hash(asset.bytes)
  )
    throw new Error("invalid debug asset");
  const dir = join(root, "assets");
  await directory(dir);
  const path = join(dir, asset.name);
  const existing = await readRegular(path, 20 * 1024 * 1024);
  if (!existing) await publish(path, asset.bytes);
  else if (hash(existing) !== asset.name.slice(0, 64)) throw new Error("debug asset conflict");
}
async function persist(root: string, header: string, entries: JournalEntry[]) {
  await directory(root);
  await recover(root);
  const index = await load(root);
  let body = "",
    lines = "",
    aliases = "",
    assets = "",
    count = 0;
  for (const r of entries) {
    if (!valid(r.key)) throw new Error("invalid debug key");
    if (index.keys.has(r.key)) continue;
    index.keys.add(r.key);
    const claimed = r.legacy && r.sourceAt ? consume(index, r.legacy, r.sourceAt) : undefined;
    if (claimed !== undefined) {
      aliases += JSON.stringify({ key: r.key, legacy: r.legacy, at: claimed }) + "\n";
      continue;
    }
    for (const asset of r.assets ?? []) {
      await storeAsset(root, asset);
      if (index.assets.has(asset.name)) continue;
      index.assets.add(asset.name);
      assets +=
        JSON.stringify({ name: asset.name, mime: asset.mime, bytes: asset.bytes.length }) + "\n";
    }
    const row = JSON.parse(r.line) as Record<string, unknown>;
    lines += JSON.stringify({ ...row, mirrorKey: r.key }) + "\n";
    body += r.markdown;
    count++;
  }
  if (body && !(await regular(join(root, "transcript.md")))?.size) body = header + body;
  await commit(root, {
    "events.jsonl": lines,
    "transcript.md": body,
    "assets.jsonl": assets,
    ".accepted.jsonl": aliases,
  });
  index.stamp = await stamp(root);
  if (cache.size >= 12) cache.delete(cache.keys().next().value ?? "");
  cache.set(root, index);
  return count;
}

export const debugJournal: RexynDebugJournalContract = {
  async recover(base) {
    await directory(base);
    let conflicts = 0;
    for (const item of await readdir(base, { withFileTypes: true })) {
      if (!item.isDirectory() || !/^sess_[A-Za-z0-9_-]+$/.test(item.name)) continue;
      try {
        if (await regular(join(base, item.name, ".append-v1.json")))
          await this.append(base, item.name, "", []);
      } catch {
        conflicts++;
      }
    }
    return conflicts;
  },
  async append(base, session, header, entries) {
    if (!/^sess_[A-Za-z0-9_-]+$/.test(session) || session.length > 180)
      throw new Error("invalid session");
    const root = join(base, session);
    const active = (queues.get(root) ?? Promise.resolve(0))
      .catch(() => 0)
      .then(async () => {
        await directory(base);
        return persist(root, header, entries);
      });
    queues.set(root, active);
    try {
      return await active;
    } finally {
      if (queues.get(root) === active) queues.delete(root);
    }
  },
  async saveCursor(root, state) {
    await directory(root);
    await publish(join(root, ".state.json"), state);
  },
};
