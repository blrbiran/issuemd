/**
 * Closed criteria moved to the archive file (round 37 C, spec §4.3, §6.2,
 * §6.3). A `kind=criteria` frame holds a closed cell and its criteria-items
 * record. A closed record files one; a long cell is then only there, and the
 * row shows a short text that ends in `（全文已外移）` (round 33). Expanding
 * the record puts the cell back, so what is read here is whole. Builds before
 * 0.2.0 moved a cell on its own, with a marker in the 附录 pointer block.
 *
 * `closedCriteriaSource` is the one place every read path asks "what are this
 * closed id's criteria": `show --json`, `list --with-body`, `show --archived`,
 * reopen's `**关闭时判据**`, all read the
 * original cell and record through it, so `criteriaItems` and reopen are the
 * same before and after a move (§2 non-goal).
 */

import { findFrame, payloadSha, type ArchiveRead, type FrameInput } from "./archive-file.js";
import { archivedCriteriaPointers, criteriaCellFingerprint, criteriaItemsFromCell, criteriaItemsRecordFor, criteriaItemsRecordFromLines, hasLostSuffix, hasMovedSuffix, inventoryCriteriaItemsRecords, movedSuffixOf, type CriteriaItemsRecord } from "./criteria-items-record.js";
import {
  criteriaItemsFromOccurrences,
  criteriaTextFromOccurrences,
  insertLines,
  rawCellAt,
  removeLines,
  setArchivedPointer,
  type CriteriaOccurrence,
} from "./ledger-edit.js";
import { AppendixRefusal, sectionName, archivedPointers, parseLedger, splitCells, type ArchivedPointer } from "./ledger.js";

export { archivedCriteriaPointers } from "./criteria-items-record.js";

type Ledger = ReturnType<typeof parseLedger>;

/** `file`: the whole archive file is missing, foreign or unreadable, so the frame may be intact. */
type ItemsUnavailable = { problem: string; file?: true };

export type ClosedCriteriaSource = {
  /** The original cell text, decoded (`\|` → `|`): the frame's for a moved cell, else the row's. */
  cell: string;
  /** The item list a criteria-items record proves for `cell`. */
  record?: string[];
  explicit?: true;
  /** Set when the cell moved and its frame was found. */
  archived?: { file: string; sha256: string; frameLine: number };
  /** Set when the cell moved but its frame cannot be read; `cell` is then the short summary and must not be split. */
  unavailable?: string;
  /** A short cell whose unreadable record root may still name its criteria. */
  recordUnknown?: true;
  /** The cell reads in full, but the frame that proves its item boundaries cannot be read (#496). */
  itemsUnavailable?: ItemsUnavailable;
  /** Round 41 E3: the cell ends with （全文已丢失）; the frame is gone for good and `cell` is only the summary. */
  lost?: true;
};

/** Precomputed indexes for callers that resolve many ids from one parse. */
type CriteriaSourceIndex = {
  pointers?: Map<string, ArchivedPointer[]>;
  records?: CriteriaItemsRecord[];
  pointerLocation?: (line: number) => string;
  recordUnknown?: boolean;
};

/** A decoded cell from its source bytes, the way the table reader decodes it. Padded: a cell that ends with a backslash must not escape the border. */
const decodeCell = (raw: string) => splitCells(`| ${raw} |`)[0] ?? "";

/**
 * The criteria of closed `id`. `cell` is the row's current cell; callers that
 * already hold it pass it (a range or multi-id row has no single-id lookup).
 * `archive` is read only when the id actually has a criteria pointer.
 */
export function closedCriteriaSource(
  ledger: Ledger,
  archive: ArchiveRead | undefined | (() => ArchiveRead | undefined),
  id: string,
  cell: string,
  index: CriteriaSourceIndex = {},
): ClosedCriteriaSource {
  const pointers = (index.pointers ?? archivedCriteriaPointers(ledger)).get(id);
  if (!pointers) {
    // Round 41 E3: recorded as lost by sync --archive-lost; never split the summary.
    if (hasLostSuffix(cell)) return { cell, lost: true };
    // The cell says its text moved, yet nothing leads to the frame: the
    // summary is not the criteria, and reading it as such would turn it into
    // the criteria on reopen (W278 names the state).
    if (hasMovedSuffix(cell)) {
      if (index.recordUnknown) return { cell, recordUnknown: true };
      return { cell, unavailable: `#${id}'s cell ends with ${movedSuffixOf(cell)!.movedSuffix} but ${sectionName(ledger, "appendix")} has no criteria pointer for it; see W278` };
    }
    const records = index.records ?? inventoryCriteriaItemsRecords(ledger).records;
    const recorded = criteriaItemsRecordFor({ records, problems: [] }, id, cell) ?? recordInArchive(ledger, archive, id, cell);
    if (recorded && "problem" in recorded) return { cell, itemsUnavailable: recorded };
    return { cell, ...(recorded ? { record: recorded.items, ...(recorded.explicit ? { explicit: true } : {}) } : {}) };
  }
  if (pointers.length > 1) {
    return { cell, unavailable: `#${id} has ${pointers.length} criteria pointers (${pointers.map(({ line }) => index.pointerLocation?.(line) ?? `L${line}`).join(", ")}); see W278` };
  }
  const read = typeof archive === "function" ? archive() : archive;
  if (!read) return { cell, unavailable: "the ledger was read from stdin, so its archive file cannot be located; pass the ledger's path instead of '-'" };
  if (!read.parsed || read.problem) return { cell, unavailable: read.problem ?? `${read.name ?? "the archive file"} is unreadable` };
  const sha16 = pointers[0]!.sha16;
  const found = findFrame(read.parsed, "criteria", id, sha16);
  if (!("frame" in found)) return { cell, unavailable: criteriaFrameProblem(found, id, sha16, read.name) };
  const { payload, sha256, line } = found.frame;
  const { cell: original, record, explicit } = criteriaFramePayload(payload, id);
  const archived = { file: read.name!, sha256, frameLine: line };
  return { cell: original, ...(record ? { record } : {}), ...(explicit ? { explicit } : {}), archived };
}

const criteriaFrameProblem = (found: { missing: true } | { ambiguous: readonly unknown[] }, id: string, sha16: string, name: string | undefined) =>
  "missing" in found ? `no criteria frame for #${id} with sha256 ${sha16} in '${name}'`
    : `sha256 ${sha16} matches ${found.ambiguous.length} criteria frames for #${id} in '${name}'`;

const keptCellPointers = new WeakMap<readonly string[], Map<string, ArchivedPointer[]>>();

/**
 * #385: a closed record keeps the cell whole and files the items record as a
 * `kind=criteria` frame whose cell is the row's own (expanded, its pointer
 * sits in 附录 with no `（全文已外移）` cell). The items apply while that
 * frame's cell is still the row's cell and its record fingerprints it; an
 * unreadable frame leaves the cell to the heuristic (the record's W278 says why)
 * and is named, so a reopen that would drop the pointer can refuse.
 */
function recordInArchive(
  ledger: Ledger, archive: ArchiveRead | undefined | (() => ArchiveRead | undefined), id: string, cell: string,
): { items: string[]; explicit?: true } | ItemsUnavailable | undefined {
  let byId = keptCellPointers.get(ledger.lines);
  if (!byId) {
    byId = new Map();
    if (ledger.lines.some((line) => line.startsWith("<!-- issuemd:archived kind=criteria "))) {
      for (const pointer of archivedPointers(ledger)) {
        if (pointer.kind === "criteria") byId.set(pointer.id, [...(byId.get(pointer.id) ?? []), pointer]);
      }
    }
    keptCellPointers.set(ledger.lines, byId);
  }
  const pointers = byId.get(id);
  if (pointers?.length !== 1) return undefined;
  const read = typeof archive === "function" ? archive() : archive;
  if (!read) return undefined;
  const sha16 = pointers[0]!.sha16;
  if (!read.parsed || read.problem) return { problem: read.problem ?? `${read.name ?? "the archive file"} is unreadable`, file: true };
  const found = findFrame(read.parsed, "criteria", id, sha16);
  if (!("frame" in found)) return { problem: criteriaFrameProblem(found, id, sha16, read.name) };
  const carried = criteriaFramePayload(found.frame.payload, id);
  return carried.cell === cell && carried.record ? { items: carried.record, ...(carried.explicit ? { explicit: true } : {}) } : undefined;
}

/**
 * A criteria frame's payload read back: line 1 is the cell (decoded); a
 * record, when there was one, follows one blank line and applies only while
 * it still fingerprints that cell.
 */
export function criteriaFramePayload(payload: readonly string[], id: string): Pick<ClosedCriteriaSource, "cell" | "record" | "explicit"> {
  const cell = decodeCell(payload[0] ?? "");
  const carried = payload.length > 2 && payload[1] === "" ? criteriaItemsRecordFromLines(payload.slice(2)) : undefined;
  const record = carried && carried.id === id && carried.cell === criteriaCellFingerprint(cell) ? carried : undefined;
  return { cell, ...(record ? { record: record.items, ...(record.explicit ? { explicit: true } : {}) } : {}) };
}

/** The item list of a cell: its record's when it has one, else the cell heuristic's. */
export function criteriaItemsOf(cell: string, record?: readonly string[]): string[] {
  return [...(record ?? criteriaItemsFromCell(cell).items)];
}

/**
 * Round 40 §11 B3: two criteria texts are the same payload when their items
 * are equal after itemization, so whitespace and joiner bytes do not matter.
 */
export const sameCriteriaItems = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((item, index) => item.trim() === right[index]!.trim());

/**
 * A closed row's `criteriaItems`: the one chain `show --json`, `list --json
 * --with-body` and reopen's promotion check (round 39 #237) share. A frame
 * that cannot be read gives `[]` (never a split of the short summary); then
 * the kept body's own items when its criteria state exactly the cell (the
 * cell is their flattening); then the close-time record; then the cell
 * heuristic, which flags a boundary it cannot prove with `criteriaJoined`.
 * An empty cell has no items field at all.
 */
export function closedCriteriaItems(
  source: ClosedCriteriaSource,
  bodyOccurrences?: CriteriaOccurrence[],
): { criteriaItems?: string[]; criteriaJoined?: true } {
  if (source.unavailable || source.lost || source.recordUnknown) return { criteriaItems: [] };
  const itemsFromBody = exactBodyCriteriaItems(source.cell, bodyOccurrences);
  if (itemsFromBody) return { criteriaItems: itemsFromBody };
  if (source.record) return { criteriaItems: source.record };
  if (source.cell === "") return {};
  const { items, joined } = criteriaItemsFromCell(source.cell);
  return { criteriaItems: items, ...(joined ? { criteriaJoined: true as const } : {}) };
}

/** Exact body boundaries outrank a flat cell or a derived record. */
export function exactBodyCriteriaItems(cell: string, occurrences?: CriteriaOccurrence[]): string[] | undefined {
  return occurrences && criteriaTextFromOccurrences(occurrences) === cell
    ? criteriaItemsFromOccurrences(occurrences) : undefined;
}

/**
 * File closed `row`'s criteria items record, with the cell it fingerprints, in
 * a `kind=criteria` frame for a closed record (#385). The cell keeps reading
 * as it does; the record leaves 附录 and a marker joins the pointer block.
 * The caller proved that `record` describes this cell.
 */
export function planCriteriaMove(
  ledger: Ledger, id: string, row: Ledger["rows"]["closed"][number], record: CriteriaItemsRecord, date: string,
  /** The archive file, read on demand: a lost pointer's frame is claimed from it (round 40 §11 B3). */
  archive?: () => ArchiveRead | undefined,
): { candidate: string[]; frame: FrameInput; /** The frame is already in the archive file. */ claimed: boolean } | { error: string } {
  if (row.criteria.trim() === "") return { error: `#${id} records no criteria; nothing to move` };
  const payload = [rawCellAt(ledger.lines[row.line - 1]!, 4), "", ...ledger.lines.slice(record.start - 1, record.end)];
  if (payload.some((line) => /[\r\n]/.test(line))) return { error: `#${id}: the cell contains a CR; normalise the ledger's line endings first` };
  // An id whose pointer was dropped claims its newest criteria frame with the
  // same items instead of appending a second copy (dogfood #249); the archive
  // writer re-uses a byte-identical payload anyway.
  const claim = claimableFrame(archive?.(), id, payload, record);
  const framePayload = claim ?? payload;

  // The record's own range (one generated blank on each side), as reopen
  // reclaims it; two non-blank neighbours keep a blank.
  let lines = removeLines([...ledger.lines], record.removeStart, record.removeEnd - record.removeStart + 1);
  const above = lines[record.removeStart - 2];
  const below = lines[record.removeStart - 1];
  if (above !== undefined && above.trim() !== "" && below !== undefined && below.trim() !== "") {
    lines = insertLines(lines, record.removeStart, [""]);
  }
  try {
    lines = setArchivedPointer(lines, parseLedger(lines.join("\n")), id, payloadSha(framePayload).slice(0, 16), "criteria");
  } catch (error) {
    // The appendix gate's refusal is already the whole sentence (round 13 §2.3).
    return { error: error instanceof AppendixRefusal ? error.message : `#${id}: ${(error as Error).message}` };
  }
  return { candidate: lines, frame: { kind: "criteria", key: id, date, payload: framePayload }, claimed: claim !== undefined };
}

/** The payload of the id's newest criteria frame, when it holds the same cell and items and is not `payload` itself. */
function claimableFrame(
  read: ArchiveRead | undefined, id: string, payload: readonly string[], record: CriteriaItemsRecord,
): string[] | undefined {
  if (!read?.parsed || read.problem) return undefined;
  const newest = read.parsed.frames.filter((frame) => frame.kind === "criteria" && frame.key === id).at(-1);
  if (!newest || newest.sha256 === payloadSha([...payload])) return undefined;
  const archived = criteriaFramePayload(newest.payload, id);
  if (!archived.record || Boolean(archived.explicit) !== (record.explicit === true) || archived.cell !== decodeCell(payload[0]!)) return undefined;
  return sameCriteriaItems(archived.record, record.items) ? [...newest.payload] : undefined;
}
