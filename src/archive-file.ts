/**
 * The archive file beside a ledger (`<stem>.archive.md`, round 36 spec §1–§5).
 *
 * It is an append-only, content-addressed frame store: issuemd only ever adds
 * frames and never rewrites bytes already there. A frame is identified by
 * (kind, key, sha256 of its payload), so a retry after a crash recognises a
 * frame it already wrote instead of writing a second copy.
 *
 * Everything in this module is pure except `directoryEntries`; the CLI owns
 * reads, the lock and the writes.
 */

import { createHash } from "node:crypto";
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { idText, parseId } from "./issue-id.js";

// ---- names -------------------------------------------------------------

/** A directory entry with the inode `lstat` reported for it. */
export type DirEntry = { name: string; ino: number | bigint };

/** List `dir` with each entry's inode. An entry that vanished mid-scan is skipped. */
export function directoryEntries(dir: string): DirEntry[] {
  const out: DirEntry[] = [];
  for (const name of readdirSync(dir)) {
    try {
      out.push({ name, ino: lstatSync(join(dir, name)).ino });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return out;
}

// Case folding via upper-then-lower also folds ß/ẞ and similar; NFC first so
// a decomposed é and a precomposed é compare equal (spec §1).
const fold = (name: string) => name.normalize("NFC").toUpperCase().toLowerCase();
const reservedName = (name: string) => name.startsWith(".issuemd-") || /^\..*\.issuemd-lock$/.test(name);

/**
 * Derive the archive name from the ledger's real directory entry.
 *
 * The real name is the entry with the ledger's inode, not the spelling on the
 * command line: on a case-insensitive volume `issue-x.md` opens `Issue-X.md`,
 * and deriving from the typed spelling would create a second, differently
 * cased archive. Any entry equal to the derived name only after NFC or case
 * folding makes the archive ambiguous: depending on the volume it is the same
 * file or a different one, and issuemd cannot tell which.
 */
export function archiveNameFor(
  ledgerBase: string,
  entries: readonly DirEntry[],
  ledgerIno: number | bigint,
): { name: string } | { refusal: string; code: 3 } {
  const own = entries.filter((entry) => entry.ino === ledgerIno);
  if (own.length === 0) {
    return { refusal: `cannot find the directory entry of '${ledgerBase}'; the archive file name cannot be derived`, code: 3 };
  }
  if (own.length > 1) {
    const names = own.map(({ name }) => `'${name}'`).join(", ");
    return { refusal: `'${ledgerBase}' has several names in its directory (${names}); a hard-linked ledger cannot own an archive file`, code: 3 };
  }
  const real = own[0]!.name;
  const name = `${real.endsWith(".md") ? real.slice(0, -3) : real}.archive.md`;
  if (reservedName(name)) return { refusal: `the archive file name '${name}' is reserved for issuemd's own files`, code: 3 };
  const twins = entries.filter((entry) => entry.name !== name && fold(entry.name) === fold(name));
  if (twins.length > 0) {
    const names = twins.map(({ name: twin }) => `'${twin}'`).join(", ");
    return { refusal: `archive file name '${name}' is ambiguous: ${names} differs only in case or Unicode normalisation; rename it`, code: 3 };
  }
  return { name };
}

// ---- header ------------------------------------------------------------

const HEADER_MARKER = /^<!-- issuemd:archive-file:v1 ledger=(.+) -->$/;

/**
 * The two fixed header lines that tie an archive file to one ledger, so two
 * ledgers can never share one archive and one ledger lock covers every writer.
 */
export function ARCHIVE_HEADER(ledgerName: string): [string, string] {
  // The value sits inside an HTML comment: `-->` would end it early, and a
  // line break or control character would split or hide the header.
  if (ledgerName === "" || ledgerName.includes("-->") || /[\u0000-\u001f\u007f\u2028\u2029]/.test(ledgerName)) {
    throw new Error(`Ledger name cannot be recorded in an archive header: ${JSON.stringify(ledgerName)}`);
  }
  return [`# ${ledgerName} 归档`, `<!-- issuemd:archive-file:v1 ledger=${ledgerName} -->`];
}

// ---- frames ------------------------------------------------------------

export type FrameInput = { kind: "body"; key: string; date: string; payload: string[] };
export type Frame = {
  kind: string;
  key: string;
  sha256: string;
  date: string;
  payload: string[];
  /** 1-indexed line of the frame heading. */
  line: number;
  /** 1-indexed line of the end marker. */
  end: number;
};
export type ArchiveProblem = { line: number; message: string };
export type ParsedArchive = {
  ledger?: string;
  frames: Frame[];
  problems: ArchiveProblem[];
  /** 1-indexed first line of an incomplete tail; appends are refused while set. */
  tornTail?: number;
  /** Frames dropped because an identical (kind, key, sha256) frame came first. */
  duplicates: number;
  finalNewline: boolean;
  encoding: "ok" | "bom" | "crlf" | "invalid-utf8";
};

const FRAME_MARKER = /^<!-- issuemd:archive:v1 kind=([a-z][a-z0-9-]*) key=(\S+) sha256=([0-9a-f]{64}) lines=([1-9]\d*) date=(\d{4}-\d{2}-\d{2}) -->$/;
const END_MARKER = "<!-- issuemd:archive:end -->";
const bodyHeading = (key: string) => `### #${key} 关闭正文（issuemd 外置，勿手改）`;

/** sha256 of the payload's UTF-8 bytes: lines joined by LF, no trailing newline, no BOM. */
export function payloadSha(payload: readonly string[]): string {
  return createHash("sha256").update(payload.join("\n"), "utf8").digest("hex");
}

function validDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date;
}

function tildeRun(line: string): number {
  return /^ {0,3}(~{3,})/.exec(line)?.[1]?.length ?? 0;
}

const canonicalKey = (key: string) => {
  const parsed = parseId(key);
  return parsed !== undefined && idText(parsed) === key;
};

/** Serialize one frame. The date is for people only; it is not part of the frame's identity. */
export function serializeArchiveFrame({ kind, key, date, payload }: FrameInput): string[] {
  if (kind !== "body" || !canonicalKey(key) || !validDate(date)) {
    throw new Error("Invalid archive frame kind, key or date");
  }
  // Written bytes are LF only (spec §2): a CR inside a line would make the
  // frame unreadable to this same parser.
  if (!payload.some((line) => line.trim() !== "") || payload.some((line) => /[\r\n]/.test(line))) {
    throw new Error("Archive frame payload must be non-empty LF-only lines");
  }
  const fence = "~".repeat(payload.reduce((length, line) => Math.max(length, tildeRun(line) + 1), 3));
  return [
    bodyHeading(key),
    `<!-- issuemd:archive:v1 kind=${kind} key=${key} sha256=${payloadSha(payload)} lines=${payload.length} date=${date} -->`,
    fence, ...payload, fence, END_MARKER,
  ];
}

/**
 * Read one frame starting at 0-indexed `at`. Like close-note `readFrame`, the
 * closing fence and end marker must sit exactly where the count puts them:
 * searching forward would let a payload line impersonate the frame's end.
 */
function readFrame(lines: string[], at: number): { frame: Frame } | { problem: string } | undefined {
  const heading = lines[at]!;
  if (!heading.startsWith("### ")) return undefined;
  const meta = FRAME_MARKER.exec(lines[at + 1] ?? "");
  if (!meta) return { problem: "archive frame heading without a valid frame marker" };
  const [, kind, key, sha256, count, date] = meta as unknown as [string, string, string, string, string, string];
  const size = Number(count);
  const fence = lines[at + 2] ?? "";
  // The end marker sits at at+4+size; a count reaching past EOF is a torn frame.
  if (!/^~{3,}$/.test(fence) || !Number.isSafeInteger(size) || at + 4 + size > lines.length - 1) {
    return { problem: "archive frame is truncated or its fence is missing" };
  }
  const close = at + 3 + size;
  if (lines[close] !== fence || lines[close + 1] !== END_MARKER) {
    return { problem: `archive frame does not end where lines=${size} says` };
  }
  const payload = lines.slice(at + 3, close);
  if (kind === "body" && (heading !== bodyHeading(key) || !canonicalKey(key))) {
    return { problem: "archive body frame heading does not match its key" };
  }
  if (!payload.some((line) => line.trim() !== "") || payload.some((line) => tildeRun(line) >= fence.length)) {
    return { problem: "archive frame payload is empty or breaks its fence" };
  }
  if (lines.slice(at, close + 2).some((line) => line.includes("\r"))) {
    return { problem: "archive frame contains a CR (archive files are LF only)" };
  }
  if (!validDate(date)) return { problem: "archive frame date is invalid" };
  if (payloadSha(payload) !== sha256) return { problem: "archive frame sha256 does not match its payload (edited by hand?)" };
  return { frame: { kind, key, sha256, date, payload, line: at + 1, end: close + 2 } };
}

function encodingOf(raw: Buffer): ParsedArchive["encoding"] {
  try {
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw);
  } catch {
    return "invalid-utf8";
  }
  if (raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) return "bom";
  return raw.includes("\r\n") ? "crlf" : "ok";
}

/**
 * Parse an archive file: header, then complete frames with only blank lines
 * between them (spec §5).
 *
 * Damage is never repaired here. A bad stretch followed by a valid frame is
 * a problem the next append may leave in place; a bad stretch with nothing
 * valid after it is a torn tail, which blocks appends until a person decides
 * what those bytes are — truncating would delete user data.
 */
export function parseArchive(raw: Buffer): ParsedArchive {
  const encoding = encodingOf(raw);
  let text = raw.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const finalNewline = text.endsWith("\n");
  const lines = text.split("\n");
  if (finalNewline) lines.pop();

  let ledger: string | undefined;
  let at = 0;
  const marker = HEADER_MARKER.exec(lines[1] ?? "");
  if (marker && lines[0] === `# ${marker[1]} 归档`) {
    ledger = marker[1];
    at = 2;
  }

  const frames: Frame[] = [];
  const problems: ArchiveProblem[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  let tornTail: number | undefined;
  while (at < lines.length) {
    if (lines[at]!.trim() === "") {
      at++;
      continue;
    }
    const read = readFrame(lines, at);
    if (read && "frame" in read) {
      const identity = `${read.frame.kind}\0${read.frame.key}\0${read.frame.sha256}`;
      if (seen.has(identity)) duplicates++;
      else {
        seen.add(identity);
        frames.push(read.frame);
      }
      at = read.frame.end;
      continue;
    }
    // Resynchronise only on a line that starts a complete, valid frame.
    let next = at + 1;
    while (next < lines.length) {
      const candidate = readFrame(lines, next);
      if (candidate && "frame" in candidate) break;
      next++;
    }
    if (next >= lines.length) {
      tornTail = at + 1;
      break;
    }
    problems.push({ line: at + 1, message: read?.problem ?? "unexpected text between archive frames" });
    at = next;
  }
  return { ...(ledger !== undefined ? { ledger } : {}), frames, problems, ...(tornTail !== undefined ? { tornTail } : {}), duplicates, finalNewline, encoding };
}

/** Why this archive is not `ledgerName`'s, or undefined when it is. */
export function archiveOwnerProblem(archive: Pick<ParsedArchive, "ledger">, ledgerName: string): string | undefined {
  if (archive.ledger === undefined) return "archive file header is missing or damaged; issuemd will not take it over";
  if (archive.ledger !== ledgerName) {
    return `archive file belongs to '${archive.ledger}', not '${ledgerName}'; issuemd will not take it over`;
  }
  return undefined;
}

/** The one frame a pointer names: kind, key and a sha256 prefix, after de-duplication. */
export function findFrame(
  archive: Pick<ParsedArchive, "frames">,
  kind: string,
  key: string,
  shaPrefix: string,
): { frame: Frame } | { missing: true } | { ambiguous: Frame[] } {
  const matches = archive.frames.filter((frame) => frame.kind === kind && frame.key === key && frame.sha256.startsWith(shaPrefix));
  if (matches.length === 0) return { missing: true };
  if (matches.length > 1) return { ambiguous: matches };
  return { frame: matches[0]! };
}
