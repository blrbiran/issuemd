/**
 * @internal Round 72 golden corpus: record the inputs of each in-process CLI
 * call while the test suite runs (`ISSUEMD_GOLDEN_HARVEST=DIR`), so
 * scripts/golden.mjs can replay it against a frozen build and a candidate.
 * Installed by tests/golden/preload.ts only when that variable is set; reads files and appends one JSON
 * line per call to DIR/<pid>.jsonl. It never changes the call and never
 * throws: a call it cannot record faithfully is skipped, with the reason.
 *
 * Besides the inputs it records what the test observed (exit code, stdout,
 * stderr, meta and the files the replay will hold afterwards, normalized and
 * hashed exactly as scripts/golden-replay.mjs does), so `golden.mjs record`
 * can refuse a case whose replay is not the scenario the test saw (an input
 * file the harvest did not capture, final review C1).
 */
import { createHash } from "node:crypto";
import { appendFileSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ledgerIdentityDigest } from "../../src/body-manifest.js";
import { __setTestHook, type TestHook } from "../../src/io.js";
// @ts-ignore: a plain .mjs build script without declarations (tsc -p tsconfig.test.json needs this; the editor config does not)
import { applyToken, extractToken, maskedFiles, maskRandom, normalizeIdentityTokens } from "../../scripts/golden-normalize.mjs";
// @ts-ignore: as above
import { PINNED_DATE } from "../../scripts/golden-replay.mjs";

/** The installed in-process test hook. src/io.ts exports no getter: setting returns the previous hook. */
export function currentTestHook(): TestHook | undefined {
  const hook = __setTestHook(undefined);
  __setTestHook(hook);
  return hook;
}

const MAX_FILE = 2 * 1024 * 1024;
/** Round 73 (spec §4.3): what one case may capture in all. */
const MAX_CASE = 8 * 1024 * 1024;
/**
 * Round 73 (spec §13 I5): the flags that name a manifest. The manifest's
 * items name files relative to it (or by absolute path), which the call
 * reads without naming them in argv: every regular non-hidden file of the
 * manifest's directory is captured.
 */
const MANIFEST_FLAGS = ["--from-manifest", "--criteria-manifest"];
const KEPT_ENV = ["ISSUEMD_TEST_DATE", "ISSUEMD_TEST_HOOKS", "ISSUEMD_ARCHIVE_INDEX", "ISSUEMD_METADATA", "ISSUEMD_TEST_PLATFORM"];
const UNREPLAYABLE_ENV = ["ISSUEMD_TEST_FAULT", "ISSUEMD_TEST_HOLD", "ISSUEMD_TEST_LOCK_AGE_MS", "ISSUEMD_TMP", "ISSUEMD_TEST_TRACE_IMPORTS"];

type Skip = { skip: string };

/**
 * Round 74 (spec §6, §10 B1): a call the test gave no date runs with the
 * date the replay pins (scripts/golden-replay.mjs), and its case records it,
 * so a harvest on any day makes the same case. Only for this call, and never
 * when the test chose a date or turned the hooks off, or set a variable the
 * replay cannot reproduce (the call is skipped then anyway). Returns what
 * puts the environment back; calls that overlap share one pin, which the
 * last of them to end takes away.
 */
let pins = 0;
let hooksBefore: string | undefined;
let dateBefore: string | undefined;
/** Whether this pin set an in-process hook aside (it may have been `undefined`). */
let held = false;
let aside: TestHook | undefined;
function pinDate(): () => void {
  const date = process.env.ISSUEMD_TEST_DATE;
  const hooks = process.env.ISSUEMD_TEST_HOOKS;
  const ours = pins > 0 && date === PINNED_DATE && hooks === "1";
  if (!ours) {
    if (date !== undefined || (hooks !== undefined && hooks !== "1")) return () => undefined;
    if (UNREPLAYABLE_ENV.some((key) => process.env[key] != null && process.env[key] !== "")) return () => undefined;
    // An in-process test hook (io.ts __setTestHook) is inert while the hooks
    // are off: turning them on for the date must not make it fire, so it is
    // set aside for the call.
    if (hooks === undefined) {
      aside = __setTestHook(undefined);
      held = true;
    }
    hooksBefore = hooks;
    dateBefore = date;
    pins = 0;
    process.env.ISSUEMD_TEST_DATE = PINNED_DATE;
    process.env.ISSUEMD_TEST_HOOKS = "1";
  }
  pins++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    // Overlapping calls share the pin: the first to end must not put anything
    // back while another call is still pinned (round 75, Task 10).
    if (--pins > 0) return;
    if (held) {
      // Put it back unless the test installed another meanwhile.
      const current = __setTestHook(aside);
      if (current !== undefined) __setTestHook(current);
      held = false;
      aside = undefined;
    }
    // Only undo what is still ours: a test that sets its own date (or turns
    // the hooks off) during the call owns the environment now, and taking the
    // hooks away would leave its own date inert (round 75, Task 10).
    const stillOurs = process.env.ISSUEMD_TEST_DATE === PINNED_DATE && process.env.ISSUEMD_TEST_HOOKS === "1";
    if (stillOurs) {
      if (dateBefore === undefined) delete process.env.ISSUEMD_TEST_DATE;
      else process.env.ISSUEMD_TEST_DATE = dateBefore;
      if (hooksBefore === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
      else process.env.ISSUEMD_TEST_HOOKS = hooksBefore;
    }
  };
}

/**
 * Round 73: apply tokens bind the ledger's path, which is a fresh temporary
 * directory on every run, so their bytes differ between harvests. The case id
 * masks them (scripts/golden-lib.mjs); what stays is whether this test
 * printed the token before (a preview's token, `issued`) or not (one the test
 * made up or edited, or another test printed, `foreign`), so the two never
 * share an id. tests/golden/preload.ts clears the set before every test.
 */
const printed = new Set<string>();

/**
 * Round 73 (spec §4.4, §13 I1): this test's calls so far, for session
 * replay. A token apply binds to the latest call that printed its token when
 * that call is a preview (`--dry-run`, no token of its own) of the same test
 * file, cwd and environment, and the token is the only one of its shape that
 * preview printed (scripts/golden-normalize.mjs extractToken, which the
 * replay uses on the rerun preview).
 */
type Call = { argv: string[]; cwd: string; named: string[]; dirs: string[]; full: string[]; env: string; file: string | undefined; outputs: string[]; producer: boolean; state: string };
const calls: Call[] = [];

/** Forget the tokens printed and the calls made so far (a new test starts). */
export function harvestNextTest(): void {
  printed.clear();
  calls.length = 0;
}
const hasToken = (argv: readonly string[]) => argv.some((token) => TOKEN_FLAGS.some((flag) => token === flag || token.startsWith(`${flag}=`)));
const keptEnv = () => JSON.stringify(KEPT_ENV.map((key) => process.env[key] ?? null));
const testFile = (stack: string | undefined) => {
  const outer = testFrames(stack).at(-1);
  return outer?.slice(0, outer.lastIndexOf(":"));
};

/** The directories of the manifests `argv` names (MANIFEST_FLAGS). */
function manifestDirs(argv: readonly string[], cwd: string): string[] {
  const found = new Set<string>();
  argv.forEach((token, index) => {
    for (const flag of MANIFEST_FLAGS) {
      const value = token === flag ? argv[index + 1] : token.startsWith(`${flag}=`) ? token.slice(flag.length + 1) : undefined;
      if (value) found.add(dirname(resolve(cwd, value)));
    }
  });
  return [...found];
}

/**
 * The inputs a preview read, as content digests: the files it names and the
 * archives in its directories (Task 4 review I1), and (Task 5) every file of
 * its manifests' directories. A token apply binds to the
 * preview only when they are what they were when the preview ran: rerun on
 * changed inputs, the preview would print a fresh token, and the replay
 * would check a weaker property than the test's stale token did.
 */
function stateOf(named: readonly string[], dirs: readonly string[], full: readonly string[] = []): string {
  const digest = (path: string) => {
    try {
      const info = lstatSync(path);
      return info.isFile() ? sha(readFileSync(path)) : info.isDirectory() ? "dir" : "other";
    } catch {
      return "absent";
    }
  };
  const state: [string, string][] = named.map((path) => [path, digest(path)]);
  for (const dir of dirs) {
    try {
      for (const name of readdirSync(dir).sort()) {
        if (name.endsWith(".archive.md") || (full.includes(dir) && !name.startsWith("."))) state.push([join(dir, name), digest(join(dir, name))]);
      }
    } catch {
      state.push([dir, "absent"]);
    }
  }
  return JSON.stringify(state.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

/** The preview a token apply reruns first, or undefined. */
function producerOf(argv: readonly string[], stack: string | undefined): { flag: string; call: Call } | undefined {
  const at = applyToken(argv) as { flag: string; value: string } | undefined;
  if (!at) return undefined;
  const call = [...calls].reverse().find((candidate) => candidate.outputs.some((text) => text.includes(at.value)));
  if (!call?.producer || call.cwd !== process.cwd() || call.env !== keptEnv() || call.file !== testFile(stack)) return undefined;
  if (stateOf(call.named, call.dirs, call.full) !== call.state) return undefined;
  return extractToken(call.outputs, at.flag, at.value) === at.value ? { flag: at.flag, call } : undefined;
}
const TOKEN_FLAGS = ["--if-plan", "--if-unchanged"];
const TOKEN_TEXT = /[A-Za-z0-9:_-]{16,}/g;

function tokenOrigins(argv: string[]): string[] {
  const origins: string[] = [];
  argv.forEach((token, index) => {
    const flag = TOKEN_FLAGS.find((name) => token === name || token.startsWith(`${name}=`));
    if (!flag) return;
    const value = token === flag ? argv[index + 1] : token.slice(flag.length + 1);
    if (value !== undefined) origins.push(printed.has(value) ? "issued" : "foreign");
  });
  return origins;
}

function rememberTokens(result: { stdout: string; stderr: string; meta?: unknown }): string[] {
  let meta = "";
  try {
    meta = result.meta === undefined ? "" : JSON.stringify(result.meta);
  } catch {
    // Unserializable meta prints no token.
  }
  for (const text of [result.stdout, result.stderr, meta]) for (const match of text.matchAll(TOKEN_TEXT)) printed.add(match[0]);
  return [result.stdout, result.stderr, meta];
}

/** The `file:line` of every test-file frame, innermost first. */
function testFrames(stack: string | undefined): string[] {
  const frames: string[] = [];
  for (const match of (stack ?? "").matchAll(/([^\s()]+\.test\.ts):(\d+):\d+/g)) frames.push(`${match[1]}:${match[2]}`);
  return frames;
}

/**
 * Capture `dir`: the files the call names and the archives, or, in a
 * manifest's directory (`full`), every regular non-hidden file.
 */
function captureDir(dir: string, named: Set<string>, files: Record<string, string>, dropped: string[], full: boolean): Skip | undefined {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const info = lstatSync(path);
    // An index sidecar carries dev/ino/mtime: the replay runs without it (an
    // index never changes output), and the case says so, so its test is not
    // retired on it.
    if (name.endsWith(".idx")) {
      dropped.push(name);
      continue;
    }
    // Writer locks (`.<name>.issuemd-lock`, `.reclaim`) and any other hidden
    // file the call did not name are state the replay would not have.
    if (name.startsWith(".") && !named.has(path)) return { skip: "hidden-file" };
    if (!named.has(path) && !name.endsWith(".archive.md")) {
      // An unnamed link or directory beside a manifest is not captured: an
      // item that names it fails in the replay, which is then unfaithful.
      if (!full || !info.isFile()) continue;
    }
    if (info.isSymbolicLink()) return { skip: "symlink" };
    if (!info.isFile()) continue;
    if ((info.mode & 0o777) !== 0o644 && (info.mode & 0o777) !== 0o755) return { skip: "mode" };
    if (info.size > MAX_FILE) return { skip: "large" };
    files[path] = readFileSync(path).toString("base64");
  }
  return undefined;
}

function record(argv: string[], stack: string | undefined, from?: { flag: string; call: Call }): [object, string[]] | [Skip] {
  for (const key of UNREPLAYABLE_ENV) if (process.env[key] != null && process.env[key] !== "") return [{ skip: `env:${key}` }];
  if (argv.includes("-")) return [{ skip: "stdin" }];
  const cwd = process.cwd();
  const named = new Set<string>();
  const dirs = new Set<string>();
  const identities: Record<string, string> = {};
  // Round 73 (spec §13 I5): a path the call spells relative to its cwd.
  let relative = false;
  for (const token of argv) {
    if (token.startsWith("-") && !token.includes("/")) continue;
    const value = token.includes("=") && token.startsWith("--") ? token.slice(token.indexOf("=") + 1) : token;
    const path = resolve(cwd, value);
    try {
      const info = lstatSync(path);
      if (!isAbsolute(value)) relative = true;
      if (info.isSymbolicLink()) return [{ skip: "symlink" }];
      if (info.isDirectory()) {
        dirs.add(path);
        continue;
      }
      named.add(path);
      dirs.add(dirname(path));
      identities[path] = ledgerIdentityDigest(path);
    } catch {
      // A path that does not exist yet (a --to target, a new ledger) still
      // needs its directory.
      if (value.includes("/") || /\.md$/.test(value)) {
        if (!isAbsolute(value)) relative = true;
        try {
          if (statSync(dirname(path)).isDirectory()) dirs.add(dirname(path));
        } catch {
          return [{ skip: "missing-parent" }];
        }
      }
    }
  }
  const own = [...named];
  // A session replay reruns the preview in this case's sandbox: its
  // directories and the files it names (as they are now) are captured too.
  if (from) {
    for (const path of from.call.named) {
      try {
        const info = lstatSync(path);
        if (info.isSymbolicLink()) return [{ skip: "symlink" }];
        if (!info.isFile() || named.has(path)) continue;
        named.add(path);
        dirs.add(dirname(path));
        identities[path] = ledgerIdentityDigest(path);
      } catch {
        // Gone since the preview: the rerun runs without it.
      }
    }
    for (const path of from.call.dirs) {
      try {
        if (statSync(path).isDirectory()) dirs.add(path);
      } catch {
        // Gone since the preview.
      }
    }
  }
  const full = new Set(manifestDirs(argv, cwd));
  if (from) for (const dir of manifestDirs(from.call.argv, from.call.cwd)) full.add(dir);
  for (const dir of full) {
    try {
      if (statSync(dir).isDirectory()) dirs.add(dir);
    } catch {
      // A manifest that does not exist: the call reports it.
    }
  }
  // Round 73 (spec §13 I5): a relative path replays from the cwd's place in
  // the sandbox, so the cwd must lie in a captured directory.
  const inside = [...dirs].some((dir) => cwd === dir || cwd.startsWith(`${dir}/`));
  if (relative && !inside) return [{ skip: "cwd-outside" }];
  const files: Record<string, string> = {};
  const dropped: string[] = [];
  for (const dir of dirs) {
    const skipped = captureDir(dir, named, files, dropped, full.has(dir));
    if (skipped) return [skipped];
  }
  if (Object.values(files).reduce((sum, base64) => sum + Buffer.byteLength(base64, "base64"), 0) > MAX_CASE) return [{ skip: "case-large" }];
  // The real path of each directory that has another one: the replay
  // templates both spellings inside captured text (scripts/golden-lib.mjs).
  const reals: Record<string, string> = {};
  for (const dir of dirs) {
    const real = realpathSync(dir);
    if (real !== dir) reals[dir] = real;
  }
  const env: Record<string, string> = {};
  for (const key of KEPT_ENV) if (process.env[key] != null) env[key] = process.env[key]!;
  const tokens = tokenOrigins(argv);
  const tokenFrom = from && { flag: from.flag, producer: { argv: from.call.argv, cwd: from.call.cwd, named: from.call.named } };
  // Round 74: an active in-process test hook may change what the call does,
  // and the replay runs without it. The case is its own (`testHook` is part
  // of its id), so it never shares an id with the plain call; record's
  // faithfulness check says whether the hook changed anything.
  const testHook = !!currentTestHook() && process.env.ISSUEMD_TEST_HOOKS === "1";
  return [{ argv, cwd, dirs: [...dirs], files, identities, env, ...(testHook ? { testHook: true } : {}), frames: testFrames(stack), ...(relative ? { relative: true } : {}), ...(Object.keys(reals).length ? { reals } : {}), ...(tokens.length ? { tokens } : {}), ...(dropped.length ? { idxDropped: true } : {}), ...(tokenFrom ? { tokenFrom } : {}) }, own];
}

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
// The repository root when the tests run from source: `--version` prints
// <root>/src, which the worker prints as $BUILD/src.
const sourceRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

type Entry = { argv: string[]; dirs: string[]; files: Record<string, string>; identities: Record<string, string> } & Record<string, unknown>;

/** What the worker's replay reports, computed from the test's own call. */
function observe(entry: Entry, before: Map<string, Set<string>>, result: { code: number; stdout: string; stderr: string; meta?: unknown }) {
  const dirs = [...entry.dirs].sort((a, b) => b.length - a.length);
  const forms: [string, string][] = [];
  dirs.forEach((dir, index) => {
    for (const form of new Set([realpathSync(dir), dir])) forms.push([form, `$CASE/d${index}`]);
  });
  forms.sort((a, b) => b[0].length - a[0].length);
  const digests = Object.values(entry.identities);
  const normalize = (text: string): string => {
    let out = text;
    for (const [form, template] of forms) out = out.replaceAll(form, template);
    out = out.replaceAll(sourceRoot, "$BUILD");
    digests.forEach((digest, index) => { out = out.replaceAll(digest, `<ID:${index}>`); });
    // Round 73 (spec §13 B2): what scripts/golden-replay.mjs rewrites too.
    return normalizeIdentityTokens(out, entry.argv);
  };
  const digest = (text: string | null) => text === null ? null : sha(Buffer.from(text, "utf8"));
  const written: [string, Buffer | "index"][] = [];
  dirs.forEach((dir, index) => {
    const kept = before.get(dir) ?? new Set<string>();
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      // The replay holds the captured files and whatever this call created.
      if (!(path in entry.files) && kept.has(name)) continue;
      if (!lstatSync(path).isFile()) continue;
      written.push([`d${index}/${name}`, name.endsWith(".idx") ? "index" : readFileSync(path)]);
    }
  });
  const meta = result.meta === undefined ? null : JSON.stringify(result.meta);
  const view = (normalize: (text: string) => string) => {
    const files: Record<string, string> = {};
    for (const [rel, bytes] of written) {
      if (bytes === "index") {
        files[rel] = "index";
        continue;
      }
      const text = bytes.toString("utf8");
      files[rel] = Buffer.from(text, "utf8").equals(bytes) ? sha(Buffer.from(normalize(text), "utf8")) : sha(bytes);
    }
    const sorted: Record<string, string> = {};
    for (const key of Object.keys(files).sort()) sorted[key] = files[key]!;
    return { code: result.code, stdout: digest(normalize(result.stdout)), stderr: digest(normalize(result.stderr)), meta: digest(meta === null ? null : normalize(meta)), files: sorted };
  };
  const observed = view(normalize);
  // A test that makes its names random (a volatile case) is compared with
  // them masked, the same way the worker masks its replay (golden-lib sameMasked).
  const masked = view((text) => maskRandom(normalize(text)) as string);
  masked.files = maskedFiles(masked.files) as Record<string, string>;
  return JSON.stringify(masked) === JSON.stringify(observed) ? observed : { ...observed, masked };
}

type Result = { code: number; stdout: string; stderr: string; meta?: unknown };

/**
 * Test seam (round 75, Task 10): `recordCall` in practice turns every failure
 * into a skip, so its catching path has no natural trigger. A test replaces
 * it to prove `harvestStart` still releases the date pin when recording
 * throws. Returns the previous override.
 */
let recordOverride: typeof recordCall | undefined;
export function __setRecordCallForTest(fn: typeof recordCall | undefined): typeof recordCall | undefined {
  const previous = recordOverride;
  recordOverride = fn;
  return previous;
}

/**
 * Record a call's inputs before it runs; the returned function records what
 * the call returned, or, called without a result (the call threw), only
 * puts back the environment pinDate changed. Every failure becomes a skip;
 * nothing ever throws.
 */
export function harvestStart(argv: readonly string[], stack: string | undefined): (result?: Result) => void {
  if (!process.env.ISSUEMD_GOLDEN_HARVEST) return () => undefined;
  let restore: () => void = () => undefined;
  try {
    restore = pinDate();
  } catch {
    // Unpinned: recorded with whatever date it has.
  }
  let finish: (result: Result) => void;
  try {
    finish = (recordOverride ?? recordCall)(argv, stack);
  } catch {
    // A recording failure must not leave the date pinned for the rest of the
    // test run (round 75, Task 10).
    restore();
    return () => undefined;
  }
  return (result) => {
    try {
      if (result) finish(result);
    } finally {
      restore();
    }
  };
}

function recordCall(argv: readonly string[], stack: string | undefined): (result: Result) => void {
  const dir = process.env.ISSUEMD_GOLDEN_HARVEST;
  const write = (entry: object) => {
    try {
      appendFileSync(join(dir!, `${process.pid}.jsonl`), JSON.stringify(entry) + "\n");
    } catch {
      // The harvest is best effort; the test run must not notice it.
    }
  };
  if (!dir) return () => undefined;
  let entry: object;
  let named: string[] = [];
  let state = "";
  try {
    const from = producerOf(argv, stack);
    let recorded = record([...argv], stack, from);
    // What the preview adds must never cost the call its case: unbound, it
    // is recorded as before.
    if (from && "skip" in recorded[0]) recorded = record([...argv], stack);
    entry = recorded[0];
    named = recorded[1] ?? [];
    // The preview's inputs before it runs (stateOf).
    if (!("skip" in entry) && argv.includes("--dry-run")) state = stateOf(named, (entry as Entry).dirs, manifestDirs(argv, process.cwd()));
  } catch (error) {
    entry = { skip: `error:${(error as Error).message.slice(0, 80)}` };
  }
  const remember = (result: { stdout: string; stderr: string; meta?: unknown }) => {
    try {
      const outputs = rememberTokens(result);
      const kept = "skip" in entry ? undefined : entry as Entry;
      calls.push({
        argv: [...argv], cwd: (kept?.cwd as string | undefined) ?? process.cwd(), named, dirs: kept?.dirs ?? [], full: manifestDirs(argv, process.cwd()), env: keptEnv(), file: testFile(stack), outputs,
        producer: !!kept && argv.includes("--dry-run") && !hasToken(argv), state,
      });
    } catch {
      // Best effort, like the rest of the harvest.
    }
  };
  if ("skip" in entry) {
    write({ ...entry, argv, frames: testFrames(stack) });
    return remember;
  }
  const kept = entry as Entry;
  const before = new Map<string, Set<string>>();
  try {
    for (const path of kept.dirs) before.set(path, new Set(readdirSync(path)));
  } catch {
    write({ skip: "unlistable", argv, frames: testFrames(stack) });
    return remember;
  }
  return (result) => {
    let observed: unknown;
    try {
      observed = observe(kept, before, result);
    } catch {
      observed = undefined;
    }
    write({ ...kept, ...(observed ? { observed } : {}) });
    remember(result);
  };
}
