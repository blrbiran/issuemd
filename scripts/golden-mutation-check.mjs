#!/usr/bin/env node
/**
 * Before retiring tests into the golden corpus, prove on real mutations that
 * the corpus catches whatever those tests catch (round 72).
 *
 *   node scripts/golden-mutation-check.mjs RETIRABLE.json [--jobs N]
 *
 * RETIRABLE.json comes from `golden-retire.mjs --list`. For each mutation in
 * MUTATIONS: copy the tree to a scratch directory, apply it, build the test
 * build there, run the retirable tests' files (JUnit), and verify the corpus
 * restricted to their sources against the mutated build. A retirable test
 * that fails under a mutation while none of its own corpus cases does is a
 * gap; any gap fails the check. Mutations no retirable test catches are
 * reported (they say nothing about the retirement).
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [listArg, ...rest] = process.argv.slice(2);
const jobs = rest.includes("--jobs") ? rest[rest.indexOf("--jobs") + 1] : "8";
if (!listArg) {
  console.error("usage: golden-mutation-check.mjs RETIRABLE.json [--jobs N]");
  process.exit(2);
}
const retirable = JSON.parse(readFileSync(resolve(listArg), "utf8"));

/** Each mutation changes observable CLI behavior in one family of commands. */
const MUTATIONS = [
  // Control: no change. A retirable test that fails here depends on its
  // environment (a repository file, a git work tree) and is a gap.
  { name: "control (no mutation)", file: "src/cli.ts", find: "export async function run(", replace: "export async function run(" },
  { name: "diagnostic order", file: "src/ledger-check.ts", find: "const compare = (a: Diagnostic, b: Diagnostic) => a.line - b.line || a.code.localeCompare(b.code);", replace: "const compare = (a: Diagnostic, b: Diagnostic) => b.line - a.line || a.code.localeCompare(b.code);" },
  { name: "W290 read note", file: "src/cli-format.ts", find: "has possible criteria at L${line} outside", replace: "has maybe criteria at L${line} outside" },
  { name: "cell escaping", file: "src/ledger-edit.ts", find: "slashes.length % 2 === 1 ? `${slashes}|` : `${slashes}\\\\|`", replace: "slashes.length % 2 === 0 ? `${slashes}|` : `${slashes}\\\\|`" },
  { name: "closed table title on write", file: "src/ledger-edit.ts", find: "const title = kind === \"open\" ? \"索引\" : \"已关闭\";", replace: "const title = kind === \"open\" ? \"索引\" : \"已关闭 \";" },
  { name: "show miss text", file: "src/commands/read.ts", find: "noMatch(`(no such issue: ${id})\\n`)", replace: "noMatch(`(no such issue ${id})\\n`)" },
  // Final review: the manifest path (body --from-manifest) had no mutation.
  { name: "manifest: not an open issue", file: "src/commands/body.ts", find: "is not an open issue\\n`, 2);", replace: "is not an open issue\\n`, 3);" },
  { name: "manifest: unknown key", file: "src/body-manifest.ts", find: "throw new ManifestError(`${where}: unknown key '${unknown}' ${keys}`);", replace: "throw new ManifestError(`${where}: unknown key \"${unknown}\" ${keys}`);" },
];

const files = [...new Set(retirable.map((test) => test.file))];
const sources = [...new Set(retirable.map((test) => test.source))];
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pattern = (test) => new RegExp("^" + escape([...test.chain, test.name].join(" > ")).replace(/%[sdjoip#]/g, ".*").replace(/\\\$\\\{[^}]*\\\}/g, ".*").replace(/\\\$[a-zA-Z_]\w*/g, ".*") + "$");

function failingTests(dir) {
  const xml = join(dir, "junit.xml");
  spawnSync("bun", ["test", ...files, "--reporter=junit", `--reporter-outfile=${xml}`], { cwd: dir, stdio: "ignore", env: { ...process.env, TZ: "UTC" } });
  const failed = [];
  const stack = [];
  const text = readFileSync(xml, "utf8");
  const decode = (value) => value?.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  for (const match of text.matchAll(/<(\/?)(testsuite|testcase)\b([^>]*?)(\/?)>/g)) {
    const [, closing, kind, attrs, selfClosing] = match;
    if (kind === "testsuite") {
      if (closing) stack.pop();
      else stack.push({ name: decode(/\sname="([^"]*)"/.exec(attrs)?.[1]), file: /\sfile="([^"]*)"/.exec(attrs)?.[1] });
      continue;
    }
    if (closing || selfClosing) continue;
    const body = text.slice(match.index + match[0].length, text.indexOf("</testcase>", match.index));
    if (!body.includes("<failure")) continue;
    const file = /\sfile="([^"]*)"/.exec(attrs)?.[1] ?? stack.find((suite) => suite.file)?.file;
    failed.push({ file, key: [...stack.filter((suite) => !suite.file).map((suite) => suite.name), decode(/\sname="([^"]*)"/.exec(attrs)?.[1])].join(" > ") });
  }
  return failed;
}

let gaps = 0;
for (const mutation of MUTATIONS) {
  const dir = mkdtempSync(join(tmpdir(), "issuemd-golden-mutant-"));
  try {
    for (const part of ["src", "tests", "bin", "scripts", "fixtures", "golden", "package.json", "tsconfig.json", "tsconfig.test.json"]) {
      cpSync(join(root, part), join(dir, part), { recursive: true });
    }
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
    const target = join(dir, mutation.file);
    const source = readFileSync(target, "utf8");
    if (source.split(mutation.find).length !== 2) throw new Error(`${mutation.name}: the find text must occur exactly once in ${mutation.file}`);
    writeFileSync(target, source.replace(mutation.find, () => mutation.replace));
    const build = spawnSync(process.execPath, ["scripts/build.mjs", "--out", ".dist-test"], { cwd: dir, stdio: "ignore" });
    if (build.status !== 0) throw new Error(`${mutation.name}: the mutated tree does not build`);
    const failed = failingTests(dir);
    const report = join(dir, "golden-report.json");
    spawnSync(process.execPath, ["scripts/golden.mjs", "verify", join(dir, ".dist-test"), "--source", sources.join(","), "--jobs", jobs, "--report", report], { cwd: dir, stdio: "ignore" });
    const goldenSources = new Set(JSON.parse(readFileSync(report, "utf8")).flatMap((failure) => failure.sources));
    let caught = 0;
    const missed = [];
    for (const test of retirable) {
      const matcher = pattern(test);
      const fails = failed.some((failure) => basename(failure.file ?? "") === basename(test.file) && matcher.test(failure.key));
      if (!fails) continue;
      caught++;
      if (!goldenSources.has(test.source) || mutation.name.startsWith("control")) missed.push(`${test.source} ${test.name}`);
    }
    gaps += missed.length;
    console.log(JSON.stringify({ mutation: mutation.name, testsCaught: caught, goldenSourcesCaught: goldenSources.size, gaps: missed.length }));
    for (const line of missed.slice(0, 20)) console.log(`  GAP ${line}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
process.exit(gaps ? 1 : 0);
