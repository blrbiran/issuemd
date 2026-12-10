import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { __setTestHook, fsyncDir, fsyncFile, readBytesNoFollow, sidecarReadChanged, testStage, withRegularFileNoFollow, writeBufferAtomically } from "../../src/io.js";

import { writeBufferSegmentsAtomically } from "../../src/sidecar-write.js";
import { tempDir, skipOnWin32, WIN32 } from "../kit.js";

// Round 36 T0: the byte-level primitives the archive file is written with.
// The archive must keep its bytes exactly (no decode/re-encode), refuse
// links and special files, and never replace bytes it did not read.

const root = tempDir("issuemd-io-buffer-");
afterEach(() => {
  __setTestHook(undefined);
  delete process.env.ISSUEMD_TEST_HOOKS;
});
let seq = 0;
const freshDir = () => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  return dir;
};
const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const leftovers = (dir: string) => readdirSync(dir).filter((name) => name.startsWith(".issuemd-"));

test("writes the exact bytes, including invalid UTF-8 and CR", () => {
  const dir = freshDir();
  const path = join(dir, "a.archive.md");
  writeFileSync(path, "old\n");
  const data = Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x00, 0x0d, 0x0a, 0xe4, 0xb8]);
  const result = writeBufferAtomically(path, data, sha("old\n"));
  expect(result).toEqual({ ok: true, durable: true });
  expect(readFileSync(path).equals(data)).toBe(true);
  expect(leftovers(dir)).toEqual([]);
});

test("writes ordered segments with an empty segment and a split UTF-8 code point", () => {
  const path = join(freshDir(), "a.md");
  writeFileSync(path, "old\n");
  const segments = [Buffer.from([0xe4]), Buffer.alloc(0), Buffer.from([0xb8, 0xad, 0x0a])];
  expect(writeBufferSegmentsAtomically({ read: withRegularFileNoFollow, sidecarReadChanged, fsyncFile, fsyncDir, testStage },
    path, segments, sha("old\n"), 0o644, "buffer-renamed")).toEqual({ ok: true, durable: true });
  expect(readFileSync(path, "utf8")).toBe("中\n");
});

test.skipIf(skipOnWin32(WIN32.posixModes))("an existing file keeps its mode; a new file takes the given mode", () => {
  const dir = freshDir();
  const existing = join(dir, "existing.md");
  writeFileSync(existing, "x");
  chmodSync(existing, 0o640);
  expect(writeBufferAtomically(existing, Buffer.from("y"), sha("x"), 0o600).ok).toBe(true);
  expect(statSync(existing).mode & 0o7777).toBe(0o640);

  const created = join(dir, "created.md");
  expect(writeBufferAtomically(created, Buffer.from("new\n"), "absent", 0o604).ok).toBe(true);
  expect(statSync(created).mode & 0o7777).toBe(0o604);
  expect(readFileSync(created, "utf8")).toBe("new\n");
  expect(leftovers(dir)).toEqual([]);
});

test("a sha mismatch is stale: the target is untouched and no tmp is left", () => {
  const dir = freshDir();
  const path = join(dir, "a.md");
  writeFileSync(path, "current\n");
  expect(writeBufferAtomically(path, Buffer.from("next\n"), sha("other\n"))).toEqual({ ok: false, stale: true });
  expect(readFileSync(path, "utf8")).toBe("current\n");
  // "absent" means the file must not exist yet.
  expect(writeBufferAtomically(path, Buffer.from("next\n"), "absent")).toEqual({ ok: false, stale: true });
  // A file that vanished is stale too, never recreated behind the caller's back.
  expect(writeBufferAtomically(join(dir, "gone.md"), Buffer.from("x"), sha("current\n"))).toEqual({ ok: false, stale: true });
  expect(readdirSync(dir)).toEqual(["a.md"]);
});

test("a change between the first sha check and the rename is stale and leaves no tmp", () => {
  const dir = freshDir();
  const path = join(dir, "a.md");
  writeFileSync(path, "before\n");
  process.env.ISSUEMD_TEST_HOOKS = "1";
  let fired = 0;
  __setTestHook((stage) => {
    if (stage !== "buffer-before-rename") return;
    fired++;
    writeFileSync(path, "racing writer\n");
  });
  expect(writeBufferAtomically(path, Buffer.from("mine\n"), sha("before\n"))).toEqual({ ok: false, stale: true });
  expect(fired).toBe(1);
  expect(readFileSync(path, "utf8")).toBe("racing writer\n");
  expect(leftovers(dir)).toEqual([]);
});

test("the test hook is inert unless ISSUEMD_TEST_HOOKS=1", () => {
  const dir = freshDir();
  const path = join(dir, "a.md");
  writeFileSync(path, "before\n");
  let fired = 0;
  __setTestHook(() => { fired++; });
  expect(writeBufferAtomically(path, Buffer.from("mine\n"), sha("before\n")).ok).toBe(true);
  expect(fired).toBe(0);
});

test("readBytesNoFollow returns bytes and stat, undefined for a missing file", () => {
  const dir = freshDir();
  const path = join(dir, "a.md");
  const data = Buffer.from([0xef, 0xbb, 0xbf, 0x61, 0x0d, 0x0a]);
  writeFileSync(path, data);
  const read = readBytesNoFollow(path)!;
  expect(read.raw.equals(data)).toBe(true);
  expect(read.stat.isFile()).toBe(true);
  expect(read.stat.ino).toBe(statSync(path).ino);
  expect(readBytesNoFollow(join(dir, "missing.md"))).toBeUndefined();
});

test("symbolic links are refused by both the reader and the writer", () => {
  const dir = freshDir();
  const target = join(dir, "real.md");
  writeFileSync(target, "real\n");
  const link = join(dir, "link.md");
  symlinkSync(target, link);
  expect(() => readBytesNoFollow(link)).toThrow(/regular file/);
  expect(() => writeBufferAtomically(link, Buffer.from("x"), sha("real\n"))).toThrow(/regular file/);
  expect(readFileSync(target, "utf8")).toBe("real\n");
  expect(leftovers(dir)).toEqual([]);
});

test.skipIf(skipOnWin32(WIN32.fifo))("a FIFO is refused without blocking", () => {
  const dir = freshDir();
  const fifo = join(dir, "pipe.md");
  const made = spawnSync("mkfifo", [fifo]);
  if (made.status !== 0) return; // no mkfifo on this platform
  const started = performance.now();
  expect(() => readBytesNoFollow(fifo)).toThrow(/regular file/);
  expect(() => writeBufferAtomically(fifo, Buffer.from("x"), "absent")).toThrow(/regular file/);
  expect(performance.now() - started).toBeLessThan(2000);
  expect(leftovers(dir)).toEqual([]);
});

test("fsyncDir reports a durable sync on an ordinary directory", () => {
  expect(fsyncDir(freshDir())).toEqual({ durable: true });
  // Windows has no directory fsync: fsyncDir does not open the directory there (round 74, spec §10 M5).
  if (!skipOnWin32("fsyncDir skips the directory open on Windows")) expect(() => fsyncDir(join(root, "no-such-dir"))).toThrow();
});
