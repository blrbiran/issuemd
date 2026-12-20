import { findFrame, type ArchiveRead, type ParsedArchive } from "./archive-file.js";
import { anySpelling, escapeRegExp, ledgerVocabulary, qualified, type Vocabulary } from "./vocabulary.js";
import type { Loaded } from "./edit-plan.js";
import { appendixContentRefusal, contentHidden, sectionName, archiveInventory, bodyBlocks, KEPT_BODY_END, KEPT_BODY_VERSION_V3, locateArchivePayload, lostRecordLines, namedHiddenHeadings, POINTER_LABEL_LINE, renderHiddenStructure, unhideStep, type HidingBlock, type parseLedger } from "./ledger.js";
import { idText, parseId } from "./issue-id.js";
import { endsInFence } from "./scan.js";
import { noteProjection } from "./ledger-facts.js";
import { fenceFor, readFencedPayload, validDate } from "./frame-grammar.js";

/**
 * `supersedes` (round 40 §6, dogfood #264): the earlier key of the same id this
 * note corrects, as written in the marker. `supersedesInvalid` marks a relation
 * that is a W273 problem (other id, missing or later key, a key superseded more
 * than once): readers must not present it as a link.
 */
export type CloseNote = {
  id: string; key: string; date: string; line: number; lines: string[]; start: number; end: number;
  supersedes?: string; supersedesInvalid?: true;
  /**
   * Round 40 §4: the frame lives in the archive file. `line`, `start` and
   * `end` are then the ledger line of its pointer marker, and `lines` the
   * payload read back from the frame.
   */
  archived?: true;
};

/**
 * A moved note's pointer marker in 附录 (round 40 §4, §11 S2):
 * `<!-- issuemd:archived kind=close-note key=ID.N sha256=<16 hex> -->`, one
 * per moved frame, under one `**外移记录**：…` label line per id.
 */
type CloseNotePointer = { id: string; key: string; sha16: string; line: number; labelled: boolean };
/** A pointer whose frame could not be read back (missing file or frame, or a frame that is not that note). */
type UnreadableNote = { id: string; key: string; line: number; reason: string };
export type Problem = { line: number; id?: string; message: string };

const heading = anySpelling((v) => new RegExp(String.raw`^### ${escapeRegExp(v.closeNote)} #([1-9]\d*[a-z]?)${escapeRegExp(v.open)}(\d{4}-\d{2}-\d{2})${escapeRegExp(v.close)}$`));
/**
 * Any heading that starts like a close note (a damaged frame). zh keeps its
 * idiosyncratic word with a loose tail; English needs the `#ID` form, since
 * the words alone are ordinary prose (round 10 review I5).
 */
const headingSignature = anySpelling((v) => new RegExp(String.raw`^[ \t]*(?:>[ \t]*)*#{1,6}[ \t]*${escapeRegExp(v.closeNote)}${v.lang === "zh" ? String.raw`(?=[ \t#（(]|$)` : String.raw`(?=[ \t]+#[1-9])`}`));
const ownerAfterHeading = /^[ \t]*#(\d+[a-z]?)(?![\w-])/;
// `supersedes=ID.N` is optional and sits between key and lines (round 40 §6).
const marker = /^<!-- issuemd:close-note:v1 key=([1-9]\d*[a-z]?)\.([1-9]\d*)(?: supersedes=([1-9]\d*[a-z]?\.[1-9]\d*))? lines=([1-9]\d*) -->$/;
const markerSignature = /^[ \t]*(?:>[ \t]*)*<!--[ \t]*issuemd:close-note(?=[:\s]|$)/;
const endMarker = "<!-- issuemd:close-note:end -->";
const notePointer = /^<!-- issuemd:archived kind=close-note key=([1-9]\d*[a-z]?)\.([1-9]\d*) sha256=([0-9a-f]{16}) -->$/;

/** Parse one close-note pointer marker line (round 40 §4). */
export function parseCloseNotePointer(text: string): { id: string; key: string; sha16: string } | undefined {
  const match = notePointer.exec(text);
  if (!match) return undefined;
  const id = owner(match[1]);
  if (id !== match[1] || !Number.isSafeInteger(Number(match[2]))) return undefined;
  return { id, key: `${id}.${match[2]}`, sha16: match[3]! };
}

/** The visible label of one id's pointer block: `count` frames moved. */
export function closeNotePointerLabel(id: string, count: number, vocabulary: Vocabulary): string {
  return `**${vocabulary.pointer}**${vocabulary.colon}${vocabulary.colon === ":" ? " " : ""}${vocabulary.closeNotesMoved(count, id)}`;
}

/** One pointer marker line. */
export function closeNotePointerLine(key: string, sha16: string): string {
  return `<!-- issuemd:archived kind=close-note key=${key} sha256=${sha16} -->`;
}

function owner(value: string | undefined): string | undefined {
  const parsed = value == null ? undefined : parseId(value);
  return parsed && idText(parsed);
}

function hasPayload(lines: string[]): boolean {
  return lines.some((line) => line.trim() !== "") && lines.every((line) => !/[\r\n]/.test(line));
}

export function serializeCloseNote(id: string, date: string, sequence: number, lines: string[], supersedes: string | undefined, vocabulary: Vocabulary): string[] {
  if (owner(id) !== id || !validDate(date) || !Number.isSafeInteger(sequence) || sequence < 1 || !hasPayload(lines)) {
    throw new Error("Invalid close note identifier, date, sequence, or payload");
  }
  const earlier = supersedes == null ? undefined : /^([1-9]\d*[a-z]?)\.([1-9]\d*)$/.exec(supersedes);
  if (supersedes != null && (!earlier || earlier[1] !== id || Number(earlier[2]) >= sequence)) {
    throw new Error("A close note can only supersede an earlier note of the same id");
  }
  const fence = fenceFor(lines);
  return [
    `### ${qualified(vocabulary, `${vocabulary.closeNote} #${id}`, date)}`,
    `<!-- issuemd:close-note:v1 key=${id}.${sequence}${supersedes == null ? "" : ` supersedes=${supersedes}`} lines=${lines.length} -->`,
    fence, ...lines, fence, endMarker,
  ];
}

const readFrame = (lines: readonly string[], line: number, count: number) => readFencedPayload(lines, line, count, endMarker, hasPayload);

export type CloseNoteInventory = {
  /** Frames in the ledger. */
  notes: CloseNote[];
  problems: Problem[];
  reservedIds: string[];
  /** Pointer markers of moved frames in 附录 (round 40 §4), in file order. */
  pointers: CloseNotePointer[];
  /** With `archive`: the moved notes read back through their pointers. */
  archived: CloseNote[];
  /** With `archive`: pointers whose frame could not be read back. */
  unreadable: UnreadableNote[];
  /**
   * Round 41 E3: moved notes whose archive file was lost (`sync
   * --archive-lost` lines in 附录). Their keys stay taken: never handed out
   * again, and they count for `supersedes` and W283 like a pointer.
   */
  lost: { id: string; key: string; line: number }[];
  /**
   * The last line of each kept-body archive whose payload end cannot be
   * proved (a legacy archive without its end marker, or none at all): what
   * follows may still be its payload, so it bounds nothing (round 16).
   */
  uncertainEnds: number[];
};

/**
 * Every close note of the ledger. Without `archive` this is ledger-only (the
 * write gates): moved notes are known by their pointers, whose keys stay
 * reserved and count for `supersedes`. With `archiveFile` (the archive file's
 * frames, for reads), each pointer is read back into `archived`.
 */
/**
 * One ledger-only inventory per parsed ledger (round 45): `check`,
 * `strayAppendixRuns`, `appendixIntroEnd`, search and the write gates ask for
 * the same answer many times over the same parse. Keyed by the ledger's
 * `lines` array, which no caller mutates and every derived view shares; a
 * ledger whose lines were replaced is inventoried again.
 *
 * Only the ledger-only inventory is cached. The archive-enriched inventory
 * writes `supersedesInvalid` onto note objects, so it is always built fresh
 * and must not leak archive-dependent state into a later ledger-only read.
 */
const noteInventories = new WeakMap<readonly string[], CloseNoteInventory>();

/** A frame source for moved notes: identity lookup plus on-demand payload. */
export type NoteFrameSource = {
  find(kind: string, key: string, shaPrefix: string): { frame: { payload: readonly string[] } } | { missing: true } | { ambiguous: unknown[] };
};

/**
 * The index-backed close-note source attached to a resolver (round 61). Kept
 * in this leaf module so `ledger-read` can ask for it without importing
 * `archive-body` (which would close a runtime dependency cycle through
 * compaction and drop).
 */
const noteSources = new WeakMap<object, () => NoteFrameSource | undefined>();

export function attachNoteSource(resolver: object, source: () => NoteFrameSource | undefined): void {
  noteSources.set(resolver, source);
}

export function noteSourceOf(resolver: object | undefined): NoteFrameSource | undefined {
  return resolver ? noteSources.get(resolver)?.() : undefined;
}

export function inventoryCloseNotes(ledger: ReturnType<typeof parseLedger>, archiveFile?: Pick<ParsedArchive, "frames"> | NoteFrameSource): CloseNoteInventory {
  if (archiveFile) return computeCloseNotes(ledger, archiveFile);
  const cached = noteInventories.get(ledger.lines);
  if (cached) return cached;
  noteProjection("closeNoteInventory");
  const inventory = computeCloseNotes(ledger, undefined);
  noteInventories.set(ledger.lines, inventory);
  return inventory;
}

function noteSource(archiveFile: Pick<ParsedArchive, "frames"> | NoteFrameSource): NoteFrameSource {
  return "find" in archiveFile ? archiveFile : { find: (kind, key, shaPrefix) => findFrame(archiveFile, kind, key, shaPrefix) };
}

function computeCloseNotes(ledger: ReturnType<typeof parseLedger>, archiveFile?: Pick<ParsedArchive, "frames"> | NoteFrameSource): CloseNoteInventory {
  const { lines } = ledger;
  const { archives, appendices, masks } = archiveInventory(ledger);
  const hidden = (line: number) => contentHidden(masks, line - 1);
  // Its heading under a comment or raw HTML (not a code fence: that quotes
  // it), and no line of it visible.
  const wholeFrameHidden = (from: number, to: number) => {
    if (masks.fenced[from - 1]) return false;
    for (let line = from; line <= to; line++) if (!hidden(line)) return false;
    return true;
  };
  // A frame printed inside a *body* code fence is an example the issue quotes
  // (dogfood #187); it cannot change the appendix. Comments and raw HTML stay
  // hidden history, and an appendix fence still claims lines. Only the body
  // fence is exempt, and only while the whole frame sits inside it.
  // Only a body whose fences all close inside it can quote a frame: an
  // unclosed body fence can swallow ## 附录 itself, and a real damaged frame
  // behind it must not pass as a quoted example (round 36 review).
  const inAppendix = (line: number) => appendices.some(({ line_start, line_end }) => line > line_start && line <= line_end);
  let bodies: ReturnType<typeof bodyBlocks> | undefined;
  const closesInside = new Map<number, boolean>();
  const bodyFenceExample = (line: number): boolean => {
    if (!appendices.length || !masks.fenced[line - 1] || inAppendix(line)) return false;
    // Same body-local scan as before, but only when there is a signed-looking
    // example to classify. Never inherit the whole document's fence state.
    bodies ??= bodyBlocks(ledger);
    return bodies.some(({ line: start, end }) => {
      if (line <= start || line > end) return false;
      let closed = closesInside.get(start);
      if (closed === undefined) {
        closed = !endsInFence(lines.slice(start, end), true);
        closesInside.set(start, closed);
      }
      return closed;
    });
  };
  const payloads: { start: number; end: number }[] = [];
  const disputedPayloads: { start: number; end: number }[] = [];
  const uncertainAfter = new Set<number>();
  for (const { section, appendix } of archives) {
    const previous = payloads.at(-1);
    if (previous && section.line_start <= previous.end) continue;
    // A literal H3 can curtail the Markdown section of a counted v3 archive.
    // Reuse its count/visibility proof up to the enclosing appendix boundary.
    const counted = lines[section.line_start]?.trim() === KEPT_BODY_VERSION_V3;
    const bounds = counted ? { ...section, line_end: appendix.line_end } : section;
    const { range } = locateArchivePayload(ledger, bounds, masks);
    const legacyEndIsUncertain = range?.version === "legacy" && (
      lines[range.framingEnd - 1]?.trim() !== KEPT_BODY_END ||
      lines.slice(range.start - 1, range.framingEnd - 1).some((text, index) =>
        text.trim() === KEPT_BODY_END && !hidden(range.start + index))
    );
    // The archive reader permits a v3 tail inside an HTML comment. Extending
    // past an H3 to suppress potential note signatures needs a visible frame.
    if (range?.version === "v3" && range.framingEnd > section.line_end &&
        (hidden(range.framingEnd - 1) || hidden(range.framingEnd))) {
      disputedPayloads.push({ start: range.start, end: range.framingEnd });
      continue;
    }
    if (!range || legacyEndIsUncertain) {
      uncertainAfter.add(section.line_end + 1);
      continue;
    }
    payloads.push({ start: range.start, end: range.end });
  }

  const notes: CloseNote[] = [];
  const problems: Problem[] = [];
  const reserved = new Set<string>();
  const keyLines = new Map<string, Set<number>>();
  const problem = (line: number, ids: Set<string>, message: string) => {
    if (ids.size === 0) problems.push({ line, message });
    for (const id of ids) problems.push({ line, id, message });
  };

  let archive = 0;
  for (let line = 1; line <= lines.length; line++) {
    while (payloads[archive] && line > payloads[archive]!.end) archive++;
    const text = lines[line - 1]!;
    // Any note-shaped line inside an issue body's code fence is quoted text:
    // real frames live in 附录, which bodyFenceExample excludes. A heading
    // with no marker is the most common quote of a damaged frame, and the
    // body that reports such damage must be writable (dogfood #206).
    const headSignature = headingSignature.exec(text);
    const markerText = headSignature ? lines[line] ?? "" : text;
    const hasMarker = markerSignature.test(markerText);
    if ((!headSignature && !hasMarker) || bodyFenceExample(line)) continue;
    // A nested archive cannot settle ownership inside a disputed outer range.
    const disputed = disputedPayloads.some(({ start, end }) => line >= start && line <= end);
    const payload = payloads[archive];
    if (!disputed && payload && line >= payload.start) continue;

    const ids = new Set<string>();
    const titleId = headSignature && owner(ownerAfterHeading.exec(text.slice(headSignature[0].length))?.[1]);
    if (titleId) ids.add(titleId);
    if (hasMarker) {
      const commentEnd = markerText.indexOf("-->");
      const comment = commentEnd === -1 ? markerText : markerText.slice(0, commentEnd);
      for (const match of comment.matchAll(/(?:^|[ \t])key[ \t]*=[ \t]*(\d+[a-z]?)(?![\w-])(?:\.(\d*))?/g)) {
        const id = owner(match[1]);
        if (!id) continue;
        ids.add(id);
        const sequence = Number(match[2]);
        if (!Number.isSafeInteger(sequence) || sequence < 1) continue;
        const key = `${id}.${sequence}`;
        const claims = keyLines.get(key) ?? new Set<number>();
        claims.add(line);
        keyLines.set(key, claims);
      }
    }
    for (const id of ids) reserved.add(id);

    const head = heading.exec(text);
    const meta = headSignature && marker.exec(markerText);
    const frame = meta ? readFrame(lines, line, Number(meta[4])) : undefined;
    // With exposed metadata the tilde opener starts outside any prior literal
    // block. Check that the Markdown scan covers both delimiters and the payload.
    const frameIsFenced = frame && !hidden(line) && !hidden(line + 1) && !hidden(frame.end) &&
      masks.fenced[line + 1] && masks.fenced[frame.end - 2] &&
      frame.payload.every((_, index) => masks.fenced[line + 2 + index]);
    const appendix = appendices.find((section) => line > section.line_start && line <= section.line_end);
    if (disputed) {
      problem(line, ids, "Close note signature has an ambiguous v3 archive boundary");
    } else if (!head || !meta || !frame || owner(head[1]) !== head[1] || head[1] !== meta[1] ||
        !validDate(head[2]!) || !Number.isSafeInteger(Number(meta[2]))) {
      problem(line, ids, "Malformed or truncated close note frame");
    } else if (!frameIsFenced) {
      problem(line, ids, "Close note frame is hidden or has an unproven literal fence");
    } else if (!appendix || frame.end > appendix.line_end || uncertainAfter.has(line)) {
      // Under any structural 附录: how many there are is the write gate's
      // question (W266), never this frame's (round 14 §2.1).
      problem(line, ids, "Close note frame has no unambiguous appendix boundary");
    } else {
      notes.push({ id: head[1]!, key: `${head[1]}.${meta[2]}`, date: head[2]!, line, start: line, end: frame.end, lines: frame.payload, ...(meta[3] ? { supersedes: meta[3] } : {}) });
    }
    // Skip only a proven literal payload, or the already classified adjacent marker.
    // A whole frame a comment or raw HTML block hides is one problem, at its
    // heading (W262/W292 name it); its end marker is not a second (round 14
    // §2.3). Only a whole hidden frame: a count never swallows a visible
    // frame or a quoted one.
    if (frameIsFenced || (frame && wholeFrameHidden(line, frame.end))) line = frame!.end;
    else if (headSignature && hasMarker) line++;
  }

  // Pointer markers of moved frames (round 40 §4): visible 附录 lines outside
  // any kept-body payload or note frame. The label line sits above the first
  // marker of a block; the others follow it directly.
  const pointers: CloseNotePointer[] = [];
  if (lines.some((text) => text.startsWith("<!-- issuemd:archived kind=close-note "))) {
    const inFrame = (line: number) => notes.some((note) => line >= note.start && line <= note.end);
    for (const { line_start, line_end } of appendices) {
      for (let line = line_start + 1; line <= line_end; line++) {
        const pointer = parseCloseNotePointer(lines[line - 1]!);
        if (!pointer || hidden(line) || inFrame(line) || payloads.some(({ start, end }) => line >= start && line <= end)) continue;
        const above = lines[line - 2] ?? "";
        const labelled = POINTER_LABEL_LINE.test(above) || (pointers.at(-1)?.line === line - 1 && pointers.at(-1)!.labelled);
        pointers.push({ ...pointer, line, labelled });
        reserved.add(pointer.id);
        const claims = keyLines.get(pointer.key) ?? new Set<number>();
        claims.add(line);
        keyLines.set(pointer.key, claims);
      }
    }
  }

  const lost: { id: string; key: string; line: number }[] = [];
  for (const record of lostRecordLines(ledger)) {
    const match = record.kind === "close-note" ? /^([1-9]\d*[a-z]?)\.([1-9]\d*)$/.exec(record.key) : null;
    if (!match || !inAppendix(record.line) || payloads.some(({ start, end }) => record.line >= start && record.line <= end)) continue;
    const id = owner(match[1]);
    if (id !== match[1] || !Number.isSafeInteger(Number(match[2]))) continue;
    lost.push({ id, key: record.key, line: record.line });
    reserved.add(id);
  }

  const duplicateKeys = new Set<string>();
  for (const [key, claims] of keyLines) {
    if (claims.size < 2) continue;
    duplicateKeys.add(key);
    const id = key.split(".")[0]!;
    for (const line of claims) problems.push({ line, id, message: `Duplicate close note key ${key}` });
  }
  const kept = notes.filter((note) => !duplicateKeys.has(note.key));
  const archived: CloseNote[] = [];
  const unreadable: UnreadableNote[] = [];
  if (archiveFile) {
    for (const pointer of pointers) {
      if (duplicateKeys.has(pointer.key)) continue;
      // Like an evidence marker, a pointer without its label line is not read (W278).
      const read = pointer.labelled ? readMovedNote(noteSource(archiveFile), pointer) : { reason: `the pointer block has no **${ledgerVocabulary(ledger.lines).pointer}** label line` };
      if ("reason" in read) unreadable.push({ id: pointer.id, key: pointer.key, line: pointer.line, reason: read.reason });
      else archived.push(read.note);
    }
  }
  // A correction must point at an earlier, existing note of its own id, and
  // each note is superseded at most once (round 40 §6/§12 R8). The frame is
  // readable either way; the relation is what is ambiguous, so W273. A moved
  // note exists by its pointer, read back or not.
  const keys = new Set([...kept.map((note) => note.key), ...pointers.filter((pointer) => !duplicateKeys.has(pointer.key)).map((pointer) => pointer.key), ...lost.map((record) => record.key)]);
  const supersededBy = new Map<string, CloseNote[]>();
  for (const note of [...archived, ...kept]) {
    const target = note.supersedes;
    if (target == null) continue;
    const [targetId, targetSequence] = target.split(".");
    const at = (message: string) => {
      note.supersedesInvalid = true;
      problems.push({ line: note.line, id: note.id, message: `Close note ${note.key} supersedes ${target}, ${message}` });
    };
    if (targetId !== note.id) at("which belongs to another issue");
    else if (!keys.has(target)) at("which does not exist");
    else if (Number(targetSequence) >= Number(note.key.split(".").at(-1))) at("which is not an earlier note");
    else supersededBy.set(target, [...supersededBy.get(target) ?? [], note]);
  }
  for (const [target, by] of supersededBy) {
    if (by.length < 2) continue;
    for (const note of by) {
      note.supersedesInvalid = true;
      problems.push({ line: note.line, id: note.id, message: `Close note ${target} is superseded by more than one note (${by.map((entry) => entry.key).join(", ")})` });
    }
  }
  return {
    notes: kept,
    problems: problems.sort((a, b) => a.line - b.line),
    reservedIds: [...reserved],
    pointers,
    archived,
    unreadable,
    lost,
    uncertainEnds: [...uncertainAfter].map((line) => line - 1),
  };
}

/**
 * Read one moved note back: the frame `(close-note, key, sha16)` holds the
 * original frame lines verbatim (heading, marker, fence, payload, fence, end
 * marker), so it parses exactly as it did in 附录.
 */
function readMovedNote(archive: NoteFrameSource, pointer: CloseNotePointer): { note: CloseNote } | { reason: string } {
  const found = archive.find("close-note", pointer.key, pointer.sha16);
  if ("missing" in found) return { reason: `no close-note frame for ${pointer.key} with sha256 ${pointer.sha16}` };
  if ("ambiguous" in found) return { reason: `sha256 ${pointer.sha16} matches ${found.ambiguous.length} close-note frames for ${pointer.key}` };
  const parsed = parseMovedNotePayload(pointer.key, found.frame.payload);
  if (!parsed) return { reason: `the close-note frame for ${pointer.key} is not a close note frame for that key` };
  const { line } = pointer;
  const { id, key, date, lines, supersedes } = parsed;
  return { note: { id, key, date, line, start: line, end: line, lines, archived: true, ...(supersedes ? { supersedes } : {}) } };
}

export function parseMovedNotePayload(key: string, payload: readonly string[]) {
  const head = heading.exec(payload[0] ?? "");
  const meta = marker.exec(payload[1] ?? "");
  const frame = head && meta ? readFrame(payload, 1, Number(meta[4])) : undefined;
  if (!head || !meta || !frame || frame.end !== payload.length || owner(head[1]) !== head[1] || head[1] !== meta[1] ||
      `${meta[1]}.${meta[2]}` !== key || !validDate(head[2]!)) return undefined;
  return { id: head[1]!, key, date: head[2]!, lines: frame.payload, ...(meta[3] ? { supersedes: meta[3] } : {}) };
}

/**
 * One id's whole note history, for the next key and for `--supersedes`: the
 * ledger's frames plus the moved ones read back (round 40 §4, §11 S2). A
 * pointer whose frame cannot be read still holds its key (an empty stub), so
 * a key is never handed out twice. (Round 73: moved from close-workflow.ts;
 * write planners reach it through `snap.archive().noteHistory`.)
 */
export function noteHistory(loaded: Loaded, ledger: ReturnType<typeof parseLedger>, inventory: ReturnType<typeof inventoryCloseNotes>, idText: string, readArchive: (path: string) => ArchiveRead): CloseNote[] {
  const own = inventory.notes.filter((note) => note.id === idText);
  if (!inventory.pointers.some((pointer) => pointer.id === idText)) return own;
  const read = loaded.path ? readArchive(loaded.path) : undefined;
  const full = inventoryCloseNotes(ledger, read?.parsed && !read.problem ? read.parsed : { frames: [] });
  const stubs: CloseNote[] = full.unreadable.filter((note) => note.id === idText)
    .map(({ id, key, line }) => ({ id, key, date: "", line, start: line, end: line, lines: [], archived: true }));
  return [...full.archived.filter((note) => note.id === idText), ...stubs, ...own];
}

/** W273's repair hint, in the ledger's words (round 11 §4): what a write may still do, and the usual cause. */
export function damagedHistoryHint(ledger: ReturnType<typeof parseLedger>): string {
  const words = ledgerVocabulary(ledger.lines);
  return `The history above is already damaged (W273). A write may add a block before it, or append one at the end of ${sectionName(ledger, "appendix")}, ` +
    `but not change, move or delete bytes at or after it. Repair it by hand first: a hand-written \`### ${words.closeNote} #N\` ` +
    `heading without its \`<!-- issuemd:close-note:v1 … -->\` frame is the usual cause — rename it (for example \`### ${words.review} #N\`) ` +
    "or remove it, then";
}

/**
 * Where damaged close-note history begins (dogfood #202; round 15 §2.3; round
 * 16 §6): the first non-blank line after the last intact boundary before the
 * first problem. From there to EOF no write may change a byte; a block may be
 * added in the blank lines above it (a new note or record pointer at the top
 * of 附录, or the frame that ended on the boundary moving out, expunged
 * or not). Boundaries are the appendix heading and the end of a valid note
 * frame or archive that does not contain the problem (an archive whose end
 * cannot be proved might); one inside a fence/comment/raw HTML, or inside a
 * frame that reaches the problem, is skipped. Undefined when
 * the history is intact, or when the first problem lies outside every
 * appendix (nothing then bounds what it may claim). The write gate and
 * `sync --fix-hashes` read the same answer.
 */
export function damagedHistoryStart(ledger: ReturnType<typeof parseLedger>, inventory: Pick<CloseNoteInventory, "notes" | "problems" | "uncertainEnds">): number | undefined {
  const first = inventory.problems[0]?.line;
  if (first === undefined) return undefined;
  const { appendices, archives, masks } = archiveInventory(ledger);
  const appendix = appendices.find((section) => first > section.line_start && first <= section.line_end);
  if (!appendix) return undefined;
  const masked = (line: number) => contentHidden(masks, line - 1);
  const containers = [
    ...inventory.notes.map((note) => [note.start, note.end] as const),
    ...archives.map(({ section }) => [section.line_start, section.line_end] as const),
  ];
  const uncertain = new Set(inventory.uncertainEnds);
  const candidates = [appendix.line_start, ...containers.map(([, end]) => end)]
    .filter((line) => line >= appendix.line_start && line < first && !uncertain.has(line))
    .sort((a, b) => b - a);
  let start = candidates.find((line) => (line === appendix.line_start || !masked(line)) &&
    !containers.some(([from, to]) => from <= line && to > line)) ?? appendix.line_start;
  // The problem's own line is non-blank, so this stops at or before it.
  do start++; while (ledger.lines[start - 1]!.trim() === "");
  return start;
}

/**
 * Why a write cannot go past a close-note problem (round 14 §2.3), the one
 * wording: a frame W262/W292 name is hidden, so the step is to unhide it;
 * anything else is damage W273 reports.
 */
export function closeNoteProblemText(ledger: ReturnType<typeof parseLedger>, problem: Problem): string {
  const { line } = problem;
  const block = hidingBlock(ledger, line);
  if (block) {
    return `${ledger.lines[line - 1]!.trim()} at L${line} is hidden from rendering: ${unhideStep(archiveInventory(ledger).masks, block, `L${line}`)}, then retry`;
  }
  return `W273 at L${line}${problem.id ? ` (#${problem.id})` : ""}: close note history is damaged (${problem.message}); repair it first (see 'issuemd check')`;
}

/**
 * Why a writer of close-note history cannot write it (round 15 §2.2): the
 * first problem that is unowned or `inScope`, whose history the write cannot
 * read. Where a write lands is not predicted here: the write gate judges the
 * bytes it writes against the damaged region (round 16, `damagedRegionChange`).
 * While the appendix is ambiguous, the gate's sentence instead (structure
 * before content). Undefined when the write may go on.
 */
export function closeNoteHistoryRefusal(
  ledger: ReturnType<typeof parseLedger>, inventory: CloseNoteInventory, inScope: (id: string) => boolean,
): string | undefined {
  const problem = inventory.problems.find(({ id }) => id === undefined || inScope(id));
  return problem && appendixContentRefusal(ledger, closeNoteProblemText(ledger, problem));
}

/**
 * What `check` calls a close-note problem (round 16 §2.5): a frame whose
 * heading W262/W292 name is theirs, at the line of the comment or raw HTML
 * block that hides it; anything else is W273 at the problem's line.
 */
export function closeNoteProblemName(ledger: ReturnType<typeof parseLedger>, { line }: Problem): { code: "W273" | "W262" | "W292"; line: number } {
  const block = hidingBlock(ledger, line);
  return block ? { code: block.kind === "raw" ? "W292" : "W262", line: block.at + 1 } : { code: "W273", line };
}

/** The comment or raw HTML block hiding a heading W262/W292 name (round 14 §2.3), if it is one. */
function hidingBlock(ledger: ReturnType<typeof parseLedger>, line: number): HidingBlock | undefined {
  if (!namedHiddenHeadings(ledger).has(line)) return undefined;
  return renderHiddenStructure(ledger.lines, ledger.sections, archiveInventory(ledger).masks).by.get(line)!;
}
