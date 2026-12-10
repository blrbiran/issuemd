#!/usr/bin/env node
/**
 * Golden contract corpus (round 72). Every in-process CLI call the test suite
 * makes is harvested (inputs only), replayed against a frozen build to record
 * the exact exit code, stdout, stderr and resulting files, and replayed
 * against a candidate build to verify them byte for byte.
 *
 *   node scripts/golden.mjs harvest            run the suite with harvesting on; merge the calls into golden/corpus.json.gz: the tests seen take their
 *                                              fresh line numbers, retired tests' cases (scripts/retirements.json) stay, other unseen cases are pruned
 *                                              (a non-default --tests subset prunes nothing, and cases it did not see keep their old `sources`
 *                                              line numbers until the next full harvest, so `sources` can list a file:line that no longer
 *                                              holds a test; golden-retire only judges tests found in the files, so it ignores those)
 *   node scripts/golden.mjs record BUILD       replay each unrecorded case (all with --all) twice with BUILD; keep the deterministic ones with their outputs.
 *                                              An intended behavior change is accepted by re-recording the affected cases (--only/--source) with the new build.
 *   node scripts/golden.mjs verify [BUILD]     replay with BUILD (default .dist-test); exit 1 on any difference
 *                                              (outputs are stored as SHA-256; replay the frozen build with --only ID to see the expected text)
 *   node scripts/golden.mjs sources            print each test (file:line) and its case count
 *
 * Options: --jobs N (default: CPU count), --only ID[,ID…], --source FILE:LINE[,…], --corpus PATH, --report FILE (verify: failing ids and sources as JSON).
 *
 * Each case is also recorded as a platform without archive writes
 * (ISSUEMD_TEST_PLATFORM=win32 → expectedWin32, verified too), marked
 * `faithful` when the replay equals what the harvested test observed, and
 * `dateDependent` when a second date changes it (a year after the test's own
 * pinned date, or 2027-03-15).
 *
 * Replays run in fresh temporary directories with TZ=UTC, ISSUEMD_TEST_HOOKS=1
 * and ISSUEMD_TEST_DATE pinned, so dates do not drift between record and
 * verify. Paths are written as $CASE; ledger identity digests (which bind
 * preview tokens to a directory) are rewritten into the replay's own digest in
 * the arguments and normalized to <ID:n> in the output.
 *
 * Corpus version 2 (round 73) adds optional fields only, so a version-1 case
 * replays as before. A token apply that a preview of its own test printed the
 * token for carries `tokenFrom: { flag, producer: { argv, files } }`: the
 * replay reruns that preview first and applies the token it prints
 * (scripts/golden-replay.mjs). A call with `--from-manifest` or
 * `--criteria-manifest` also captures every regular non-hidden file of the
 * manifest's directory (≤ 2 MiB a file, ≤ 8 MiB a case, else skipped), and
 * captured text names the case directories as `$CASE/dN` (`templated`, put
 * back on replay). A call that spells a path relative to its cwd replays in
 * that cwd (`cwd: "$CASE/dN"`) and is skipped (`cwd-outside`) when the cwd is
 * in no captured directory (spec §13 I5).
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { chooseTokenMode, faithfulTo, harvestId, laterDate, mergeHarvest, normalizeEntry, partialHarvest, same, TEST_ROOT, settleRecord } from "./golden-lib.mjs";
import { testRanges } from "./test-ranges.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 ? args.splice(at, 2)[1] : fallback;
};
const corpusPath = resolve(option("--corpus", join(root, "golden/corpus.json.gz")));
const jobs = Number(option("--jobs", String(availableParallelism())));
const only = option("--only", undefined)?.split(",");
const sourceFilter = option("--source", undefined)?.split(",");
const testsOption = option("--tests", undefined);
const testPaths = (testsOption ?? TEST_ROOT).split(" ");
const reportPath = option("--report", undefined);
const [mode, buildArg] = args;

const loadCorpus = () => JSON.parse(gunzipSync(readFileSync(corpusPath)).toString("utf8"));
const saveCorpus = (corpus) => {
  mkdirSync(dirname(corpusPath), { recursive: true });
  writeFileSync(corpusPath, gzipSync(JSON.stringify(corpus), { level: 9 }));
};

// ---------------------------------------------------------------- tests ----
/**
 * The test (relative file:start line) a call came from, innermost frame
 * first, and the call site: the innermost test-file frame (relative
 * file:line), which may sit in a helper outside the test.
 */
function sourceOf(frames) {
  const site = frames?.[0] ? `${relative(root, frames[0].slice(0, frames[0].lastIndexOf(":")))}:${frames[0].slice(frames[0].lastIndexOf(":") + 1)}` : undefined;
  for (const frame of frames ?? []) {
    const at = frame.lastIndexOf(":");
    const file = frame.slice(0, at);
    const line = Number(frame.slice(at + 1));
    const hit = testRanges(file).filter((range) => range.start <= line && line <= range.end)
      .sort((a, b) => (a.end - a.start) - (b.end - b.start))[0];
    if (hit) return { source: `${relative(root, file)}:${hit.start}`, site };
  }
  return { source: undefined, site };
}

// -------------------------------------------------------------- harvest ----
function harvest() {
  const dir = mkdtempSync(join(tmpdir(), "issuemd-golden-harvest-"));
  const build = spawnSync(process.execPath, [join(root, "scripts/build.mjs"), "--out", ".dist-test"], { cwd: root, stdio: "inherit" });
  if (build.status !== 0) process.exit(1);
  // The repository's long timeout (global constraints): a loaded machine must
  // not fail the harvest.
  const suite = spawnSync("bun", ["test", "--timeout", "60000", "--preload", "./tests/golden/preload.ts", ...testPaths], {
    cwd: root, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, TZ: "UTC", ISSUEMD_GOLDEN_HARVEST: dir },
  });
  if (suite.status !== 0) {
    console.error(`harvest: the suite failed with harvesting on (exit ${suite.status}); not writing a corpus`);
    process.exit(1);
  }
  // Merge into the existing corpus (spec §13 B1): the tests seen now take
  // their fresh line numbers; the cases of retired tests live only here and
  // stay; every other case this run did not see is pruned, unless `--tests`
  // ran a subset (then they all stay). A case keeps its recorded outputs;
  // new cases need `record`.
  const previous = existsSync(corpusPath) ? loadCorpus() : { version: 2, blobs: {}, cases: [] };
  const skips = {};
  const skippedSources = {};
  const entries = [];
  let calls = 0;
  for (const name of readdirSync(dir)) {
    for (const line of readFileSync(join(dir, name), "utf8").split("\n")) {
      if (!line) continue;
      calls++;
      const entry = JSON.parse(line);
      const { source, site } = sourceOf(entry.frames);
      const blobs = {};
      const normalized = entry.skip ? undefined : normalizeEntry(entry, blobs);
      if (!normalized) {
        const reason = entry.skip ?? "unnormalizable";
        skips[reason] = (skips[reason] ?? 0) + 1;
        if (source) skippedSources[source] = (skippedSources[source] ?? 0) + 1;
        continue;
      }
      const { id, volatile } = harvestId(entry, normalized, blobs);
      entries.push({ normalized, id, volatile, source, site, observed: entry.observed, blobs });
    }
  }
  rmSync(dir, { recursive: true, force: true });
  const partial = partialHarvest(testsOption);
  if (partial) console.error(`harvest: --tests ${testsOption} is a subset; cases it did not see are kept (the default harvest prunes them)`);
  const { corpus: merged, stats } = mergeHarvest(previous, entries, retiredIds(), liveSources(), { partial });
  const corpus = { ...merged, version: 2, skippedSources };
  saveCorpus(corpus);
  const added = corpus.cases.length - stats.kept - stats.unseen;
  console.log(JSON.stringify({ calls, cases: corpus.cases.length, added, ...stats, unrecorded: corpus.cases.filter((c) => !c.expected && !c.nondeterministic).length, skips, unattributed: corpus.cases.filter((c) => c.sources.length === 0).length, tokenFrom: corpus.cases.filter((c) => c.tokenFrom).length }));
}

/** Every case id scripts/retirements.json names. */
const retiredIds = () => new Set(JSON.parse(readFileSync(join(root, "scripts/retirements.json"), "utf8")).flatMap((entry) => entry.cases ?? []));

/** Every test that exists now, as `file:start line`. */
function liveSources() {
  const sources = new Set();
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith(".test.ts")) for (const range of testRanges(path)) sources.add(`${relative(root, path)}:${range.start}`);
    }
  };
  for (const path of testPaths) walk(join(root, path));
  return sources;
}

// --------------------------------------------------------------- replay ----
/**
 * N worker processes (scripts/golden-worker.mjs), each with BUILD's run()
 * loaded once. `replay(item, lane)` sends the case to worker `lane % N`.
 */
function workers(build) {
  const count = Math.max(1, jobs);
  const lanes = Array.from({ length: count }, () => {
    const child = spawn(process.execPath, [join(root, "scripts/golden-worker.mjs"), build], {
      cwd: root, stdio: ["pipe", "pipe", "inherit"],
      env: { PATH: process.env.PATH, HOME: process.env.HOME, TZ: "UTC", ISSUEMD_TEST_HOOKS: "1" },
    });
    const waiting = [];
    let buffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        waiting.shift()?.(JSON.parse(line).result);
      }
    });
    child.on("exit", (code) => {
      if (waiting.length) {
        console.error(`golden: a replay worker exited (${code}) with ${waiting.length} case(s) pending; nothing is saved`);
        process.exit(1);
      }
    });
    return { child, waiting, busy: Promise.resolve() };
  });
  const replay = (corpus, item, lane, extraEnv = {}, views = {}) => {
    const worker = lanes[lane % count];
    const blobs = Object.fromEntries(Object.values(item.files).map((key) => [key, corpus.blobs[key]]));
    const result = worker.busy.then(() => new Promise((done) => {
      worker.waiting.push(done);
      worker.child.stdin.write(JSON.stringify({ item, blobs, extraEnv, views }).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029") + "\n");
    }));
    worker.busy = result.catch(() => undefined);
    return result;
  };
  const close = () => { for (const { child } of lanes) child.stdin.end(); };
  return { replay, close, count };
}

async function pool(items, worker) {
  const results = new Array(items.length);
  let done = 0;
  await Promise.all(items.map(async (item, index) => {
    results[index] = await worker(item, index);
    if (++done % 500 === 0) process.stderr.write(`  ${done}/${items.length}\n`);
  }));
  return results;
}

function selected(corpus) {
  return corpus.cases.filter((item) => (!only || only.includes(item.id)) &&
    (!sourceFilter || item.sources.some((source) => sourceFilter.includes(source))));
}


async function record(build) {
  const corpus = loadCorpus();
  const items = selected(corpus).filter((item) => args.includes("--all") || only || sourceFilter || (!item.expected && !item.nondeterministic));
  const retired = retiredIds();
  const reasons = {};
  const alarms = [];
  let renormalized = 0;
  const lanes = workers(build);
  const strip = ({ excerpt, legacy, ...rest }) => { void excerpt; void legacy; return rest; };
  await pool(items, async (item, index) => {
    // A retired case's expectation is its only oracle (spec §13 B1): the
    // worker also reports its outputs normalized as before (`legacy`), so a
    // re-normalized expectation is told apart from a changed one.
    const views = retired.has(item.id) ? { legacy: true } : {};
    // The two replays run in different workers (fresh module state each).
    // A token apply replays bound to its preview, or the round-72 way when
    // only that is faithful (chooseTokenMode); the choice is kept on the case.
    const { mode, replays: [first, second] } = await chooseTokenMode(item, (tokenMode) => {
      const replayed = { ...item, tokenMode };
      return Promise.all([lanes.replay(corpus, replayed, index, {}, views), lanes.replay(corpus, replayed, index + 1, {}, views)]);
    });
    if (mode === "unbound") item.tokenMode = "unbound";
    else delete item.tokenMode;
    const outcome = settleRecord(item, first, second, retired.has(item.id));
    if (outcome.keep) {
      alarms.push({ id: item.id, alarm: outcome.alarm, sources: item.sources });
      return;
    }
    if (outcome.nondeterministic) {
      item.nondeterministic = true;
      delete item.expected;
      const reason = ["code", "stdout", "stderr", "meta", "files"].find((key) => !same(first[key], second[key]));
      reasons[reason] = (reasons[reason] ?? 0) + 1;
      return;
    }
    delete item.nondeterministic;
    if (outcome.renormalized) renormalized++;
    item.expected = strip(first);
    // Final review C1: the replay must be the scenario the test saw. An
    // observation made before round 73 normalized tokens compares with the
    // outputs normalized the same way.
    item.faithful = faithfulTo(item, item.expected) || (!!outcome.renormalized && faithfulTo(item, first.legacy));
    // I2: a case whose outputs change with the date exercised the pinned
    // date here, not the real-date path the test used. Round 73 I4: every
    // case, a test's own pinned date included (replayed a year later).
    const later = await lanes.replay(corpus, item, index + 2, { ISSUEMD_TEST_DATE: laterDate(item.env) });
    item.dateDependent = !same(later, first);
    // I1: the suite also runs as a platform without archive writes; keep that
    // contract for every case too.
    if (!item.env?.ISSUEMD_TEST_PLATFORM) {
      const win32 = await lanes.replay(corpus, item, index + 3, { ISSUEMD_TEST_PLATFORM: "win32" }, views);
      if (retired.has(item.id) && item.expectedWin32 && !same(win32, item.expectedWin32) && !(win32.legacy && same(win32.legacy, item.expectedWin32))) {
        alarms.push({ id: `${item.id} (win32)`, alarm: "differs", sources: item.sources });
      } else item.expectedWin32 = strip(win32);
    }
  });
  lanes.close();
  saveCorpus(corpus);
  for (const { id, alarm, sources } of alarms) {
    console.error(`RETIRED ${id}: ${alarm === "differs" ? "the frozen build's replay differs from the recorded oracle" : "the replay is nondeterministic"}; kept the old expectation (${sources.join(", ")})`);
  }
  console.log(JSON.stringify({
    recorded: items.filter((item) => item.expected).length, nondeterministic: reasons,
    unfaithful: items.filter((item) => item.expected && !item.faithful).length,
    dateDependent: items.filter((item) => item.dateDependent).length,
    renormalized, retiredKept: alarms.length,
    tokenFrom: items.filter((item) => item.tokenFrom && item.expected).length,
    tokenFromFaithful: items.filter((item) => item.tokenFrom && item.expected && item.faithful && item.tokenMode !== "unbound").length,
    tokenUnboundFaithful: items.filter((item) => item.tokenFrom && item.expected && item.faithful && item.tokenMode === "unbound").length,
    tokenUnfaithful: items.filter((item) => item.tokenFrom && item.expected && !item.faithful).length,
    producerFailed: items.filter((item) => item.tokenFrom && item.expected?.code === "producer-failed").length,
  }));
  // A retired case whose frozen-build replay differs deterministically from
  // its oracle must be investigated (it never is overwritten).
  if (alarms.some((entry) => entry.alarm === "differs")) process.exit(1);
}

async function verify(build) {
  const corpus = loadCorpus();
  // Only faithful cases: an unfaithful replay is a scenario no test saw, and
  // often a machine-dependent one (a captured manifest naming the harvest
  // machine's temp paths), so it pins nothing worth keeping.
  const items = selected(corpus).filter((item) => item.expected && item.faithful);
  const failures = [];
  const lanes = workers(build);
  await pool(items, async (item, index) => {
    const actual = await lanes.replay(corpus, item, index);
    if (!same(actual, item.expected)) failures.push({ id: item.id, sources: item.sources, argv: item.argv, expected: item.expected, actual });
    if (item.expectedWin32) {
      const win32 = await lanes.replay(corpus, item, index + 1, { ISSUEMD_TEST_PLATFORM: "win32" });
      if (!same(win32, item.expectedWin32)) failures.push({ id: `${item.id} (win32)`, sources: item.sources, argv: item.argv, expected: item.expectedWin32, actual: win32 });
    }
  });
  lanes.close();
  for (const failure of failures.slice(0, 10)) {
    console.log(`DIFF ${failure.id} ${failure.argv.join(" ")} (${failure.sources.join(", ")})`);
    for (const key of ["code", "stdout", "stderr", "meta", "files"]) {
      if (JSON.stringify(failure.expected[key]) !== JSON.stringify(failure.actual[key])) {
        const shown = key in (failure.actual.excerpt ?? {}) ? failure.actual.excerpt[key] : failure.actual[key];
        console.log(`  ${key} differs; actual begins: ${JSON.stringify(shown).slice(0, 400)}`);
      }
    }
  }
  if (reportPath) writeFileSync(reportPath, JSON.stringify(failures.map(({ id, sources }) => ({ id, sources }))) + "\n");
  console.log(JSON.stringify({ verified: items.length, failures: failures.length }));
  process.exit(failures.length ? 1 : 0);
}

if (mode === "harvest") harvest();
else if (mode === "record" && buildArg) await record(resolve(buildArg));
else if (mode === "verify") await verify(resolve(buildArg ?? join(root, ".dist-test")));
else if (mode === "sources") {
  const counts = new Map();
  for (const item of loadCorpus().cases) for (const source of item.sources) counts.set(source, (counts.get(source) ?? 0) + 1);
  for (const [source, count] of [...counts].sort()) console.log(`${count}\t${source}`);
} else {
  console.error("usage: golden.mjs harvest | record BUILD | verify [BUILD] | sources  [--jobs N] [--only ID,…] [--source FILE:LINE,…] [--corpus PATH]");
  process.exit(2);
}
