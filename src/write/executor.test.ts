import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../cli.js";
import { ledgerIdentityDigest } from "../body-manifest.js";
import { __setTestHook } from "../io.js";
import type { CliResult } from "../cli-result.js";
import type { RunContext } from "../cli-preview.js";
import { executeWrite } from "./executor.js";
import { archiveWrites, tempDir } from "../../tests/kit.js";

// Round 73 Task 7 (spec §6, §13 I8): status, priority and rename run through
// the write executor. Every result must equal the frozen round-73 base build's
// byte for byte (code, stdout, stderr, meta, resulting file).

const BASE = new URL("../../.superpowers/sdd/round73-base/build/src/cli.js", import.meta.url);
const hasBase = existsSync(BASE);
const root = tempDir("issuemd-write-executor-");
let seq = 0;

type Run = (argv: string[]) => Promise<CliResult>;
let baseRun: Run | undefined;
const loadBase = async (): Promise<Run> => baseRun ??= ((await import(BASE.href)) as { run: Run }).run;

const FIXTURES = ["canonical-clean.md", "crlf-bom.md"];
const fileFixture = (name: string) => readFileSync(new URL(`../../fixtures/${name}`, import.meta.url));
/** Derived ledgers: canonical-clean with #2 sharing its row with #21, which has no body. */
const DERIVED: Record<string, () => Buffer> = {
  "shared-row.md": () => Buffer.from(fileFixture("canonical-clean.md").toString("utf8").replace("| 2 | 未决 | P1 | 侧栏宽度不可调 |", "| 2, 21 | 未决 | P1 | 侧栏宽度不可调 |")),
  /** #2 with a dated review round, which `body --to-archive --block` can move. */
  "review-round.md": () => Buffer.from(fileFixture("canonical-clean.md").toString("utf8").replace("**期望**：可拖拽并记忆。\n", "**期望**：可拖拽并记忆。\n**复核记录（2026-11-30）**：复测 3 次通过。\n")),
  /** #2 with two dated review rounds, so `--keep-latest 1` moves the older one. */
  /** A custom H2 between 正文 and 附录, which `section` can drop or move. */
  "custom-h2.md": () => Buffer.from(fileFixture("canonical-clean.md").toString("utf8").replace("\n## 附录\n", "\n## 设计笔记\n\n侧栏宽度方案：拖拽柄 + localStorage。\n\n### 备选\n\n固定三档宽度。\n\n## 附录\n")),
  "two-rounds.md": () => Buffer.from(fileFixture("canonical-clean.md").toString("utf8").replace("**期望**：可拖拽并记忆。\n", "**期望**：可拖拽并记忆。\n**复核记录（2026-11-28）**：初测失败。\n**复核记录（2026-11-30）**：复测 3 次通过。\n")),
};
const fixture = (name: string) => DERIVED[name]?.() ?? fileFixture(name);
/** Write an input file next to the ledger and return its path. */
const beside = (path: string, name: string, text: string) => {
  const input = join(dirname(path), name);
  writeFileSync(input, text);
  return input;
};

function fresh(name: string) {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, fixture(name));
  return { dir, path };
}

/** Replace what differs between two temp copies: the directory and the ledger identity digest. */
function normalize(value: unknown, dir: string, path: string): unknown {
  const digest = ledgerIdentityDigest(path);
  return JSON.parse(JSON.stringify(value ?? null).split(dir).join("$DIR").split(digest).join("<ID>"));
}

const tokenOf = (stderr: string) => /add --if-unchanged (\S+)\)/.exec(stderr)?.[1];

/** The archive file next to a ledger, or null. */
const archiveText = (path: string) => {
  const archive = path.replace(/\.md$/, ".archive.md");
  return existsSync(archive) ? readFileSync(archive, "utf8") : null;
};

/**
 * Run the same session (preview, preview --json, token apply, plain apply
 * --json) against both builds. `tokenJson` adds a token apply with --json on
 * a third copy (the applied `extra.archive` envelope).
 */
async function sameAsBase(fixtureName: string, argv: (path: string) => string[], setup?: (run: Run, path: string) => Promise<void>, tokenJson = false) {
  const base = await loadBase();
  const session = async (runner: Run) => {
    const a = fresh(fixtureName);
    const b = fresh(fixtureName);
    const c = fresh(fixtureName);
    // The setup always runs with the base build, so both sessions start from the same files.
    if (setup) for (const { path } of [a, b, c]) await setup(base, path);
    const out: unknown[] = [];
    const dry = await runner([...argv(a.path), "--dry-run"]);
    out.push(normalize(dry, a.dir, a.path));
    out.push(normalize(await runner([...argv(a.path), "--dry-run", "--json"]), a.dir, a.path));
    const token = tokenOf(dry.stderr);
    if (token) {
      out.push(normalize(await runner([...argv(a.path), "--if-unchanged", token]), a.dir, a.path));
      out.push(readFileSync(a.path, "utf8"), archiveText(a.path));
    }
    if (tokenJson) {
      const again = tokenOf((await runner([...argv(c.path), "--dry-run"])).stderr);
      expect(again).toBeDefined();
      out.push(normalize(await runner([...argv(c.path), "--if-unchanged", again!, "--json"]), c.dir, c.path));
      out.push(readFileSync(c.path, "utf8"), archiveText(c.path));
    }
    out.push(normalize(await runner([...argv(b.path), "--json"]), b.dir, b.path));
    out.push(readFileSync(b.path, "utf8"), archiveText(b.path));
    out.push(normalize(await runner([...argv(b.path)]), b.dir, b.path));
    return out;
  };
  const expected = await session(base);
  const actual = await session(run);
  expect(actual).toEqual(expected);
}

const CASES: [string, (path: string) => string[]][] = [
  ["status single", (path) => ["status", path, "2", "观察"]],
  ["status batch with one already at the value", (path) => ["status", path, "2", "4", "观察"]],
  ["status batch with a refused id", (path) => ["status", path, "2", "1", "观察"]],
  ["status batch with a missing id", (path) => ["status", path, "2", "99", "观察"]],
  ["status closed-category refusal", (path) => ["status", path, "2", "已修"]],
  ["status same value", (path) => ["status", path, "2", "未决"]],
  ["priority single", (path) => ["priority", path, "3", "P1"]],
  ["priority batch clearing", (path) => ["priority", path, "2", "4", ""]],
  ["priority batch with one already at the value", (path) => ["priority", path, "2", "3", "P2"]],
  ["rename", (path) => ["rename", path, "2", "侧栏宽度可调"]],
  ["rename with a pipe", (path) => ["rename", path, "2", "侧栏 | 宽度"]],
  ["rename to the same title", (path) => ["rename", path, "3", "导出 CSV 丢空行"]],
  ["rename onto an open twin", (path) => ["rename", path, "2", "导出 CSV 丢空行"]],
  ["rename a closed row", (path) => ["rename", path, "1", "登录页不再闪烁"]],
  ["rename a missing id", (path) => ["rename", path, "99", "无"]],
  // Task 8: new, split, limits, criteria, narrow.
  ["new (stdout is the id)", (path) => ["new", path, "--title", "新问题"]],
  ["new with a body file and an --id jump", (path) => ["new", path, "--title", "新问题 | 管道", "--id", "25", "--body-file", beside(path, "body.md", "**现象**：x\n**验收判据**：y\n")]],
  ["new with an over-limit body", (path) => ["new", path, "--title", "大正文", "--body-file", beside(path, "big.md", "**现象**：" + "长".repeat(8000) + "\n**验收判据**：y\n")]],
  ["new onto an open twin", (path) => ["new", path, "--title", "导出 CSV 丢空行"]],
  ["new with a reused --id", (path) => ["new", path, "--title", "旧号", "--id", "1"]],
  ["split a closed range", (path) => ["split", path, "9"]],
  ["split an id with its own row", (path) => ["split", path, "2"]],
  ["limits set", (path) => ["limits", path, "--body-bytes", "4000", "--body-lines", "80"]],
  ["limits clear", (path) => ["limits", path, "--clear"]],
  ["criteria", (path) => ["criteria", path, "2", "--criteria", "重启后保持；拖拽流畅"]],
  ["criteria dropping items", (path) => ["criteria", path, "3", "--criteria-file", beside(path, "c.md", "1. 一\n2. 二\n")]],
  ["criteria on a closed id", (path) => ["criteria", path, "1", "--criteria", "x"]],
  ["narrow with a note and a status", (path) => ["narrow", path, "2", "--criteria", "只看重启", "--note", "复核：范围收窄", "--status", "观察"]],
  ["narrow with an authored label", (path) => ["narrow", path, "4", "--criteria", "1000 行即可", "--note", "**复核记录**：缩小"]],
  // Task 9a: the ledger-only body verbs.
  ["body replace (W280 block removal)", (path) => ["body", path, "2", "--body-file", beside(path, "b.md", "**现象**：侧栏固定 240px。\n**验收判据**：重启后保持上次宽度。\n")]],
  ["body replace with the same body", (path) => ["body", path, "3", "--body-file", beside(path, "b.md", "**现象**：导出时连续空行被折叠成一行。\n**根因**：写入前对行数组做了去空。\n**期望**：保留原样。\n**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n")]],
  ["body replace wiping the criteria (refusal)", (path) => ["body", path, "2", "--body-file", beside(path, "b.md", "**现象**：x\n")]],
  ["body replace with --drop-criteria", (path) => ["body", path, "2", "--drop-criteria", "--body-file", beside(path, "b.md", "**现象**：x\n")]],
  ["body append (dated label under the criteria)", (path) => ["body", path, "2", "--append", "--body-file", beside(path, "a.md", "复测通过\n")]],
  ["body append with its own label", (path) => ["body", path, "4", "--append", "--body-file", beside(path, "a.md", "**复核记录（2026-12-01）**：帧率 58\n")]],
  ["body append --before", (path) => ["body", path, "3", "--append", "--before", "根因", "--body-file", beside(path, "a.md", "**复现**：三行空行\n")]],
  ["body append a duplicate label (refusal)", (path) => ["body", path, "3", "--append", "--body-file", beside(path, "a.md", "**现象**：again\n")]],
  ["body empty body file", (path) => ["body", path, "2", "--body-file", beside(path, "e.md", "\n")]],
  ["body on a closed id", (path) => ["body", path, "1", "--body-file", beside(path, "b.md", "x\n")]],
  ["body --move-evidence", (path) => ["body", path, "2", "--move-evidence", "根因"]],
  ["body --move-evidence of a missing label", (path) => ["body", path, "2", "--move-evidence", "根原"]],
  ["body --relabel", (path) => ["body", path, "2", "--relabel", "根因", "--to", "原因"]],
  ["body --relabel to an existing label", (path) => ["body", path, "2", "--relabel", "根因", "--to", "期望"]],
  ["body --relabel with a bad --occurrence (after the guard)", (path) => ["body", path, "2", "--relabel", "根因", "--to", "原因", "--occurrence", "0"]],
  ["body --relabel with an empty --to (after the guard)", (path) => ["body", path, "2", "--relabel", "根因", "--to", " "]],
  ["body --drop-block", (path) => ["body", path, "3", "--drop-block", "期望"]],
  ["body --drop-block of a missing label", (path) => ["body", path, "3", "--drop-block", "期待"]],
  ["body --from-archive without pointers", (path) => ["body", path, "2", "--from-archive"]],
  ["body --from-archive with --keep (after the guard)", (path) => ["body", path, "2", "--from-archive", "--keep", "x"]],
  ["body --from-archive on a closed id", (path) => ["body", path, "1", "--from-archive"]],
  // Task 9b: --to-archive without anything to move, and its refusals.
  ["body --to-archive with no review round (no changes)", (path) => ["body", path, "2", "--to-archive", "--keep-latest", "1"]],
  ["body --to-archive --all-open with no review round", (path) => ["body", path, "--to-archive", "--all-open", "--keep-latest", "1"]],
  ["body --to-archive --keep-latest 0 (refusal)", (path) => ["body", path, "2", "--to-archive", "--keep-latest", "0"]],
  ["body --to-archive on a closed id", (path) => ["body", path, "1", "--to-archive", "--keep-latest", "1"]],
  ["body --to-archive of a missing block", (path) => ["body", path, "2", "--to-archive", "--block", "复核记录"]],
  ["body --to-archive without a selection (after the guard)", (path) => ["body", path, "2", "--to-archive"]],
  ["body --to-archive --all-open with an id (after the guard)", (path) => ["body", path, "2", "--to-archive", "--all-open", "--keep-latest", "0"]],
  ["body --to-archive with --if-plan (its own mode)", (path) => ["body", path, "2", "--to-archive", "--keep-latest", "0", "--if-plan", "v1:x"]],
  // Task 10a: reopen and section.
  ["reopen a closed id (skeleton body)", (path) => ["reopen", path, "1"]],
  ["reopen a closed id with --status", (path) => ["reopen", path, "1", "--status", "观察"]],
  ["reopen a closed id with no priority", (path) => ["reopen", path, "5"]],
  ["reopen a merged duplicate", (path) => ["reopen", path, "6"]],
  ["reopen an already-open id (no changes)", (path) => ["reopen", path, "2"]],
  ["reopen an open id at its own status (no changes)", (path) => ["reopen", path, "4", "--status", "观察"]],
  ["reopen an open id to another open status", (path) => ["reopen", path, "2", "--status", "观察"]],
  ["reopen a missing id", (path) => ["reopen", path, "99"]],
  ["reopen an id inside a closed range", (path) => ["reopen", path, "9"]],
  ["reopen with a closed --status", (path) => ["reopen", path, "1", "--status", "已修"]],
  ["reopen --skeleton without a pointer", (path) => ["reopen", path, "1", "--skeleton"]],
  ["section --drop of a 附录 subsection", (path) => ["section", path, "### 2026-11-20 复核记录", "--drop"]],
  ["section --drop of a missing title", (path) => ["section", path, "设计笔记", "--drop"]],
  ["section --drop of a core section", (path) => ["section", path, "索引", "--drop"]],
  ["section --drop with a bad --occurrence (after the open)", (path) => ["section", path, "### 2026-11-20 复核记录", "--drop", "--occurrence", "0"]],
  ["section with two modes", (path) => ["section", path, "### 2026-11-20 复核记录", "--drop", "--to-archive"]],
  ["section --from-archive without pointers (no changes)", (path) => ["section", path, "### 2026-11-20 复核记录", "--from-archive"]],
  ["section --from-archive of a missing title", (path) => ["section", path, "设计笔记", "--from-archive"]],
  ["section --to-archive with a bad --occurrence", (path) => ["section", path, "### 2026-11-20 复核记录", "--to-archive", "--occurrence", "0"]],
  ["section --to-archive of a missing title", (path) => ["section", path, "设计笔记", "--to-archive"]],
];

/** Cases that need a ledger of their own. */
type Setup = (run: Run, path: string) => Promise<void>;
/** Move #2's review round to the archive, leaving an evidence pointer in its body (base build). */
const archivedEvidence: Setup = async (runner, path) => {
  const argv = ["body", path, "2", "--to-archive", "--block", "复核记录（2026-11-30）"];
  const dry = await runner([...argv, "--dry-run"]);
  const applied = await runner([...argv, "--if-unchanged", tokenOf(dry.stderr)!]);
  if (applied.code !== 0) throw new Error(`setup failed: ${applied.stderr}`);
};
/** Apply a previewed command with its token (base build). */
const applied = async (runner: Run, argv: string[]) => {
  const dry = await runner([...argv, "--dry-run"]);
  const token = tokenOf(dry.stderr);
  const result = await runner([...argv, ...(token ? ["--if-unchanged", token] : [])]);
  if (result.code !== 0) throw new Error(`setup failed: ${dry.stderr}${result.stderr}`);
};
/** Close an id (a default close backs a prose body up to the archive file); `gone` then deletes the archive. */
const closed = (id: string, flag?: string, gone = false): Setup => async (runner, path) => {
  await applied(runner, ["close", path, id, "--status", "已修", ...(flag ? [flag] : [])]);
  if (gone) rmSync(path.replace(/\.md$/, ".archive.md"));
};
const renamed = (id: string, title: string): Setup => async (runner, path) => applied(runner, ["rename", path, id, title]);
/** Move the custom H2 out to the archive file (base build). */
const sectionMoved: Setup = async (runner, path) => applied(runner, ["section", path, "设计笔记", "--to-archive"]);
const OWN_CASES: [string, string, (path: string) => string[], Setup?, boolean?][] = [
  ["split a shared open row (W212, missing body)", "shared-row.md", (path) => ["split", path, "21"]],
  // Task 9b: --to-archive publishes frames (preview summary, created note, extra.archive).
  ["body --to-archive --block", "review-round.md", (path) => ["body", path, "2", "--to-archive", "--block", "复核记录（2026-11-30）"], undefined, true],
  ["body --to-archive --keep-latest 1", "two-rounds.md", (path) => ["body", path, "2", "--to-archive", "--keep-latest", "1"], undefined, true],
  ["body --to-archive --all-open --keep-latest 1", "two-rounds.md", (path) => ["body", path, "--to-archive", "--all-open", "--keep-latest", "1"], undefined, true],
  ["body --to-archive --keep-latest 1 keeps the only round", "review-round.md", (path) => ["body", path, "2", "--to-archive", "--keep-latest", "1"]],
  ["body --to-archive into an existing archive", "review-round.md", (path) => ["body", path, "4", "--to-archive", "--block", "复核记录（2026-12-01）"], async (runner, path) => {
    await archivedEvidence(runner, path);
    const argv = ["body", path, "4", "--append", "--body-file", beside(path, "r.md", "**复核记录（2026-12-01）**：帧率 58\n")];
    const applied = await runner(argv);
    if (applied.code !== 0) throw new Error(`setup failed: ${applied.stderr}`);
  }, true],
  ["body --from-archive restoring a pointer", "review-round.md", (path) => ["body", path, "2", "--from-archive"], archivedEvidence],
  ["body --relabel of a pointer block (refusal)", "review-round.md", (path) => ["body", path, "2", "--relabel", "外移记录", "--to", "x"], archivedEvidence],
  ["body --drop-block of a pointer block (refusal)", "review-round.md", (path) => ["body", path, "2", "--drop-block", "外移记录"], archivedEvidence],
  ["body --from-archive with the archive gone", "review-round.md", (path) => ["body", path, "2", "--from-archive"], async (runner, path) => {
    await archivedEvidence(runner, path);
    rmSync(path.replace(/\.md$/, ".archive.md"));
  }],
  // Task 10a: reopen restoring a body (from a frame, from 附录), refusing, and the skeleton fallback.
  ["reopen restoring a backed-up body", "canonical-clean.md", (path) => ["reopen", path, "2"], closed("2")],
  ["reopen restoring a kept body", "canonical-clean.md", (path) => ["reopen", path, "2"], closed("2", "--keep-body")],
  ["reopen onto an open twin", "canonical-clean.md", (path) => ["reopen", path, "6"], renamed("3", "重复的导出问题")],
  ["reopen onto an open twin with --allow-duplicate-title", "canonical-clean.md", (path) => ["reopen", path, "6", "--allow-duplicate-title"], renamed("3", "重复的导出问题")],
  ["reopen with the backed-up body gone", "canonical-clean.md", (path) => ["reopen", path, "2"], closed("2", undefined, true)],
  ["reopen --skeleton with the backed-up body gone", "canonical-clean.md", (path) => ["reopen", path, "2", "--skeleton"], closed("2", undefined, true)],
  ["reopen --skeleton with the backed-up body there", "canonical-clean.md", (path) => ["reopen", path, "2", "--skeleton"], closed("2")],
  // Task 10a: section --drop of a custom H2, and the archive moves.
  ["section --drop of a custom H2", "custom-h2.md", (path) => ["section", path, "设计笔记", "--drop"]],
  ["section --to-archive of a custom H2", "custom-h2.md", (path) => ["section", path, "设计笔记", "--to-archive"], undefined, true],
  ["section --to-archive of a 附录 subsection", "canonical-clean.md", (path) => ["section", path, "### 2026-11-20 复核记录", "--to-archive"], undefined, true],
  ["section --to-archive of a moved section (no changes)", "custom-h2.md", (path) => ["section", path, "设计笔记", "--to-archive"], sectionMoved],
  ["section --from-archive restoring the pointers", "custom-h2.md", (path) => ["section", path, "设计笔记", "--from-archive"], sectionMoved, true],
  ["section --from-archive with the archive gone", "custom-h2.md", (path) => ["section", path, "设计笔记", "--from-archive"], async (runner, path) => {
    await sectionMoved(runner, path);
    rmSync(path.replace(/\.md$/, ".archive.md"));
  }],
];
for (const [label, name, argv, setup, writesFrames] of OWN_CASES) {
  // A setup or a case that archives needs archive writes (round 70: not on win32).
  test.skipIf(!hasBase || ((setup != null || writesFrames === true) && !archiveWrites))(`${label} (${name}) matches the round-73 base build`, async () => {
    await sameAsBase(name, argv, setup, writesFrames ?? false);
  });
}

for (const name of FIXTURES) {
  for (const [label, argv] of CASES) {
    test.skipIf(!hasBase)(`${label} (${name}) matches the round-73 base build`, async () => {
      await sameAsBase(name, argv);
    });
  }
}

test("a ledger changed between read and write is refused with the no-frame wording", async () => {
  const { path } = fresh("canonical-clean.md");
  let changed = false;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => {
    if (stage === "parse-ledger" && !changed) {
      changed = true;
      writeFileSync(path, readFileSync(path, "utf8") + "\n");
    }
  });
  try {
    const result = await run(["status", path, "2", "观察"]);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain(`issuemd: E130 '${path}' changed after it was read; re-read and retry\n`);
    expect(result.meta?.retry?.reason).toBe("ledger-changed");
  } finally {
    __setTestHook(undefined);
    delete process.env.ISSUEMD_TEST_HOOKS;
  }
  expect(readFileSync(path, "utf8")).toBe(fixture("canonical-clean.md").toString("utf8") + "\n");
});

test("the executor returns a planner's early result and refusal untouched, and calls finish on the commit", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const done = { code: 0, stdout: "(no changes)\n", stderr: "", meta: { dryRun: true, snapshot: "x", warnings: [] } };
  expect(executeWrite(context, path, true, { guard: { kind: "none" } }, () => ({ done }), {})).toBe(done);
  const refusal = { code: 2, stdout: "", stderr: "no\n" };
  expect(executeWrite(context, path, true, { guard: { kind: "none" } }, () => refusal, {})).toBe(refusal);
  const seen: string[] = [];
  const result = executeWrite(context, path, true, { guard: { kind: "none" } }, (snap) => {
    seen.push(snap.file);
    return {
      change: { edits: [] },
      gate: { receipt: "nothing" },
      finish: (committed) => ({ ...committed, stderr: committed.stderr + "finished\n" }),
    };
  }, {});
  expect(seen).toEqual([path]);
  expect(result.stdout).toBe("(no changes)\n");
  expect(result.stderr.endsWith("finished\n")).toBe(true);
  expect(Buffer.compare(readFileSync(path), fixture("canonical-clean.md"))).toBe(0);
});

test("the preview-required guard refuses before the ledger opens; an input refusal ranks after it", () => {
  const missing = join(root, "missing.md");
  const context: RunContext = { argv: [], reads: [], file: missing };
  const guard = { kind: "preview-required" as const, message: (file: string) => `issuemd x: ${file} needs --dry-run\n` };
  const planner = () => { throw new Error("the planner must not run"); };
  const refused = executeWrite(context, missing, false, { guard }, planner, { code: 2, stdout: "", stderr: "late\n" });
  expect(refused).toEqual({ code: 2, stdout: "", stderr: `issuemd x: ${missing} needs --dry-run\n` });
  // A preview passes the guard; the input refusal comes next, still before the open.
  expect(executeWrite(context, missing, true, { guard }, planner, { code: 2, stdout: "", stderr: "late\n" }))
    .toEqual({ code: 2, stdout: "", stderr: "late\n" });
  // An apply with --if-unchanged passes the guard too.
  const gated: RunContext = { ...context, gate: { ledger: "x" } };
  expect(executeWrite(gated, missing, false, { guard }, planner, { code: 2, stdout: "", stderr: "late\n" }).stderr).toBe("late\n");
});

// Task 9b: body --from-manifest. The plan token binds the ledger's identity,
// so the previews run on one copy with both builds (tokens equal, no
// normalization); each build then applies the token on its own copy.
type ManifestItem = { id: string; body: string; allowRemove?: string[] };
const MANIFEST_ITEMS: Record<string, ManifestItem[]> = {
  "two bodies": [
    { id: "2", body: "**现象**：侧栏改成可拖拽。\n\n**验收判据**：重启后保持上次宽度。\n", allowRemove: ["根因", "期望"] },
    { id: "4", body: "**现象**：滚动 60fps。\n\n**验收判据**：2000 行滚动不低于 50fps。\n", allowRemove: ["根因", "期望"] },
  ],
  "an unlisted block removal (refusal)": [{ id: "2", body: "**现象**：x\n**验收判据**：重启后保持上次宽度。\n" }],
  "the same body (no changes)": [{ id: "3", body: "**现象**：导出时连续空行被折叠成一行。\n**根因**：写入前对行数组做了去空。\n**期望**：保留原样。\n**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n" }],
  "a closed id (refusal)": [{ id: "1", body: "x\n" }],
};
/** Write the manifest and its item files beside the ledger. */
function manifestBeside(path: string, items: ManifestItem[]): string {
  const entries = items.map((item, index) => ({ id: item.id, file: `item-${index}.md`, ...(item.allowRemove ? { allowRemove: item.allowRemove } : {}) }));
  items.forEach((item, index) => beside(path, `item-${index}.md`, item.body));
  return beside(path, "m.json", JSON.stringify({ version: 1, items: entries }));
}
const planOf = (stderr: string) => /^plan: (\S+)$/m.exec(stderr)?.[1];

for (const name of FIXTURES) {
  for (const [label, items] of Object.entries(MANIFEST_ITEMS)) {
    test.skipIf(!hasBase)(`body --from-manifest: ${label} (${name}) matches the round-73 base build`, async () => {
      const base = await loadBase();
      const shared = fresh(name);
      const m = manifestBeside(shared.path, items);
      const argv = ["body", shared.path, "--from-manifest", m];
      const previews = async (runner: Run) => [
        await runner([...argv, "--dry-run"]),
        await runner([...argv, "--dry-run", "--json"]),
        // Refusals before the open: no flag, both flags, a malformed token, --if-unchanged.
        await runner(argv),
        await runner([...argv, "--dry-run", "--if-plan", "v1:x"]),
        await runner([...argv, "--if-plan", "v1:x"]),
        await runner([...argv, "--dry-run", "--if-unchanged", "x"]),
        // A well-formed token that is not this plan's.
        await runner([...argv, "--if-plan", `v1:${"0".repeat(64)}`]),
      ];
      const expected = await previews(base);
      expect(await previews(run)).toEqual(expected);
      expect(Buffer.compare(readFileSync(shared.path), fixture(name))).toBe(0);
      // An unchanged plan prints no plan: line; its token is the --json preview's `plan`.
      const planFrom = (text: CliResult, json: CliResult) => planOf(text.stderr) ?? (JSON.parse(json.stdout) as { plan?: string }).plan;
      const token = planFrom(expected[0]!, expected[1]!);
      if (!token) return;
      const apply = async (runner: Run, json: boolean) => {
        const copy = fresh(name);
        const mc = manifestBeside(copy.path, items);
        const at = ["body", copy.path, "--from-manifest", mc];
        const planned = planFrom(await runner([...at, "--dry-run"]), await runner([...at, "--dry-run", "--json"]))!;
        expect(planned).toBeDefined();
        const out = await runner([...at, "--if-plan", planned, ...(json ? ["--json"] : [])]);
        return [normalize(out, copy.dir, copy.path), readFileSync(copy.path, "utf8")];
      };
      for (const json of [false, true]) expect(await apply(run, json)).toEqual(await apply(base, json));
    });
  }
}

test("the dry-run-xor-if-plan guard refuses before the ledger opens", () => {
  const missing = join(root, "missing.md");
  const context: RunContext = { argv: [], reads: [], file: missing };
  const planner = () => { throw new Error("the planner must not run"); };
  const policy = (given?: string) => ({
    guard: { kind: "dry-run-xor-if-plan" as const, message: "issuemd x: choose one\n" },
    planToken: { compute: () => "t", stale: "stale\n", ...(given != null ? { given } : {}) },
    sourceGate: false as const,
  });
  expect(executeWrite(context, missing, false, policy(), planner, {})).toEqual({ code: 2, stdout: "", stderr: "issuemd x: choose one\n" });
  expect(executeWrite(context, missing, true, policy("t"), planner, {})).toEqual({ code: 2, stdout: "", stderr: "issuemd x: choose one\n" });
  expect(executeWrite(context, missing, true, policy(), planner, { code: 2, stdout: "", stderr: "late\n" }).stderr).toBe("late\n");
});
