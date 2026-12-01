import { inventoryCloseNotes } from "./close-notes.js";
import { archiveInventory, type parseLedger } from "./ledger.js";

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
  const heading = /^ {0,3}### 关闭复核记录 #[1-9]\d*[a-z]?（\d{4}-\d{2}-\d{2}）$/;
  const metadata = /^ {0,3}<!-- issuemd:close-note:v1 (?:(?!-->).)* -->$/;
  const endMarker = /^ {0,3}<!-- issuemd:close-note:end -->$/;
  for (let index = 0; index < lines.length; index++) {
    const text = lines[index]!;
    if (!heading.test(text) && !metadata.test(text) && !endMarker.test(text)) continue;
    add(index + 1, index + 1);
    if (!heading.test(text) || !metadata.test(lines[index + 1] ?? "")) continue;
    const count = Number(/(?:^| )lines=([1-9]\d*)(?: | -->)/.exec(lines[index + 1]!)?.[1]);
    const fence = lines[index + 2];
    if (!Number.isSafeInteger(count) || count < 1 || !fence || !/^~{3,}$/.test(fence)) continue;
    const close = index + 3 + count;
    if (close + 1 >= lines.length || lines[close] !== fence || !endMarker.test(lines[close + 1]!)) continue;
    if (lines.slice(index + 3, close).some((line) => (/^ {0,3}(~{3,})/.exec(line)?.[1]?.length ?? 0) >= fence.length)) continue;
    add(index + 1, close + 2);
    index = close + 1;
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
  const first = old.problems[0]!.line;
  const appendix = left.appendices.find((section) => first > section.line_start && first <= section.line_end);
  if (!appendix) return false;
  // Protect the damaged history from the last intact boundary before it to
  // EOF (dogfood #202). Earlier boundaries are the appendix heading and the end
  // of a valid note frame or archive that does not contain the problem; a
  // boundary inside a fence/comment/raw HTML, or inside a frame that reaches
  // the problem, is skipped. A block inserted above that boundary (a new note,
  // a kept-body archive, moved evidence) leaves every damaged byte and its
  // masks where they were, so it is allowed; the caller already proved the
  // inserted frames and the problem list. Anything at or after the boundary
  // must be byte-identical, shifted by `delta`.
  const masked = (line: number) => left.masks.fenced[line - 1] || left.masks.comments[line - 1] || left.masks.rawHtml[line - 1];
  const containers = [
    ...old.notes.map((note) => [note.start, note.end] as const),
    ...left.archives.map(({ section }) => [section.line_start, section.line_end] as const),
  ];
  const candidates = [appendix.line_start, ...containers.map(([, end]) => end)]
    .filter((line) => line >= appendix.line_start && line < first)
    .sort((a, b) => b - a);
  const start = candidates.find((line) => (line === appendix.line_start || !masked(line)) &&
    !containers.some(([from, to]) => from <= line && to > line)) ?? appendix.line_start;
  const newStart = start + delta;
  if (newStart < 1 || before.lines[start - 1] !== after.lines[newStart - 1]) return false;
  if (!right.appendices.some((section) => section.line_start <= newStart && section.line_end >= newStart &&
      section.line_end - newStart >= appendix.line_end - start)) return false;
  // The protected region R runs from the boundary to the last non-blank line;
  // the trailing blanks T stay at EOF. One block may be appended between R and
  // T (close --keep-body puts its archive at the end of 附录), so the new tail
  // must be R + inserted + T with R and T byte-identical.
  const oldTail = before.lines.slice(start - 1);
  const newTail = after.lines.slice(newStart - 1);
  let r = oldTail.length;
  while (r > 1 && oldTail[r - 1]!.trim() === "") r--;
  const trailing = oldTail.slice(r);
  if (newTail.length < oldTail.length ||
      JSON.stringify(newTail.slice(0, r)) !== JSON.stringify(oldTail.slice(0, r)) ||
      JSON.stringify(newTail.slice(newTail.length - trailing.length)) !== JSON.stringify(trailing)) return false;
  const until = (from: number) => from + r - 1;
  const clip = (line: number, from: number) => Math.min(Math.max(line, from), until(from)) - from;
  const context = (inventory: ReturnType<typeof archiveInventory>, from: number) => ({
    masks: [inventory.masks.fenced.slice(from - 1, until(from)), inventory.masks.comments.slice(from - 1, until(from)), inventory.masks.rawHtml.slice(from - 1, until(from))],
    appendices: inventory.appendices.filter((section) => section.line_end >= from && section.line_start <= until(from))
      .map((section) => [clip(section.line_start, from), clip(section.line_end, from)]),
    archives: inventory.archives.filter(({ section }) => section.line_end >= from && section.line_start <= until(from)).map(({ id, section, appendix: parent }) =>
      [id, clip(section.line_start, from), clip(section.line_end, from), clip(parent.line_start, from), clip(parent.line_end, from)]),
    hidden: inventory.hiddenArchives.filter(({ line }) => line >= from && line <= until(from)).map(({ id, line, mask }) => [id, line - from, mask]),
  });
  return JSON.stringify(context(left, start)) === JSON.stringify(context(right, newStart));
}
