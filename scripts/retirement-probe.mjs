#!/usr/bin/env node
/**
 * Contract-retirement registry (#295, round 67).
 *
 * "Test source halves" is only worth anything if every retired case still has
 * a gate. The master plan already requires it: a retired test must name a
 * substitute test *and* a mutation the substitute actually catches. A row is:
 *
 *   {
 *     "old": "round13 > the old case",
 *     "new": "src/foo.test.ts > the case that replaces it",
 *     "mutation": { "file": "src/foo.ts", "find": "a", "replace": "b" }
 *   }
 *
 * For each row:
 *   1. the substitute test passes on the working tree;
 *   2. it fails in a scratch copy of the tree with `file` mutated.
 *
 * Bun transpiles `src/*.ts` on import, so the mutation is applied to the
 * TypeScript source in a copied tree (node_modules symlinked), not to a build.
 * A substitute that still passes with the behaviour broken is worthless:
 * delete it rather than rename it.
 *
 * Usage: node scripts/retirement-probe.mjs [--self-test]
 *   --self-test proves the harness can tell the difference at all.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const registryPath = join(root, "scripts/retirements.json");
const bun = process.env.BUN ?? "bun";
const COPY = ["src", "tests", "fixtures", "scripts", "skills", "package.json", "tsconfig.json", "TEMPLATE.md"];

const fileOf = (label) => {
  const [file] = label.split(" > ");
  if (!file) throw new Error(`retirement label has no file: '${label}'`);
  return file;
};

function run(testFile, cwd) {
  try {
    execFileSync(bun, ["test", testFile], { cwd, stdio: "pipe", env: { ...process.env } });
    return true;
  } catch {
    return false;
  }
}

/** A copy of the tree with one string replaced in one source file. */
function mutatedTree(file, find, replace) {
  const source = readFileSync(join(root, file), "utf8");
  if (!source.includes(find)) throw new Error(`mutation text not found in ${file}`);
  const scratch = mkdtempSync(join(tmpdir(), "issuemd-retire-"));
  for (const entry of COPY) {
    if (!existsSync(join(root, entry))) continue;
    cpSync(join(root, entry), join(scratch, entry), { recursive: true });
  }
  symlinkSync(join(root, "node_modules"), join(scratch, "node_modules"), "dir");
  writeFileSync(join(scratch, file), source.replace(find, replace));
  return scratch;
}

function checkRow(row) {
  const testFile = fileOf(row.new);
  if (!existsSync(join(root, testFile))) return `${row.old}: substitute test file not found: ${testFile}`;
  if (!existsSync(join(root, row.mutation.file))) return `${row.old}: mutation target not found: ${row.mutation.file}`;
  if (!run(testFile, root)) return `${row.old}: substitute ${row.new} fails on the working tree`;
  let scratch;
  try {
    scratch = mutatedTree(row.mutation.file, row.mutation.find, row.mutation.replace);
    if (run(testFile, scratch)) return `${row.old}: substitute ${row.new} still passes with the mutation applied`;
    return undefined;
  } catch (error) {
    return `${row.old}: ${(error instanceof Error ? error.message : String(error))}`;
  } finally {
    if (scratch) {
      rmSync(join(scratch, "node_modules"), { force: true });
      rmSync(scratch, { recursive: true, force: true });
    }
  }
}

if (process.argv.includes("--self-test")) {
  // A known-good mutation: the input digest must keep 16 hex digits, and
  // src/round39-input-snapshot.test.ts pins that.
  const row = {
    old: "self-test",
    new: "src/round39-input-snapshot.test.ts",
    mutation: { file: "src/cli-token.ts", find: 'return hash.digest("hex").slice(0, 16);', replace: 'return hash.digest("hex").slice(0, 8);' },
  };
  const problem = checkRow(row);
  if (problem) {
    process.stderr.write(`FAIL self-test: ${problem}\n`);
    process.exit(1);
  }
  process.stdout.write(JSON.stringify({ selfTest: "ok" }) + "\n");
  process.exit(0);
}

if (!existsSync(registryPath)) {
  process.stdout.write(JSON.stringify({ retirements: 0, verified: 0, note: "no registry yet" }) + "\n");
  process.exit(0);
}
const rows = JSON.parse(readFileSync(registryPath, "utf8"));
const problems = rows.map(checkRow).filter(Boolean);
if (problems.length) {
  process.stderr.write(problems.map((problem) => `FAIL ${problem}`).join("\n") + "\n");
  process.exit(1);
}
process.stdout.write(JSON.stringify({ retirements: rows.length, verified: rows.length }) + "\n");
