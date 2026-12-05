#!/usr/bin/env node
// Work counters for refactor rounds: file opens, read/write bytes, parse
// counts and named stages, for one CLI command in one process.
//
//   node scripts/work-count.mjs BUILD_DIR WORKDIR -- <issuemd args...>
//
// The command runs in-process against BUILD_DIR/src/cli.js with fs patched,
// so a printout says exactly how many times a command opened the ledger or
// its archive and how many bytes it moved. Underlying open/read calls are
// counted once: readFileSync is not also counted as the readSync it performs.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [buildArg, workArg, ...rest] = process.argv.slice(2);
const separator = rest.indexOf("--");
const args = separator < 0 ? rest : rest.slice(separator + 1);
if (!buildArg || !workArg || separator < 0 || args.length === 0) {
  console.error("usage: node scripts/work-count.mjs BUILD_DIR WORKDIR -- <issuemd args...>");
  process.exit(2);
}
const build = resolve(buildArg);
if (!existsSync(join(build, "src/cli.js"))) {
  console.error(`missing build: ${build}`);
  process.exit(2);
}
const child = join(dirname(fileURLToPath(import.meta.url)), "work-count-child.mjs");
const result = spawnSync(process.execPath, [child, build, resolve(workArg), ...args], {
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
  env: { ...process.env, TZ: process.env.TZ ?? "UTC", ISSUEMD_TEST_HOOKS: "1", ISSUEMD_TEST_DATE: process.env.ISSUEMD_TEST_DATE ?? "2026-12-04" },
});
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
process.exit(result.status ?? 1);