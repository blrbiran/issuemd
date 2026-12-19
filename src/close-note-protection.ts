import { payloadSha } from "./archive-file.js";
import { anySpelling, escapeRegExp, spellingsOf, VOCABULARIES } from "./vocabulary.js";
import { closeNotePointerLabel, inventoryCloseNotes, type CloseNoteInventory } from "./close-notes.js";
import { archiveInventory, type parseLedger } from "./ledger.js";

const CLOSE_NOTE_WORDS = [...spellingsOf((v) => v.closeNote)];
const heading = anySpelling((v) => new RegExp(String.raw`^ {0,3}### ${escapeRegExp(v.closeNote)} #[1-9]\d*[a-z]?${escapeRegExp(v.open)}\d{4}-\d{2}-\d{2}${escapeRegExp(v.close)}$`));

type Ledger = ReturnType<typeof parseLedger>;

export function hasCloseNoteSignatures(lines: string[]): boolean {
  return lines.some((line) => line.includes("issuemd:close-note") || CLOSE_NOTE_WORDS.some((word) => line.includes(word)) || line.includes("kind=close-note"));
}

/** Protect identifiable frames without treating unrelated appendix prose as history. */
export function closeNoteProtectedLines(ledger: Ledger): Set<number> {
  const protectedLines = new Set<number>();
  const lines = ledger.lines;
  if (!hasCloseNoteSignatures(lines)) return protectedLines;
  const changes = new Int32Array(lines.length + 2);
  const add = (start: number, end: number) => { changes[start]++; changes[Math.min(end + 1, lines.length + 1)]--; };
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
export function closeNotesPreserved(before: Ledger, after: Ledger, expunged?: ReadonlySet<string>, lostNotes?: ReadonlySet<string>): boolean {
  const recorded = inventoryCloseNotes(before);
  const next = inventoryCloseNotes(after);
  // Round 41 E3: `sync --archive-lost` turns exactly these pointers into
  // lost-record lines; each must come back as one, and nothing else changes.
  if (lostNotes && lostNotes.size > 0) {
    const records = new Set(next.lost.map(({ key }) => key));
    if (![...lostNotes].every((key) => records.has(key) && recorded.pointers.some((pointer) => pointer.key === key))) return false;
  }
  const all = lostNotes && lostNotes.size > 0
    ? { ...recorded, pointers: recorded.pointers.filter((pointer) => !lostNotes.has(pointer.key)) }
    : recorded;
  // Round 40 Task 2: `expunge` takes exactly the notes and note pointers of
  // the ids it expunges (an explicit allow-list); every other note must stay.
  // Damaged history (W273) is refused by expunge before it gets here.
  const old = expunged && expunged.size > 0
    ? { ...all, notes: all.notes.filter((note) => !expunged.has(note.id)), pointers: all.pointers.filter((pointer) => !expunged.has(pointer.id)) }
    : all;
  if (expunged && expunged.size > 0 && (all.problems.length > 0 || next.notes.some((note) => expunged.has(note.id)) || next.pointers.some((pointer) => expunged.has(pointer.id)))) return false;
  if (!historyPreserved(before, old, after, next)) return false;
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

/**
 * Round 40 §11 S2: the history is the ledger's frames plus the moved frames
 * its pointers name, and that union must be byte-identical. Frames still in
 * the ledger keep their order and bytes; a frame that left has a pointer with
 * its key and the sha256 prefix of its exact lines (the archive write proved
 * that frame is in the archive file); no pointer disappears and none appears
 * without the frame it names.
 */
function historyPreserved(before: Ledger, old: CloseNoteInventory, after: Ledger, next: CloseNoteInventory): boolean {
  const frameLines = (ledger: Ledger, note: { start: number; end: number }) => ledger.lines.slice(note.start - 1, note.end);
  const union = (ledger: Ledger, inventory: CloseNoteInventory) => {
    const out = new Map<string, string[]>();
    const add = (key: string, sha16: string) => out.set(key, [...out.get(key) ?? [], sha16]);
    for (const note of inventory.notes) add(note.key, payloadSha(frameLines(ledger, note)).slice(0, 16));
    for (const pointer of inventory.pointers) add(pointer.key, pointer.sha16);
    return [...out].map(([key, shas]) => [key, shas.sort()] as const).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  };
  if (JSON.stringify(union(before, old)) !== JSON.stringify(union(after, next))) return false;
  const stays = new Set(next.notes.map((note) => note.key));
  const kept = old.notes.filter((note) => stays.has(note.key)).map((note) => frameLines(before, note));
  if (JSON.stringify(kept) !== JSON.stringify(next.notes.map((note) => frameLines(after, note)))) return false;
  // A moved note is read only under its block's `**外移记录**` label: the
  // label must stay as it was, or become the canonical label for the block's
  // new count (a later move extends the block).
  const labels = (ledger: Ledger, inventory: CloseNoteInventory) => {
    const out = new Map<string, { label?: string; id: string; count: number }>();
    let block: { label?: string; id: string; count: number } | undefined;
    let previous: number | undefined;
    for (const pointer of inventory.pointers) {
      if (!block || previous !== pointer.line - 1) block = { id: pointer.id, count: 0, ...(pointer.labelled ? { label: ledger.lines[pointer.line - 2] } : {}) };
      block.count++;
      previous = pointer.line;
      out.set(pointer.key, block);
    }
    return out;
  };
  const left = labels(before, old);
  const right = labels(after, next);
  for (const [key, was] of left) {
    const now = right.get(key);
    if (!now || (was.label !== undefined && now.label !== was.label && !Object.values(VOCABULARIES).some((vocabulary) => now.label === closeNotePointerLabel(now.id, now.count, vocabulary)))) return false;
  }
  return true;
}
