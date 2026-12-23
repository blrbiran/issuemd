#!/usr/bin/env node
/**
 * The packed library, from a consumer's side (round 74, spec §4.2 and §10 M4).
 *
 *   1. `npm pack` (its prepack builds dist/), offline, or the tarball given
 *      with --tarball: a release checks the very file it publishes;
 *   2. install the tarball into a scratch project, offline;
 *   3. type-check a TypeScript consumer that imports the package by name with
 *      `moduleResolution: "node16"` (`tsc --noEmit`, library declarations
 *      checked too);
 *   4. run it: one `query` on the packed TEMPLATE.md, and a deep import of an
 *      internal module, which the exports map must refuse.
 *
 * Usage: node scripts/pack-consumer-check.mjs [--tarball FILE.tgz] [SCRATCH_DIR]
 * SCRATCH_DIR must be empty or missing; without it a temporary directory is
 * used and removed afterwards. Exit 0 when every step passes.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const ts = require("typescript");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const { values: { tarball }, positionals: [given] } = parseArgs({ options: { tarball: { type: "string" } }, allowPositionals: true });
if (given && existsSync(given) && readdirSync(given).length > 0) {
  console.error(`pack-consumer-check: ${given} is not empty`);
  process.exit(2);
}
const scratch = given ? resolve(given) : mkdtempSync(join(tmpdir(), "issuemd-pack-"));
mkdirSync(scratch, { recursive: true });

function step(label, command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", shell: process.platform === "win32" });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  console.log(`${result.status === 0 ? "ok  " : "FAIL"} ${label}`);
  if (result.status !== 0) {
    console.log(output || String(result.error ?? ""));
    process.exit(1);
  }
  return result.stdout;
}

try {
  let file = tarball && resolve(tarball);
  if (!file) {
    const packed = JSON.parse(step("npm pack", npm, ["pack", "--offline", "--json", "--pack-destination", scratch], root))[0];
    console.log(`     ${packed.filename}: ${packed.entryCount} files, ${packed.size} bytes`);
    file = join(scratch, packed.filename);
  }

  const project = join(scratch, "consumer");
  mkdirSync(project);
  writeFileSync(join(project, "package.json"), JSON.stringify({ name: "consumer", private: true, type: "module" }, null, 2) + "\n");
  step("npm install (offline)", npm, ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", file], project);
  copyFileSync(join(project, "node_modules", manifest.name, "TEMPLATE.md"), join(project, "ledger.md"));

  writeFileSync(join(project, "tsconfig.json"), JSON.stringify({
    compilerOptions: { module: "node16", moduleResolution: "node16", target: "ES2022", lib: ["ES2022"], types: [], strict: true, noEmit: true },
    files: ["consumer.ts"],
  }, null, 2) + "\n");
  writeFileSync(join(project, "consumer.ts"), `import { query, run, VERSION, type ListJson, type QueryResult, type RunResult } from "${manifest.name}";
declare const console: { log(...values: unknown[]): void };

const version: string = VERSION;
const runner: (argv: readonly string[]) => Promise<RunResult> = run;
const result: QueryResult<"list"> = await query("list", "ledger.md");
if (!result.ok) throw new Error(\`query failed (\${result.code}): \${result.stderr}\`);
const list: ListJson = result.data;
let deepImport = "resolved";
try {
  await import("${manifest.name}/dist/src/cli.js" as string);
} catch (error) {
  deepImport = (error as { code?: string }).code ?? "failed";
}
console.log(JSON.stringify({ version, run: typeof runner, code: result.code, table: list.table, issues: list.issues.length, deepImport }));
`);
  step("tsc --noEmit (moduleResolution node16)", process.execPath, [require.resolve("typescript/bin/tsc"), "-p", "tsconfig.json"], project);

  const source = readFileSync(join(project, "consumer.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
  writeFileSync(join(project, "consumer.mjs"), outputText);
  const printed = step("run the consumer", process.execPath, ["consumer.mjs"], project).trim();
  console.log(`     ${printed}`);
  const summary = JSON.parse(printed);
  const expected = { version: manifest.version, run: "function", table: "open", deepImport: "ERR_PACKAGE_PATH_NOT_EXPORTED" };
  const wrong = Object.entries(expected).filter(([key, value]) => summary[key] !== value);
  if (wrong.length > 0) {
    console.log(`FAIL consumer output: expected ${JSON.stringify(expected)}`);
    process.exit(1);
  }
  console.log(`ok   ${manifest.name}@${manifest.version} installs, type-checks and answers query("list") from ${scratch}`);
} finally {
  if (!given) rmSync(scratch, { recursive: true, force: true });
}
