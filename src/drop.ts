/**
 * Round 35 (dogfood #159, #196): delete one custom H2 section or one ordinary
 * body block. Both operate on a half-open raw line range computed once and
 * shared by preview and apply; anything the range would take with it that
 * the ledger manages (issue headings, archives, close notes, criteria
 * records, `issuemd:` markers, reserved ids, link targets) refuses instead.
 * See docs/superpowers/specs/2026-12-01-round35-compaction-batch-design.md.
 */
import { bothSpellings, isCanonicalCriteriaLabel, sectionRoleOf } from "./vocabulary.js";
import { inventoryCloseNotes } from "./close-notes.js";
import { occurrenceOutOfRange } from "./label-selection.js";
import { parseCloseNotePointer } from "./record-pointer.js";
import { bodyBlocksFor } from "./document-index.js";
import { MANAGED_APPENDIX_H3, sectionPositions } from "./section-claims.js";
import { hasNonStampMarker } from "./round-stamps.js";
import { inventoryCriteriaItemsRecords } from "./criteria-items-record.js";
import { contentHidden, sectionName, allocatedMax, archiveInventory, archiveMasks, expungedIds, isCoreSectionTitle, isTableSection, parseArchivedMarker, parseLedger, renderingBlock, unhideStep } from "./ledger.js";
import {
  bodyVisibility, criteriaBoundaryHints, extractCriteria, fencedLines, isCriteriaLabel, labelBlocksIn, labelName, removeLines,
} from "./ledger-edit.js";
import { spanText } from "./ledger-read.js";
import { rowHolder } from "./row-holder.js";
import { lowerBound } from "./sections.js";
import { archiveReservationFactsOf, proseScan, referenceCeiling, reservedProseReferences, reservesProseAt, type ArchivedFrames, type ArchiveReservationFacts, type ProseReference } from "./ledger-search.js";
import { hasCloseNoteSignatures } from "./close-note-protection.js";
import { containerFacts, isEscapedMarkdownChar, orderedItemStarts } from "./scan.js";
import { sameLiteralVisibility, startsInsideComment } from "./markdown-blocks.js";
import { IdSet, parseId, parseIds } from "./issue-id.js";
import { LEDGER } from "./cli-text.js";

type Ledger = ReturnType<typeof parseLedger>;
type DropPlan = { lines: string[]; from: number; to: number; removed: string[] };
type DropRefusal = { error: string; code: 1 | 2 | 3; candidates?: string[] };

const ISSUE_HEADING = /^ {0,3}#{1,6}[ \t]+Issue\s+\S+?\s*:/;
const H1_H2 = /^ {0,3}(#{1,2})[ \t]+(.*?)[ \t]*#*[ \t]*$/;

/** Where a reservation comes from: a ledger line (a cited table row when `table`), or an archive frame. */
type Reservation = { line?: number; table?: string; frame?: { kind: string; key: string } };

/** All contributors to exact reservation keys, in the write proof's order. */
function visitReservations(ledger: Ledger, archives: readonly ArchiveReservationFacts[], add: (key: string, source: Reservation) => void): void {
  for (const row of ledger.cited) for (const span of row.ids ?? []) add(`cited:${spanText(span)}`, { line: row.line, table: row.reason });
  // Moved evidence tables and close notes continue to hold their respective IDs.
  for (const { cited } of archives) {
    for (const { ids, archived } of cited) for (const span of ids) add(`cited:${spanText(span)}`, { frame: archived });
  }
  for (const id of inventoryCloseNotes(ledger).reservedIds) add(`note:${id}`, {});
  for (const { notes } of archives) {
    for (const frame of notes) add(`note:${frame.key.split(".")[0]}`, { frame });
  }
  const ceiling = referenceCeiling(ledger);
  const filed = rowHolder(ledger);
  const addProse = (reference: ProseReference) => {
    if (!filed(reference.id)) add(`#${reference.id}`, reference.archived ? { frame: reference.archived } : { line: reference.line });
  };
  for (const reference of reservedProseReferences(ledger, undefined, ceiling)) addProse(reference);
  for (const { prose } of archives) {
    for (const reference of prose) if (reservesProseAt(reference, ceiling)) addProse(reference);
  }
}

function allocation(ledger: Ledger, archives: readonly ArchiveReservationFacts[]) {
  const reserved = new Map<string, Reservation>();
  visitReservations(ledger, archives, (key, source) => { if (!reserved.has(key)) reserved.set(key, source); });
  return { max: allocatedMax(ledger), reserved };
}

const reservationId = (key: string) => key.replace(/^(?:cited|note):/, "#");
const retirementIds = (ledger: Ledger) => {
  const { ids, problems } = expungedIds(ledger);
  return new IdSet(problems.length ? [] : [...ids].map((id) => parseId(String(id))!));
};

/** A first uncovered part suffices; never expand a cited range. */
function unretiredReservation(id: string, retired: () => IdSet): string | undefined {
  const span = parseIds(id.slice(1))?.[0];
  if (!span) return id;
  let { start, end } = span;
  for (const covered of retired().overlaps(span)) {
    if (start < covered.start) { end = covered.start - 1; break; }
    start = covered.end + 1;
  }
  return start <= end ? `#${spanText({ ...span, start, end })}` : undefined;
}

/** Necessarily lost ledger contributors, given known absence of matching companion sources.
 * The real candidate proof still owns seam effects and final publication. */
export function keptReservationLosses(ledger: Ledger, absentInArchive: (key: string) => boolean) {
  const extents = new Map<string, { first: number; last: number }>();
  visitReservations(ledger, [], (key, { line }) => {
    if (!absentInArchive(key)) return;
    const at = line ?? 0; // Non-line reservations (close notes) survive this removal.
    const extent = extents.get(key);
    if (extent === undefined) extents.set(key, { first: at, last: at });
    else { extent.first = Math.min(extent.first, at); extent.last = Math.max(extent.last, at); }
  });
  let retired: IdSet | undefined;
  const retirement = () => retired ??= retirementIds(ledger);
  const ordered = [...extents].filter(([, { first }]) => first > 0).sort((a, b) => a[1].first - b[1].first);
  return (start: number, end: number) => {
    for (let i = lowerBound(ordered, start, ([, { first }]) => first); i < ordered.length; i++) {
      const [key, { first, last }] = ordered[i]!;
      if (first > end) break;
      if (last > end) continue;
      const id = unretiredReservation(reservationId(key), retirement);
      if (id !== undefined) return { id, line: first };
    }
    return undefined;
  };
}

function freedEntriesOf(before: Ledger, after: Ledger, archive: readonly ArchiveReservationFacts[], archiveAfter: readonly ArchiveReservationFacts[]): { id: string; source?: Reservation }[] {
  const left = allocation(before, archive);
  const right = allocation(after, archiveAfter);
  const freed = new Map<string, Reservation>();
  let retired: IdSet | undefined;
  const retirement = () => retired ??= retirementIds(after);
  for (const [key, source] of left.reserved) {
    if (right.reserved.has(key)) continue;
    const id = unretiredReservation(reservationId(key), retirement);
    if (id !== undefined && !freed.has(id)) freed.set(id, source);
  }
  const entries: { id: string; source?: Reservation }[] = [...freed].map(([id, source]) => ({ id, source }));
  if (right.max < left.max) entries.push({ id: `the highest id ${left.max}` });
  return entries;
}

function freedEntries(before: Ledger, after: Ledger, archive?: ArchivedFrames, archiveAfter = archive) {
  const facts = (input: ArchivedFrames | undefined) => input
    ? [archiveReservationFactsOf(input.frames, (frame) => frame.payload, before.statuses.classOf)] : [];
  const original = facts(archive);
  return freedEntriesOf(before, after, original, archiveAfter === archive ? original : facts(archiveAfter));
}

/** Compare a move against the verified original archive and its pending append. */
export function freedIdsWithArchiveFacts(before: Ledger, after: Ledger, original: ArchiveReservationFacts, appended?: ArchiveReservationFacts): string {
  return renderFreed(freedEntriesOf(before, after, [original], appended ? [original, appended] : [original]), false);
}

/** Compare ID reservations using an already scanned, unchanged archive. */
export function freedIdListWithArchiveFacts(before: Ledger, after: Ledger, archive: ArchiveReservationFacts): string[] {
  return freedEntriesOf(before, after, [archive], [archive]).map(({ id }) => id);
}

/** Reserved ids the candidate would free, one entry each (`#485`, `the highest id N`). */
export function freedIdList(before: Ledger, after: Ledger, archive?: ArchivedFrames, archiveAfter = archive): string[] {
  return freedEntries(before, after, archive, archiveAfter).map(({ id }) => id);
}

/**
 * Round 38 §4.4 (`check` speed): true when replacing each run `[from, to)`
 * (0-based) of `ledger` by its pointer block, its payload going into an
 * evidence frame keyed `key`, provably frees no reserved id, so the caller
 * can skip parsing the candidate. False means "not proven": compare in full.
 *
 * Each run must stand alone: no scanner state (fence, comment, HTML block,
 * open HTML tag, inline link, unclosed code span, table) carried in from the
 * line above or out past the blank line (or file edge) below it, and no
 * heading, cited or unreadable row, link definition, `issuemd:` marker or
 * close note inside, so the text outside reads the same once the run is gone. Then only a `#N` inside a payload can be freed, and each must
 * name a filed row, be reserved again by its own frame, or be reserved by
 * prose outside every run.
 */
export function movesFreeNothing(ledger: Ledger, runs: readonly { key: string; from: number; to: number; payload: readonly string[] }[]): boolean {
  const { lines } = ledger;
  const { masks } = archiveInventory(ledger);
  const scan = proseScan(ledger);
  const managed = new Set([...ledger.cited, ...ledger.unreadable].map((row) => row.line - 1));
  // Lines the code-span scanner blanks (protectedLines). An open HTML tag is
  // not one of them: that line stays paragraph text for code-span pairing.
  const protectedLine = (index: number) => contentHidden(masks, index) || scan.literalHtml[index];
  const masked = (index: number) => protectedLine(index) || scan.tagOpen.has(index);
  const blank = (index: number) => lines[index]!.trim() === "";
  // The pointer may join the paragraph above, so nothing there may still be open.
  const before = (from: number) => {
    const index = from - 1;
    if (index < 0) return true;
    if (masked(index)) return false;
    return blank(index) || (!linkOpen(lines[index]!) && !`${lines[index]}${lines[from]}`.includes("|") && closedCode(lines, index, (line) => protectedLine(line) || blank(line)));
  };
  const after = (to: number) => to >= lines.length || (blank(to) && !masked(to));
  // One mark per line instead of a scan of every run per reference (round 72);
  // a run outside the line range keeps the scan.
  const inBounds = runs.every((run) => Number.isInteger(run.from) && Number.isInteger(run.to) && 0 <= run.from && run.to <= lines.length);
  const runLine = new Uint8Array(inBounds ? lines.length : 0);
  if (inBounds) for (const run of runs) if (run.from < run.to) runLine.fill(1, run.from, run.to);
  const inRun = inBounds
    ? (index: number) => runLine[index] === 1
    : (index: number) => runs.some((run) => index >= run.from && index < run.to);
  const filed = rowHolder(ledger);
  const outside = new Set(reservedProseReferences(ledger).filter((reference) => !inRun(reference.line - 1)).map((reference) => reference.id));
  let ceiling: number | undefined;
  for (const run of runs) {
    if (!before(run.from) || !after(run.to) || linkOpen(lines[run.to - 1]!)) return false;
    let refs: Set<string> | undefined;
    for (let index = run.from; index < run.to; index++) {
      const text = lines[index]!;
      if (managed.has(index) || !masks.fenced[index] && /^ {0,3}(?:#{1,6}(?:[ \t]|$)|(?:=+|-+)[ \t]*$|\[[^\]]+\]:)/.test(text) ||
          hasNonStampMarker(text) || hasCloseNoteSignatures([text])) return false;
      for (const match of text.matchAll(/#[1-9]\d*[a-z]?/g)) {
        const id = match[0].slice(1);
        if (!parseId(id) || filed(id) || outside.has(id)) continue;
        refs ??= new Set(reservedProseReferences(emptyLedger(), { frames: [{ kind: "evidence", key: run.key, payload: run.payload }] }, ceiling ??= referenceCeiling(ledger)).map((reference) => reference.id));
        if (!refs.has(id)) return false;
      }
    }
  }
  return true;
}

/** Whether an inline link destination on `text` may run on to the next line. */
function linkOpen(text: string): boolean {
  for (const match of text.matchAll(/\]\(/g)) {
    let at = match.index! + 2;
    while (/\s/.test(text[at] ?? "")) at++;
    if (at >= text.length) return true;
    if (text[at] === "<") {
      if (!text.includes(">", at)) return true;
      continue;
    }
    let depth = 0;
    for (; at < text.length; at++) {
      const char = text[at]!;
      if (char === "\\") { at++; continue; }
      if (char === "(") depth++;
      else if (char === ")") { if (depth === 0) break; depth--; }
      else if (/\s/.test(char) && depth === 0) break;
    }
    if (depth > 0) return true;
  }
  return false;
}

/**
 * True when every backtick run in the paragraph ending at `last` closes
 * inside it, paired as multilineInlineCodeRanges pairs them (a paragraph
 * ends at a blank or masked line, a heading or a thematic break, and starts
 * again at a list item).
 */
/** Ordered item starts per lines array: closedCode asks once per walked line (round 74). */
const orderedStartCache = new WeakMap<string[], Uint8Array>();
const orderedStartsOf = (lines: string[], gap: (index: number) => boolean): Uint8Array => {
  let starts = orderedStartCache.get(lines);
  if (!starts) orderedStartCache.set(lines, starts = orderedItemStarts(lines, gap));
  return starts;
};

function closedCode(lines: string[], last: number, gap: (index: number) => boolean): boolean {
  const flushes = (index: number) => gap(index) || /^ {0,3}(?:#{1,6}(?:[ \t]|$)|(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$)/.test(lines[index]!);
  let first = last;
  const itemStart = (index: number) => /^ {0,3}(?:[-+*]|1[.)])[ \t]+/.test(lines[index]!) ||
    (/^ {0,3}\d{1,9}[.)][ \t]+/.test(lines[index]!) && orderedStartsOf(lines, gap)[index] === 1);
  while (first > 0 && !itemStart(first) && !flushes(first - 1)) first--;
  const runs = lines.slice(first, last + 1).flatMap((text, offset) => [...text.matchAll(/`+/g)].map((tick) => ({ line: first + offset, start: tick.index!, length: tick[0].length })));
  for (let at = 0; at < runs.length;) {
    const opening = runs[at]!;
    if (isEscapedMarkdownChar(lines[opening.line]!, opening.start)) { at++; continue; }
    let closing = at + 1;
    while (closing < runs.length && runs[closing]!.length !== opening.length) closing++;
    if (closing >= runs.length) return false;
    at = closing + 1;
  }
  return true;
}

/**
 * The empty ledger, parsed on first use: at module load it ran inside
 * whichever command first imported this module and showed up in that
 * command's parse count (round 70).
 */
let empty: Ledger | undefined;
const emptyLedger = (): Ledger => empty ??= parseLedger("");

/**
 * Reserved ids the candidate would free, named for the refusal with where
 * each is reserved (`#485 at L12`); "" when none. A table-cited id carries
 * the same way out `new --id` names: rename that table's '#' column (round 39 #248).
 */
export function freedIds(before: Ledger, after: Ledger, archive?: ArchivedFrames, archiveAfter = archive): string {
  return renderFreed(freedEntries(before, after, archive, archiveAfter), false);
}

/** Close compares both snapshots to the same history (`appended`: what the frames it adds hold), and only prints lost IDs. */
export function freedIdsNote(before: Ledger, after: Ledger, readArchive: () => ArchiveReservationFacts, appended?: ArchiveReservationFacts): string {
  const original = allocation(before, []);
  const candidate = allocation(after, []);
  if (original.max === candidate.max && [...original.reserved.keys()].every((key) => candidate.reserved.has(key))) {
    // Archive citations and note owners are independent of the ledger. Prose
    // depends on the ceiling (max + 1) and whether a row covers the ID.
    const rowSpans = (ledger: Ledger) => new Set([...ledger.rows.open, ...ledger.rows.closed]
      .flatMap((row) => row.ids.map(({ start, end, suffix }) => `${start}:${end}:${suffix}`)));
    const left = rowSpans(before), right = rowSpans(after);
    if (left.size === right.size && [...left].every((span) => right.has(span))) return "";
  }
  const history = [readArchive()];
  return renderFreed(freedEntriesOf(before, after, history, appended ? [...history, appended] : history), true);
}

function renderFreed(entries: { id: string; source?: Reservation }[], gone: boolean): string {
  const named = entries.map(({ id, source }) => source?.line ? `${id} ${gone ? "was " : ""}at L${source.line}` : source?.frame ? `${id} in archived ${source.frame.kind} frame ${source.frame.key}` : id);
  if (gone) return named.join(", ");
  const table = entries.find(({ source }) => source?.table);
  const hint = table ? ` — L${table.source!.line} is ${table.source!.table}; if that table's numbers are not issues, rename its '#' column` : "";
  return named.join(", ") + hint;
}

/** GitHub-style heading slug, close enough to refuse a broken `](#slug)`. */
const slug = (text: string) => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s+/g, "-");

function linkProblem(all: string[], from: number, to: number, keepsHeading = false): string | undefined {
  const inside = all.slice(from - 1, to - 1);
  // A moved section keeps its heading line, so links to the heading's slug still resolve.
  const sluggable = keepsHeading ? inside.slice(1) : inside;
  if (inside.some((line) => /^\s{0,3}\[[^\]]+\]:\s*\S/.test(line))) return "it defines a reference-style link that text elsewhere may use";
  if (inside.some((line) => /\[\^[^\]]+\]/.test(line))) return "it holds a footnote";
  if (inside.some((line) => /\{#[^}]+\}|<a\s[^>]*\b(?:id|name)\s*=/i.test(line))) return "it defines an anchor";
  const slugs = sluggable.map((line) => /^ {0,3}#{1,6}[ \t]+(.*?)[ \t]*#*[ \t]*$/.exec(line)?.[1]).filter((text): text is string => !!text).map(slug);
  const outside = [...all.slice(0, from - 1), ...all.slice(to - 1)];
  const target = slugs.find((name) => name && outside.some((line) => line.includes(`](#${name})`)));
  return target ? `text elsewhere links to #${target} inside it` : undefined;
}

/**
 * What the range `[from, to)` holds that the ledger manages. `ownMarkers`
 * (1-based lines) are the section's own section markers, which `section
 * --to-archive` keeps in place (round 37 §4.2); every other managed line
 * still refuses. `keepsHeading`: the first line stays (a moved section).
 */
export function managedProblem(
  ledger: Ledger, from: number, to: number, mode: "section" | "block",
  { ownMarkers, keepsHeading }: { ownMarkers?: ReadonlySet<number>; keepsHeading?: boolean } = {},
): DropRefusal | undefined {
  const inRange = (line: number) => line >= from && line < to;
  const lines = ledger.lines.slice(from - 1, to - 1);
  const issue = lines.findIndex((line) => ISSUE_HEADING.test(line));
  if (issue >= 0) return { code: 2, error: `L${from + issue} is an issue heading ('${lines[issue]!.trim()}'); issue bodies are not deleted this way` };
  const marker = lines.findIndex((line, index) => hasNonStampMarker(line) && !ownMarkers?.has(from + index));
  if (marker >= 0) {
    // An archive pointer (spec §8, §15.6): deleting it strands its frame.
    // Name it and the verb that puts the archived text back.
    // Only a real marker is a pointer; a marker-shaped line in a code fence
    // is example text (parked item 9).
    const archived = archiveInventory(ledger).masks.fenced[from + marker - 1] ? undefined : parseArchivedMarker(lines[marker]!);
    if (archived) {
      const who = archived.kind === "section" ? archived.id : `#${archived.id}`;
      return mode === "block"
        ? { code: 2, error: `L${from + marker} is an archive pointer (${who} ${archived.kind} ${archived.sha16}); use \`--from-archive\`` }
        : { code: 3, error: `L${from + marker} is an archive pointer (${who} ${archived.kind} ${archived.sha16}); put the archived text back with --from-archive before dropping it` };
    }
    if (!archiveInventory(ledger).masks.fenced[from + marker - 1] && parseCloseNotePointer(lines[marker]!)) {
      return { code: 3, error: `L${from + marker} is a moved close note's pointer (round 40); close note history is never deleted` };
    }
    return { code: 3, error: `L${from + marker} is an issuemd marker; it is managed data` };
  }
  const inventory = archiveInventory(ledger);
  const archive = inventory.archives.find(({ section }) => section.line_start < to && section.line_end >= from) ??
    inventory.hiddenArchives.find(({ line }) => inRange(line));
  if (archive) return { code: 3, error: "it holds a kept-body archive; use 'issuemd prune'" };
  const notes = inventoryCloseNotes(ledger);
  if (notes.notes.some((note) => note.start < to && note.end >= from) || notes.problems.some(({ line }) => inRange(line))) {
    return { code: 3, error: "it holds close review notes" };
  }
  if (inventoryCriteriaItemsRecords(ledger).records.some((record) => record.start < to && record.end >= from)) {
    return { code: 3, error: "it holds a criteria items record" };
  }
  const link = linkProblem(ledger.lines, from, to, keepsHeading);
  if (link) return { code: 3, error: link };
  return undefined;
}

/** Remove `[from, to)` and leave exactly one blank line at the seam. */
function splice(lines: string[], from: number, to: number): string[] {
  let out = removeLines(lines, from, to - from);
  const before = out[from - 2];
  const after = out[from - 1];
  // Keep the author's spacing: a seam needs a blank only before a heading
  // (adjacent label lines stay adjacent).
  if (before !== undefined && after !== undefined && before.trim() !== "" && /^ {0,3}#/.test(after)) out = [...out.slice(0, from - 1), "", ...out.slice(from - 1)];
  while (from - 1 < out.length && out[from - 1]!.trim() === "" && (out[from - 2] ?? "").trim() === "") out = removeLines(out, from, 1);
  // Dropping the last section leaves the blank that separated it; trailing
  // blanks elsewhere are the user's and stay.
  if (to > lines.length) while (out.length > 0 && out.at(-1)!.trim() === "") out = out.slice(0, -1);
  return out;
}

/**
 * Invariants: the prefix is untouched, the suffix text is unchanged, and
 * every suffix line keeps its fence/comment/raw-HTML visibility. The suffix
 * is anchored at its first non-blank line in both files, so the seam's blank
 * line adjustments do not shift the comparison.
 */
function seamKept(before: Ledger, after: Ledger, from: number, to: number): boolean {
  if (before.lines.slice(0, from - 1).some((line, index) => line !== after.lines[index] && !(line.trim() === "" && (after.lines[index] ?? "").trim() === ""))) return false;
  let source = to;
  while (source <= before.lines.length && before.lines[source - 1]!.trim() === "") source++;
  let target = from;
  while (target <= after.lines.length && after.lines[target - 1]!.trim() === "") target++;
  const left = archiveInventory(before).masks;
  const right = archiveInventory(after).masks;
  for (let offset = 0; source + offset <= before.lines.length; offset++) {
    const a = source + offset;
    const b = target + offset;
    if (after.lines[b - 1] === undefined) {
      if (before.lines[a - 1]!.trim() === "") continue;
      return false;
    }
    if (before.lines[a - 1] !== after.lines[b - 1] || !sameLiteralVisibility(left, a - 1, right, b - 1)) return false;
  }
  return true;
}

function finish(ledger: Ledger, from: number, to: number, readArchive?: () => ArchivedFrames | undefined): DropPlan | DropRefusal {
  const lines = splice(ledger.lines, from, to);
  const candidate = parseLedger(lines.join("\n"));
  if (!seamKept(ledger, candidate, from, to)) {
    return { code: 3, error: "deleting it would change the text or what a fence, comment or HTML block hides after it" };
  }
  const freed = freedIds(ledger, candidate, readArchive?.());
  if (freed) return { code: 3, error: `deleting it would free reserved id(s) ${freed}; 'issuemd new' could then reuse them` };
  return { lines, from, to, removed: ledger.lines.slice(from - 1, to - 1) };
}

const H1_H3 = /^ {0,3}(#{1,3})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const CLOSE_NOTE_TITLE = new RegExp(String.raw`^(?:${bothSpellings((v) => v.closeNote)})(?:[ \t]*#([1-9]\d*[a-z]?))?`, "u");
/** The refusal for a 附录 H3 issuemd manages, naming the verb that moves it. */
function managedFrameError(wanted: string, verb: string, appendix: string): string {
  const note = CLOSE_NOTE_TITLE.exec(wanted);
  if (note) {
    const id = note[1] ?? "ID";
    if (verb === "read") return `'### ${wanted}' is a close note frame; read it with 'issuemd show ${LEDGER} ${id}'`;
    return `'### ${wanted}' is a close note frame; to shrink ${appendix}, file every closed issue's notes in the archive with ` +
      `'issuemd compact ${LEDGER} --closed-records --dry-run'; an open issue's notes go when it closes`;
  }
  return `'### ${wanted}' is a frame issuemd manages; use 'issuemd prune' for kept-body archives, and leave criteria records and moved evidence in place`;
}

/** A located section: heading at 1-based `from`, content up to `to` (exclusive). */
export type SectionRange = { from: number; to: number; level: 2 | 3; title: string };

/** A block starting on this line can travel with it; an already open block cannot. */
export function sectionStartProblem(ledger: Ledger, from: number): DropRefusal | undefined {
  const { lines } = ledger;
  const masks = archiveInventory(ledger).masks;
  const index = from - 1;
  const comment = startsInsideComment(masks, index);
  const raw = masks.rawHtml[index] && !masks.rawOpeners.has(index) &&
    !masks.inlineTagLines.has(index) && !masks.ownCommentStarts.has(index);
  if (!comment && !raw) return;
  const origin = containerFacts(lines).origins.get(index);
  const block = origin === undefined || origin >= index ? renderingBlock(masks, index) : undefined;
  if (block) {
    return { code: 3, error: `the cut at L${from} is inside ${block.kind === "comment" ? "an HTML comment" : "a raw HTML block"}; ${unhideStep(masks, block, `L${from}`)}` };
  }
  // A nested block can have a physical origin without a top-level opener.
  if (!comment && origin === index) return;
  return { code: 3, error: `the cut at L${from} is inside ${comment ? "an HTML comment" : "a raw HTML block"}${origin === undefined ? "" : ` opened at L${origin + 1}`}; end the block before the cut or quote the example in a code fence` };
}

/** Can a following heading survive the closing seam of this section? */
export function sectionSeamVisible(range: readonly string[]): boolean {
  let end = range.length;
  while (end > 1 && range[end - 1]!.trim() === "") end--;
  const seam = [...range.slice(0, end), "", "# issuemd-probe"];
  const masks = archiveMasks(seam);
  const at = seam.length - 1;
  return !contentHidden(masks, at);
}

type PhysicalHeading = ReturnType<typeof sectionPositions>["boundaries"][number];
type HeadingIndex = {
  byTitle: Map<string, PhysicalHeading[]>;
  managed: Map<string, PhysicalHeading>;
  titles: { h2: string[]; h3: string[] };
};
const headingIndexes = new WeakMap<readonly string[], HeadingIndex>();

function visibleSectionHeadings(ledger: Ledger): HeadingIndex {
  const existing = headingIndexes.get(ledger.lines);
  if (existing) return existing;
  const { boundaries, ordinaryHeadings } = sectionPositions(ledger);
  // Keep the locator's historical handling of closing hashes. Strict callers
  // can compare its title with the ATX title in the physical inventory.
  const legacyTitle = (heading: PhysicalHeading) => H1_H3.exec(heading.raw)?.[2]?.trim() ?? heading.title;
  const byTitle = new Map<string, PhysicalHeading[]>();
  const managed = new Map<string, PhysicalHeading>();
  const titles = { h2: [] as string[], h3: [] as string[] };
  for (const heading of ordinaryHeadings) {
    const title = legacyTitle(heading);
    const group = byTitle.get(title) ?? [];
    group.push(heading);
    byTitle.set(title, group);
    if (heading.level === 2) titles.h2.push(title);
    else titles.h3.push(`### ${title}`);
  }
  for (const heading of boundaries) {
    if (!heading.managed || !heading.appendix) continue;
    const title = legacyTitle(heading);
    if (!managed.has(title)) managed.set(title, heading);
  }
  const index = { byTitle, managed, titles };
  headingIndexes.set(ledger.lines, index);
  return index;
}

/** Attribute an initial archived section independently of its moveability. */
export function uniqueSectionHeading(ledger: Ledger, section: SectionRange): boolean {
  return visibleSectionHeadings(ledger).byTitle.get(section.title)?.filter(({ level }) => level === section.level).length === 1;
}

export function sectionSelector(title: string) {
  const text = title.trim();
  const prefix = /^(#{2,3})[ \t]+/.exec(text);
  return { explicit: prefix !== null, level: prefix ? prefix[1]!.length as 2 | 3 : 2 as const, title: text.slice(prefix?.[0].length ?? 0).trim() };
}

/**
 * Find the section `section FILE "TITLE"` names and its raw range, with the
 * refusals every whole-section verb shares (round 35 B §2, round 37 §6.1).
 * A plain title names a custom H2; `"### TITLE"` one H3 subsection inside the
 * visible `## 附录` (dogfood #214), where history snapshots live. An H2 runs
 * to the next visible H1/H2 and takes its H3/H4 with it; an H3 ends at the
 * next visible H1–H3 or the end of 附录. `verb` words the not-found hints.
 */
export function locateSection(ledger: Ledger, title: string, occurrence?: number, verb = "drop"): SectionRange | DropRefusal {
  const { byTitle, managed, titles } = visibleSectionHeadings(ledger);
  const masks = archiveInventory(ledger).masks;
  const hidden = (line: number) => contentHidden(masks, line - 1);
  const { explicit, level, title: wanted } = sectionSelector(title);
  const sameTitle = byTitle.get(wanted) ?? [];
  const subsections = sameTitle.filter((heading) => heading.level === 3);
  const matches = sameTitle.filter((heading) => heading.level === level);
  const mark = "#".repeat(level);
  // A managed frame is refused before any duplicate or level hint: those
  // would send the caller to --occurrence or "### TITLE", which refuse it
  // too (round 40 §4: the two refusals used to point at each other).
  const protectedHeading = managed.get(wanted);
  if (matches.length === 0 && protectedHeading) {
    return { code: 2, error: managedFrameError(wanted, verb, sectionName(ledger, "appendix")) };
  }
  // A bare title that names both a custom H2 and an 附录 H3 is ambiguous:
  // picking the H2 silently would drop or move the wrong text (dogfood #214
  // criterion 2). The caller spells the level; --occurrence then counts
  // within it.
  const twins = explicit ? [] : subsections;
  if (matches.length > 0 && twins.length > 0) {
    const listed = [...matches, ...twins].sort((left, right) => left.line - right.line)
      .map((heading) => `L${heading.line} (${"#".repeat(heading.level)} ${wanted})`).join(", ");
    return {
      code: 2,
      error: `'${wanted}' names more than one heading: ${listed}; pass "## ${wanted}" for the section or "### ${wanted}" for the ${sectionName(ledger, "appendix")} subsection` +
        " (add --occurrence N, 1-based in document order, if that level still has several)",
    };
  }
  if (matches.length === 0) {
    if (level === 2 && subsections.length > 0) {
      return { code: 1, error: `no visible section '## ${wanted}'; ${sectionName(ledger, "appendix")} has '### ${wanted}' (L${subsections.map((heading) => heading.line).join(", L")}) — pass "### ${wanted}" to ${verb} it` };
    }
    return level === 2
      ? { code: 1, error: `no visible section '## ${wanted}'`, candidates: titles.h2.slice() }
      : { code: 1, error: `no visible '### ${wanted}' inside ## ${sectionName(ledger, "appendix")} (only H3 subsections of ${sectionName(ledger, "appendix")} can be named this way)`, candidates: titles.h3.slice() };
  }
  // No verb renames a heading, so a duplicate is picked by --occurrence N,
  // the same 1-based selector labels use (round 37, dogfood #214).
  const where = `L${matches.map((heading) => heading.line).join(", L")}`;
  if (occurrence !== undefined) {
    if (occurrence > matches.length) {
      return { code: 2, error: `'${mark} ${wanted}' occurs ${matches.length} time${matches.length === 1 ? "" : "s"} (${where}); --occurrence ${occurrence} is out of range` };
    }
    matches.splice(0, matches.length, matches[occurrence - 1]!);
  }
  if (matches.length > 1) {
    return { code: 2, error: `'${mark} ${wanted}' occurs ${matches.length} times (${where}); pick one with --occurrence N (1-based, in document order)` };
  }
  if (level === 2 && (isCoreSectionTitle(wanted) || isTableSection(wanted))) {
    return { code: 2, error: `'## ${wanted}' is a ledger section${sectionRoleOf(wanted) === "appendix" ? `; trim kept-body archives with 'issuemd prune', file closed issues' notes with 'issuemd compact ${LEDGER} --closed-records --dry-run', ${verb} one of its other ### subsections with "### TITLE"` : ""}` };
  }
  if (level === 3 && MANAGED_APPENDIX_H3.test(wanted)) return { code: 2, error: managedFrameError(wanted, verb, sectionName(ledger, "appendix")) };
  const { line: from, physicalEnd } = matches[0]!;
  const cutsSource = verb === "drop" || verb === "move";
  if (cutsSource) {
    const problem = sectionStartProblem(ledger, from);
    if (problem) return problem;
  }
  let to = physicalEnd;
  // Keep the ordinary section locator's historical footer rule independent of
  // the strict section span. A footer after a masked line stays in range.
  if (level === 3) {
    let last = to - 1;
    while (last > from && ledger.lines[last - 1]!.trim() === "") last--;
    if (last > from && /^<!-- issuemd:/.test(ledger.lines[last - 1]!.trim()) && !/^<!-- issuemd:archived /.test(ledger.lines[last - 1]!.trim()) &&
      !hidden(last - 1 >= 1 ? last - 1 : last)) to = last;
  }
  const boundary = level === 3 ? /^ {0,3}#{1,3}[ \t]/ : H1_H2;
  // An unclosed fence/comment/HTML block hides every heading after it, so the
  // range would run on and swallow them (review #2). "Closed" is judged from
  // the visibility masks, never from what the last line looks like (Task 11
  // review: a `</div>` does not close a <pre> block): the range is masked on
  // its own — it starts at a visible heading, so nothing is open there — with
  // a probe heading after it, and a hidden probe means a container is still
  // open at the range end.
  const PROBE = "# issuemd-probe";
  const range = ledger.lines.slice(from - 1, Math.min(to - 1, ledger.lines.length));
  const masked = (lines: string[]) => {
    const own = archiveMasks(lines);
    return (index: number) => contentHidden(own, index);
  };
  // A heading-shaped line hidden by a container that is still open right
  // after the range is swallowed. A container that closes inside the range is
  // fine (a `# comment` in a closed ```sh fence).
  const direct = [...range, PROBE];
  const hiddenDirect = masked(direct);
  if (hiddenDirect(direct.length - 1)) {
    const swallowed = range.findIndex((text, index) => index > 0 && boundary.test(text) && hiddenDirect(index));
    if (swallowed >= 0) {
      return { code: 3, error: `an unclosed fence, comment or HTML block in it hides L${from + swallowed} ('${range[swallowed]!.trim()}'); close it first` };
    }
  }
  // The block runs on over the heading that ends the range (only a fence
  // quotes a heading, so that heading still ends it): moving the range would
  // cut the block in two (heading model, 2026-12-19).
  if (to <= ledger.lines.length) {
    if (masks.rawHtml[to - 1] || (masks.comments[to - 1] && !masks.commentOpeners.has(to - 1))) {
      return { code: 3, error: `an unclosed comment or HTML block in it hides L${to} ('${ledger.lines[to - 1]!.trim()}') from rendering; close it first` };
    }
    const problem = cutsSource ? sectionStartProblem(ledger, to) : undefined;
    if (problem) return problem;
  }
  // At the end of the file or of 附录 nothing after the range re-checks it
  // (seamKept compares a suffix only when there is one): what follows a seam
  // is a blank line and a heading, and that must still be visible.
  if ((to > ledger.lines.length || level === 3) && !sectionSeamVisible(range)) {
    return { code: 3, error: "it ends inside an unclosed fence, comment or HTML block; close it first" };
  }
  return { from, to, level, title: wanted };
}

/**
 * `section FILE "TITLE"` deletes a custom H2 section; `"### TITLE"` deletes one
 * H3 subsection inside the visible `## 附录` (see `locateSection`).
 */
export function planSectionDrop(ledger: Ledger, title: string, occurrence?: number, archive?: () => ArchivedFrames | undefined): DropPlan | DropRefusal {
  const located = locateSection(ledger, title, occurrence);
  if ("error" in located) return located;
  const { from, to } = located;
  return managedProblem(ledger, from, to, "section") ?? finish(ledger, from, to, archive);
}

export function planBlockDrop(ledger: Ledger, idText: string, requested: string, occurrence?: number, archive?: ArchivedFrames): DropPlan | DropRefusal {
  const block = bodyBlocksFor(ledger, idText)[0];
  if (!block) return { code: 1, error: `#${idText} has no body block` };
  const payload = ledger.lines.slice(block.line, block.end);
  const fenced = fencedLines(payload, true);
  const blocks = labelBlocksIn(payload, 1, payload.length, fenced, bodyVisibility(payload, fenced));
  const wanted = labelName(requested.trim().replace(/^\*+|\*+$/g, "").trim());
  const matches = blocks.filter((entry) => entry.label === wanted);
  const available = [...new Set(blocks.map((entry) => entry.label))];
  // A label miss is a usage-level error, exit 2 like --before/--move-evidence (round 37).
  if (matches.length === 0) return { code: 2, error: `no visible **${wanted}** label in #${idText}`, candidates: available };
  // **关闭时判据** is reopen's history line, not criteria: dropping it is
  // one of W285's ways out (round 41 I4).
  if (isCanonicalCriteriaLabel(wanted) || isCriteriaLabel(wanted)) {
    return { code: 2, error: `**${wanted}** is criteria; edit it with 'issuemd criteria' or 'narrow'` };
  }
  if (occurrence != null && occurrence > matches.length) {
    return { code: 2, error: occurrenceOutOfRange(wanted, idText, occurrence, matches, blocks, (line) => `L${block.line + line}`) };
  }
  if (matches.length > 1 && occurrence == null) {
    return { code: 2, error: `**${wanted}** occurs ${matches.length} times in #${idText} (L${matches.map((entry) => block.line + entry.line).join(", L")}); pick one copy with --occurrence N (1–${matches.length}), or rename one with issuemd body ${LEDGER} ${idText} --relabel "${wanted}" --to "NEW" --occurrence N` };
  }
  const found = matches[(occurrence ?? 1) - 1]!;
  let last = found.lines.length;
  while (last > 1 && found.lines[last - 1]!.trim() === "") last--;
  const from = block.line + found.line;
  let to = from + last;
  while (to <= block.end && (ledger.lines[to - 1] ?? "x").trim() === "" && to < block.end) to++;
  const managed = managedProblem(ledger, from, to, "block");
  if (managed) return managed;
  const plan = finish(ledger, from, to, () => archive);
  if ("error" in plan) return plan;
  const after = parseLedger(plan.lines.join("\n"));
  const afterBlock = bodyBlocksFor(after, idText)[0];
  const afterPayload = afterBlock ? after.lines.slice(afterBlock.line, afterBlock.end) : [];
  const hints = (body: string[]) => criteriaBoundaryHints(body).map(({ detail }) => detail).sort().join("\n");
  if (extractCriteria(payload) !== extractCriteria(afterPayload) || hints(payload) !== hints(afterPayload)) {
    return { code: 3, error: `dropping **${wanted}** would change how #${idText}'s criteria are read` };
  }
  return plan;
}
