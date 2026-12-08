#!/usr/bin/env node
/**
 * Real-ledger differential: run a fixed read-only command set on each given
 * ledger with a baseline and a candidate build, and require byte-identical
 * stdout, stderr and exit codes. Also proves the run wrote nothing: each
 * ledger's SHA-256 and the `.idx` files next to it are the same before and
 * after.
 *
 *   node scripts/real-ledger-probe.mjs BASE_BUILD CAND_BUILD LEDGER… [--json]
 *
 * The command set is `check`, `check --json`, `list`, `list --json`,
 * `list --with-body --json`, `counts --json`, and for the first three ids
 * that `list` prints: `show ID`, `show ID --json`, `read ID`; plus
 * `find 归档` and `find --json W201`. Ledger paths come from argv only.
 *
 * Exit 0 when every comparison is identical and nothing changed on disk, 1
 * otherwise (each difference is printed), 2 on usage errors.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const args = process.argv.slice(2).filter((arg) => arg !== "--json");
const asJson = process.argv.includes("--json");
if (args.length < 3) {
  process.stderr.write("usage: real-ledger-probe.mjs BASE_BUILD CAND_BUILD LEDGER… [--json]\n");
  process.exit(2);
}
const [base, cand, ...ledgers] = args.map((path) => resolve(path));

const sha = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const indexes = (path) => readdirSync(dirname(path)).filter((name) => name.endsWith(".idx")).sort().join("\n");
function run(build, argv) {
  const res = spawnSync(process.execPath, [`${build}/bin/issuemd.js`, ...argv], { encoding: "utf8", env: { ...process.env, TZ: "UTC" }, maxBuffer: 1 << 30 });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
}

const differences = [];
let comparisons = 0;
for (const ledger of ledgers) {
  const before = { sha: sha(ledger), idx: indexes(ledger) };
  const ids = run(base, ["list", ledger]).stdout.split("\n").slice(0, 3).map((line) => line.split(/\s+/)[0]).filter(Boolean);
  const commands = [
    ["check"], ["check", "--json"], ["list"], ["list", "--json"], ["list", "--with-body", "--json"], ["counts", "--json"],
    ...ids.flatMap((id) => [["show", id], ["show", id, "--json"], ["read", id]]),
    ["find", "归档"], ["find", "--json", "W201"],
  ];
  for (const [verb, ...rest] of commands) {
    const argv = [verb, ledger, ...rest];
    const a = run(base, argv), b = run(cand, argv);
    comparisons++;
    for (const field of ["code", "stdout", "stderr"]) {
      if (a[field] !== b[field]) differences.push({ ledger, argv: argv.join(" "), field });
    }
  }
  const after = { sha: sha(ledger), idx: indexes(ledger) };
  if (after.sha !== before.sha) differences.push({ ledger, field: "sha256 changed" });
  if (after.idx !== before.idx) differences.push({ ledger, field: ".idx files changed" });
}

const result = { ledgers: ledgers.length, comparisons, differences };
if (asJson) process.stdout.write(JSON.stringify(result, null, 2) + "\n");
else {
  for (const d of differences) process.stdout.write(`DIFF ${d.field}  ${d.argv ?? ""}  (${d.ledger})\n`);
  process.stdout.write(`${JSON.stringify({ ledgers: ledgers.length, comparisons, differences: differences.length })}\n`);
}
process.exit(differences.length ? 1 : 0);
