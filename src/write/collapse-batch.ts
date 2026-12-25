/**
 * Many closed ids collapsed with one edit and one proof (round 32). The
 * one-id code in collapse-closed.ts stays the rule and the reference: this
 * module says what each id becomes by running that code on a tiny ledger of
 * the id's own blocks, and whether doing them all at once gives exactly what
 * doing them one by one would. Undefined always means "do it the other way".
 */
import type { FrameInput } from "../archive-file.js";
import { appendixBlankLines, collapseDeletionBlanks } from "../blank-lines.js";
import { removeBlock, singleRecordRow } from "../closed-record.js";
import { inventoryCloseNotes } from "../close-notes.js";
import { inventoryCriteriaItemsRecords } from "../criteria-items-record.js";
import { freedIdsWithArchiveFacts } from "../drop.js";
import { idText } from "../issue-id.js";
import { setArchivedPointer } from "../ledger-edit.js";
import { archivedPointers, archiveFramingSnapshot, archiveInventory, archivePayloadSnapshot, archivePruneFacts, parseLedger, prunableArchive, writableAppendix } from "../ledger.js";
import type { ArchiveReservationFacts } from "../ledger-search.js";
import { archivedPointerLine } from "../record-pointer.js";
import { ledgerVocabulary, sectionHeading, tableColumns } from "../vocabulary.js";

type Ledger = ReturnType<typeof parseLedger>;
type Block = { start: number; end: number; body?: true };
/** What one id becomes: its frames and its row. */
export type Alone = { frames: FrameInput[]; row: string; recorded: boolean; staleCriteria?: true };

/** Every line kept, a blank last one too: the parser takes one final newline off. */
export const parseLines = (lines: readonly string[]) => parseLedger(lines.join("\n") + "\n");
const blank = (line: string | undefined) => line === undefined || line.trim() === "";

/** Every id's blocks in the appendix, in file order; an id whose blocks cannot be told apart from their surroundings has none. */
export function appendixBlocks(ledger: Ledger): Map<string, Block[]> {
  const blocks = new Map<string, Block[]>();
  const unclear = new Set<string>();
  const add = (id: string, start: number, end: number, body?: true) => { blocks.set(id, [...blocks.get(id) ?? [], { start, end, ...(body ? { body } : {}) }]); };
  const inventory = archiveInventory(ledger);
  const facts = archivePruneFacts(ledger, inventory);
  let afterLegacy = false;
  for (const { id, section } of inventory.archives) {
    const { target } = prunableArchive(ledger, id, false, facts);
    // A legacy body ends where its neighbour starts, so neither moves on its own.
    const legacy = facts.locate(section).range?.version === "legacy";
    if (!target || legacy || afterLegacy) unclear.add(id);
    else add(id, target.start, target.end, true);
    afterLegacy = legacy;
  }
  const notes = inventoryCloseNotes(ledger);
  for (const { id, start, end } of notes.notes) add(id, start, end);
  const pointers = [...notes.pointers].sort((a, b) => a.line - b.line);
  for (const [at, { id, line, labelled }] of pointers.entries()) {
    const above = pointers[at - 1];
    if (!labelled) unclear.add(id);
    // One block: the label and the pointer lines under it.
    if (above?.id === id && above.line === line - 1) blocks.get(id)!.at(-1)!.end = line;
    else add(id, line - 1, line);
  }
  const items = inventoryCriteriaItemsRecords(ledger);
  // Damage that names no id could be anybody's.
  if (items.problems.some(({ id }) => id === undefined)) return new Map();
  for (const { id } of items.problems) unclear.add(id!);
  for (const { id, start, end } of items.records) add(id, start, end);
  for (const { id, line } of archivedPointers(ledger)) add(id, line, line);
  for (const id of unclear) blocks.delete(id);
  for (const own of blocks.values()) own.sort((a, b) => a.start - b.start);
  return blocks;
}

/** A ledger of one id's own lines, with every section the parser requires (without one it reads no rows, or trusts none: E112). */
export function ownLedger({ statuses, lines }: Ledger, own: { open?: string; closed?: string; body?: readonly string[] }): string[] {
  const words = ledgerVocabulary(lines);
  const table = (kind: "open" | "closed", row: string | undefined) => {
    const columns = tableColumns(words, kind);
    return [sectionHeading(words, kind === "open" ? "index" : "closed"), "", `| ${columns.join(" | ")} |`, `|${columns.map(() => "---").join("|")}|`, ...(row === undefined ? [] : [row]), ""];
  };
  return [
    "# x", "", sectionHeading(words, "guide"), "", "<!-- issuemd:guide:begin -->", ...words.guideRows, "<!-- issuemd:guide:end -->", "", sectionHeading(words, "statuses"), "",
    ...(statuses.state === "declared" ? lines.slice(statuses.range.begin - 1, statuses.range.end) : []), "",
    ...table("open", own.open), ...table("closed", own.closed),
    sectionHeading(words, "body"), "", ...(own.body ?? []), sectionHeading(words, "appendix"), "",
  ];
}

/** Whether two ledgers differ in blank lines only. */
export function sameText(a: readonly string[], b: readonly string[]): boolean {
  const text = (all: readonly string[]) => all.filter((line) => !blank(line)).join("\n");
  return text(a) === text(b);
}

/**
 * What `collapse` (the one-id code) makes of this closed row and its blocks in
 * a ledger of their own, or undefined when it refuses or leaves any line
 * behind: then the id needs the whole ledger around it.
 */
export function collapseAlone(ledger: Ledger, rowLine: number, blocks: readonly Block[],
  collapse: (lines: string[]) => { lines: string[]; frames: FrameInput[]; recorded: boolean; staleCriteria?: true } | undefined): Alone | undefined {
  const { statuses, lines } = ledger;
  if (statuses.state === "malformed") return undefined;
  const closed = lines[rowLine - 1]!;
  const shell = ownLedger(ledger, { closed });
  const result = collapse([...shell, ...blocks.flatMap(({ start, end }) => [...lines.slice(start - 1, end), ""])]);
  if (!result) return undefined;
  const row = result.lines[shell.indexOf(closed)]!;
  if (!sameText(result.lines, ownLedger(ledger, { closed: row }))) return undefined;
  const { frames, recorded, staleCriteria } = result;
  return { frames, row, recorded, ...(staleCriteria ? { staleCriteria } : {}) };
}

/**
 * The ledger with every id of `wanted` (its row line and what it becomes)
 * collapsed by one edit, or undefined when that is not provably what one at a
 * time gives. Moving a kept body must free no id: reservations only shrink,
 * so when the result still holds every id the bodies held, without the notes
 * and records that went too, no step freed one.
 */
export function collapseTogether(before: Ledger, wanted: ReadonlyMap<string, Alone>, reserved: () => ArchiveReservationFacts): string[] | undefined {
  const { lines } = before;
  // The one-id code takes one blank line off the end of a file that ends with some.
  if (blank(lines.at(-1))) return undefined;
  if ("problem" in writableAppendix(before) || inventoryCloseNotes(before).problems.length > 0 || !settledPointerBlock(before)) return undefined;
  const all = appendixBlocks(before);
  const pointers = new Set(archivedPointers(before).map(({ line }) => line));
  const separators = appendixBlankLines(before);
  const drop = Array<boolean>(lines.length).fill(false);
  const others = Array<boolean>(lines.length).fill(false);
  for (const id of wanted.keys()) {
    for (const { start, end, body } of all.get(id) ?? []) {
      // The one-id code has several blank-line rules; they agree on a block with one blank line on each side, inside the file.
      const pointer = pointers.has(start);
      const apart = (near: number, far: number) => (pointer && pointers.has(near)) ||
        (lines[near - 1] === "" && separators[near - 1] && !blank(lines[far - 1]));
      if (!apart(start - 1, start - 2) || !apart(end + 1, end + 2)) return undefined;
      drop.fill(true, start - 1, end);
      if (!body) others.fill(true, start - 1, end);
    }
  }
  // Taking the blocks between a body and a line of prose would put that prose in
  // the body's section, and the body's own turn could come after that.
  for (let at = lines.length - 1, prose = false; at >= 0; at--) {
    if (drop[at]) { if (prose && !others[at]) return undefined; }
    else if (!blank(lines[at])) prose = !/^#{1,3} /u.test(lines[at]!);
  }
  collapseDeletionBlanks(drop, separators);
  const next = [...lines];
  for (const row of before.rows.closed) {
    const alone = singleRecordRow(row) ? wanted.get(idText(row.ids[0]!)) : undefined;
    if (alone) next[row.line - 1] = alone.row;
  }
  const after = parseLines(next.filter((_, index) => !drop[index]));
  const ids = new Set(wanted.keys());
  const recorded = new Set(after.rows.closed.filter((row) => row.record && singleRecordRow(row)).map((row) => row.record!.id));
  if ([...wanted].some(([id, alone]) => alone.recorded !== recorded.has(id)) ||
      othersIn(after, new Set()) !== othersIn(before, ids) ||
      archivePayloadSnapshot(after) !== archivePayloadSnapshot(before, ids) ||
      archiveFramingSnapshot(after) !== archiveFramingSnapshot(before, ids) ||
      freedIdsWithArchiveFacts(others.includes(true) ? parseLines(lines.filter((_, index) => !others[index])) : before, after, reserved())) return undefined;
  return after.lines;
}

/** Notes, pointers and criteria records of every id but `ids`: their text, wherever it is. */
export function othersIn(ledger: Ledger, ids: ReadonlySet<string>): string {
  const { notes, pointers, problems } = inventoryCloseNotes(ledger);
  const items = inventoryCriteriaItemsRecords(ledger);
  const text = ({ start, end }: Block) => ledger.lines.slice(start - 1, end);
  const others = <T extends { id: string }>(entries: readonly T[]) => entries.filter(({ id }) => !ids.has(id));
  return JSON.stringify([
    others(notes).map(text), others(items.records).map(text), problems.length, items.problems.length,
    others(pointers).map(({ line, labelled }) => [ledger.lines[line - 1], labelled]),
    others(archivedPointers(ledger)).map(({ line }) => ledger.lines[line - 1]),
  ]);
}

/** Whether putting a body pointer in and taking it out again changes nothing: no stray pointers, the usual blank lines. */
export function settledPointerBlock(ledger: Ledger): boolean {
  const probe = String(PROBE_ID), sha = "0".repeat(16);
  const line = archivedPointerLine(probe, sha, "body");
  const put = setArchivedPointer([...ledger.lines], ledger, probe, sha);
  const at = put.indexOf(line) + 1;
  const back = removeBlock(put, at, at);
  return back.length === ledger.lines.length && back.every((text, index) => text === ledger.lines[index]);
}
const PROBE_ID = Number.MAX_SAFE_INTEGER;
