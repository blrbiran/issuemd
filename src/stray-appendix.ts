import { archivedPointers, archiveInventory, type parseLedger } from "./ledger.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { inventoryCriteriaItemsRecords } from "./criteria-items-record.js";

/**
 * One run of text in 附录 that follows a block issuemd manages and sits under
 * no heading of its own (round 40 spec §6, §11 S4; dogfood #247).
 */
export type StrayRun = {
  /** First and last visible non-blank line of the run (1-based). */
  start: number;
  end: number;
  /** Visible non-blank lines in the run, and their bytes (each line plus its newline). */
  lines: number;
  bytes: number;
  /** The managed block the run follows, for the message (`the close note #519.1`). */
  after: string;
};

/**
 * Only blocks with an end of their own count (S4): close-note frames,
 * criteria-items records, and pointer blocks (their last marker line).
 * Kept-body archives have no end marker issuemd can prove, and a section
 * pointer's following text is the section's own content, so neither starts a
 * run. The run stops at the next heading of any level or the next managed
 * line; fenced, comment and raw-HTML lines are not content. Existing parsers
 * supply every block; nothing here matches a block's lines itself.
 */
export function strayAppendixRuns(ledger: ReturnType<typeof parseLedger>): StrayRun[] {
  const { lines } = ledger;
  const { appendices, masks } = archiveInventory(ledger);
  if (appendices.length === 0) return [];
  const hidden = (line: number) => masks.fenced[line - 1] || masks.rawHtml[line - 1] || masks.comments[line - 1];
  const notes = inventoryCloseNotes(ledger);
  const records = inventoryCriteriaItemsRecords(ledger).records;

  const ends: { end: number; after: string }[] = [];
  const owned = new Set<number>();
  const own = (from: number, to: number) => { for (let line = from; line <= to; line++) owned.add(line); };
  for (const note of notes.notes) {
    own(note.start, note.end);
    ends.push({ end: note.end, after: `the close note #${note.key}` });
  }
  for (const record of records) {
    own(record.start, record.end);
    ends.push({ end: record.end, after: `the criteria items record #${record.id}` });
  }
  // Pointer lines of every kind in appendix pointer blocks, one block per run of adjacent markers.
  const markers = [
    ...notes.pointers.map(({ line, key }) => ({ line, after: `the moved close note #${key}` })),
    ...archivedPointers(ledger).map(({ line, kind, id }) => ({ line, after: `the archived ${kind} pointer #${id}` })),
  ].sort((a, b) => a.line - b.line);
  for (const [index, marker] of markers.entries()) {
    owned.add(marker.line);
    const label = lines[marker.line - 2] ?? "";
    if (label.startsWith("**外移记录")) owned.add(marker.line - 1);
    if (markers[index + 1]?.line !== marker.line + 1) ends.push({ end: marker.line, after: marker.after });
  }

  const headings = new Set(ledger.sections.filter(({ line_start }) => !hidden(line_start)).map(({ line_start }) => line_start));
  const runs: StrayRun[] = [];
  for (const { end, after } of ends.sort((a, b) => a.end - b.end)) {
    const appendix = appendices.find(({ line_start, line_end }) => end > line_start && end <= line_end);
    if (!appendix) continue;
    let start = 0;
    let last = 0;
    let count = 0;
    let bytes = 0;
    for (let line = end + 1; line <= appendix.line_end; line++) {
      if (headings.has(line) || owned.has(line)) break;
      const text = lines[line - 1] ?? "";
      if (hidden(line) || text.trim() === "") continue;
      if (start === 0) start = line;
      last = line;
      count++;
      bytes += Buffer.byteLength(text) + 1;
    }
    if (count > 0) runs.push({ start, end: last, lines: count, bytes, after });
  }
  return runs;
}
