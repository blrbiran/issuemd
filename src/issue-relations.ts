import { compareIds, idText, parseId, type IdSpan } from "./issue-id.js";
import { contentHidden, expungedIds, physicalSectionLayout, preambleEnd, retirementId, type Diagnostic, type LedgerRow, type parseLedger } from "./ledger.js";
import { inlineCodeRangesInDocument } from "./scan.js";
import { err } from "./cli-result.js";
import { movedRows } from "./archived-row.js";

type Ledger = ReturnType<typeof parseLedger>;
export type RelationEdge = { from: string; to: string; line: number };
type RelationState = "live" | "retired" | "missing" | "ambiguous";
/** `row` is absent for a closed row that is only in the archive file. */
export type RelationNode = { id: string; state: RelationState; row?: LedgerRow };
type Problem = Diagnostic & { cause: "format" | "endpoint" | "cycle" };
type Inventory = { edges: readonly RelationEdge[]; problems: readonly Problem[]; range?: { start: number; end: number }; protected: readonly string[] };
export const RELATIONS_BEGIN = "<!-- issuemd:relations:begin v1 -->";
export const RELATIONS_END = "<!-- issuemd:relations:end -->";
const markerHint = /<!--[ \t]*issuemd:(?:relations:|depends-on(?=[: \t]|-->|$))/u;
const markerStart = /^ {0,3}<!--[ \t]*issuemd:(?:relations:|depends-on(?=[: \t]|-->|$))/u;
const edgeLine = /^<!-- issuemd:depends-on ([1-9]\d*[a-z]?) ([1-9]\d*[a-z]?) -->$/u;
const MAX_EDGES = 100_000;
const empty: Inventory = { edges: [], problems: [], protected: [] };
const inventories = new WeakMap<Ledger, Inventory>();
const views = new WeakMap<Ledger, { nodes: Map<string, RelationNode>; problems: readonly Problem[] }>();

export function relationId(id: string): IdSpan | undefined {
  const span = id.length <= 17 ? parseId(id) : undefined;
  return span && idText(span) === id ? span : undefined;
}
const compare = (left: string, right: string) => compareIds(relationId(left)!, relationId(right)!);
const key = ({ from, to }: Pick<RelationEdge, "from" | "to">) => `${from}:${to}`;
const problem = (line: number, cause: Problem["cause"], message: string): Problem => ({ code: "E135", line, cause, message });

export function inventoryRelations(ledger: Ledger): Inventory {
  const existing = inventories.get(ledger);
  if (existing) return existing;
  const result = readInventory(ledger);
  inventories.set(ledger, result);
  return result;
}

export function relationPreambleEnd(ledger: Ledger): number {
  return preambleEnd(ledger.lines, physicalSectionLayout(ledger).sections);
}

function readInventory(ledger: Ledger): Inventory {
  const { lines } = ledger;
  if (!lines.some((line) => markerHint.test(line))) return empty;
  const { masks } = physicalSectionLayout(ledger);
  const outside = relationPreambleEnd(ledger);
  const hidden = lines.map((_, at) => contentHidden(masks, at));
  const code = lines.some((line) => line.includes("`")) ? inlineCodeRangesInDocument(lines, hidden) : undefined;
  const seen: number[] = [];
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!;
    if (!markerStart.test(line) || masks.fenced[at] || masks.rawHtml[at]) continue;
    const opener = line.indexOf("<!--");
    if (masks.comments[at] && masks.commentOpeners.get(at) !== opener) continue;
    if (code?.get(at)?.some(([from, to]) => from <= opener && opener < to)) continue;
    seen.push(at);
  }
  if (!seen.length) return empty;
  const invalid = (at: number, message: string): Inventory => ({ edges: [], protected: seen.map((line) => lines[line]!), problems: [problem(at + 1, "format", message)] });
  const start = seen[0]!;
  const last = seen.at(-1)!;
  if (start === last || last >= outside || lines[start] !== RELATIONS_BEGIN || lines[last] !== RELATIONS_END || seen.length !== last - start + 1) {
    return invalid(start, "dependency records need one visible, contiguous relations v1 block before the first H2");
  }
  if (last - start - 1 > MAX_EDGES) return invalid(start, `dependency block exceeds ${MAX_EDGES} edges`);
  const edges: RelationEdge[] = [];
  const registered = new Set<string>();
  for (let at = start + 1; at < last; at++) {
    const match = edgeLine.exec(lines[at]!);
    if (!match || !relationId(match[1]!) || !relationId(match[2]!)) return invalid(at, "invalid dependency edge; use exact canonical issue IDs");
    const edge = { from: match[1]!, to: match[2]!, line: at + 1 };
    if (registered.has(key(edge))) return invalid(at, `duplicate dependency #${edge.from} → #${edge.to}`);
    registered.add(key(edge));
    edges.push(edge);
  }
  return { edges: edges.sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to)), problems: [],
    range: { start, end: last + 1 }, protected: lines.slice(start, last + 1) };
}

export function relationBlock(edges: readonly Pick<RelationEdge, "from" | "to">[]): string[] {
  return edges.length ? [RELATIONS_BEGIN,
    ...[...edges].sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to)).map(({ from, to }) => `<!-- issuemd:depends-on ${from} ${to} -->`), RELATIONS_END] : [];
}

/** Sweep only actual endpoint IDs, never expand a row's interval. */
function endpoints(ledger: Ledger, ids: readonly string[]): Map<string, RelationNode> {
  const nodes = new Map<string, RelationNode>();
  const bySuffix = new Map<string, { id: string; span: IdSpan }[]>();
  for (const id of [...new Set(ids)].sort(compare)) {
    const span = relationId(id)!;
    const list = bySuffix.get(span.suffix) ?? [];
    list.push({ id, span });
    bySuffix.set(span.suffix, list);
  }
  const source = [...ledger.rows.open, ...ledger.rows.closed];
  const all = [...source, ...ledger.unreadable];
  // Each row-span contributes its count and (one-based) row index to a
  // difference array, making overlapping or unreadable owners observable.
  const changes = new Map([...bySuffix].map(([suffix, group]) => [suffix,
    { group, counts: new Int32Array(group.length + 1), owners: new Float64Array(group.length + 1) }]));
  const lower = (group: readonly { span: IdSpan }[], at: number, upper = false) => {
    let first = 0, last = group.length;
    while (first < last) {
      const mid = (first + last) >>> 1;
      if (group[mid]!.span.start < at || (upper && group[mid]!.span.start === at)) first = mid + 1;
      else last = mid;
    }
    return first;
  };
  all.forEach((row, index) => {
    for (const span of row.ids ?? []) {
      const bucket = changes.get(span.suffix);
      if (!bucket) continue;
      const start = lower(bucket.group, span.start), end = lower(bucket.group, span.end, true);
      if (start === end) continue;
      bucket.counts[start]!++; bucket.counts[end]!--;
      bucket.owners[start]! += index + 1; bucket.owners[end]! -= index + 1;
    }
  });
  const retired = expungedIds(ledger).ids;
  const moved = movedRows(ledger);
  for (const { group, counts, owners } of changes.values()) {
    let count = 0, owner = 0;
    for (const [index, { id, span }] of group.entries()) {
      count += counts[index]!; owner += owners[index]!;
      const isRetired = retired.has(retirementId({ base: span.start, suffix: span.suffix }));
      const row = count === 1 && !isRetired ? source[owner - 1] : undefined;
      const state = row || moved.has(id) ? "live" : count !== 0 ? "ambiguous" : isRetired ? "retired" : "missing";
      nodes.set(id, { id, state, ...(row ? { row } : {}) });
    }
  }
  return nodes;
}

/** Iterative Kosaraju: index actual edge endpoints, and diagnose only actual cyclic edges. */
function cyclicEdges(edges: readonly RelationEdge[]): Set<string> {
  const forward = new Map<string, string[]>();
  const reverse = new Map<string, string[]>();
  const links = (map: Map<string, string[]>, id: string) => {
    const found = map.get(id);
    if (found) return found;
    const list: string[] = [];
    map.set(id, list);
    return list;
  };
  for (const { from, to } of edges) {
    links(forward, from).push(to); links(forward, to);
    links(reverse, to).push(from);
  }
  const used = new Set<string>();
  const order: string[] = [];
  for (const id of forward.keys()) {
    if (used.has(id)) continue;
    used.add(id);
    const stack = [{ id, at: 0 }];
    while (stack.length) {
      const top = stack.at(-1)!;
      const next = forward.get(top.id)![top.at++];
      if (next === undefined) { order.push(top.id); stack.pop(); }
      else if (!used.has(next)) { used.add(next); stack.push({ id: next, at: 0 }); }
    }
  }
  const group = new Map<string, string>();
  for (let at = order.length - 1; at >= 0; at--) {
    const id = order[at]!;
    if (group.has(id)) continue;
    group.set(id, id);
    const stack = [id];
    while (stack.length) for (const next of reverse.get(stack.pop()!) ?? []) {
      if (!group.has(next)) { group.set(next, id); stack.push(next); }
    }
  }
  return new Set(edges.filter(({ from, to }) => group.get(from) === group.get(to)).map(key));
}

function diagnose(edges: readonly RelationEdge[], nodes: ReadonlyMap<string, RelationNode>): Problem[] {
  const cyclic = cyclicEdges(edges);
  const found: Problem[] = [];
  for (const item of edges) {
    const { line, from, to } = item;
    for (const id of new Set([from, to])) {
      const state = nodes.get(id)!.state;
      if (state === "missing" || state === "ambiguous") found.push(problem(line, "endpoint", `dependency #${from} → #${to}: endpoint #${id} is ${state}`));
    }
    if (cyclic.has(key(item))) found.push(problem(line, "cycle", `dependency #${from} → #${to} ${from === to ? "is a self cycle" : "is in a cycle"}`));
  }
  return found;
}

export function relationView(ledger: Ledger, exactExtras: readonly string[] = []) {
  const inventory = inventoryRelations(ledger);
  if (inventory.problems.length) return { ...inventory, nodes: new Map<string, RelationNode>() };
  const edges = inventory.edges;
  const ids = [...edges.flatMap(({ from, to }) => [from, to]), ...exactExtras];
  if (!ids.length) return { ...inventory, nodes: new Map<string, RelationNode>() };
  const prior = exactExtras.length === 0 ? views.get(ledger) : undefined;
  if (prior) return { ...inventory, ...prior };
  const nodes = endpoints(ledger, ids);
  const result = { nodes, problems: diagnose(edges, nodes) };
  if (!exactExtras.length) views.set(ledger, result);
  return { ...inventory, ...result };
}

export function relationTransitionRefusal(before: Ledger, after: Ledger, reviewed?: readonly string[]) {
  const expected = reviewed ?? inventoryRelations(before).protected;
  const actual = inventoryRelations(after).protected;
  return expected.length !== actual.length || expected.some((line, index) => line !== actual[index])
    ? err("issuemd: refusing to write; managed dependency records would change outside the selected relate operation\n", 3)
    : undefined;
}

export function relationDiagnostics(ledger: Ledger): Diagnostic[] {
  if (inventoryRelations(ledger).protected.length === 0) return [];
  return relationView(ledger).problems.map(({ cause, ...diagnostic }) => diagnostic);
}
