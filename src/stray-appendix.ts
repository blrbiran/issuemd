import { APPENDIX_AUTO, archivedPointers, archiveInventory, lostRecordLines, type parseLedger } from "./ledger.js";
import { spellingsOf } from "./vocabulary.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { inventoryCriteriaItemsRecords } from "./criteria-items-record.js";

const POINTER_PREFIXES = [...spellingsOf((v) => `**${v.pointer}`)];
const startsWithPointerLabel = (text: string) => POINTER_PREFIXES.some((prefix) => text.startsWith(prefix));

/**
 * One run of text in 附录 that follows a block issuemd manages and sits under
 * no heading of its own (round 40 spec §6, §11 S4; dogfood #247).
 */
type StrayRun = {
  /** First and last visible non-blank line of the run (1-based). */
  start: number;
  end: number;
  /**
   * The whole range L<start>..L<end>: every line in it (blank, fenced, comment
   * and raw HTML lines included, since `section --drop` removes them too) and
   * its bytes (each line plus its newline). `textLines` counts only the visible
   * non-blank ones (round 41 A10).
   */
  totalLines: number;
  textLines: number;
  totalBytes: number;
  /** The managed block the run follows, for the message (`the close note #519.1`). */
  after: string;
  /** Half-open physical gap, including hidden records outside the visible range. */
  gap: { from: number; to: number; next: "peer" | "nested-heading" | "managed" | "appendix-end" };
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
const runsByLines = new WeakMap<readonly string[], readonly StrayRun[]>();

export function strayAppendixRuns(ledger: ReturnType<typeof parseLedger>): readonly StrayRun[] {
  const cached = runsByLines.get(ledger.lines);
  if (cached) return cached;
  const runs = scanStrayAppendixRuns(ledger);
  runsByLines.set(ledger.lines, runs);
  return runs;
}

function scanStrayAppendixRuns(ledger: ReturnType<typeof parseLedger>): StrayRun[] {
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
    if (startsWithPointerLabel(label)) owned.add(marker.line - 1);
    if (markers[index + 1]?.line !== marker.line + 1) ends.push({ end: marker.line, after: marker.after });
  }
  // Round 41 E3: a lost-record line is managed. One that replaced a 附录
  // pointer block ends a block as that pointer did; one that replaced a
  // section pointer is followed by the section's own content, as before.
  const lost = appendixLostRecords(ledger);
  for (const [index, record] of lost.entries()) {
    owned.add(record.line);
    if (record.kind === "section" || record.kind === "evidence") continue;
    if (lost[index + 1]?.line !== record.line + 1) ends.push({ end: record.line, after: `the lost ${record.kind} record #${record.key}` });
  }

  // The auto marker is issuemd's own line wherever a writer left it (a legacy
  // close puts it after the frames it created 附录 for): never stray text.
  for (const appendix of appendices) {
    for (let line = appendix.line_start + 1; line <= appendix.line_end; line++) {
      if (lines[line - 1] === APPENDIX_AUTO && !hidden(line)) owned.add(line);
    }
  }
  const headings = new Map(ledger.sections.map(({ line_start, level }) => [line_start, level]));
  const runs: StrayRun[] = [];
  const appendixAt = orderedAppendixLookup(appendices);
  for (const { end, after } of ends.sort((a, b) => a.end - b.end)) {
    const appendix = appendixAt(end);
    if (!appendix) continue;
    let start = 0;
    let last = 0;
    let count = 0;
    let boundary = end + 1;
    for (; boundary <= appendix.line_end; boundary++) {
      if (headings.has(boundary) || owned.has(boundary)) break;
      const text = lines[boundary - 1] ?? "";
      if (hidden(boundary) || text.trim() === "") continue;
      if (start === 0) start = boundary;
      last = boundary;
      count++;
    }
    if (count === 0) continue;
    let totalBytes = 0;
    for (let line = start; line <= last; line++) totalBytes += Buffer.byteLength(lines[line - 1] ?? "") + 1;
    const heading = headings.get(boundary);
    const next = boundary > appendix.line_end ? "appendix-end" : heading !== undefined
      ? heading > 3 ? "nested-heading" : "peer"
      : "managed";
    runs.push({ start, end: last, totalLines: last - start + 1, textLines: count, totalBytes, after,
      gap: { from: end + 1, to: boundary, next } });
  }
  return runs;
}

/**
 * The last line of the appendix's intro prose, or undefined when it has none
 * (round 40 fix wave; whole-branch review of W284). The intro is the run of
 * visible, non-blank lines directly under `## 附录` (blank lines between them
 * included) before the first heading, managed block, issuemd marker or
 * fence/comment/raw-HTML line; APPENDIX_AUTO right under the heading is
 * skipped. Writes that put a managed block at the top of 附录 insert it after
 * this line, so the intro is not displaced below the block and turned into
 * W284 stray text. Only the single visible 附录 is considered.
 */
export function appendixIntroEnd(ledger: ReturnType<typeof parseLedger>): number | undefined {
  const { lines } = ledger;
  const { appendices, masks, archives } = archiveInventory(ledger);
  if (appendices.length !== 1) return undefined;
  const appendix = appendices[0]!;
  const hidden = (line: number) => masks.fenced[line - 1] || masks.rawHtml[line - 1] || masks.comments[line - 1];
  const notes = inventoryCloseNotes(ledger);
  const managed = new Set<number>();
  const own = (from: number, to: number) => { for (let line = from; line <= to; line++) managed.add(line); };
  for (const note of notes.notes) own(note.start, note.end);
  for (const problem of notes.problems) managed.add(problem.line);
  for (const record of inventoryCriteriaItemsRecords(ledger).records) own(record.start, record.end);
  for (const { section } of archives) own(section.line_start, section.line_end);
  for (const { line } of [...notes.pointers, ...archivedPointers(ledger), ...appendixLostRecords(ledger)]) managed.add(line);
  const headings = new Set(ledger.sections.map(({ line_start }) => line_start));
  let end: number | undefined;
  for (let line = appendix.line_start + 1; line <= appendix.line_end; line++) {
    const text = lines[line - 1] ?? "";
    if (text.trim() === "") continue;
    if (end === undefined && line === appendix.line_start + 1 && text === APPENDIX_AUTO) continue;
    if (headings.has(line) || managed.has(line) || hidden(line) || text.includes("<!-- issuemd:") || startsWithPointerLabel(text)) break;
    end = line;
  }
  return end;
}

/**
 * The line a managed block goes after at the top of the one 附录: its intro
 * prose, else the auto marker right under the heading, else the heading. The
 * one rule every writer shares, so nothing it writes leaves the marker or the
 * intro below a block (W284).
 */
export function appendixTopAnchor(ledger: ReturnType<typeof parseLedger>, appendixLine: number): number {
  return appendixIntroEnd(ledger) ?? (ledger.lines[appendixLine] === APPENDIX_AUTO ? appendixLine + 1 : appendixLine);
}

/** Each consumer supplies increasing physical lines; appendix sections are
 * disjoint and already in document order. */
function orderedAppendixLookup(appendices: ReturnType<typeof archiveInventory>["appendices"]) {
  let at = 0;
  return (line: number) => {
    while (at < appendices.length && appendices[at]!.line_end < line) at++;
    const section = appendices[at];
    return section && line > section.line_start ? section : undefined;
  };
}

/** Lost-record lines in the 附录 (round 41 E3), in file order. */
function appendixLostRecords(ledger: ReturnType<typeof parseLedger>): { line: number; kind: string; key: string }[] {
  const appendixAt = orderedAppendixLookup(archiveInventory(ledger).appendices);
  return lostRecordLines(ledger).filter(({ line }) => appendixAt(line));
}
