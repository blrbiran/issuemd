import { inventoryCloseNotes } from "./close-notes.js";
import { archiveInventory, type parseLedger } from "./ledger.js";

type Ledger = ReturnType<typeof parseLedger>;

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
