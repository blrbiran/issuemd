/**
 * Closed criteria moved to the archive file (round 37 C, spec §4.3, §6.2,
 * §6.3). A long closed cell, with its criteria-items record frame when it
 * has one, moves verbatim into one `kind=criteria` frame; the cell becomes a
 * short summary ending in `（全文已外移）` and a marker joins the 附录
 * pointer block.
 *
 * `closedCriteriaSource` is the one place every read path asks "what are this
 * closed id's criteria": `show --json`, `list --with-body`, `show --archived`,
 * reopen's `**关闭时判据**`, `sync --criteria-items` and W274 all read the
 * original cell and record through it, so `criteriaItems` and reopen are the
 * same before and after a move (§2 non-goal).
 */

import { ledgerVocabulary } from "./vocabulary.js";
import { findFrame, payloadSha, type ArchiveRead, type FrameInput } from "./archive-file.js";
import { archivedCriteriaPointers, criteriaCellFingerprint, criteriaItemsFromCell, criteriaItemsRecordFor, criteriaItemsRecordFromLines, hasLostSuffix, hasMovedSuffix, inventoryCriteriaItemsRecords, lostSuffixOf, movedSuffixOf, provenCellParts, type CriteriaItemsRecord, unprovenCriteriaItemsRecords } from "./criteria-items-record.js";
import {
  criteriaItemsFromOccurrences,
  criteriaOccurrences,
  criteriaTextFromOccurrences,
  escapeCell,
  insertLines,
  rawCellAt,
  removeLines,
  replaceCell,
  setArchivedPointer,
  unescapeCell,
  type CriteriaOccurrence,
} from "./ledger-edit.js";
import { parseId, spanCovers } from "./issue-id.js";
import { AppendixRefusal, sectionName, archiveInventory, archivedPointers, locateArchivePayload, parseLedger, splitCells, type ArchivedPointer } from "./ledger.js";
import { LEDGER } from "./cli-text.js";

export { archivedCriteriaPointers } from "./criteria-items-record.js";

type Ledger = ReturnType<typeof parseLedger>;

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
  /** Round 41 E3: the cell ends with （全文已丢失）; the frame is gone for good and `cell` is only the summary. */
  lost?: true;
};

/** Precomputed indexes for callers that resolve many ids from one parse. */
type CriteriaSourceIndex = {
  pointers?: Map<string, ArchivedPointer[]>;
  records?: CriteriaItemsRecord[];
  pointerLocation?: (line: number) => string;
};

/** A decoded cell from its source bytes, the way the table reader decodes it. */
const decodeCell = (raw: string) => splitCells(`|${raw}|`)[0] ?? "";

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
      return { cell, unavailable: `#${id}'s cell ends with ${movedSuffixOf(cell)!.movedSuffix} but ${sectionName(ledger, "appendix")} has no criteria pointer for it; see W278` };
    }
    const records = index.records ?? inventoryCriteriaItemsRecords(ledger).records;
    const recorded = criteriaItemsRecordFor({ records, problems: [] }, id, cell) ?? recordInArchive(ledger, archive, id, cell);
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
  if ("missing" in found) return { cell, unavailable: `no criteria frame for #${id} with sha256 ${sha16} in '${read.name}'` };
  if ("ambiguous" in found) return { cell, unavailable: `sha256 ${sha16} matches ${found.ambiguous.length} criteria frames for #${id} in '${read.name}'` };
  const { payload, sha256, line } = found.frame;
  const { cell: original, record, explicit } = criteriaFramePayload(payload, id);
  const archived = { file: read.name!, sha256, frameLine: line };
  return { cell: original, ...(record ? { record } : {}), ...(explicit ? { explicit } : {}), archived };
}

const keptCellPointers = new WeakMap<readonly string[], Map<string, ArchivedPointer[]>>();

/**
 * #385: a closed record keeps the cell whole and files the items record as a
 * `kind=criteria` frame whose cell is the row's own (expanded, its pointer
 * sits in 附录 with no `（全文已外移）` cell). The items apply while that
 * frame's cell is still the row's cell and its record fingerprints it; an
 * unreadable frame leaves the cell to the heuristic (the record's W278 says why).
 */
function recordInArchive(
  ledger: Ledger, archive: ArchiveRead | undefined | (() => ArchiveRead | undefined), id: string, cell: string,
): { items: string[]; explicit?: true } | undefined {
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
  if (!read?.parsed || read.problem) return undefined;
  const found = findFrame(read.parsed, "criteria", id, pointers[0]!.sha16);
  if (!("frame" in found)) return undefined;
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
  if (source.unavailable || source.lost) return { criteriaItems: [] };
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

type KeptSection = ReturnType<typeof archiveInventory>["archives"][number]["section"];
const keptSections = new WeakMap<ReturnType<typeof archiveInventory>, Map<string, KeptSection | null>>();

function exactKeptItems(ledger: Ledger, id: string, cell: string): string[] | undefined {
  const inventory = archiveInventory(ledger);
  let indexed = keptSections.get(inventory);
  if (!indexed) {
    indexed = new Map();
    for (const { id } of inventory.hiddenArchives) indexed.set(id, null);
    for (const { id, section } of inventory.archives) indexed.set(id, indexed.has(id) ? null : section);
    keptSections.set(inventory, indexed);
  }
  const section = indexed.get(id);
  const range = section && locateArchivePayload(ledger, section, inventory.masks).range;
  return range ? exactBodyCriteriaItems(cell, criteriaOccurrences(ledger.lines.slice(range.start - 1, range.end))) : undefined;
}

export type PlannedCriteriaMove = {
  candidate: string[];
  frame: FrameInput;
  /** The new cell, as read back (decoded). */
  summary: string;
  /** The original cell, decoded. */
  original: string;
  /** Exact source cell and record, even when the output reclaims an item-equivalent frame. */
  sourcePayload: string[];
  /** The record frame that moved with the cell, if any (1-based ledger lines). */
  record?: { start: number; end: number };
  /**
   * Set when the move re-uses the id's newest criteria frame instead of
   * appending one (round 40 §11 B3): its sha16. `frame` is then that frame.
   */
  claimed?: string;
  warnings: string[];
};

/**
 * Move closed `id`'s criteria cell out (spec §4.3, §6.2). `summary` null is
 * `--summary auto` (「N 条判据」, N from the record, else the cell heuristic).
 * `{unchanged: true}` when the cell already moved.
 */
export function planCriteriaMove(
  ledger: Ledger,
  id: string,
  summary: string | null | false,
  date: string,
  /** The ledger as a copy-paste hint names it, already shell-quoted by the caller. */
  /** The archive file, read on demand: a lost pointer's frame is claimed from it (round 40 §11 B3). */
  archive?: () => ArchiveRead | undefined,
  /** A closed record (#385) moves the items into the frame but keeps the cell as it reads. */
  keepCell = false,
): PlannedCriteriaMove | { unchanged: true } | { error: string; code: 2 | 3 } {
  const wanted = parseId(id);
  if (!wanted) return { error: `'${id}' is not an issue id`, code: 2 };
  const holds = (row: Ledger["rows"]["closed"][number]) => row.ids.some((span) => spanCovers(span, wanted));
  const owners = ledger.rows.closed.filter(holds);
  const open = ledger.rows.open.some(holds);
  if (open) return { error: `#${id} is open; only a closed row's criteria cell can move to the archive file`, code: 2 };
  if (owners.length === 0) return { error: `#${id} is not in the closed table`, code: 2 };
  if (owners.length > 1) return { error: `#${id} is owned by ${owners.length} closed rows (L${owners.map((row) => row.line).join(", L")}); merge or split them first`, code: 2 };
  const row = owners[0]!;
  if (row.ids.length !== 1 || row.ids[0]!.start !== row.ids[0]!.end) {
    return { error: `#${id} shares closed row L${row.line} with other ids; split it first (issuemd split ${LEDGER} ${id})`, code: 2 };
  }
  // #385: a closed record already files the criteria items; the cell keeps its pointer, untouched.
  if (row.record && !keepCell) return { unchanged: true };
  const moved = archivedCriteriaPointers(ledger).get(id);
  if (moved && moved.length > 1) {
    return { error: `#${id} has ${moved.length} criteria pointers (${moved.map(({ line }) => `L${line}`).join(", ")}); keep the one naming its frame by hand (W278)`, code: 3 };
  }
  if (moved) return { unchanged: true };
  if (hasMovedSuffix(row.criteria)) {
    return { error: `#${id}'s cell ends with ${movedSuffixOf(row.criteria)!.movedSuffix} but ${sectionName(ledger, "appendix")} has no criteria pointer for it (W278); restore the pointer, or rewrite the cell first: issuemd close ${LEDGER} ${id} --criteria "TEXT"`, code: 3 };
  }
  if (hasLostSuffix(row.criteria)) {
    return { error: `#${id}'s criteria were lost with the archive file (the cell ends with ${lostSuffixOf(row.criteria)!.lostSuffix}); there is nothing to move. Write them first: issuemd close ${LEDGER} ${id} --criteria "TEXT"`, code: 2 };
  }
  if (row.criteria.trim() === "") return { error: `#${id} records no criteria; nothing to move`, code: 2 };
  // A 并入 row's cell is the merge pointer W210 reads (`并入 #N`), not
  // criteria: moving it would hide the target and leave nothing worth moving.
  // The status decides; any other row's text is criteria, whatever it cites.
  if (row.status === ledger.statuses.defaults.merged) {
    return { error: `#${id}'s cell is a merge pointer ('${row.criteria.trim()}'), not criteria; there is nothing to move`, code: 2 };
  }

  const inventory = inventoryCriteriaItemsRecords(ledger);
  const vocabulary = ledgerVocabulary(ledger.lines);
  let text: string;
  if (keepCell) {
    text = row.criteria;
  } else if (summary === false) {
    text = vocabulary.movedSuffix;
  } else if (summary === null) {
    const recorded = criteriaItemsRecordFor(inventory, id, row.criteria);
    const count = recorded?.items.length ?? exactKeptItems(ledger, id, row.criteria)?.length ?? provenCellParts(row.criteria)?.length;
    text = count === undefined ? vocabulary.movedSuffix : vocabulary.movedCount(count);
  } else {
    if (/[\r\n\u2028\u2029]/.test(summary)) return { error: `#${id}: --summary must be one line (a table cell cannot hold a newline)`, code: 2 };
    text = summary.trim();
    if (text === "") return { error: `#${id}: --summary is empty; pass a short text or 'auto'`, code: 2 };
    if (/[\x00-\x08\x0b-\x1f\x7f]/.test(text)) return { error: `#${id}: --summary contains a control character`, code: 2 };
    if (unescapeCell(escapeCell(text)) !== text) {
      return { error: `#${id}: --summary contains '\\|' (a backslash directly before a pipe), which a table cell cannot store without changing it`, code: 2 };
    }
  }
  const next = keepCell || hasMovedSuffix(text) ? text : `${text}${vocabulary.movedSuffix}`;
  const warnings: string[] = [];
  if (!keepCell && [...next].length > [...row.criteria].length) {
    warnings.push(`#${id}: the new cell (${[...next].length} characters) is longer than the original cell (${[...row.criteria].length}); moving it out saves nothing`);
  }

  if (inventory.problems.some((problem) => problem.id === id)) {
    return { error: `#${id}'s criteria items record is malformed or duplicated; repair it first (see 'issuemd check' E131)`, code: 3 };
  }
  const record = inventory.records.find((candidate) => candidate.id === id);
  // A record that no longer fingerprints the cell, or that freezes an
  // unproven split, would move into the frame as if it were truth.
  const dropFirst = `review it, then drop it first: issuemd sync ${LEDGER} --criteria-items --drop-record ${id}`;
  if (record && record.cell !== criteriaCellFingerprint(row.criteria)) {
    return { error: `#${id}'s criteria items record (L${record.start}) is stale: the cell changed after it was written; ${dropFirst}`, code: 3 };
  }
  if (!keepCell && unprovenCriteriaItemsRecords(ledger).some((entry) => entry.id === id)) {
    return { error: `#${id}'s criteria items record (L${record?.start ?? "?"}) matches an unproven split of its cell; ${dropFirst}`, code: 3 };
  }
  const sourceLine = ledger.lines[row.line - 1]!;
  const raw = rawCellAt(sourceLine, 4);
  const payload = [raw, ...(record ? ["", ...ledger.lines.slice(record.start - 1, record.end)] : [])];
  const sourcePayload = [rawCellAt(sourceLine, 4, true), ...payload.slice(1)];
  if (payload.some((line) => /[\r\n]/.test(line))) return { error: `#${id}: the cell contains a CR; normalise the ledger's line endings first`, code: 3 };
  // A cell whose pointer was dropped (`close --criteria
  // --replace-archived-criteria`, or an older client) and that now moves the
  // same criteria again claims the id's newest criteria frame instead of
  // appending a second copy (round 40 §11 B3, dogfood #249). Same means equal
  // items; a byte-identical payload is re-used by the archive writer anyway.
  // A frame without the record this cell carries would lose its proven item
  // boundaries, so such a cell appends.
  const claim = claimableFrame(archive?.(), id, payload, criteriaItemsOf(row.criteria, record?.items), record != null, record?.explicit === true);
  const framePayload = claim?.payload ?? payload;
  const frame: FrameInput = { kind: "criteria", key: id, date, payload: framePayload };

  let lines = [...ledger.lines];
  if (!keepCell) lines[row.line - 1] = replaceCell(lines[row.line - 1]!, 4, next);
  if (record) {
    // The record's own range (one generated blank on each side), as reopen
    // and `--drop-record` reclaim it; two non-blank neighbours keep a blank.
    lines = removeLines(lines, record.removeStart, record.removeEnd - record.removeStart + 1);
    const above = lines[record.removeStart - 2];
    const below = lines[record.removeStart - 1];
    if (above !== undefined && above.trim() !== "" && below !== undefined && below.trim() !== "") {
      lines = insertLines(lines, record.removeStart, [""]);
    }
  }
  try {
    lines = setArchivedPointer(lines, parseLedger(lines.join("\n")), id, payloadSha(framePayload).slice(0, 16), "criteria");
  } catch (error) {
    // The appendix gate's refusal is already the whole sentence (round 13 §2.3).
    return { error: error instanceof AppendixRefusal ? error.message : `#${id}: ${(error as Error).message}`, code: 3 };
  }
  return {
    candidate: lines, frame, summary: next, original: row.criteria, sourcePayload, warnings,
    ...(record ? { record: { start: record.start, end: record.end } } : {}),
    ...(claim ? { claimed: claim.sha256.slice(0, 16) } : {}),
  };
}

/** The id's newest criteria frame, when its items equal `items` and it is not `payload` itself. */
function claimableFrame(
  read: ArchiveRead | undefined,
  id: string,
  payload: readonly string[],
  items: readonly string[],
  recorded: boolean,
  explicit: boolean,
): { payload: string[]; sha256: string } | undefined {
  if (!read?.parsed || read.problem) return undefined;
  const newest = read.parsed.frames.filter((frame) => frame.kind === "criteria" && frame.key === id).at(-1);
  if (!newest || newest.sha256 === payloadSha([...payload])) return undefined;
  const archived = criteriaFramePayload(newest.payload, id);
  if (recorded && !archived.record || Boolean(archived.explicit) !== explicit || archived.cell !== decodeCell(payload[0] ?? "")) return undefined;
  if (!sameCriteriaItems(criteriaItemsOf(archived.cell, archived.record), items)) return undefined;
  return { payload: [...newest.payload], sha256: newest.sha256 };
}

