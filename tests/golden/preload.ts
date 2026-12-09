// Round 73: bun --preload for `node scripts/golden.mjs harvest`. Installs the
// harvest hook that src/cli.ts run() looks up; the package itself carries no
// harvest code.
import { beforeEach, setSystemTime } from "bun:test";
import { harvestNextTest, harvestStart } from "./harvest.js";

if (process.env.ISSUEMD_GOLDEN_HARVEST) {
  (globalThis as Record<symbol, unknown>)[Symbol.for("issuemd.harvest")] = harvestStart;
  // A token is `issued` only to the test that printed it (spec §13 I1); the
  // set of printed tokens would otherwise grow for the whole process.
  beforeEach(harvestNextTest);
}

// Round 74 (spec §10 B1, M7): `ISSUEMD_GOLDEN_FAKE_NOW=<date>` runs the suite
// on another day, so two harvests can show that the corpus no longer depends
// on the day it was harvested.
const fakeNow = process.env.ISSUEMD_GOLDEN_FAKE_NOW;
if (fakeNow) {
  const at = new Date(fakeNow);
  if (Number.isNaN(at.getTime())) throw new Error(`ISSUEMD_GOLDEN_FAKE_NOW is not a date: ${fakeNow}`);
  setSystemTime(at);
}
