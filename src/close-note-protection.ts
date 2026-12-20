import { payloadSha } from "./archive-file.js";
import { anySpelling, escapeRegExp, spellingsOf, VOCABULARIES } from "./vocabulary.js";
import { closeNotePointerLabel, closeNoteProblemName, closeNoteProblemText, damagedHistoryHint, damagedHistoryStart, inventoryCloseNotes, type CloseNoteInventory, type Problem } from "./close-notes.js";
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

/**
 * Prove that existing note frames keep their history and that damaged
 * history keeps its context: the union proof and the damaged region, both.
 * The write gate runs the two halves on different views (round 16 §2.2).
 */
export function closeNotesPreserved(before: Ledger, after: Ledger, expunged?: ReadonlySet<string>, lostNotes?: ReadonlySet<string>): boolean {
  return closeNoteHistoryKept(before, after, expunged, lostNotes) && damagedRegionChange(before, after, expunged) === undefined;
}

/**
 * The history half (round 40 S2): the frames in the ledger and those its
 * pointers name are the same, byte for byte; no pointer or frame of another
 * id disappears; no problem appears. While the history is damaged, the ids it
 * reserves stay reserved (a set: the inventory's order means nothing,
 * round 16 §2.4). Where the bytes sit is `damagedRegionChange`'s question.
 */
export function closeNoteHistoryKept(before: Ledger, after: Ledger, expunged?: ReadonlySet<string>, lostNotes?: ReadonlySet<string>): boolean {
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
  // Damage to their history (W273) is refused by expunge before it gets here
  // (round 15 §2.2); another id's damage is protected as for any write.
  const old = expunged && expunged.size > 0
    ? { ...all, notes: all.notes.filter((note) => !expunged.has(note.id)), pointers: all.pointers.filter((pointer) => !expunged.has(pointer.id)),
      // Their ids are no longer reserved by notes either (round 15, N7).
      reservedIds: all.reservedIds.filter((id) => !expunged.has(id)) }
    : all;
  if (expunged && expunged.size > 0 && (all.problems.some(({ id }) => id === undefined || expunged.has(id)) || next.notes.some((note) => expunged.has(note.id)) || next.pointers.some((pointer) => expunged.has(pointer.id)))) return false;
  if (!historyPreserved(before, old, after, next)) return false;
  if (!old.problems.length) return !next.problems.length;
  const ids = (inventory: CloseNoteInventory) => JSON.stringify([...new Set(inventory.reservedIds)].sort());
  return ids(old) === ids(next);
}

/**
 * Whether a write changed damaged close-note history (dogfood #202; round 16
 * §2.1): from `damagedHistoryStart` to the last non-blank line the bytes, the
 * problems and their masks must be as they were, shifted by what the write
 * added or removed above; one block may be appended after them, before the
 * trailing blanks. The answer is the problem that bounds the region (the
 * first), so a refusal names it; undefined when there is no damage before the
 * write or the region is kept. `removed`: ids the write takes away (expunge),
 * whose frames cannot be its boundary. The one rule for every writer: the
 * write gate runs it on the bytes it writes.
 */
export function damagedRegionChange(before: Ledger, after: Ledger, removed?: ReadonlySet<string>): Problem | undefined {
  const old = inventoryCloseNotes(before);
  const first = old.problems[0];
  if (!first) return undefined;
  const next = inventoryCloseNotes(after);
  if (!next.problems.length || before.finalNewline !== after.finalNewline) return first;
  const delta = next.problems[0]!.line - first.line;
  const problems = (inventory: CloseNoteInventory, offset: number) => inventory.problems.map(({ line, id, message }) => [line - offset, id, message]);
  if (JSON.stringify(problems(old, 0)) !== JSON.stringify(problems(next, delta))) return first;
  const start = damagedHistoryStart(before, old, removed);
  if (start === undefined) return first;
  const left = archiveInventory(before);
  const right = archiveInventory(after);
  // A block inserted above the start (a new note, a kept-body archive, moved
  // evidence, a record's pointers) leaves every damaged byte and its masks
  // where they were, so it is allowed. Anything at or after the start must be
  // byte-identical, shifted by `delta`.
  // The protected region R runs from the start to the last non-blank line:
  // byte-identical, shifted by `delta`, and still inside its appendix. A
  // block may follow it (close --keep-body appends its archive at the end of
  // 附录); the blank lines at EOF are no history, and a write that normalises
  // them changes nothing protected (round 16).
  const newStart = start + delta;
  let r = before.lines.length - start + 1;
  while (r > 1 && before.lines[start + r - 2]!.trim() === "") r--;
  if (newStart < 1 || JSON.stringify(after.lines.slice(newStart - 1, newStart - 1 + r)) !== JSON.stringify(before.lines.slice(start - 1, start - 1 + r))) return first;
  const end = (line: number) => line + r - 1;
  // The appendix the region starts in keeps at least as much of it.
  const appendix = left.appendices.find((section) => start >= section.line_start && start <= section.line_end)!;
  const kept = Math.min(appendix.line_end, end(start)) - start;
  if (!right.appendices.some((section) => section.line_start <= newStart && section.line_end - newStart >= kept)) return first;
  const until = end;
  const clip = (line: number, from: number) => Math.min(Math.max(line, from), until(from)) - from;
  const context = (inventory: ReturnType<typeof archiveInventory>, from: number) => ({
    masks: [inventory.masks.fenced.slice(from - 1, until(from)), inventory.masks.comments.slice(from - 1, until(from)), inventory.masks.rawHtml.slice(from - 1, until(from))],
    appendices: inventory.appendices.filter((section) => section.line_end >= from && section.line_start <= until(from))
      .map((section) => [clip(section.line_start, from), clip(section.line_end, from)]),
    archives: inventory.archives.filter(({ section }) => section.line_end >= from && section.line_start <= until(from)).map(({ id, section, appendix: parent }) =>
      [id, clip(section.line_start, from), clip(section.line_end, from), clip(parent.line_start, from), clip(parent.line_end, from)]),
    hidden: inventory.hiddenArchives.filter(({ line }) => line >= from && line <= until(from)).map(({ id, line, mask }) => [id, line - from, mask]),
  });
  return JSON.stringify(context(left, start)) === JSON.stringify(context(right, newStart)) ? undefined : first;
}

/**
 * Why the gate refuses a write that changes damaged history (round 16
 * §2.2): the one sentence for the problem that bounds it, at the file's line
 * as `check` reports it, and for real damage what a write may still do.
 */
export function damagedRegionText(source: Ledger, problem: Problem, ledgerArgument: string): string {
  const hint = closeNoteProblemName(source, problem).code === "W273" ? `\n${damagedHistoryHint(source)} re-run 'issuemd check ${ledgerArgument}'.` : "";
  return `${closeNoteProblemText(source, problem)}${hint}`;
}

/**
 * Damaged history a write left untouched, named on its receipt as `check`
 * names it (dogfood #202 criterion 6; round 16 §2.5): one line per code, at
 * the lines of the file as written. Empty when there is none.
 */
export function untouchedDamageNotes(written: Ledger, ledgerArgument: string): string {
  const named = new Map<string, Set<number>>();
  for (const problem of inventoryCloseNotes(written).problems) {
    const { code, line } = closeNoteProblemName(written, problem);
    named.set(code, (named.get(code) ?? new Set()).add(line));
  }
  return [...named].map(([code, set]) => {
    const lines = [...set];
    const at = lines.slice(0, 3).map((line) => `L${line}`).join(", ") + (lines.length > 3 ? `, … ${lines.length - 3} more` : "");
    return `note: existing ${code} left unchanged (${at}); fix it by hand or see 'issuemd check ${ledgerArgument}'\n`;
  }).join("");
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
