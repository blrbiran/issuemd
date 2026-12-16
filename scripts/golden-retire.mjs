#!/usr/bin/env node
/**
 * Retire tests the golden corpus fully covers (round 72).
 *
 *   node scripts/golden-retire.mjs [--files REGEX] [--corpus PATH] [--list OUT.json] [--all]
 *   node scripts/golden-retire.mjs --apply-approved APPROVAL.json [--files REGEX] [--corpus PATH]
 *
 * Round 78 (S78-1): a test is deleted only by `--apply-approved`, and only
 * from an approval `golden-mutation-check.mjs --approve-out` wrote from a full
 * run (scripts/golden-approval.mjs). It re-derives the candidate list and the
 * tree/corpus digests from the current checkout and refuses on any difference;
 * then it re-runs the control and every evidence mutant itself, requires the
 * same exact JUnit instance to fail with the same own cases, plans every
 * removal in memory, proves the bytes of every statement it keeps are
 * unchanged, and writes only if all of that held. The approval JSON is a
 * description of what to re-prove, never proof by itself. The old `--apply`
 * is disabled: it deleted whatever its static judgement accepted without any
 * executed-control or mutation evidence.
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
 * `--apply-approved` deletes the statements, records each in
 * scripts/retirements.json (`oracle: "golden"`, the test's rendered-name
 * pattern and its case ids), and deletes a file left without tests. Unused
 * imports and helpers are left for the type checker (noUnusedLocals) to point
 * at.
 */
import { spawn } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultCorpusPath, loadCorpus } from "./golden-corpus.mjs";
import { applyApproved, junitCases, locateEvidence, snapshotSymlinks, validateApproval, corpusSha256, SNAPSHOT_PARTS, treeDigest } from "./golden-approval.mjs";
import { dateKeepers, dateReasons, staleToken } from "./golden-lib.mjs";
import { describeRanges, testRanges } from "./test-ranges.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 ? args.splice(at, 2)[1] : fallback;
};
// S78-1: the old --apply is disabled, named or not, before anything is read.
if (args.includes("--apply")) {
  console.error("golden-retire: --apply is disabled (round 78): it deleted tests without an executed-control and mutation proof. Run `golden-mutation-check.mjs RETIRABLE.json --auto --approve-out APPROVAL.json` and then `golden-retire.mjs --apply-approved APPROVAL.json`.");
  process.exit(2);
}
const corpusPath = resolve(option("--corpus", defaultCorpusPath));
// Both the default and --all discover suites recursively. An explicit
// --files may select a synthetic fixture for diagnostics, never for approval.
const filesPattern = new RegExp(option("--files", "^tests/.+\\.test\\.[cm]?[tj]s$"));
const all = args.includes("--all");
const listPath = option("--list", undefined);
const approvalPath = option("--apply-approved", undefined);

const pathOf = (file) => relative(root, file).replaceAll("\\", "/");
const movesFile = join(root, "scripts/test-layout-moves.json");
const oldPath = new Map(Object.entries(existsSync(movesFile) ? JSON.parse(readFileSync(movesFile, "utf8")) : {}).map(([old, live]) => [live, old]));
const ALLOWED_MODULES = new Set(["bun:test", "node:fs", "node:path", "node:os"]);
const CLI_NAMES = new Set(["run"]);
const KIT_MODULES = new Set(["tests/kit.js", "tests/ledger-fixtures.js"]);
const KIT_NAMES = new Set(["archiveWrites", "canonical", "canonicalLedger", "tempDir", "makeFixture", "writer", "writerInDirs", "round42Fixtures"]);
const FORBIDDEN = /\b(?:spawn|spawnSync|execFile|execFileSync|execSync|fork|Worker|chdir|setTimeout|setInterval|performance|cpuUsage|hrtime|symlinkSync|linkSync|chmodSync|utimesSync|renameSync|watch|mock|Promise\.all|Promise\.race|readFileSync\(0|expungedTo|rawStdout|prePublishLedgerRace)\b|process\.env|process\.platform|__test|ISSUEMD_|built\(|import\.meta\.(?!url\b)\w+/;

/** The name as the test runner prints it: JS string escapes resolved. */
const unescape = (name) => name.replace(/\\(.)/g, (_, char) => ({ n: "\n", t: "\t" })[char] ?? char);

const corpus = loadCorpus(corpusPath);
const excluded = new Set(corpus.excludedSourceFiles ?? []);
// Round 74 (Task 6 ruling): after a `harvest --tests` subset the sources of
// the tests it did not run may name lines that moved.
if (corpus.sourcesStale && (approvalPath || listPath || all)) {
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
const casesById = new Map(corpus.cases.map((item) => [item.id, item]));
for (const [id, live] of Object.entries(corpus.retiredLive ?? {})) {
  const item = casesById.get(id);
  if (!item) continue;
  for (const source of live.sources ?? []) {
    if (!bySource.has(source)) bySource.set(source, []);
    bySource.get(source).push(item);
  }
}

function imports(text, file) {
  const names = new Map();
  for (const match of text.matchAll(/^import\s+(?:type\s+)?([^;]*?)\s+from\s+["']([^"']+)["'];?/gm)) {
    const [, clause, specifier] = match;
    const module = specifier.startsWith(".") ? pathOf(resolve(dirname(file), specifier)) : specifier;
    const braces = /\{([^}]*)\}/.exec(clause);
    if (braces) for (const part of braces[1].split(",")) {
      const [exported, name = exported] = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/);
      if (name) names.set(name, { module, exported });
    }
    const head = clause.replace(/\{[^}]*\}/, "").replace(/,/g, " ").trim();
    for (const name of head.split(/\s+/)) if (name && name !== "*" && name !== "as") names.set(name, { module });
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
  const rel = pathOf(file);
  const text = readFileSync(file, "utf8");
  const imported = imports(text, file);
  const local = helpers(text);
  const describes = describeRanges(file);
  const results = [];
  for (const range of testRanges(file)) {
    const source = `${rel}:${range.start}`;
    const reasons = [];
    if (excluded.has(rel)) reasons.push("curated corpus omits calls from this file");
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
        const binding = imported.get(name);
        if (!binding) continue;
        const { module, exported } = binding;
        if (KIT_MODULES.has(module)) {
          if (!KIT_NAMES.has(exported) || exported !== name) reasons.push(`kit ${name}`);
        } else if (module === "src/cli.js") {
          if (!CLI_NAMES.has(exported) || name !== exported) reasons.push(`cli ${name}`);
        } else if (!ALLOWED_MODULES.has(module)) reasons.push(`imports ${name} from ${module}`);
      }
    }
    for (const piece of code) {
      const bad = FORBIDDEN.exec(piece.text);
      if (bad) reasons.push(`uses ${bad[0]}`);
      // Only literal URLs of fixtures/ against this module's URL are allowed.
      for (const call of piece.text.matchAll(/new URL\(/g)) {
        const target = /^(["'`])((?:\.\.\/)+fixtures\/[^"'`$\\?#]+)\1,\s*import\.meta\.url\)/.exec(piece.text.slice(call.index + call[0].length));
        if (!target || !pathOf(resolve(dirname(file), target[2])).startsWith("fixtures/")) reasons.push("uses new URL(");
      }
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
    const sites = new Set(cases.flatMap((item) => [...(item.sites ?? []), ...(corpus.retiredLive?.[item.id]?.sites ?? [])]));
    // A frozen case can prove a relocated call only for tests that own that case.
    for (const piece of code) {
      const lines = piece.text.split("\n");
      lines.forEach((line, offset) => {
        const site = `${rel}:${piece.start + offset}`;
        if (/\b(?:run|runForBin)\(/.test(line) && !sites.has(site)) reasons.push(`call site L${piece.start + offset} not in corpus`);
      });
    }
    const chain = describes.filter((d) => d.offset < range.offset && range.endOffset <= d.endOffset).map((d) => d.name);
    results.push({ items: cases, file: rel, source, range, name: range.name, chain, cases: cases.map((item) => item.id), reasons: [...new Set(reasons)] });
  }
  return { text, results };
}

/**
 * The retirement judgement over the current tree: every test statement that
 * passes the static rules and corpus coverage, with the reasons it does not
 * (never lossy: a reason keeps a test).
 */
export function retirableCandidates() {
  if (corpus.sourcesStale) return { stale: true, candidates: [], total: 0, files: 0, reasonCounts: {} };
  const directory = join(root, "tests");
  const files = readdirSync(directory, { recursive: true }).map((name) => join(directory, name))
    .filter((path) => all ? /\.test\.[cm]?[tj]s$/.test(basename(path)) : filesPattern.test(pathOf(path)))
    .filter((path) => lstatSync(path).isFile());
  const retirable = [];
  const reasonCounts = {};
  let total = 0;
  const judged = files.map((file) => ({ file, ...judge(file) }));
  const keepers = dateKeepers(judged.flatMap(({ results }) => results.map((result) => ({ key: `${result.file}\u0000${result.name}`, sortKey: `${oldPath.get(result.file) ?? result.file}\u0000${result.name}`, cases: result.items }))));
  for (const { results } of judged) for (const result of results) {
    const verbs = keepers.get(`${result.file}\u0000${result.name}`);
    if (verbs) result.reasons.push(`kept as the date witness for ${verbs.join(", ")}`);
  }
  for (const { results } of judged) {
    total += results.length;
    const ok = results.filter((result) => result.reasons.length === 0);
    for (const result of results) for (const reason of result.reasons) {
      const key = reason.replace(/L\d+/, "L*").replace(/\d+ skipped/, "N skipped").replace(/imports \w+ from/, "imports * from").replace(/uses .*/, (m) => m);
      reasonCounts[key] = (reasonCounts[key] ?? 0) + 1;
    }
    retirable.push(...ok);
  }
  return { stale: false, candidates: retirable, total, files: files.length, reasonCounts };
}

const spawnStatus = (command, argv, options) => new Promise((done, fail) => {
  const child = spawn(command, argv, { stdio: "ignore", ...options });
  child.on("error", fail);
  child.on("close", (status) => done(status));
});

/** The digest-bound proof context: the current tree, corpus and candidate list. */
const proofContext = () => {
  const current = retirableCandidates();
  if (current.stale) {
    console.error("golden-retire: the corpus sources are stale; run the full `node scripts/golden.mjs harvest` before --apply-approved");
    process.exit(2);
  }
  return { current, context: { treeDigest: treeDigest(root), corpusSha256: corpusSha256(corpusPath), candidates: current.candidates, corpus } };
};

if (approvalPath) {
  // Re-derive every fact from the current checkout, then re-prove it by
  // running the control and every evidence mutant here. The JSON says what
  // to check; it is not evidence by itself.
  const approval = JSON.parse(readFileSync(resolve(approvalPath), "utf8"));
  const { context } = proofContext();
  if (corpusPath !== defaultCorpusPath) {
    console.error("golden-retire: --apply-approved verifies the default golden corpus only; --corpus is not accepted here");
    process.exit(2);
  }
  const { errors } = validateApproval(approval, context);
  if (errors.length) {
    for (const refusal of errors) console.error(`  REFUSED ${refusal}`);
    console.error("golden-retire: nothing was written (fix the tree, or re-run the full proof)");
    process.exit(1);
  }
  const catalog = locateEvidence(root, approval);
  const unresolved = [...catalog].filter(([, mutant]) => mutant === undefined).map(([name]) => name);
  if (unresolved.length) {
    for (const name of unresolved) console.error(`  REFUSED evidence mutant ${name} is not a static mutant in scripts/golden-mutants.mjs`);
    console.error("golden-retire: nothing was written (the proof was not made from the reviewed static catalog)");
    process.exit(1);
  }
  const result = await applyApproved(root, approval, {
    snapshot: (dir) => {
      // A copied symlink could be written through to the live tree: refuse the
      // snapshot if one exists under the parts, and copy node_modules by link
      // only because no mutant path goes through it.
      if (snapshotSymlinks(root).length) throw new Error(`a symlink under ${SNAPSHOT_PARTS.join(", ")} makes the snapshot unsafe`);
      for (const part of SNAPSHOT_PARTS) {
        try {
          cpSync(join(root, part), join(dir, part), { recursive: true, dereference: false, verbatimSymlinks: true });
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      }
      symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
    },
    fresh: () => mkdtempSync(join(tmpdir(), "issuemd-golden-approve-")),
    prepare: async (dir) => await spawnStatus(process.execPath, ["scripts/build.mjs", "--out", ".dist-test"], { cwd: dir }) === 0,
    replicate: async (dir) => await spawnStatus(process.execPath, ["scripts/build.mjs", "--out", ".dist-test"], { cwd: dir }) === 0,
    runTests: async (dir, files) => {
      const xml = join(dir, "junit.xml");
      const status = await spawnStatus("bun", ["test", ...files, "--reporter=junit", `--reporter-outfile=${xml}`], { cwd: dir, env: { ...process.env, TZ: "UTC" } });
      return { cases: junitCases(readFileSync(xml, "utf8")), status };
    },
    verify: async (dir, caseIds) => {
      const report = join(dir, "golden-report.json");
      const only = caseIds.length ? ["--only", caseIds.join(",")] : [];
      await spawnStatus(process.execPath, ["scripts/golden.mjs", "verify", join(dir, ".dist-test"), ...only, "--jobs", "8", "--report", report], { cwd: dir });
      return JSON.parse(readFileSync(report, "utf8")).map((failure) => failure.id.replace(/ \(win32\)$/, ""));
    },
    write: (path, text) => writeFileSync(path, text),
    remove: (path) => rmSync(path, { force: true }),
    mutants: catalog,
    symlinks: () => snapshotSymlinks(root),
    corpusPath,
    registryText: () => readFileSync(join(root, "scripts/retirements.json"), "utf8"),
    saveRegistry: (entries, expected) => {
      // Refuse to overwrite a registry that moved while re-proving.
      if (readFileSync(join(root, "scripts/retirements.json"), "utf8") !== expected) throw new Error("the retirement registry changed while re-proving");
      writeFileSync(join(root, "scripts/retirements.json"), JSON.stringify(entries, null, 2) + "\n");
    },
  });
  if (result.errors.length) {
    for (const refusal of result.errors) console.error(`  REFUSED ${refusal}`);
    console.error("golden-retire: nothing was written (fix the tree, or re-run the full proof)");
    process.exit(1);
  }
  console.log(JSON.stringify({ applied: approval.tests.length, files: result.changes.length, deleted: result.changes.filter((change) => change.delete).length, treeDigest: treeDigest(root) }));
  process.exit(0);
}

const current = retirableCandidates();
if (current.stale) {
  console.error("golden-retire: the corpus sources are stale (a `golden.mjs harvest --tests` subset ran last); run the full `node scripts/golden.mjs harvest` before --list");
  process.exit(2);
}
// Names as the runner prints them (escapes resolved): golden-mutation-check matches them against JUnit.
if (listPath) {
  writeFileSync(listPath, JSON.stringify(current.candidates.map(({ file, source, name, chain, cases }) => ({ file, source, name: unescape(name), chain: chain.map(unescape), cases }))) + "\n");
}
const top = Object.entries(current.reasonCounts).sort((a, b) => b[1] - a[1]).slice(0, 25);
console.log(JSON.stringify({ files: current.files, tests: current.total, retirable: current.candidates.length, applied: false, reasons: Object.fromEntries(top) }, null, 1));
for (const result of current.candidates.slice(0, 40)) console.log(`  ${result.source}  ${result.name.slice(0, 70)}`);
