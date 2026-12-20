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
 * history keeps its bytes: the union proof and the damaged region, both.
 * The write gate runs the two halves on different views (round 16 §2.2).
 */
export function closeNotesPreserved(before: Ledger, after: Ledger, expunged?: ReadonlySet<string>, lostNotes?: ReadonlySet<string>): boolean {
  return closeNoteHistoryKept(before, after, expunged, lostNotes) && damagedRegionChange(before, after) === undefined;
}

/** A problem as itself, wherever it moved: its owner, its message and the text of its line. */
function problemKeys(ledger: Ledger, inventory: CloseNoteInventory): string[] {
  return inventory.problems.map(({ line, id, message }) => JSON.stringify([id ?? null, message, ledger.lines[line - 1]])).sort();
}

/**
 * The close-note problems `after` has that `before` does not (round 16):
 * what a write would introduce, compared as themselves (owner, message,
 * line text), not by line.
 */
export function introducedProblems(before: Ledger, after: Ledger): Problem[] {
  const left = new Map<string, number>();
  for (const key of problemKeys(before, inventoryCloseNotes(before))) left.set(key, (left.get(key) ?? 0) + 1);
  return inventoryCloseNotes(after).problems.filter(({ line, id, message }) => {
    const key = JSON.stringify([id ?? null, message, after.lines[line - 1]]);
    const count = left.get(key) ?? 0;
    left.set(key, count - 1);
    return count <= 0;
  });
}

/**
 * The history half (round 40 S2): the frames in the ledger and those its
 * pointers name are the same, byte for byte; no pointer or frame of another
 * id disappears; the close-note problems are the same ones, wherever they
 * moved (none appears, none goes); while there are any, the ids the history
 * reserves stay reserved (a set: the inventory's order means nothing,
 * round 16 §2.4). Where the damaged bytes sit is `damagedRegionChange`'s.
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
  if (JSON.stringify(problemKeys(before, old)) !== JSON.stringify(problemKeys(after, next))) return false;
  if (!old.problems.length) return true;
  const ids = (inventory: CloseNoteInventory) => JSON.stringify([...new Set(inventory.reservedIds)].sort());
  return ids(old) === ids(next);
}

/**
 * Whether a write changed damaged close-note history (dogfood #202; round 16
 * §2.1). The region R runs from `damagedHistoryStart` to the last non-blank
 * line; it moves with the problem that bounds it (the first), by `delta`.
 * R must be byte-identical with the same masks, still inside an appendix as
 * long as it was, and keep a blank line (or the same line) on both sides, so
 * nothing written next to it can change how it reads (a setext underline, a
 * lazy continuation, a raw HTML block running on). A block may go in above R
 * or after it (close --keep-body appends its archive at the end of 附录); the
 * blank lines at EOF are no history. The answer is the bounding problem, so a
 * refusal names it; undefined when there was no damage or R is kept. The one
 * rule for every writer: the write gate runs it on the bytes it writes.
 */
export function damagedRegionChange(before: Ledger, after: Ledger): Problem | undefined {
  const old = inventoryCloseNotes(before);
  const first = old.problems[0];
  if (!first) return undefined;
  const start = damagedHistoryStart(before, old);
  if (start === undefined || before.finalNewline !== after.finalNewline) return first;
  let r = before.lines.length - start + 1;
  while (r > 1 && before.lines[start + r - 2]!.trim() === "") r--;
  const region = JSON.stringify(before.lines.slice(start - 1, start - 1 + r));
  const blankOr = (line: string | undefined, same: string | undefined) => line === undefined || line.trim() === "" || line === same;
  const left = archiveInventory(before);
  const appendix = left.appendices.find((section) => start >= section.line_start && start <= section.line_end)!;
  const kept = Math.min(appendix.line_end, start + r - 1) - start;
  // Where R went: with the bounding problem, at the same text.
  const deltas = inventoryCloseNotes(after).problems
    .filter(({ line, id, message }) => id === first.id && message === first.message && after.lines[line - 1] === before.lines[first.line - 1])
    .map(({ line }) => line - first.line);
  let right: ReturnType<typeof archiveInventory> | undefined;
  const context = (inventory: ReturnType<typeof archiveInventory>, from: number) => {
    const until = from + r - 1;
    const clip = (line: number) => Math.min(Math.max(line, from), until) - from;
    return JSON.stringify({
      masks: [inventory.masks.fenced.slice(from - 1, until), inventory.masks.comments.slice(from - 1, until), inventory.masks.rawHtml.slice(from - 1, until)],
      appendices: inventory.appendices.filter((section) => section.line_end >= from && section.line_start <= until).map((section) => [clip(section.line_start), clip(section.line_end)]),
      archives: inventory.archives.filter(({ section }) => section.line_end >= from && section.line_start <= until).map(({ id, section, appendix: parent }) =>
        [id, clip(section.line_start), clip(section.line_end), clip(parent.line_start), clip(parent.line_end)]),
      hidden: inventory.hiddenArchives.filter(({ line }) => line >= from && line <= until).map(({ id, line, mask }) => [id, line - from, mask]),
    });
  };
  const keptAt = (delta: number) => {
    const at = start + delta;
    if (at < 2 || JSON.stringify(after.lines.slice(at - 1, at - 1 + r)) !== region) return false;
    if (!blankOr(after.lines[at - 2], before.lines[start - 2]) || !blankOr(after.lines[at - 1 + r], undefined)) return false;
    right ??= archiveInventory(after);
    if (!right.appendices.some((section) => section.line_start <= at && section.line_end - at >= kept)) return false;
    return context(left, start) === context(right, at);
  };
  return deltas.some(keptAt) ? undefined : first;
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
