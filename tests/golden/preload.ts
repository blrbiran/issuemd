// Round 73: bun --preload for `node scripts/golden.mjs harvest`. Installs the
// harvest hook that src/cli.ts run() looks up; the package itself carries no
// harvest code.
import { harvestStart } from "./harvest.js";

if (process.env.ISSUEMD_GOLDEN_HARVEST) (globalThis as Record<symbol, unknown>)[Symbol.for("issuemd.harvest")] = harvestStart;
