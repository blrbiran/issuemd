/**
 * A closed row that left the table (round 31). `expunge` moves the row into
 * one archive frame of kind `row`, whose payload is that row byte for byte
 * (its record pointer included), and the preamble marker
 *
 *     <!-- issuemd:archived-rows: 5=0123456789abcdef,22a=fedcba9876543210 -->
 *
 * names each such id with its frame's digest: a subset of the `expunged` ids.
 *
 * Nothing else reads a moved row. A reader or writer that wants one puts it
 * back at the end of the closed table (`insertRows`, in memory) and runs the
 * logic every closed row has. A row standing in a table always wins over the
 * marker, so the markers need not change for that.
 */
import { archiveNameOf, findFrame, type ArchiveRead } from "./archive-file.js";
import { parseRowPayload } from "./frame-dependencies.js";
import { compareIds, exactKey, IdSet, idText, parseExactId, parseId, singletonSpan } from "./issue-id.js";
import { boundedRetirementList, expungedIds, ID_MARKER_LIMIT, lostRecordLines, numberedPreambleLines, parseLedger, retirementId, setIdMarker, skippedIds, idMarkerRecords, type Preamble, type RetirementId } from "./ledger.js";
import { insertLines, tableRange } from "./ledger-edit.js";

type Ledger = ReturnType<typeof parseLedger>;

// ---- the marker --------------------------------------------------------------

type ArchivedRows = {
  /** id → the first 16 hex digits of its row frame's sha256. */
  rows: ReadonlyMap<string, string>;
  /** The marker's line, when there is one. */
  line?: number;
  problems: { line: number; message: string }[];
};

const MARKER = /^ {0,3}<!-- issuemd:archived-rows:/;
const FULL = /^ {0,3}<!-- issuemd:archived-rows: (\S+) -->[ \t]*$/;
const cache = new WeakMap<readonly string[], ArchivedRows>();

function parseEntries(text: string): Map<string, string> | undefined {
  const rows = new Map<string, string>();
  for (const entry of text.split(",")) {
    const match = /^([1-9]\d*[a-z]?)=([0-9a-f]{16})$/.exec(entry);
    const id = match && parseExactId(match[1]!);
    if (!id || exactKey(id) !== match[1] || rows.has(match[1]!) || rows.size === ID_MARKER_LIMIT) return undefined;
    rows.set(match[1]!, match[2]!);
  }
  return rows;
}

/** What the marker says, whether or not a table also has a row for the id. */
export function archivedRows(ledger: Preamble): ArchivedRows {
  const cached = cache.get(ledger.lines);
  if (cached) return cached;
  const problems: ArchivedRows["problems"] = [];
  let rows: ReadonlyMap<string, string> = new Map();
  let line: number | undefined;
  for (const record of numberedPreambleLines(ledger, MARKER)) {
    if (!record.owned) continue;
    if (line !== undefined) {
      problems.push({ line: record.at, message: `The archived-rows marker is duplicated (first at L${line}); merge them into one preamble marker` });
      continue;
    }
    line = record.at;
    const parsed = parseEntries(FULL.exec(record.line)?.[1] ?? "");
    if (!parsed) {
      problems.push({ line, message: "The archived-rows marker is malformed; it lists each id once as ID=SHA16, e.g. '<!-- issuemd:archived-rows: 5=0123456789abcdef -->' (restore it, for example from git)" });
      continue;
    }
    rows = parsed;
    const retired = expungedIds(ledger).ownedIds;
    const outside = [...parsed.keys()].filter((id) => !retired.has(retirementId(parseExactId(id)!)));
    if (outside.length > 0) problems.push({ line, message: `The archived-rows marker names ${outside.map((id) => `#${id}`).join(", ")}, which the expunged marker does not; add the id(s) there` });
  }
  const facts = { rows, ...(line === undefined ? {} : { line }), problems };
  cache.set(ledger.lines, facts);
  return facts;
}

/** The first id marker nothing may be allocated, retired or rewritten past (E133). */
export const idMarkerProblem = (ledger: Preamble) =>
  [...expungedIds(ledger).problems, ...skippedIds(ledger).problems, ...archivedRows(ledger).problems][0];

/** The ids whose row is only in the archive file: a row in a table (readable or not) wins. */
export function movedRows(ledger: Ledger): ReadonlyMap<string, string> {
  const { rows } = archivedRows(ledger);
  if (rows.size === 0) return rows;
  const live = new IdSet([...ledger.rows.open, ...ledger.rows.closed, ...ledger.unreadable].flatMap(({ ids }) => ids ?? []));
  return new Map([...rows].filter(([id]) => !live.has(parseId(id)!)));
}

/** Moved rows that went with a lost archive file: id → the line that records it (`sync --archive-lost`). */
export const lostRows = (ledger: Ledger): ReadonlyMap<string, number> =>
  new Map(lostRecordLines(ledger).filter(({ kind }) => kind === "row").map(({ key, line }) => [key, line]));

/** Write both retirement markers: every retired id, and the rows of those whose row is in the archive file. */
export function setRetiredRows(lines: readonly string[], retired: Iterable<RetirementId>, rows: ReadonlyMap<string, string>): string[] {
  const parse = (text: readonly string[]) => parseLedger(text.join("\n"));
  const out = setIdMarker([...lines], parse(lines), "expunged", [...retired]);
  const ledger = parse(out);
  const own = [...numberedPreambleLines(ledger, MARKER)].filter(({ owned }) => owned).map(({ at }) => at);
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
 * The ledger with #id's moved row back, read from the archive file. `at` is
 * its line there and `archiveLine` its line in `archiveFile`, so a reader can
 * name the place that exists.
 */
export function putRowBack(ledger: Ledger, { id, sha16 }: { id: string; sha16: string }, file: string, archive: ArchiveRead | undefined):
  { lines: string[]; at: number; archiveFile: string; archiveLine: number } | { problem: string } {
  const archiveFile = archive?.name ?? archiveNameOf(file) ?? "the archive file";
  if (archive?.problem && !archive.missing) return { problem: archive.problem };
  if (!archive?.parsed) return { problem: `'${archiveFile}' is missing` };
  const found = findFrame(archive.parsed, "row", id, sha16);
  if (!("frame" in found)) return { problem: `row frame ${id} sha256 ${sha16} ${"missing" in found ? "is missing or damaged" : "is not unique"} in ${archiveFile}` };
  const payload = parseRowPayload(id, found.frame.payload);
  if ("problem" in payload) return payload;
  const back = insertRows(ledger, [payload.row]);
  // Heading, marker, fence, then the row.
  return "problem" in back ? back : { ...back, archiveFile, archiveLine: found.frame.line + 3 };
}

/** `ids` without those of `drop` (reopen takes an id out of retirement). */
export const withoutRetired = (ledger: Preamble, drop: ReadonlySet<string>): RetirementId[] =>
  [...expungedIds(ledger).ownedIds].filter((id) => !drop.has(String(id)));

/** The id text of one single-id row, or undefined for a shared or range row. */
export const soleId = ({ ids }: Pick<Ledger["rows"]["closed"][number], "ids">): string | undefined =>
  ids.length === 1 && ids[0]!.start === ids[0]!.end ? idText(singletonSpan({ base: ids[0]!.start, suffix: ids[0]!.suffix })) : undefined;
