/**
 * Read views of a body that a default `close` backed up to `<stem>.archive.md`
 * (round 37 A1). The ledger keeps only a pointer in 附录; `show`, `show
 * --body-only`, `show --label` and `list --with-body` resolve it to the frame
 * exactly as `reopen` does: one pointer, one frame matching kind, key and the
 * sha256 prefix, whose payload hashes to its recorded sha256 (`parseArchive`
 * rejects a frame edited by hand).
 *
 * The archive file is read at most once per resolver, i.e. once per command.
 */

import { findFrame, type ArchiveRead } from "./archive-file.js";
import type { RecordReadLines } from "./closed-record.js";
import { matchPointer, swappedLines } from "./compaction.js";
import { evidencePointers } from "./frame-dependencies.js";
import { attachNoteSource, type NoteFrameSource } from "./close-notes.js";
import { parseId, spanCovers, type IdSpan } from "./issue-id.js";
import { archivedPointers, type ArchivedPointer, type parseLedger } from "./ledger.js";

export type ArchiveFileBody = {
  id: string;
  payload: string[];
  archiveFile: string;
  /** 1-indexed archive-file line of the frame heading. */
  frameLine: number;
  /** 1-indexed archive-file line of the first payload line. */
  payloadLine: number;
  sha256: string;
  pointerLine: number;
};
type ArchiveFileBodyProblem = { id: string; archiveFile?: string; problem: string } & (
  { pointerLine: number; recordPointerLine?: never } | { pointerLine?: never; recordPointerLine: number }
);
type ArchiveFileLookup = ArchiveFileBody | ArchiveFileBodyProblem;

export type ArchiveBodyResolver = {
  /** The backed-up body for a closed row, or undefined when it has no pointer. */
  forRow(rowIds: readonly IdSpan[], requestedId: string): ArchiveFileLookup | undefined;
  /** A lookup already resolved by `forRow`, by the pointer's id. */
  resolved(id: string): ArchiveFileLookup | undefined;
  /** Present only when the resolver is reading expanded closed records. */
  pointerLocation?(line: number): string;
  /** The archive file as read for this command (read once, on first use); undefined for stdin. */
  archive(): ArchiveRead | undefined;
};



const covers = spanCovers;

/**
 * Round 60: when given, `readIndexed` may answer a body pointer
 * without the full-file read. It is asked only after the pointer's sha prefix
 * is known and returns `undefined` for every stale or unverifiable case, which
 * leaves the buffered read in charge.
 */
type IndexedBodyRead = (id: string, sha16: string) => { payload: string[]; archiveFile: string; frameLine: number; payloadLine: number; sha256: string } | undefined;

export function archiveBodyResolver(
  ledger: ReturnType<typeof parseLedger>,
  readArchive: () => ArchiveRead | undefined,
): ArchiveBodyResolver;
export function archiveBodyResolver(
  ledger: ReturnType<typeof parseLedger>,
  readArchive: () => ArchiveRead | undefined,
  readIndexed: IndexedBodyRead | undefined,
  readNoteSource?: () => NoteFrameSource | undefined,
  positions?: RecordReadLines,
): ArchiveBodyResolver;
export function archiveBodyResolver(
  ledger: ReturnType<typeof parseLedger>,
  readArchive: () => ArchiveRead | undefined,
  readIndexed?: IndexedBodyRead,
  readNoteSource?: () => NoteFrameSource | undefined,
  positions?: RecordReadLines,
): ArchiveBodyResolver {
  let pointers: Map<string, ArchivedPointer[]> | undefined;
  let archive: { read: ArchiveRead | undefined } | undefined;
  const cache = new Map<string, ArchiveFileLookup>();
  const origin = (line: number) => {
    const recordPointerLine = positions?.recordPointerLine(line);
    return recordPointerLine === undefined ? { pointerLine: positions?.ledgerLine(line) ?? line } : { recordPointerLine };
  };
  const pointerLocation = (line: number) => bodyPointerLocation(origin(line), false);
  const lookup = (id: string, own: ArchivedPointer[]): ArchiveFileLookup => {
    const pointerLine = own[0]!.line;
    const pointer = origin(pointerLine);
    if (own.length > 1) {
      return { id, ...pointer, problem: `#${id} has ${own.length} archive pointers (${own.map(({ line }) => pointerLocation(line)).join(", ")}); see W278` };
    }
    const sha16 = own[0]!.sha16;
    const sparse = readIndexed?.(id, sha16);
    if (sparse) {
      return {
        id, payload: sparse.payload, archiveFile: sparse.archiveFile,
        frameLine: sparse.frameLine, payloadLine: sparse.payloadLine, sha256: sparse.sha256, pointerLine,
      };
    }
    archive ??= { read: readArchive() };
    const read = archive.read;
    if (!read) return { id, ...pointer, problem: "the ledger was read from stdin, so its archive file cannot be located" };
    const named = read.name ? { archiveFile: read.name } : {};
    if (!read.parsed || read.problem) return { id, ...named, ...pointer, problem: read.problem ?? "the archive file is unreadable" };
    const found = findFrame(read.parsed, "body", id, sha16);
    if ("missing" in found) {
      return { id, ...named, ...pointer, problem: `no body frame for #${id} with sha256 ${sha16} in '${read.name}' (the backup is gone or was edited by hand)` };
    }
    if ("ambiguous" in found) {
      return { id, ...named, ...pointer, problem: `sha256 ${sha16} matches ${found.ambiguous.length} body frames for #${id} in '${read.name}'` };
    }
    const { frame } = found;
    return {
      id, payload: frame.payload, archiveFile: read.name!, frameLine: frame.line,
      payloadLine: frame.line + 3, sha256: frame.sha256, pointerLine,
    };
  };
  const resolver: ArchiveBodyResolver = {
    forRow(rowIds, requestedId) {
      if (!pointers) {
        pointers = new Map();
        for (const pointer of archivedPointers(ledger)) {
          if (pointer.kind === "body") pointers.set(pointer.id, [...(pointers.get(pointer.id) ?? []), pointer]);
        }
      }
      if (pointers.size === 0) return undefined;
      let id: string | undefined = pointers.has(requestedId) ? requestedId : undefined;
      if (id === undefined) {
        // A multi-id row keeps one body; its pointer may name a sibling id.
        const candidates = [...pointers.keys()].filter((key) => {
          const span = parseId(key);
          return span !== undefined && rowIds.some((range) => covers(range, span));
        });
        if (candidates.length === 1) id = candidates[0];
      }
      if (id === undefined) return undefined;
      let result = cache.get(id);
      if (!result) {
        result = lookup(id, pointers.get(id)!);
        cache.set(id, result);
      }
      return result;
    },
    resolved: (id) => cache.get(id),
    ...(positions ? { pointerLocation } : {}),
    archive() {
      archive ??= { read: readArchive() };
      return archive.read;
    },
  };
  if (readNoteSource) attachNoteSource(resolver, readNoteSource);
  return resolver;
}

/** Stderr note naming where a read view's body came from. */
export function archiveFileBodyNote(body: ArchiveFileBody, shownId: string): string {
  const owner = body.id === shownId ? "" : ` (backed up under #${body.id})`;
  return `note: #${shownId} body read from ${body.archiveFile} (frame L${body.frameLine}, sha256 ${body.sha256.slice(0, 16)})${owner}\n`;
}

const quoted = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

function bodyPointerLocation(pointer: Pick<ArchiveFileBodyProblem, "pointerLine" | "recordPointerLine">, labelled = true): string {
  return pointer.recordPointerLine === undefined ? `${labelled ? "pointer " : ""}L${pointer.pointerLine}` : `record pointer L${pointer.recordPointerLine}`;
}

/** Stderr note for a pointer that leads nowhere usable. */
export function archiveFileProblemNote(problem: ArchiveFileBodyProblem, file: string): string {
  const location = bodyPointerLocation(problem);
  if (file === "-") {
    return `warning: #${problem.id}'s body was backed up to the ledger's archive file (${location}); ` +
      "a ledger read from stdin has no directory, so pass the ledger's path instead of '-' to read it\n";
  }
  return `warning: #${problem.id}'s body was backed up${problem.archiveFile ? ` to '${problem.archiveFile}'` : ""} (${location}) ` +
    `but cannot be read: ${problem.problem}; see W277/W278 in: issuemd check ${quoted(file)}\n`;
}

// ---- moved evidence (round 37 C, spec §7) ----------------------------------

/** A line's place, 1-based: in the ledger, or in the archive file when `archiveFile` is set; `moved` when it is in a round put back from there. */
export type BodyLineOrigin = { line: number; archiveFile?: string; moved?: true };
export const originText = ({ line, archiveFile }: BodyLineOrigin) => `${archiveFile === undefined ? "" : `${archiveFile}:`}L${line}`;

/** A body as `show` holds it: its lines, whose it is, and where line `index` (0-based) is. */
export type BodySource = { lines: readonly string[]; id: string; at(index: number): BodyLineOrigin };

/** Why the archive file cannot serve a frame, or undefined when it can. */
function unusableArchive(archive: ArchiveRead | undefined): { problem: string; code?: string } | undefined {
  if (!archive) return { problem: "the ledger was read from stdin, so its archive file cannot be located; pass the ledger's path instead of '-'" };
  if (!archive.parsed || archive.problem) return { problem: archive.problem ?? `${archive.name ?? "the archive file"} is unreadable`, code: "W277/W278" };
  return undefined;
}

/** Whether any round of the body was moved: cheap, and reads no archive. */
export const hasMovedEvidence = (body: BodySource) => evidencePointers(body.lines, body.id).length > 0;

export type UnmovedBody = {
  lines: string[];
  origins: BodyLineOrigin[];
  /** The blocks put back: where each pointer is and its frame's archive line. */
  sources: { pointer: BodyLineOrigin; frameLine: number }[];
  /** The first block that could not be put back (its pointer lines stay), and the check code that reports it, if one does. */
  incomplete?: { problem: string; code?: string };
};

/**
 * The body as if none of its rounds had been moved (round 30): each evidence
 * pointer block replaced by its frame's payload, the bytes `body
 * --from-archive` would write. The same for an open body, a kept one and a
 * frame of the archive file.
 */
export function unmovedBody(body: BodySource, archive: ArchiveRead | undefined, pointerName: string): UnmovedBody {
  const pointers = evidencePointers(body.lines, body.id);
  const unusable = pointers.length > 0 ? unusableArchive(archive) : undefined;
  let incomplete: UnmovedBody["incomplete"] = unusable && { ...unusable, problem: `#${body.id} has moved evidence but ${unusable.problem}` };
  const swaps = unusable ? [] : pointers.flatMap(({ marker, label, labelled, claim }) => {
    const found = matchPointer({ marker, label, sha16: claim.sha16, ...(labelled ? { k: 1 } : {}) }, archive!.parsed!.frames, "evidence", body.id, pointerName, originText(body.at(marker)));
    if ("swap" in found) return [found.swap];
    // An archived payload cannot be mended by hand (its sha256 would no longer
    // match), and check reports an unlabelled marker in open bodies only.
    incomplete ??= !found.unlabelled ? { problem: found.problem, code: "W278" }
      : { problem: `${found.problem}${body.at(marker).archiveFile === undefined ? "; put it back by hand" : ""}` };
    return [];
  });
  const lines: string[] = [];
  const origins: BodyLineOrigin[] = [];
  for (const { text, at, frame } of swappedLines(body.lines, swaps)) {
    lines.push(text);
    origins.push(frame ? { line: frame.line + 3 + at, archiveFile: archive!.name!, moved: true } : body.at(at));
  }
  return { lines, origins, sources: swaps.map(({ marker, frame }) => ({ pointer: body.at(marker), frameLine: frame.line })), ...(incomplete ? { incomplete } : {}) };
}

type EvidencePlace = { line: number } | { payloadLine: number };
type ArchivedEvidence = EvidencePlace & (
  | { file: string; sha256: string; lines: number; bytes: number }
  | { file?: string; sha256: string; problem: string });

/**
 * `show --json`'s `archivedEvidence` (§7): one entry per evidence pointer of
 * the body, in order, naming its frame without inlining it. `line` is the
 * marker's ledger line, `payloadLine` its archive-file line when the body is
 * itself a frame. A pointer whose frame cannot be found keeps its 16-hex sha
 * prefix and says why.
 */
export function archivedEvidence(body: BodySource, archive: ArchiveRead | undefined): ArchivedEvidence[] {
  const { id } = body;
  const unusable = unusableArchive(archive)?.problem;
  const named = archive?.name ? { file: archive.name } : {};
  return evidencePointers(body.lines, id).map(({ marker, claim: { sha16 } }): ArchivedEvidence => {
    const { line, archiveFile } = body.at(marker);
    const place: EvidencePlace = archiveFile === undefined ? { line } : { payloadLine: line };
    if (unusable) return { ...named, sha256: sha16, ...place, problem: unusable };
    const found = findFrame(archive!.parsed!, "evidence", id, sha16);
    if ("missing" in found) return { ...named, sha256: sha16, ...place, problem: `no evidence frame for #${id} with sha256 ${sha16}` };
    if ("ambiguous" in found) return { ...named, sha256: sha16, ...place, problem: `sha256 ${sha16} matches ${found.ambiguous.length} evidence frames for #${id}` };
    const { payload, sha256 } = found.frame;
    return { file: archive!.name!, sha256, lines: payload.length, bytes: Buffer.byteLength(payload.join("\n")), ...place };
  });
}
