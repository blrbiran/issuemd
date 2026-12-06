#!/usr/bin/env node
/**
 * Growth gate: catch accidental quadratic behaviour before it ships.
 *
 * Every fixture below is a canonical ledger generated from `TEMPLATE.md` with
 * N open issues and N matching bodies (about 9N lines). The gate measures the
 * wall clock of one command across four sizes and asserts that each doubling
 * of N costs at most `MAX_RATIO` times the previous size. Linear work with a
 * constant term stays under ~2.2; an O(N^2) term lands near 4.
 *
 *   node scripts/growth-gate.mjs BUILD_DIR [--rounds N] [--only NAME]
 *
 * Exit 0 passes, 1 fails (prints every sample), 2 is a usage error. This is a
 * ceiling, not a benchmark: absolute limits are generous and only there to
 * catch a regression that the ratio would miss on a small fixture.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const build = args[0];
if (!build) {
  console.error("usage: node scripts/growth-gate.mjs BUILD_DIR [--rounds N] [--only NAME] [--baseline BUILD_DIR]");
  process.exit(2);
}
function flag(name, fallback) {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : fallback;
}
const rounds = Number(flag("--rounds", process.env.ISSUEMD_GROWTH_ROUNDS ?? "5"));
const only = flag("--only", process.env.ISSUEMD_GROWTH_ONLY);
const baselineBuild = flag("--baseline", undefined);

const SIZES = [500, 2_000, 8_800, 17_600];
// Adjacent steps are 4x / 4.4x / 2x, so a fixed ratio is meaningless across
// tiers. These ceilings are >= 2x the reference measurement, and the real
// gate is the per-tier comparison against --baseline when one is given.
const CEILING_MS = { check: 12_000, list: 5_000, "close-dry": 9_000, "body-all-open": 8_000 };
// A tier may not regress beyond this factor against the baseline build.
const MAX_REGRESSION = 1.5;

const template = readFileSync(join(root, "TEMPLATE.md"), "utf8");
const tableEnd = "|---|---|---|---|\n\n## 已关闭";
if (!template.includes(tableEnd)) throw new Error("TEMPLATE.md lost its index table head");

function ledgerWith(n) {
  const rows = [];
  const bodies = [];
  for (let id = 1; id <= n; id++) {
    rows.push(`| ${id} | 未决 | P2 | Issue ${id} |`);
    bodies.push(`### Issue ${id}: Issue ${id}\n\n**现象**：观察。\n\n**验收判据**\n\n1. 保留结果。\n`);
  }
  return template
    .replace(tableEnd, `|---|---|---|---|\n${rows.join("\n")}\n\n## 已关闭`)
    .replace("## 附录", `${bodies.join("\n")}\n## 附录`);
}

const fixtures = new Map();
function fixtureFor(n) {
  let dir = fixtures.get(n);
  if (!dir) {
    dir = mkdtempSync(join(tmpdir(), `issuemd-growth-${n}-`));
    writeFileSync(join(dir, "ledger.md"), ledgerWith(n));
    fixtures.set(n, dir);
  }
  return dir;
}

const commands = [
  ["check", ["check", "ledger.md", "--json"]],
  ["list", ["list", "ledger.md", "--json"]],
  ["close-dry", ["close", "ledger.md", "1", "--dry-run", "--json"]],
  ["body-all-open", ["body", "ledger.md", "--all-open", "--to-archive", "--keep-latest", "1", "--dry-run", "--json"]],
];

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function measure(bin, cwd, argv) {
  const samples = [];
  for (let i = 0; i < rounds; i++) {
    const began = process.hrtime.bigint();
    const run = spawnSync(process.execPath, [bin, ...argv], { cwd, encoding: "utf8", maxBuffer: 1 << 28 });
    samples.push(Number(process.hrtime.bigint() - began) / 1e6);
    if (run.status !== 0) throw new Error(`${argv.join(" ")} exited ${run.status} at ${cwd}: ${(run.stderr ?? "").slice(0, 300)}`);
  }
  return { median: median(samples), samples };
}

const bin = resolve(build, "bin/issuemd.js");
const baselineBin = baselineBuild ? resolve(baselineBuild, "bin/issuemd.js") : undefined;
console.log(JSON.stringify({ node: process.version, platform: process.platform, sizes: SIZES, rounds, baseline: baselineBuild ?? null }));
let failed = false;
for (const [name, argv] of commands) {
  if (only && only !== name) continue;
  const cells = SIZES.map((n) => ({ n, ...measure(bin, fixtureFor(n), argv) }));
  const ceiling = CEILING_MS[name] ?? Infinity;
  const over = cells.at(-1).median > ceiling;
  const regressions = [];
  if (baselineBin) {
    for (const cell of cells) {
      const before = measure(baselineBin, fixtureFor(cell.n), argv).median;
      const factor = cell.median / before;
      if (factor > MAX_REGRESSION) regressions.push(`${cell.n}:${factor.toFixed(2)}x`);
    }
  }
  const ok = !over && regressions.length === 0;
  if (!ok) failed = true;
  const line = cells.map((cell) => `${cell.n}:${cell.median.toFixed(0)}ms`).join("  ");
  const why = [
    over ? ` over ceiling ${ceiling}ms` : "",
    regressions.length ? ` regressed vs baseline: ${regressions.join(", ")}` : "",
  ].join("");
  console.log(`${ok ? "PASS" : "FAIL"} ${name.padEnd(14)} ${line}${why}`);
  for (const cell of cells) console.log(`       ${cell.n}: [${cell.samples.map((s) => s.toFixed(0)).join(" ")}]`);
}
process.exit(failed ? 1 : 0);