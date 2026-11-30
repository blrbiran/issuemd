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
  const metadata = /^ {0,3}<!-- issuemd:close-note:v1 .* -->$/;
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
  const archives = archiveInventory(ledger);
  for (const { section, appendix } of archives.archives) {
    const heading = section.line_start;
    if (lines[heading]?.trim() !== "<!-- issuemd:kept-body:v3 -->" || lines[heading + 1]?.trim() !== "<!-- issuemd:kept-body:start -->") continue;
    const countText = /^<!-- issuemd:kept-body:lines:(0|[1-9]\d*) -->$/.exec(lines[heading + 2] ?? "")?.[1];
    const count = countText == null ? NaN : Number(countText);
    if (!Number.isSafeInteger(count)) continue;
    const start = heading + 4;
    const end = start + count + 1;
    if (end <= section.line_end || end > appendix.line_end || lines[end - 2] !== "" || lines[end - 1] !== "<!-- issuemd:kept-body:end -->") continue;
    if ([end - 1, end].some((line) => archives.masks.fenced[line - 1] || archives.masks.comments[line - 1] || archives.masks.rawHtml[line - 1])) add(start, end);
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
