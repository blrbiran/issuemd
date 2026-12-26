/**
 * Export files from before round 31, when `expunge` moved rows to a file the
 * user named. They are plain Markdown the user keeps; issuemd never opens
 * them. The preamble only remembers which ids went to which file, in one line
 * per path (v1), or in `expunged-to:v2` lines that also carried digests
 * nobody checks any more. `compact --closed-records` rewrites v2 lines as v1.
 */
import { compareIds, exactKey, parseExactId, parseId } from "./issue-id.js";
import { archivedRows, idsInTables } from "./archived-rows-marker.js";
import { boundedRetirementList, expungedIds, numberedPreambleLines, parseRetirementIds, retirementId, type parseLedger, type RetirementId } from "./ledger.js";

type Ledger = ReturnType<typeof parseLedger>;
type ExportRoute = { ids: RetirementId[]; path: string; line: number };
type LegacyExports = {
  /** Each id still there once: a v2 line wins over a v1 line. */
  routes: ExportRoute[];
  /** The v2 lines, `expunged-proof-required` included. */
  v2: number[];
  problems: { line: number; message: string }[];
};

const ANY = /^ {0,3}<!-- issuemd:expunged-(?:to|proof-required):/u;
const V1 = /^ {0,3}<!-- issuemd:expunged-to: (\S+) path="([^"<>\p{Cc}\u2028\u2029]+)" -->[ \t]*$/u;
const V2 = /^ {0,3}<!-- issuemd:expunged-to:v2 owner="[^"<>]+" path="([^"<>]+)" count=\d+ proofs="([^"<>]+)" -->[ \t]*$/u;
const V2_ANY = /^ {0,3}<!-- issuemd:expunged-(?:to:v2|proof-required:)/u;
const cache = new WeakMap<readonly string[], LegacyExports>();

function decodePath(text: string): string | undefined {
  try {
    const path = decodeURIComponent(text);
    return path.includes("\0") ? undefined : path;
  } catch { return undefined; }
}

function proofIds(text: string): RetirementId[] | undefined {
  const ids: RetirementId[] = [];
  for (const tuple of text.split(",")) {
    const [text, digest] = tuple.split(":");
    const id = parseExactId(text ?? "");
    if (!id || exactKey(id) !== text || !digest) return undefined;
    ids.push(retirementId(id));
  }
  return ids;
}

export function legacyExports(ledger: Ledger): LegacyExports {
  const cached = cache.get(ledger.lines);
  if (cached) return cached;
  const old: ExportRoute[] = [], proved: ExportRoute[] = [];
  const v2: number[] = [];
  const problems: LegacyExports["problems"] = [];
  for (const { line: text, at: line, owned } of numberedPreambleLines(ledger, ANY)) {
    if (!owned) continue;
    const second = V2_ANY.test(text);
    if (second) v2.push(line);
    if (text.includes("issuemd:expunged-proof-required:")) continue;
    const match = (second ? V2 : V1).exec(text);
    const path = match && decodePath(match[second ? 1 : 2]!);
    const ids = match && (second ? proofIds(match[2]!) : parseRetirementIds(match[1]!));
    if (path && ids) (second ? proved : old).push({ ids, path, line });
    else problems.push({ line, message: "this expunged-to record cannot be read, so its export file is not known; restore the line (for example from git)" });
  }
  // A route is over once the id's row is in the archive file, or back in a
  // table (#500). An id that is merely missing from the expunged marker keeps
  // its route: with that marker damaged it is the last trace of the id.
  const retired = expungedIds(ledger), moved = archivedRows(ledger).rows, live = idsInTables(ledger);
  const holds = (id: RetirementId) => !moved.has(String(id)) && (retired.problems.length > 0 || retired.ids.has(id) || !live.has(parseId(String(id))!));
  const seen = new Set<RetirementId>();
  const routes = [...proved, ...old].flatMap(({ ids, path, line }) => {
    const own = ids.filter((id) => !seen.has(id) && holds(id));
    for (const id of own) seen.add(id);
    return own.length > 0 ? [{ ids: own, path, line }] : [];
  }).sort((left, right) => left.line - right.line);
  const facts = { routes, v2, problems };
  cache.set(ledger.lines, facts);
  return facts;
}

/** The routes grouped by path, in file order. */
export function exportsByPath(ledger: Ledger): ExportRoute[] {
  const byPath = new Map<string, ExportRoute>();
  for (const { ids, path, line } of legacyExports(ledger).routes) {
    const known = byPath.get(path);
    if (known) known.ids.push(...ids);
    else byPath.set(path, { ids: [...ids], path, line });
  }
  const order = (left: RetirementId, right: RetirementId) => compareIds(parseId(String(left))!, parseId(String(right))!);
  return [...byPath.values()].map((route) => ({ ...route, ids: route.ids.sort(order) }));
}

/** The export file an older build moved #id's row to. */
export const exportedTo = (ledger: Ledger, id: RetirementId): string | undefined =>
  legacyExports(ledger).routes.find(({ ids }) => ids.includes(id))?.path;

/** `lines` with every export route in one v1 line per path, when v2 lines are left and all can be read. */
export function compactExportMarkers(ledger: Ledger, lines: readonly string[]): string[] | undefined {
  const { routes, v2, problems } = legacyExports(ledger);
  if (v2.length === 0 || problems.length > 0) return undefined;
  const drop = new Set([...v2, ...routes.map(({ line }) => line)]);
  const compact: string[] = [];
  for (const { ids, path } of exportsByPath(ledger)) {
    const list = boundedRetirementList(ids);
    if (list === undefined) return undefined;
    compact.push(`<!-- issuemd:expunged-to: ${list} path="${path.replace(/[%"<>\p{Cc}\u2028\u2029]/gu, encodeURIComponent)}" -->`);
  }
  const first = Math.min(...drop);
  return lines.flatMap((text, index) => index + 1 === first ? compact : drop.has(index + 1) ? [] : [text]);
}
