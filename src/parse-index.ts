import { bodyBlocks, type BodyBlock, type parseLedger } from "./ledger.js";
import { bodyForIssue, findRow, rowName, spanText, type FoundRow } from "./ledger-read.js";
import { inventoryCloseNotes, type CloseNoteInventory } from "./close-notes.js";
import { plainBodyFences, type FenceScan } from "./scan.js";
import { testStage } from "./io.js";

type Ledger = ReturnType<typeof parseLedger>;
type RowLookup = (id: string) => FoundRow | undefined;
type Entry = Pick<FoundRow, "row" | "table" | "span"> & { order: number };

function indexRows(ledger: Ledger): RowLookup {
  testStage("index-ledger-rows");
  const exact = new Map<string, Entry>();
  const ranges: Entry[] = [];
  const orderedLookup: RowLookup = (id) => findRow(ledger, id);
  for (const table of ["open", "closed"] as const) {
    for (const row of ledger.rows[table]) {
      for (const span of row.ids) {
        const key = spanText(span);
        if (exact.has(key)) return orderedLookup;
        const entry = { row, table, span, order: exact.size };
        exact.set(key, entry);
        if (span.start !== span.end) ranges.push(entry);
      }
    }
  }
  ranges.sort((a, b) => a.span.start - b.span.start);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i - 1]!.span.end >= ranges[i]!.span.start) return orderedLookup;
  }

  return (given) => {
    const id = rowName(given);
    let match = exact.get(id);
    let resolved = id;
    if (ranges.length > 0 && /^\d+$/.test(id)) {
      const numeric = Number(id);
      let low = 0;
      let high = ranges.length;
      while (low < high) {
        const mid = low + Math.floor((high - low) / 2);
        if (ranges[mid]!.span.end < numeric) low = mid + 1;
        else high = mid;
      }
      const range = ranges[low];
      // A preceding range can shadow even an exact row for a bare ID.
      if (range && range.span.start <= numeric && (!match || range.order < match.order)) {
        match = range;
        resolved = String(numeric);
      }
    }
    if (!match) return undefined;
    const { row, table, span } = match;
    return { row, table, span, id: resolved, inRange: span.start !== span.end };
  };
}

type LocalBody = { lines: string[]; fences: FenceScan };
export type ReadBodyScan = (line: number, end: number) => LocalBody | undefined;

export type ParseIndex = {
  bodyBlocks(): readonly BodyBlock[];
  findRow(id: string): FoundRow | undefined;
  bodyFor(found: FoundRow): BodyBlock | undefined;
  closeNotes(): CloseNoteInventory;
  /** Unmasked body-local scan with fresh list and fence state. */
  localBody(line: number, end: number): LocalBody;
  scansFor(blocks: Iterable<BodyBlock>): ReadBodyScan;
};

/** Queries over one stable parse, built only when the caller needs them. */
export function createParseIndex(parsed: () => Ledger): ParseIndex {
  let blocks: readonly BodyBlock[] | undefined;
  let firstId: string | undefined;
  let firstMatch: FoundRow | undefined;
  let rowLookup: RowLookup | undefined;
  let bodyForRow: { row: FoundRow; block: BodyBlock | undefined } | undefined;
  const indexedBodies = () => blocks ??= bodyBlocks(parsed());
  const bodySlices = new Map<string, LocalBody>();
  const localBody = (line: number, end: number) => {
    const key = `${line}:${end}`;
    const cached = bodySlices.get(key);
    if (cached) return cached;
    testStage("indexed-body-scan");
    const lines = parsed().lines.slice(line - 1, end);
    const body = { lines, fences: plainBodyFences(lines) };
    bodySlices.set(key, body);
    return body;
  };
  return {
    bodyBlocks: indexedBodies,
    closeNotes: () => inventoryCloseNotes(parsed()),
    localBody,
    bodyFor(found) {
      if (bodyForRow?.row !== found) bodyForRow = { row: found, block: bodyForIssue(parsed(), found, indexedBodies()) };
      return bodyForRow.block;
    },
    scansFor(selected) {
      const extents = new Map(Array.from(selected, ({ line, end }) => [line, end]));
      return (line, end) => extents.get(line) === end ? localBody(line, end) : undefined;
    },
    findRow(id) {
      // A command that selects one ID can reuse its answer without indexing every row.
      if (firstId === undefined) {
        firstMatch = findRow(parsed(), id);
        firstId = id;
      }
      if (id === firstId) return firstMatch;
      return (rowLookup ??= indexRows(parsed()))(id);
    },
  };
}
