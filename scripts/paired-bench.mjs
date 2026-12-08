#!/usr/bin/env node
/**
 * Paired wall-clock benchmark of the built CLI: baseline and candidate builds
 * run alternately (A B A B …) so machine load drifts hit both arms equally.
 *
 *   node scripts/paired-bench.mjs BASE_BUILD CAND_BUILD [--rounds N] [--json] -- ARGS… [-- ARGS…]
 *
 * Each `--`-separated group is one command (arguments after `issuemd`). Prints,
 * per command, the median and min of each arm, the candidate/baseline ratio of
 * medians, and the 1-minute load average before and after. A result is only a
 * claim about these two builds on this machine under this load: the report
 * says so, and a ratio within ±5% is printed as "noise".
 *
 * Exit 0 always (it is a measurement, not a gate); 2 on usage errors.
 */
import { spawnSync } from "node:child_process";
import { loadavg } from "node:os";
import { resolve } from "node:path";

const argv = process.argv.slice(2);
const split = argv.indexOf("--");
if (argv.length < 3 || split < 2) {
  process.stderr.write("usage: paired-bench.mjs BASE_BUILD CAND_BUILD [--rounds N] [--json] -- ARGS… [-- ARGS…]\n");
  process.exit(2);
}
const head = argv.slice(0, split);
const [base, cand] = head.filter((arg, i) => !arg.startsWith("--") && head[i - 1] !== "--rounds").map((dir) => resolve(dir));
const roundsAt = head.indexOf("--rounds");
const rounds = roundsAt >= 0 ? Number(head[roundsAt + 1]) : 9;
const asJson = head.includes("--json");
const commands = [];
for (const arg of argv.slice(split + 1)) {
  if (arg === "--") commands.push([]);
  else (commands.at(-1) ?? commands[commands.push([]) - 1]).push(arg);
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
function once(build, args) {
  const start = process.hrtime.bigint();
  const res = spawnSync(process.execPath, [`${build}/bin/issuemd.js`, ...args], { encoding: "utf8", env: { ...process.env, TZ: "UTC" } });
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  return { ms, out: `${res.status}\n${res.stdout}\n${res.stderr}` };
}

const loadBefore = loadavg()[0];
const report = [];
for (const args of commands) {
  once(base, args); once(cand, args); // warm the file cache and the compile cache
  const a = [], b = [];
  let identical = true;
  for (let i = 0; i < rounds; i++) {
    const x = once(base, args), y = once(cand, args);
    a.push(x.ms); b.push(y.ms);
    if (x.out !== y.out) identical = false;
  }
  const ratio = median(b) / median(a);
  report.push({ args: args.join(" "), base: { median: median(a), min: Math.min(...a) }, cand: { median: median(b), min: Math.min(...b) }, ratio, identical });
}
const loadAfter = loadavg()[0];
if (asJson) {
  process.stdout.write(JSON.stringify({ base, cand, rounds, loadBefore, loadAfter, report }, null, 2) + "\n");
} else {
  process.stdout.write(`baseline  ${base}\ncandidate ${cand}\nrounds ${rounds}, load ${loadBefore.toFixed(1)} → ${loadAfter.toFixed(1)}\n`);
  for (const r of report) {
    const verdict = Math.abs(r.ratio - 1) <= 0.05 ? "noise" : r.ratio < 1 ? "faster" : "slower";
    process.stdout.write(`${r.args.slice(0, 60).padEnd(60)}  ${r.base.median.toFixed(1).padStart(7)} → ${r.cand.median.toFixed(1).padStart(7)} ms  ${r.ratio.toFixed(2)}×  ${verdict}${r.identical ? "" : "  OUTPUT DIFFERS"}\n`);
  }
}
