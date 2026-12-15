/**
 * One registry for the per-ledger projection caches.
 *
 * The parser is a pure function of the source text, and every command derives
 * the same handful of facts from one parse: fences, visibility, archive
 * inventory, body blocks, prose references, close notes. Each of those
 * derivations is a pure function of an array (`lines`, `sections`, `rows`),
 * cached in a module-level `WeakMap` keyed on that array's identity — the same
 * lifetime the parse snapshot has.
 *
 * Before this module, thirteen such caches lived in seven files with no single
 * place that knew they existed. Nothing could answer "how many times does one
 * `check` compute the archive inventory?", so a consumer that re-derived a
 * fact cost time with no gate to catch it.
 *
 * This module is that single owner: `PROJECTIONS` names every cache and where
 * it lives; `noteProjection` bumps a counter in the cache's miss branch;
 * `projectionStats` reports the counts. The caches themselves stay next to the
 * compute functions they memoize — moving them here would make `ledger.ts`
 * import this module and this module import `ledger.ts`, a runtime cycle that
 * the emitted-code gate in `tests/runtime-dependencies.test.ts` rejects.
 *
 * Counters are only kept when `ISSUEMD_TEST_HOOKS=1`, so a normal run pays one
 * environment lookup for the whole process, not one per derivation.
 */

/** Where each projection cache lives; the file is the owner, not this module. */
export const PROJECTIONS = {
  blankRuns: "blank-lines.ts",
  fences: "body-scope.ts",
  diagnosticView: "body-scope.ts",
  closeNoteInventory: "close-notes.ts",
  rowIndex: "document-index.ts",
  bodyMap: "document-index.ts",
  proseScan: "ledger-search.ts",
  framePseudo: "ledger-search.ts",
  archiveMasks: "ledger.ts",
  archiveInventory: "ledger.ts",
  inPlace: "ledger.ts",
  bodyBlockList: "ledger.ts",
  fencedLines: "scan.ts",
  sectionPositions: "section-claims.ts",
  sectionClaims: "section-claims.ts",
} as const satisfies Record<string, string>;

type Projection = keyof typeof PROJECTIONS;

let counters: Map<string, number> | undefined;

/** True when counters are being kept (tests); checked once per process. */
export const countingProjections = process.env.ISSUEMD_TEST_HOOKS === "1";

/**
 * Record one *execution* of a projection: call this in the cache's miss
 * branch, never on a hit. A no-op outside the test hooks.
 */
export function noteProjection(name: Projection): void {
  if (!countingProjections) return;
  counters ??= new Map();
  counters.set(name, (counters.get(name) ?? 0) + 1);
}

/** Executions since the last reset, keyed by projection name. */
export function projectionStats(): Record<string, number> {
  return counters ? Object.fromEntries([...counters].sort(([a], [b]) => a.localeCompare(b))) : {};
}

export function resetProjectionStats(): void {
  counters = undefined;
}