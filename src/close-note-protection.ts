import { inventoryCloseNotes } from "./close-notes.js";
import { archiveInventory, locateArchivePayload, type parseLedger } from "./ledger.js";

type Ledger = ReturnType<typeof parseLedger>;

export function hasCloseNoteSignatures(lines: string[]): boolean {
  return lines.some((line) => line.includes("issuemd:close-note") || line.includes("关闭复核记录"));
}

/** Protect identifiable frames without treating unrelated appendix prose as history. */
export function closeNoteProtectedLines(ledger: Ledger): Set<number> {
  const protectedLines = new Set<number>();
  const lines = ledger.lines;
  if (!hasCloseNoteSignatures(lines)) return protectedLines;
  const changes = new Int32Array(lines.length + 2);
  const add = (start: number, end: number) => { changes[start]++; changes[Math.min(end + 1, lines.length + 1)]--; };
  let start: number | undefined;
  for (let line = 1; line <= lines.length; line++) {
    const text = lines[line - 1]!;
    const signature = /(?:关闭复核记录|issuemd:close-note)/.test(text);
    const end = /issuemd:close-note:end/.test(text);
    if (signature) {
      if (end) { add(start ?? line, line); start = undefined; }
      else if (start == null) start = line;
    }
  }
  if (start != null) add(start, lines.length);
  const archives = archiveInventory(ledger);
  for (const { section, appendix } of archives.archives) {
    const located = locateArchivePayload(ledger, { ...section, line_end: appendix.line_end }, archives.masks);
    const range = located.range;
    if (range?.version === "v3" && range.framingEnd > section.line_end &&
        (archives.masks.fenced[range.framingEnd - 1] || archives.masks.comments[range.framingEnd - 1] || archives.masks.rawHtml[range.framingEnd - 1])) {
      add(range.start, range.framingEnd);
    }
  }
  let active = 0;
  for (let line = 1; line <= lines.length; line++) { active += changes[line]!; if (active > 0) protectedLines.add(line); }
  return protectedLines;
}

/** Prove that existing note frames and any ambiguous history retain their context. */
export function closeNotesPreserved(before: Ledger, after: Ledger): boolean {
  const old = inventoryCloseNotes(before);
  const next = inventoryCloseNotes(after);
  const frames = (ledger: Ledger, notes: typeof old.notes) => notes.map((note) =>
    ledger.lines.slice(note.start - 1, note.end));
  if (JSON.stringify(frames(before, old.notes)) !== JSON.stringify(frames(after, next.notes))) return false;
  if (!old.problems.length && !next.problems.length) return true;
  if (!old.problems.length || !next.problems.length || before.finalNewline !== after.finalNewline) return false;
  const delta = next.problems[0]!.line - old.problems[0]!.line;
  const problems = (inventory: typeof old, offset: number) => inventory.problems.map(({ line, id, message }) => [line - offset, id, message]);
  if (JSON.stringify(problems(old, 0)) !== JSON.stringify(problems(next, delta)) ||
      JSON.stringify(old.reservedIds) !== JSON.stringify(next.reservedIds)) return false;

  const left = archiveInventory(before);
  const right = archiveInventory(after);
  const appendix = left.appendices.find((section) => old.problems[0]!.line > section.line_start && old.problems[0]!.line <= section.line_end);
  if (!appendix) return false;
  const start = appendix.line_start;
  const newStart = start + delta;
  if (!right.appendices.some((section) => section.line_start === newStart)) return false;
  if (JSON.stringify(before.lines.slice(start - 1)) !== JSON.stringify(after.lines.slice(newStart - 1))) return false;
  const context = (inventory: ReturnType<typeof archiveInventory>, from: number) => ({
    masks: [inventory.masks.fenced.slice(from - 1), inventory.masks.comments.slice(from - 1), inventory.masks.rawHtml.slice(from - 1)],
    appendices: inventory.appendices.filter((section) => section.line_end >= from).map((section) => [section.line_start - from, section.line_end - from]),
    archives: inventory.archives.filter(({ section }) => section.line_end >= from).map(({ id, section, appendix: parent }) =>
      [id, section.line_start - from, section.line_end - from, parent.line_start - from, parent.line_end - from]),
    hidden: inventory.hiddenArchives.filter(({ line }) => line >= from).map(({ id, line, mask }) => [id, line - from, mask]),
  });
  return JSON.stringify(context(left, start)) === JSON.stringify(context(right, newStart));
}
