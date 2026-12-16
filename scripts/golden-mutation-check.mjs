#!/usr/bin/env node
/**
 * Before retiring tests into the golden corpus, prove on real mutations that
 * the corpus catches whatever those tests catch (round 72; round 73 §5/§13 I11).
 *
 *   node scripts/golden-mutation-check.mjs RETIRABLE.json [--auto] [--per-module N] [--seed S]
 *     [--modules REGEX] [--no-static] [--only ID] [--rev REV] [--parallel P] [--jobs N] [--full-build] [--out KEPT.json]
 *
 * RETIRABLE.json comes from `golden-retire.mjs --list`. The tree (the work
 * tree, or `git archive REV` with --rev) is snapshotted once; every mutant
 * starts from that snapshot. Per mutant (--parallel at a time, default 3,
 * each verify with --jobs): apply it, build the test build, run the
 * retirable tests' files (JUnit) and verify the corpus against the mutated
 * build.
 *
 * Mutants, in order:
 *  - control (no mutation): a retirable test that fails here depends on its
 *    environment and is a gap;
 *  - RESIDENT: mutations earlier rounds found worth keeping;
 *  - RETIRED_REACH (scripts/golden-mutants.mjs): aimed at the round-73
 *    retired tests no generated mutant reached; judged like RESIDENT;
 *  - BLIND_SPOTS (scripts/golden-mutants.mjs): aimed at what the corpus
 *    normalizes on replay. Verified against the whole corpus; one the corpus
 *    does not catch is reported as a CORPUS BLIND SPOT (never "fixed" by
 *    re-recording), with the retirable tests that do catch it;
 *  - with --auto, generated from the current source: the retirable files
 *    run once under `bun test --coverage --coverage-reporter=lcov`; every
 *    runtime module they execute gets --per-module mutants (literal insert,
 *    exit code ±1) chosen with --seed. --modules REGEX narrows the modules
 *    (smoke runs); --no-static skips RESIDENT, RETIRED_REACH and BLIND_SPOTS.
 *
 * Rule (per test, not per batch): a retirable test that fails under a mutant
 * while none of its own corpus cases (`cases` in the list) does is a gap,
 * and it is not retired. --out writes the list without the gaps. Reported:
 * per mutant one JSON line; at the end the gaps, the corpus blind spots and
 * the retirable tests no (non-control) mutant reached. Exit 1 on any gap.
 *
 * --approve-out FILE (round 78, S78-1) writes the retirement approval instead
 * of KEPT.json: the exact treeDigest and corpus sha256 of the snapshot the
 * proof ran on, and for every retirable test the executed, passing control
 * JUnit instance plus the non-control mutants that failed that exact instance
 * and one of the test's own cases. It refuses (exit 1, no file) on any gap,
 * any test no mutant reaches, an absent/skipped/failed control instance, or a
 * parameterized name; it needs --auto and no --only. `--json-out FILE` also
 * writes the KEPT-compatible list, but neither file is read back: the approval
 * is the in-memory evidence. `golden-retire.mjs --apply-approved` is the only
 * consumer, and the only way a test is deleted.
 *
 * --only ID runs just the named mutant instead of the batch; repeat the flag
 * for several. An ID is one mutant name exactly as printed in its JSON line
 * (never split on commas: generated names contain them): a RESIDENT,
 * RETIRED_REACH or BLIND_SPOTS name, a generated name with --auto, or
 * "control (no mutation)". A static ID needs no --auto and no coverage run. An ID that
 * matches no mutant is a usage error (exit 2) before any mutant runs; with
 * --auto, generated names can only be checked after generation, so a typo
 * there costs the coverage run (it is skipped when every ID is static).
 * Without the control named, the control is skipped: no broken-snapshot
 * fail-fast and no screen for tests that fail unmutated (such a test is then
 * "caught" by any mutant). The final summary's retiredTestsNoMutantReaches is
 * null on a subset run (it would be meaningless).
 *
 * Cost (measured 2026-12-09 on the 10-core dev machine, 14 retirable tests
 * in 8 files, --jobs 8, rev 8fcfd09/7d753a8): one mutant alone ≈ 4.6 s
 * (copy, build, the retirable files, verify of their cases); with
 * --parallel 3 ≈ 2.3 s of wall time per mutant (6 generated in 14 s). A
 * blind-spot mutant verifies the whole corpus (6810 cases): ≈ 65 s alone.
 * The coverage run ≈ 1.1 s and touches 93 runtime modules; --per-module 2
 * generates ≤ 140 mutants. Batch estimate at --per-module 2, --parallel 3 on
 * an idle machine: ≈ 140 × 2.3 s + 5 × 65 s + 8 × 4.6 s ≈ 11–12 min, so the
 * default is 2 (--per-module 3 would be ≈ 15 min). The wall time depends on
 * machine load: the round-73 Task 15 batch took 44 min at load 30–130.
 * Round 74 (prepareFastBuild/fastBuild; measured 2026-12-09 at load ≈ 17,
 * 5 mutants): a mutant's build takes 2.1–4.6 s instead of 3.0–5.8 s (the
 * incremental tsc re-checks the mutated file; bundling ≈ 0.15 s), and its
 * whole .dist-test is byte-identical to the full build's. The batch pays one
 * full tsc (≈ 5–8 s) up front. The rest of a mutant's time (its tests and
 * the verify) is unchanged and dominates.
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { applyMutant, BLIND_SPOTS, coveredModules, generateMutants, locateMutant, RESIDENT, RETIRED_REACH } from "./golden-mutants.mjs";
import { APPROVAL_KIND, APPROVAL_VERSION, corpusSha256, isParameterized, isTestPath, judgeEvidence, junitCases, sameFile, SNAPSHOT_PARTS, snapshotSymlinks, treeDigest, unescapeName } from "./golden-approval.mjs";
import { defaultCorpusPath, loadCorpus } from "./golden-corpus.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A JUnit `chain > name` key matcher for a listed test (printf and template placeholders match anything). */
export const pattern = (test) => new RegExp("^" + escape([...test.chain, test.name].join(" > ")).replace(/%[sdjoip#]/g, ".*").replace(/\\\$\\\{[^}]*\\\}/g, ".*").replace(/\\\$[a-zA-Z_]\w*/g, ".*") + "$");
export const testKey = (test) => `${test.source} ${test.name}`;
/** The case ids of a verify report ({ id }), a win32 twin counted as its case. */
export const failingCaseIds = (failures) => new Set(failures.map((failure) => failure.id.replace(/ \(win32\)$/, "")));

/**
 * The decision for one mutant, pure. `failedTests` are the JUnit failures
 * ({ file, key }) of the retirable files under the mutant; `failingCases` the
 * corpus case ids that failed (failingCaseIds). `caught`: the retirable tests
 * that failed. `missed`: the gaps among them, i.e. every caught test under
 * the control, otherwise a caught test none of whose own cases failed.
 */
export function judgeMutant(mutant, retirable, failedTests, failingCases, root) {
  const caught = [];
  const missed = [];
  // Exact full-path identity when the snapshot root is known (a basename match
  // could attribute another file's failure); the older callers pass no root.
  const fileMatches = (failure, test) => root
    ? sameFile(failure.file, test.file, root)
    : basename(failure.file ?? "") === basename(test.file);
  for (const test of retirable) {
    const matcher = pattern(test);
    if (!failedTests.some((failure) => fileMatches(failure, test) && matcher.test(failure.key))) continue;
    caught.push(testKey(test));
    if (mutant.control || !test.cases.some((id) => failingCases.has(id))) missed.push(testKey(test));
  }
  return { caught, missed };
}

/**
 * Runs `work` over `items`, `parallel` at a time. A worker that throws stops
 * taking items; the error is rethrown only after every running sibling has
 * finished, so the caller's cleanup never pulls a directory from under one.
 */
export async function runWorkers(items, parallel, work) {
  const queue = [...items];
  let failure;
  await Promise.all(Array.from({ length: Math.max(1, parallel) }, async () => {
    while (queue.length && !failure) {
      const item = queue.shift();
      try {
        await work(item);
      } catch (error) {
        failure ??= { error };
      }
    }
  }));
  if (failure) throw failure.error;
}

/** The --only ids: one mutant name per flag, never split (generated names contain commas). */
export const parseOnly = (values) => values.filter((id) => id.trim() !== "");

/**
 * The mutants an --only list selects, in the order of `mutants`; `unknown` the
 * ids that name none. No ids selects everything.
 */
export function selectMutants(mutants, ids) {
  if (!ids.length) return { selected: mutants, unknown: [] };
  const names = new Set(mutants.map((mutant) => mutant.name));
  return { selected: mutants.filter((mutant) => ids.includes(mutant.name)), unknown: ids.filter((id) => !names.has(id)) };
}

const seconds = (since) => Math.round((Date.now() - since) / 100) / 10;
/** spawn, resolved with the exit status. */
const run = (command, argv, options) => new Promise((done, fail) => {
  const child = spawn(command, argv, { stdio: "ignore", ...options });
  child.on("error", fail);
  child.on("close", (status) => done(status));
});

/** The failing test cases of a bun JUnit report: `{ file, key }` (see junitCases). */
export function junitFailures(text) {
  return junitCases(text).filter((item) => item.failed).map(({ file, key }) => ({ file, key }));
}

/**
 * The `files` a bun JUnit report shows no test case for: a file that failed
 * to load (a missing fixture at module scope) runs nothing, so none of its
 * tests can ever fail and be counted as caught.
 */
export function junitUnrun(text, files) {
  const ran = new Set([...text.matchAll(/<testcase\b[^>]*?\sfile="([^"]*)"/g)].map((match) => match[1]));
  return files.filter((file) => !ran.has(file));
}

async function failingTests(dir, files) {
  const xml = join(dir, "junit.xml");
  const status = await run("bun", ["test", ...files, "--reporter=junit", `--reporter-outfile=${xml}`], { cwd: dir, env: { ...process.env, TZ: "UTC" } });
  const text = readFileSync(xml, "utf8");
  return { cases: junitCases(text), failed: junitFailures(text), unrun: junitUnrun(text, files), status };
}

/** The tree every mutant starts from: the work tree, or REV. Same parts as the approval digest. */
function snapshot(dir, rev) {
  const parts = SNAPSHOT_PARTS;
  if (rev) {
    const has = part => spawnSync("git", ["cat-file", "-e", `${rev}:${part}`], { cwd: root }).status === 0;
    const present = parts.filter(has);
    // The snapshot runs the revision's own verifier and can predate text storage.
    if (!has("golden/corpus") && has("golden/corpus.json.gz")) present.push("golden/corpus.json.gz");
    const archive = spawnSync("git", ["archive", "--format=tar", rev, ...present], { cwd: root, maxBuffer: 1 << 30 });
    if (archive.status !== 0) throw new Error(`git archive ${rev} failed: ${archive.stderr}`);
    const untar = spawnSync("tar", ["-x", "-C", dir], { input: archive.stdout });
    if (untar.status !== 0) throw new Error(`tar failed: ${untar.stderr}`);
  } else {
    for (const part of parts) {
      try {
        cpSync(join(root, part), join(dir, part), { recursive: true });
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
  }
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
}

/**
 * Round 74: the per-mutant build without a full tsc run. The batch runs tsc
 * once, incrementally, into TSC_OUT (prepareFastBuild); a mutant's copy of
 * the snapshot carries that output and its build info, so fastBuild's
 * incremental tsc re-checks and re-emits only what the mutated file affects
 * (tsc's own incremental rule: the file, and its dependents when its
 * declaration shape changed), then `build.mjs --from` bundles the bin as a
 * full build does. Every module is still tsc's emit, and a mutant that tsc
 * rejects (a type, syntax or declaration error) fails here as it fails a
 * full build. --full-build restores the full per-mutant build.
 */
const TSC_OUT = ".mutant-tsc";
const TSC_INFO = ".mutant-tsc.tsbuildinfo";
const tscIncremental = (dir) => run(process.execPath, [createRequire(import.meta.url).resolve("typescript/bin/tsc"), "--outDir", TSC_OUT, "--incremental", "--tsBuildInfoFile", TSC_INFO], { cwd: dir });
/** One full incremental tsc run in the snapshot; throws when it does not build. */
export async function prepareFastBuild(base) {
  if (await tscIncremental(base) !== 0) throw new Error("the snapshot does not build (tsc)");
}
/** The mutant's `.dist-test`, built from the prepared copy; false where a full build would fail. */
export async function fastBuild(dir) {
  if (await tscIncremental(dir) !== 0) return false;
  return await run(process.execPath, ["scripts/build.mjs", "--out", ".dist-test", "--from", TSC_OUT], { cwd: dir }) === 0;
}

const sourcesOf = (dir) => readdirSync(join(dir, "src"), { recursive: true })
  .filter((name) => name.endsWith(".ts") && !/\.(test|d)\.ts$/.test(name))
  .sort()
  .map((name) => ({ file: `src/${name.split("\\").join("/")}`, text: readFileSync(join(dir, "src", name), "utf8") }));

async function main() {
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const at = args.indexOf(name);
    return at >= 0 ? args.splice(at, 2)[1] : fallback;
  };
  const onlyValues = [];
  for (let at = args.indexOf("--only"); at >= 0; at = args.indexOf("--only")) onlyValues.push(args.splice(at, 2)[1] ?? "");
  const only = parseOnly(onlyValues);
  const flag = (name) => {
    const at = args.indexOf(name);
    return at >= 0 ? args.splice(at, 1).length > 0 : false;
  };
  const jobs = option("--jobs", "8");
  const perModule = Number(option("--per-module", "2"));
  const seed = option("--seed", "73");
  const modulesFilter = option("--modules", undefined);
  const rev = option("--rev", undefined);
  const outPath = option("--out", undefined);
  const parallel = Number(option("--parallel", "3"));
  const auto = flag("--auto");
  const noStatic = flag("--no-static");
  const fullBuild = flag("--full-build");
  const approvePath = option("--approve-out", undefined);
  const jsonOutPath = option("--json-out", undefined);
  const corpusPath = resolve(option("--corpus", defaultCorpusPath));
  // Retirement approval is bound to the default corpus only: the re-proof on
  // Approval and apply must use the same default corpus.
  const approveCorpusProblem = approvePath && corpusPath !== defaultCorpusPath
    ? ["--approve-out approves against the default golden corpus only"] : [];
  const [listArg] = args;
  const approveProblems = !approvePath ? (jsonOutPath ? ["--json-out needs --approve-out"] : []) : [
    ...(auto ? [] : ["--approve-out needs --auto (a subset generates no evidence of a full run)"]),
    ...(only.length ? ["--approve-out cannot be combined with --only (a subset never approves)"] : []),
    ...(noStatic ? ["--approve-out cannot be combined with --no-static (the resident mutants are part of the proof)"] : []),
    ...(modulesFilter ? ["--approve-out cannot be combined with --modules (a narrowed module set is a subset)"] : []),
    ...(rev ? ["--approve-out is bound to the work tree, not --rev"] : []),
    ...(outPath ? ["--approve-out and --out are different files"] : []),
    ...(jsonOutPath && !approvePath ? ["--json-out needs --approve-out"] : []),
    ...approveCorpusProblem,
  ];
  if (!listArg || !(perModule >= 1) || (onlyValues.length && !only.length) || approveProblems.length) {
    for (const problem of approveProblems) console.error(`golden-mutation-check: ${problem}`);
    console.error("usage: golden-mutation-check.mjs RETIRABLE.json [--auto] [--per-module N≥1] [--seed S] [--modules REGEX] [--no-static] [--only ID] [--rev REV] [--parallel P] [--jobs N] [--full-build] [--out KEPT.json] [--approve-out APPROVAL.json]");
    process.exit(2);
  }
  const retirable = JSON.parse(readFileSync(resolve(listArg), "utf8"));
  if (approvePath && (!Array.isArray(retirable) || !retirable.length || retirable.some((test) => !isTestPath(test?.file)))) {
    console.error("golden-mutation-check: approval requires a nonempty list of repository test files");
    process.exit(2);
  }
  if (approvePath && loadCorpus(corpusPath).curated) {
    console.error("golden-mutation-check: a curated replay cannot authorize test deletion");
    process.exit(2);
  }
  // The approval binds the exact bytes of the snapshot the proof runs on
  // (without --rev that is the work tree); computed before anything runs.
  const treeDigestBefore = approvePath ? treeDigest(root) : undefined;
  const corpusDigestBefore = approvePath ? corpusSha256(corpusPath) : undefined;

  const files = [...new Set(retirable.map((test) => test.file))];
  const caseIds = [...new Set(retirable.flatMap((test) => test.cases))];

  const base = mkdtempSync(join(tmpdir(), "issuemd-golden-mutant-base-"));
  let exitCode = 0;
  try {
    snapshot(base, rev);
    if (snapshotSymlinks(base).length) throw new Error("a symlink in the mutation snapshot can escape isolation");
    const sources = sourcesOf(base);
    const mutants = [{ name: "control (no mutation)", control: true }];
    if (!noStatic) {
      for (const mutant of [...RESIDENT, ...RETIRED_REACH]) mutants.push(locateMutant(mutant, sources));
      for (const mutant of BLIND_SPOTS) mutants.push({ ...locateMutant(mutant, sources), blindSpot: true });
    }
    const staticNames = new Set(mutants.map((mutant) => mutant.name));
    if (auto && !(only.length && only.every((id) => staticNames.has(id)))) {
      const started = Date.now();
      const coverage = join(base, ".coverage");
      spawnSync("bun", ["test", ...files, "--coverage", "--coverage-reporter=lcov", `--coverage-dir=${coverage}`], { cwd: base, stdio: "ignore", env: { ...process.env, TZ: "UTC" } });
      const touched = coveredModules(readFileSync(join(coverage, "lcov.info"), "utf8"), base);
      const selected = modulesFilter ? touched.filter((file) => new RegExp(modulesFilter).test(file)) : touched;
      const generated = generateMutants(sources, selected, perModule, seed);
      console.log(JSON.stringify({ coverage: { seconds: seconds(started), touchedModules: touched.length, selectedModules: selected.length, generated: generated.length, perModule, seed } }));
      mutants.push(...generated);
    }

    if (only.length) {
      const { selected, unknown } = selectMutants(mutants, only);
      if (unknown.length) {
        console.error(`unknown mutant id(s): ${unknown.join(" | ")}; nothing was run (ids are mutant names; static ones need no --auto)`);
        process.exitCode = 2; // the finally below removes the snapshot; process.exit would skip it
        return;
      }
      mutants.splice(0, mutants.length, ...selected);
    }
    if (!fullBuild) {
      const started = Date.now();
      await prepareFastBuild(base);
      console.log(JSON.stringify({ baseBuild: { seconds: seconds(started) } }));
    }
    const caughtBy = new Map(retirable.map((test) => [testKey(test), []]));
    const gapTests = new Map();
    const blindSpots = [];
    const unbuildable = [];
    // The approval's per-test evidence: the control's JUnit cases and, per
    // mutant, the JUnit failures and corpus cases that failed.
    let controlCases;
    const evidence = [];
    const check = async (mutant) => {
      const started = Date.now();
      const dir = mkdtempSync(join(tmpdir(), "issuemd-golden-mutant-"));
      try {
        cpSync(base, dir, { recursive: true, verbatimSymlinks: true, filter: (path) => basename(path) !== ".coverage" });
        if (!mutant.control) {
          const target = join(dir, mutant.file);
          writeFileSync(target, applyMutant(readFileSync(target, "utf8"), mutant));
        }
        const built = fullBuild ? await run(process.execPath, ["scripts/build.mjs", "--out", ".dist-test"], { cwd: dir }) === 0 : await fastBuild(dir);
        if (!built) {
          if (mutant.control || mutant.blindSpot || !mutant.operator) throw new Error(`${mutant.name}: the tree does not build`);
          unbuildable.push(mutant.name);
          console.log(JSON.stringify({ mutation: mutant.name, unbuildable: true }));
          if (approvePath) evidence.push({ name: mutant.name, unbuildable: true, failures: [], failingCases: [] });
          return;
        }
        const { cases, failed, unrun, status } = await failingTests(dir, retirable.map((test) => test.file));
        // Unmutated, every retirable file must run: one that does not load could never be caught.
        if (mutant.control && unrun.length) throw new Error(`control: no test ran in ${unrun.join(", ")} (the file failed to load in the snapshot)`);
        // The control is a healthy tree: its test run exits 0 (a test failing
        // under no mutation is a gap, not a control).
        if (mutant.control && status !== 0) throw new Error(`control: the test run exited ${status}, not 0`);
        if (mutant.control) controlCases = cases;
        const report = join(dir, "golden-report.json");
        // A blind spot is judged against the whole corpus; the rest against the retirable tests' cases.
        const only = mutant.blindSpot ? [] : ["--only", caseIds.join(",")];
        await run(process.execPath, ["scripts/golden.mjs", "verify", join(dir, ".dist-test"), ...only, "--jobs", jobs, "--report", report], { cwd: dir });
        const failingCases = failingCaseIds(JSON.parse(readFileSync(report, "utf8")));
        if (approvePath && !mutant.control) evidence.push({ name: mutant.name, edits: mutant.edits, blindSpot: mutant.blindSpot ?? false, unbuildable: false, failures: failed, failingCases: [...failingCases] });
        const { caught, missed } = judgeMutant(mutant, retirable, failed, failingCases, dir);
        if (!mutant.control) for (const key of caught) caughtBy.get(key).push(mutant.name);
        for (const key of missed) gapTests.set(key, [...(gapTests.get(key) ?? []), mutant.name]);
        const line = { mutation: mutant.name, seconds: seconds(started), testsCaught: caught.length, corpusCasesCaught: failingCases.size, gaps: missed.length };
        if (mutant.blindSpot) {
          line.caughtByCorpus = failingCases.size > 0;
          line.caughtByRetirableTests = caught;
          if (!line.caughtByCorpus) blindSpots.push(mutant.name);
        }
        console.log([JSON.stringify(line), ...missed.slice(0, 20).map((key) => `  GAP ${key}`),
          ...(mutant.blindSpot && !line.caughtByCorpus ? [`  CORPUS BLIND SPOT ${mutant.name}`] : [])].join("\n"));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };
    // The control runs alone first: a broken snapshot fails fast.
    const [first, ...rest] = mutants;
    if (first.control) await check(first);
    await runWorkers(first.control ? rest : mutants, parallel, check);

    const unreached = retirable.filter((test) => caughtBy.get(testKey(test)).length === 0);
    if (approvePath && exitCode === 0) {
      // Write only in-memory evidence, and only when nothing was a gap. The
      // approval is bound to the bytes the proof ran on: a snapshot that
      // cannot be tied to the tree on disk is refused.
      const control = { name: "control (no mutation)", cases: controlCases ?? [] };
      const judged = judgeEvidence({
        retirable: retirable.map((test) => ({ ...test, name: unescapeName(test.name), chain: (test.chain ?? []).map(unescapeName), mutating: evidence.some((mutant) => !mutant.unbuildable) })),
        control, mutants: evidence, root: rev ? undefined : root,
      });
      const problems = [...judged.errors, ...judged.gaps.map((gap) => `GAP ${gap}`), ...judged.unreached.map((key) => `UNREACHED ${key}`)];
      if (judged.tests.length !== retirable.length) problems.push("the approval would cover fewer tests than the list");
      const parameterized = retirable.filter((test) => isParameterized(unescapeName(test.name)));
      for (const test of parameterized) problems.push(`parameterized ${test.source} ${test.name} cannot name one instance`);
      for (const test of judged.tests) if (test.chain.length !== (retirable.find((item) => item.source === test.source && unescapeName(item.name) === test.name)?.chain ?? []).length) {
        problems.push(`${test.source}: describe chain differs from the retirable list`);
      }
      if (problems.length === 0) {
        const now = treeDigest(root);
        if (now !== treeDigestBefore) problems.push("the tree changed while the mutants ran (a write inside the snapshot scope)");
        if (corpusSha256(corpusPath) !== corpusDigestBefore) problems.push("the corpus changed while the mutants ran");
      }
      if (problems.length) {
        for (const problem of problems) console.error(`  APPROVAL REFUSED ${problem}`);
        console.error("golden-mutation-check: no approval written (fix the gap, or drop the test; never re-record)");
        exitCode = 1;
      } else {
        writeFileSync(resolve(approvePath), JSON.stringify({
          kind: APPROVAL_KIND,
          version: APPROVAL_VERSION,
          fullRun: true,
          snapshotParts: [...SNAPSHOT_PARTS],
          treeDigest: treeDigestBefore,
          corpusSha256: corpusDigestBefore,
          control,
          mutants: evidence.map(({ name }) => name),
          gaps: [],
          unreached: [],
          tests: judged.tests,
        }, null, 2) + "\n");
        console.log(JSON.stringify({ approval: judged.tests.length, treeDigest: treeDigestBefore, corpusSha256: corpusDigestBefore }));
      }
    }
    console.log(JSON.stringify({
      mutants: mutants.length, retirable: retirable.length, gapTests: gapTests.size,
      retiredTestsNoMutantReaches: only.length ? null : unreached.length, corpusBlindSpots: blindSpots, unbuildable: unbuildable.length,
    }));
    for (const name of unbuildable.sort()) console.log(`  UNBUILDABLE ${name}`);
    for (const [key, names] of [...gapTests].sort()) console.log(`  GAP ${key} (${names.length} mutant(s): ${names.sort()[0]}${names.length > 1 ? ", …" : ""})`);
    if (!only.length) for (const test of unreached) console.log(`  UNREACHED ${testKey(test)}`);
    if (outPath) writeFileSync(resolve(outPath), JSON.stringify(retirable.filter((test) => !gapTests.has(testKey(test))), null, 2) + "\n");
    if (jsonOutPath) writeFileSync(resolve(jsonOutPath), JSON.stringify(retirable.filter((test) => !gapTests.has(testKey(test))), null, 2) + "\n");
    if (gapTests.size) exitCode = 1;
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
  process.exit(exitCode);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
