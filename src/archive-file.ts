/**
 * The archive file beside a ledger (`<stem>.archive.md`, round 36 spec §1–§5).
 *
 * It is an append-only, content-addressed frame store: issuemd only ever adds
 * frames and never rewrites bytes already there. A frame is identified by
 * (kind, key, sha256 of its payload), so a retry after a crash recognises a
 * frame it already wrote instead of writing a second copy.
 *
 * The model (names, header, frames, parser) is pure. `prepareArchive` reads
 * outside the ledger lock; `publishFrames` writes and must run inside it
 * (spec §4). The CLI owns the lock and the ledger write.
 */

import { EVIDENCE_POINTER_START, namedEvidence, dependencyProblem, frameDependencies, resolveDependencies, type ArchiveClaim, type FrameDependencies } from "./frame-dependencies.js";
import { bothSpellings, LEGACY_LANG, VOCABULARIES, type Vocabulary } from "./vocabulary.js";
import { isUtf8 } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import {
  accessSync, closeSync, constants, fchmodSync, fstatSync, linkSync, lstatSync, openSync, readdirSync, realpathSync, rmSync, unlinkSync, writeSync, type BigIntStats, type Stats,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { digestFile, matchesFile, writeBufferSegmentsAtomically } from "./sidecar-write.js";
import { ArchiveFileLines, readArchiveBytes, unstableArchiveRead, type ArchiveCursor, type ArchiveLine } from "./archive-file-lines.js";
import { fsyncDir, fsyncFile, readBytesNoFollow, sidecarReadChanged, testStage, withRegularFileNoFollow } from "./io.js";
import { writeIndexFromManifest } from "./archive-index-bridge.js";
import { archiveIndexMinBytes, envAllowsArchiveIndex } from "./archive-index-config.js";
import { indexPath } from "./archive-index.js";
import { idText, parseId } from "./issue-id.js";
import { fenceFor, FRAME_MARKER, tildeRun, validDate, verifiedPayload } from "./frame-grammar.js";
import { LEDGER, pathArgument } from "./cli-text.js";
import { commentCloseAt } from "./scan.js";

// ---- names -------------------------------------------------------------

/** A directory entry with the inode `lstat` reported for it. */
export type DirEntry = { name: string; ino: number | bigint };

/**
 * The exact inode of `path` (not followed), for telling one directory entry
 * from another. Windows file ids are 64-bit and a plain `stat` returns them
 * as a double, so two files created side by side can share one Number `ino`
 * there; that made a ledger look hard-linked to its own archive (round 74).
 */
export function fileId(path: string): bigint {
  return lstatSync(path, { bigint: true }).ino;
}

/** List `dir` with each entry's exact inode. An entry that vanished mid-scan is skipped. */
export function directoryEntries(dir: string): DirEntry[] {
  const out: DirEntry[] = [];
  for (const name of readdirSync(dir)) {
    try {
      out.push({ name, ino: fileId(join(dir, name)) });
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
  const name = companionName(own[0]!.name);
  if (reservedName(name)) return { refusal: `the archive file name '${name}' is reserved for issuemd's own files`, code: 3 };
  const twins = entries.filter((entry) => entry.name !== name && fold(entry.name) === fold(name));
  if (twins.length > 0) {
    const names = twins.map(({ name: twin }) => `'${twin}'`).join(", ");
    return { refusal: `archive file name '${name}' is ambiguous: ${names} differs only in case or Unicode normalisation; rename it`, code: 3 };
  }
  return { name };
}

/** `<stem>.archive.md`: the archive file name a ledger file name owns. */
function companionName(ledgerName: string): string {
  return `${ledgerName.endsWith(".md") ? ledgerName.slice(0, -3) : ledgerName}.archive.md`;
}

/**
 * Whether the directory holds an archive for this ledger name (any case or
 * Unicode spelling of it): an empty or missing ledger with one was most
 * likely truncated or moved (first-run spec §3). Works for a ledger that does
 * not exist yet.
 */
export function archiveCompanionPresent(ledgerPath: string): string | undefined {
  const name = companionName(basename(ledgerPath));
  return directoryEntries(dirname(ledgerPath)).find((entry) => fold(entry.name) === fold(name))?.name;
}

/** The archive file name for a ledger path, or undefined when it cannot be derived. */
export function archiveNameOf(ledgerPath: string): string | undefined {
  try {
    const named = archiveNameFor(basename(ledgerPath), directoryEntries(dirname(ledgerPath)), fileId(ledgerPath));
    return "name" in named ? named.name : undefined;
  } catch {
    return undefined;
  }
}

/** Resolve exactly the archive name the readers use, or name the failed lookup. */
export function archiveFileFor(ledgerPath: string): { path: string } | { problem: string } {
  const location = archiveLocation(ledgerPath);
  return location.problem !== undefined ? { problem: location.problem } : { path: join(location.dir, location.name) };
}

// ---- header ------------------------------------------------------------

const HEADER_MARKER = /^<!-- issuemd:archive-file:v1 ledger=(.+) -->$/;

/**
 * The two fixed header lines that tie an archive file to one ledger, so two
 * ledgers can never share one archive and one ledger lock covers every writer.
 */
export function ARCHIVE_HEADER(ledgerName: string, vocabulary: Vocabulary): [string, string] {
  // The value sits inside an HTML comment: `-->` would end it early, and a
  // line break or control character would split or hide the header.
  if (ledgerName === "" || commentCloseAt(ledgerName) >= 0 || /[\u0000-\u001f\u007f\u2028\u2029]/.test(ledgerName)) {
    throw new Error(`Ledger name cannot be recorded in an archive header: ${JSON.stringify(ledgerName)}`);
  }
  return [`# ${ledgerName} ${vocabulary.archiveTitleWord}`, `<!-- issuemd:archive-file:v1 ledger=${ledgerName} -->`];
}

/**
 * The ledger an archive file names in its header, read from the first two
 * lines only, or undefined when `text` does not start like an archive file.
 * Ledger commands use it to refuse an archive file passed as FILE (spec §1).
 */
export function archiveHeaderLedger(text: string): string | undefined {
  // Every ledger command runs this on its input: look at two lines, never
  // copy or split the whole (possibly multi-megabyte) text.
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const firstEnd = text.indexOf("\n", start);
  if (firstEnd < 0 || !text.startsWith("# ", start)) return undefined;
  const secondEnd = text.indexOf("\n", firstEnd + 1);
  const strip = (line: string) => line.endsWith("\r") ? line.slice(0, -1) : line;
  const first = strip(text.slice(start, firstEnd));
  const second = strip(text.slice(firstEnd + 1, secondEnd < 0 ? text.length : secondEnd));
  const marker = HEADER_MARKER.exec(second);
  return marker && ARCHIVE_TITLE.test(first) ? marker[1] : undefined;
}

/**
 * Archive writes need hard links (publish without overwrite) and directory
 * fsync; Windows offers neither reliably, so it gets the read paths only
 * (spec §12). `platform` is injectable for tests.
 */
export function archiveWritesSupported(platform: NodeJS.Platform = hostPlatform()): boolean {
  return platform !== "win32";
}

/**
 * The platform archive writes are judged for. ISSUEMD_TEST_PLATFORM=win32
 * stands in for Windows (round 70), so the whole suite can run the Windows
 * refusal paths on any OS. It can only take archive writes away, never grant
 * them, so unlike the other test hooks it does not need ISSUEMD_TEST_HOOKS=1
 * (which several tests reset mid-run in the shared bun process).
 */
function hostPlatform(): NodeJS.Platform {
  return process.env.ISSUEMD_TEST_PLATFORM === "win32" ? "win32" : process.platform;
}

// ---- frames ------------------------------------------------------------

/**
 * Every frame kind this version writes (round 37 spec §3; `close-note` since
 * round 40 §4, keyed `ID.N` like the note it holds). The parser reads a frame
 * of any other kind but reports it (W277): a newer client wrote it, and this
 * one cannot tell what relies on it.
 */
export const FRAME_KINDS = ["body", "evidence", "section", "criteria", "close-note", "record"] as const;
type FrameKind = typeof FRAME_KINDS[number];
/**
 * One frame to write. `label`/`blocks` (evidence) and `title` (section) only
 * feed the human-readable heading (round 37 spec §3); the frame marker carries
 * no new field, so older clients still parse it.
 */
export type FrameInput = { kind: FrameKind; key: string; date: string; payload: string[]; label?: string; title?: string; blocks?: number };
/**
 * What identifies a frame: the same triple the marker line records and every
 * scan verifies. The scan, manifest, header and index views all carry it
 * (round 76: one definition, never a fourth copy of the three fields).
 */
export type FrameIdentity = {
  kind: string;
  key: string;
  sha256: string;
};
export type Frame = FrameIdentity & {
  date: string;
  payload: string[];
  /** 1-indexed line of the frame heading. */
  line: number;
  /** 1-indexed line of the end marker. */
  end: number;
  /** The human-readable heading line (round 37 §3); not part of the frame's identity. */
  heading?: string;
};
export type ArchiveProblem = { line: number; message: string; kind?: "unknown-kind" };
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

const END_MARKER = "<!-- issuemd:archive:end -->";
/** The archive title line in either language (`# NAME 归档` / `# NAME archive`). */
const ARCHIVE_TITLE = new RegExp(`^# .+ (?:${bothSpellings((v) => v.archiveTitleWord)})$`);
const bodyHeadings = (key: string) => Object.values(VOCABULARIES).map(({ frameHeadings }) => frameHeadings.body(key));
const SECTION_KEY = /^s-[0-9a-f]{12}$/;

/** sha256 of the payload's UTF-8 bytes: lines joined by LF, no trailing newline, no BOM. */
export function payloadSha(payload: readonly string[]): string {
  return createHash("sha256").update(payload.join("\n"), "utf8").digest("hex");
}

/** `tildeRun` on the bytes of one LF-terminated line (0-3 spaces then a tilde run). */
function byteTildeRun(raw: Buffer): number {
  let at = 0;
  while (at < raw.length && at < 4 && raw[at] === 0x20) at++;
  let run = 0;
  while (at + run < raw.length && raw[at + run] === 0x7e) run++;
  return run >= 3 ? run : 0;
}

const canonicalKey = (key: string) => {
  const parsed = parseId(key);
  return parsed !== undefined && idText(parsed) === key;
};

/** A close-note key is `ID.N`: a canonical issue id and a positive sequence, as in the note's own marker. */
const closeNoteKey = (key: string) => {
  const match = /^([1-9]\d*[a-z]?)\.([1-9]\d*)$/.exec(key);
  return match !== null && canonicalKey(match[1]!) && Number.isSafeInteger(Number(match[2]));
};

/** A section key is `s-` + 12 hex, a close-note key `ID.N`; every other kind is keyed by a canonical issue id. */
export const validFrameKey = (kind: string, key: string) => (FRAME_KINDS as readonly string[]).includes(kind) &&
  (kind === "section" ? SECTION_KEY.test(key) : kind === "close-note" ? closeNoteKey(key) : canonicalKey(key));

/** Heading text a person typed: one line, and never a comment terminator (round 36 spec §2). */
function headingText(what: string, text: string | undefined): string {
  if (text === undefined || text.trim() === "") throw new Error(`Archive frame ${what} is required`);
  if (/[\r\n]/.test(text) || commentCloseAt(text) >= 0) throw new Error(`Archive frame ${what} must be one line without '-->': ${JSON.stringify(text)}`);
  return text;
}

/**
 * The human-readable heading of a frame (round 37 spec §3). Throws on a key
 * that does not fit the kind, or on missing or unsafe label/title text.
 */

/** The title a section frame's heading names (`### 外移的小节「TITLE」（…）`), or undefined. */
export function sectionFrameTitle(heading: string | undefined): string | undefined {
  if (heading === undefined) return undefined;
  for (const { frameHeadings } of Object.values(VOCABULARIES)) {
    const title = frameHeadings.sectionTitle.exec(heading)?.[1];
    if (title !== undefined) return title;
  }
  return undefined;
}

export function archiveFrameHeading(kind: FrameKind, key: string, extra: { label?: string; title?: string; blocks?: number } = {}, vocabulary: Vocabulary): string {
  if (!validFrameKey(kind, key)) throw new Error(`Invalid archive frame key for kind=${kind}: ${key}`);
  const headings = vocabulary.frameHeadings;
  switch (kind) {
    case "body": return headings.body(key);
    case "criteria": return headings.criteria(key);
    case "close-note": return headings.closeNote(key);
    case "record": return headings.record(key);
    case "section": return headings.section(headingText("title", extra.title));
    case "evidence": {
      const { blocks } = extra;
      if (blocks === undefined || !Number.isSafeInteger(blocks) || blocks < 1) throw new Error("Archive evidence frame needs a positive block count");
      return headings.evidence(key, headingText("label", extra.label), blocks);
    }
    default: throw new Error(`Invalid archive frame kind: ${kind as string}`);
  }
}

/**
 * Throws exactly when `serializeArchiveFrame` would: the checks do not depend
 * on the heading's language (round 12 §1), so a planner can validate a frame
 * before it knows where it will be written.
 */
export function assertArchiveFrame(frame: FrameInput): void {
  serializeArchiveFrame(frame, VOCABULARIES[LEGACY_LANG]);
}

/** Serialize one frame, its heading in the ledger's vocabulary. The date is for people only; it is not part of the frame's identity. */
export function serializeArchiveFrame({ kind, key, date, payload, label, title, blocks }: FrameInput, vocabulary: Vocabulary): string[] {
  if (!validFrameKey(kind, key) || !validDate(date)) {
    throw new Error("Invalid archive frame kind, key or date");
  }
  const heading = archiveFrameHeading(kind, key, { label, title, blocks }, vocabulary);
  // Written bytes are LF only (spec §2): a CR inside a line would make the
  // frame unreadable to this same parser.
  if (!payload.some((line) => line.trim() !== "") || payload.some((line) => /[\r\n]/.test(line))) {
    throw new Error("Archive frame payload must be non-empty LF-only lines");
  }
  const fence = fenceFor(payload);
  return [
    heading,
    `<!-- issuemd:archive:v1 kind=${kind} key=${key} sha256=${payloadSha(payload)} lines=${payload.length} date=${date} -->`,
    fence, ...payload, fence, END_MARKER,
  ];
}

/** Raw byte ranges address the same fd that supplied this manifest. */
export type FrameMeta = Omit<Frame, "payload" | "heading"> & {
  payloadStart: number; payloadEnd: number; heading?: string;
  /** See `namedEvidence`: the evidence frames a body's lines name, visible or not. */
  namesEvidence: readonly string[];
};
type ArchiveManifest = Omit<ParsedArchive, "frames"> & { frames: readonly FrameMeta[]; bytes: number; name?: string };

type PhysicalFrameMeta = FrameMeta & { payloadBytes?: number; proofTagPrefix?: string };
const SECTION_PROOF_TAG = '{"issuemd:section-retirement":';
const SECTION_PROOF_TAG_BYTES = Buffer.from(SECTION_PROOF_TAG);
const EVIDENCE_POINTER_BYTES = Buffer.from(EVIDENCE_POINTER_START);
type FrameRead = { frame: PhysicalFrameMeta; payload?: string[] } | { problem: string };
const truncated = "archive frame is truncated or its fence is missing";
const brokenFence = "archive frame payload is empty or breaks its fence";

/** Observations a streaming consumer folds while the scanner walks payload lines. */
export type PayloadObserver = {
  /**
   * Called for every payload line of a frame that passes validation, before
   * deduplication. Lines of a frame that fails validation are not observed:
   * the buffered claim fold only ever sees validated frames' payloads.
   */
  line(frame: { kind: string; key: string; sha256: string; line: number }, text: string, index: number): void;
  /** Called once per validated frame with its decoded byte count (lines joined by LF). */
  frame?(frame: { kind: string; key: string; sha256: string; line: number }, bytes: number, lines: number): void;
};

/** The cursor has just consumed the heading. Always check frame boundaries first. */
function readFrame(cursor: ArchiveCursor, heading: ArchiveLine, line: number, collect: boolean, observe?: PayloadObserver, physical = false): FrameRead {
  const marker = cursor.next();
  const meta = FRAME_MARKER.exec(marker?.text ?? "");
  if (!meta) return { problem: "archive frame heading without a valid frame marker" };
  const [, kind, key, sha256, count, date] = meta as unknown as [string, string, string, string, string, string];
  const size = Number(count);
  const fence = cursor.next()?.text ?? "";
  if (!/^~{3,}$/.test(fence) || !Number.isSafeInteger(size)) return { problem: truncated };
  const framing = cursor.countedEnd?.(size, fence, END_MARKER);
  if (framing === "truncated") return { problem: truncated };
  const misplaced = () => ({ problem: `archive frame does not end where lines=${size} says` });
  if (framing === "misplaced") return misplaced();

  testStage("archive-frame-payload");
  const payloadStart = cursor.offset;
  let payloadEnd = payloadStart;
  const payload = collect ? [] as string[] : undefined;
  // The fd cursor can hash each line's raw bytes instead of re-encoding the
  // decoded string; its window is opened here and closed before the fence.
  const nextBytes = collect ? undefined : cursor.nextBytes?.bind(cursor);
  const hash = collect || cursor.digestPayload || nextBytes ? undefined : createHash("sha256");
  if (nextBytes) cursor.beginPayloadDigest?.();
  let nonBlank = false;
  let breaksFence = false;
  let cr = heading.text.includes("\r") || marker!.text.includes("\r");
  let bytes = 0;
  let proofTagPrefix: string | undefined;
  const namesEvidence: string[] = [];
  const noteEvidence = (text: string) => { const sha16 = namedEvidence(text, key); if (sha16) namesEvidence.push(sha16); };
  const observed: string[] | undefined = observe ? [] : undefined;
  for (let i = 0; i < size; i++) {
    if (nextBytes) {
      // A publication scan keeps only byte facts: no per-line string is built
      // unless an observer needs one.
      const item = nextBytes();
      if (!item) { cursor.endPayloadDigest?.(); return { problem: truncated }; }
      payloadEnd = item.end;
      const raw = item.bytes;
      if (physical && kind === "section" && i === 0 && raw.subarray(0, SECTION_PROOF_TAG_BYTES.length).equals(SECTION_PROOF_TAG_BYTES)) {
        proofTagPrefix = SECTION_PROOF_TAG;
      }
      if (raw[0] === 0x3c && kind === "body" && raw.subarray(0, EVIDENCE_POINTER_BYTES.length).equals(EVIDENCE_POINTER_BYTES)) noteEvidence(raw.toString("utf8"));
      // Keep the cheap ASCII case, but agree with the buffered parser for Unicode whitespace.
      nonBlank ||= raw.some((byte) => byte > 0x20 && byte < 0x7f) || raw.toString("utf8").trim() !== "";
      breaksFence ||= byteTildeRun(raw) >= fence.length;
      cr ||= raw.includes(0x0d);
      if (observe) {
        const text = raw.toString("utf8");
        bytes += Buffer.byteLength(text) + (i > 0 ? 1 : 0);
        observed!.push(text);
      }
      continue;
    }
    const item = cursor.next();
    if (!item) return { problem: truncated };
    const text = item.text;
    if (physical && kind === "section" && i === 0 && text.startsWith(SECTION_PROOF_TAG)) proofTagPrefix = SECTION_PROOF_TAG;
    if (kind === "body") noteEvidence(text);
    payloadEnd = item.end;
    nonBlank ||= text.trim() !== "";
    breaksFence ||= tildeRun(text) >= fence.length;
    cr ||= text.includes("\r");
    if (observe) {
      bytes += Buffer.byteLength(text) + (i > 0 ? 1 : 0);
      observed!.push(text);
    }
    if (payload) payload.push(text);
    else if (hash) {
      if (i > 0) hash.update("\n");
      hash.update(text, "utf8");
    }
  }
  const digested = nextBytes && cursor.endPayloadDigest?.();
  const close = cursor.next();
  const end = cursor.next();
  if (!close || !end) return { problem: truncated };
  if (close.text !== fence || end.text !== END_MARKER) return misplaced();
  if (kind === "body" && (!bodyHeadings(key).includes(heading.text) || !canonicalKey(key))) {
    return { problem: "archive body frame heading does not match its key" };
  }
  if (!nonBlank || breaksFence) return { problem: brokenFence };
  if (cr) return { problem: "archive frame contains a CR (archive files are LF only)" };
  if (!validDate(date)) return { problem: "archive frame date is invalid" };
  const encoded = payload?.join("\n");
  if ((encoded !== undefined ? createHash("sha256").update(encoded, "utf8").digest("hex") : hash ? hash.digest("hex") : digested ?? cursor.digestPayload!(payloadStart, payloadEnd)) !== sha256) {
    return { problem: "archive frame sha256 does not match its payload (edited by hand?)" };
  }
  if (observe) {
    observed!.forEach((text, index) => observe.line({ kind, key, sha256, line }, text, index));
    observe.frame?.({ kind, key, sha256, line }, bytes, size);
  }
  const frame: PhysicalFrameMeta = { kind, key, sha256, date, line, end: line + size + 4, heading: heading.text, payloadStart, payloadEnd, namesEvidence };
  if (physical) frame.payloadBytes = encoded === undefined ? payloadEnd - payloadStart : Buffer.byteLength(encoded);
  if (proofTagPrefix !== undefined) frame.proofTagPrefix = proofTagPrefix;
  return { frame, payload };
}

/** Validate one exact embedded frame with the archive grammar and no payload materialization. */
export function readEmbeddedArchiveFrame(cursor: ArchiveCursor, heading: ArchiveLine, line: number): FrameIdentity | { problem: string } {
  if (!heading.text.startsWith("### ")) return { problem: "embedded frame heading is missing" };
  const read = readFrame(cursor, heading, line, false);
  if ("problem" in read) return read;
  const { kind, key, sha256 } = read.frame;
  return (FRAME_KINDS as readonly string[]).includes(kind) ? { kind, key, sha256 } : { problem: "unknown embedded archive frame kind" };
}

type EnvelopeRange = { start: number; end: number };
type PhysicalFrameObserver = (frame: PhysicalFrameMeta, envelope: EnvelopeRange) => void;
type FrameScan<T> = { ledger?: string; frames: T[]; problems: ArchiveProblem[]; tornTail?: number; duplicates: number };

/** Scan both storage views with the same grammar and ordered damage recovery. */
function scanFrames<T>(cursor: ArchiveCursor, collect: boolean, project: (meta: PhysicalFrameMeta, payload: string[] | undefined) => T, observe?: PayloadObserver, headingOffsets?: number[], onPhysicalFrame?: PhysicalFrameObserver): FrameScan<T> {
  return scanFramesWith(cursor, collect, project, observe, false, headingOffsets, onPhysicalFrame)!;
}

/** `failFast` stops at the first damaged frame so a byte scan can hand the whole file to indexed recovery. */
function scanFramesWith<T>(cursor: ArchiveCursor, collect: boolean, project: (meta: PhysicalFrameMeta, payload: string[] | undefined) => T, observe: PayloadObserver | undefined, failFast: boolean, headingOffsets?: number[], onPhysicalFrame?: PhysicalFrameObserver): FrameScan<T> | undefined {
  let ledger: string | undefined;
  let line = 1;
  const first = cursor.offset;
  const heading = cursor.next();
  const marker = HEADER_MARKER.exec(cursor.next()?.text ?? "");
  if (marker && ARCHIVE_TITLE.test(heading?.text ?? "")) {
    ledger = marker[1];
    line += 2;
  } else cursor.offset = first;

  const frames: T[] = [];
  const problems: ArchiveProblem[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  let damage: ArchiveProblem | undefined;
  let headingStart = 0;
  const nextHeading = () => {
    headingStart = cursor.offset;
    return cursor.next();
  };
  for (let head: ArchiveLine | undefined; (head = nextHeading()); ) {
    if (!head.text.startsWith("### ")) {
      if (head.text.trim() !== "") damage ??= { line, message: "unexpected text between archive frames" };
      line++;
      continue;
    }
    const nextStart = cursor.offset;
    const read = readFrame(cursor, head, line, collect, observe, onPhysicalFrame !== undefined);
    if ("problem" in read) {
      if (failFast) return undefined;
      damage ??= { line, message: read.problem };
      // Failed metadata/payload can contain the real next heading. Start at
      // the line *after* the failed heading, never at that heading again.
      cursor.offset = nextStart;
      line++;
      continue;
    }
    const { frame, payload } = read;
    onPhysicalFrame?.(frame, { start: headingStart, end: cursor.offset });
    if (damage) problems.push(damage);
    damage = undefined;
    if (!(FRAME_KINDS as readonly string[]).includes(frame.kind)) {
      problems.push({ line, kind: "unknown-kind", message: `archive frame kind=${frame.kind} is not known to this version of issuemd; it is kept as is (a newer version wrote it; upgrade to read it)` });
    }
    const identity = `${frame.kind}\0${frame.key}\0${frame.sha256}`;
    if (seen.has(identity)) duplicates++;
    else {
      seen.add(identity);
      frames.push(project(frame, payload));
      headingOffsets?.push(headingStart);
    }
    line = frame.end + 1;
  }
  return { ...(ledger !== undefined ? { ledger } : {}), frames, problems, ...(damage ? { tornTail: damage.line } : {}), duplicates };
}

function encodingOf(raw: Buffer): ParsedArchive["encoding"] {
  if (!isUtf8(raw)) return "invalid-utf8";
  if (raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) return "bom";
  return raw.includes("\r\n") ? "crlf" : "ok";
}

/** Buffered compatibility API; no byte offsets leak to existing consumers. */
export function parseArchive(raw: Buffer): ParsedArchive {
  const physical = frameIdentityIndex<ObservedFrame>();
  const parsed = scanBufferedArchive(raw, ({ payloadStart: _start, payloadEnd: _end, payloadBytes: _bytes, proofTagPrefix: _tag, namesEvidence: _names, ...frame }, payload): Frame =>
    ({ ...frame, payload: payload! }), (frame) => physical.add({ meta: observedFrameMeta(frame), count: 1 }));
  materializedIdentities.set(parsed, physical);
  return parsed;
}

function scanBufferedArchive<T>(raw: Buffer, project: (frame: PhysicalFrameMeta, payload: string[] | undefined) => T, onPhysicalFrame?: PhysicalFrameObserver) {
  testStage("archive-buffered-scan");
  const encoding = encodingOf(raw);
  let text = raw.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const finalNewline = text.endsWith("\n");
  const lines = text.split("\n");
  if (finalNewline) lines.pop();
  const cursor: ArchiveCursor = {
    offset: 0,
    countedEnd(count, fence, endMarker) {
      if (count >= lines.length - this.offset - 1) return "truncated";
      const close = this.offset + count;
      if (lines[close] !== fence || lines[close + 1] !== endMarker) return "misplaced";
    },
    next() {
      if (this.offset >= lines.length) return undefined;
      const start = this.offset++;
      return { text: lines[start]!, start, end: this.offset };
    },
  };
  // The scanner validates each payload with one joined hash. A projection
  // that retains only the identity releases those lines after this frame.
  const scanned = scanFrames(cursor, true, project, undefined, undefined, onPhysicalFrame);
  return { ...scanned, finalNewline, encoding };
}

/**
 * Why this archive is not `ledgerName`'s, or undefined when it is. A header
 * naming another ledger is usually a rename (`git mv x.md y.md` plus the
 * archive): the header is not covered by any frame sha, so editing line 2 is
 * the whole fix, and the message says exactly that.
 */
export function archiveOwnerProblem(archive: Pick<ParsedArchive, "ledger">, ledgerName: string, archiveName = "the archive file"): string | undefined {
  if (archive.ledger === undefined) return `${archiveName}: archive file header is missing or damaged; issuemd will not take it over`;
  if (archive.ledger !== ledgerName) {
    return `'${archiveName}' records ledger '${archive.ledger}'; after renaming the ledger, rename the archive and edit its line 2 to \`ledger=${ledgerName}\``;
  }
  return undefined;
}

const frameKey = (kind: string, key: string) => `${kind}\0${key}`;

// Use only for a sequence of lookups against one unchanged frame array, e.g.
// validation of all pointers. Single lookups on mutable archives stay live.
export function indexFrameLookup<T extends FrameIdentity>(archive: { frames: readonly T[] }) {
  let index: Map<string, T[]> | undefined;
  return (kind: string, key: string, shaPrefix: string): { frame: T } | { missing: true } | { ambiguous: T[] } => {
    index ??= indexFrames(archive.frames);
    return matchFrames(index.get(frameKey(kind, key)) ?? [], kind, key, shaPrefix);
  };
}

function indexFrames<T extends FrameIdentity>(frames: readonly T[]): Map<string, T[]> {
  const index = new Map<string, T[]>();
  for (const frame of frames) {
    const key = frameKey(frame.kind, frame.key);
    const group = index.get(key);
    if (group) group.push(frame);
    else index.set(key, [frame]);
  }
  return index;
}

type FrameMatch = { frame: Frame } | { missing: true } | { ambiguous: Frame[] };

/** The one frame a pointer names: kind, key and a sha256 prefix, after de-duplication. */
export function findFrame(archive: Pick<ParsedArchive, "frames">, kind: string, key: string, shaPrefix: string): FrameMatch {
  return matchFrames(archive.frames, kind, key, shaPrefix);
}

function matchFrames<T extends FrameIdentity>(candidates: readonly T[], kind: string, key: string, shaPrefix: string): { frame: T } | { missing: true } | { ambiguous: T[] } {
  const matches = candidates.filter((frame) => frame.kind === kind && frame.key === key && frame.sha256.startsWith(shaPrefix));
  if (matches.length === 0) return { missing: true };
  if (matches.length > 1) return { ambiguous: matches };
  return { frame: matches[0]! };
}

// ---- a copied or renamed ledger (#258) ----------------------------------

/** At most this many sibling archive files are read when a ledger's own is missing. */
const SIBLING_SCAN_LIMIT = 16;
/** A sibling larger than this is not read: a hint is not worth parsing a huge file. */
const SIBLING_BYTES_LIMIT = 64 * 1024 * 1024;

type NamedSibling<T> = { name: string; parsed: T };
type SiblingArchive = NamedSibling<ParsedArchive>;
/** A sibling's frame: its identity and, from a scan, what it relies on (the payload itself is not kept). */
type SiblingFrame = FrameIdentity & { dependencies?: FrameDependencies; payload?: readonly string[] };
type SiblingIdentity = NamedSibling<{ frames: readonly SiblingFrame[] }> & { adoptionCandidate?: boolean };
/** Siblings already read for `dir`, so one run scans them once. */
export type SiblingScan = { dir: string; archives: readonly SiblingIdentity[] };
/** `inKeptBody` (with `keptId`) identifies a pointer frozen inside a kept body. */
type PointerLike = ArchiveClaim & { inKeptBody?: boolean; keptId?: string };

/** The first eligible sibling names in sorted order, skipping unreadable files. */
function readSiblings<T>(dir: string, entries: readonly DirEntry[], own: string, read: (path: string) => T | undefined): NamedSibling<T>[] {
  const names = entries.map(({ name }) => name)
    .filter((name) => name !== own && name.endsWith(".archive.md") && !reservedName(name))
    .sort()
    .slice(0, SIBLING_SCAN_LIMIT);
  const out: NamedSibling<T>[] = [];
  for (const name of names) {
    try {
      const path = join(dir, name);
      if (lstatSync(path).size > SIBLING_BYTES_LIMIT) continue;
      const parsed = read(path);
      if (parsed) out.push({ name, parsed });
    } catch {
      // Not a regular file, or unreadable: not a candidate.
    }
  }
  return out;
}

export function siblingArchives(dir: string, entries: readonly DirEntry[], own: string): SiblingArchive[] {
  return readSiblings(dir, entries, own, (path) => {
    const read = readBytesNoFollow(path);
    return read && parseArchive(read.raw);
  });
}

/** For hints only: the verified identities and direct dependencies, never payloads or heading text. */
function siblingIdentities(dir: string, entries: readonly DirEntry[], own: string): SiblingIdentity[] {
  return readSiblings(dir, entries, own, (path) => withRegularFileNoFollow(path, (fd, stat) => {
    if (stat.size > SIBLING_BYTES_LIMIT) return undefined;
    const cursor = new ArchiveFileLines(fd, stat.size);
    const frames = scanFrames(cursor, true, ({ kind, key, sha256 }, payload): SiblingFrame => {
      const dependencies = frameDependencies(kind, key, payload!);
      return { kind, key, sha256, ...("problem" in dependencies || dependencies.length > 0 ? { dependencies } : {}) };
    });
    return { frames: frames.frames, cleanOwner: cursor.encodingFacts().encoding === "ok" && !frames.problems.length && frames.tornTail === undefined && !frames.duplicates
      && frames.frames.every(({ kind, key }) => validFrameKey(kind, key)) ? frames.ledger : undefined };
  })).map(({ name, parsed }) => ({ name, parsed: { frames: parsed.frames }, adoptionCandidate: archiveAdoptionOwnerMatches(parsed.cleanOwner, name) }));
}

/** File/owner predicate shared by discovery and exact archive adoption. */
export function archiveAdoptionOwnerMatches(owner: string | undefined, name: string): owner is string {
  return !!owner && basename(owner) === owner && owner !== "." && owner !== ".." &&
    `${owner.endsWith(".md") ? owner.slice(0, -3) : owner}.archive.md` === name;
}

type ArchiveRecovery = { hint: string; available: boolean };

/** What a sibling holds of everything `pointers` rely on; undefined when it holds none of the frames they name. */
function siblingCoverage(sibling: SiblingIdentity, pointers: readonly PointerLike[]) {
  const lookup = indexFrameLookup(sibling.parsed);
  const resolved = resolveDependencies(pointers, (kind, key, sha16) => {
    const found = lookup(kind, key, sha16);
    return "ambiguous" in found ? { ambiguous: found.ambiguous.length } : found;
  }, (frame) => frame.dependencies ?? frameDependencies(frame.kind, frame.key, frame.payload ?? []));
  const named = resolved.filter(({ owner }) => !owner);
  if (named.every((item) => "missing" in item)) return undefined;
  // A reopened issue's lost note is a gap like any member's, not a sign of another archive.
  const lacks = named.filter((item) => "missing" in item && !item.claim.history);
  const gap = lacks[0] ?? resolved.find((item) => "missing" in item || "damaged" in item);
  return {
    /** Every frame the ledger itself names is here, or `other`: all but lost notes of open issues. */
    named: lacks.length === 0,
    other: named.some((item) => "missing" in item),
    ...(gap ? { gap: dependencyProblem(gap)! } : {}),
    unique: !resolved.some((item) => "ambiguous" in item),
  };
}

const printable = (text: string) => text.replace(/[\u0000-\u001f\u007f]/g, "?");

/**
 * A sibling that holds every frame the ledger names blocks loss, but only an
 * unambiguous plausible source that also holds what those frames rely on gets
 * a runnable preview: the same walk `archive --adopt` verifies with (#489, #490).
 * `--archive-lost` refuses a ledger with retired sections, so it is not offered there.
 */
export function missingArchiveRecovery(
  location: { dir?: string; ledgerName?: string; retiredSections?: boolean },
  siblings: readonly SiblingIdentity[],
  pointers: readonly PointerLike[],
): ArchiveRecovery {
  const holders: SiblingIdentity[] = [];
  const candidates: SiblingIdentity[] = [];
  let incomplete: { name: string; gap: string; other: boolean } | undefined;
  let partial: { name: string; gap: string } | undefined;
  if (pointers.length) for (const sibling of siblings) {
    const coverage = siblingCoverage(sibling, pointers);
    if (!coverage) continue;
    const { named, other, gap, unique } = coverage;
    if (gap !== undefined) {
      if (named) incomplete ??= { name: sibling.name, gap, other };
      else if (sibling.adoptionCandidate) partial ??= { name: sibling.name, gap };
      continue;
    }
    holders.push(sibling);
    if (sibling.adoptionCandidate && unique) candidates.push(sibling);
  }
  const { dir, ledgerName } = location;
  const ledger = dir && ledgerName ? join(dir, ledgerName) : undefined;
  const safePath = (path: string) => !/[\u0000-\u001f\u007f]/u.test(path);
  const target = LEDGER;
  if (incomplete && holders.length === 0) {
    // Recording the loss would give up every frame for the sake of one.
    const own = dir === undefined || ledgerName === undefined ? undefined : archiveNameOf(join(dir, ledgerName));
    return { available: true, hint: `'${printable(incomplete.name)}' beside it holds every ${incomplete.other ? "other " : ""}frame the ledger names, but ${incomplete.gap}, so issuemd archive --adopt refuses it; ` +
      "restore the complete file (for example from git)" +
      (own ? `, or keep what is left: copy it to '${printable(own)}' and set its line 2 to \`ledger=${printable(ledgerName!)}\`; issuemd check then names each missing frame` : "") };
  }
  const available = holders.length > 0;
  const kept = pointers.length > 0 && pointers.every(({ inKeptBody }) => inKeptBody) ? pointers[0]!.keptId ?? pointers[0]!.id : undefined;
  const lost = available || location.retiredSections ? "" : kept !== undefined
    ? `; if it cannot be found, the pointers left are inside kept body #${kept}: reopen it first (issuemd reopen ${target} ${kept}), then follow check again; close ${kept} --keep-body later if you still want it kept`
    : `; if it cannot be found, record the loss with issuemd sync ${target} --archive-lost --dry-run`;
  const restore = "restore it (for example from git)";
  const named = holders.slice(0, 3).map(({ name }) => `'${printable(name)}'`).join(", ") +
    (holders.length > 3 ? `, … ${holders.length - 3} more` : "");
  const found = available ? `${named} beside it ${holders.length === 1 ? "holds" : "each hold"} every frame it points to; `
    : partial ? `'${printable(partial.name)}' beside it holds only some of them (${partial.gap}); ` : "";
  const supported = archiveWritesSupported();
  if (dir && ledger && candidates.length === 1 && supported) {
    const source = join(dir, candidates[0]!.name);
    if (safePath(ledger) && safePath(source)) {
      return { available, hint: `${found}if this ledger was copied or renamed, preview recovery: issuemd archive ${LEDGER} --adopt ${pathArgument(source)} --dry-run; otherwise ${restore}${lost}` };
    }
  }
  const advice = !supported ? "archive adoption requires a platform that supports archive writes"
    : candidates.length > 1 ? `choose the original matching companion and preview it with issuemd archive ${target} --adopt SOURCE --dry-run`
    : `if this ledger was copied or renamed and you have the original companion, preview it with issuemd archive ${target} --adopt SOURCE --dry-run`;
  return { available, hint: `${found}${restore}; ${advice}${lost}` };
}

// ---- reading (reopen, check, find) --------------------------------------

type ArchiveReadBase = {
  name?: string; parsed?: ParsedArchive; bytes?: number; missing?: true; problem?: string;
  /** The file is there and readable, but its header names another ledger (usually a rename). */
  foreign?: true;
  /** When missing: the ledger's own entry name, for the copied-ledger hint (#258). */
  ledgerName?: string;
  /** The directory `siblings` were read from. */
  siblingsDir?: string;
};

/** Existing consumer shape, including the materialized sibling input. */
export type ArchiveRead = ArchiveReadBase & { siblings?: SiblingArchive[] };
/** Internal check path only; the exported checkLedger wrapper still accepts ArchiveRead. */
export type ArchiveCheckRead = ArchiveReadBase & { siblings?: SiblingIdentity[] };

/**
 * Read the archive file of `ledgerPath` for a read path. Never refuses the
 * way a write does (a torn tail or BOM still parses); reports why the file
 * cannot be used at all: no derivable name, missing, unreadable, or owned by
 * another ledger.
 */
export function readArchiveFor(ledgerPath: string, { siblings = false, read }: { siblings?: boolean; read?: typeof readBytesNoFollow } = {}): ArchiveRead {
  return readArchiveAndSiblings(ledgerPath, siblings ? siblingArchives : undefined, read);
}

export function readArchiveForCheck(ledgerPath: string): ArchiveCheckRead {
  return readArchiveAndSiblings(ledgerPath, siblingIdentities);
}

/**
 * The same check read through the streaming manifest: metadata and selected
 * payloads only. `observe` folds per-payload-line facts during the scan; the
 * missing-archive sibling hint and every refusal string match the buffered
 * `readArchiveForCheck` exactly.
 */
export function withArchiveCheckPhysicalFacts<T>(
  ledgerPath: string,
  consume: (facts: ArchivePhysicalFacts) => T,
  observe?: PayloadObserver,
): ManifestRead<T> & { siblings?: SiblingIdentity[]; siblingsDir?: string; ledgerName?: string } {
  const location = archiveLocation(ledgerPath);
  if ("problem" in location) return { problem: location.problem };
  const read = withArchivePhysicalFacts(ledgerPath, consume, { observe });
  if (read && "missing" in read && read.missing) {
    const { dir, entries, name, ino } = location;
    return {
      ...read,
      ledgerName: entries.find((entry) => entry.ino === ino)?.name ?? basename(ledgerPath),
      siblings: siblingIdentities(dir, entries, name),
      siblingsDir: dir,
    };
  }
  return read;
}

function readArchiveAndSiblings<T extends SiblingIdentity>(
  ledgerPath: string,
  scanSiblings?: (dir: string, entries: readonly DirEntry[], own: string) => T[],
  readArchive = readBytesNoFollow,
): ArchiveReadBase & { siblings?: T[] } {
  const location = archiveLocation(ledgerPath);
  if ("problem" in location) return location;
  const { name, dir, entries, ino } = location;
  let read: ReturnType<typeof readBytesNoFollow>;
  try {
    read = readArchive(join(dir, name));
  } catch (error) {
    return archiveReadFailure(name, error);
  }
  if (!read) {
    return {
      name, missing: true, problem: `'${name}' is missing`,
      ledgerName: entries.find((entry) => entry.ino === ino)?.name ?? basename(ledgerPath),
      ...(scanSiblings ? { siblings: scanSiblings(dir, entries, name), siblingsDir: dir } : {}),
    };
  }
  const parsed = parseArchive(read.raw);
  const owner = archiveOwnerProblem(parsed, entriesName(ledgerPath, ino) ?? basename(ledgerPath), name);
  const bytes = read.raw.length;
  if (!owner) return { name, parsed, bytes };
  return { name, parsed, bytes, problem: owner, ...(parsed.ledger !== undefined ? { foreign: true as const } : {}) };
}

function archiveLocation(ledgerPath: string) {
  const dir = dirname(ledgerPath);
  const entries = directoryEntries(dir);
  let ino: bigint;
  try {
    ino = fileId(ledgerPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    // A ledger `new --create` is about to make has no entry yet: its archive
    // is named after it (and is absent, or no ledger could start there).
    return { name: companionName(basename(ledgerPath)), dir, entries, ino: -1n };
  }
  const named = archiveNameFor(basename(ledgerPath), entries, ino);
  return "refusal" in named ? { problem: named.refusal } : { ...named, dir, entries, ino };
}

function archiveReadFailure(name: string, error: unknown) {
  const code = (error as NodeJS.ErrnoException).code;
  return { name, problem: code === "ENOTREG" ? `'${name}' is not a regular file` : `cannot read '${name}': ${code ?? (error as Error).message}` };
}

type ManifestRead<T> = { name: string; value: T } | (Pick<ArchiveRead, "name" | "problem" | "missing" | "foreign"> & { manifest?: ArchiveManifest });

/** Read and verify the complete file, retaining only metadata and selected payloads. */
export function withArchiveManifest<T>(
  ledgerPath: string,
  consume: (manifest: ArchiveManifest, loadPayload: (frame: FrameMeta) => string[]) => T,
  observe?: PayloadObserver,
): ManifestRead<T> {
  return withArchiveManifestOffsets(ledgerPath, consume, observe).read;
}

export type ArchiveWitness = {
  path: string;
  owner: string;
  stat: BigIntStats;
  sha256: string;
};

function verifyArchiveEntry(path: string, observed: BigIntStats) {
  const current = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!current?.isFile() || current.dev !== observed.dev || current.ino !== observed.ino ||
      current.size !== observed.size || current.mtimeNs !== observed.mtimeNs || current.ctimeNs !== observed.ctimeNs) {
    throw unstableArchiveRead();
  }
}

function manifestFrame({ heading, payloadBytes: _bytes, proofTagPrefix: _tag, ...frame }: PhysicalFrameMeta): FrameMeta {
  // W278 checks where a section moved from; other kinds carry no heading key.
  return heading !== undefined && frame.kind === "section" ? { ...frame, heading } : frame;
}

/**
 * The `withArchiveManifest` scan, also reporting each retained
 * frame's heading byte offset (same order as `manifest.frames`). A publish
 * turns these into `<archive>.idx` rows; nothing else needs them.
 */
export function withArchiveManifestOffsets<T>(
  ledgerPath: string,
  consume: (manifest: ArchiveManifest, loadPayload: (frame: FrameMeta) => string[], loadEnvelope: (range: EnvelopeRange) => Buffer, witness?: ArchiveWitness) => T,
  observe?: PayloadObserver,
  onPhysicalFrame?: PhysicalFrameObserver,
  maxLineBytes?: number,
  captureWitness = false,
): { read: ManifestRead<T>; offsets: number[] } {
  const missing = (problem: string): { read: { problem: string }; offsets: number[] } => ({ read: { problem }, offsets: [] });
  let name = archiveNameOf(basename(ledgerPath)) ?? "the companion archive";
  try {
    const location = archiveLocation(ledgerPath);
    if ("problem" in location) return missing(location.problem ?? "the archive file cannot be located");
    const { dir, ino } = location;
    name = location.name;
    const requested = join(dir, name);
    const path = captureWitness ? join(realpathSync(dir), name) : requested;
    const result = withRegularFileNoFollow(path, (fd, stat): { read: ManifestRead<T>; headingOffsets: number[] } => {
      const observed = captureWitness ? fstatSync(fd, { bigint: true }) : undefined;
      if (observed) verifyArchiveEntry(path, observed);
      const digest = observed && createHash("sha256");
      const cursor = new ArchiveFileLines(fd, stat.size, maxLineBytes, digest ? (chunk) => digest.update(chunk) : undefined);
      const headingOffsets: number[] = [];
      const scan = scanFrames(cursor, false, manifestFrame, observe, headingOffsets, onPhysicalFrame);
      const manifest: ArchiveManifest = { ...scan, ...cursor.encodingFacts(), bytes: stat.size };
      let ledgerName: string;
      try { ledgerName = entriesName(ledgerPath, ino) ?? basename(ledgerPath); }
      catch (error) { return { read: { problem: `cannot read the archive file: ${(error as Error).message}` }, headingOffsets }; }
      const owner = archiveOwnerProblem(manifest, ledgerName, name);
      if (owner) return { read: { name, problem: owner, ...(manifest.ledger !== undefined ? { foreign: true } : {}), manifest }, headingOffsets };
      manifest.name = name;
      testStage("archive-manifest-read");
      let active = true;
      try {
        const value = consume(manifest, (frame) => {
          if (!active) throw new Error("archive payload read outside its descriptor scope");
          const payload = verifiedPayload(readArchiveBytes(fd, frame.payloadStart, frame.payloadEnd - frame.payloadStart), frame.sha256);
          if (!payload) throw unstableArchiveRead();
          return payload;
        }, ({ start, end }) => {
          if (!active) throw new Error("archive envelope read outside its descriptor scope");
          return readArchiveBytes(fd, start, end - start);
        }, observed && digest ? { path, owner: ledgerName, stat: observed, sha256: digest.digest("hex") } : undefined);
        if (observed) {
          verifyArchiveEntry(path, observed);
          if (path !== requested) verifyArchiveEntry(requested, observed);
        }
        return { read: { name, value } as ManifestRead<T>, headingOffsets };
      } finally {
        active = false;
      }
    });
    return result
      ? { read: result.read, offsets: result.headingOffsets }
      : { read: { name, missing: true, problem: `'${name}' is missing` }, offsets: [] };
  } catch (error) {
    return { read: archiveReadFailure(name, error), offsets: [] };
  }
}

export const frameIdentityKey = ({ kind, key, sha256 }: FrameIdentity) => `${kind}\0${key}\0${sha256}`;

type IdentityMeta = FrameIdentity & Pick<PhysicalFrameMeta, "line" | "end" | "heading" | "payloadBytes" | "proofTagPrefix"> & { date?: string };
export type FrameIdentities<Entry = { meta: IdentityMeta; count?: number }> = {
  exact(kind: string, key: string, sha256: string): Readonly<Entry> | undefined;
  prefix(kind: string, key: string, sha16: string): readonly Readonly<Entry>[];
};
type ObservedFrame = { meta: IdentityMeta; count: number };

function observedFrameMeta({ payloadStart: _start, payloadEnd: _end, namesEvidence: _names, ...meta }: PhysicalFrameMeta): IdentityMeta {
  return meta;
}
type PhysicalFrame = { meta: PhysicalFrameMeta; count: number; envelope: EnvelopeRange };

function frameIdentityIndex<Entry extends { meta: FrameIdentity; count?: number }>() {
  const frames = new Map<string, Entry>();
  const prefixes = new Map<string, Entry[]>();
  return {
    exact: (kind: string, key: string, sha256: string) => frames.get(`${kind}\0${key}\0${sha256}`),
    prefix: (kind: string, key: string, sha16: string) => prefixes.get(`${kind}\0${key}\0${sha16}`) ?? [],
    add(frame: Entry) {
      const { meta } = frame;
      const identity = frameIdentityKey(meta);
      const prior = frames.get(identity);
      if (prior) {
        if (prior.count !== undefined && frame.count !== undefined) prior.count += frame.count;
        return;
      }
      frames.set(identity, frame);
      const prefix = `${meta.kind}\0${meta.key}\0${meta.sha256.slice(0, 16)}`;
      const group = prefixes.get(prefix);
      if (group) group.push(frame);
      else prefixes.set(prefix, [frame]);
    },
  };
}

// Keep physical observations out of the public, de-duplicated archive view.
const materializedIdentities = new WeakMap<ParsedArchive, FrameIdentities>();

export function compatibilityFrameIdentities<T extends FrameIdentity>(frames: readonly T[]): FrameIdentities<{ meta: T; count?: number }> {
  const index = frameIdentityIndex<{ meta: T }>();
  for (const meta of frames) index.add({ meta });
  return index;
}

export function materializedFrameIdentities(parsed: ParsedArchive): FrameIdentities {
  return materializedIdentities.get(parsed) ?? compatibilityFrameIdentities(parsed.frames);
}

export type ArchivePhysicalFacts = FrameIdentities<PhysicalFrame> & {
  manifest: ArchiveManifest;
  witness?: ArchiveWitness;
  loadPayload(meta: FrameMeta): string[];
  loadEnvelope(meta: FrameMeta): Buffer;
  selectedEnvelopes(selected: readonly FrameIdentity[], maxBytes?: number): ArchiveEnvelopes;
};

/** Frame metadata and optional write witness from the same archive descriptor. */
export function withArchivePhysicalFacts<T>(ledgerPath: string, consume: (facts: ArchivePhysicalFacts) => T,
  { witness: captureWitness, maxLineBytes, observe }: { witness?: boolean; maxLineBytes?: number; observe?: PayloadObserver } = {}): ManifestRead<T> {
  const identities = frameIdentityIndex<PhysicalFrame>();
  return withArchiveManifestOffsets(ledgerPath, (manifest, loadPayload, readEnvelope, witness) => consume({
    manifest, witness, loadPayload,
    exact: identities.exact,
    prefix: identities.prefix,
    loadEnvelope(meta) {
      const physical = identities.exact(meta.kind, meta.key, meta.sha256);
      if (!physical || physical.count !== 1) throw unstableArchiveRead();
      const raw = readEnvelope(physical.envelope);
      const cursor = new ArchiveFileLines((offset, length) => raw.subarray(offset, offset + length), raw.length, maxLineBytes);
      const head = cursor.next();
      const frame = head && readEmbeddedArchiveFrame(cursor, head, 1);
      if (!frame || "problem" in frame || frameIdentityKey(frame) !== frameIdentityKey(meta) || cursor.next() || cursor.encodingFacts().encoding !== "ok") {
        throw unstableArchiveRead();
      }
      return raw;
    },
    selectedEnvelopes(selected, maxBytes) {
      return selectedArchiveEnvelopes(this, selected, maxBytes);
    },
  }), observe, (meta, envelope) => identities.add({ meta, count: 1, envelope }), maxLineBytes, captureWitness).read;
}

type ArchiveEnvelopes = { value: string[][] } | { problem: string };

/** Copy selected complete frame envelopes from an already checked descriptor. */
export function selectedArchiveEnvelopes({ manifest, exact, loadEnvelope }: ArchivePhysicalFacts,
  selected: readonly FrameIdentity[], maxBytes = 64 * 1024 * 1024): ArchiveEnvelopes {
  if (!selected.length) return { value: [] };
  if (manifest.encoding !== "ok" || manifest.problems.length || manifest.tornTail !== undefined) return { problem: "archive frame scan is not complete" };
  const frames: FrameMeta[] = [];
  let bytes = 0;
  for (const { kind, key, sha256 } of selected) {
    const physical = exact(kind, key, sha256);
    if (!physical) return { problem: `${kind} ${key} is missing from the archive` };
    if (physical.count !== 1) return { problem: `${kind} ${key} matches ${physical.count} physical frames` };
    bytes += physical.envelope.end - physical.envelope.start;
    if (bytes > maxBytes) return { problem: "selected archive envelopes exceed the byte budget" };
    frames.push(physical.meta);
  }
  return { value: frames.map((frame) => loadEnvelope(frame).toString("utf8").replace(/\n$/u, "").split("\n")) };
}

export function readSelectedArchiveEnvelopes(ledgerPath: string, selected: readonly FrameIdentity[], maxBytes?: number): ArchiveEnvelopes {
  if (!selected.length) return { value: [] };
  const result = withArchivePhysicalFacts(ledgerPath, (facts) => selectedArchiveEnvelopes(facts, selected, maxBytes), { maxLineBytes: 1024 * 1024 });
  return "value" in result ? result.value : { problem: result.problem ?? "archive is unavailable" };
}

function entriesName(ledgerPath: string, ino: number | bigint): string | undefined {
  return directoryEntries(dirname(ledgerPath)).find((entry) => entry.ino === ino)?.name;
}

/** The frame an archive pointer names, or why it cannot be used. */
export function readArchivedFrame(ledgerPath: string, kind: string, key: string, sha16: string): { name: string; frame: Frame } | { name?: string; problem: string; foreign?: true } {
  const archive = readArchiveFor(ledgerPath);
  if (archive.problem || !archive.parsed) {
    return { ...(archive.name ? { name: archive.name } : {}), problem: archive.problem ?? "unreadable", ...(archive.foreign ? { foreign: true as const } : {}) };
  }
  const found = findFrame(archive.parsed, kind, key, sha16);
  if ("missing" in found) return { name: archive.name!, problem: `no ${kind} frame for #${key} with sha256 ${sha16} in '${archive.name}'` };
  if ("ambiguous" in found) return { name: archive.name!, problem: `sha256 ${sha16} matches ${found.ambiguous.length} ${kind} frames for #${key} in '${archive.name}'` };
  return { name: archive.name!, frame: found.frame };
}

// ---- publishing (spec §4) ----------------------------------------------

/**
 * `archiveMissing` (round 41): set only when the refusal is "the ledger points
 * into an archive file that does not exist", the one state `sync
 * --archive-lost` handles; `archiveName` and `siblings` come with it.
 */
export type ArchiveRefusal = { refusal: string; code: 2 | 3 | 4; archiveMissing?: boolean; archiveName?: string; siblings?: readonly SiblingIdentity[];
  missingRecovery?: ArchiveRecovery & { path: string } };

export type PreparedArchive = {
  /** The archive file's name and path, derived from the ledger's real entry. */
  name: string;
  path: string;
  /** The ledger's real directory entry name, recorded in a new header. */
  ledgerName: string;
  ledgerMode: number;
  /** "absent", or the sha256 of the bytes read here; re-checked under the lock. */
  sha: string;
  current?: { raw: Buffer; parsed: ParsedArchive; dev: number; ino: number };
  /** A `.issuemd-*.tmp` twin left by a crash between link and unlink (BL-2). */
  recoverTmp?: string;
  /** Receipt notes, e.g. damage an append leaves in place. */
  notes: string[];
};

type PublicationArchive = Omit<ParsedArchive, "frames"> & { frames: FrameIdentity[]; physicalDates?: ReadonlyMap<string, string | null> };
type PreparedProjection<T extends PublicationArchive> = Omit<PreparedArchive, "current"> & {
  current?: Omit<NonNullable<PreparedArchive["current"]>, "parsed"> & { parsed: T };
};

/** A publication also knows its ledger's vocabulary: new frame headings and a new header are spelled in it (round 10; required since round 12 §1). */
export type PreparedPublication = PreparedProjection<PublicationArchive> & { vocabulary: Vocabulary };

export type PublishedFrame = { kind: string; key: string; sha256: string; lines: number; bytes: number; appended: boolean };
export type PublishedArchive = {
  name: string;
  verified?: ArchiveWitness;
  appended: boolean;
  created: boolean;
  /** false when the directory fsync could not confirm durability (`code` says why). */
  durable: boolean;
  code?: string;
  frames: PublishedFrame[];
  notes: string[];
  /**
   * The archive holds nothing but this write's frames: it was created now,
   * or it holds only frames this run reused — left by a crashed earlier run
   * of the same command, or committed long ago. The caller words the note
   * accordingly (parked item 2, Task 11 review).
   */
  newFile: boolean;
};

const ISSUEMD_TMP = /^\.issuemd-[^/]*\.tmp$/;
const sha256Hex = (data: Buffer) => createHash("sha256").update(data).digest("hex");

/** Kill the process at a named stage when ISSUEMD_TEST_HOOKS=1 and ISSUEMD_TEST_FAULT names it. */
export function faultPoint(stage: string): void {
  testStage(stage);
}

function readError(name: string, error: unknown): ArchiveRefusal {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOTREG") {
    return { refusal: `'${name}' is not a regular file (a symbolic link or special file); issuemd will not read or write it`, code: 3 };
  }
  if (code === "EACCES" || code === "EPERM") return { refusal: `cannot read '${name}': ${code}`, code: 2 };
  throw error;
}

/**
 * Everything an archive write can check before taking the lock: the ledger
 * has one name, the archive name is unambiguous, and the archive file (if
 * any) is a regular, writable, single-named file on the ledger's device that
 * belongs to this ledger and ends in a complete frame.
 *
 * `pointers` are the archive markers the ledger relies on, of every kind: with markers but
 * no archive file, the backups went missing, and creating a fresh file would
 * hide that (SHOULD-FIX 7). `siblings` already read for this directory are
 * reused for the missing-archive hint instead of being read again.
 */
export function prepareArchive(
  ledgerPath: string,
  { pointers, siblings, selected }: { pointers?: readonly PointerLike[]; siblings?: SiblingScan; selected?: PreparedArchive } = {},
): PreparedArchive | ArchiveRefusal {
  return prepareArchiveWith(ledgerPath, parseArchive, { pointers, siblings, selected });
}

const frameIdentityOf = ({ kind, key, sha256 }: FrameIdentity): FrameIdentity => ({ kind, key, sha256 });

/** Line-at-a-time over an immutable, already validated UTF-8 witness. */
function publicationCursor(raw: Buffer): ArchiveCursor {
  const lf = (from: number) => raw.indexOf(10, from);
  return {
    offset: 0,
    countedEnd(count, fence, endMarker) {
      if (count >= raw.length - this.offset) return "truncated";
      let at = this.offset;
      for (let i = 0; i < count; i++) {
        const end = lf(at);
        if (end < 0) return "truncated";
        at = end + 1;
      }
      const close = lf(at);
      if (close < 0 || close + 1 === raw.length) return "truncated";
      const end = lf(close + 1);
      if (close - at !== fence.length || raw.toString("utf8", at, close) !== fence ||
          (end < 0 ? raw.length : end) - close - 1 !== endMarker.length ||
          raw.toString("utf8", close + 1, end < 0 ? raw.length : end) !== endMarker) return "misplaced";
    },
    next() {
      const line = this.nextBytes!();
      return line === undefined ? undefined : { text: line.bytes.toString("utf8"), start: line.start, end: line.end };
    },
    nextBytes() {
      const start = this.offset;
      if (start >= raw.length) return undefined;
      const lfAt = lf(start);
      const end = lfAt < 0 ? raw.length : lfAt;
      this.offset = lfAt < 0 ? end : end + 1;
      return { bytes: raw.subarray(start, end), start, end };
    },
    // Valid UTF-8 sliced at complete lines is exactly the re-encoded payload.
    digestPayload: (start, end) => sha256Hex(raw.subarray(start, end)),
  };
}

function scanCleanArchive<T>(raw: Buffer, project: (frame: PhysicalFrameMeta) => T, onPhysicalFrame?: PhysicalFrameObserver) {
  const encoding = encodingOf(raw);
  if (encoding !== "ok") return undefined;
  const scanned = scanFramesWith(publicationCursor(raw), false, project, undefined, true, undefined, onPhysicalFrame);
  return scanned && { ...scanned, finalNewline: raw.at(-1) === 10, encoding };
}

const archiveClaimPrefix = Buffer.from("<!-- issuemd:archived ");

/** A selection owns exact bytes and decodes only the payloads its planners use. */
export function prepareArchiveForSelection(ledgerPath: string): { prepared: PreparedArchive; claimLines?: string[]; loadTransient(frame: Frame): readonly string[] } | ArchiveRefusal {
  let claimLines: string[] | undefined;
  const loaders = new WeakMap<Frame, () => readonly string[]>();
  const prepared = prepareArchiveWith(ledgerPath, (raw): ParsedArchive => {
    const markers: string[] = [];
    const physical = frameIdentityIndex<ObservedFrame>();
    const scanned = scanCleanArchive(raw, ({ payloadStart, payloadEnd, payloadBytes: _bytes, proofTagPrefix: _tag, namesEvidence: _names, ...frame }): Frame => {
      const bytes = raw.subarray(payloadStart, payloadEnd);
      for (let at = bytes.indexOf(archiveClaimPrefix); at !== -1; at = bytes.indexOf(archiveClaimPrefix, at + archiveClaimPrefix.length)) {
        if (at !== 0 && bytes[at - 1] !== 10) continue;
        const lf = bytes.indexOf(10, at);
        markers.push(bytes.toString("utf8", at, lf < 0 ? bytes.length : lf));
      }
      let payload: string[] | undefined;
      const decode = () => {
        if (sha256Hex(bytes) !== frame.sha256) throw unstableArchiveRead();
        return bytes.toString("utf8").split("\n");
      };
      const entry = { ...frame, get payload() {
        if (payload === undefined) {
          testStage("archive-selection-payload");
          payload = decode();
        }
        return payload;
      } };
      loaders.set(entry, () => payload ?? decode());
      return entry;
    }, (frame) => physical.add({ meta: observedFrameMeta(frame), count: 1 }));
    if (!scanned) return parseArchive(raw);
    materializedIdentities.set(scanned, physical);
    claimLines = markers;
    return scanned;
  });
  return "refusal" in prepared ? prepared : { prepared, claimLines, loadTransient: (frame) => loaders.get(frame)?.() ?? frame.payload };
}

/** Retain only identities when the rest of the write needs no historical payloads. */
export function prepareArchiveForPublish(ledgerPath: string, vocabulary: Vocabulary, options?: Parameters<typeof prepareArchive>[1] & {
  frames?: readonly FrameInput[];
  reviewDates?: true;
  checkedSection?: { key: string; sha256: string; witness: ArchiveWitness };
}): PreparedPublication | ArchiveRefusal {
  const prepared = prepareArchiveWith<PublicationArchive>(ledgerPath, (raw) => {
    const physicalDates = options?.reviewDates ? new Map<string, string | null>() : undefined;
    const observe: PhysicalFrameObserver | undefined = physicalDates && ((frame) => {
      const key = frameIdentityKey(frame);
      physicalDates.set(key, physicalDates.has(key) ? null : frame.date);
    });
    const clean = scanCleanArchive(raw, frameIdentityOf, observe);
    if (!clean) physicalDates?.clear(); // The buffered recovery will see the whole archive again.
    return { ...(clean ?? scanBufferedArchive(raw, frameIdentityOf, observe)), ...(physicalDates ? { physicalDates } : {}) };
  }, options, true);
  if ("refusal" in prepared) return prepared;
  // A new object: a selected snapshot passed in stays as the caller read it.
  const publication: PreparedPublication = { ...prepared, vocabulary };
  if (options?.selected || !publication.current) return publication;
  // Selection proves the entire short-hash lookup. With no selected snapshot,
  // don't let a late matching prefix pass through append de-duplication.
  const sections = options?.frames?.filter(({ kind }) => kind === "section");
  if (sections?.length) {
    const existing = publication.current.parsed.frames.filter(({ kind }) => kind === "section");
    const prefixes = new Set(existing.map(({ key, sha256 }) => `${key}\0${sha256.slice(0, 16)}`));
    const checked = options?.checkedSection;
    const approved = checked && checked.witness.path === join(realpathSync(dirname(prepared.path)), basename(prepared.path)) && checked.witness.sha256 === prepared.sha &&
      checked.witness.stat.dev === BigInt(publication.current.dev) && checked.witness.stat.ino === BigInt(publication.current.ino);
    if (prefixes.size && sections.some(({ key, payload }) => {
      const sha256 = payloadSha(payload);
      return prefixes.has(`${key}\0${sha256.slice(0, 16)}`) && !(approved && checked.key === key && checked.sha256 === sha256);
    })) {
      return { refusal: `'${prepared.name}' has a matching section frame not verified during selection; re-run --dry-run`, code: 4 };
    }
  }
  return publication;
}

function prepareArchiveWith<T extends PublicationArchive>(
  ledgerPath: string,
  scan: (raw: Buffer) => T,
  { pointers = [], siblings, selected }: { pointers?: readonly PointerLike[]; siblings?: SiblingScan; selected?: PreparedProjection<T> } = {},
  reuseSelected = false,
): PreparedProjection<T> | ArchiveRefusal {
  const location = archiveWriteLocation(ledgerPath);
  if ("refusal" in location) return location;
  const { name, path, ledgerName, ledger } = location;
  const changed = { refusal: `'${name}' changed after frame selection; nothing written. Re-run --dry-run`, code: 4 as const };
  if (selected && path !== selected.path) return changed;
  const base = { name, path, ledgerName, ledgerMode: ledger.mode & 0o7777, notes: [] as string[] };

  const previous = reuseSelected && selected?.current ? selected : undefined;
  const witness = previous?.current?.raw;
  let read: ({ raw: Buffer; stat: Stats; equal?: boolean }) | undefined;
  try {
    read = witness === undefined ? readBytesNoFollow(path) : withRegularFileNoFollow(path, (fd, stat) => {
      const equal = matchesFile(fd, stat.size, witness, Buffer.alloc(0));
      testStage("archive-selected-byte-compare");
      return { raw: witness, stat, equal };
    });
  } catch (error) {
    return selected ? changed : readError(name, error);
  }
  if (selected && (read ? !selected.current || !sameIdentity(selected, read.stat) || !(read.equal ?? selected.current.raw.equals(read.raw)) : selected.sha !== "absent")) return changed;
  if (!read) return missingArchiveRefusal(location, pointers, siblings) ?? { ...base, sha: "absent" };
  const { stat, raw } = read;
  const file = archiveFileShape(location, stat);
  if ("refusal" in file) return file;
  const denied = archiveAccessProblem(location, stat);
  if (denied) return denied;
  // Reuse the selection's parse after the fresh fd proved identical bytes.
  // The compatibility path still returns a fresh buffered parse.
  const parsed = previous?.current?.parsed ?? scan(raw);
  const refused = archiveWriteContentRefusal(location, parsed, pointers);
  if (refused) return refused;
  if (parsed.problems.length > 0) {
    const at = parsed.problems.slice(0, 3).map(({ line }) => `L${line}`).join(", ") + (parsed.problems.length > 3 ? `, … ${parsed.problems.length - 3} more` : "");
    base.notes.push(`note: existing W277 left unchanged (${at}) in '${name}'\n`);
  }
  return { ...base, sha: previous?.sha ?? sha256Hex(raw), current: { raw, parsed, dev: stat.dev, ino: stat.ino }, ...file };
}

function archiveWriteLocation(ledgerPath: string) {
  const dir = dirname(ledgerPath);
  const ledger = lstatSync(ledgerPath);
  if (ledger.nlink !== 1) {
    return { refusal: `'${basename(ledgerPath)}' has ${ledger.nlink - 1} other hard link(s); one ledger lock would not cover every writer of its archive file`, code: 3 as const };
  }
  const entries = directoryEntries(dir);
  const ledgerIno = fileId(ledgerPath);
  const named = archiveNameFor(basename(ledgerPath), entries, ledgerIno);
  if ("refusal" in named) return named;
  const ledgerName = entries.find((entry) => entry.ino === ledgerIno)!.name;
  return { name: named.name, path: join(dir, named.name), ledgerName, dir, ledger, entries };
}

type ArchiveWriteLocation = Exclude<ReturnType<typeof archiveWriteLocation>, { refusal: string }>;

function missingArchiveRefusal({ dir, entries, name, ledgerName }: ArchiveWriteLocation, pointers: readonly PointerLike[], siblings?: SiblingScan): ArchiveRefusal | undefined {
  if (!pointers.length) return undefined;
  const scanned = siblings?.dir === dir ? siblings.archives : siblingIdentities(dir, entries, name);
  const physicalDir = realpathSync(dir);
  const recovery = missingArchiveRecovery({ dir: physicalDir, ledgerName }, scanned, pointers);
  return {
    refusal: `the ledger points to ${pointers.length} frame(s) in '${name}', but that file is missing; ${recovery.hint}; then retry. issuemd will not create a new one`,
    code: 3, archiveMissing: true, archiveName: name, siblings: scanned, missingRecovery: { ...recovery, path: join(physicalDir, name) },
  };
}

/** Classify only what the access probe can prove about the current process. */
export function archiveAccessRefusal(name: string, mode: number, errno: string | undefined): ArchiveRefusal {
  const code = errno ?? "unknown";
  const readOnly = code === "EROFS" || (code === "EACCES" && (mode & 0o222) === 0);
  if (readOnly) return { refusal: `cannot write '${name}': ${code}: the archive is read-only`, code: 2 };
  if (code === "EACCES") return { refusal: `cannot write '${name}': ${code}: write permission was denied`, code: 2 };
  const detail = code === "EPERM" ? "this process was denied the write probe; check its permissions or environment policy" : "the write probe failed";
  return { refusal: `cannot verify write access to '${name}': ${code}: ${detail}`, code: 2 };
}

/** What kind of file the archive is: a fact of the two files, whoever asks. */
function archiveFileShape({ name, path, ledger, dir, entries }: ArchiveWriteLocation, stat: Stats): { recoverTmp?: string } | ArchiveRefusal {
  if (stat.dev !== ledger.dev) return { refusal: `'${name}' is on another device than the ledger`, code: 3 };
  let recoverTmp: string | undefined;
  if (stat.nlink === 2) {
    // A crash after link() and before unlink(tmp) leaves exactly this shape.
    const ino = fileId(path);
    const twins = entries.filter((entry) => entry.ino === ino && entry.name !== name);
    if (twins.length === 1 && ISSUEMD_TMP.test(twins[0]!.name)) recoverTmp = join(dir, twins[0]!.name);
  }
  if (stat.nlink !== 1 && !recoverTmp) {
    return { refusal: `'${name}' has ${stat.nlink - 1} other hard link(s); issuemd will not append to a shared file`, code: 3 };
  }
  return recoverTmp ? { recoverTmp } : {};
}

/** Whether this process may write it: asked only when a write is being prepared (#339, #491). */
function archiveAccessProblem({ name, path }: ArchiveWriteLocation, stat: Stats): ArchiveRefusal | undefined {
  try {
    accessSync(path, constants.W_OK);
    return undefined;
  } catch (error) {
    return archiveAccessRefusal(name, stat.mode, (error as NodeJS.ErrnoException).code);
  }
}

function archiveWriteContentRefusal(
  { name, ledgerName }: ArchiveWriteLocation,
  parsed: Pick<ParsedArchive, "encoding" | "ledger" | "tornTail"> & { frames: readonly FrameIdentity[] },
  pointers: readonly PointerLike[],
): ArchiveRefusal | undefined {
  if (parsed.encoding !== "ok") {
    const what = { bom: "a BOM", crlf: "CRLF line endings", "invalid-utf8": "invalid UTF-8" }[parsed.encoding];
    return { refusal: `'${name}' has ${what}; archive files are LF-only UTF-8 without a BOM. Fix it by hand before appending (W277)`, code: 3 };
  }
  const owner = archiveOwnerProblem(parsed, ledgerName, name);
  if (owner) return { refusal: owner, code: 3 };
  if (parsed.tornTail !== undefined) {
    return {
      refusal: `'${name}': the tail from L${parsed.tornTail} is not a complete frame; delete or complete it by hand and retry (W277). issuemd never truncates it`,
      code: 3,
    };
  }
  // Every frame the ledger relies on must be here. Appending to an older copy
  // would bury the regression under new frames.
  // Only what the ledger names counts, not a record's members: one lost
  // member is W278, not an older copy.
  const find = indexFrameLookup(parsed);
  const dangling = pointers.filter(({ kind, id, sha16, history }) => !history && !("frame" in find(kind, id, sha16)));
  if (dangling.length > 0) {
    const named8 = dangling.slice(0, 6).map(({ kind, id, sha16 }) => `${kind === "body" ? "" : `${kind} `}${kind === "section" ? id : `#${id}`} sha256 ${sha16}`).join(", ") + (dangling.length > 6 ? `, … ${dangling.length - 6} more` : "");
    return {
      refusal: `the ledger points to frames that '${name}' does not hold (${named8}); it may be an older copy (for example after a git checkout). ` +
        "Restore the matching archive file and retry (W278); issuemd will not append to it",
      code: 3,
    };
  }
  return undefined;
}

/**
 * Why the files themselves rule out an archive write, for advice in read
 * commands. It says nothing about this process's permissions: they are not
 * the ledger's state, and would make `check` read differently in a sandbox
 * (dogfood #491). A successful probe is not a prepared write.
 */
export function probeArchive(ledgerPath: string, { pointers = [], siblings }: { pointers?: readonly PointerLike[]; siblings?: SiblingScan } = {}): ArchiveRefusal | undefined {
  const location = archiveWriteLocation(ledgerPath);
  if ("refusal" in location) return location;
  const { name, path } = location;
  let read;
  try {
    read = withRegularFileNoFollow(path, (fd, stat) => {
      const file = archiveFileShape(location, stat);
      if ("refusal" in file) return file;
      const cursor = new ArchiveFileLines(fd, stat.size);
      const scan = scanFrames(cursor, false, ({ kind, key, sha256 }) => ({ kind, key, sha256 }));
      return { parsed: { ...scan, ...cursor.encodingFacts() } };
    });
  } catch (error) {
    return readError(name, error);
  }
  if (!read) return missingArchiveRefusal(location, pointers, siblings);
  return "refusal" in read ? read : archiveWriteContentRefusal(location, read.parsed, pointers);
}

/** The frames not already present, serialized, with what each one is. */
function planFrames(prepared: PreparedPublication, frames: readonly FrameInput[], reviewDates: boolean) {
  const present = new Set((prepared.current?.parsed.frames ?? []).map(frameIdentityKey));
  const dates = reviewDates ? new Map<string, string>() : undefined;
  const existingDates = reviewDates ? prepared.current?.parsed.physicalDates : undefined;
  const fresh: string[][] = [];
  const described: PublishedFrame[] = [];
  let frameDates: string[] | null | undefined = reviewDates ? [] : undefined;
  for (const frame of frames) {
    const sha256 = payloadSha(frame.payload);
    const identity = `${frame.kind}\0${frame.key}\0${sha256}`;
    const appended = !present.has(identity);
    if (appended) {
      present.add(identity);
      dates?.set(identity, frame.date);
      fresh.push(serializeArchiveFrame(frame, prepared.vocabulary));
    }
    if (frameDates) {
      const date = dates?.get(identity) ?? existingDates?.get(identity);
      if (date == null) frameDates = null;
      else frameDates.push(date);
    }
    described.push({ kind: frame.kind, key: frame.key, sha256, lines: frame.payload.length, bytes: Buffer.byteLength(frame.payload.join("\n")), appended });
  }
  return { fresh, described, ...(frameDates !== undefined ? { frameDates } : {}) };
}

type ArchiveAppend = { text: string; described: PublishedFrame[]; frameDates?: string[] | null };

export function planArchiveAppend(prepared: PreparedPublication, frames: readonly FrameInput[], reviewDates = false): ArchiveAppend {
  const { fresh, ...facts } = planFrames(prepared, frames, reviewDates);
  if (fresh.length === 0) return { text: "", ...facts };
  const body = fresh.map((lines) => lines.join("\n")).join("\n\n") + "\n";
  if (!prepared.current) return { text: `${ARCHIVE_HEADER(prepared.ledgerName, prepared.vocabulary).join("\n")}\n\n${body}`, ...facts };
  const old = prepared.current.raw;
  const separator = old.length === 0 || (old.at(-1) === 10 && old.at(-2) === 10) ? "" : old.at(-1) === 10 ? "\n" : "\n\n";
  return { text: separator + body, ...facts };
}

function archiveLineCount(raw: Buffer): number {
  let lines = 0;
  for (let lf = raw.indexOf(10); lf !== -1; lf = raw.indexOf(10, lf + 1)) lines++;
  return lines + Number(raw.length > 0 && raw.at(-1) !== 10);
}

function appendArchiveBytes(prefix: Buffer | undefined, suffix: Buffer): Buffer {
  return prefix ? Buffer.concat([prefix, suffix]) : suffix;
}

/** Prove the virtual append using the validated prefix and the actual encoded tail. */
export function framesAfterAppend(prepared: PreparedArchive, frames: readonly FrameInput[], vocabulary: Vocabulary): Frame[] {
  return archiveAfterAppend(prepared, frames, vocabulary).frames;
}

export function archiveAfterAppend(prepared: PreparedArchive, frames: readonly FrameInput[], vocabulary: Vocabulary): { frames: Frame[]; identities: FrameIdentities } {
  const project = (parsed?: ParsedArchive) => ({
    frames: parsed?.frames ?? [],
    get identities() { return parsed ? materializedFrameIdentities(parsed) : compatibilityFrameIdentities([]); },
  });
  const { text } = planArchiveAppend({ ...prepared, vocabulary }, frames);
  const current = prepared.current;
  if (text === "") return project(current?.parsed);
  const suffix = Buffer.from(text);
  if (!current) return project(parseArchive(suffix));
  const { raw, parsed } = current;
  // A failed historical candidate may reach into the appended bytes. Keep
  // indexed recovery over the combined input for those archives.
  if (parsed.problems.length || parsed.tornTail !== undefined) {
    return project(parseArchive(appendArchiveBytes(raw, suffix)));
  }
  const offset = archiveLineCount(raw);
  // When the prefix has no final LF, the first separator terminates its last line.
  const tail = raw.length > 0 && raw.at(-1) !== 10 ? suffix.subarray(1) : suffix;
  const appended = parseArchive(tail);
  const fresh = appended.frames.map(frame => ({ ...frame, line: frame.line + offset, end: frame.end + offset }));
  const projected = [...parsed.frames, ...fresh];
  let combined: FrameIdentities | undefined;
  return {
    frames: projected,
    get identities() {
      if (combined) return combined;
      const index = frameIdentityIndex<{ meta: IdentityMeta; count?: number }>();
      const add = (frames: readonly Frame[], facts: FrameIdentities) => {
        for (const { kind, key, sha256, line, end } of frames) {
          const entry = facts.exact(kind, key, sha256);
          if (entry) index.add({ ...entry, meta: { ...entry.meta, line, end } });
        }
      };
      add(parsed.frames, materializedFrameIdentities(parsed));
      add(fresh, materializedFrameIdentities(appended));
      return combined = index;
    },
  };
}

/** The archive part of a `--dry-run`: only the lines this write adds. */
export function archiveTailDiff(prepared: PreparedPublication, { text }: ArchiveAppend): string {
  if (text === "") return "";
  const start = prepared.current ? archiveLineCount(prepared.current.raw) : 0;
  // Render the UTF-8 bytes that would actually be appended, including replacement
  // characters for any unpaired surrogates in programmatically generated input.
  const added = Buffer.from(text).toString("utf8").slice(0, -1).split("\n");
  return [
    prepared.current ? `--- a/${prepared.name}` : "--- /dev/null",
    `+++ b/${prepared.name}`,
    `@@ -${start},0 +${start + 1},${added.length} @@`,
    ...added.map((line) => `+${line}`),
  ].join("\n") + "\n";
}

function sameIdentity(prepared: { current?: { dev: number; ino: number } }, stat: { dev: number; ino: number }): boolean {
  return prepared.current !== undefined && stat.dev === prepared.current.dev && stat.ino === prepared.current.ino;
}

type NewArchive = Pick<PreparedArchive, "name" | "path" | "ledgerName" | "ledgerMode">;

/** Prepare a create-only archive operation without opening an existing destination. */
export function archiveAdoptionTarget(ledgerPath: string): NewArchive | ArchiveRefusal {
  const location = archiveWriteLocation(ledgerPath);
  if ("refusal" in location) return location;
  const { name, path, ledgerName, ledger } = location;
  if (lstatSync(path, { throwIfNoEntry: false })) {
    return { refusal: `'${path}' already exists; adoption requires an absent destination`, code: 3 };
  }
  return { name, path, ledgerName, ledgerMode: ledger.mode & 0o7777 };
}

type ArchiveCreation = ReturnType<typeof fsyncDir> & { identity?: Stats; cleanupWarning?: string };
const sameArchiveInode = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino;

/** Create the archive file without ever overwriting one (S3): tmp → fsync → link → unlink. */
function createArchive(
  prepared: NewArchive,
  data: Buffer,
  stillOwned?: () => boolean,
  beforeLink?: () => ArchiveRefusal | undefined,
): ArchiveRefusal | { lockLost: true } | ArchiveCreation {
  const temp = join(dirname(prepared.path), `.issuemd-${randomUUID()}.tmp`);
  const fd = openSync(temp, "wx", 0o600);
  let staged: Stats | undefined;
  let linked = false;
  let cleanupWarning: string | undefined;
  try {
    try {
      if (beforeLink) staged = fstatSync(fd);
      let written = 0;
      while (written < data.length) written += writeSync(fd, data, written, data.length - written);
      faultPoint("tmp-written");
      fchmodSync(fd, prepared.ledgerMode);
      fsyncFile(fd);
    } finally {
      closeSync(fd);
    }
    faultPoint("tmp-fsynced");
    if (stillOwned && !stillOwned()) return { lockLost: true };
    try {
      testStage("archive-link");
      if (staged) {
        const original = staged;
        const changed = { refusal: "the staged archive was replaced or changed before publication", code: 4 as const };
        let verified: Stats | undefined;
        try {
          verified = withRegularFileNoFollow(temp, (stageFd, stat) =>
            sameArchiveInode(original, stat) && (stat.mode & 0o7777) === prepared.ledgerMode && stat.nlink === 1 &&
            matchesFile(stageFd, stat.size, data, Buffer.alloc(0)) ? stat : undefined);
        } catch (error) {
          if (sidecarReadChanged(error)) return changed;
          throw error;
        }
        if (!verified) return changed;
        const refused = beforeLink?.();
        if (refused) return refused;
        if (stillOwned && !stillOwned()) return { lockLost: true };
        const entry = lstatSync(temp, { throwIfNoEntry: false });
        if (!entry || !sameArchiveInode(verified, entry) || entry.size !== verified.size ||
            entry.mtimeMs !== verified.mtimeMs || entry.ctimeMs !== verified.ctimeMs) return changed;
      }
      linkSync(temp, prepared.path);
      linked = true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST") return { refusal: `'${prepared.name}' appeared while this write was running; nothing written. Retry`, code: 4 };
      if (code === "EPERM" || code === "ENOTSUP" || code === "EXDEV" || code === "EOPNOTSUPP") {
        return { refusal: `this filesystem cannot publish '${prepared.name}' without overwrite (hard links unsupported: ${code})`, code: 2 };
      }
      throw error;
    }
    faultPoint("linked");
  } finally {
    // Before the link the tmp is the only copy of nothing; after it, the
    // archive name holds the inode and the tmp name is just a second link.
    try {
      const entry = staged && lstatSync(temp, { throwIfNoEntry: false });
      if (!staged || (entry && sameArchiveInode(staged, entry))) unlinkSync(temp);
    } catch (error) {
      if (!linked || !staged) throw error;
      cleanupWarning = `note: published '${prepared.name}'; could not remove staging file '${temp}' (${(error as Error).message})\n`;
    }
  }
  try {
    faultPoint("tmp-unlinked");
    return { ...fsyncDir(dirname(prepared.path)), ...(staged && { identity: staged, cleanupWarning }) };
  } catch (error) {
    if (!staged) throw error;
    return { durable: false, code: (error as NodeJS.ErrnoException).code, identity: staged, cleanupWarning };
  }
}

/** Link the verified copy under the ledger lock, then read back its exact bytes. */
export function publishAdoptedArchive(target: NewArchive, data: Buffer, ownsLock: () => boolean, beforeLink: () => ArchiveRefusal | undefined) {
  const created = createArchive(target, data, ownsLock, beforeLink);
  if ("refusal" in created || "lockLost" in created) return created;
  try {
    const equal = withRegularFileNoFollow(target.path, (fd, stat) =>
      sameArchiveInode(created.identity!, stat) && matchesFile(fd, stat.size, data, Buffer.alloc(0)));
    const entry = lstatSync(target.path, { throwIfNoEntry: false });
    if (equal && entry && sameArchiveInode(created.identity!, entry)) return created;
  } catch (error) {
    return { refusal: `'${target.path}' was published but could not be verified: ${(error as Error).message}`, code: 3 as const };
  }
  return { refusal: `'${target.path}' did not read back as written; the ledger was not changed`, code: 3 as const };
}

/** Scan the proved bytes. Retain the indexed fence precheck on damaged history. */
function scanPublishedBytes(prefix: Buffer, suffix: Buffer, damaged: boolean) {
  if (damaged) return { ...parseArchive(suffix.length ? Buffer.concat([prefix, suffix]) : prefix), offsets: undefined };
  const cursor = new ArchiveFileLines((start, length) => {
    const end = start + length;
    if (end <= prefix.length) return prefix.subarray(start, end);
    if (start >= prefix.length) return suffix.subarray(start - prefix.length, end - prefix.length);
    return Buffer.concat([prefix.subarray(start), suffix.subarray(0, end - prefix.length)], length);
  }, prefix.length + suffix.length);
  const offsets: number[] = [];
  const scan = scanFrames(cursor, false, ({ heading, kind, key, sha256, line, end, payloadStart, payloadEnd, namesEvidence }) => ({
    kind, key, sha256, line, end, payloadStart, payloadEnd, namesEvidence,
    ...(kind === "section" && heading !== undefined ? { heading } : {}),
  }), undefined, offsets);
  return { ...scan, ...cursor.encodingFacts(), bytes: prefix.length + suffix.length, offsets };
}

/**
 * Publish frames into the archive file. Runs under the ledger lock, after the
 * caller re-checked the ledger bytes (spec §4 steps 3–5):
 *
 * - the archive bytes must still be the ones `prepareArchive` read (else 4);
 * - create, append, or — when every frame is already there — reuse, which
 *   still fsyncs the file and directory: a crashed earlier run may have left
 *   the frame only in the page cache (BL-1);
 * - read the file back and prove every frame is present exactly once.
 */
export function publishFrames(
  prepared: PreparedPublication,
  frames: readonly FrameInput[],
  stillOwned?: () => boolean,
  indexWrite: boolean = envAllowsArchiveIndex(),
  inputsCurrent?: () => boolean,
  captureWitness?: { onReplace(): void },
): PublishedArchive | ArchiveRefusal | { lockLost: true } {
  const changed = { refusal: `'${prepared.name}' changed after it was read; nothing written. Re-read and retry`, code: 4 as const };
  let now: ReturnType<typeof digestFile> | undefined;
  try {
    now = withRegularFileNoFollow(prepared.path, digestFile);
  } catch (error) {
    return prepared.current && sidecarReadChanged(error) ? changed : readError(prepared.name, error);
  }
  if (now ? now.sha !== prepared.sha || !sameIdentity(prepared, now.stat) : prepared.sha !== "absent") return changed;

  if (prepared.recoverTmp) {
    const twin = lstatSync(prepared.recoverTmp, { throwIfNoEntry: false });
    if (!twin || !now || twin.ino !== now.stat.ino || twin.dev !== now.stat.dev) return changed;
    unlinkSync(prepared.recoverTmp);
    fsyncDir(dirname(prepared.path));
  }

  const append = planArchiveAppend(prepared, frames);
  const { described } = append;
  const prefix = prepared.current?.raw ?? Buffer.alloc(0);
  const suffix = Buffer.from(append.text);
  const hasAppend = suffix.length !== 0;
  let sync: { durable: boolean; code?: string };
  let staged = now?.stat;
  if (!prepared.current) {
    const created = createArchive(prepared, suffix, stillOwned, inputsCurrent ? () => inputsCurrent() ? undefined : changed : undefined);
    if ("refusal" in created || "lockLost" in created) return created;
    sync = created;
    captureWitness?.onReplace();
    staged = created.identity;
  } else if (hasAppend) {
    const observeStage = captureWitness ? (stage: string) => {
      if (stage === "archive-renamed") captureWitness.onReplace();
      testStage(stage);
    } : testStage;
    const written = writeBufferSegmentsAtomically({ read: withRegularFileNoFollow, sidecarReadChanged, fsyncFile, fsyncDir, testStage: observeStage },
      prepared.path, [prefix, suffix], prepared.sha, prepared.ledgerMode, "archive-renamed", stillOwned, prepared.current, undefined, inputsCurrent,
      captureWitness ? (stat) => { staged = stat; } : undefined);
    if (!written.ok && "lockLost" in written) return written;
    if (!written.ok) return changed;
    sync = written;
  } else {
    // Windows cannot flush a read-only handle (EPERM): open for writing there,
    // as expunge does for its target; nothing is written through it (round 74).
    const access = process.platform === "win32" ? constants.O_RDWR : constants.O_RDONLY;
    const fd = openSync(prepared.path, access | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || !sameIdentity(prepared, stat)) return changed;
      fsyncFile(fd);
    } finally {
      closeSync(fd);
    }
    sync = fsyncDir(dirname(prepared.path));
  }
  faultPoint("archive-dir-fsynced");

  // Read back through a new fd (B3): old bytes are a prefix, the header is
  // ours, and every frame parses to exactly one copy with its sha.
  const verifyFailed = (why: string): ArchiveRefusal => ({ refusal: `'${prepared.name}' did not read back as written (${why}); the ledger was not changed`, code: 3 });
  let back: { equal: boolean; stat: Stats; observed?: BigIntStats } | undefined;
  try {
    back = withRegularFileNoFollow(prepared.path, (fd, stat) => {
      const observed = captureWitness ? fstatSync(fd, { bigint: true }) : undefined;
      return { equal: matchesFile(fd, stat.size, prefix, suffix), stat, observed };
    });
  } catch (error) {
    return !hasAppend && sidecarReadChanged(error) ? changed : readError(prepared.name, error);
  }
  if (!back) return hasAppend ? verifyFailed("file missing") : changed;
  if (!hasAppend && !sameIdentity(prepared, back.stat)) return changed;
  if (!back.equal) return verifyFailed("bytes differ");
  if (captureWitness && (!staged || !back.observed || staged.dev !== back.stat.dev || staged.ino !== back.stat.ino)) return verifyFailed("installed archive identity differs");
  const verified = back.observed ? { path: prepared.path, owner: prepared.ledgerName, stat: back.observed,
    sha256: createHash("sha256").update(prefix).update(suffix).digest("hex") } : undefined;
  const scanned = scanPublishedBytes(prefix, suffix, (prepared.current?.parsed.problems.length ?? 0) > 0);
  if (archiveOwnerProblem(scanned, prepared.ledgerName, prepared.name)) return verifyFailed("header");
  // The published scan keeps only identities; `indexFrameLookup` needs that much.
  const published: readonly FrameIdentity[] = scanned.frames;
  const find = indexFrameLookup({ frames: published });
  for (const frame of described) {
    if (!("frame" in find(frame.kind, frame.key, frame.sha256))) return verifyFailed(`frame #${frame.key}`);
  }
  faultPoint("verified");
  // Round 60: the freshly verified scan is the only source of `<archive>.idx`.
  // A failed index write is a slower read next time, never a wrong one.
  if (indexWrite && scanned.offsets && scanned.offsets.length === scanned.frames.length) {
    if (!hasAppend && inputsCurrent && !inputsCurrent()) return changed;
    try {
      const stat = lstatSync(prepared.path);
      // A small archive gets no index; one left from when it was larger goes.
      if (stat.size < archiveIndexMinBytes()) rmSync(indexPath(prepared.path), { force: true });
      else writeIndexFromManifest(prepared.path, { name: prepared.name, dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs }, scanned, scanned.offsets);
    } catch { /* best effort */ }
  }
  return {
    name: prepared.name,
    ...(verified ? { verified } : {}),
    appended: described.some((frame) => frame.appended),
    created: !prepared.current,
    durable: sync.durable,
    ...(sync.code ? { code: sync.code } : {}),
    frames: described,
    notes: prepared.notes,
    newFile: !prepared.current || published.every((frame) => described.some((own) => own.kind === frame.kind && own.key === frame.key && own.sha256 === frame.sha256)),
  };
}

/**
 * Why issuemd must not write a file of its own (a report, an export) at
 * `path`: names it reserves for companions (#398). One rule for every
 * output path: an archive file, its index, a lock file.
 */
export function reservedCompanionName(path: string): string | undefined {
  const base = basename(path).toLowerCase();
  if (base.startsWith(".") && base.endsWith(".issuemd-lock")) return "the path is reserved for an issuemd lock";
  if (base.endsWith(".archive.md")) return "it is an archive file (*.archive.md), which holds issuemd frames";
  if (base.endsWith(".archive.md.idx")) return "it is an archive file's index (*.archive.md.idx)";
  return undefined;
}
