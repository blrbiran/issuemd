#!/usr/bin/env node
/**
 * Golden contract corpus (round 72). Every in-process CLI call the test suite
 * makes is harvested (inputs only), replayed against a frozen build to record
 * the exact exit code, stdout, stderr and resulting files, and replayed
 * against a candidate build to verify them byte for byte.
 *
 *   node scripts/golden.mjs harvest --out DIR  run the suite and emit a candidate in a new directory. A curated input refreshes known cases and keeps
 *                                              unseen cases. Use --discover to include new calls for review. --tests is a partial harvest: it prunes nothing it did not run.
 *   node scripts/golden.mjs record BUILD --out DIR --only ID[,ID…]
 *                                              replay affected cases with BUILD and emit candidate expectations; retired oracles are only checked.
 *                                              --source FILE:LINE,… and explicit --all are other selections. Neither command writes the input.
 *   node scripts/golden.mjs verify [BUILD]     replay with BUILD (default .dist-test); exit 1 on any difference
 *                                              (outputs are stored as SHA-256; replay the frozen build with --only ID to see the expected text)
 *   node scripts/golden.mjs sources            print each test (file:line) and its case count
 *   node scripts/golden.mjs audit OLD NEW --out DIR (--only ID[,ID…] | --report FILE)
 *                                              replay each case with two builds (and as win32 when it has
 *                                              expectedWin32), write a full unified diff per differing case and
 *                                              summary.json. Ids may carry verify's " (win32)" suffix.
 *
 * record --rebless-retired: also re-record cases scripts/retirements.json
 * names (their test is gone, so the new output becomes both the expectation
 * and the observation). Only for an owner-approved criteria change whose
 * diffs `audit` showed and the commit message classifies.
 *
 * Options: --jobs N (default: CPU count), --only ID[,ID…], --source FILE:LINE[,…], --corpus PATH
 * (default golden/corpus; explicitly named historical .json.gz is also readable), --report FILE (verify: failing ids and sources).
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
import { defaultCorpusPath, loadCorpus as readCorpus, saveCorpus as writeCorpus } from "./golden-corpus.mjs";
import { chooseTokenMode, faithfulTo, harvestId, laterDate, mergeHarvest, normalizeEntry, partialHarvest, same, TEST_ROOT, settleRecord, verifiedCase } from "./golden-lib.mjs";
import { testRanges } from "./test-ranges.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 ? args.splice(at, 2)[1] : fallback;
};
const corpusPath = resolve(option("--corpus", defaultCorpusPath));
const outPath = option("--out", undefined);
const discover = args.includes("--discover");
const jobs = Number(option("--jobs", String(availableParallelism())));
const only = option("--only", undefined)?.split(",");
const sourceFilter = option("--source", undefined)?.split(",");
const testsOption = option("--tests", undefined);
const testPaths = (testsOption ?? TEST_ROOT).split(" ");
const reportPath = option("--report", undefined);
const rebless = args.includes("--rebless-retired");
if (rebless) args.splice(args.indexOf("--rebless-retired"), 1);
const [mode, buildArg] = args;

const writing = mode === "harvest" || mode === "record" || mode === "audit";
if (writing && (!outPath || existsSync(outPath))) {
  console.error("golden: harvest and record require --out NEW_DIRECTORY; the input and default corpus are read-only");
  process.exit(2);
}
if (mode === "record" && !only?.length && !sourceFilter?.length && !args.includes("--all")) {
  console.error("golden record: select reviewed cases with --only, --source, or explicitly --all");
  process.exit(2);
}
const loadCorpus = () => {
  const corpus = readCorpus(corpusPath);
  if (corpusPath === defaultCorpusPath) {
    const available = new Set(corpus.cases.filter(item => verifiedCase(item, false)).map(item => item.id));
    const missing = [...retiredIds()].filter(id => !available.has(id));
    if (missing.length) throw new Error(`default golden corpus is missing verified retired cases: ${missing.slice(0, 5).join(", ")}`);
  }
  return corpus;
};
const saveCorpus = (corpus) => writeCorpus(resolve(outPath), corpus);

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
  const previous = loadCorpus();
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
  const selected = previous.curated && !discover ? new Set(previous.cases.map(row => row.id)) : undefined;
  const omit = new Set(previous.excludedSourceFiles ?? []);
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
      if (selected && !selected.has(id)) {
        if (source) {
          skippedSources[source] = (skippedSources[source] ?? 0) + 1;
          omit.add(source.replace(/:\d+$/u, ""));
        }
        continue;
      }
      entries.push({ normalized, id, volatile, source, site, observed: entry.observed, blobs });
    }
  }
  rmSync(dir, { recursive: true, force: true });
  const partial = partialHarvest(testsOption);
  if (partial) console.error(`harvest: --tests ${testsOption} is a subset; cases it did not see are kept (the default harvest prunes them)`);
  const { corpus: merged, stats } = mergeHarvest(previous, entries, retiredIds(), liveSources(), { partial, retainUnseen: previous.curated });
  const corpus = { ...merged, version: 2, skippedSources, ...(omit.size ? { excludedSourceFiles: [...omit].sort() } : {}) };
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
  const ids = only && new Set(only);
  return corpus.cases.filter(item => (!ids || ids.has(item.id)) &&
    (!sourceFilter || item.sources.some(source => sourceFilter.includes(source))));
}

function requireRequested(items) {
  if (only) {
    const found = new Set(items.map(item => item.id));
    const missing = only.filter(id => !found.has(id));
    if (missing.length) {
      console.error(`golden: requested IDs are absent or not replayable: ${missing.join(", ")}`);
      process.exit(2);
    }
  }
}


async function record(build) {
  const corpus = loadCorpus();
  const items = selected(corpus);
  requireRequested(items);
  const retired = retiredIds();
  const reasons = {};
  const alarms = [];
  let renormalized = 0;
  const lanes = workers(build);
  const strip = ({ excerpt, legacy, ...rest }) => { void excerpt; void legacy; return rest; };
  await pool(items, async (item, index) => {
    // A retired case is the only oracle for a deleted test. Recording a
    // candidate never re-blesses it, even when its old mode or observation differs.
    if (retired.has(item.id) && !rebless) {
      const base = await lanes.replay(corpus, item, index);
      const alternate = item.expectedWin32 && await lanes.replay(corpus, item, index + 1, { ISSUEMD_TEST_PLATFORM: "win32" });
      if (!same(base, item.expected) || (alternate && !same(alternate, item.expectedWin32))) alarms.push({ id: item.id, alarm: "differs", sources: item.sources });
      return;
    }
    const views = {};
    // The two replays run in different workers (fresh module state each).
    // A token apply replays bound to its preview, or the round-72 way when
    // only that is faithful (chooseTokenMode); the choice is kept on the case.
    const { mode, replays: [first, second] } = await chooseTokenMode(item, (tokenMode) => {
      const replayed = { ...item, tokenMode };
      return Promise.all([lanes.replay(corpus, replayed, index, {}, views), lanes.replay(corpus, replayed, index + 1, {}, views)]);
    });
    if (mode === "unbound") item.tokenMode = "unbound";
    else delete item.tokenMode;
    const outcome = settleRecord(item, first, second, false);
    if (outcome.keep) {
      alarms.push({ id: item.id, alarm: outcome.alarm, sources: item.sources });
      return;
    }
    if (outcome.nondeterministic) {
      if (corpus.curated && item.expected) {
        alarms.push({ id: item.id, alarm: "nondeterministic recorded case", sources: item.sources });
        return;
      }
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
    if (rebless && retired.has(item.id)) {
      // No test can observe it again: the reviewed replay is the observation.
      item.observed = item.expected;
      delete item.observedConflict;
      item.faithful = true;
    }
    // I2: a case whose outputs change with the date exercised the pinned
    // date here, not the real-date path the test used. Round 73 I4: every
    // case, a test's own pinned date included (replayed a year later).
    const later = await lanes.replay(corpus, item, index + 2, { ISSUEMD_TEST_DATE: laterDate(item.env) });
    item.dateDependent = !same(later, first);
    // I1: the suite also runs as a platform without archive writes; keep that
    // contract for every case too.
    if (!item.env?.ISSUEMD_TEST_PLATFORM) {
      const win32 = await lanes.replay(corpus, item, index + 3, { ISSUEMD_TEST_PLATFORM: "win32" }, views);
      item.expectedWin32 = strip(win32);
    }
  });
  lanes.close();
  for (const { id, alarm, sources } of alarms) {
    console.error(`GOLDEN ${id}: ${alarm === "differs" ? "a retired replay differs from its recorded oracle" : "a recorded replay is nondeterministic"}; no candidate written (${sources.join(", ")})`);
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
  if (alarms.length) process.exit(1);
  saveCorpus(corpus);
}

async function verify(build) {
  const corpus = loadCorpus();
  // Curated expected rows remain mandatory even if a fresh harvest observed
  // a regression. Historic/scratch harvests still require faithful replays.
  if (corpusPath === defaultCorpusPath && corpus.curated && corpus.cases.some(item => !verifiedCase(item, true))) {
    throw new Error("default curated corpus contains an unrecorded or nondeterministic case; review the candidate before installing it");
  }
  const items = selected(corpus).filter(item => verifiedCase(item, corpus.curated));
  requireRequested(items);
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

/**
 * Replay the selected cases with two builds and write what differs in full:
 * `DIR/<id>[.win32].diff` (unified diff of code, stdout, stderr, meta and
 * every file) and `DIR/summary.json`. Reads only; the corpus is unchanged.
 */
async function audit(oldBuild, newBuild) {
  const corpus = loadCorpus();
  const reported = reportPath ? JSON.parse(readFileSync(reportPath, "utf8")).map(({ id }) => id) : [];
  const ids = new Set([...(only ?? []), ...reported].map((id) => id.replace(/ \(win32\)$/u, "")));
  if (!ids.size) {
    console.error("golden audit: select cases with --only or --report");
    process.exit(2);
  }
  const items = corpus.cases.filter((item) => ids.has(item.id) && item.expected);
  const before = workers(oldBuild);
  const after = workers(newBuild);
  mkdirSync(outPath, { recursive: true });
  const scratch = mkdtempSync(join(tmpdir(), "issuemd-golden-audit-"));
  const render = (full) => [
    `exit ${full.code}`, "--- stdout", full.stdout, "--- stderr", full.stderr, "--- meta", full.meta ?? "(none)",
    ...Object.keys(full.files).sort().flatMap((rel) => [`--- file ${rel}`, full.files[rel]]),
  ].join("\n") + "\n";
  const differing = [];
  await pool(items, async (item, index) => {
    const platforms = item.expectedWin32 ? [[{}, ""], [{ ISSUEMD_TEST_PLATFORM: "win32" }, ".win32"]] : [[{}, ""]];
    for (const [env, suffix] of platforms) {
      const [old, now] = await Promise.all([before.replay(corpus, item, index, env, { full: true }), after.replay(corpus, item, index, env, { full: true })]);
      const a = render(old.full);
      const b = render(now.full);
      if (a === b) continue;
      const name = `${item.id}${suffix}`;
      writeFileSync(join(scratch, `${name}.old`), a);
      writeFileSync(join(scratch, `${name}.new`), b);
      const diff = spawnSync("diff", ["-u", "--label", `old ${name}`, "--label", `new ${name}`, join(scratch, `${name}.old`), join(scratch, `${name}.new`)], { encoding: "utf8" });
      writeFileSync(join(outPath, `${name}.diff`), `# ${item.argv.join(" ")}\n# ${item.sources.join(", ")}\n${diff.stdout}`);
      differing.push({ id: item.id, platform: suffix ? "win32" : "posix", argv: item.argv, sources: item.sources });
    }
  });
  before.close();
  after.close();
  rmSync(scratch, { recursive: true, force: true });
  const missing = [...ids].filter((id) => !items.some((item) => item.id === id));
  writeFileSync(join(outPath, "summary.json"), JSON.stringify({ audited: items.length, differing, missing }, null, 2) + "\n");
  console.log(JSON.stringify({ audited: items.length, differing: differing.length, missing: missing.length }));
}

if (mode === "harvest") harvest();
else if (mode === "record" && buildArg) await record(resolve(buildArg));
else if (mode === "audit" && buildArg && args[2]) await audit(resolve(buildArg), resolve(args[2]));
else if (mode === "verify") await verify(resolve(buildArg ?? join(root, ".dist-test")));
else if (mode === "sources") {
  const counts = new Map();
  for (const item of loadCorpus().cases) for (const source of item.sources) counts.set(source, (counts.get(source) ?? 0) + 1);
  for (const [source, count] of [...counts].sort()) console.log(`${count}\t${source}`);
} else {
  console.error("usage: golden.mjs harvest --out DIR [--discover] | record BUILD --out DIR (--only ID,… | --source FILE:LINE,… | --all) [--rebless-retired] | verify [BUILD] | audit OLD NEW --out DIR (--only ID,… | --report FILE) | sources [--jobs N] [--corpus PATH]");
  process.exit(2);
}
