import { createHash, randomUUID } from "node:crypto";
import {
  closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, openSync,
  readFileSync, unlinkSync, writeFileSync, type Stats,
} from "node:fs";
import { dirname, join } from "node:path";
import { digestFile, replaceFile, writeBufferSegmentsAtomically } from "./sidecar-write.js";

type ExpectedStat = Pick<Stats, "dev" | "ino" | "size" | "mtimeMs" | "ctimeMs">;
/**
 * The identity a reader hands a writer: the stat it saw, and the sha256 of
 * the bytes it read. The bytes are the only platform-independent proof that
 * the file is still the one that was read: on real Windows the stat fields
 * can match a different file with the same size and mtime (CI run
 * 48796360314), so `writeAtomically` decides on `sha256`, and uses `stat`
 * only as a cheap pre-filter.
 */
type SnapshotIdentity = ExpectedStat & { sha256: string };

/**
 * The stat of a ledger that does not exist yet (`new --create`, first-run
 * spec §3). `writeAtomically` creates the file when handed this one.
 */
export const ABSENT_STAT: SnapshotIdentity = Object.freeze({ dev: -1, ino: -1, size: -1, mtimeMs: -1, ctimeMs: -1, sha256: "" });

export type Document = {
  /** Source with BOM removed and CRLF normalised to LF. */
  text: string;
  bom: boolean;
  eol: "\n" | "\r\n";
  finalNewline: boolean;
  stat: SnapshotIdentity;
};

export function sameSnapshot(a: ExpectedStat, b: ExpectedStat): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

export function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function readRaw(path: string): { raw: Buffer; stat: SnapshotIdentity } {
  const fd = openSync(path, "r");
  let raw: Buffer;
  let stat: Stats;
  try {
    stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error("expected a regular file");
    raw = readFileSync(fd);
    testStage("read-raw");
    if (!sameSnapshot(stat, fstatSync(fd))) throw new Error("E130 file changed while being read");
  } finally {
    closeSync(fd);
  }
  return { raw, stat: { ...stat, sha256: sha256Hex(raw) } };
}

export function decodeDocument(raw: Buffer): Omit<Document, "stat"> {
  return normalizeDocument(raw.toString("utf8"));
}

export function normalizeDocument(text: string): Omit<Document, "stat"> {
  const bom = text.charCodeAt(0) === 0xfeff;
  if (bom) text = text.slice(1);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  if (eol === "\r\n") text = text.replaceAll("\r\n", "\n");
  return { text, bom, eol, finalNewline: text.endsWith("\n") };
}

export function readDocument(path: string): Document {
  const { raw, stat } = readRaw(path);
  return { ...decodeDocument(raw), stat };
}
/** The line array holds physical lines without a split sentinel at EOF. */
export function joinDocument(lines: string[], doc: Document): string {
  const text = lines.join("\n");
  const body = doc.finalNewline && lines.length > 0 ? text + "\n" : text;
  return (doc.bom ? "﻿" : "") + (doc.eol === "\r\n" ? body.replaceAll("\n", "\r\n") : body);
}

/** The entry at `path` without following a link, or undefined when nothing is there. */
export function currentFile(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** The sha256 at `path` read through an fd that never follows a link, or undefined when it is not a regular file. */
function currentSha(path: string): string | undefined {
  try { return withRegularFileNoFollow(path, digestFile)?.sha; }
  catch (error) {
    if (sidecarReadChanged(error)) return undefined;
    throw error;
  }
}

export function writeAtomically(
  path: string,
  content: string,
  expected: SnapshotIdentity,
  /** Last check right before the rename (round 38: the writer still holds its lock). */
  stillOwned?: () => boolean,
  /** Verify expensive dependencies before the final source CAS, on every retry. */
  verifyDependencies?: () => boolean,
  /** Last dependency check, after source CAS and lock ownership but before rename. */
  finalDependencies?: () => boolean,
): { ok: true } | { ok: false; stale: true } | { ok: false; lockLost: true } {
  const source = expected === ABSENT_STAT ? claimAbsent(path) : readSource(path, expected);
  if ("stale" in source) return source;

  const temp = join(dirname(path), `.issuemd-${randomUUID()}.tmp`);
  let renamed = false;
  try {
    const fd = openSync(temp, "wx", 0o600);
    try {
      writeFileSync(fd, content, "utf8");
      fchmodSync(fd, source.mode & 0o7777);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    // An external writer can still run between the check above and rename.
    // Check right before replacing it to keep that window as small as possible.
    // (On Windows the check runs again before every retry of the rename.)
    const refused = replaceFile(temp, path, () => {
      if (verifyDependencies) {
        testStage("ledger-only-before-replace");
        if (!verifyDependencies()) return { ok: false as const, lockLost: true as const };
      }
      if (!source.unchanged()) return { ok: false as const, stale: true as const };
      if (stillOwned && !stillOwned()) return { ok: false as const, lockLost: true as const };
      if (finalDependencies && !finalDependencies()) return { ok: false as const, lockLost: true as const };
      return undefined;
    });
    if (refused) return refused;
    renamed = true;
    return { ok: true };
  } finally {
    if (!renamed) {
      try { unlinkSync(temp); } catch { /* The temp file was never created. */ }
      source.release();
    }
  }
}

type WriteSource = { mode: number; unchanged: () => boolean; release: () => void } | { ok: false; stale: true };

/**
 * The file a write replaces, as read: its mode, and whether it is still those
 * bytes. The bytes, not the stat fields, decide: on real Windows the stat
 * fields can match a different file of the same size and mtime (CI run
 * 48796360314). stat stays as a cheap pre-filter; the digest is read once,
 * right before the rename, where it is safety-relevant (the frames and target
 * branches also hold the lock and have compared the bytes under it).
 */
function readSource(path: string, expected: SnapshotIdentity): WriteSource {
  const before = currentFile(path);
  if (before && !before.isFile()) throw new Error("expected a regular file (symbolic links are unsupported)");
  if (!before || !sameSnapshot(expected, before)) return { ok: false, stale: true };
  return {
    mode: before.mode,
    unchanged: () => {
      const now = currentFile(path);
      return !!now?.isFile() && sameSnapshot(expected, now) && currentSha(path) === expected.sha256;
    },
    release: () => {},
  };
}

/**
 * A ledger that did not exist (`new --create`, first-run spec §3): claim the
 * name exclusively (`wx`, so a file someone else created in the meantime is
 * never replaced; the mode comes from the umask), and replace the empty claim.
 * A replace that does not happen removes the claim, which this writer made
 * under its lock moments before; a removal that fails leaves an empty file,
 * which `new` lays out next time, as after a crash.
 */
function claimAbsent(path: string): WriteSource {
  let claim: number;
  try {
    claim = openSync(path, "wx", 0o666);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return { ok: false, stale: true };
    throw error;
  }
  let claimed: Stats;
  try {
    claimed = fstatSync(claim);
  } finally {
    closeSync(claim);
  }
  const unchanged = () => {
    const now = currentFile(path);
    return !!now?.isFile() && now.ino === claimed.ino && now.dev === claimed.dev && now.size === 0;
  };
  return {
    mode: claimed.mode,
    unchanged,
    release: () => {
      try { if (unchanged()) unlinkSync(path); } catch { /* An empty file is a valid start. */ }
    },
  };
}

// ---- byte-level writes (round 36: the archive file) --------------------

/**
 * Test-only interception points. Nothing here does anything unless
 * ISSUEMD_TEST_HOOKS=1, so a stray assignment or environment variable can
 * never change what a real command writes.
 *
 * - An in-process hook (`__setTestHook`) sees every stage name and may throw
 *   to simulate an fs error at that point.
 * - `ISSUEMD_TEST_FAULT=<stage>` SIGKILLs the process at that stage (round 36
 *   spec §13): no finally blocks run, the lock stays, files stay where they
 *   are — what a real kill leaves behind. It can only end the process early,
 *   never fake a success.
 */
export type TestHook = (stage: string) => void;
let testHook: TestHook | undefined;
/** Install `hook` (or none) and return the one it replaces (the golden harvest reads and sets it aside). */
export function __setTestHook(hook: TestHook | undefined): TestHook | undefined {
  const previous = testHook;
  testHook = hook;
  return previous;
}
/**
 * Parse counts for the differential benchmark (round 45): incremented only
 * under `ISSUEMD_TEST_HOOKS=1`, so a normal command does not touch it.
 */
let parseLedgerCount = 0;
let parsedCharacters = 0;
export function noteParseLedger(characters: number): void {
  if (process.env.ISSUEMD_TEST_HOOKS === "1") {
    parseLedgerCount++;
    parsedCharacters += characters;
    testHook?.("parse-ledger");
  }
}
export function __testParseCounts(): { parseLedger: number; characters: number } {
  return { parseLedger: parseLedgerCount, characters: parsedCharacters };
}
export function __resetTestParseCounts(): void {
  parseLedgerCount = 0;
  parsedCharacters = 0;
}

export function testStage(stage: string): void {
  if (process.env.ISSUEMD_TEST_HOOKS !== "1") return;
  testHook?.(stage);
  // `ISSUEMD_TEST_HOLD=<stage>:<ms>` pauses at a stage so a concurrency test
  // can make two processes overlap deterministically.
  const hold = /^([\w-]+):(\d+)$/.exec(process.env.ISSUEMD_TEST_HOLD ?? "");
  if (hold && hold[1] === stage) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(hold[2]));
  if (process.env.ISSUEMD_TEST_FAULT === stage) process.kill(process.pid, "SIGKILL");
}

/** fsync an open file; a named stage so tests can observe that it happened. */
export function fsyncFile(fd: number): void {
  testStage("fsync-file");
  fsyncSync(fd);
}

function notRegular(path: string): Error {
  return Object.assign(new Error(`expected a regular file (symbolic links and special files are unsupported): '${path}'`), { code: "ENOTREG" });
}

/**
 * Read a file's exact bytes without following a symbolic link or blocking on
 * a FIFO. `readRaw` follows links and opens before it checks the type, which
 * is fine for a ledger the user named but not for a sidecar issuemd derives:
 * a planted link would redirect an append to any file the user can write.
 * The lstat/fstat identity check closes the swap-between-calls window.
 */
export function readBytesNoFollow(path: string): { raw: Buffer; stat: Stats } | undefined {
  return withRegularFileNoFollow(path, (fd, stat) => ({ raw: readFileSync(fd), stat }));
}

/** Keep the existing sidecar identity checks around all reads on one fd. */
export function withRegularFileNoFollow<T>(path: string, read: (fd: number, stat: Stats) => T, allowReplacedRead = false): T | undefined {
  const linked = currentFile(path);
  if (!linked) return undefined;
  if (!linked.isFile()) throw notRegular(path);
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return undefined;
    if (code === "ELOOP") throw notRegular(path);
    throw error;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.dev !== linked.dev || stat.ino !== linked.ino) throw notRegular(path);
    const value = read(fd, stat);
    const after = fstatSync(fd);
    if (!sameSnapshot(stat, after)) {
      // Atomic replacement can detach the old inode and update its ctime
      // without changing its bytes. Only the verified read view allows it.
      const entry = allowReplacedRead && after.nlink < stat.nlink ? currentFile(path) : undefined;
      if (!entry?.isFile() || (entry.dev === stat.dev && entry.ino === stat.ino) ||
          after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) throw new Error("E130 file changed while being read");
    }
    return value;
  } finally {
    closeSync(fd);
  }
}

/**
 * fsync a directory so a rename or link in it survives power loss. Some
 * filesystems cannot sync a directory (EINVAL/ENOTSUP, or EISDIR where a
 * directory cannot be opened): the entry is already published, so that is
 * reported as "durability not confirmed" rather than as a failed write.
 *
 * Windows has no directory fsync (opening a directory for it is EPERM); the
 * rename is already durable there as far as the platform can say, so the
 * call is skipped on the real platform (not ISSUEMD_TEST_PLATFORM) after the
 * stage, and reported durable (round 74, spec §10 M5).
 */
export function fsyncDir(dir: string): { durable: boolean; code?: string } {
  let fd: number | undefined;
  try {
    testStage("fsync-dir");
    if (process.platform === "win32") return { durable: true };
    fd = openSync(dir, "r");
    fsyncSync(fd);
    return { durable: true };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EINVAL" || code === "ENOTSUP" || code === "EISDIR") return { durable: false, code };
    throw error;
  } finally {
    if (fd != null) closeSync(fd);
  }
}

/** A previously regular sidecar changed during a no-follow read. */
export const sidecarReadChanged = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException).code === "ENOTREG" || (error as Error).message === "E130 file changed while being read";

/**
 * Replace `path` with `data` byte for byte, but only while its current bytes
 * still hash to `expectedSha` ("absent": the file must not exist).
 *
 * Unlike `writeAtomically`, the guard is a content hash, not a stat
 * snapshot: the archive's caller proved its plan against the bytes it read
 * outside the lock, so the bytes are what must not have moved (spec §4 B4).
 * The hash is checked on entry and again right before the rename; only the
 * rename itself is unguarded, the same window `writeAtomically` leaves.
 */
export function writeBufferAtomically(
  path: string,
  data: Buffer,
  expectedSha: string | "absent",
  mode = 0o644,
  /** Stage name reported right after the rename, before the directory fsync. */
  renamedStage = "buffer-renamed",
  /** Last check right before the rename (round 38: the writer still holds its lock). */
  stillOwned?: () => boolean,
  expectedIdentity?: { dev: number; ino: number },
  /** A derived destination may also depend on a stable parent. */
  destinationStable?: () => boolean,
  beforeRename?: () => boolean,
  preparedIdentity?: (stat: Stats) => void,
  didRename?: () => void,
): { ok: true; durable: boolean; code?: string } | { ok: false; stale: true } | { ok: false; lockLost: true } {
  const observeStage = didRename ? (stage: string) => {
    if (stage === renamedStage) didRename();
    testStage(stage);
  } : testStage;
  return writeBufferSegmentsAtomically({ read: withRegularFileNoFollow, sidecarReadChanged, fsyncFile, fsyncDir, testStage: observeStage },
    path, [data], expectedSha, mode, renamedStage, stillOwned, expectedIdentity, destinationStable, beforeRename, preparedIdentity);
}
