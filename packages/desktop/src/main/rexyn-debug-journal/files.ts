import { constants } from "node:fs";
import { mkdir, lstat, open, rename, unlink, type FileHandle } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { join, dirname } from "node:path";

export function hash(bytes: string | Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}
export function missing(e: unknown) {
  return (e as NodeJS.ErrnoException)?.code === "ENOENT";
}
export async function directory(path: string) {
  await mkdir(path, { mode: 0o700, recursive: true });
  if (!(await lstat(path)).isDirectory()) throw new Error("unsafe debug directory");
}
export async function regular(path: string) {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.nlink !== 1) throw new Error("unsafe debug file");
    return info;
  } catch (e) {
    if (missing(e)) return undefined;
    throw e;
  }
}
export async function readRegular(path: string, limit: number) {
  const stat = await regular(path);
  if (!stat) return;
  if (stat.size > limit) throw new Error("oversize debug file");
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1 || info.ino !== stat.ino || info.size > limit)
      throw new Error("unsafe read");
    return await file.readFile();
  } finally {
    await file.close();
  }
}
async function syncDir(root: string) {
  if (process.platform === "win32") return;
  const d = await open(root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    await d.sync();
  } finally {
    await d.close();
  }
}
export async function publish(path: string, data: string | Uint8Array) {
  await regular(path);
  const temp = join(dirname(path), ".journal-" + randomUUID());
  const f = await open(temp, "wx", 0o600);
  try {
    try {
      await f.writeFile(data);
      await f.sync();
    } finally {
      await f.close();
    }
    await rename(temp, path);
    await syncDir(dirname(path));
  } catch (e) {
    await unlink(temp).catch(() => undefined);
    throw e;
  }
}

const targets = ["events.jsonl", "transcript.md", "assets.jsonl", ".accepted.jsonl"] as const;
type Target = (typeof targets)[number];
interface Change {
  name: Target;
  offset: number;
  ino: number;
  bytes: string;
  digest: string;
  anchor: string;
}
const pending = ".append-v1.json";
async function tail(file: FileHandle, end: number) {
  const size = Math.min(end, 512);
  const data = Buffer.alloc(size);
  if (size && (await file.read(data, 0, size, end - size)).bytesRead !== size)
    throw new Error("debug tail changed");
  return hash(data);
}
// Preserve a partially written UTF-8 character exactly, without re-decoding the prefix.
async function apply(root: string, change: Change) {
  const { name, offset, ino, bytes, digest, anchor } = change;
  if (
    !targets.includes(name) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    typeof bytes !== "string" ||
    hash(bytes) !== digest
  )
    throw new Error("invalid journal");
  const path = join(root, name);
  const stat = await regular(path);
  if (!stat && ino !== 0) throw new Error("debug file missing");
  const file = await open(
    path,
    constants.O_RDWR | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    const info = await file.stat();
    const data = Buffer.from(bytes);
    const partial = info.size - offset;
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      (ino && info.ino !== ino) ||
      partial < 0 ||
      partial > data.length ||
      (await tail(file, offset)) !== anchor
    )
      throw new Error("debug file changed");
    if (partial) {
      const prefix = Buffer.alloc(partial);
      if (
        (await file.read(prefix, 0, partial, offset)).bytesRead !== partial ||
        !prefix.equals(data.subarray(0, partial))
      )
        throw new Error("debug prefix changed");
    }
    if (partial < data.length) await file.appendFile(data.subarray(partial));
    await file.sync();
  } finally {
    await file.close();
  }
}
async function complete(root: string, changes: Change[]) {
  if (
    !Array.isArray(changes) ||
    changes.length > targets.length ||
    !changes.length ||
    new Set(changes.map((c) => c.name)).size !== changes.length
  )
    throw new Error("invalid journal");
  for (const c of changes) await apply(root, c);
  await syncDir(root);
  await unlink(join(root, pending));
  await syncDir(root);
}

export async function recover(root: string) {
  const record = await readRegular(join(root, pending), 128 * 1024 * 1024);
  if (!record) return;
  await complete(root, JSON.parse(record.toString("utf8")) as Change[]);
}
export async function commit(root: string, contents: Partial<Record<Target, string>>) {
  const changes: Change[] = [];
  for (const name of targets) {
    const bytes = contents[name];
    if (!bytes) continue;
    const path = join(root, name);
    const info = await regular(path);
    const offset = info?.size ?? 0;
    let anchor = hash("");
    if (info) {
      const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        anchor = await tail(file, offset);
      } finally {
        await file.close();
      }
    }
    changes.push({ name, offset, ino: info?.ino ?? 0, anchor, bytes, digest: hash(bytes) });
  }
  if (!changes.length) return;
  const record = JSON.stringify(changes);
  if (Buffer.byteLength(record) > 128 * 1024 * 1024) throw new Error("oversize journal");
  await publish(join(root, pending), record);
  await complete(root, changes);
}
