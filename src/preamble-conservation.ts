import { legacyExports } from "./legacy-exports.js";
import { archivedRows } from "./archived-rows-marker.js";
import { allocatedMax, expungedIds, highWaterRecords, skippedIds, type parseLedger } from "./ledger.js";

type Ledger = ReturnType<typeof parseLedger>;

function sameSet<T>(left: ReadonlySet<T>, right: ReadonlySet<T>): boolean {
  return left.size === right.size && [...left].every((item) => right.has(item));
}

const rowPointers = (ledger: Ledger): ReadonlySet<string> => new Set(Array.from(archivedRows(ledger).rows, (entry) => entry.join("=")));

function exportRoutes(ledger: Ledger): ReadonlySet<string> {
  return new Set(legacyExports(ledger).routes.flatMap(({ ids, path }) => ids.map((id) => JSON.stringify([id, path]))));
}

/** The rebuilt document must hold the same reservations and export routes. */
export function changedPreambleHistory(before: Ledger, after: Ledger): string | undefined {
  const water = highWaterRecords(before);
  const retired = expungedIds(before), nextRetired = expungedIds(after);
  const skipped = skippedIds(before), nextSkipped = skippedIds(after);
  const hasNumberMarkers = water.length > 0 || retired.ids.size > 0 || skipped.ids.size > 0;
  if ((hasNumberMarkers && allocatedMax(after) < allocatedMax(before)) ||
      retired.problems.length || archivedRows(before).problems.length || !sameSet(rowPointers(before), rowPointers(after)) || skipped.problems.length || water.some(({ value }) => value === undefined) ||
      !sameSet(retired.ids, nextRetired.ids) || !sameSet(retired.ownedIds, nextRetired.ownedIds) ||
      !sameSet(skipped.ids, nextSkipped.ids) || !sameSet(skipped.hiddenIds, nextSkipped.hiddenIds) ||
      !sameSet(skipped.ownedIds, nextSkipped.ownedIds) ||
      legacyExports(before).problems.length !== legacyExports(after).problems.length || !sameSet(exportRoutes(before), exportRoutes(after))) {
    return "refusing to change numbered preamble history; preserve the original records before converting";
  }
  return undefined;
}
