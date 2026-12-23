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
 */

import { closeSync, constants, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readArchiveBytes } from "./archive-file-lines.js";
import { FRAME_MARKER, verifiedPayload } from "./frame-grammar.js";
import type { FrameIdentity } from "./archive-file.js";

const FORMAT = "issuemd-archive-index";
const VERSION = 1;

/**
 * Parse-schema fingerprint. Bump when the frame grammar, the payload hash or
 * the identity rules change, or a row gains a fact, so a stale index from an older build is ignored
 * rather than trusted.
 */
const PARSER = "archive-frame-v2";

/** One index row: the frame's identity (with the full 64-hex payload sha256) plus where it sits. */
export type ArchiveIndexFrame = FrameIdentity & {
  /** 1-based archive-file line of the frame heading. */
  line: number;
  /** 1-based archive-file line of the end marker. */
  end: number;
  /** Section frames only: the heading the section was moved from (W278). */
  heading?: string;
  /** The evidence frames a body names (W278); never a guess, so an index without it is not read. */
  namesEvidence: readonly string[];
  /** Byte offset of the frame heading. */
  offset: number;
  /** Byte offset of the first payload line. */
  payloadOffset: number;
  /** Payload byte length, LF-joined, no trailing newline. */
  payloadBytes: number;
  /** Number of payload lines. */
  lines: number;
};

type ArchiveIndex = {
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

type ArchiveIndexIdentity = ArchiveIndex["archive"];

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
    namesEvidence: readonly string[];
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
    if (!Array.isArray(f.namesEvidence) || !f.namesEvidence.every((sha16) => typeof sha16 === "string")) return false;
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

type IndexedFrameRead =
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
export function readIndexedFrame(archivePath: string, frame: ArchiveIndexFrame, headerOnly = false): IndexedFrameRead {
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
    // A short read throws E130, caught below: the index is stale, never an error.
    if (!headerMatches(readArchiveBytes(fd, frame.offset, Math.max(frame.payloadOffset - frame.offset, 0)), frame)) return { stale: true };
    if (headerOnly || frame.payloadBytes === 0) return { frame, payload: [] };
    const payload = verifiedPayload(readArchiveBytes(fd, frame.payloadOffset, frame.payloadBytes), frame.sha256);
    return payload ? { frame, payload } : { stale: true };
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
 */
export function readIndexedFrameHeader(archivePath: string, frame: ArchiveIndexFrame): boolean {
  return "frame" in readIndexedFrame(archivePath, frame, true);
}

function frameFits(frame: ArchiveIndexFrame, size: number): boolean {
  return frame.offset <= size && frame.payloadOffset <= size && frame.payloadBytes <= size - frame.payloadOffset;
}

function headerMatches(header: Buffer, frame: ArchiveIndexFrame): boolean {
  const lines = header.toString("utf8").split("\n");
  // A section frame's heading is user-visible through W278; compare it to the
  // bytes the index was built from before anyone trusts it.
  if (frame.heading !== undefined && lines[0] !== frame.heading) return false;
  const marker = FRAME_MARKER.exec(lines[1] ?? "");
  if (!marker) return false;
  return marker[1] === frame.kind && marker[2] === frame.key && marker[3] === frame.sha256 &&
    Number(marker[4]) === frame.lines;
}
