/**
 * Per-parse lookup tables for the two hot linear scans of the write planners:
 * "the open row that covers this id" and "the body blocks of this id".
 *
 * `check`'s compaction report and `body --all-open` ask both questions once
 * per open issue. Looking them up by scanning every row (or every body block)
 * turned a linear command into O(N²): 8.8k issues took 3.5 s for `check` and
 * 17.6k took 13.7 s, against 0.3 s and 0.5 s once indexed. The tables below
 * are built once per parse and answer in O(1) / O(log ranges).
 *
 * `openRow` is deliberately conservative: a table whose ranges overlap falls
 * back to the literal first-match scan, because "the first row that covers
 * this id" then depends on row order in a way a disjoint binary search cannot
 * reproduce. The fast path and the fallback return the same kind of object,
 * so no caller can tell which one ran.
 *
 * Every export is `@internal`: these are implementation seams, not API.
 */
import { bodyBlocks, type BodyBlock, type LedgerRow, type parseLedger } from "./ledger.js";
import { idText, parseId, spanCovers, type IdSpan } from "./issue-id.js";
import { noteProjection } from "./ledger-facts.js";

type Ledger = ReturnType<typeof parseLedger>;

type RowMatch = { row: LedgerRow; order: number };

type RowIndex = {
  /** Single ids (`7`, `12a`) → the earliest row that lists them verbatim. */
  exact: Map<string, RowMatch>;
  /** Range ids (`5–7`) → the earliest row that covers each suffix's ranges. */
  ranges: Map<string, { span: IdSpan; order: number }[]>;
};

const rowIndexes = new WeakMap<readonly LedgerRow[], RowIndex | null>();

/**
 * Build (once) the exact-id and range tables for one open-row array, or null
 * when overlapping ranges make an order-exact index impossible.
 */
function indexFor(rows: readonly LedgerRow[]): RowIndex | null {
  if (rowIndexes.has(rows)) return rowIndexes.get(rows)!;
  noteProjection("rowIndex");
  const exact = new Map<string, RowMatch>();
  const bySuffix = new Map<string, { span: IdSpan; order: number }[]>();
  for (const [order, row] of rows.entries()) {
    for (const span of row.ids) {
      if (span.start === span.end) {
        const key = idText(span);
        if (!exact.has(key)) exact.set(key, { row, order });
        continue;
      }
      const group = bySuffix.get(span.suffix) ?? [];
      group.push({ span, order });
      bySuffix.set(span.suffix, group);
    }
  }
  const ranges = new Map<string, { span: IdSpan; order: number }[]>();
  for (const [suffix, group] of bySuffix) {
    group.sort((a, b) => a.span.start - b.span.start || a.order - b.order);
    for (let i = 1; i < group.length; i++) {
      // `find` would answer the first row in array order, which a start-sorted
      // search cannot recover once two ranges cover the same number.
      if (group[i - 1]!.span.end >= group[i]!.span.start) {
        rowIndexes.set(rows, null);
        return null;
      }
    }
    ranges.set(suffix, group);
  }
  const index: RowIndex = { exact, ranges };
  rowIndexes.set(rows, index);
  return index;
}

/**
 * The first row of `rows` whose ids cover `id` — the same answer as
 * `rows.find((row) => row.ids.some((span) => spanCovers(span, parsed)))`,
 * which every planner used to run per issue. `id` must already be valid
 * (`parseId(id)` non-null and `idText` equal to `id`).
 */
/** @internal */
export function rowCovering(rows: readonly LedgerRow[], id: string): LedgerRow | undefined {
  const parsed = parseId(id);
  if (parsed === undefined) return undefined;
  const index = indexFor(rows);
  if (index === null) return rows.find((row) => row.ids.some((span) => spanCovers(span, parsed)));
  const exact = index.exact.get(id);
  const group = index.ranges.get(parsed.suffix);
  let range: { row: LedgerRow; order: number } | undefined;
  if (group && group.length > 0) {
    let low = 0;
    let high = group.length;
    while (low < high) {
      const mid = low + Math.floor((high - low) / 2);
      if (group[mid]!.span.start <= parsed.start) low = mid + 1;
      else high = mid;
    }
    const candidate = group[low - 1];
    if (candidate && candidate.span.end >= parsed.start) {
      range = { row: rows[candidate.order]!, order: candidate.order };
    }
  }
  if (exact && range) return exact.order <= range.order ? exact.row : range.row;
  return exact?.row ?? range?.row;
}

const bodyIndexes = new WeakMap<readonly BodyBlock[] | readonly unknown[], Map<string, BodyBlock[]>>();

function bodyMap(ledger: Ledger): Map<string, BodyBlock[]> {
  // Key on `sections`: the same lifetime `bodyBlockCache` uses, so a ledger
  // view that only spreads the parse (`{ ...parsed }`) shares this index.
  const key = ledger.sections as readonly unknown[];
  const cached = bodyIndexes.get(key);
  if (cached) return cached;
  noteProjection("bodyMap");
  const map = new Map<string, BodyBlock[]>();
  for (const block of bodyBlocks(ledger)) {
    const name = idText(block.id);
    const list = map.get(name);
    if (list) list.push(block);
    else map.set(name, [block]);
  }
  bodyIndexes.set(key, map);
  return map;
}

/**
 * Every `### Issue` body whose id text is `id`, in document order. Same answer
 * as `bodyBlocks(ledger).filter((block) => idText(block.id) === id)`, without
 * copying the full block list on each call.
 */
/** @internal */
export function bodyBlocksFor(ledger: Ledger, id: string): readonly BodyBlock[] {
  return bodyMap(ledger).get(id) ?? [];
}

/** The set of body ids, for "does this id have a body" checks. */
/** @internal */
export function bodyIdsOf(ledger: Ledger): ReadonlyMap<string, BodyBlock[]> {
  return bodyMap(ledger);
}