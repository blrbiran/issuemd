#!/usr/bin/env node
/**
 * Retire tests the golden corpus fully covers (round 72).
 *
 *   node scripts/golden-retire.mjs [--apply] [--files REGEX] [--corpus PATH] [--list OUT.json]
 *
 * A test is retirable when its pass/fail is a function of data the corpus
 * checks byte for byte:
 *
 *  1. Static: the test body, and every same-file helper it reaches, observes
 *     the CLI only through `run`/`runForBin` results (code, stdout, stderr,
 *     meta) and file bytes. It names no identifier imported from an internal
 *     module, reads no repository file other than fixtures/ (`new URL(` to
 *     docs, `import.meta.dir` work trees), and uses no spawn, environment,
 *     timer, concurrency, link or permission API (FORBIDDEN). Only `test(`, `it(`, `test.each(` and
 *     `test.skipIf(!archiveWrites)` statements qualify.
 *  2. Coverage: every line in that code that calls `run(`/`runForBin(` is the
 *     call site of a recorded, deterministic corpus case attributed to this
 *     test, no call of the test was skipped by the harvester, and no case of
 *     the test is non-deterministic.
 *
 * Then the inputs the test feeds the CLI are the corpus inputs, and every
 * output it can assert on is compared exactly by `golden.mjs verify`.
 * `--apply` deletes the statements, records each in scripts/retirements.json
 * (`oracle: "golden"`, the test's rendered-name pattern and its case ids),
 * and deletes a file left without tests. Unused imports and helpers are left
 * for the type checker (noUnusedLocals) to point at.
 */
import { lstatSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { dateKeepers, dateReasons, staleToken } from "./golden-lib.mjs";
import { describeRanges, testRanges } from "./test-ranges.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 ? args.splice(at, 2)[1] : fallback;
};
const corpusPath = resolve(option("--corpus", join(root, "golden/corpus.json.gz")));
const filesPattern = new RegExp(option("--files", "^src/round\\d+[^/]*\\.test\\.ts$"));
const apply = args.includes("--apply");
const listPath = option("--list", undefined);

const ALLOWED_MODULES = new Set(["bun:test", "node:fs", "node:path", "node:os", "../tests/kit.js", "./kit.js", "../tests/round42-fixtures.js", "./round42-fixtures.js", "./cli.js", "../src/cli.js"]);
const CLI_NAMES = new Set(["run"]);
const KIT_MODULES = new Set(["../tests/kit.js", "./kit.js", "../tests/round42-fixtures.js", "./round42-fixtures.js"]);
const KIT_NAMES = new Set(["archiveWrites", "canonical", "canonicalLedger", "tempDir", "makeFixture", "writer", "writerInDirs", "round42Fixtures"]);
const FORBIDDEN = /\b(?:spawn|spawnSync|execFile|execFileSync|execSync|fork|Worker|chdir|setTimeout|setInterval|performance|cpuUsage|hrtime|symlinkSync|linkSync|chmodSync|utimesSync|renameSync|watch|mock|Promise\.all|Promise\.race|readFileSync\(0|expungedTo|rawStdout|prePublishLedgerRace)\b|process\.env|process\.platform|__test|ISSUEMD_|built\(|import\.meta\.(?!url\b)\w+|new URL\((?!["'`]\.\.\/fixtures\/)/;

/** The name as the test runner prints it: JS string escapes resolved. */
const unescape = (name) => name.replace(/\\(.)/g, (_, char) => ({ n: "\n", t: "\t" })[char] ?? char);

const corpus = JSON.parse(gunzipSync(readFileSync(corpusPath)).toString("utf8"));
// Round 74 (Task 6 ruling): after a `harvest --tests` subset the sources of
// the tests it did not run may name lines that moved.
if (corpus.sourcesStale && (apply || listPath)) {
  console.error("golden-retire: the corpus sources are stale (a `golden.mjs harvest --tests` subset ran last); run the full `node scripts/golden.mjs harvest` before --list or --apply");
  process.exit(2);
}
const bySource = new Map();
for (const item of corpus.cases) {
  for (const source of item.sources) {
    const list = bySource.get(source) ?? [];
    list.push(item);
    bySource.set(source, list);
  }
}
// Round 75 (Task 10): a live test that makes exactly the call a frozen retired
// case expects is judged against that case (mergeHarvest's `retiredLive`),
// so retiring a test does not orphan a later test that repeats its scenario.
const liveCase = new Map();
for (const [id, live] of Object.entries(corpus.retiredLive ?? {})) {
  const item = corpus.cases.find((candidate) => candidate.id === id);
  if (!item) continue;
  for (const source of live.sources ?? []) {
    if (!bySource.has(source)) bySource.set(source, []);
    bySource.get(source).push(item);
  }
  for (const site of live.sites ?? []) liveCase.set(site, item);
}

function imports(text) {
  const names = new Map();
  for (const match of text.matchAll(/^import\s+(?:type\s+)?([^;]*?)\s+from\s+["']([^"']+)["'];?/gm)) {
    const [, clause, module] = match;
    const specs = [];
    const braces = /\{([^}]*)\}/.exec(clause);
    if (braces) for (const part of braces[1].split(",")) {
      const name = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/).pop();
      if (name) specs.push(name);
    }
    const head = clause.replace(/\{[^}]*\}/, "").replace(/,/g, " ").trim();
    for (const word of head.split(/\s+/)) if (word && word !== "*" && word !== "as") specs.push(word);
    for (const name of specs) names.set(name, module);
  }
  return names;
}

function helpers(text) {
  const found = new Map();
  for (const match of text.matchAll(/^(?:export\s+)?(?:async\s+)?(?:function\s*\*?\s*(\w+)|(?:const|let)\s+(\w+)\s*(?::[^=]+)?=)/gm)) {
    const name = match[1] ?? match[2];
    let end = text.indexOf("\n}", match.index);
    const lineEnd = text.indexOf("\n", match.index);
    const firstLine = text.slice(match.index, lineEnd);
    if (!/[{([]\s*$/.test(firstLine) && !match[1]) end = lineEnd;
    found.set(name, { text: text.slice(match.index, end < 0 ? text.length : end + 2), start: text.slice(0, match.index).split("\n").length });
  }
  return found;
}


function judge(file) {
  const rel = relative(root, file);
  const text = readFileSync(file, "utf8");
  const imported = imports(text);
  const local = helpers(text);
  const describes = describeRanges(file);
  const results = [];
  for (const range of testRanges(file)) {
    const source = `${rel}:${range.start}`;
    const reasons = [];
    // Only statements at describe level: a test inside a loop or a function
    // is generated, and deleting it would leave its scaffolding behind.
    const enclosing = describes.filter((d) => d.offset < range.offset && range.endOffset <= d.endOffset).length;
    const indent = /^[ \t]*/.exec(range.head)[0];
    if (indent !== "  ".repeat(enclosing)) reasons.push("nested in a loop or function");
    const head = range.head.trim();
    const gated = head === "test.skipIf(" && /^\s*test\.skipIf\(!archiveWrites\)\(/.test(text.slice(range.offset, range.offset + 60));
    if (!["test(", "it(", "test.each("].includes(head) && !gated) reasons.push(`form ${head}`);
    const body = text.slice(range.offset, range.endOffset);
    // Reachable same-file helpers (and their call sites, by absolute line).
    const code = [{ text: body, start: range.start }];
    const seen = new Set();
    for (let index = 0; index < code.length; index++) {
      for (const call of code[index].text.matchAll(/\b(\w+)\b/g)) {
        const name = call[1];
        if (seen.has(name)) continue;
        seen.add(name);
        if (local.has(name) && !CLI_NAMES.has(name)) code.push(local.get(name));
        const module = imported.get(name);
        if (module && !ALLOWED_MODULES.has(module)) reasons.push(`imports ${name} from ${module}`);
        // Final review I3: only the kits' pure fixture writers.
        if (module && KIT_MODULES.has(module) && !KIT_NAMES.has(name)) reasons.push(`kit ${name}`);
        if (module && (module === "./cli.js" || module === "../src/cli.js") && !CLI_NAMES.has(name)) reasons.push(`cli ${name}`);
      }
    }
    for (const piece of code) {
      const bad = FORBIDDEN.exec(piece.text);
      if (bad) reasons.push(`uses ${bad[0]}`);
    }
    const cases = bySource.get(source) ?? [];
    if (cases.length === 0) reasons.push("no corpus case");
    if (cases.some((item) => item.nondeterministic)) reasons.push("non-deterministic case");
    if (cases.some((item) => item.idxDropped)) reasons.push("replayed without its .idx");
    if (cases.some((item) => item.expected && !item.faithful)) reasons.push("replay differs from what the test saw");
    // Round 73 (spec §13 I4): a case the test pinned a date for (with HOOKS)
    // replays faithfully; the first such test per verb stays (dateKeepers).
    reasons.push(...dateReasons(cases));
    // Round 73: the test writes different inputs every run (a random name).
    if (cases.some((item) => item.volatile)) reasons.push("inputs vary between runs");
    if (cases.some(staleToken)) reasons.push("apply token the replay cannot rebind");
    if (cases.some((item) => !item.expected && !item.nondeterministic)) reasons.push("unrecorded case");
    if (corpus.skippedSources?.[source]) reasons.push(`${corpus.skippedSources[source]} skipped call(s)`);
    const sites = new Set(cases.flatMap((item) => item.sites ?? []));
    // A call site of a live test that a retired case's frozen expectation
    // covers counts as recorded too (retiredLive).
    for (const piece of code) {
      const lines = piece.text.split("\n");
      lines.forEach((line, offset) => {
        const site = `${rel}:${piece.start + offset}`;
        if (/\b(?:run|runForBin)\(/.test(line) && !sites.has(site) && !liveCase.has(site)) reasons.push(`call site L${piece.start + offset} not in corpus`);
      });
    }
    const chain = describes.filter((d) => d.offset < range.offset && range.endOffset <= d.endOffset).map((d) => d.name);
    results.push({ items: cases, file: rel, source, range, name: range.name, chain, cases: cases.map((item) => item.id), reasons: [...new Set(reasons)] });
  }
  return { text, results };
}

const files = readdirSync(join(root, "src")).map((name) => join(root, "src", name))
  .concat(readdirSync(join(root, "tests")).map((name) => join(root, "tests", name)))
  .filter((path) => filesPattern.test(relative(root, path)))
  // A --files pattern may select a directory (src/write); it has no tests.
  .filter((path) => { try { return lstatSync(path).isFile(); } catch { return false; } });
const retirable = [];
const reasonCounts = {};
let total = 0;
const judged = files.map((file) => ({ file, ...judge(file) }));
const keepers = dateKeepers(judged.flatMap(({ results }) => results.map((result) => ({ key: `${result.file}\u0000${result.name}`, cases: result.items }))));
for (const { results } of judged) for (const result of results) {
  const verbs = keepers.get(`${result.file}\u0000${result.name}`);
  if (verbs) result.reasons.push(`kept as the date witness for ${verbs.join(", ")}`);
}
for (const { text, results } of judged) {
  const file = results[0] ? join(root, results[0].file) : undefined;
  total += results.length;
  const ok = results.filter((result) => result.reasons.length === 0);
  if (!file) continue;
  for (const result of results) for (const reason of result.reasons) {
    const key = reason.replace(/L\d+/, "L*").replace(/\d+ skipped/, "N skipped").replace(/imports \w+ from/, "imports * from").replace(/uses .*/, (m) => m);
    reasonCounts[key] = (reasonCounts[key] ?? 0) + 1;
  }
  retirable.push(...ok);
  if (!apply || ok.length === 0) continue;
  // Delete from the end so earlier offsets stay valid; take the statement's
  // trailing newline and one blank line after it.
  let next = text;
  for (const result of [...ok].sort((a, b) => b.range.offset - a.range.offset)) {
    let end = result.range.endOffset;
    while (next[end] === ";" ) end++;
    if (next[end] === "\n") end++;
    if (next[end] === "\n" && (result.range.offset === 0 || next[result.range.offset - 1] === "\n") && next[result.range.offset - 2] === "\n") end++;
    next = next.slice(0, result.range.offset) + next.slice(end);
  }
  if (testRangesOfText(next) === 0) rmSync(file);
  else writeFileSync(file, next);
}

function testRangesOfText(text) {
  return (text.match(/^[ \t]*(?:test|it)\b(?:\.\w+(?:\([^]*?\))?)*[ \t]*\(/gm) ?? []).length;
}

if (apply && retirable.length) {
  const registry = join(root, "scripts/retirements.json");
  const entries = JSON.parse(readFileSync(registry, "utf8"));
  for (const result of retirable) {
    entries.push({
      old: [basename(result.file).replace(/\.test\.ts$/, ""), ...result.chain, unescape(result.name)].join(" > "),
      oracle: "golden",
      source: result.source,
      cases: result.cases,
    });
  }
  writeFileSync(registry, JSON.stringify(entries, null, 2) + "\n");
}
// Names as the runner prints them (escapes resolved): golden-mutation-check matches them against JUnit.
if (listPath) writeFileSync(listPath, JSON.stringify(retirable.map(({ file, source, name, chain, cases }) => ({ file, source, name: unescape(name), chain: chain.map(unescape), cases }))) + "\n");
const top = Object.entries(reasonCounts).sort((a, b) => b[1] - a[1]).slice(0, 25);
console.log(JSON.stringify({ files: files.length, tests: total, retirable: retirable.length, applied: apply, reasons: Object.fromEntries(top) }, null, 1));
if (!apply) for (const result of retirable.slice(0, 40)) console.log(`  ${result.source}  ${result.name.slice(0, 70)}`);
