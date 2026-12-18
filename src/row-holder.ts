// Round 72: one-time row index for callers that test every `#N` of a ledger.
// Kept out of ledger-read.ts, whose declaration was a frozen package-root file until 0.2.0.
import type { IdSpan } from "./issue-id.js";
import type { parseLedger } from "./ledger.js";
import { rowName, spanText } from "./ledger-read.js";

/**
 * `(id) => findRow(ledger, id) !== undefined`, answered from a one-time
 * index instead of a scan of every row (round 72: callers that test every
 * `#N` of a ledger made the scan quadratic). Same rule as findRow: an exact
 * span text, or a bare number inside a range span. Build it per use: it
 * reads `ledger.rows` once and does not see later edits.
 */
export function rowHolder(ledger: ReturnType<typeof parseLedger>): (id: string) => boolean {
  const exact = new Set<string>();
  const ranges: IdSpan[] = [];
  for (const table of ["open", "closed"] as const) {
    for (const row of ledger.rows[table]) {
      for (const span of row.ids) {
        exact.add(spanText(span));
        if (span.start !== span.end) ranges.push(span);
      }
    }
  }
  return (given) => {
    const id = rowName(given);
    if (exact.has(id)) return true;
    if (!/^\d+$/.test(id) || ranges.length === 0) return false;
    const bare = Number(id);
    return ranges.some((span) => span.start <= bare && bare <= span.end);
  };
}
