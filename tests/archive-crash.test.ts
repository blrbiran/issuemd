/**
 * Round 36 T10 (spec §4 failure table, §13): kill a real child process with
 * SIGKILL at each stage of an archive write, check what it left on disk, clear
 * the lock the way a user would, run the same command again, and require the
 * exact bytes of a run that was never interrupted — with exactly one frame.
 */
import { afterAll, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { built } from "./built.js";

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const bin = built((manifest.bin.issuemd as string).replace(/^dist\//, ""));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
const root = mkdtempSync(join(tmpdir(), "issuemd-archive-crash-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const DATE = "2026-12-01";
// The batch-1 hook reports the lock's age (not the threshold): pretend it is
// two minutes old so `unlock --confirm` accepts a lock whose owner was killed.
const LOCK_AGE = { ISSUEMD_TEST_LOCK_AGE_MS: "120000" };
const hooks = { ISSUEMD_TEST_HOOKS: "1", ISSUEMD_TEST_DATE: DATE };
type Run = { status: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string };
function cli(dir: string, args: string[], env: Record<string, string> = {}): Run {
  const result = spawnSync("node", [bin, ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, ...hooks, ...env } });
  return { status: result.status, signal: result.signal, stdout: result.stdout, stderr: result.stderr };
}
function cliAsync(dir: string, args: string[], env: Record<string, string> = {}): Promise<Run> {
  return new Promise((resolve) => {
    const child = spawn("node", [bin, ...args], { cwd: dir, env: { ...process.env, ...hooks, ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("close", (status, signal) => resolve({ status, signal, stdout, stderr }));
  });
}

let seq = 0;
/** A directory holding `x.md` (and optionally `x.archive.md`) copied from a template directory. */
function workspace(from?: string): string {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  if (!from) {
    writeFileSync(join(dir, "x.md"), canonical);
    return dir;
  }
  for (const name of ["x.md", "x.archive.md"]) {
    if (existsSync(join(from, name))) copyFileSync(join(from, name), join(dir, name));
  }
  return dir;
}
const bytes = (path: string) => existsSync(path) ? readFileSync(path, "utf8") : null;
const tmps = (dir: string) => readdirSync(dir).filter((name) => /^\.issuemd-.*\.tmp$/.test(name));
const lockOf = (dir: string) => join(dir, ".x.md.issuemd-lock");
function state(dir: string) {
  const archive = join(dir, "x.archive.md");
  return {
    ledger: bytes(join(dir, "x.md")),
    archive: bytes(archive),
    nlink: existsSync(archive) ? statSync(archive).nlink : 0,
    tmps: tmps(dir).length,
    lock: existsSync(lockOf(dir)),
  };
}
const frameCount = (text: string | null, key: string) => (text?.match(new RegExp(`issuemd:archive:v1 kind=body key=${key} `, "g")) ?? []).length;

// ---- fixtures ------------------------------------------------------------

/** Fixture setup runs at module level, outside any test: fail loudly instead of expect(). */
function must(result: Run, what: string): void {
  if (result.status !== 0) throw new Error(`fixture setup failed (${what}): ${result.status} ${result.signal ?? ""} ${result.stderr}`);
}

/** no archive: plain canonical ledger. */
const none = workspace();
/** existing archive: #3 already backed up, so closing #2 appends. */
const existing = workspace();
must(cli(existing, ["close", "x.md", "3"]), "back up #3");
/** frame present: #2's frame is already in the archive file, the ledger still has #2 open. */
const present = workspace();
{
  const scratch = workspace();
  must(cli(scratch, ["close", "x.md", "2", "--criteria-from-body"]), "back up #2");
  copyFileSync(join(scratch, "x.archive.md"), join(present, "x.archive.md"));
}
const fixtures = { none, existing, present } as const;

const CLOSE = ["close", "x.md", "2", "--criteria-from-body"];
/** The bytes an uninterrupted run produces from each fixture. */
function reference(fixture: string, args = CLOSE) {
  const dir = workspace(fixture);
  must(cli(dir, args), `reference ${args.join(" ")}`);
  return state(dir);
}
const references = Object.fromEntries(Object.entries(fixtures).map(([name, dir]) => [name, reference(dir)])) as Record<keyof typeof fixtures, ReturnType<typeof state>>;

type Expect = { ledger: "before" | "after"; archive: "absent" | "before" | "after"; tmps: number; nlink?: number };
const matrix: [keyof typeof fixtures, string, Expect][] = [
  // create: tmp → fsync → link → unlink → dir fsync
  ["none", "tmp-written", { ledger: "before", archive: "absent", tmps: 1 }],
  ["none", "tmp-fsynced", { ledger: "before", archive: "absent", tmps: 1 }],
  ["none", "linked", { ledger: "before", archive: "after", tmps: 1, nlink: 2 }],
  ["none", "tmp-unlinked", { ledger: "before", archive: "after", tmps: 0, nlink: 1 }],
  ["none", "archive-dir-fsynced", { ledger: "before", archive: "after", tmps: 0, nlink: 1 }],
  ["none", "verified", { ledger: "before", archive: "after", tmps: 0, nlink: 1 }],
  ["none", "ledger-renamed", { ledger: "after", archive: "after", tmps: 0, nlink: 1 }],
  // append: whole-file replace of the archive
  ["existing", "buffer-before-rename", { ledger: "before", archive: "before", tmps: 1, nlink: 1 }],
  ["existing", "archive-renamed", { ledger: "before", archive: "after", tmps: 0, nlink: 1 }],
  ["existing", "archive-dir-fsynced", { ledger: "before", archive: "after", tmps: 0, nlink: 1 }],
  ["existing", "verified", { ledger: "before", archive: "after", tmps: 0, nlink: 1 }],
  ["existing", "ledger-renamed", { ledger: "after", archive: "after", tmps: 0, nlink: 1 }],
  // reuse: the frame is already there; killed before the ledger rename
  ["present", "fsync-file", { ledger: "before", archive: "after", tmps: 0, nlink: 1 }],
  ["present", "archive-dir-fsynced", { ledger: "before", archive: "after", tmps: 0, nlink: 1 }],
  ["present", "verified", { ledger: "before", archive: "after", tmps: 0, nlink: 1 }],
  ["present", "ledger-renamed", { ledger: "after", archive: "after", tmps: 0, nlink: 1 }],
];

for (const [fixture, stage, expected] of matrix) {
  test(`close killed at ${stage} (${fixture}): state, unlock, retry, same bytes as an uninterrupted run`, () => {
    const source = fixtures[fixture];
    const dir = workspace(source);
    const before = state(dir);
    const after = references[fixture];
    const killed = cli(dir, CLOSE, { ISSUEMD_TEST_FAULT: stage });
    expect(killed.signal).toBe("SIGKILL");

    const crashed = state(dir);
    expect(crashed.ledger).toBe(expected.ledger === "after" ? after.ledger : before.ledger);
    expect(crashed.archive).toBe(expected.archive === "absent" ? null : expected.archive === "after" ? after.archive : before.archive);
    expect(crashed.tmps).toBe(expected.tmps);
    if (expected.nlink !== undefined) expect(crashed.nlink).toBe(expected.nlink);
    expect(crashed.lock).toBe(true); // every stage runs under the ledger lock

    const unlock = cli(dir, ["unlock", "x.md", "--confirm"], LOCK_AGE);
    expect({ code: unlock.status, stderr: unlock.stderr }).toMatchObject({ code: 0 });
    // After the ledger rename the row is already closed. A plain close is the
    // documented no-op there; the exact command with --criteria-from-body is
    // not (see the test.failing below).
    const retry = cli(dir, stage === "ledger-renamed" ? ["close", "x.md", "2"] : CLOSE);
    expect({ code: retry.status, stderr: retry.stderr }).toMatchObject({ code: 0 });
    if (stage === "ledger-renamed") expect(retry.stdout).toBe("(no changes)\n");

    const final = state(dir);
    expect(final.ledger).toBe(after.ledger);
    expect(final.archive).toBe(after.archive);
    expect(frameCount(final.archive, "2")).toBe(1);
    expect(final.nlink).toBe(1);
    expect(final.lock).toBe(false);
    // A tmp written before the kill is a harmless leftover (spec §4); nothing else is.
    expect(final.tmps).toBe(expected.archive === "absent" || stage === "buffer-before-rename" ? 1 : 0);
  });
}

// Spec §4 B2 / S9 promise: "resuming is re-running the same command". After a
// kill at ledger-renamed, re-running `close FILE 2 --criteria-from-body`
// exits 2 ("#2 is already closed"): cmdClose's sameState no-op excludes
// --criteria-from-body (and --no-criteria / --keep-body). Reported, not fixed
// here; flip to test() once the closed-row retry accepts those flags.
test.failing("re-running the exact close command after a kill at ledger-renamed exits 0", () => {
  const dir = workspace(none);
  expect(cli(dir, CLOSE, { ISSUEMD_TEST_FAULT: "ledger-renamed" }).signal).toBe("SIGKILL");
  expect(cli(dir, ["unlock", "x.md", "--confirm"], LOCK_AGE).status).toBe(0);
  expect(cli(dir, CLOSE).status).toBe(0);
});

// ---- prune --to-archive ----------------------------------------------------

/** #2 closed with --keep-body; `withArchive` also backs #3 up first, so the move appends. */
function keptFixture(withArchive: boolean): string {
  const dir = workspace();
  if (withArchive) expect(cli(dir, ["close", "x.md", "3"]).status).toBe(0);
  expect(cli(dir, ["close", "x.md", "2", "--criteria-from-body", "--keep-body"]).status).toBe(0);
  return dir;
}
const pruneArgs = (dir: string) => {
  const preview = cli(dir, ["prune", "x.md", "2", "--to-archive", "--dry-run"]);
  expect(preview.status).toBe(0);
  return ["prune", "x.md", "2", "--to-archive", "--confirm", "--if-unchanged", /snapshot: ([0-9a-f]{16})/.exec(preview.stderr)![1]!];
};

for (const [stage, withArchive] of [["linked", false], ["archive-renamed", true], ["ledger-renamed", false]] as const) {
  test(`prune --to-archive killed at ${stage}: unlock, retry, same bytes`, () => {
    const fixture = keptFixture(withArchive);
    const args = pruneArgs(fixture);
    const clean = workspace(fixture);
    expect(cli(clean, args).status).toBe(0);
    const after = state(clean);

    const dir = workspace(fixture);
    expect(cli(dir, args, { ISSUEMD_TEST_FAULT: stage }).signal).toBe("SIGKILL");
    expect(state(dir).lock).toBe(true);
    expect(cli(dir, ["unlock", "x.md", "--confirm"], LOCK_AGE).status).toBe(0);
    const retry = cli(dir, args);
    if (stage === "ledger-renamed") {
      // The ledger already holds the result, so the reviewed snapshot no
      // longer matches: the confirm gate refuses (4) and a fresh preview
      // shows nothing left to do.
      expect(retry.status).toBe(4);
      const preview = cli(dir, ["prune", "x.md", "2", "--to-archive", "--dry-run"]);
      expect({ code: preview.status, stdout: preview.stdout }).toEqual({ code: 0, stdout: "(no changes)\n" });
    } else {
      expect({ code: retry.status, stderr: retry.stderr }).toMatchObject({ code: 0 });
    }
    const final = state(dir);
    expect(final.ledger).toBe(after.ledger);
    expect(final.archive).toBe(after.archive);
    expect(frameCount(final.archive, "2")).toBe(1);
    expect(final.nlink).toBe(1);
    expect(final.tmps).toBe(0);
  });
}

// ---- concurrency -----------------------------------------------------------

const archiveWarnings = (dir: string) => {
  const json = JSON.parse(cli(dir, ["check", "x.md", "--json"]).stdout);
  return json.warnings.filter(({ code }: { code: string }) => code === "W277" || code === "W278");
};

test("two closes of different ids overlap: {0,4} or {0,0}; after a retry, two frames and two pointers", async () => {
  const dir = workspace();
  // Each holds the lock for a while, so the other has read the old ledger
  // before it gets the lock and must see the bytes change under it.
  const hold = { ISSUEMD_TEST_HOLD: "ledger-locked:700" };
  const results = await Promise.all([cliAsync(dir, ["close", "x.md", "2"], hold), cliAsync(dir, ["close", "x.md", "3"], hold)]);
  const codes = results.map(({ status }) => status).sort();
  expect([[0, 0], [0, 4]]).toContainEqual(codes);
  for (const [index, result] of results.entries()) {
    if (result.status === 4) expect(cli(dir, ["close", "x.md", index === 0 ? "2" : "3"]).status).toBe(0);
  }
  const final = state(dir);
  expect(frameCount(final.archive, "2")).toBe(1);
  expect(frameCount(final.archive, "3")).toBe(1);
  expect(final.ledger!.match(/<!-- issuemd:archived kind=body key=[23] /g)).toHaveLength(2);
  expect(archiveWarnings(dir)).toEqual([]);
  expect(final.lock).toBe(false);
});

test("two closes of the same id: one lands, the other ends in (no changes) after a retry", async () => {
  const dir = workspace();
  const hold = { ISSUEMD_TEST_HOLD: "ledger-locked:700" };
  const results = await Promise.all([cliAsync(dir, ["close", "x.md", "2"], hold), cliAsync(dir, ["close", "x.md", "2"], hold)]);
  const codes = results.map(({ status }) => status).sort();
  expect([[0, 0], [0, 4]]).toContainEqual(codes);
  const retry = cli(dir, ["close", "x.md", "2"]);
  expect({ code: retry.status, stdout: retry.stdout }).toEqual({ code: 0, stdout: "(no changes)\n" });
  expect(frameCount(state(dir).archive, "2")).toBe(1);
  expect(archiveWarnings(dir)).toEqual([]);
});

// ---- cross-day retry -------------------------------------------------------

test("a frame written on another day is reused: the date is not part of its identity", () => {
  const dir = workspace(present);
  const archive = join(dir, "x.archive.md");
  writeFileSync(archive, readFileSync(archive, "utf8").replace(`date=${DATE}`, "date=2020-01-01"));
  const before = readFileSync(archive, "utf8");
  const result = cli(dir, [...CLOSE, "--json"]);
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout).archive).toMatchObject({ appended: false, created: false });
  expect(readFileSync(archive, "utf8")).toBe(before);
  expect(frameCount(before, "2")).toBe(1);
  // The ledger matches an uninterrupted same-day run byte for byte.
  expect(bytes(join(dir, "x.md"))).toBe(references.present.ledger);
});
