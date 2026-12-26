/**
 * The preamble marker that says which archive frame holds a moved row
 * (`archived-rows: ID=SHA16,…`), as text. What it means for a row is
 * archived-row.ts; this is below it so legacy-exports.ts can ask too.
 */
import { exactKey, IdSet, parseExactId } from "./issue-id.js";
import { expungedIds, ID_MARKER_LIMIT, numberedPreambleLines, retirementId, skippedIds, type parseLedger, type Preamble } from "./ledger.js";

type ArchivedRows = {
  /** id → the first 16 hex digits of its row frame's sha256. */
  rows: ReadonlyMap<string, string>;
  /** The marker's line, when there is one. */
  line?: number;
  problems: { line: number; message: string }[];
};

export const ARCHIVED_ROWS_MARKER = /^ {0,3}<!-- issuemd:archived-rows:/;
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
  for (const record of numberedPreambleLines(ledger, ARCHIVED_ROWS_MARKER)) {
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
    const retired = expungedIds(ledger);
    // Of a marker that cannot be read nothing follows; it is an error itself (#525).
    if (retired.problems.length > 0) continue;
    const outside = [...parsed.keys()].filter((id) => !retired.ownedIds.has(retirementId(parseExactId(id)!)));
    // Both are always written together, so the other marker lost ids, perhaps more than these.
    if (outside.length > 0) problems.push({ line, message: `The archived-rows marker names ${outside.map((id) => `#${id}`).join(", ")}, which the expunged marker does not; that marker lost ids, perhaps others too: restore it (for example from git), or add the id(s) there` });
  }
  const facts = { rows, ...(line === undefined ? {} : { line }), problems };
  cache.set(ledger.lines, facts);
  return facts;
}

/** The first id marker nothing may be allocated, retired or rewritten past (E133). */
export const idMarkerProblem = (ledger: Preamble) =>
  [...expungedIds(ledger).problems, ...skippedIds(ledger).problems, ...archivedRows(ledger).problems][0];

/** Every id a table holds, in a row that can be read or not. */
export const idsInTables = (ledger: ReturnType<typeof parseLedger>): IdSet =>
  new IdSet([...ledger.rows.open, ...ledger.rows.closed, ...ledger.unreadable].flatMap(({ ids }) => ids ?? []));
