/**
 * `<archive>.idx`: a deletable, rebuildable index beside an archive file, so
 * `show <archived id>` can read one frame instead of the whole file (round 60,
 * owner decision 2026-12-07: on by default, off via the ledger preamble or an
 * env var).
 *
 * Invariants (each has a test):
 *
 * 1. **Built only from a verified scan.** The writer of this file is the same
 *    `scanFrames` pass that already hashes every payload; the index never
 *    parses anything on its own.
 * 2. **An index can only cause a miss, never a wrong answer.** A read uses it
 *    only when the archive's identity (dev, ino, size, mtime) matches, the
 *    frame's header line at the recorded offset still spells the recorded
 *    kind/key/sha256/lines, and the payload bytes hash to the recorded sha256.
 *    Any failure means "read the file the old way".
 * 3. **Never written by a read command.** Only a write that already published
 *    the archive refreshes the index, so `check`/`show`/`find` on someone
 *    else's ledger leave the directory untouched.
 * 4. It is a plain JSON file; deleting it costs one full scan and nothing else.
 *
 * @internal
 */

import { createHash } from "node:crypto";
import { closeSync, constants, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isUtf8 } from "node:buffer";

const FORMAT = "issuemd-archive-index";
const VERSION = 1;

/**
 * Parse-schema fingerprint. Bump when the frame grammar, the payload hash or
 * the identity rules change, so a stale index from an older build is ignored
 * rather than trusted.
 */
const PARSER = "archive-frame-v1";

export type ArchiveIndexFrame = {
  kind: string;
  key: string;
  /** Full 64-hex payload sha256, as the frame marker records it. */
  sha256: string;
  /** 1-based archive-file line of the frame heading. */
  line: number;
  /** 1-based archive-file line of the end marker. */
  end: number;
  /** Section frames only: the heading the section was moved from (W278). */
  heading?: string;
  /** Byte offset of the frame heading. */
  offset: number;
  /** Byte offset of the first payload line. */
  payloadOffset: number;
  /** Payload byte length, LF-joined, no trailing newline. */
  payloadBytes: number;
  /** Number of payload lines. */
  lines: number;
};

export type ArchiveIndex = {
  format: typeof FORMAT;
  version: number;
  parser: string;
  archive: { name: string; dev: number; ino: number; size: number; mtimeMs: number };
  header: { ledger?: string; encoding: string; finalNewline: boolean };
  frames: ArchiveIndexFrame[];
  problems: { line: number; message: string }[];
  tornTail?: number;
  duplicates: number;
};

export type ArchiveIndexIdentity = ArchiveIndex["archive"];

/** A parse for which an index is safe to write (every frame verified). */
export type IndexSource = {
  name: string;
  identity: ArchiveIndexIdentity;
  ledger?: string;
  encoding: string;
  finalNewline: boolean;
  frames: readonly {
    kind: string;
    key: string;
    sha256: string;
    line: number;
    end: number;
    /** Section frames only: the heading the section was moved from (W278). */
    heading?: string;
    offset: number;
    payloadOffset: number;
    payloadBytes: number;
    lines: number;
  }[];
  problems: readonly { line: number; message: string }[];
  tornTail?: number;
  duplicates: number;
};

/** `<archive path>.idx` */
export function indexPath(archivePath: string): string {
  return `${archivePath}.idx`;
}

/**
 * Write the index beside the archive. Untrusted callers never get here: the
 * publisher already owns the archive. Failure is silent — a missing index is
 * a slower read, not a wrong one.
 */
export function writeArchiveIndex(archivePath: string, source: IndexSource): boolean {
  const index: ArchiveIndex = {
    format: FORMAT,
    version: VERSION,
    parser: PARSER,
    archive: source.identity,
    header: {
      ...(source.ledger !== undefined ? { ledger: source.ledger } : {}),
      encoding: source.encoding,
      finalNewline: source.finalNewline,
    },
    frames: source.frames.map((frame) => ({ ...frame })),
    problems: source.problems.map((problem) => ({ ...problem })),
    ...(source.tornTail !== undefined ? { tornTail: source.tornTail } : {}),
    duplicates: source.duplicates,
  };
  const path = indexPath(archivePath);
  // A fixed temp name (not `.issuemd-*.tmp`, which the archive crash sweeps
  // count as a publish twin): a SIGKILL can leave it behind, and the next
  // publish overwrites it, so it can never accumulate or be mistaken for one.
  const temp = `${path}.tmp`;
  try {
    writeFileSync(temp, JSON.stringify(index), { mode: 0o644 });
    renameSync(temp, path);
    return true;
  } catch {
    try { rmSync(temp, { force: true }); } catch { /* best effort */ }
    return false;
  }
}

/** Read and structurally validate an index; `undefined` on anything unexpected. */
export function readArchiveIndex(archivePath: string): ArchiveIndex | undefined {
  let text: string;
  try {
    const path = indexPath(archivePath);
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > 64 * 1024 * 1024) return undefined;
    text = readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
  let value: unknown;
  try { value = JSON.parse(text); } catch { return undefined; }
  return validIndex(value) ? value : undefined;
}

function validIndex(value: unknown): value is ArchiveIndex {
  if (typeof value !== "object" || value === null) return false;
  const index = value as Partial<ArchiveIndex>;
  if (index.format !== FORMAT || index.version !== VERSION || index.parser !== PARSER) return false;
  const archive = index.archive;
  if (!archive || typeof archive !== "object") return false;
  if (typeof archive.name !== "string" || typeof archive.size !== "number" ||
      typeof archive.dev !== "number" || typeof archive.ino !== "number" ||
      typeof archive.mtimeMs !== "number") return false;
  const header = index.header;
  if (!header || typeof header !== "object") return false;
  if (typeof header.encoding !== "string" || typeof header.finalNewline !== "boolean") return false;
  if (header.ledger !== undefined && typeof header.ledger !== "string") return false;
  if (index.duplicates !== undefined && (!Number.isSafeInteger(index.duplicates) || index.duplicates < 0)) return false;
  if (index.tornTail !== undefined && (!Number.isSafeInteger(index.tornTail) || index.tornTail < 1)) return false;
  if (!Array.isArray(index.frames) || !Array.isArray(index.problems)) return false;
  for (const problem of index.problems) {
    if (typeof problem !== "object" || problem === null) return false;
    const p = problem as { line?: unknown; message?: unknown };
    if (!Number.isSafeInteger(p.line) || typeof p.message !== "string") return false;
  }
  for (const frame of index.frames) {
    if (typeof frame !== "object" || frame === null) return false;
    const f = frame as ArchiveIndexFrame;
    if (typeof f.kind !== "string" || typeof f.key !== "string" || typeof f.sha256 !== "string") return false;
    if (f.heading !== undefined && typeof f.heading !== "string") return false;
    if (!/^[0-9a-f]{64}$/.test(f.sha256)) return false;
    for (const n of [f.line, f.end, f.offset, f.payloadOffset, f.payloadBytes, f.lines]) {
      if (!Number.isSafeInteger(n) || n < 0) return false;
    }
    if (f.payloadOffset < f.offset) return false;
    // The frame's own arithmetic must hold: heading, marker, fence, `lines`
    // payload lines, fence and end marker.
    if (f.end - f.line - 4 !== f.lines) return false;
  }
  return true;
}

/** Whether the recorded identity still describes the archive on disk. */
export function indexMatches(index: ArchiveIndex, archivePath: string): boolean {
  try {
    const stat = statSync(archivePath);
    return stat.isFile() &&
      stat.dev === index.archive.dev &&
      stat.ino === index.archive.ino &&
      stat.size === index.archive.size &&
      Math.abs(stat.mtimeMs - index.archive.mtimeMs) < 0.5;
  } catch {
    return false;
  }
}

export type IndexedFrameRead =
  | { frame: ArchiveIndexFrame; payload: string[] }
  | { problem: string }
  | { stale: true };

/**
 * Read one frame through the index. Every step re-checks the bytes it relies
 * on: the header line must still spell the recorded identity, and the payload
 * must still hash to the recorded sha256. A failure returns `stale` (fall back
 * to the full scan) or a `problem` only when the confirmed payload disagrees
 * with what the frame marker promised.
 */
export function readIndexedFrame(archivePath: string, frame: ArchiveIndexFrame): IndexedFrameRead {
  let fd: number;
  try {
    fd = openSync(archivePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch {
    return { stale: true };
  }
  try {
    const stat = statSync(archivePath);
    if (!stat.isFile()) return { stale: true };
    // A tampered/corrupted index must never drive a huge allocation or a read
    // past EOF; the frame window has to fit in the file it describes.
    if (!frameFits(frame, stat.size)) return { stale: true };
    // The frame heading is followed by the marker line; its own length is not
    // recorded, so read a window that stops at the first payload line.
    const header = readRange(fd, frame.offset, Math.max(frame.payloadOffset - frame.offset, 0));
    if (header === undefined) return { stale: true };
    if (!headerMatches(header, frame)) return { stale: true };
    const payloadBytes = frame.payloadBytes;
    if (payloadBytes === 0) return { frame, payload: [] };
    const payload = readRange(fd, frame.payloadOffset, payloadBytes);
    if (payload === undefined) return { stale: true };
    const digest = createHash("sha256").update(isUtf8(payload) ? payload : Buffer.from(payload.toString("utf8"), "utf8")).digest("hex");
    if (digest !== frame.sha256) {
      return { stale: true };
    }
    return { frame, payload: payload.toString("utf8").split("\n") };
  } catch {
    return { stale: true };
  } finally {
    closeSync(fd);
  }
}

/**
 * Verify one frame's heading and marker without reading its payload. Section
 * frames are consumed by W278 for their heading before any `load`, so the
 * index source checks those headings once at construction.
 * @internal
 */
export function readIndexedFrameHeader(archivePath: string, frame: ArchiveIndexFrame): boolean {
  let fd: number;
  try {
    fd = openSync(archivePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch {
    return false;
  }
  try {
    const stat = statSync(archivePath);
    if (!stat.isFile() || !frameFits(frame, stat.size)) return false;
    const header = readRange(fd, frame.offset, Math.max(frame.payloadOffset - frame.offset, 0));
    return header !== undefined && headerMatches(header, frame);
  } catch {
    return false;
  } finally {
    closeSync(fd);
  }
}

function frameFits(frame: ArchiveIndexFrame, size: number): boolean {
  return frame.offset <= size && frame.payloadOffset <= size && frame.payloadBytes <= size - frame.payloadOffset;
}

function headerMatches(header: Buffer, frame: ArchiveIndexFrame): boolean {
  const lines = header.toString("utf8").split("\n");
  // A section frame's heading is user-visible through W278; compare it to the
  // bytes the index was built from before anyone trusts it.
  if (frame.heading !== undefined && lines[0] !== frame.heading) return false;
  const marker = /^<!-- issuemd:archive:v1 kind=([a-z][a-z0-9-]*) key=(\S+) sha256=([0-9a-f]{64}) lines=([1-9]\d*) date=\d{4}-\d{2}-\d{2} -->$/.exec(lines[1] ?? "");
  if (!marker) return false;
  return marker[1] === frame.kind && marker[2] === frame.key && marker[3] === frame.sha256 &&
    Number(marker[4]) === frame.lines;
}

function readRange(fd: number, start: number, length: number): Buffer | undefined {
  if (length === 0) return Buffer.alloc(0);
  const bytes = Buffer.allocUnsafe(length);
  let filled = 0;
  while (filled < length) {
    const read = readSync(fd, bytes, filled, length - filled, start + filled);
    if (read === 0) return undefined;
    filled += read;
  }
  return bytes;
}

/** `foo.md.archive.md` → the index's own name, for messages and tests. */
export function indexNameFor(archiveName: string): string {
  return `${archiveName}.idx`;
}

/** Remove an index (a rebuild or a cleanup); never an error when absent. */
export function removeArchiveIndex(archivePath: string): void {
  try { rmSync(indexPath(archivePath), { force: true }); } catch { /* best effort */ }
}
