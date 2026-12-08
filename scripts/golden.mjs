#!/usr/bin/env node
/**
 * Golden contract corpus (round 72). Every in-process CLI call the test suite
 * makes is harvested (inputs only), replayed against a frozen build to record
 * the exact exit code, stdout, stderr and resulting files, and replayed
 * against a candidate build to verify them byte for byte.
 *
 *   node scripts/golden.mjs harvest            run the suite with harvesting on; merge the calls into golden/corpus.json.gz (--fresh: start over)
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
 * `dateDependent` when a second pinned date changes it.
 *
 * Replays run in fresh temporary directories with TZ=UTC, ISSUEMD_TEST_HOOKS=1
 * and ISSUEMD_TEST_DATE pinned, so dates do not drift between record and
 * verify. Paths are written as $CASE; ledger identity digests (which bind
 * preview tokens to a directory) are rewritten into the replay's own digest in
 * the arguments and normalized to <ID:n> in the output.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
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
const testPaths = option("--tests", "src tests").split(" ");
const reportPath = option("--report", undefined);
const [mode, buildArg] = args;
const PINNED_DATE = "2026-12-08";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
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
  const suite = spawnSync("bun", ["test", "--preload", "./tests/golden/preload.ts", ...testPaths], {
    cwd: root, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, TZ: "UTC", ISSUEMD_GOLDEN_HARVEST: dir },
  });
  if (suite.status !== 0) {
    console.error(`harvest: the suite failed with harvesting on (exit ${suite.status}); not writing a corpus`);
    process.exit(1);
  }
  // Merge into the existing corpus: the cases of retired tests live only
  // here. A case keeps its recorded outputs; new cases need `record`.
  const previous = existsSync(corpusPath) && !args.includes("--fresh") ? loadCorpus() : { blobs: {}, cases: [] };
  const blobs = previous.blobs;
  const cases = new Map(previous.cases.map((item) => [item.id, item]));
  const before = cases.size;
  const skips = {};
  const skippedSources = {};
  let calls = 0;
  for (const name of readdirSync(dir)) {
    for (const line of readFileSync(join(dir, name), "utf8").split("\n")) {
      if (!line) continue;
      calls++;
      const entry = JSON.parse(line);
      const { source, site } = sourceOf(entry.frames);
      const normalized = entry.skip ? undefined : normalizeEntry(entry, blobs);
      if (!normalized) {
        const reason = entry.skip ?? "unnormalizable";
        skips[reason] = (skips[reason] ?? 0) + 1;
        if (source) skippedSources[source] = (skippedSources[source] ?? 0) + 1;
        continue;
      }
      const id = sha(JSON.stringify([normalized.argv, normalized.files, normalized.env, normalized.dirs])).slice(0, 16);
      const existing = cases.get(id);
      if (existing) {
        if (source && !existing.sources.includes(source)) existing.sources.push(source);
        if (site && !existing.sites.includes(site)) existing.sites.push(site);
        // The same inputs observed differently: something the case does not
        // capture decided the outcome (final review C1).
        if (entry.observed && existing.observed && JSON.stringify(entry.observed) !== JSON.stringify(existing.observed)) existing.observedConflict = true;
        existing.observed ??= entry.observed;
        continue;
      }
      cases.set(id, { id, ...normalized, sources: source ? [source] : [], sites: site ? [site] : [], ...(entry.observed ? { observed: entry.observed } : {}) });
    }
  }
  rmSync(dir, { recursive: true, force: true });
  const corpus = { version: 1, blobs, skippedSources, cases: [...cases.values()].sort((a, b) => a.id.localeCompare(b.id)) };
  saveCorpus(corpus);
  console.log(JSON.stringify({ calls, cases: corpus.cases.length, added: corpus.cases.length - before, unrecorded: corpus.cases.filter((c) => !c.expected && !c.nondeterministic).length, skips, unattributed: corpus.cases.filter((c) => c.sources.length === 0).length }));
}

/** Rewrite one harvested call onto $CASE/d0…dN. */
function normalizeEntry(entry, blobs) {
  const dirs = [...entry.dirs].sort((a, b) => b.length - a.length);
  const template = (value) => {
    for (const [index, dir] of dirs.entries()) {
      if (value === dir || value.startsWith(`${dir}/`)) return `$CASE/d${index}${value.slice(dir.length)}`;
    }
    return undefined;
  };
  const argv = entry.argv.map((token) => {
    const eq = token.startsWith("--") ? token.indexOf("=") : -1;
    const value = eq >= 0 ? token.slice(eq + 1) : token;
    const templated = value.startsWith("-") ? undefined : template(resolve(entry.cwd, value));
    if (templated && (value.includes("/") || existsSafe(resolve(entry.cwd, value)) || /\.md$/.test(value))) return eq >= 0 ? `${token.slice(0, eq + 1)}${templated}` : templated;
    return token;
  });
  const files = {};
  for (const [path, base64] of Object.entries(entry.files)) {
    const rel = template(path);
    if (!rel) return undefined;
    const bytes = Buffer.from(base64, "base64");
    const key = sha(bytes);
    blobs[key] ??= base64;
    files[rel.slice("$CASE/".length)] = key;
  }
  const identities = {};
  for (const [path, digest] of Object.entries(entry.identities)) {
    const rel = template(path);
    if (rel) identities[rel.slice("$CASE/".length)] = digest;
  }
  return { argv, dirs: dirs.length, files, identities, env: entry.env, ...(entry.idxDropped ? { idxDropped: true } : {}) };
}
function existsSafe(path) {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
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
  const replay = (corpus, item, lane, extraEnv = {}) => {
    const worker = lanes[lane % count];
    const blobs = Object.fromEntries(Object.values(item.files).map((key) => [key, corpus.blobs[key]]));
    const result = worker.busy.then(() => new Promise((done) => {
      worker.waiting.push(done);
      worker.child.stdin.write(JSON.stringify({ item, blobs, extraEnv }).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029") + "\n");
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

/** Results compare on everything but the excerpt (kept for failure reports). */
const same = (a, b) => JSON.stringify({ ...a, excerpt: undefined }) === JSON.stringify({ ...b, excerpt: undefined });

async function record(build) {
  const corpus = loadCorpus();
  const items = selected(corpus).filter((item) => args.includes("--all") || only || sourceFilter || (!item.expected && !item.nondeterministic));
  const reasons = {};
  const lanes = workers(build);
  await pool(items, async (item, index) => {
    // The two replays run in different workers (fresh module state each).
    const [first, second] = await Promise.all([lanes.replay(corpus, item, index), lanes.replay(corpus, item, index + 1)]);
    if (!same(first, second)) {
      item.nondeterministic = true;
      delete item.expected;
      const reason = ["code", "stdout", "stderr", "meta", "files"].find((key) => !same(first[key], second[key]));
      reasons[reason] = (reasons[reason] ?? 0) + 1;
      return;
    }
    delete item.nondeterministic;
    const strip = ({ excerpt, ...rest }) => { void excerpt; return rest; };
    item.expected = strip(first);
    // Final review C1: the replay must be the scenario the test saw.
    item.faithful = !!item.observed && !item.observedConflict && same(item.observed, item.expected);
    // I2: a case whose outputs change with the date exercised the pinned
    // date here, not the real-date path the test used.
    if (!item.env?.ISSUEMD_TEST_DATE) {
      const later = await lanes.replay(corpus, item, index + 2, { ISSUEMD_TEST_DATE: "2027-03-15" });
      item.dateDependent = !same(later, first);
    }
    // I1: the suite also runs as a platform without archive writes; keep that
    // contract for every case too.
    if (!item.env?.ISSUEMD_TEST_PLATFORM) item.expectedWin32 = strip(await lanes.replay(corpus, item, index + 3, { ISSUEMD_TEST_PLATFORM: "win32" }));
  });
  lanes.close();
  saveCorpus(corpus);
  console.log(JSON.stringify({
    recorded: items.filter((item) => item.expected).length, nondeterministic: reasons,
    unfaithful: items.filter((item) => item.expected && !item.faithful).length,
    dateDependent: items.filter((item) => item.dateDependent).length,
  }));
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
