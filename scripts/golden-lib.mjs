/**
 * Pure helpers of the golden corpus tools (round 73), shared by
 * scripts/golden.mjs and tests/golden-tools.test.ts.
 */
import { createHash } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, posix, resolve } from "node:path";
import { maskFileKeys, maskRandom, TOKEN_SHAPES } from "./golden-normalize.mjs";

/** The second date a case without a pinned date is replayed with. */
export const OTHER_DATE = "2027-03-15";

const sha = (text) => createHash("sha256").update(text).digest("hex");

/**
 * A case's identity: its inputs (round 73: and, for a session replay, the
 * flag and the preview it reruns first; a case without one keeps its id).
 */
export const caseId = (normalized) => {
  // Task 5: where a relative argv runs, and which captured files hold
  // templated paths (a case without either keeps its id).
  const place = normalized.cwd || normalized.templated ? [{ cwd: normalized.cwd, templated: normalized.templated }] : [];
  // Round 74: a call made with an active in-process test hook (a case without one keeps its id).
  const hooked = normalized.testHook ? [{ testHook: true }] : [];
  return sha(JSON.stringify([normalized.argv, normalized.files, normalized.env, normalized.dirs, ...(normalized.tokenFrom ? [normalized.tokenFrom] : []), ...place, ...hooked])).slice(0, 16);
};

/**
 * The id of a harvested call (round 73): `caseId` of its inputs with what
 * differs between two runs of the same test masked, so a second harvest
 * finds the case again instead of minting a new one.
 *
 *  - Paths: the case directories (and their real paths) become $CASE/dN, and
 *    any other temporary directory `<tmp>/<prefix>XXXXXX` becomes
 *    `$TMP/<prefix>XXXXXX`, in argv and in the text of captured files.
 *  - Ledger identity digests (they hash the ledger's path) become <ID:file>.
 *  - Apply tokens (`--if-plan`, `--if-unchanged`) bind that identity: their
 *    hash part (the identity segment of `S-I`) becomes <TOKEN:issued> or
 *    <TOKEN:foreign>, after whether the test process printed the token before
 *    (`entry.tokens`, recorded by tests/golden/harvest.ts). A bare `S` and a
 *    malformed token stay as they are.
 *  - Names a test makes random (`${Date.now()}-${Math.random()…}` or a
 *    trailing base-36 `Math.random()` segment) become <RANDOM>. Such a case is
 *    `volatile`: the test writes different bytes every run, so it is never
 *    retired on its corpus case.
 *
 * The stored inputs stay byte for byte what the test passed; only the id is
 * masked. `roots` (temporary roots) is for tests.
 */
export function harvestId(entry, normalized, blobs, roots = tempRoots()) {
  const dirs = [...entry.dirs].sort((a, b) => b.length - a.length);
  const forms = [];
  dirs.forEach((dir, index) => {
    for (const form of new Set([dir, realSafe(dir)])) forms.push([form, `$CASE/d${index}`]);
  });
  forms.sort((a, b) => b[0].length - a[0].length);
  const digests = Object.entries(normalized.identities).sort(([a], [b]) => a.localeCompare(b));
  let volatile = false;
  const mask = (text) => {
    let out = text;
    for (const [form, template] of forms) out = out.replaceAll(form, template);
    for (const root of roots) out = out.replaceAll(new RegExp(`${escape(root)}/([^/\\s"'\\\\]*?)[A-Za-z0-9]{6}(?=[/\\s"'\\\\]|$)`, "g"), "$TMP/$1XXXXXX");
    for (const [rel, digest] of digests) out = out.replaceAll(digest, `<ID:${rel}>`);
    const random = maskRandom(out);
    if (random !== out) volatile = true;
    return random;
  };
  const origins = [...(entry.tokens ?? [])];
  const argv = normalized.argv.map((token, index) => {
    const flag = TOKEN_FLAGS.find((name) => normalized.argv[index - 1] === name || token.startsWith(`${name}=`));
    if (!flag) return mask(token);
    const prefix = token.startsWith(`${flag}=`) ? `${flag}=` : "";
    const origin = origins.shift() ?? "foreign";
    return prefix + maskToken(mask(token.slice(prefix.length)), origin);
  });
  const contents = {};
  for (const [rel, key] of Object.entries(normalized.files)) {
    const bytes = Buffer.from(blobs[key], "base64");
    const text = bytes.toString("utf8");
    contents[rel] = Buffer.from(text, "utf8").equals(bytes) ? sha(mask(text)) : key;
  }
  // Two random names mask alike; neither may hide the other (maskFileKeys).
  const files = maskFileKeys(contents, mask);
  // A session replay's preview (its argv holds no token) and the files it names.
  const from = normalized.tokenFrom;
  const tokenFrom = from && { flag: from.flag, producer: { argv: from.producer.argv.map(mask), files: Object.keys(from.producer.files).map(mask).sort() } };
  return { id: caseId({ ...normalized, argv, files, ...(tokenFrom ? { tokenFrom } : {}) }), volatile };
}

const TOKEN_FLAGS = ["--if-plan", "--if-unchanged"];

/** The hash part of an apply token, masked: the date and v3 payload stay. */
function maskToken(value, origin) {
  const placeholder = `<TOKEN:${origin}>`;
  const v3 = TOKEN_SHAPES.v3.exec(value) ?? TOKEN_SHAPES.e1.exec(value);
  if (v3) return v3[1] + placeholder;
  const v2 = TOKEN_SHAPES.v2.exec(value);
  if (v2) return v2[1] + placeholder;
  if (TOKEN_SHAPES.v1.test(value)) return `v1:${placeholder}`;
  // `--if-unchanged S-I`: the content hash S stays; the identity segment I
  // also hashes paths the harvest did not capture (the archive, a --to).
  // Its length stays: tests cut it short on purpose.
  // An identity segment that is none of the case's ledgers (a token for
  // another file) is told apart from one that is: the two replay differently
  // (Task 4 review: two calls of one test otherwise shared an id).
  const unchanged = TOKEN_SHAPES.unchanged.exec(value);
  if (unchanged) {
    const elsewhere = /^[0-9a-f]{16}/.test(unchanged[2]) ? ":elsewhere" : "";
    return `${unchanged[1]}-<TOKEN:${origin}:${unchanged[2].replace(/<ID:[^>]*>/g, "0".repeat(16)).length}${elsewhere}>`;
  }
  return value;
}

function tempRoots() {
  const root = tmpdir();
  return [...new Set([root, realSafe(root)])].sort((a, b) => b.length - a.length);
}
function realSafe(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Results compare on everything but the excerpt (kept for failure reports)
 * and the other views of the same outputs (`masked`, `legacy`).
 */
export const same = (a, b) => JSON.stringify(outputsOf(a)) === JSON.stringify(outputsOf(b));
const outputsOf = (result) => result && { ...result, excerpt: undefined, masked: undefined, legacy: undefined };

/**
 * A volatile case's results compare with random names masked (the `masked`
 * view the harvester and the worker add when masking changes anything): its
 * test names files differently on every run.
 */
export const sameMasked = (a, b) => same(a?.masked ?? a, b?.masked ?? b);

/**
 * The date that tells whether a case's outputs depend on the date (spec §13
 * I4): a case whose test pinned a date is replayed one year later than that
 * date (29 February becomes 28 February); any other case with OTHER_DATE
 * instead of the pinned default.
 */
export function laterDate(env) {
  const pinned = env?.ISSUEMD_TEST_DATE;
  const match = pinned && /^(\d{4})-(\d{2})-(\d{2})$/.exec(pinned);
  if (!match) return OTHER_DATE;
  const [, year, month, day] = match;
  return `${String(Number(year) + 1).padStart(4, "0")}-${month}-${month === "02" && day === "29" ? "28" : day}`;
}

const fileOf = (location) => location.slice(0, location.lastIndexOf(":"));

/**
 * What `golden.mjs record` does with a case after two replays (`first`,
 * `second`) with the frozen build:
 *  - `{ expected }`: record it (`renormalized` when only the normalization of
 *    the outputs changed: `first.legacy`, the outputs as round 72 normalized
 *    them, equals the old expectation);
 *  - `{ nondeterministic: true }`: the two replays differ; the case loses
 *    its expectation;
 *  - `{ keep: true, alarm }`: a case scripts/retirements.json names keeps its
 *    expectation whatever the replays say. Its test is gone, so the old
 *    expectation is the only oracle left (spec §13 B1). `alarm` says why:
 *    `nondeterministic`, or `differs` (deterministically): the frozen build
 *    disagrees with the original oracle, which must be investigated, not
 *    overwritten.
 */
export function settleRecord(item, first, second, retired) {
  const deterministic = same(first, second);
  if (retired && item.expected) {
    if (!deterministic) return { keep: true, alarm: "nondeterministic" };
    if (same(first, item.expected)) return { expected: first };
    if (first.legacy && same(first.legacy, item.expected)) return { expected: first, renormalized: true };
    return { keep: true, alarm: "differs" };
  }
  return deterministic ? { expected: first } : { nondeterministic: true };
}

/**
 * The replay mode of a token apply with `tokenFrom` (controller ruling on
 * Task 4, review I1). `unbound` is the round-72 replay (identity digests
 * rewritten only): it applies the test's literal token. `bound` reruns the
 * preview and applies the token it prints. In order:
 *  1. `unbound` when it is deterministic and faithful and its token is one
 *     the replay can rebind (not staleToken): the literal token wins;
 *  2. else `bound` when that is deterministic and faithful;
 *  3. else `unbound` when that is (kept for verify; staleToken still blocks
 *     retirement, spec §13 I2);
 *  4. else `bound`, unfaithful.
 * `pair(mode)` replays the case twice in `mode`. Returns the mode and its
 * two replays. A case without `tokenFrom` is replayed once, as it is.
 */
export async function chooseTokenMode(item, pair) {
  const ok = ([first, second]) => same(first, second) && faithfulTo(item, first);
  if (!item.tokenFrom) return { mode: "bound", replays: await pair("bound") };
  const unbound = await pair("unbound");
  if (ok(unbound) && !staleToken({ ...item, tokenMode: "unbound" })) return { mode: "unbound", replays: unbound };
  const bound = await pair("bound");
  if (ok(bound)) return { mode: "bound", replays: bound };
  return ok(unbound) ? { mode: "unbound", replays: unbound } : { mode: "bound", replays: bound };
}

/**
 * Whether a case's replay `result` is the scenario its test observed (final
 * review C1); a volatile case's with random names masked.
 */
export const faithfulTo = (item, result) => !!item.observed && !item.observedConflict && (item.volatile ? sameMasked : same)(item.observed, result);

/** Observations measure faithfulness; they cannot deactivate a checked-in curated oracle. */
export const verifiedCase = (item, curated) => !!item.expected && !item.nondeterministic && (!!curated || !!item.faithful);

/**
 * Merge one harvest into the previous corpus (spec §13 B1).
 *
 * `entries` are the normalized calls of this harvest:
 * `{ normalized, id?, volatile?, source?, site?, observed?, blobs? }`
 * (`normalized` is the case's inputs, `id` its harvestId, by default its
 * caseId; `blobs` the file contents it references, by hash).
 * `retired` is every case id scripts/retirements.json names; `liveSources`
 * every test (file:start line) that exists now.
 *
 *  - A case observed now takes this harvest's sources and sites, plus the
 *    old ones that point at a test (or, for sites, a file) that no longer
 *    exists: a line shift never piles up stale locations. It keeps its
 *    inputs and recorded outputs; its observation (and `volatile`) is this
 *    harvest's, and `faithful` is recomputed against it (a volatile case's
 *    with random names masked: faithfulTo).
 *  - A previous case not observed now is kept, untouched, only when a
 *    retirement names it (it is the only oracle left for a deleted test);
 *    otherwise it is pruned.
 *  - A new case enters unrecorded.
 *  - `partial` (a `--tests` subset ran): a previous case not observed now is
 *    kept untouched (`unseen`), and only the tests of files this harvest
 *    observed count as live, so a seen case keeps its other files' sources.
 *
 * Blobs no kept case references are dropped. The previous corpus is not
 * modified.
 */
export function mergeHarvest(previous, entries, retired, allLiveSources, { partial = false, retainUnseen = false } = {}) {
  const ran = new Set(entries.flatMap((entry) => [entry.source, entry.site].filter(Boolean).map(fileOf)));
  const liveSources = partial ? new Set([...allLiveSources].filter((source) => ran.has(fileOf(source)))) : allLiveSources;
  const liveFiles = new Set([...liveSources].map(fileOf));
  const old = new Map(previous.cases.map((item) => [item.id, item]));
  const fresh = new Map();
  const blobs = { ...previous.blobs };
  // Round 75 (Task 10): a retired case stays frozen, but a live test that
  // makes the same call can still be judged against it: `retiredLive` maps
  // the case to the live tests whose observation was a faithful replay of the
  // frozen expectation. scripts/golden-retire.mjs reads it to attribute them.
  const retiredLive = {};
  for (const entry of entries) {
    const id = entry.id ?? caseId(entry.normalized);
    // Round 74 (spec §10 M8): a retired case is frozen. Its test is gone; a
    // live call with the same inputs neither re-attributes nor re-observes it.
    if (retired.has(id)) {
      const before = old.get(id);
      // Only a call whose observation matches what the frozen case expects is
      // that case's scenario; anything else would retire against another.
      if (before?.expected && entry.observed && faithfulTo(before, entry.observed) && !before.nondeterministic) {
        const live = retiredLive[id] ??= { sources: [], sites: [] };
        if (entry.source && !live.sources.includes(entry.source)) live.sources.push(entry.source);
        if (entry.site && !live.sites.includes(entry.site)) live.sites.push(entry.site);
      }
      continue;
    }
    for (const [key, value] of Object.entries(entry.blobs ?? {})) blobs[key] ??= value;
    let item = fresh.get(id);
    if (!item) {
      item = { id, ...entry.normalized, ...(entry.volatile ? { volatile: true } : {}), sources: [], sites: [] };
      fresh.set(id, item);
    }
    if (entry.source && !item.sources.includes(entry.source)) item.sources.push(entry.source);
    if (entry.site && !item.sites.includes(entry.site)) item.sites.push(entry.site);
    // The same inputs observed differently: something the case does not
    // capture decided the outcome (round 72 final review C1). A volatile
    // case's calls had other inputs (a new random name each): they compare
    // with the random names masked.
    if (entry.observed && item.observed && !(item.volatile ? sameMasked : same)(entry.observed, item.observed)) item.observedConflict = true;
    if (entry.observed) item.observed ??= entry.observed;
  }
  const cases = [];
  let kept = 0;
  let pruned = 0;
  let unseen = 0;
  let reattributed = 0;
  for (const [id, item] of fresh) {
    const before = old.get(id);
    if (!before) {
      cases.push(item);
      continue;
    }
    kept++;
    const sources = [...item.sources, ...before.sources.filter((source) => !liveSources.has(source) && !item.sources.includes(source))];
    const sites = [...item.sites, ...(before.sites ?? []).filter((site) => !liveFiles.has(fileOf(site)) && !item.sites.includes(site))];
    if (JSON.stringify([sources, sites]) !== JSON.stringify([before.sources, before.sites ?? []])) reattributed++;
    // The inputs stay the recorded ones: an id masks what moves between
    // runs (harvestId), and the outputs were recorded from these bytes.
    const merged = { ...before, sources, sites };
    for (const key of ["observed", "observedConflict", "volatile"]) {
      if (item[key] === undefined) delete merged[key];
      else merged[key] = item[key];
    }
    if (merged.expected) merged.faithful = faithfulTo(merged, merged.expected);
    cases.push(merged);
  }
  for (const [id, item] of old) {
    if (fresh.has(id)) continue;
    if (retired.has(id)) {
      kept++;
      cases.push(item);
    } else if (partial || retainUnseen) {
      unseen++;
      cases.push(item);
    } else pruned++;
  }
  cases.sort((a, b) => a.id.localeCompare(b.id));
  const used = new Set(cases.flatMap((item) => Object.values(item.files)));
  for (const key of Object.keys(blobs)) if (!used.has(key)) delete blobs[key];
  // Round 74 (Task 6 ruling): the tests a subset harvest did not run keep
  // sources that may have moved; golden-retire refuses to judge by them
  // until a full harvest makes them true again.
  const { sourcesStale: _stale, retiredLive: _retiredLive, ...rest } = previous;
  const live = partial ? { ...(previous.retiredLive ?? {}), ...retiredLive } : retiredLive;
  return {
    corpus: {
      ...rest, blobs, cases,
      ...(partial ? { sourcesStale: true } : {}),
      ...(Object.keys(live).length ? { retiredLive: live } : {}),
    },
    stats: { kept, pruned, unseen, reattributed },
  };
}

/** Whether `harvest --tests <value>` runs less than the whole suite (anything but the default `tests`): it then prunes nothing. */
export const TEST_ROOT = "tests";
export const partialHarvest = (tests) => tests !== undefined && tests !== TEST_ROOT;

/**
 * Rewrite one harvested call onto $CASE/d0…dN, adding the contents of its
 * files to `blobs` (by hash). Undefined when a file lies outside its dirs.
 *
 * Round 73 (spec §4.3, §13 I5):
 *  - A call that spells a path relative to its cwd (`entry.relative`; the
 *    harvester skips it as `cwd-outside` unless the cwd lies in a captured
 *    directory) keeps its relative argv and records `cwd: "$CASE/dN…"`, where
 *    the replay runs it. When a relative path would land elsewhere from
 *    there (`../` out of the sandbox layout), the call is rewritten the
 *    round-72 way instead (absolute argv, no cwd).
 *  - The case directories (and their real paths, `entry.reals`) inside the
 *    text of a captured UTF-8 file become `$CASE/dN`; `templated` lists those
 *    files and the replay puts its own directory back. A file that already
 *    holds the text `$CASE` stays as it is.
 */
export function normalizeEntry(entry, blobs) {
  const dirs = [...entry.dirs].sort((a, b) => b.length - a.length);
  const template = (value) => {
    for (const [index, dir] of dirs.entries()) {
      if (value === dir || value.startsWith(`${dir}/`)) return `$CASE/d${index}${value.slice(dir.length)}`;
    }
    return undefined;
  };
  const valueOf = (token) => {
    const eq = token.startsWith("--") ? token.indexOf("=") : -1;
    return { eq, value: eq >= 0 ? token.slice(eq + 1) : token };
  };
  const templateArgv = (argv, cwd) => argv.map((token) => {
    const { eq, value } = valueOf(token);
    const templated = value.startsWith("-") ? undefined : template(resolve(cwd, value));
    if (templated && (value.includes("/") || existsSafe(resolve(cwd, value)) || /\.md$/.test(value))) return eq >= 0 ? `${token.slice(0, eq + 1)}${templated}` : templated;
    return token;
  });
  // Relative mode: absolute paths are templated, relative ones stay, and each
  // relative one that names a captured place must name it from the cwd too.
  const place = entry.relative ? template(entry.cwd) : undefined;
  const keepsRelative = (argv, cwd) => argv.every((token) => {
    const { value } = valueOf(token);
    if (value.startsWith("-") || isAbsolute(value)) return true;
    const target = template(resolve(cwd, value));
    return target === undefined || target === posix.join(place, value).replace(/\/$/, "");
  });
  const relativeArgv = (argv, cwd) => argv.map((token) => {
    const { eq, value } = valueOf(token);
    if (!isAbsolute(value)) return token;
    const templated = template(value);
    return templated ? (eq >= 0 ? `${token.slice(0, eq + 1)}${templated}` : templated) : token;
  });
  const producer = entry.tokenFrom?.producer;
  const relative = !!place && keepsRelative(entry.argv, entry.cwd) && (!producer || keepsRelative(producer.argv, producer.cwd ?? entry.cwd));
  const argvOf = (argv, cwd) => relative ? relativeArgv(argv, cwd) : templateArgv(argv, cwd);
  const argv = argvOf(entry.argv, entry.cwd);
  // Every spelling of a case directory, longest first; a match must end the
  // path component (a sibling `dir2` is not `dir`).
  const forms = [];
  dirs.forEach((dir, index) => {
    for (const form of new Set([dir, entry.reals?.[dir] ?? realSafe(dir)])) forms.push([form, `$CASE/d${index}`]);
  });
  forms.sort((a, b) => b[0].length - a[0].length);
  const templateText = (text) => {
    let out = text;
    for (const [form, to] of forms) out = out.replace(new RegExp(`${escape(form)}(?![\\p{L}\\p{N}._~+@%-])`, "gu"), () => to);
    return out;
  };
  const files = {};
  const templated = [];
  for (const [path, base64] of Object.entries(entry.files)) {
    const rel = template(path);
    if (!rel) return undefined;
    let bytes = Buffer.from(base64, "base64");
    const text = bytes.toString("utf8");
    if (Buffer.from(text, "utf8").equals(bytes) && !text.includes("$CASE")) {
      const out = templateText(text);
      if (out !== text) {
        bytes = Buffer.from(out, "utf8");
        templated.push(rel.slice("$CASE/".length));
      }
    }
    const key = sha(bytes);
    blobs[key] ??= bytes.toString("base64");
    files[rel.slice("$CASE/".length)] = key;
  }
  templated.sort();
  const identities = {};
  for (const [path, digest] of Object.entries(entry.identities)) {
    const rel = template(path);
    if (rel) identities[rel.slice("$CASE/".length)] = digest;
  }
  // Round 73 (spec §13 I1): the preview a token apply reruns first, on the
  // union of both calls' directories (the harvester captured its inputs into
  // this case); `files` are the captured files it names.
  let tokenFrom;
  if (entry.tokenFrom) {
    const producerFiles = {};
    for (const path of entry.tokenFrom.producer.named ?? []) {
      const rel = template(path)?.slice("$CASE/".length);
      if (rel && rel in files) producerFiles[rel] = files[rel];
    }
    const producerArgv = argvOf(entry.tokenFrom.producer.argv, entry.tokenFrom.producer.cwd ?? entry.cwd);
    // A path the templating left absolute (its directory is gone) would
    // make the rerun preview read or write outside the sandbox: no binding.
    const outside = producerArgv.some((token) => {
      const value = token.startsWith("--") && token.includes("=") ? token.slice(token.indexOf("=") + 1) : token;
      return isAbsolute(value);
    });
    if (!outside) tokenFrom = { flag: entry.tokenFrom.flag, producer: { argv: producerArgv, files: producerFiles } };
  }
  return {
    argv, ...(relative ? { cwd: place } : {}), dirs: dirs.length, files, ...(templated.length ? { templated } : {}), identities, env: entry.env,
    ...(entry.idxDropped ? { idxDropped: true } : {}), ...(tokenFrom ? { tokenFrom } : {}), ...(entry.testHook ? { testHook: true } : {}),
  };
}

/**
 * An apply call whose token the replay cannot rebind to its own directory
 * replays as a deterministic E132 refusal, not as the apply the test made
 * (scripts/golden-retire.mjs). A session replay (`tokenFrom`, round 73)
 * rebinds its token to the preview it reruns: whether that is what the test
 * saw is `faithful`'s to say. Without one, `--if-unchanged` tokens rebind
 * when their identity segment is a harvested ledger identity; `--if-plan`
 * tokens hash the identity in, so never (spec §13 I2: a tampered token's test
 * stays).
 */
export function staleToken(item) {
  if (item.tokenFrom && item.tokenMode !== "unbound") return false;
  for (let at = 0; at < item.argv.length; at++) {
    const flag = item.argv[at];
    const value = flag.includes("=") ? flag.slice(flag.indexOf("=") + 1) : item.argv[at + 1];
    if (flag.startsWith("--if-plan")) return true;
    if (flag.startsWith("--if-unchanged") && value) {
      const identity = value.split("-")[1]?.slice(0, 16);
      if (!identity || !Object.values(item.identities).includes(identity)) return true;
    }
  }
  return false;
}
function existsSafe(path) {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Spec §13 I4: why a test's date-dependent cases keep it from retiring. A
 * case whose output changes with the date is a function of the date its test
 * pinned (`ISSUEMD_TEST_DATE` with `ISSUEMD_TEST_HOOKS=1`, both recorded in
 * its env); only then does the replay's pinned date reproduce what the test
 * saw. Any other date-dependent case blocks the test.
 */
export function dateReasons(cases) {
  const pinned = (item) => !!item.env?.ISSUEMD_TEST_DATE && item.env?.ISSUEMD_TEST_HOOKS === "1";
  return cases.some((item) => item.dateDependent && !pinned(item)) ? ["date-dependent output"] : [];
}

/**
 * For each date-writing verb (argv[0] of a date-dependent case) the one test
 * kept unretired, so a date regression still has a live test: the first by
 * `key` (`file` + NUL + test name) in lexicographic order. Takes
 * `{ key, cases }` for every test; returns Map key -> verbs it is kept for.
 */
export function dateKeepers(tests) {
  const first = new Map();
  for (const { key, cases, sortKey = key } of tests) {
    for (const verb of new Set(cases.filter((item) => item.dateDependent).map((item) => item.argv[0]))) {
      const prior = first.get(verb);
      if (prior === undefined || sortKey < prior.sortKey) first.set(verb, { key, sortKey });
    }
  }
  const kept = new Map();
  for (const [verb, { key }] of first) kept.set(key, [...(kept.get(key) ?? []), verb].sort());
  return kept;
}
