/**
 * Round 41 B3/E3: `sync FILE --archive-lost`. When `<stem>.archive.md` is gone
 * for good, every pointer that leads into it becomes one visible lost-record
 * line (`lostRecordLine`), so archive writes stop refusing and W278 stops
 * reporting what cannot come back. Nothing else changes.
 *
 * Per kind (spec E3):
 * - 附录 body / criteria pointer (closed id): the marker line becomes the
 *   record; a criteria cell ending in （全文已外移） ends in （全文已丢失）.
 * - evidence (in its own open body) and section pointer blocks: the
 *   `**外移记录[ k]**` label and the marker become one record, in place.
 * - close-note pointer block: each marker becomes a record, the label goes.
 * - closed row record pointer (#385): the row loses its pointer and 附录
 *   gains one lost-record line `kind=record` (its members are unknown).
 * - a row `expunge` moved: its `archived-rows` entry goes and 附录 gains one
 *   lost-record line `kind=row`; the id stays retired.
 * - left as they are (their W278 is about more than the missing file): a
 *   marker in a kept body's frozen payload (reopen it first, ruling J1), stray or misplaced markers,
 *   markers without their label, duplicates, a body or criteria pointer on
 *   an open or unknown id, a body pointer beside a kept body.
 * Hidden marker-shaped text (fences, comments, raw HTML) is not a marker and
 * is never touched.
 *
 * `planArchiveLost` is pure: the caller has proved the archive file is
 * missing and that no sibling archive holds the frames.
 */
import { ledgerVocabulary } from "./vocabulary.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { movedRows, setRetiredRows } from "./archived-row.js";
import { archivedRows } from "./archived-rows-marker.js";
import { insertAtAppendixTop, setRowRecord, singleRecordRow } from "./closed-record.js";
import { hasMovedSuffix, movedSuffixOf } from "./criteria-items-record.js";
import { idText, parseId, spanCovers } from "./issue-id.js";
import { checkParsedLedger, misplacedSectionMarkers } from "./ledger-check.js";
import {
  expungedIds,
  archivedPointers, archiveInventory, bodyBlocks, inPlacePointerLabels, parseLedger, inPlaceMarkers, lostRecordLine, lostRecordLines, lostRecordOwner, POINTER_LABEL_LINE,
  sectionName, strayEvidenceMarkers,
  requireWritableAppendix,
} from "./ledger.js";
import { criteriaBoundaryHints, criteriaItemsFromOccurrences, criteriaOccurrences } from "./ledger-edit.js";
import { LEDGER } from "./cli-text.js";

type Ledger = ReturnType<typeof parseLedger>;

/** One pointer recorded as lost; `line` is its line in the ledger as read. */
type LostPointer = { id?: string; kind: string; key: string; sha256: string; line: number };
/** One pointer left as it is, and why. */
type LeftPointer = { id?: string; kind: string; key: string; sha256: string; line: number; reason: string; keptId?: string };

type ArchiveLostPlan = {
  lines: string[];
  lost: LostPointer[];
  left: LeftPointer[];
  /** The evidence/section markers this plan rewrites, for the marker guard. */
  allowDrop: (marker: { kind: string; id: string; sha16: string; line: number }) => boolean;
  /** The close-note pointer keys this plan rewrites, for the close-note history proof. */
  lostNotes: ReadonlySet<string>;
};

const rows = (ledger: Ledger, id: string, table: "open" | "closed") => {
  const parsed = parseId(id);
  return parsed ? ledger.rows[table].filter((row) => row.ids.some((span) => spanCovers(span, parsed))) : [];
};

/** The left reason for a marker frozen in a kept body (round 41 J1): only reopen gets it out. */
function keptBodyLeftReason(id: string): string {
  return `inside kept body #${id} (reopen it first: issuemd reopen ${LEDGER} ${id}, rerun --archive-lost, then close ${id} --keep-body again if you still want it kept)`;
}

/** A closed row's line whose cell said its text moved, now saying it is lost. Without that the summary would read as the criteria (W278). */
function sayLost(line: string, criteria: string): string {
  const spelled = movedSuffixOf(criteria);
  const at = spelled ? line.lastIndexOf(spelled.movedSuffix) : -1;
  if (!spelled || at < 0 || !/^[ \t]*\|?[ \t]*$/.test(line.slice(at + spelled.movedSuffix.length))) return line;
  return line.slice(0, at) + spelled.lostSuffix + line.slice(at + spelled.movedSuffix.length);
}

export function planArchiveLost(ledger: Ledger, lines: readonly string[], archiveName: string, today: string): ArchiveLostPlan {
  const replace = new Map<number, string>();
  const remove = new Set<number>();
  const lost: LostPointer[] = [];
  const left: LeftPointer[] = [];
  const dropped = new Set<string>();
  const lostNotes = new Set<string>();
  const record = (entry: Omit<LostPointer, "sha256"> & { sha16: string }) => {
    const { sha16, ...rest } = entry;
    replace.set(entry.line, lostRecordLine(entry.kind, entry.key, sha16, archiveName, today, ledgerVocabulary(lines)));
    lost.push({ ...rest, sha256: sha16 });
  };
  const leave = (entry: Omit<LeftPointer, "sha256"> & { sha16: string }) => {
    const { sha16, ...rest } = entry;
    left.push({ ...rest, sha256: sha16 });
  };

  // 附录 body and criteria pointers: one per (kind, id), on a closed id.
  const inventory = archiveInventory(ledger);
  const kept = new Set(inventory.archives.map(({ id }) => id));
  const byKindId = new Map<string, ReturnType<typeof archivedPointers>>();
  for (const pointer of archivedPointers(ledger)) {
    const group = `${pointer.kind}\0${pointer.id}`;
    byKindId.set(group, [...(byKindId.get(group) ?? []), pointer]);
  }
  for (const own of byKindId.values()) {
    const { kind, id } = own[0]!;
    const closed = rows(ledger, id, "closed").length > 0;
    const open = rows(ledger, id, "open").length > 0;
    const why = own.length > 1 ? `#${id} has ${own.length} ${kind} pointers; keep the one for the current frame`
      : open ? `#${id} is open but ${sectionName(ledger, "appendix")} still has its ${kind} pointer`
      : !closed ? `#${id} is not in the ledger`
      : kind === "body" && kept.has(id) ? `#${id} has both a kept-body archive and a body pointer`
      : undefined;
    for (const pointer of own) {
      const entry = { id, kind, key: id, sha16: pointer.sha16, line: pointer.line };
      if (why) { leave({ ...entry, reason: why }); continue; }
      record(entry);
    }
    if (why || kind !== "criteria") continue;
    // The cell that says its text moved now says it is lost.
    const row = ledger.rows.closed.find((candidate) => candidate.ids.length === 1 &&
      candidate.ids[0]!.start === candidate.ids[0]!.end && idText(candidate.ids[0]!) === id);
    if (!row || !hasMovedSuffix(row.criteria)) continue;
    replace.set(row.line, sayLost(lines[row.line - 1]!, row.criteria));
  }

  // In-place markers: evidence in its own open body, section under its heading.
  const strays = strayEvidenceMarkers(ledger);
  const stray = new Set(strays.map(({ line }) => line));
  const misplaced = new Set(misplacedSectionMarkers(ledger).map(({ line }) => line));
  const markers = inPlaceMarkers(ledger);
  const copies = new Map<string, number>();
  for (const marker of markers) {
    if (marker.inKeptBody) continue;
    const group = `${marker.kind}\0${marker.id}\0${marker.sha16}`;
    copies.set(group, (copies.get(group) ?? 0) + 1);
  }
  const labels = inPlacePointerLabels(ledger);
  const blockedLabels = new Set(markers.flatMap(({ kind, id, sha16, line }) => {
    const label = labels.get(line);
    return label !== undefined && (stray.has(line) || misplaced.has(line) || (copies.get(`${kind}\0${id}\0${sha16}`) ?? 0) > 1)
      ? [label] : [];
  }));
  for (const marker of markers) {
    const { kind, id, sha16, line } = marker;
    const label = labels.get(line);
    const entry = { ...(kind === "section" ? {} : { id }), kind, key: id, sha16, line };
    const count = copies.get(`${kind}\0${id}\0${sha16}`) ?? 0;
    const why = marker.inKeptBody ? keptBodyLeftReason(marker.keptId ?? id)
      : stray.has(line) ? `the evidence marker for #${id} sits outside #${id}'s own open body`
      : misplaced.has(line) ? "the section marker does not follow the heading of the section it was moved from"
      : count > 1 ? `the ${kind} marker appears ${count} times; keep one`
      : label === undefined ? `no **${ledgerVocabulary(lines).pointer}** line directly above the marker`
      : blockedLabels.has(label) ? "another marker in the same pointer block could not be converted"
      : undefined;
    if (why) { leave({ ...entry, reason: why, ...(marker.inKeptBody ? { keptId: marker.keptId ?? id } : {}) }); continue; }
    record(entry);
    remove.add(label!);
    dropped.add(`${kind}\0${id}\0${sha16}\0${line}`);
  }
  // A stray evidence marker outside every body is not an in-place marker; it is still W278.
  const listed = new Set(markers.map(({ line }) => line));
  for (const { id, sha16, line } of strays) {
    if (listed.has(line)) continue;
    leave({ id, kind: "evidence", key: id, sha16, line, reason: `the evidence marker for #${id} sits outside #${id}'s own open body` });
  }

  // Close-note pointer blocks: a label line, then one marker per moved note.
  const notes = inventoryCloseNotes(ledger);
  const keyCount = new Map<string, number>();
  for (const { key } of [...notes.notes, ...notes.pointers]) keyCount.set(key, (keyCount.get(key) ?? 0) + 1);
  const blocks: (typeof notes.pointers)[] = [];
  for (const pointer of notes.pointers) {
    const block = blocks.at(-1);
    if (block && block.at(-1)!.line === pointer.line - 1) block.push(pointer);
    else blocks.push([pointer]);
  }
  for (const block of blocks) {
    const first = block[0]!;
    const labelled = first.labelled && POINTER_LABEL_LINE.test(lines[first.line - 2] ?? "");
    const duplicate = block.find(({ key }) => (keyCount.get(key) ?? 0) > 1);
    const why = !labelled ? `the close-note pointer block has no **${ledgerVocabulary(lines).pointer}** label line`
      : duplicate ? `the block holds duplicate close note key ${duplicate.key}`
      : undefined;
    for (const { id, key, sha16, line } of block) {
      const entry = { id, kind: "close-note", key, sha16, line };
      if (why) { leave({ ...entry, reason: why }); continue; }
      record(entry);
      lostNotes.add(key);
    }
    if (!why) remove.add(first.line - 1);
  }

  // #385: a closed row's record pointer; the record (and every member) went with the file.
  const recordLines: string[] = [];
  for (const row of ledger.rows.closed) {
    if (!row.record) continue;
    const entry = { id: row.record.id, kind: "record", key: row.record.id, sha16: row.record.sha16, line: row.line };
    if (!singleRecordRow(row) || row.record.count > 1 || idText(row.ids[0]!) !== row.record.id) {
      leave({ ...entry, reason: `#${row.record.id}'s record pointer is not alone on its own single-id row` });
      continue;
    }
    replace.set(row.line, sayLost(setRowRecord(lines[row.line - 1]!, undefined), row.criteria));
    lost.push({ id: entry.id, kind: "record", key: entry.key, sha256: entry.sha16, line: row.line });
    recordLines.push("", lostRecordLine("record", entry.key, entry.sha16, archiveName, today, ledgerVocabulary(lines)));
  }

  // A row in the archive file went with it: the marker goes, the id stays
  // retired, and 附录 gains the line that says so.
  const { rows: rowsThere, line: markerLine } = archivedRows(ledger);
  for (const [id, sha256] of movedRows(ledger)) {
    lost.push({ id, kind: "row", key: id, sha256, line: markerLine! });
    recordLines.push("", lostRecordLine("row", id, sha256, archiveName, today, ledgerVocabulary(lines)));
  }

  let out: string[] = [];
  lines.forEach((text, index) => {
    const line = index + 1;
    if (remove.has(line)) return;
    out.push(replace.get(line) ?? text);
  });
  if (recordLines.length > 0) {
    const parsed = parseLedger(out.join("\n"));
    out = insertAtAppendixTop(out, parsed, recordLines, requireWritableAppendix(ledger, parsed));
  }
  if (rowsThere.size > 0) {
    out = setRetiredRows(out, expungedIds(ledger).ownedIds, new Map());
  }
  const byLine = (a: { line: number }, b: { line: number }) => a.line - b.line;
  return {
    lines: out,
    lost: lost.sort(byLine),
    left: left.sort(byLine),
    allowDrop: (marker) => dropped.has(`${marker.kind}\0${marker.id}\0${marker.sha16}\0${marker.line}`),
    lostNotes,
  };
}

/**
 * The 附录 lost-record lines that belong to #id (round 41 E3): its body and
 * criteria records and its close-note records, in file order.
 */
export function lostRecordsFor(ledger: Ledger, id: string): { line: number; kind: string; key: string; text: string }[] {
  const records = lostRecordLines(ledger);
  if (records.length === 0) return [];
  const { appendices } = archiveInventory(ledger);
  return records.filter((record) => record.kind !== "evidence" && lostRecordOwner(record) === id &&
    appendices.some(({ line_start, line_end }) => record.line > line_start && record.line <= line_end));
}

/** True when 附录 records #id's body as lost (round 41 E3): reopen then rebuilds a skeleton. */
export function hasLostBody(ledger: Ledger, id: string): boolean {
  // A lost record (#385) took the body backup with it.
  return lostRecordsFor(ledger, id).some(({ kind }) => kind === "body" || kind === "record");
}

/** `#2 evidence 2 sha256=…` (a section has no id). */
export function describeLostPointer({ id, kind, key, sha256 }: { id?: string; kind: string; key: string; sha256: string }): string {
  return `${id === undefined ? "" : `#${id} `}${kind} ${key} sha256=${sha256}`;
}

/** What the loss leaves a person to do or to know, beyond the list of pointers. */
export function lossSummary(ledger: Ledger, lost: readonly LostPointer[]): string {
  const gone = lost.filter(({ kind }) => kind === "row").map(({ id }) => `#${id}`);
  const ids = new Set(lost.map(({ id }) => id));
  const rewrite = ledger.rows.closed.filter((row) => singleRecordRow(row) && hasMovedSuffix(row.criteria) && ids.has(idText(row.ids[0]!))).map((row) => `#${idText(row.ids[0]!)}`);
  return (gone.length > 0 ? `these closed rows are gone with it, and no longer counted: ${gone.join(", ")}\n` : "") +
    (rewrite.length > 0 ? `write these criteria again before a reopen: ${rewrite.join(", ")} (issuemd close ${LEDGER} ID --criteria "TEXT")\n` : "");
}

/** The check codes that say how an open body's criteria read (final review C1). */
const CRITERIA_CODES = new Set(["W206", "W261", "W264", "W268", "W281", "W285"]);

/**
 * Per open id, how its criteria read: items, boundary hints, and the
 * criteria diagnostics the ledger check emits for it (code + message, line
 * numbers masked since the rewrite shifts lines).
 */
function criteriaProjections(ledger: Ledger): Map<string, string> {
  const diagnostics = new Map<string, string[]>();
  for (const { code, id, message } of checkParsedLedger(ledger, "-").warnings) {
    if (!id || !CRITERIA_CODES.has(code)) continue;
    diagnostics.set(id, [...(diagnostics.get(id) ?? []), `${code} ${message.replace(/\bL\d+\b/gu, "L?")}`]);
  }
  const map = new Map<string, string>();
  for (const block of bodyBlocks(ledger)) {
    const id = idText(block.id);
    if (rows(ledger, id, "open").length === 0 || map.has(id)) continue;
    const body = ledger.lines.slice(block.line, block.end);
    map.set(id, JSON.stringify({
      items: criteriaItemsFromOccurrences(criteriaOccurrences(body)) ?? null,
      hints: criteriaBoundaryHints(body).map(({ detail }) => detail),
      diagnostics: (diagnostics.get(id) ?? []).sort(),
    }));
  }
  return map;
}

/**
 * Final review C1 backstop: the open ids whose criteria items, boundary
 * hints or criteria diagnostics (W206 W261 W264 W268 W281 W285) would differ
 * in `afterLines`. `--archive-lost` must never change criteria; any id
 * listed here refuses the whole write.
 */
export function criteriaProjectionChanges(before: Ledger, afterLines: readonly string[]): string[] {
  const was = criteriaProjections(before);
  const now = criteriaProjections(parseLedger(afterLines.join("\n")));
  return [...new Set([...was.keys(), ...now.keys()])].filter((id) => was.get(id) !== now.get(id));
}
