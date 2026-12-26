/**
 * Closed-issue records (#385, 2026-12-18): a closed issue's appendix pointer
 * block, collapsed into one archive frame of kind `record` whose payload is
 * those pointer lines; the closed row's criteria cell carries the one pointer
 * to it. Two inverse transformations keep every other rule in one place:
 *
 * - `collapseRecord` turns an id's legacy appendix form (inline close notes,
 *   a criteria items record, body/criteria/close-note pointers and their
 *   labels) into frames, a record frame and the row pointer, reusing the
 *   existing movers (`planCloseNoteArchive`, `planCriteriaMove`). Long
 *   criteria then stay in their frame only, and the cell says how many there
 *   are (round 33).
 * - `expandRecords` puts the member pointers (with the standard labels) back
 *   into 附录, the whole criteria back into the cell, and drops the row
 *   pointer, so readers, reopen, corrections and close-note numbering run
 *   their legacy logic unchanged. It only edits the
 *   ledger text; it never writes the archive.
 *
 * Legacy code never sees a record pointer: callers expand before handing a
 * ledger to it.
 */
import { ledgerVocabulary, type Vocabulary, sectionHeading } from "./vocabulary.js";
import { closeNotePointerLabel } from "./close-notes.js";
import { findFrame, indexFrameLookup, payloadSha, type ArchiveRead, type Frame, type FrameInput } from "./archive-file.js";
import { closeNoteMoveProblem, planCloseNoteArchive } from "./compaction.js";
import { closeNoteHistoryRefusal, inventoryCloseNotes } from "./close-notes.js";
import { archivedCriteriaPointers, criteriaCellFingerprint, hasLostSuffix, hasMovedSuffix, inventoryCriteriaItemsRecords } from "./criteria-items-record.js";
import { closedCriteriaItems, closedCriteriaSource, criteriaFramePayload, planCriteriaMove, type ClosedCriteriaSource } from "./criteria-source.js";
import { removeAppendixBlock } from "./blank-lines.js";
import { idText } from "./issue-id.js";
import { insertLines, rawCellAt, removeLines, replaceRawCell } from "./ledger-edit.js";
import { compactExportMarkers, legacyExports } from "./legacy-exports.js";
import type { Section } from "./sections.js";
import { AMBIGUOUS_APPENDIX_SEE, APPENDIX_AUTO, AppendixRefusal, archiveInventory, archiveMasks, archivedPointers, lostRecordLines, parseLedger, sectionName, writableAppendix, type LedgerRow } from "./ledger.js";
import { memberOrder, noteSequence, parseRecordPayload, serializeRecordPayload, type FrameLookup, type RecordMember } from "./frame-dependencies.js";
import { archivedPointerLine, closeNotePointerLine, recordPointerText, withRecordPointer } from "./record-pointer.js";
import { appendixTopAnchor } from "./stray-appendix.js";

type Ledger = ReturnType<typeof parseLedger>;

/** Separate the record from its attachments: a readable list need not be complete. */
export function resolveRecordFrames<F>(id: string, sha16: string, find: FrameLookup<F>, load: (frame: F) => readonly string[] | undefined) {
  const record = find("record", id, sha16);
  if (!("frame" in record)) return record;
  const payload = load(record.frame);
  const members = payload ? parseRecordPayload(payload, id) : { problem: "its payload cannot be read" };
  if ("problem" in members) return members;
  const unresolved: { member: RecordMember; count: number }[] = [];
  for (const member of members) {
    const frame = find(member.kind, member.key, member.sha16);
    if (!("frame" in frame)) unresolved.push({ member, count: "ambiguous" in frame ? frame.ambiguous : 0 });
  }
  return { members, unresolved };
}

/** The legacy appendix lines the members stand for: body/criteria pointers and one labelled close-note block. */
export function memberLines(id: string, members: readonly RecordMember[], vocabulary: Vocabulary): { pointers: RecordMember[]; noteBlock: string[] } {
  const notes = members.filter(({ kind }) => kind === "close-note").sort(memberOrder);
  return {
    pointers: members.filter(({ kind }) => kind !== "close-note"),
    noteBlock: notes.length === 0 ? [] : [closeNotePointerLabel(id, notes.length, vocabulary), ...notes.map(({ key, sha16 }) => closeNotePointerLine(key, sha16))],
  };
}

/** A record belongs to a closed row of exactly one id (ranges and shared rows keep the legacy form). */
export const singleRecordRow = (row: Pick<LedgerRow, "ids">) => row.ids.length === 1 && row.ids[0]!.start === row.ids[0]!.end;


// ---- collapse and expand --------------------------------------------------

/** The closed table's criteria column (canonical layout; the same index the criteria movers use). */
const CRITERIA_CELL = 4;

/** Criteria up to this many bytes (some 40 汉字) read at a glance, and moving them would save next to nothing. */
const WHOLE_CELL_BYTES = 120;

/** Whether a closed row's cell is acceptance criteria that belong in the archive file only. A closing reason never is: it is what the row is there to say. */
export const holdsLongCriteria = (statuses: Ledger["statuses"], row: Pick<LedgerRow, "status" | "criteria">) =>
  statuses.state !== "malformed" && row.status === statuses.defaults.fixed && Buffer.byteLength(row.criteria, "utf8") > WHOLE_CELL_BYTES &&
  !hasMovedSuffix(row.criteria) && !hasLostSuffix(row.criteria);

/** The bytes `compact --closed-records` can take out of the ledger's text: long criteria of closed rows, and old export records. */
export function closedRowSavings(ledger: Ledger): number {
  const size = (text: string) => Buffer.byteLength(text, "utf8");
  // A row whose issue has lost records is one the migration skips.
  const lost = new Set(lostRecordLines(ledger).map(({ key }) => key.split(".", 1)[0]!));
  return ledger.rows.closed.reduce((sum, row) => sum + (singleRecordRow(row) && !lost.has(idText(row.ids[0]!)) && holdsLongCriteria(ledger.statuses, row) ? size(row.criteria) : 0), 0) +
    (compactExportMarkers(ledger, ledger.lines) ? legacyExports(ledger).v2.reduce((sum, line) => sum + size(ledger.lines[line - 1]!), 0) : 0);
}

/** `line` with the text of its criteria cell replaced; the padding stays. */
const withCriteriaText = (line: string, text: string) =>
  replaceRawCell(line, CRITERIA_CELL, ((raw) => raw.slice(0, raw.length - raw.trimStart().length) + text + raw.slice(raw.trimEnd().length))(rawCellAt(line, CRITERIA_CELL, true)));

const parse = (lines: readonly string[]) => parseLedger(lines.join("\n"));

function closedRowOf(ledger: Ledger, id: string): LedgerRow | undefined {
  const rows = ledger.rows.closed.filter((row) => singleRecordRow(row) && idText(row.ids[0]!) === id);
  return rows.length === 1 ? rows[0] : undefined;
}

/** Set (or drop) the record pointer in a closed row's criteria cell, keeping every other byte of the row. */
export function setRowRecord(line: string, pointer: string | undefined): string {
  return replaceRawCell(line, CRITERIA_CELL, withRecordPointer(rawCellAt(line, CRITERIA_CELL, true), pointer));
}

/** Remove the 1-based inclusive line range; a blank on both sides collapses to one. */
export function removeBlock(lines: string[], start: number, end: number): string[] {
  const blankBefore = start > 1 && lines[start - 2]!.trim() === "";
  const blankAfter = end >= lines.length || lines[end]!.trim() === "";
  return removeLines(lines, blankBefore && blankAfter ? start - 1 : start, end - start + 1 + (blankBefore && blankAfter ? 1 : 0));
}

export type Collapsed = {
  lines: string[]; frames: FrameInput[]; members: RecordMember[];
  /** Set when the id's inline items record described an older cell (nothing read it) and was dropped. */
  staleCriteria?: true;
};

/**
 * Collapse closed `id`'s legacy appendix form into a record (spec §核心):
 * inline close notes and a criteria items record move into frames through
 * the existing movers; the id's body/criteria/close-note pointers and labels
 * leave 附录 for one `record` frame; the closed row carries its pointer. What
 * the id's criteria read as is compared before and after.
 * `skip` when the id cannot take a record (a shared row, damaged note
 * history, nothing to collapse); the caller keeps the legacy form.
 */
export function collapseRecord(
  source: readonly string[], id: string, date: string, verb: string, archive?: () => ArchiveRead | undefined, shown?: ShortCell,
): Collapsed | { skip: string } {
  let lines = [...source];
  let ledger = parse(lines);
  let row = closedRowOf(ledger, id);
  if (!row) return { skip: `#${id} has no closed row of its own` };
  if (row.record) return { skip: `#${id} already has a record` };
  const frames: FrameInput[] = [];
  const notes = inventoryCloseNotes(ledger);
  const damaged = closeNoteHistoryRefusal(ledger, notes, (owner) => owner === id);
  if (damaged) return { skip: damaged };
  if (notes.pointers.some((pointer) => pointer.id === id && !pointer.labelled)) return { skip: `#${id} has an unlabelled close-note pointer (W278)` };
  if (lostRecordLines(ledger).some((record) => record.key === id || record.key.startsWith(`${id}.`))) return { skip: `#${id} has lost archive records` };
  if (notes.notes.some((note) => note.id === id)) {
    const moved = planCloseNoteArchive(ledger, id, date, verb);
    if ("error" in moved) return { skip: firstLine(moved.error) };
    const problem = closeNoteMoveProblem(lines, moved.candidate, moved.frames);
    if (problem) return { skip: problem };
    lines = moved.candidate;
    frames.push(...moved.frames);
    ledger = parse(lines);
    // The row moved up when the notes sat above it.
    row = closedRowOf(ledger, id)!;
  }
  const items = inventoryCriteriaItemsRecords(ledger);
  const damagedItems = items.problems.find((problem) => problem.id === id);
  if (damagedItems) return { skip: `${damagedItems.message} at L${damagedItems.line} (E131)` };
  const record = items.records.find((candidate) => candidate.id === id);
  let staleCriteria: true | undefined;
  if (record) {
    // The frame such a cell promises is unreachable, so this may be the only copy of the items.
    if (hasMovedSuffix(row.criteria) && !archivedCriteriaPointers(ledger).has(id)) {
      return { skip: `#${id}'s criteria moved to the archive file but no criteria pointer leads there (W278), and the item record left in ${sectionName(ledger, "appendix")} may be the only copy` };
    }
    const reads = JSON.stringify(closedCriteriaItems(closedCriteriaSource(ledger, archive, id, row.criteria)));
    let after: ClosedCriteriaSource;
    // A moved, lost or rewritten cell is never read through this record. It
    // goes, as `close --criteria` drops it: filed in a frame it would shadow
    // the items the cell has now, or claim another cell's frame.
    if (archivedCriteriaPointers(ledger).has(id) || hasMovedSuffix(row.criteria) || hasLostSuffix(row.criteria) ||
        record.cell !== criteriaCellFingerprint(row.criteria)) {
      lines = removeAppendixBlock(ledger, record.start, record.end);
      staleCriteria = true;
      ledger = parse(lines);
      after = closedCriteriaSource(ledger, archive, id, row.criteria);
    } else {
      const moved = planCriteriaMove(ledger, id, row, record, date, archive);
      if ("error" in moved) return { skip: firstLine(moved.error) };
      lines = moved.candidate;
      if (!moved.claimed) frames.push(moved.frame);
      ledger = parse(lines);
      after = criteriaFramePayload(moved.frame.payload, id);
    }
    if (JSON.stringify(closedCriteriaItems(after)) !== reads) return { skip: `#${id}'s criteria would read differently` };
  }
  const dropped = staleCriteria ? { staleCriteria } : {};
  const own = archivedPointers(ledger).filter((pointer) => pointer.id === id);
  // Two pointers of a kind name one frame only when they are the same
  // pointer (Q4, #411): the copy goes with the original; others need a person.
  const conflict = pointerConflict(id, own, sectionName(ledger, "appendix"));
  if (conflict) return { skip: conflict };
  const notePointers = inventoryCloseNotes(ledger).pointers.filter((pointer) => pointer.id === id);
  const distinct = [...new Map(own.map((pointer) => [pointer.kind, pointer])).values()];
  let members: RecordMember[] = [
    ...distinct.map(({ kind, sha16 }) => ({ kind, key: id, sha16 }) as RecordMember),
    ...notePointers.map(({ key, sha16 }) => ({ kind: "close-note" as const, key, sha16 })),
  ];
  const criteriaFrame = (sha16: string) =>
    (frames.find(({ kind, payload }) => kind === "criteria" && payloadSha(payload).startsWith(sha16)) ?? frameOf(archive?.(), "criteria", id, sha16))?.payload;
  const shorten = (rowLine: number) => shortenRow(ledger, { ...row, line: rowLine }, members, criteriaFrame, shown);
  if (members.length === 0) {
    const at = closedRowOf(ledger, id)!.line;
    const short = shorten(at);
    if (!short) return { lines, frames, members, ...dropped };
    const next = [...lines];
    next[at - 1] = short.line;
    return { lines: next, frames: [...frames, ...recordFrames(id, date, short)], members: short.members, ...dropped };
  }
  const before = lines;
  const beforeLedger = ledger;
  // One pass on this parse: each body/criteria pointer line, and each labelled
  // close-note block (its label directly above its first pointer), removed
  // bottom-up so earlier line numbers hold; the row line shifts by what goes above it.
  const blocks: { start: number; end: number }[] = [];
  for (const { line } of [...notePointers].sort((a, b) => a.line - b.line)) {
    const last = blocks.at(-1);
    if (last && last.end === line - 1) last.end = line;
    else blocks.push({ start: line - 1, end: line });
  }
  const ranges = [...own.map(({ line }) => ({ start: line, end: line })), ...blocks];
  let rowLine = closedRowOf(ledger, id)!.line;
  for (const { start, end } of [...ranges].sort((a, b) => b.start - a.start)) {
    const length = lines.length;
    lines = removeBlock(lines, start, end);
    if (start < rowLine) rowLine -= length - lines.length;
  }
  lines[rowLine - 1] = setRowRecord(lines[rowLine - 1]!, recordPointer(id, members));
  const problem = collapseProblem(before, beforeLedger, lines, id, members);
  if (problem) return { skip: `the record round trip cannot be proved (${problem})` };
  // Last, on the row alone: the proof above compares every line in full.
  const short = shorten(closedRowOf(ledger, id)!.line);
  if (short) { lines[rowLine - 1] = short.line; members = short.members; }
  return { lines, frames: [...frames, ...recordFrames(id, date, { members, ...(short?.criteria ? { criteria: short.criteria } : {}) })], members, ...dropped };
}

const recordPointer = (id: string, members: readonly RecordMember[]) => recordPointerText(id, payloadSha(serializeRecordPayload(members)).slice(0, 16));

/** The frames a row's new record needs: its own criteria frame, when it got one, and the record. */
export const recordFrames = (id: string, date: string, { members, criteria }: Pick<ShortRow, "members" | "criteria">): FrameInput[] => [
  ...(criteria ? [{ kind: "criteria" as const, key: id, date, payload: criteria }] : []),
  { kind: "record", key: id, date, payload: serializeRecordPayload(members) },
];

/** What a cell showed before its record was expanded, and the source text it stood for. */
export type ShortCell = { cell: string; shown: string };
export type ShortRow = {
  line: string; members: RecordMember[];
  /** The payload of a new criteria frame. Without one the members, and so the record, are the ones given. */
  criteria?: string[];
};

/**
 * Round 33: closed `row` with its long criteria left to their archive frame,
 * the cell saying how many there are, and its pointer naming `members`.
 * Nothing but the row's own line is read or changed. The frame is the one
 * `members` name when it holds this very cell, else a new one with the cell
 * alone (one criterion needs no items record; a cell edited by hand is not
 * what the older frame holds). `shown`: the cell was short before this write,
 * and while it stands for the same text it gets the same bytes back, whatever
 * the status is now. Undefined when the cell stays as it is.
 */
export function shortenRow(ledger: Ledger, row: LedgerRow, members: readonly RecordMember[], criteriaFrame: (sha16: string) => readonly string[] | undefined, shown?: ShortCell): ShortRow | undefined {
  const id = idText(row.ids[0]!);
  const bare = setRowRecord(ledger.lines[row.line - 1]!, undefined);
  const cell = rawCellAt(bare, CRITERIA_CELL);
  const same = shown?.cell === cell;
  if ((!same && !holdsLongCriteria(ledger.statuses, row)) || /[\r\n]/u.test(cell)) return undefined;
  const named = members.find(({ kind }) => kind === "criteria");
  const payload = named && criteriaFrame(named.sha16);
  const held = payload && payload[0] === cell ? payload : undefined;
  const criteria = held ? undefined : [cell];
  const { criteriaItems, criteriaJoined } = closedCriteriaItems(criteriaFramePayload(held ?? [cell], id));
  const text = same ? shown!.shown : ledgerVocabulary(ledger.lines).criteriaMoved(criteriaJoined ? undefined : criteriaItems!.length);
  const next = criteria ? [...members.filter((member) => member !== named), { kind: "criteria" as const, key: id, sha16: payloadSha(criteria).slice(0, 16) }].sort(memberOrder) : [...members];
  return { line: setRowRecord(withCriteriaText(bare, text), recordPointer(id, next)), members: next, ...(criteria ? { criteria } : {}) };
}

function frameOf(read: ArchiveRead | undefined, kind: string, key: string, sha16: string) {
  const found = read?.parsed && !read.problem ? findFrame(read.parsed, kind, key, sha16) : undefined;
  return found && "frame" in found ? found.frame : undefined;
}

/** The one sentence that names what `staleCriteria` dropped. */
export const staleCriteriaNote = (ids: readonly string[]) =>
  `dropped criteria item records that no longer match their cell: ${ids.join(", ")}`;

/**
 * The collapse is conservative: expanded again it names exactly the pointers
 * the legacy form had, and every other non-blank line is unchanged.
 */
function collapseProblem(before: readonly string[], beforeLedger: Ledger, after: readonly string[], id: string, members: readonly RecordMember[]): string | undefined {
  const expanded = expandRecords(after, new Map([[id, members]]));
  const own = (lines: readonly string[], parsed?: Ledger) => {
    const ledger = parsed ?? parse(lines);
    const pointers = archivedPointers(ledger).filter((pointer) => pointer.id === id).map(({ kind, sha16 }) => `${kind}:${sha16}`);
    const notes = inventoryCloseNotes(ledger).pointers.filter((pointer) => pointer.id === id);
    const noteLines = new Set(notes.flatMap(({ line }) => [line, line - 1]));
    const pointerLines = new Set(archivedPointers(ledger).filter((pointer) => pointer.id === id).map(({ line }) => line));
    const rest = lines.filter((text, index) => text.trim() !== "" && !noteLines.has(index + 1) && !pointerLines.has(index + 1));
    return { keys: [...new Set([...pointers, ...notes.map(({ key, sha16 }) => `close-note:${key}:${sha16}`)])].sort(), rest };
  };
  const was = own(before, beforeLedger);
  const now = own(expanded);
  if (JSON.stringify(was.keys) !== JSON.stringify(now.keys)) return "the record does not name the same frames";
  if (JSON.stringify(was.rest) !== JSON.stringify(now.rest)) return "other ledger lines would change";
  return undefined;
}

/**
 * Expand records back into the legacy appendix form (ledger text only): each
 * row pointer goes, and the member pointers come back with their standard
 * labels in one run where 附录's pointer block sits (after its heading, auto
 * marker and intro; never inside a subsection). One parse and one insertion,
 * whatever the number of records.
 */
export function expandRecords(source: readonly string[], members: ReadonlyMap<string, readonly RecordMember[]>): string[] {
  return members.size === 0 ? [...source] : recordExpansion(parse(source), source, members).lines;
}

export type RecordReadLines = {
  ledgerLine(line: number): number;
  recordPointerLine(line: number): number | undefined;
};

/** Expand the parsed source once and retain the physical origin of each inserted block. */
export function expandRecordsForRead(ledger: Ledger, members: ReadonlyMap<string, readonly RecordMember[]>) {
  const origins = new Map<number, number>();
  const { lines, after, count, prefix } = recordExpansion(ledger, ledger.lines, members, origins);
  const positions: RecordReadLines = {
    ledgerLine: (line) => line <= after ? line : Math.max(after, line - count),
    recordPointerLine: (line) => origins.get(line - after - prefix - 1),
  };
  return { lines, positions };
}

function recordExpansion(ledger: Ledger, source: readonly string[], members: ReadonlyMap<string, readonly RecordMember[]>, origins?: Map<number, number>) {
  const lines = [...source];
  const vocabulary = ledgerVocabulary(source);
  const added: string[] = [];
  // A criteria pointer beside the record leaves two claims on one cell (W278): it stays as it reads.
  let pointed: Set<string> | undefined;
  const restorable = (id: string) => !(pointed ??= new Set(archivedPointers(ledger).filter(({ kind }) => kind === "criteria").map((pointer) => pointer.id))).has(id);
  for (const row of ledger.rows.closed) {
    const own = row.record && singleRecordRow(row) ? members.get(row.record.id) : undefined;
    if (!own || idText(row.ids[0]!) !== row.record!.id) continue;
    const bare = setRowRecord(lines[row.line - 1]!, undefined);
    const whole = own.find(({ whole }) => whole !== undefined)?.whole;
    lines[row.line - 1] = whole === undefined || !restorable(row.record!.id) ? bare : withCriteriaText(bare, whole.cell);
    const { pointers, noteBlock } = memberLines(row.record!.id, own, vocabulary);
    const start = added.length;
    added.push("", ...pointers.map(({ kind, key, sha16 }) => archivedPointerLine(key, sha16, kind as "body" | "criteria")));
    if (noteBlock.length > 0) added.push(...(pointers.length > 0 ? [""] : []), ...noteBlock);
    if (origins) for (let offset = start; offset < added.length; offset++) origins.set(offset, row.line);
  }
  if (added.length === 0) return { lines, after: lines.length, count: 0, prefix: 0 };
  // Duplicate appendices must not stop a read (round 13 §2.3).
  const insertion = appendixInsertion(lines, ledger, added, archiveInventory(ledger).appendices[0]);
  return { lines: insertLines(lines, insertion.after + 1, insertion.added), after: insertion.after, count: insertion.added.length, prefix: insertion.prefix };
}

/**
 * Insert `added` (each run led by its own blank line) where 附录's pointer
 * block sits: after its heading, auto marker and intro, before any
 * subsection; a missing 附录 is created at the end. `ledger` is `lines`
 * parsed (row edits that keep the line count may differ); `appendix` is the
 * target, from `writableAppendix` for a write to the file.
 */
export function insertAtAppendixTop(lines: string[], ledger: ReturnType<typeof parseLedger>, added: readonly string[], appendix: Section | undefined): string[] {
  if (added.length === 0) return lines;
  const insertion = appendixInsertion(lines, ledger, added, appendix);
  return insertLines(lines, insertion.after + 1, insertion.added);
}

function appendixInsertion(lines: string[], ledger: Ledger, added: readonly string[], appendix: Section | undefined) {
  if (!appendix) {
    let last = lines.length;
    while (last > 0 && lines[last - 1] === "") last--;
    const prefix = ["", sectionHeading(ledgerVocabulary(lines), "appendix"), APPENDIX_AUTO];
    return { after: last, added: [...prefix, ...added], prefix: prefix.length };
  }
  const after = recordLanding(ledger, appendix);
  const next = lines[after];
  return { after, added: next !== undefined && next.trim() !== "" ? [...added, ""] : [...added], prefix: 0 };
}

/**
 * The 1-indexed line the pointers follow (round 15 §2.4): the appendix's
 * top, moved past a comment or raw HTML block still open there, so what is
 * inserted renders (a block that hides the heading would hide the expanded
 * record too: `show` read it as "no body kept"). Inside a clear appendix the
 * top is never in such a block, so a write lands where it always did. If the
 * block runs to the appendix's end, the gate's sentence is the refusal: a
 * reader reports the record unreadable, a writer exits 3.
 */
function recordLanding(ledger: ReturnType<typeof parseLedger>, appendix: Section): number {
  // The parsed lines, which the masks index (a final blank line is not among them).
  const { lines } = ledger;
  const top = appendixTopAnchor(ledger, appendix.line_start);
  const { masks } = archiveInventory(ledger);
  const hides = (index: number) => !!(masks.comments[index] || masks.rawHtml[index]);
  if (!hides(top - 1)) return top;
  let anchor = top;
  while (anchor < appendix.line_end && hides(anchor - 1) && hides(anchor)) anchor++;
  // Still open after the anchor? Past the last line only a line after it can tell.
  const open = anchor < lines.length ? hides(anchor) : (() => {
    const probe = archiveMasks([...lines, "x"]);
    return !!(probe.comments[anchor] || probe.rawHtml[anchor]);
  })();
  if (!open) return anchor;
  const gate = writableAppendix(ledger);
  if ("problem" in gate) throw new AppendixRefusal(gate.problem);
  return top;
}

// ---- an older writer's attachments next to a record -------------------------

/**
 * Recorded ids that also have record-kind attachments in 附录: inline close
 * notes, close-note/body/criteria pointers or a criteria items record. Only
 * an issuemd older than records (or a hand edit) writes them there, since
 * every current writer plans on the expanded form and collapses again. A
 * kept body is not a record member and does not count.
 */
export function recordsWithLegacyAttachments(ledger: Ledger): string[] {
  const recorded = ledger.rows.closed
    .filter((row) => row.record && singleRecordRow(row) && idText(row.ids[0]!) === row.record.id)
    .map((row) => row.record!.id);
  if (recorded.length === 0) return [];
  const owners = legacyRecordAttachmentIds(ledger);
  return recorded.filter((id) => owners.has(id));
}

/** Legacy attachments or owned damage that a record collapse must inspect. */
export function legacyRecordAttachmentIds(ledger: Ledger, notes = inventoryCloseNotes(ledger)): Set<string> {
  const owners = new Set(archivedPointers(ledger).map(({ id }) => id));
  for (const { id } of notes.notes) owners.add(id);
  for (const { id } of notes.pointers) owners.add(id);
  for (const { id } of notes.problems) if (id) owners.add(id);
  for (const { id } of inventoryCriteriaItemsRecords(ledger).records) owners.add(id);
  return owners;
}

/** The merge command for an id `recordsWithLegacyAttachments` names. */
export const mergeAdvice = (id: string, ledgerArgument: string) =>
  `merge them into one record: issuemd compact ${ledgerArgument} --closed-records --ids ${id} --dry-run`;

/**
 * Why `compact --closed-records` cannot merge recorded `id` with the
 * attachments an older writer left in 附录, or undefined when it would: the
 * merge itself, run dry, so the advice and the command never disagree (#411, #414).
 */
export function mergeBlocker(
  source: readonly string[], id: string, members: readonly RecordMember[], archive?: () => ArchiveRead | undefined, parsed?: ReturnType<typeof parseLedger>,
): string | undefined {
  // Advice only; compact --closed-records itself asks the gate first. An
  // ambiguous appendix is diagnosed once, at its root (round 15).
  if ("problem" in writableAppendix(parsed ?? parse(source))) return AMBIGUOUS_APPENDIX_SEE;
  const merged = mergeRecord(source, id, members, "2000-01-01", "issuemd compact --closed-records", archive);
  return "skip" in merged ? merged.skip : undefined;
}

/** What to say about mixed `id`: the merge command when it would succeed, otherwise what stands in its way. */
export const mixedRecordAdvice = (id: string, blocker: string | undefined, ledgerArgument: string) =>
  blocker === undefined
    ? mergeAdvice(id, ledgerArgument)
    : `compact --closed-records cannot merge them until this is fixed by hand: ${blocker}`;

/** Two pointers of one kind for `id` that name different frames, said with their lines and sha256. */
function pointerConflict(id: string, pointers: readonly { kind: string; sha16: string; line: number }[], appendix: string, recorded: readonly RecordMember[] = []): string | undefined {
  for (const kind of new Set(pointers.map((pointer) => pointer.kind))) {
    const named = [
      ...recorded.filter((member) => member.kind === kind).map(({ sha16 }) => ({ sha16, where: "the record" })),
      ...pointers.filter((pointer) => pointer.kind === kind).map(({ sha16, line }) => ({ sha16, where: `L${line}` })),
    ];
    if (new Set(named.map(({ sha16 }) => sha16)).size > 1) {
      return `#${id} has ${named.length} ${kind} pointers naming different frames (${named.map(({ sha16, where }) => `${where} sha256 ${sha16}`).join(", ")}); ` +
        `keep the one whose frame is right and delete the other pointer line in ${appendix}`;
    }
  }
  return undefined;
}

export type Renumbered = { id: string; from: string; to: string };

/**
 * An older writer numbers the close notes it adds without seeing the
 * record's, so it reuses their keys. When any inline note of `id` does,
 * every inline note of `id` takes, in file order, a key after all the keys
 * the id holds otherwise (record, pointers, lost records); a `supersedes`
 * naming an inline note follows it. Only the marker lines change.
 */
function renumberLaterNotes(source: readonly string[], id: string, members: readonly RecordMember[]): { lines: string[]; renumbered: Renumbered[] } | { skip: string } {
  const parsed = parse(source);
  const inventory = inventoryCloseNotes(parsed);
  const damaged = closeNoteHistoryRefusal(parsed, inventory, (owner) => owner === id);
  if (damaged) return { skip: damaged };
  const inline = inventory.notes.filter((note) => note.id === id).sort((a, b) => a.line - b.line);
  const held = [
    ...members.filter(({ kind }) => kind === "close-note").map(({ key }) => key),
    ...inventory.pointers.filter((pointer) => pointer.id === id).map(({ key }) => key),
    ...inventory.lost.filter((lost) => lost.id === id).map(({ key }) => key),
  ];
  if (!inline.some((note) => held.includes(note.key))) return { lines: [...source], renumbered: [] };
  let next = Math.max(0, ...held.map(noteSequence)) + 1;
  const keys = new Map(inline.map((note) => [note.key, `${id}.${next++}`]));
  const lines = [...source];
  for (const note of inline) {
    const at = note.line; // the marker sits directly under the heading
    const marker = /^(<!-- issuemd:close-note:v1 key=)(\S+)((?: supersedes=(\S+))?)( lines=\d+ -->)$/u.exec(lines[at] ?? "");
    if (!marker || marker[2] !== note.key) return { skip: `#${id}'s close note ${note.key} at L${note.line} cannot be renumbered` };
    const supersedes = marker[4] ? ` supersedes=${keys.get(marker[4]) ?? marker[4]}` : "";
    lines[at] = `${marker[1]}${keys.get(note.key)}${supersedes}${marker[5]}`;
  }
  // Self-proof: read back, the same notes in the same order carry the new keys and nothing else changed.
  const after = inventoryCloseNotes(parse(lines));
  const now = after.notes.filter((note) => note.id === id).sort((a, b) => a.line - b.line);
  const expected = (note: (typeof inline)[number]) => JSON.stringify([keys.get(note.key), note.supersedes && (keys.get(note.supersedes) ?? note.supersedes), note.date, note.lines]);
  if (after.problems.some((problem) => problem.id === id) || now.length !== inline.length ||
      now.some((note, index) => JSON.stringify([note.key, note.supersedes, note.date, note.lines]) !== expected(inline[index]!))) {
    return { skip: `#${id}'s renumbered close notes cannot be proved` };
  }
  return { lines, renumbered: inline.map((note) => ({ id, from: note.key, to: keys.get(note.key)! })) };
}

/**
 * Merge recorded `id`'s record and the attachments an older writer left in
 * 附录 into one fresh record: renumber reused close-note keys, expand the
 * record, then collapse as a close would (same movers, same self-proof).
 */
export function mergeRecord(
  source: readonly string[], id: string, members: readonly RecordMember[], date: string, verb: string, archive?: () => ArchiveRead | undefined,
): (Collapsed & { renumbered: Renumbered[] }) | { skip: string } {
  // Said against the file's own lines, before the record is expanded among them.
  const parsed = parse(source);
  const conflict = pointerConflict(id, archivedPointers(parsed).filter((pointer) => pointer.id === id), sectionName(parsed, "appendix"), members);
  if (conflict) return { skip: conflict };
  const renumbered = renumberLaterNotes(source, id, members);
  if ("skip" in renumbered) return renumbered;
  const collapsed = collapseRecord(expandRecords(renumbered.lines, new Map([[id, members]])), id, date, verb, archive);
  if ("skip" in collapsed) return collapsed;
  return { ...collapsed, renumbered: renumbered.renumbered };
}

/** Each recorded closed row's members, read from the archive; rows whose record cannot be read are left out (check reports them). */
export function recordMembers(ledger: Ledger, read: Pick<ArchiveRead, "parsed" | "problem"> | undefined, ids?: ReadonlySet<string>): Map<string, RecordMember[]> {
  const out = new Map<string, RecordMember[]>();
  if (!read?.parsed || read.problem) return out;
  const find = indexFrameLookup<Frame>(read.parsed);
  for (const row of ledger.rows.closed) {
    const record = row.record;
    if (!record || !singleRecordRow(row) || idText(row.ids[0]!) !== record.id || (ids && !ids.has(record.id))) continue;
    const found = find("record", record.id, record.sha16);
    if (!("frame" in found)) continue;
    const members = parseRecordPayload(found.frame.payload, record.id);
    if ("problem" in members) continue;
    out.set(record.id, members.map((member) => {
      const frame = member.kind === "criteria" && hasMovedSuffix(row.criteria) ? find("criteria", member.key, member.sha16) : undefined;
      if (!frame || !("frame" in frame)) return member;
      const shown = rawCellAt(setRowRecord(ledger.lines[row.line - 1]!, undefined), CRITERIA_CELL);
      return { ...member, whole: { cell: frame.frame.payload[0]!, shown } };
    }));
  }
  return out;
}

/** Whether any closed row carries a record pointer (cheap: the parse already split them). */
export const hasRecords = (ledger: Ledger) => ledger.rows.closed.some((row) => row.record !== undefined);

/**
 * Tests that exercise the legacy appendix form (the movers, expunge of
 * legacy attachments, migration inputs) close without collapsing. Like
 * ISSUEMD_TEST_PLATFORM=win32 it can only keep the legacy form, which every
 * reader and writer still supports, so it needs no ISSUEMD_TEST_HOOKS=1
 * (tests reset that one mid-run). Round 10: the same switch keeps the
 * pre-round-10 attachments (a backed-up empty skeleton, a one-item criteria
 * record), the forms those legacy inputs and the frozen base builds carry.
 */
export const legacyCloseForTest = () => process.env.ISSUEMD_TEST_CLOSED_RECORDS === "off";

/** Tests compare `close ID ID…` in one edit with the one-by-one path (write/close-batch.ts), which `off` keeps to. */
export const oneByOneCloseForTest = () => process.env.ISSUEMD_TEST_CLOSE_BATCH === "off";

/** A mover's refusal, as one short skip reason: its first line, without the verb prefix. */
const firstLine = (message: string) => {
  const line = message.split("\n", 1)[0]!.replace(/^issuemd [^:]*: /u, "").replace(/; nothing (?:written|to move).*$/u, "");
  return line.length > 160 ? `${line.slice(0, 157)}...` : line;
};
