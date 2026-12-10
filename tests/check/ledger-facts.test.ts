import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { bodyBlocks, archiveInventory, parseLedger } from "../../src/ledger.js";
import { appendixBlankRuns } from "../../src/blank-lines.js";
import { inventoryCloseNotes } from "../../src/close-notes.js";
import { fencesOf } from "../../src/body-scope.js";
import { rowCovering } from "../../src/document-index.js";
import { proseScan } from "../../src/ledger-search.js";
import {
  PROJECTIONS, countingProjections, noteProjection, projectionStats, resetProjectionStats,
} from "../../src/ledger-facts.js";

test("the projection registry names the file that owns each cache", () => {
  // Every value is a real module beside this one, and every counter key that
  // `noteProjection` accepts is declared here (the type system also enforces it,
  // but this keeps the list itself honest as modules are added).
  for (const [name, file] of Object.entries(PROJECTIONS)) {
    expect({ name, file: readFileSync(new URL(`../../src/${file}`, import.meta.url), "utf8").length > 0 })
      .toEqual({ name, file: true });
  }
  expect(Object.keys(PROJECTIONS)).toContain("archiveInventory");
  expect(Object.keys(PROJECTIONS)).toContain("bodyBlockList");
});

test("counters are off unless the test hooks are on", () => {
  // `countingProjections` is read once per process; under `bun test` the suite
  // sets ISSUEMD_TEST_HOOKS in the scripts that need it, so either value is
  // correct here — what must hold is that a disabled counter never reports.
  if (!countingProjections) {
    resetProjectionStats();
    noteProjection("archiveInventory");
    expect(projectionStats()).toEqual({});
  }
});

test("a projection executed twice for one snapshot is counted once", () => {
  resetProjectionStats();
  const ledger = parseLedger(readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8"));
  archiveInventory(ledger);
  archiveInventory(ledger);
  bodyBlocks(ledger);
  bodyBlocks(ledger);
  appendixBlankRuns(ledger);
  inventoryCloseNotes(ledger);
  proseScan(ledger);
  rowCovering(ledger.rows.open, "2");
  fencesOf(["**验收判据**", "", "1. keep"]);
  if (!countingProjections) return;
  expect(projectionStats()).toMatchObject({
    archiveInventory: 1,
    bodyBlockList: 1,
    blankRuns: 1,
    closeNoteInventory: 1,
    proseScan: 1,
    rowIndex: 1,
    fences: 1,
  });
});

test("a fresh array is a fresh entry, never a stale hit", () => {
  resetProjectionStats();
  const lines = ["```", "a", "```"];
  const first = fencesOf(lines);
  const second = fencesOf([...lines]);
  expect(second).not.toBe(first);
  if (countingProjections) expect(projectionStats().fences).toBe(2);
});