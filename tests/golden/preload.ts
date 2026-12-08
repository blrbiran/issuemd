// Round 73: bun --preload for `node scripts/golden.mjs harvest`. Installs the
// harvest hook that src/cli.ts run() looks up; the package itself carries no
// harvest code.
import { beforeEach } from "bun:test";
import { harvestNextTest, harvestStart } from "./harvest.js";

if (process.env.ISSUEMD_GOLDEN_HARVEST) {
  (globalThis as Record<symbol, unknown>)[Symbol.for("issuemd.harvest")] = harvestStart;
  // A token is `issued` only to the test that printed it (spec §13 I1); the
  // set of printed tokens would otherwise grow for the whole process.
  beforeEach(harvestNextTest);
}
