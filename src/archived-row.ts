/**
 * A closed row that left the table (round 31). `expunge` moves the row into
 * one archive frame of kind `row`, whose payload is that row byte for byte
 * (its record pointer included), and the preamble marker
 *
 *     <!-- issuemd:archived-rows: 5=0123456789abcdef,22a=fedcba9876543210 -->
 *
 * names each such id with its frame's digest: a subset of the `expunged` ids
 * (archived-rows-marker.ts reads it).
 *
 * A moved row is still a closed row: every read view that covers closed issues
 * includes it (round 32). A reader or writer that wants moved rows puts them
 * back at the end of the closed table (`putRowsBack`, in memory) and runs the
 * logic every closed row has; `check` only counts them. A row standing in a table always wins over the
 * marker, so the markers need not change for that.
 */
import { absentProblem } from "./absent-companion.js";
import { archiveNameOf, indexFrameLookup, type ArchiveRead, type ParsedArchive } from "./archive-file.js";
import { archivedRows, ARCHIVED_ROWS_MARKER, idsInTables } from "./archived-rows-marker.js";
import { parseRowPayload } from "./frame-dependencies.js";
import { compareIds, exactKey, idText, parseExactId, parseId, singletonSpan } from "./issue-id.js";
import { boundedRetirementList, expungedIds, lostRecordLines, numberedPreambleLines, parseLedger, retirementId, setIdMarker, idMarkerRecords, type Preamble, type RetirementId } from "./ledger.js";
import { insertLines, tableRange } from "./ledger-edit.js";

type Ledger = ReturnType<typeof parseLedger>;

/** The ids whose row is only in the archive file: a row in a table (readable or not) wins. */
export function movedRows(ledger: Ledger): ReadonlyMap<string, string> {
  const { rows } = archivedRows(ledger);
  if (rows.size === 0) return rows;
  const live = idsInTables(ledger);
  return new Map([...rows].filter(([id]) => !live.has(parseId(id)!)));
}

/** What is known of an archive file's frames, however it was read. */
type Frames = {
  frames: readonly { kind: string; key: string; sha256: string; line: number }[];
  problems: readonly ParsedArchive["problems"][number][]; tornTail?: number; encoding?: ParsedArchive["encoding"];
};

/** The row a lost marker named, or why it cannot be told. */
export type UnnamedRow = { sha16: string } | { problem: string };

/** Where the archive file has a part that cannot be read: any frame may have stood there. */
export function archiveDamage(archive: Omit<Frames, "frames">): string | undefined {
  const lines = [...archive.problems.filter(({ kind }) => kind !== "unknown-kind").map(({ line }) => line), ...archive.tornTail === undefined ? [] : [archive.tornTail]];
  return lines.length > 0 ? `damaged at L${Math.min(...lines)}` : archive.encoding === "invalid-utf8" ? "not valid UTF-8" : undefined;
}

/**
 * Retired ids whose row the archive file holds while nothing in the ledger
 * says where it went: the marker was lost. The row is told only when the file
 * is whole and holds one row for the id. Of several none can be picked,
 * because publishing reuses an identical older frame, so the last in the file
 * need not be the current one; and a damaged part may be another.
 */
export function unnamedRows(ledger: Ledger, archive: Frames, name: string): Map<string, UnnamedRow> {
  const found = new Map<string, { sha16: string; line: number }[]>();
  const named = archivedRows(ledger).rows, lost = lostRows(ledger), retired = expungedIds(ledger).ids;
  for (const { kind, key, sha256, line } of archive.frames) {
    if (kind !== "row" || named.has(key) || lost.has(key)) continue;
    const sha16 = sha256.slice(0, 16), choices = found.get(key);
    if (!choices) found.set(key, [{ sha16, line }]);
    else if (!choices.some((choice) => choice.sha16 === sha16)) choices.push({ sha16, line });
  }
  const out = new Map<string, UnnamedRow>();
  if (found.size === 0) return out;
  const live = idsInTables(ledger), damage = archiveDamage(archive);
  for (const [key, choices] of found) {
    const id = parseExactId(key);
    if (!id || !retired.has(retirementId(id)) || live.has(singletonSpan(id))) continue;
    const listed = choices.map(({ sha16, line }) => `${sha16} at L${line}`).join(", ");
    out.set(key, choices.length > 1 ? { problem: `${name} holds ${choices.length} different rows for it (${listed}) and no archived-rows marker says which is current` }
      : damage ? { problem: `no archived-rows marker names its row, and ${name} is ${damage}, where a newer one than ${listed} may have been` }
      : { sha16: choices[0]!.sha16 });
  }
  return out;
}

/** The rows the marker should name: those it names, and those the archive file alone still tells. */
export function rowsToName(ledger: Ledger, archive: ArchiveRead | undefined): Map<string, string> {
  const rows = new Map(archivedRows(ledger).rows);
  if (archive?.parsed && !archive.problem) {
    for (const [id, row] of unnamedRows(ledger, archive.parsed, "")) if ("sha16" in row) rows.set(id, row.sha16);
  }
  return rows;
}

/** Moved rows that went with a lost archive file: id → the line that records it (`sync --archive-lost`). */
export const lostRows = (ledger: Ledger): ReadonlyMap<string, number> =>
  new Map(lostRecordLines(ledger).filter(({ kind }) => kind === "row").map(({ key, line }) => [key, line]));

/** Write both retirement markers: every retired id, and the rows of those whose row is in the archive file. */
export function setRetiredRows(lines: readonly string[], retired: Iterable<RetirementId>, rows: ReadonlyMap<string, string>): string[] {
  const parse = (text: readonly string[]) => parseLedger(text.join("\n"));
  const out = setIdMarker([...lines], parse(lines), "expunged", [...retired]);
  const ledger = parse(out);
  const own = [...numberedPreambleLines(ledger, ARCHIVED_ROWS_MARKER)].filter(({ owned }) => owned).map(({ at }) => at);
  const entries = [...rows].sort(([a], [b]) => compareIds(parseId(a)!, parseId(b)!)).map(([id, sha16]) => `${id}=${sha16}`);
  const marker = entries.length > 0 ? [`<!-- issuemd:archived-rows: ${entries.join(",")} -->`] : [];
  for (const at of own.slice(1).reverse()) out.splice(at - 1, 1);
  if (own.length > 0) out.splice(own[0]! - 1, 1, ...marker);
  else if (marker.length > 0) out.splice(idMarkerRecords(ledger, "expunged").find(({ owned }) => owned)!.line, 0, ...marker);
  return out;
}

/** Whether the retirement markers can take `ids`. */
export const retirementFits = (ids: readonly RetirementId[]) => boundedRetirementList(ids) !== undefined;

// ---- putting rows back ---------------------------------------------------------

/**
 * The ledger with `rows` back at the end of its closed table, in the order
 * given. `at` is the first inserted line; the lines after the inserted run are
 * the ledger's own, moved down by `rows.length`.
 */
export function insertRows(ledger: Ledger, rows: readonly string[]): { lines: string[]; at: number } | { problem: string } {
  const table = tableRange(ledger, "closed");
  if (!table) return { problem: "the ledger has no closed table to put the row back into" };
  const at = table.end + 1;
  return { lines: insertLines(ledger.lines, at, [...rows]), at };
}

/** The row frame that holds #given's row, when the row is only there. */
export function movedRowOf(ledger: Ledger, given: string): { id: string; sha16: string } | undefined {
  const span = parseId(given);
  const id = span && idText(span);
  const sha16 = id && movedRows(ledger).get(id);
  return sha16 ? { id: id!, sha16 } : undefined;
}

/**
 * Where #given's row is when no table has it: the marker's word, or else the
 * archive file's. `readArchive` is called only for a retired id the ledger
 * does not place. Every command about one id asks here.
 */
export function findMovedRow(ledger: Ledger, given: string, readArchive: () => ArchiveRead | undefined): { id: string; sha16: string } | { id: string; problem: string } | undefined {
  const named = movedRowOf(ledger, given);
  if (named) return named;
  const id = parseExactId(given);
  if (!id || !expungedIds(ledger).ids.has(retirementId(id)) || lostRows(ledger).has(exactKey(id)) || idsInTables(ledger).has(singletonSpan(id))) return undefined;
  const archive = readArchive();
  if (!archive?.parsed || archive.problem) return undefined;
  const key = exactKey(id);
  const row = unnamedRows(ledger, { ...archive.parsed, frames: archive.parsed.frames.filter((frame) => frame.key === key) }, archive.name ?? "the archive file").get(key);
  return row && { id: key, ...row };
}

type RowsBack = {
  /** The ledger with the readable rows at the end of its closed table, in id order; its own lines when none is. */
  lines: string[];
  archiveFile: string;
  /** Each row put back: its line in the archive file. */
  rows: ReadonlyMap<string, number>;
  unreadable: ReadonlyMap<string, string>;
  /** Where a line of `lines` really is: a row put back is its archive line. */
  physicalLine: (line: number) => number;
};

/** The ledger with these moved rows (`movedRows`) back, read from the archive file. */
export function putRowsBack(ledger: Ledger, moved: ReadonlyMap<string, string>, file: string, archive: ArchiveRead | undefined): RowsBack {
  const archiveFile = archive?.name ?? archiveNameOf(file) ?? "the archive file";
  const ids = [...moved.keys()].sort((a, b) => compareIds(parseId(a)!, parseId(b)!));
  const none = (problem: string): RowsBack =>
    ({ lines: ledger.lines, archiveFile, rows: new Map(), unreadable: new Map(ids.map((id) => [id, problem])), physicalLine: (line) => line });
  if (file === "-") return none("the ledger was read from stdin; pass its path to locate the archive file");
  if (archive?.problem && !archive.missing) return none(archive.problem);
  if (!archive?.parsed) return none(absentProblem(archiveFile));
  const find = indexFrameLookup(archive.parsed);
  const texts: string[] = [], rows = new Map<string, number>(), unreadable = new Map<string, string>();
  for (const id of ids) {
    const read = readMovedRow(id, moved.get(id)!, archiveFile, find, ({ payload }) => payload);
    if ("problem" in read) { unreadable.set(id, read.problem); continue; }
    texts.push(read.row);
    // Heading, marker, fence, then the row.
    rows.set(id, read.frame.line + 3);
  }
  if (texts.length === 0) return { ...none(""), unreadable };
  const back = insertRows(ledger, texts);
  if ("problem" in back) return none(back.problem);
  const { lines, at } = back;
  const places = [...rows.values()];
  return { lines, archiveFile, rows, unreadable, physicalLine: (line) => line < at ? line : places[line - at] ?? line - places.length };
}

/** One moved row's frame and cells, or why they cannot be read. */
export function readMovedRow<F extends { kind: string }>(id: string, sha16: string, archiveFile: string,
  find: (kind: string, key: string, sha16: string) => { frame: F } | { missing: true } | { ambiguous: unknown }, load: (frame: F) => readonly string[] | undefined) {
  const found = find("row", id, sha16);
  if (!("frame" in found)) return { problem: `row frame ${id} sha256 ${sha16} ${"missing" in found ? "is missing or damaged" : "is not unique"} in ${archiveFile}` };
  const payload = load(found.frame);
  const parsed = payload ? parseRowPayload(id, payload) : { problem: "its payload cannot be read" };
  return "problem" in parsed ? parsed : { ...parsed, frame: found.frame };
}

/** `ids` without those of `drop` (reopen takes an id out of retirement). */
export const withoutRetired = (ledger: Preamble, drop: ReadonlySet<string>): RetirementId[] =>
  [...expungedIds(ledger).ownedIds].filter((id) => !drop.has(String(id)));

/** The id text of one single-id row, or undefined for a shared or range row. */
export const soleId = ({ ids }: Pick<Ledger["rows"]["closed"][number], "ids">): string | undefined =>
  ids.length === 1 && ids[0]!.start === ids[0]!.end ? idText(singletonSpan({ base: ids[0]!.start, suffix: ids[0]!.suffix })) : undefined;
