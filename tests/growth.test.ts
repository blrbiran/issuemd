import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.js";

/**
 * Growth guard next to `tests/scale.test.ts`. That test is a ceiling on one
 * size; this one asserts the *shape* of the curve.
 *
 * It measures through `run()` on purpose. `checkLedger` alone was always
 * linear; `cmdCheck` used to run the compaction report, which looked up every
 * open issue's row and body block by scanning the whole document — quadratic
 * in `cli.ts` and invisible to a `checkLedger` benchmark. 8.8k issues took
 * 3.6 s and 17.6k took 15.2 s; with the per-parse lookup tables in
 * `document-index.ts` they take 0.6 s and 1.1 s.
 *
 * The gate fits a log-log slope over four sizes instead of comparing two
 * points. A two-point ratio is dominated by whichever sample happens to run
 * during a quiet moment; a slope over 1k → 8k is stable. Linear work scores
 * about 1.0, quadratic about 2.0; 1.5 leaves room for allocator effects and
 * still fails the quadratic shape by a wide margin.
 */
function ledgerWith(issues: number): string {
  const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
  const header = canonical.slice(0, canonical.indexOf("## 索引"));
  const rows: string[] = [];
  const bodies: string[] = [];
  for (let id = 1; id <= issues; id++) {
    rows.push(`| ${id} | 未决 | P2 | 摘要 ${id} |`);
    bodies.push(`### Issue ${id}: 摘要 ${id}\n\n**现象**：现象 ${id}。\n**验收判据**：判据 ${id}。\n`);
  }
  return [
    header,
    "## 索引",
    "",
    "| # | 状态 | P | 摘要 |",
    "|---|---|---|---|",
    ...rows,
    "",
    "## 已关闭",
    "",
    "| # | 状态 | P | 摘要 | 判据 |",
    "|---|---|---|---|---|",
    "",
    "## 正文",
    "",
    ...bodies,
    "",
    "## 附录",
  ].join("\n");
}

const dir = mkdtempSync(join(tmpdir(), "issuemd-growth-test-"));
function fileFor(issues: number): string {
  const file = join(dir, `ledger-${issues}.md`);
  writeFileSync(file, ledgerWith(issues));
  return file;
}

/** CPU time rather than wall clock: this runs beside other tests. */
async function timeCheck(file: string): Promise<number> {
  const before = process.cpuUsage();
  const result = await run(["check", file, "--json"]);
  const used = process.cpuUsage(before);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).errors).toEqual([]);
  return (used.user + used.system) / 1000;
}

/** Least-squares slope of log(time) against log(size). */
function slope(points: { size: number; ms: number }[]): number {
  const xs = points.map(({ size }) => Math.log(size));
  const ys = points.map(({ ms }) => Math.log(ms));
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i]! - meanX) * (ys[i]! - meanY);
    den += (xs[i]! - meanX) ** 2;
  }
  return num / den;
}

test("check keeps its work linear as the ledger grows (no per-issue whole-document scan)", async () => {
  const sizes = [1_000, 2_000, 4_000, 8_000];
  const files = sizes.map((size) => fileFor(size));
  const points: { size: number; ms: number; samples: number[] }[] = [];
  // One warm pass over every size first: module-level caches and the JIT
  // should not turn into a slope.
  for (const file of files) await timeCheck(file);
  for (const [index, file] of files.entries()) {
    const samples: number[] = [];
    for (let i = 0; i < 5; i++) samples.push(await timeCheck(file));
    points.push({ size: sizes[index]!, ms: Math.min(...samples), samples });
  }
  const measured = slope(points);
  expect({
    slope: Number(measured.toFixed(2)),
    curve: points.map(({ size, ms }) => `${size}:${Math.round(ms)}ms`).join(" "),
  }).toMatchObject({ slope: expect.any(Number) });
  expect(measured).toBeLessThan(1.5);
}, 180_000);
/**
 * `planAllOpenEvidence` still has one linear-in-bodies scan: for a row that
 * holds several ids it asks "does any body under this row have rounds?".
 * Canonical ledgers have single-id rows only, so that branch is dormant.
 * This test pins that it stays dormant for the ordinary shape, so a future
 * change that starts routing single-id rows through it is caught here rather
 * than by a slow production `check`.
 */
test("the merge-row evidence branch stays off the canonical path", async () => {
  const src = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
  const file = join(dir, "canonical.md");
  writeFileSync(file, src);
  const result = await run(["body", file, "--all-open", "--to-archive", "--keep-latest", "1", "--dry-run", "--json"]);
  expect(result.code).toBe(0);
  const report = JSON.parse(result.stdout);
  // Canonical-clean has no review rounds, so nothing moves and nothing is
  // skipped as a merged row.
  const notes: string[] = report.notes ?? [];
  expect(notes.some((note) => note.includes("share open row"))).toBe(false);
}, 60_000);
