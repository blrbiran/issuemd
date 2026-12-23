/**
 * Round 36 T10 (spec §4 failure table, §13): kill a real child process with
 * SIGKILL at each stage of an archive write, check what it left on disk, clear
 * the lock the way a user would, run the same command again, and require the
 * exact bytes of a run that was never interrupted — with exactly one frame.
 */
import { expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { built } from "../built.js";
import { archiveWrites, canonical, tempDir, printedToken } from "../kit.js";

const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
const bin = built((manifest.bin.issuemd as string).replace(/^dist\//, ""));
const root = tempDir("issuemd-archive-crash-");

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
  if (!archiveWrites) return; // every test below is skipped: the setup itself is an archive write
  if (result.status !== 0) throw new Error(`fixture setup failed (${what}): ${result.status} ${result.signal ?? ""} ${result.stderr}`);
}

/** no archive: plain canonical ledger. */
const none = workspace();
/** existing archive: #3 already backed up, so closing #2 appends. */
const existing = workspace();
must(cli(existing, ["close", "x.md", "3"]), "back up #3");
/** frame present: #2's frame is already in the archive file, the ledger still has #2 open. */
const present = workspace();
if (archiveWrites) {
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
  test.skipIf(!archiveWrites)(`close killed at ${stage} (${fixture}): state, unlock, retry, same bytes as an uninterrupted run`, () => {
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
    // Resuming is re-running the exact command; after the ledger rename the
    // row is already closed, so it is the documented no-op.
    const retry = cli(dir, CLOSE);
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
  }, 30_000);
}

// Spec §4 B2 / S9: "resuming is re-running the same command". The closed-row
// no-op accepts --criteria-from-body (the default close) and an empty-cell
// --no-criteria, so the exact command finishes as (no changes).
test.skipIf(!archiveWrites)("re-running the exact close command after a kill at ledger-renamed exits 0", () => {
  const dir = workspace(none);
  expect(cli(dir, CLOSE, { ISSUEMD_TEST_FAULT: "ledger-renamed" }).signal).toBe("SIGKILL");
  expect(cli(dir, ["unlock", "x.md", "--confirm"], LOCK_AGE).status).toBe(0);
  const retry = cli(dir, CLOSE);
  expect(retry.status).toBe(0);
  expect(retry.stdout).toBe("(no changes)\n");
}, 30_000);

// ---- prune --to-archive ----------------------------------------------------

/**
 * #2 closed with --keep-body in the legacy form (no record, so no archive
 * yet: the move creates it); `withArchive` also backs #3 up first, so the
 * move appends.
 */
function keptFixture(withArchive: boolean): string {
  const dir = workspace();
  const legacy = { ISSUEMD_TEST_CLOSED_RECORDS: "off" };
  if (withArchive) expect(cli(dir, ["close", "x.md", "3"], legacy).status).toBe(0);
  expect(cli(dir, ["close", "x.md", "2", "--criteria-from-body", "--keep-body"], legacy).status).toBe(0);
  return dir;
}
const pruneArgs = (dir: string) => {
  const preview = cli(dir, ["prune", "x.md", "2", "--to-archive", "--dry-run"]);
  expect(preview.status).toBe(0);
  return ["prune", "x.md", "2", "--to-archive", "--confirm", "--if-unchanged", printedToken(preview.stderr)];
};

for (const [stage, withArchive] of [["linked", false], ["archive-renamed", true], ["ledger-renamed", false]] as const) {
  test.skipIf(!archiveWrites)(`prune --to-archive killed at ${stage}: unlock, retry, same bytes`, () => {
    const fixture = keptFixture(withArchive);
    const clean = workspace(fixture);
    expect(cli(clean, pruneArgs(clean)).status).toBe(0);
    const after = state(clean);

    const dir = workspace(fixture);
    const args = pruneArgs(dir);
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
  }, 30_000);
}

// ---- concurrency -----------------------------------------------------------

const archiveWarnings = (dir: string) => {
  const json = JSON.parse(cli(dir, ["check", "x.md", "--json"]).stdout);
  return json.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W277" || code === "W278");
};

test.skipIf(!archiveWrites)("two closes of different ids overlap: {0,4} or {0,0}; after a retry, two frames and two pointers", async () => {
  const dir = workspace();
  // Each holds the lock for a while, so the other has read the old ledger
  // before it gets the lock and must see the bytes change under it.
  const hold = { ISSUEMD_TEST_HOLD: "ledger-locked:700" };
  const results = await Promise.all([cliAsync(dir, ["close", "x.md", "2"], hold), cliAsync(dir, ["close", "x.md", "3"], hold)]);
  const codes = results.map(({ status }) => status ?? -1).sort();
  expect([[0, 0], [0, 4]]).toContainEqual(codes);
  for (const [index, result] of results.entries()) {
    if (result.status === 4) expect(cli(dir, ["close", "x.md", index === 0 ? "2" : "3"]).status).toBe(0);
  }
  const final = state(dir);
  expect(frameCount(final.archive, "2")).toBe(1);
  expect(frameCount(final.archive, "3")).toBe(1);
  // #385: each closed id carries one record pointer in its row.
  expect(final.ledger!.match(/<!-- issuemd:archived kind=record key=[23] /g)).toHaveLength(2);
  expect(archiveWarnings(dir)).toEqual([]);
  expect(final.lock).toBe(false);
}, 30_000);

test.skipIf(!archiveWrites)("two closes of the same id: one lands, the other ends in (no changes) after a retry", async () => {
  const dir = workspace();
  const hold = { ISSUEMD_TEST_HOLD: "ledger-locked:700" };
  const results = await Promise.all([cliAsync(dir, ["close", "x.md", "2"], hold), cliAsync(dir, ["close", "x.md", "2"], hold)]);
  const codes = results.map(({ status }) => status ?? -1).sort();
  expect([[0, 0], [0, 4]]).toContainEqual(codes);
  const retry = cli(dir, ["close", "x.md", "2"]);
  expect({ code: retry.status, stdout: retry.stdout }).toEqual({ code: 0, stdout: "(no changes)\n" });
  expect(frameCount(state(dir).archive, "2")).toBe(1);
  expect(archiveWarnings(dir)).toEqual([]);
}, 30_000);

// ---- cross-day retry -------------------------------------------------------

test.skipIf(!archiveWrites)("a frame written on another day is reused: the date is not part of its identity", () => {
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
}, 30_000);

// ---- round 37: multi-frame writes (spec §9, §12) ---------------------------
//
// One commit may publish several frames: `body --to-archive` moves each run of
// old rounds as its own frame, `--all-open` does so for every open id, and
// `compact` adds criteria and section frames to the same write. A kill after
// the archive holds every new frame but before the ledger is renamed must
// resolve, on a rerun of the same command, to the bytes of one clean run —
// each frame exactly once.

const FRAME_LINE = /^<!-- issuemd:archive:v1 kind=(\S+) key=(\S+) sha256=([0-9a-f]{64}) /gm;
const frameIds = (text: string | null) => [...(text ?? "").matchAll(FRAME_LINE)].map((match) => `${match[1]} ${match[2]} ${match[3]}`);

/** #2: two runs of old rounds (a stop label splits them) and a latest one; #3: two old rounds and a latest one. */
const ROUNDS2 = [
  "",
  "**第一轮复核（2026-11-01）**：仍可复现，见 #3。",
  "",
  "- 步骤 a",
  "",
  "**结论**：先改 CSS。",
  "",
  "**第二轮复核（2026-11-10）**：仍可复现，换了浏览器。",
  "",
  "**第三轮复核（2026-11-20）**：已修一半。",
];
const ROUNDS3 = [
  "",
  "**第一轮复核（2026-11-02）**：仍丢空行。",
  "",
  "**第二轮复核（2026-11-12）**：仍丢空行，换了样本。",
  "",
  "**第三轮复核（2026-11-22）**：只剩尾部空行。",
];
const CRITERIA2 = "**验收判据**：重启后保持上次宽度。\n";
const CRITERIA3 = "**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n";
const SECTION = ["第一段，提到 #4。", "", "### 2026-11-01", "", "- a"];
const compactable = canonical
  .replace(CRITERIA2, CRITERIA2 + ROUNDS2.join("\n") + "\n")
  .replace(CRITERIA3, CRITERIA3 + ROUNDS3.join("\n") + "\n")
  .replace("## 附录\n", `## 复核记录\n\n${SECTION.join("\n")}\n\n## 附录\n`);

/** The compactable ledger, plus a manifest; `withArchive` closes #4 first so the moves append. */
function compactFixture(withArchive: boolean): string {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  writeFileSync(join(dir, "x.md"), compactable);
  writeFileSync(join(dir, "m.json"), JSON.stringify([{ id: "5", summary: "只支持常青" }]));
  if (withArchive) must(cli(dir, ["close", "x.md", "4"]), "back up #4");
  return dir;
}
/** A copy of a fixture directory, manifest included. */
function copyOf(from: string): string {
  const dir = workspace(from);
  if (existsSync(join(from, "m.json"))) copyFileSync(join(from, "m.json"), join(dir, "m.json"));
  return dir;
}

type Verb = { name: string; dry: string[]; gate: (stderr: string) => string[]; frames: number };
const gated = (dry: string[], flag: "--if-unchanged" | "--if-plan", pattern: RegExp) =>
  (stderr: string) => [...dry, flag, pattern.exec(stderr)![1]!];
const SNAPSHOT = /--if-unchanged ([0-9a-f]{16}-[0-9a-f]{48})/;
const PLAN = /plan: (v3:\S+)/;
const BODY_ONE = ["body", "x.md", "2", "--to-archive", "--keep-latest", "1"];
const BODY_ALL = ["body", "x.md", "--all-open", "--to-archive", "--keep-latest", "1"];
const COMPACT = ["compact", "x.md", "--criteria-manifest", "m.json", "--section", "复核记录", "--bodies", "keep-latest=1"];
const verbs: Verb[] = [
  // #2's two runs: two evidence frames in one write.
  { name: "body --to-archive (one id)", dry: BODY_ONE, gate: gated(BODY_ONE, "--if-unchanged", SNAPSHOT), frames: 2 },
  // #2's two runs and #3's one run: three evidence frames in one write.
  { name: "body --to-archive --all-open", dry: BODY_ALL, gate: gated(BODY_ALL, "--if-unchanged", SNAPSHOT), frames: 3 },
  // criteria #5, the section, and the three evidence frames.
  { name: "compact", dry: COMPACT, gate: gated(COMPACT, "--if-plan", PLAN), frames: 5 },
];

/** The gated command for a fixture: preview it once, take the snapshot or plan it prints. */
function gatedArgs(fixture: string, verb: Verb): string[] {
  const preview = cli(fixture, [...verb.dry, "--dry-run"]);
  must(preview, `preview ${verb.name}`);
  return verb.gate(preview.stderr);
}

// Create path (`linked`: the new archive is in place, the tmp still linked)
// and append path (`archive-renamed`, `verified`: every frame published and
// read back) — all before the ledger rename. Then the ledger rename itself.
const multiStages: [string, boolean][] = [["linked", false], ["archive-renamed", true], ["verified", true], ["ledger-renamed", true]];

for (const verb of verbs) {
  for (const [stage, withArchive] of multiStages) {
    test.skipIf(!archiveWrites)(`${verb.name} killed at ${stage}: unlock, rerun the same command, same bytes as one clean run, no duplicate frame`, () => {
      const fixture = compactFixture(withArchive);
      const clean = copyOf(fixture);
      // A compact plan binds the manifest's path, so each copy previews for itself.
      const cleanRun = cli(clean, gatedArgs(clean, verb));
      expect({ code: cleanRun.status, stderr: cleanRun.stderr }).toMatchObject({ code: 0 });
      const after = state(clean);
      const before = state(fixture);
      // The clean run really is multi-frame, each frame once.
      const added = frameIds(after.archive).filter((id) => !frameIds(before.archive).includes(id));
      expect(added).toHaveLength(verb.frames);
      expect(new Set(frameIds(after.archive)).size).toBe(frameIds(after.archive).length);

      const dir = copyOf(fixture);
      const args = gatedArgs(dir, verb);
      expect(cli(dir, args, { ISSUEMD_TEST_FAULT: stage }).signal).toBe("SIGKILL");
      const crashed = state(dir);
      expect(crashed.lock).toBe(true);
      // Before the ledger rename: every new frame is already in the archive,
      // the ledger is untouched. After it: both are final.
      expect(crashed.ledger).toBe(stage === "ledger-renamed" ? after.ledger : before.ledger);
      expect(crashed.archive).toBe(after.archive);

      expect(cli(dir, ["unlock", "x.md", "--confirm"], LOCK_AGE).status).toBe(0);
      let retry = cli(dir, args);
      if (stage === "ledger-renamed") {
        // The ledger already holds the result: the reviewed snapshot or plan
        // no longer matches (4), and a fresh preview has nothing left to do.
        expect(retry.status).toBe(4);
        const preview = cli(dir, [...verb.dry, "--dry-run"]);
        expect({ code: preview.status, stdout: preview.stdout }).toEqual({ code: 0, stdout: "(no changes)\n" });
      } else {
        if (verb.dry[0] === "body") {
          // The crash published a different archive than the preview bound.
          expect(retry.status).toBe(4);
          expect(state(dir).ledger).toBe(crashed.ledger);
          expect(state(dir).archive).toBe(crashed.archive);
          retry = cli(dir, gatedArgs(dir, verb));
        }
        expect({ code: retry.status, stderr: retry.stderr }).toMatchObject({ code: 0 });
        // A rerun that only reused the frames still says to commit the
        // archive file it may have created (parked item 2, Task 11 review).
        if (!withArchive) expect(retry.stderr).toContain("note: x.archive.md holds only frames this command wrote; if it is not committed yet, commit it together with the ledger");
      }

      const final = state(dir);
      expect(final.ledger).toBe(after.ledger);
      expect(final.archive).toBe(after.archive);
      expect(new Set(frameIds(final.archive)).size).toBe(frameIds(final.archive).length);
      expect(final.nlink).toBe(1);
      expect(final.lock).toBe(false);
      expect(final.tmps).toBe(0);
      const checked = JSON.parse(cli(dir, ["check", "x.md", "--json"]).stdout);
      expect(checked.diagnostics.errors).toEqual([]);
      expect(checked.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W278")).toEqual([]);
    }, 30_000);
  }
}
