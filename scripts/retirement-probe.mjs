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
 * Usage: node scripts/retirement-probe.mjs [--self-test] [--only TEXT]
 *   --self-test proves the harness can tell the difference at all;
 *   --only TEXT checks only rows whose `old` contains TEXT.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const registryPath = join(root, "scripts/retirements.json");
const bun = process.env.BUN ?? "bun";
const COPY = ["bin", "src", "tests", "fixtures", "scripts", "skills", "package.json", "tsconfig.json", "TEMPLATE.md"];

const partsOf = (label) => {
  const [file, ...names] = label.split(" > ");
  if (!file || names.length === 0) throw new Error(`retirement label needs 'file > test name': '${label}'`);
  return { file, names };
};

/**
 * The substitute is selected by name (`bun test FILE -t REGEX`), so a
 * mutation caught only by some other test in the same file does not count.
 * `%s`-style placeholders of `test.each` match anything; enclosing describe
 * names may precede the label (the inventory records the test name only).
 */
const namePattern = (names) => "(?:^| )" + names.map((name) => name.split(/%[sdifjo#%]/)
  .map((piece) => piece.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")).join(" ") + "$";

/** "pass" | "fail" | a problem string when no test ran. */
function run(label, cwd) {
  const { file, names } = partsOf(label);
  const result = spawnSync(bun, ["test", file, "-t", namePattern(names)], { cwd, encoding: "utf8", env: { ...process.env } });
  const out = `${result.stdout}${result.stderr}`;
  const ran = /Ran (\d+) tests?/.exec(out);
  if (!ran || Number(ran[1]) === 0) return `no test matched ${label}`;
  // A label is a suffix match, so another test whose name ends with it would
  // also run and could be the one that "catches" the mutation. Only a
  // parameterised label (%s…) may select more than one test (round 71).
  const parameterised = names.some((name) => /%[sdifjo#]/.test(name));
  if (!parameterised && Number(ran[1]) !== 1) return `${ran[1]} tests matched ${label}; name it uniquely`;
  return result.status === 0 ? "pass" : "fail";
}

/**
 * A built copy of the tree, optionally with one string replaced in one source
 * file. Most substitutes spawn the compiled CLI, so the copy is compiled into
 * its own `.dist-test` (round 70: the copy used to have no build at all, so
 * every CLI test "caught" every mutation). A mutation that does not compile
 * is a problem, not a catch.
 */
function builtTree(mutation) {
  const scratch = mkdtempSync(join(tmpdir(), "issuemd-retire-"));
  for (const entry of COPY) {
    if (!existsSync(join(root, entry))) continue;
    cpSync(join(root, entry), join(scratch, entry), { recursive: true });
  }
  symlinkSync(join(root, "node_modules"), join(scratch, "node_modules"), "dir");
  if (mutation) {
    const source = readFileSync(join(root, mutation.file), "utf8");
    const at = source.indexOf(mutation.find);
    if (at < 0 || source.indexOf(mutation.find, at + 1) >= 0) {
      dispose(scratch);
      throw new Error(`mutation text must occur exactly once in ${mutation.file}`);
    }
    writeFileSync(join(scratch, mutation.file), source.replace(mutation.find, () => mutation.replace));
  }
  const build = spawnSync(process.execPath, ["scripts/build.mjs", "--out", ".dist-test"], { cwd: scratch, encoding: "utf8" });
  if (build.status !== 0) {
    dispose(scratch);
    throw new Error(`${mutation ? "the mutated" : "the unmutated"} tree does not compile: ${(build.stdout + build.stderr).trim().split("\n").slice(0, 3).join(" | ")}`);
  }
  return scratch;
}

function dispose(scratch) {
  rmSync(join(scratch, "node_modules"), { force: true });
  rmSync(scratch, { recursive: true, force: true });
}

/** Every substitute passes in an unmutated built copy: the harness itself is sound. */
function control(rows) {
  const scratch = builtTree(undefined);
  try {
    return [...new Set(rows.map((row) => row.new))].flatMap((label) => {
      const outcome = run(label, scratch);
      return outcome === "pass" ? [] : [`control: ${label} ${outcome === "fail" ? "fails in an unmutated copy" : outcome}`];
    });
  } finally {
    dispose(scratch);
  }
}

function checkRow(row) {
  const { file } = partsOf(row.new);
  if (!existsSync(join(root, file))) return `${row.old}: substitute test file not found: ${file}`;
  if (!existsSync(join(root, row.mutation.file))) return `${row.old}: mutation target not found: ${row.mutation.file}`;
  const here = run(row.new, root);
  if (here !== "pass") return `${row.old}: substitute ${row.new} ${here === "fail" ? "fails on the working tree" : here}`;
  let scratch;
  try {
    scratch = builtTree(row.mutation);
    const outcome = run(row.new, scratch);
    if (outcome === "pass") return `${row.old}: substitute ${row.new} still passes with the mutation applied`;
    if (outcome !== "fail") return `${row.old}: ${outcome}`;
    return undefined;
  } catch (error) {
    return `${row.old}: ${(error instanceof Error ? error.message : String(error))}`;
  } finally {
    if (scratch) dispose(scratch);
  }
}

if (process.argv.includes("--self-test")) {
  // A known-good mutation: the input digest must keep 16 hex digits, and
  // src/round39-input-snapshot.test.ts pins that.
  const row = {
    old: "self-test",
    new: "src/round39-input-snapshot.test.ts > inputDigest and parseIfUnchanged",
    mutation: { file: "src/cli-token.ts", find: 'return hash.digest("hex").slice(0, 16);', replace: 'return hash.digest("hex").slice(0, 8);' },
  };
  const problem = checkRow(row);
  if (problem) {
    process.stderr.write(`FAIL self-test: ${problem}\n`);
    process.exit(1);
  }
  // And the converse: a mutation that changes nothing must not count.
  const inert = checkRow({ ...row, mutation: { ...row.mutation, replace: row.mutation.find } });
  if (!inert?.includes("still passes")) {
    process.stderr.write(`FAIL self-test: an inert mutation was reported as caught (${inert ?? "no problem"})\n`);
    process.exit(1);
  }
  process.stdout.write(JSON.stringify({ selfTest: "ok" }) + "\n");
  process.exit(0);
}

if (!existsSync(registryPath)) {
  process.stdout.write(JSON.stringify({ retirements: 0, verified: 0, note: "no registry yet" }) + "\n");
  process.exit(0);
}
const rows = JSON.parse(readFileSync(registryPath, "utf8")).filter((row) => row.kind !== "move" && row.oracle !== "golden");
const only = process.argv.indexOf("--only");
const selected = only >= 0 ? rows.filter((row) => row.old.includes(process.argv[only + 1] ?? "")) : rows;
const problems = [...control(selected), ...selected.map(checkRow)].filter(Boolean);
if (problems.length) {
  process.stderr.write(problems.map((problem) => `FAIL ${problem}`).join("\n") + "\n");
  process.exit(1);
}
process.stdout.write(JSON.stringify({ retirements: rows.length, verified: selected.length }) + "\n");
