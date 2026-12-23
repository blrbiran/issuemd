import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { ARCHIVE_HEADER, archiveNameOf, payloadSha, serializeArchiveFrame, type FrameInput } from "../src/archive-file.js";
import { closeNotePointerLabel, inventoryCloseNotes } from "../src/close-notes.js";
import { closeNotePointerLine } from "../src/record-pointer.js";
import { criteriaItemsFromCell, criteriaItemsRecordFor, inventoryCriteriaItemsRecords } from "../src/criteria-items-record.js";
import { insertLines, rawCellAt, removeLines, replaceCell, setArchivedPointer } from "../src/ledger-edit.js";
import { rowHolding } from "../src/issue-id.js";
import { parseLedger } from "../src/ledger.js";
import { ledgerVocabulary, type Vocabulary } from "../src/vocabulary.js";

/**
 * Ledgers as builds before 0.2.0 left them: attachments moved to the archive
 * file one kind at a time, each with its own pointer in 附录. The verbs that
 * wrote this form are gone (round 28); every reader and `compact
 * --closed-records` still take it, so tests build it here, byte for byte as
 * those verbs did (`tests/fixtures/legacy-archive` holds their real output).
 */
const DATE = "2026-12-05";

/** Append frames to the ledger's companion, creating it when there is none. */
export function appendLegacyFrames(path: string, frames: readonly FrameInput[], words: Vocabulary): void {
  const archive = path.replace(/[^/\\]+$/u, archiveNameOf(path)!);
  const head = existsSync(archive) ? readFileSync(archive, "utf8") : `${ARCHIVE_HEADER(basename(path), words).join("\n")}\n`;
  writeFileSync(archive, head + frames.map((frame) => `\n${serializeArchiveFrame(frame, words).join("\n")}\n`).join(""));
}

/** Move `id`'s close notes, all but the newest `keepLatest`, out of 附录 behind one labelled pointer block. */
export function legacyNotesMoved(path: string, id: string, keepLatest = 0): string[] {
  const text = readFileSync(path, "utf8");
  const lines = text.split("\n");
  const ledger = parseLedger(text);
  const words = ledgerVocabulary(ledger.lines);
  const { notes, pointers } = inventoryCloseNotes(ledger);
  const own = notes.filter((note) => note.id === id).sort((a, b) => a.start - b.start);
  const moving = own.slice(0, own.length - keepLatest);
  if (moving.length === 0) throw new Error(`#${id} has no close note to move`);
  const frames = moving.map((note): FrameInput => ({ kind: "close-note", key: note.key, date: DATE, payload: lines.slice(note.start - 1, note.end) }));
  const markers = frames.map(({ key, payload }) => closeNotePointerLine(key, payloadSha(payload).slice(0, 16)));
  const block = pointers.filter((pointer) => pointer.id === id);
  const label = closeNotePointerLabel(id, block.length + moving.length, words);
  const kept = block.length > 0 ? moving : moving.slice(1);
  const gone = new Set<number>();
  for (const note of moving) for (let at = note.start - 1; at < note.end; at++) gone.add(at);
  // A frame removed without a replacement takes the blank line after it (before it, at the end of the file).
  for (const note of kept) gone.add(lines[note.end]?.trim() === "" && note.end < lines.length - 1 ? note.end : note.start - 2);
  const out = lines.flatMap((line, at) => {
    if (block.length > 0 && at === block[0]!.line - 2) return [label];
    if (block.length > 0 && at === block.at(-1)!.line - 1) return [line, ...markers];
    if (block.length === 0 && at === moving[0]!.start - 1) return [label, ...markers];
    return gone.has(at) ? [] : [line];
  });
  writeFileSync(path, out.join("\n"));
  appendLegacyFrames(path, frames, words);
  return moving.map(({ key }) => key);
}

/**
 * Move closed `id`'s criteria cell, and its items record when 附录 holds one,
 * to a `kind=criteria` frame: the row keeps `summary` and the moved marker.
 * `summary` "" leaves the marker alone; without one the cell reads `N 条判据`.
 */
export function legacyCriteriaMoved(path: string, id: string, summary?: string): void {
  const text = readFileSync(path, "utf8");
  const ledger = parseLedger(text);
  const words = ledgerVocabulary(ledger.lines);
  const row = rowHolding(ledger.rows.closed, id);
  if (!row) throw new Error(`#${id} has no closed row`);
  const record = criteriaItemsRecordFor(inventoryCriteriaItemsRecords(ledger), id, row.criteria);
  const count = (record?.items ?? criteriaItemsFromCell(row.criteria).items).length;
  const short = summary ?? (words.movedSuffix.startsWith("（") ? `${count} 条判据` : `${count} criteria`);
  const payload = [rawCellAt(ledger.lines[row.line - 1]!, 4), ...(record ? ["", ...ledger.lines.slice(record.start - 1, record.end)] : [])];
  let lines = [...ledger.lines];
  lines[row.line - 1] = replaceCell(lines[row.line - 1]!, 4, `${short}${words.movedSuffix}`);
  if (record) {
    lines = removeLines(lines, record.removeStart, record.removeEnd - record.removeStart + 1);
    if (lines[record.removeStart - 2]?.trim() && lines[record.removeStart - 1]?.trim()) lines = insertLines(lines, record.removeStart, [""]);
  }
  lines = setArchivedPointer(lines, parseLedger(lines.join("\n")), id, payloadSha(payload).slice(0, 16), "criteria");
  writeFileSync(path, lines.join("\n"));
  appendLegacyFrames(path, [{ kind: "criteria", key: id, date: DATE, payload }], words);
}
