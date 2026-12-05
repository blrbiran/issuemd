#!/usr/bin/env node
// Work counters for refactor rounds: file opens, read/write bytes, parse
// counts and named stages, for one CLI command in one process.
//
//   node scripts/work-count.mjs BUILD_DIR WORKDIR -- <issuemd args...>
//
// Use generated fixtures only: the command really runs and may write them.
// Reports logical synchronous Node operations, excluding module loading;
// readFileSync/writeFileSync are not double-counted as their inner transfers.
// A successful measurement exits 0; the measured CLI's status is in `code`.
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
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("ISSUEMD_TEST_")));
Object.assign(env, { TZ: "UTC", ISSUEMD_TEST_HOOKS: "1", ISSUEMD_TEST_DATE: process.env.ISSUEMD_TEST_DATE ?? "2026-12-04" });
const result = spawnSync(process.execPath, [child, build, resolve(workArg), ...args], {
  encoding: "utf8", stdio: ["inherit", "pipe", "pipe"], timeout: 60_000, env,
});
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.error || result.signal) console.error(`work-count: ${result.error?.message ?? `terminated by ${result.signal}`}`);
process.exitCode = result.status ?? 1;