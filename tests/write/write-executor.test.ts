import { expect, test } from "bun:test";
import { appendFileSync, chmodSync, existsSync, linkSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { __setTestHook, type TestHook } from "../../src/io.js";
import { lockPath } from "../../src/lock.js";
import type { CliResult } from "../../src/cli-result.js";
import type { RunContext } from "../../src/cli-preview.js";
import { ledgerArgument } from "../../src/cli-text.js";
import { executeWrite } from "../../src/write/executor.js";
import { openWriteSnapshot } from "../../src/write/snapshot.js";
import { planCell } from "../../src/write/planners/issue.js";
import type { ApplyPolicy, ExpungeToTarget, FileTarget, WritePlan } from "../../src/write/types.js";
import { payloadSha, type FrameInput } from "../../src/archive-file.js";
import { setArchivedPointer } from "../../src/ledger-edit.js";
import { Transcript, likeLf, maskPaths } from "../cli-transcript.js";
import { archiveWrites, legacyCloseForm, pinnedDate, tempDir, skipOnWin32, WIN32 } from "../kit.js";
import { BASE_PINS } from "../oracles/executor-base-pins-r74.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// The write executor, verb by verb. A session (previews, applies, reruns) is
// compared with the committed snapshot in __snapshots__ (tests/cli-transcript.ts
// has the notation); races and injected failures state their outcome here.
//
// To record a reviewed change of behaviour (then read the diff):
//   TZ=UTC bun test tests/write/write-executor.test.ts --update-snapshots
pinnedDate("2026-12-08");

const root = tempDir("issuemd-write-executor-");
let seq = 0;

/** Why the recorded sessions do not run on real Windows. */
const POSIX_SESSION = "the sessions were recorded on POSIX: paths in messages, shell quoting of the suggested commands and safe manifest reads differ on Windows";

const fileFixture = (name: string) => readFileSync(new URL(`../../fixtures/${name}`, import.meta.url));
/** Derived ledgers: canonical-clean with #2 sharing its row with #21, which has no body. */
const DERIVED: Record<string, () => Buffer> = {
  "shared-row.md": () => Buffer.from(fileFixture("canonical-clean.md").toString("utf8").replace("| 2 | 未决 | P1 | 侧栏宽度不可调 |", "| 2, 21 | 未决 | P1 | 侧栏宽度不可调 |")),
  /** #2 with a dated review round, which `body --to-archive --block` can move. */
  "review-round.md": () => Buffer.from(fileFixture("canonical-clean.md").toString("utf8").replace("**期望**：可拖拽并记忆。\n", "**期望**：可拖拽并记忆。\n**复核记录（2026-11-30）**：复测 3 次通过。\n")),
  /** A custom H2 between 正文 and 附录, which `section` can drop or move. */
  "custom-h2.md": () => Buffer.from(fileFixture("canonical-clean.md").toString("utf8").replace("\n## 附录\n", "\n## 设计笔记\n\n侧栏宽度方案：拖拽柄 + localStorage。\n\n### 备选\n\n固定三档宽度。\n\n## 附录\n")),
  /** An unclosed comment opens 附录: a kept body inserted there is invisible, so close --keep-body fails its v3 proof after the plan token. */
  "appendix-comment.md": () => Buffer.from(fileFixture("canonical-clean.md").toString("utf8").replace("## 附录\n", "## 附录\n<!--\n")),
  /** custom-h2 and two-rounds at once: compact moves a section and a body round in one run. */
  "compact-all.md": () => Buffer.from(DERIVED["custom-h2.md"]!().toString("utf8").replace("**期望**：可拖拽并记忆。\n", "**期望**：可拖拽并记忆。\n**复核记录（2026-11-28）**：初测失败。\n**复核记录（2026-11-30）**：复测 3 次通过。\n")),
  /** #2 with two dated review rounds, so `--keep-latest 1` moves the older one. */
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

const tokenOf = (stderr: string) => /add (?:--confirm )?--if-unchanged (\S+)\)/.exec(stderr)?.[1] ??
  /^exact same-day alternative: --if-unchanged (\S+)$/m.exec(stderr)?.[1];
const planOf = (stderr: string) => /^plan: (\S+)$/m.exec(stderr)?.[1];
/** The plan token of a preview; an unchanged plan prints no plan: line, only the --json preview's `plan`. */
const planFrom = (text: CliResult, json: CliResult) => planOf(text.stderr) ?? (JSON.parse(json.stdout) as { plan?: string }).plan;

/** The archive file next to a ledger, or null. */
const archiveText = (path: string) => {
  const archive = path.replace(/\.md$/, ".archive.md");
  return existsSync(archive) ? readFileSync(archive, "utf8") : null;
};
const fileText = (path: string) => existsSync(path) ? readFileSync(path, "utf8") : null;
/** Run `body` with `hook` installed. */
async function withHook<T>(hook: TestHook, body: () => Promise<T>): Promise<T> {
  __setTestHook(hook);
  try {
    return await body();
  } finally {
    __setTestHook(undefined);
  }
}

type Setup = (path: string) => Promise<void>;
type Argv = (path: string) => string[];
type Runner = (argv: string[]) => Promise<CliResult>;
type Steps = (runner: Runner, path: string) => Promise<CliResult[]>;

/**
 * Preview, preview --json, token apply, plain apply --json and the same apply
 * again. `tokenJson` adds a token apply with --json on a copy of its own (the
 * applied `extra.archive` envelope).
 */
async function session(fixtureName: string, argv: Argv, setup?: Setup, tokenJson = false, applyFlags: string[] = []): Promise<Transcript> {
  const out = new Transcript(run);
  const copy = async () => {
    const { path } = fresh(fixtureName);
    if (setup) await setup(path);
    // Builders may write input files beside the ledger; they come before the first run.
    return { path, args: argv(path) };
  };
  const a = await copy();
  const previewFlags = a.args.includes("--dry-run") ? [] : ["--dry-run"];
  const token = tokenOf((await out.run(a.path, [...a.args, ...previewFlags])).stderr);
  await out.run(a.path, [...a.args, ...previewFlags, "--json"]);
  if (token) await out.run(a.path, [...a.args, "--if-unchanged", token, ...applyFlags]);
  if (tokenJson) {
    const c = await copy();
    out.note("token apply with --json, on a fresh copy");
    const again = tokenOf((await run([...c.args, "--dry-run"])).stderr);
    expect(again).toBeDefined();
    await out.run(c.path, [...c.args, "--if-unchanged", again!, "--json", ...applyFlags]);
  }
  const b = await copy();
  out.note("without a token, on a fresh copy");
  await out.run(b.path, [...b.args, "--json", ...applyFlags]);
  await out.run(b.path, [...b.args, ...applyFlags]);
  return out;
}

const CASES: [string, Argv][] = [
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
  // 2026-12-18: `criteria` on a closed id and `close --criteria` without
  // --status changed on purpose (#188 overturned); tests/close/closed-criteria.test.ts.
  ["narrow with a note and a status", (path) => ["narrow", path, "2", "--criteria", "只看重启", "--note", "复核：范围收窄", "--status", "观察"]],
  ["narrow with an authored label", (path) => ["narrow", path, "4", "--criteria", "1000 行即可", "--note", "**复核记录**：缩小"]],
  // Task 9a: the ledger-only body verbs.
  ["body replace (W280 block removal)", (path) => ["body", path, "2", "--body-file", beside(path, "b.md", "**现象**：侧栏固定 240px。\n**验收判据**：重启后保持上次宽度。\n")]],
  ["body replace with the same body", (path) => ["body", path, "3", "--body-file", beside(path, "b.md", "**现象**：导出时连续空行被折叠成一行。\n**根因**：写入前对行数组做了去空。\n**期望**：保留原样。\n**验收判据**：含 3 个连续空行的样本导出后仍为 3 行。\n")]],
  ["body replace wiping the criteria (refusal)", (path) => ["body", path, "2", "--body-file", beside(path, "b.md", "**现象**：x\n")]],
  ["body replace with --drop-criteria and an explicit empty heading", (path) => ["body", path, "2", "--drop-criteria", "--body-file", beside(path, "b.md", "**现象**：x\n\n**验收判据**\n")]],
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
  // Task 10b: close (single, closed row, batch) without archive frames.
  ["close --drop-body", (path) => ["close", path, "2", "--drop-body"]],
  ["close --keep-body (W250)", (path) => ["close", path, "2", "--keep-body"]],
  ["close --no-criteria --drop-body", (path) => ["close", path, "3", "--no-criteria", "--drop-body"]],
  ["close with an escaped pipe in --criteria", (path) => ["close", path, "2", "--status", "已修", "--criteria", "宽度 | 记忆", "--drop-body"]],
  ["close --keep-body with a pipe in --criteria", (path) => ["close", path, "4", "--status", "延后", "--criteria", "a \\| b", "--keep-body"]],
  ["close with an open --status (refusal)", (path) => ["close", path, "2", "--status", "未决", "--drop-body"]],
  ["close a missing id", (path) => ["close", path, "99"]],
  ["close an id inside a closed range", (path) => ["close", path, "9"]],
  ["close an open id with --note and no --status", (path) => ["close", path, "2", "--note", "复核"]],
  ["close --keep-body --note (no frames)", (path) => ["close", path, "2", "--status", "已修", "--keep-body", "--note", "复核：通过"]],
  ["close --drop-body --note-file", (path) => ["close", path, "3", "--status", "已修", "--drop-body", "--note-file", beside(path, "n.md", "第一行\n第二行\n")]],
  ["close a multi-line --criteria-file (refusal after the open)", (path) => ["close", path, "2", "--status", "已修", "--criteria-file", beside(path, "c.md", "一\n二\n")]],
  ["close a closed id at its state (no changes)", (path) => ["close", path, "1"]],
  ["close a closed id with another --status", (path) => ["close", path, "1", "--status", "延后"]],
  ["close a closed id with --keep-body", (path) => ["close", path, "1", "--keep-body"]],
  ["close a closed id with new --criteria", (path) => ["close", path, "1", "--criteria", "新判据 | 管道"]],
  ["close a closed id with its own --criteria (no changes)", (path) => ["close", path, "1", "--criteria", "`a1b2c3d`：连续 3 轮 12/12"]],
  ["close a closed id with --criteria and --status", (path) => ["close", path, "1", "--criteria", "x", "--status", "已修"]],
  ["close a closed id with --note", (path) => ["close", path, "1", "--note", "复核：仍然通过"]],
  ["close a closed id with --note and criteria flags", (path) => ["close", path, "1", "--note", "x", "--no-criteria"]],
  ["close a closed id with --note and another --status", (path) => ["close", path, "1", "--note", "x", "--status", "延后"]],
  ["close a closed id with --note --supersedes of a missing key", (path) => ["close", path, "1", "--note", "x", "--supersedes", "1.1"]],
  ["close --replace-archived-criteria on an open id", (path) => ["close", path, "2", "--criteria", "x", "--replace-archived-criteria"]],
  ["close batch --no-criteria --drop-body", (path) => ["close", path, "2", "3", "--no-criteria", "--drop-body"]],
  ["close batch --keep-body (W250 per id)", (path) => ["close", path, "2", "3", "--keep-body"]],
  ["close batch with a closed and a missing id", (path) => ["close", path, "2", "1", "99", "--drop-body"]],
  ["close batch with --note and no --status", (path) => ["close", path, "2", "3", "--note", "x"]],
  ["close batch --drop-body --note --status", (path) => ["close", path, "2", "4", "--drop-body", "--note", "批量复核", "--status", "已修"]],
  ["close batch with a repeated id", (path) => ["close", path, "2", "2"]],
  ["close batch with --criteria", (path) => ["close", path, "2", "3", "--criteria", "x"]],
  ["close batch with an open --status", (path) => ["close", path, "2", "3", "--status", "观察"]],
  // Task 10b: --if-plan refusals (the stale token, the wrapped 2/3 → 4 with its lead line, and the unwrapped usage refusals).
  ["close --if-plan with a stale token", (path) => ["close", path, "2", "--status", "已修", "--drop-body", "--note", "x", "--if-plan", `v1:${"0".repeat(64)}`]],
  ["close --if-plan with an open --status (wrapped)", (path) => ["close", path, "2", "--status", "未决", "--note", "x", "--if-plan", `v1:${"0".repeat(64)}`]],
  ["close --if-plan of a missing id", (path) => ["close", path, "99", "--status", "已修", "--note", "x", "--if-plan", `v2:2026-12-01:${"0".repeat(64)}`]],
  ["close --if-plan on an open id without --status (not wrapped)", (path) => ["close", path, "2", "--note", "x", "--if-plan", `v1:${"0".repeat(64)}`]],
  ["close --if-plan with a multi-line --criteria-file (not wrapped)", (path) => ["close", path, "2", "--status", "已修", "--note", "x", "--criteria-file", beside(path, "c.md", "一\n二\n"), "--if-plan", `v1:${"0".repeat(64)}`]],
  ["close --if-plan on a closed id's note with a stale token", (path) => ["close", path, "1", "--note", "x", "--if-plan", `v1:${"0".repeat(64)}`]],
  ["close --if-plan without a note", (path) => ["close", path, "2", "--if-plan", `v1:${"0".repeat(64)}`]],
  ["close --if-plan with --dry-run", (path) => ["close", path, "2", "--note", "x", "--if-plan", `v1:${"0".repeat(64)}`, "--dry-run"]],
  ["close batch with --if-plan", (path) => ["close", path, "2", "3", "--if-plan", `v1:${"0".repeat(64)}`]],
];

/** Cases that need a ledger of their own. */
/** Move #2's review round to the archive, leaving an evidence pointer in its body. */
const archivedEvidence: Setup = async (path) => {
  const argv = ["body", path, "2", "--to-archive", "--block", "复核记录（2026-11-30）"];
  const dry = await run([...argv, "--dry-run"]);
  const applied = await run([...argv, "--if-unchanged", tokenOf(dry.stderr)!]);
  if (applied.code !== 0) throw new Error(`setup failed: ${applied.stderr}`);
};
/** Apply a previewed command with its token. */
const applied = async (argv: string[]) => {
  const dry = await run([...argv, "--dry-run"]);
  const token = tokenOf(dry.stderr);
  const result = await run([...argv,...(token ? ["--if-unchanged", token] : [])]);
  if (result.code !== 0) throw new Error(`setup failed: ${dry.stderr}${result.stderr}`);
};
/** Close an id (a default close backs a prose body up to the archive file); `gone` then deletes the archive. */
const closed = (id: string, flag?: string, gone = false): Setup => async (path) => {
  await applied(["close", path, id, "--status", "已修",...(flag ? [flag] : [])]);
  if (gone) rmSync(path.replace(/\.md$/, ".archive.md"));
};
/** Record a close note on a closed id. */
const noted = (id: string, text: string, flags: string[] = []): Setup => async (path) => {
  const result = await run(["close", path, id, "--note", text,...flags]);
  if (result.code !== 0) throw new Error(`setup failed: ${result.stderr}`);
};
const renamed = (id: string, title: string): Setup => async (path) => applied(["rename", path, id, title]);
/** Move the custom H2 out to the archive file. */
const sectionMoved: Setup = async (path) => applied(["section", path, "设计笔记", "--to-archive"]);
type OwnCase = [label: string, fixture: string, argv: Argv, setup?: Setup, tokenJson?: boolean, companionPolicy?: boolean];
const OWN_CASES: OwnCase[] = [
  ["split a shared open row (W212, missing body)", "shared-row.md", (path) => ["split", path, "21"]],
  // Task 9b: --to-archive publishes frames (preview summary, created note, extra.archive).
  ["body --to-archive --block", "review-round.md", (path) => ["body", path, "2", "--to-archive", "--block", "复核记录（2026-11-30）"], undefined, true],
  ["body --to-archive --keep-latest 1", "two-rounds.md", (path) => ["body", path, "2", "--to-archive", "--keep-latest", "1"], undefined, true],
  ["body --to-archive --all-open --keep-latest 1", "two-rounds.md", (path) => ["body", path, "--to-archive", "--all-open", "--keep-latest", "1"], undefined, true],
  ["body --to-archive --keep-latest 1 keeps the only round", "review-round.md", (path) => ["body", path, "2", "--to-archive", "--keep-latest", "1"]],
  ["body --to-archive into an existing archive", "review-round.md", (path) => ["body", path, "4", "--to-archive", "--block", "复核记录（2026-12-01）"], async (path) => {
    await archivedEvidence(path);
    const argv = ["body", path, "4", "--append", "--body-file", beside(path, "r.md", "**复核记录（2026-12-01）**：帧率 58\n")];
    const applied = await run(argv);
    if (applied.code !== 0) throw new Error(`setup failed: ${applied.stderr}`);
  }, true],
  ["body --from-archive restoring a pointer", "review-round.md", (path) => ["body", path, "2", "--from-archive"], archivedEvidence],
  ["body --relabel of a pointer block (refusal)", "review-round.md", (path) => ["body", path, "2", "--relabel", "外移记录", "--to", "x"], archivedEvidence],
  ["body --drop-block of a pointer block (refusal)", "review-round.md", (path) => ["body", path, "2", "--drop-block", "外移记录"], archivedEvidence],
  ["body --from-archive with the archive gone", "review-round.md", (path) => ["body", path, "2", "--from-archive"], async (path) => {
    await archivedEvidence(path);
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
  ["section --from-archive with the archive gone", "custom-h2.md", (path) => ["section", path, "设计笔记", "--from-archive"], async (path) => {
    await sectionMoved(path);
    rmSync(path.replace(/\.md$/, ".archive.md"));
  }],
  // Task 10b: close with a body backup frame, notes on closed rows, and batches that back bodies up.
  ["close (body backup)", "canonical-clean.md", (path) => ["close", path, "2"], undefined, true],
  ["close --archive-patch (body backup)", "canonical-clean.md", (path) => ["close", path, "3", "--status", "已修", "--archive-patch"], undefined, true],
  ["close --no-criteria (body backup of the whole body)", "canonical-clean.md", (path) => ["close", path, "4", "--no-criteria"], undefined, true],
  ["close --status --criteria with a pipe (body backup)", "canonical-clean.md", (path) => ["close", path, "2", "--status", "延后", "--criteria", "宽度 | 记忆"], undefined, true],
  ["close --note --status (body backup, plan line)", "canonical-clean.md", (path) => ["close", path, "2", "--status", "已修", "--note", "复核：通过"], undefined, false, true],
  ["close a backed-up id again (resume, no changes)", "canonical-clean.md", (path) => ["close", path, "2", "--status", "已修"], closed("2")],
  ["close a backed-up id with its frame gone (W278)", "canonical-clean.md", (path) => ["close", path, "2", "--status", "已修"], closed("2", undefined, true)],
  ["close a backed-up id --criteria-from-body (resume)", "canonical-clean.md", (path) => ["close", path, "2", "--criteria-from-body"], closed("2")],
  ["close a closed id's second note", "canonical-clean.md", (path) => ["close", path, "1", "--note", "复核二"], noted("1", "复核一")],
  ["close a closed id's note again (duplicate, no changes)", "canonical-clean.md", (path) => ["close", path, "1", "--note", "复核一"], noted("1", "复核一")],
  ["close a closed id's note --supersedes", "canonical-clean.md", (path) => ["close", path, "1", "--note", "更正", "--supersedes", "1.1"], noted("1", "复核一")],
  ["close a closed id's note --supersedes again", "canonical-clean.md", (path) => ["close", path, "1", "--note", "再更正", "--supersedes", "1.1"], async (path) => {
    await noted("1", "复核一")(path);
    await noted("1", "更正", ["--supersedes", "1.1"])(path);
  }],
  ["close a backed-up id's note (history in the archive)", "canonical-clean.md", (path) => ["close", path, "2", "--note", "关后复核"], closed("2")],
  ["close batch (body backups)", "canonical-clean.md", (path) => ["close", path, "2", "3"], undefined, true],
  ["close batch --archive-patch with a note (body backups)", "canonical-clean.md", (path) => ["close", path, "2", "4", "--status", "已修", "--note", "批量", "--archive-patch"], undefined, true],
  // Task 10b fix: a stale token meets a refusal planOpenClose returns after the token (the keep-body v3 proof);
  // the stale wording wins, as before. The preview (no token) shows the v3 refusal itself.
  ["close --keep-body --note with a stale token and a failing v3 proof", "appendix-comment.md", (path) => ["close", path, "2", "--keep-body", "--status", "已修", "--note", "x", "--if-plan", `v1:${"0".repeat(64)}`]],
  ["close --keep-body --note with a failing v3 proof", "appendix-comment.md", (path) => ["close", path, "2", "--keep-body", "--status", "已修", "--note", "x"]],
  ["close batch of three (body backups)", "canonical-clean.md", (path) => ["close", path, "2", "3", "4", "--status", "已修"], undefined, true],
];
for (const [label, name, argv, setup, writesFrames, companionPolicy] of OWN_CASES) {
  test.skipIf(skipOnWin32(POSIX_SESSION) || (setup != null || writesFrames === true || companionPolicy === true) && !archiveWrites)(`${label} (${name})`, async () => {
    expect((await session(name, argv, setup, writesFrames ?? false)).toString()).toMatchSnapshot();
  });
}

/** The session on canonical-clean.md matches its snapshot; crlf-bom.md, the same ledger with CRLF line ends and a byte order mark, goes the same way. */
function onBothFixtures(label: string, record: (fixtureName: string) => Promise<Transcript>, skip = skipOnWin32(POSIX_SESSION)) {
  test.skipIf(skip)(label, async () => { expect((await record("canonical-clean.md")).toString()).toMatchSnapshot(); });
  test.skipIf(skip)(`${label} (CRLF, byte order mark)`, async () => {
    expect(likeLf((await record("crlf-bom.md")).toString())).toBe(likeLf((await record("canonical-clean.md")).toString()));
  });
}
for (const [label, argv] of CASES) onBothFixtures(label, (name) => session(name, argv));

// prune: its apply is `--confirm --if-unchanged TOKEN`; the plain runs with
// --confirm alone hit the guard.
/** Apply a previewed `--confirm` command with its token. */
const confirmed = (argv: Argv): Setup => async (path) => {
  const dry = await run([...argv(path), "--dry-run"]);
  const result = await run([...argv(path), "--confirm", "--if-unchanged", tokenOf(dry.stderr)!]);
  if (result.code !== 0) throw new Error(`setup failed: ${dry.stderr}${result.stderr}`);
};
const keptBody = closed("2", "--keep-body");
const PRUNE_CASES: [string, Argv, Setup?, boolean?][] = [
  ["prune a kept body", (path) => ["prune", path, "2"], keptBody],
  ["prune --to-archive of a kept body", (path) => ["prune", path, "2", "--to-archive"], keptBody, true],
  ["prune --to-archive again (no changes)", (path) => ["prune", path, "2", "--to-archive"], async (path) => {
    await keptBody(path);
    await confirmed((at) => ["prune", at, "2", "--to-archive"])(path);
  }],
  ["prune of a body in the archive file (refusal)", (path) => ["prune", path, "2"], closed("2")],
  ["prune --to-archive of a body in the archive file (no changes)", (path) => ["prune", path, "2", "--to-archive"], closed("2")],
  ["prune --to-archive with the archive file gone (W278)", (path) => ["prune", path, "2", "--to-archive"], closed("2", undefined, true)],
  ["prune of an open id (refusal)", (path) => ["prune", path, "3"]],
  ["prune of a missing id (refusal)", (path) => ["prune", path, "99"]],
  ["prune of an id without a kept body (refusal)", (path) => ["prune", path, "1"]],
];
for (const [label, argv, setup, writesFrames] of PRUNE_CASES) {
  test.skipIf(skipOnWin32(POSIX_SESSION) || (setup != null || writesFrames === true) && !archiveWrites)(label, async () => {
    expect((await session("canonical-clean.md", argv, setup, writesFrames ?? false, ["--confirm"])).toString()).toMatchSnapshot();
  });
}
/** `argv` with its `option` value replaced, or the option appended when it has none. */
const withOption = (argv: readonly string[], option: string, value: string) => {
  const at = argv.indexOf(option);
  return at < 0 ? [...argv, option, value] : [...argv.slice(0, at + 1), value, ...argv.slice(at + 2)];
};

test("expunge --to an archive file is refused", async () => {
  const { path } = fresh("canonical-clean.md");
  const before = readFileSync(path);
  const refused = await run(["expunge", path, "1", "--to", join(dirname(path), "x.archive.md"), "--dry-run"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("it is an archive file (*.archive.md), which holds issuemd frames");
  expect(readFileSync(path)).toEqual(before);
});

test.skipIf(skipOnWin32(POSIX_SESSION))("prune's guard refusals", async () => {
  const out = new Transcript(run);
  const { path } = fresh("canonical-clean.md");
  for (const argv of [["prune", path, "2"], ["prune", path, "2", "--dry-run", "--confirm"], ["prune", path, "2", "--confirm"],
    ["prune", path], ["prune", path, "2", "--json"]]) await out.run(path, argv);
  expect(out.toString()).toMatchSnapshot();
});
test("prune of a missing ledger reads 'not found', as reads do (#405)", async () => {
  const missing = await run(["prune", join(root, "missing.md"), "2", "--dry-run"]);
  expect(missing.code).toBe(2);
  expect(missing.stderr).toBe(`issuemd: cannot open '${join(root, "missing.md")}': not found\n`);
});

// Every sync mode. Setups edit the ledger directly.
/** Replace text in the ledger before the session. */
const edited = (...pairs: [string, string][]): Setup => async (path) => {
  let text = readFileSync(path, "utf8");
  for (const [from, to] of pairs) {
    if (!text.includes(from)) throw new Error(`setup failed: '${from}' not in the ledger`);
    text = text.replace(from, to);
  }
  writeFileSync(path, text);
};
const then = (...steps: Setup[]): Setup => async (path) => { for (const step of steps) await step(path); };
const driftedTitle = edited(["| 2 | 未决 | P1 | 侧栏宽度不可调 |", "| 2 | 未决 | P1 | 侧栏宽度可调，已落地 |"]);
const SYNC_CASES: [string, Argv, Setup?][] = [
  ["sync --guide (no changes)", (path) => ["sync", path, "--guide"]],
  ["sync --guide rewriting a block", (path) => ["sync", path, "--guide"], edited(["| 看开放项 | `issuemd list FILE` |\n", ""])],
  ["sync --guide without its section (refusal)", (path) => ["sync", path, "--guide"], edited(["## 状态口径\n", "## 状态\n"])],
  ["sync --guide with a W203 reference", (path) => ["sync", path, "--guide"], edited(["## 怎么用\n\n", "## 怎么用\n\n先读 `## 设计笔记`。\n\n"], ["| 看开放项 | `issuemd list FILE` |\n", ""])],
  ["sync --fix-tables (no changes)", (path) => ["sync", path, "--fix-tables"]],
  ["sync --fix-tables restoring a separator", (path) => ["sync", path, "--fix-tables"], edited(["| # | 状态 | P | 摘要 |\n|---|---|---|---|\n", "| # | 状态 | P | 摘要 |\n"])],
  ["sync --titles (no changes)", (path) => ["sync", path, "--titles"]],
  ["sync --titles with drift (refusal)", (path) => ["sync", path, "--titles"], driftedTitle],
  ["sync --titles --prefer table with progress text (refusal)", (path) => ["sync", path, "--titles", "--prefer", "table"], driftedTitle],
  ["sync --titles --prefer table", (path) => ["sync", path, "--titles", "--prefer", "table"], edited(["| 2 | 未决 | P1 | 侧栏宽度不可调 |", "| 2 | 未决 | P1 | 侧栏宽度固定 |"])],
  ["sync --titles --prefer body --drop-progress", (path) => ["sync", path, "--titles", "--prefer", "body", "--drop-progress"], driftedTitle],
  ["sync --titles --prefer body --move-progress", (path) => ["sync", path, "--titles", "--prefer", "body", "--move-progress"], driftedTitle],
  ["sync --titles --move-progress with undrifted progress (notes)", (path) => ["sync", path, "--titles", "--prefer", "body", "--move-progress"],
    edited(["| 2 | 未决 | P1 | 侧栏宽度不可调 |", "| 2 | 未决 | P1 | 侧栏宽度不可调，已落地 |"], ["### Issue 2: 侧栏宽度不可调", "### Issue 2: 侧栏宽度不可调，已落地"])],
  ["sync --criteria-labels (no changes)", (path) => ["sync", path, "--criteria-labels"]],
  ["sync --criteria-labels of prose (skipped)", (path) => ["sync", path, "--criteria-labels"], edited(["**验收判据**：重启后保持上次宽度。", "**验收标准**：重启后保持上次宽度。"])],
  ["sync --criteria-labels --force", (path) => ["sync", path, "--criteria-labels", "--force"], edited(["**验收判据**：重启后保持上次宽度。", "**验收标准**：重启后保持上次宽度。"])],
  ["sync --criteria-labels of a list", (path) => ["sync", path, "--criteria-labels"], edited(["**验收判据**：重启后保持上次宽度。", "**验收标准**：\n\n1. 重启后保持上次宽度。\n2. 拖拽流畅。"])],
  ["sync --merge-nearby (no changes)", (path) => ["sync", path, "--merge-nearby"]],
  ["sync --merge-nearby folding a supplement", (path) => ["sync", path, "--merge-nearby"], edited(["**验收判据**：重启后保持上次宽度。", "**验收判据**：\n\n**补充判据**：\n\n1. 甲。\n2. 乙。"])],
  ["sync --fix-hashes (no changes)", (path) => ["sync", path, "--fix-hashes"]],
  ["sync --fix-hashes wrapping and skipping", (path) => ["sync", path, "--fix-hashes"], edited(["**根因**：宽度写死在 CSS 变量。", "**根因**：宽度写死在 CSS 变量，见 a1b2c3d4e5f6。"], ["| `npm test` | 128/128 |", "| `npm test` | 128/128 deadbeef1234 |"])],
  ["sync --fix-hashes --require-complete (refusal)", (path) => ["sync", path, "--fix-hashes", "--require-complete"], edited(["**根因**：宽度写死在 CSS 变量。", "**根因**：宽度写死在 CSS 变量，见 a1b2c3d4e5f6。"], ["| `npm test` | 128/128 |", "| `npm test` | 128/128 deadbeef1234 |"])],
  ["sync --expunged (no changes)", (path) => ["sync", path, "--expunged"]],
  ["sync --expunged retiring a deleted row", (path) => ["sync", path, "--expunged"], edited(["| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n", ""])],
  ["sync --blank-lines (no changes)", (path) => ["sync", path, "--blank-lines"]],
  ["sync --blank-lines collapsing a run", (path) => ["sync", path, "--blank-lines"], edited(["## 附录\n\n", "## 附录\n\n说明一。\n\n\n\n说明二。\n\n"])],
  ["sync --archive-lost (no changes)", (path) => ["sync", path, "--archive-lost"]],
  // Pre-open refusals stay in the command, in their order.
  ["sync without a mode", (path) => ["sync", path]],
  ["sync with two modes", (path) => ["sync", path, "--guide", "--titles"]],
  ["sync --require-complete without --fix-hashes", (path) => ["sync", path, "--guide", "--require-complete"]],
  ["sync --prefer without --titles", (path) => ["sync", path, "--guide", "--prefer", "body"]],
  ["sync --titles --prefer other", (path) => ["sync", path, "--titles", "--prefer", "other"]],
];
/** Cases whose setup needs archive writes (an archive file, or a body backup). */
const SYNC_ARCHIVE_CASES: [string, Argv, Setup][] = [
  ["sync --archive-lost with the archive file there (refusal)", (path) => ["sync", path, "--archive-lost"], closed("2")],
  ["sync --archive-lost recording lost pointers", (path) => ["sync", path, "--archive-lost"], closed("2", undefined, true)],
  ["sync --archive-lost with a sibling holding the frames (refusal)", (path) => ["sync", path, "--archive-lost"], async (path) => {
    await closed("2")(path);
    const archive = path.replace(/\.md$/, ".archive.md");
    writeFileSync(path.replace(/\.md$/, ".old.archive.md"), readFileSync(archive));
    rmSync(archive);
  }],
];
for (const [label, argv, setup] of SYNC_CASES) {
  if (!setup) onBothFixtures(label, (name) => session(name, argv));
  // A setup edits LF text, so it runs on the LF fixture only.
  else test.skipIf(skipOnWin32(POSIX_SESSION))(label, async () => { expect((await session("canonical-clean.md", argv, setup)).toString()).toMatchSnapshot(); });
}
for (const [label, argv, setup] of SYNC_ARCHIVE_CASES) {
  test.skipIf(!archiveWrites)(label, async () => {
    expect((await session("canonical-clean.md", argv, setup)).toString()).toMatchSnapshot();
  });
}
// #2's evidence pointer sits in its kept body and the archive is gone, so
// nothing is recorded as lost and the next command is the reopen.
test.skipIf(!archiveWrites)("sync --archive-lost with only a kept body left (reopen nextCommand)", async () => {
  const setup = then(archivedEvidence, closed("2", "--keep-body", true));
  expect((await session("review-round.md", (path) => ["sync", path, "--archive-lost"], setup)).toString()).toMatchSnapshot();
  // The case must reach the reopen branch, not only match.
  const { path } = fresh("review-round.md");
  await setup(path);
  const preview = await run(["sync", path, "--archive-lost", "--dry-run", "--json"]);
  expect((JSON.parse(preview.stdout) as { nextCommand?: string }).nextCommand).toBe(`issuemd reopen ${ledgerArgument(path)} 2`);
});

test("the confirm guard refuses before the ledger opens, with the policy's wording", () => {
  const missing = join(root, "missing.md");
  const context: RunContext = { argv: [], reads: [], file: missing };
  const planner = () => { throw new Error("the planner must not run"); };
  const guard = (confirm: boolean) => ({ kind: "confirm" as const, confirm, choose: "choose\n", needsToken: "needs\n", tokenWithoutConfirm: "belongs\n" });
  const gated: RunContext = { ...context, gate: { ledger: "x" } };
  expect(executeWrite(context, missing, false, { guard: guard(false) }, planner, {}).stderr).toBe("choose\n");
  expect(executeWrite(context, missing, true, { guard: guard(true) }, planner, {}).stderr).toBe("choose\n");
  expect(executeWrite(context, missing, false, { guard: guard(true) }, planner, {}).stderr).toBe("needs\n");
  expect(executeWrite(gated, missing, true, { guard: guard(false) }, planner, {}).stderr).toBe("belongs\n");
  // Past the guard, an input refusal comes next, still before the open.
  expect(executeWrite(context, missing, true, { guard: guard(false) }, planner, { code: 2, stdout: "", stderr: "late\n" }).stderr).toBe("late\n");
  expect(executeWrite(gated, missing, false, { guard: guard(true) }, planner, { code: 2, stdout: "", stderr: "late\n" }).stderr).toBe("late\n");
});

test("a ledger changed between read and write is refused with the no-frame wording", async () => {
  const { path } = fresh("canonical-clean.md");
  let changed = false;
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

// body --from-manifest: its plan token gates the apply.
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

for (const [label, items] of Object.entries(MANIFEST_ITEMS)) {
  onBothFixtures(`body --from-manifest: ${label}`, async (name) => {
    const out = new Transcript(run);
    const { path } = fresh(name);
    const argv = ["body", path, "--from-manifest", manifestBeside(path, items)];
    const token = planFrom(await out.run(path, [...argv, "--dry-run"]), await out.run(path, [...argv, "--dry-run", "--json"]));
    // Refusals before the open: no flag, both flags, a malformed token; then a well-formed token that is not this plan's.
    for (const flags of [[], ["--dry-run", "--if-plan", "v1:x"], ["--if-plan", "v1:x"], ["--if-plan", `v1:${"0".repeat(64)}`]]) await out.run(path, [...argv, ...flags]);
    expect(Buffer.compare(readFileSync(path), fixture(name))).toBe(0);
    if (token) {
      await out.run(path, [...argv, "--if-plan", token]);
      out.note("the same apply with --json, on a fresh copy");
      const copy = fresh(name);
      const own = ["body", copy.path, "--from-manifest", manifestBeside(copy.path, items)];
      const planned = planFrom(await run([...own, "--dry-run"]), await run([...own, "--dry-run", "--json"]));
      await out.run(copy.path, [...own, "--if-plan", planned!, "--json"]);
    }
    return out;
  }, skipOnWin32(WIN32.manifest));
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

// close --note previews print a plan token bound to the ledger's identity.
const CLOSE_PLANS: [string, Argv, Setup?][] = [
  ["an open id with --note (body backup)", (path) => ["close", path, "2", "--status", "已修", "--note", "复核：通过"]],
  ["an open id with --note-file --drop-body", (path) => ["close", path, "3", "--status", "已修", "--drop-body", "--note-file", beside(path, "n.md", "第一行\n第二行\n")]],
  ["an open id with --note --keep-body", (path) => ["close", path, "4", "--status", "延后", "--keep-body", "--note", "保留正文"]],
  ["a closed id's note", (path) => ["close", path, "1", "--note", "复核：仍然通过"]],
  ["a closed id's note --supersedes", (path) => ["close", path, "1", "--note", "更正", "--supersedes", "1.1"], noted("1", "复核一")],
];
for (const [label, argv, setup] of CLOSE_PLANS) {
  test.skipIf(!archiveWrites)(`close --if-plan: ${label}`, async () => {
    const out = new Transcript(run);
    for (const json of [false, true]) {
      const { path } = fresh("canonical-clean.md");
      if (setup) await setup(path);
      const at = argv(path);
      if (json) out.note("with --json, on a fresh copy");
      const text = await out.run(path, [...at, "--dry-run"]);
      const preview = await out.run(path, [...at, "--dry-run", "--json"]);
      const planned = planOf(text.stderr);
      expect(planned).toBeDefined();
      expect((JSON.parse(preview.stdout) as { plan?: string }).plan).toBe(planned);
      expect((await out.run(path, [...at, "--if-plan", planned!, ...(json ? ["--json"] : [])])).code).toBe(0);
      // Replaying the token after it landed is a stale plan (exit 4).
      expect((await out.run(path, [...at, "--if-plan", planned!])).code).toBe(4);
    }
    expect(out.toString()).toMatchSnapshot();
  });
  test.skipIf(!archiveWrites)(`close --if-plan: ${label}: a token applies only to the ledger it was previewed on`, async () => {
    const previewed = fresh("canonical-clean.md"), twin = fresh("canonical-clean.md");
    for (const { path } of [previewed, twin]) if (setup) await setup(path);
    expect(readFileSync(twin.path)).toEqual(readFileSync(previewed.path));
    const planned = planOf((await run([...argv(previewed.path), "--dry-run"])).stderr)!;
    expect(planned).toMatch(/^v2:2026-12-08:[0-9a-f]{64}$/);
    const before = [fileText(twin.path), archiveText(twin.path)];
    const refused = await run([...argv(twin.path), "--if-plan", planned]);
    expect({ code: refused.code, stdout: refused.stdout, reason: refused.meta?.retry?.reason }).toEqual({ code: 4, stdout: "", reason: "plan-changed" });
    expect([fileText(twin.path), archiveText(twin.path)]).toEqual(before);
    const landed = await run([...argv(previewed.path), "--if-plan", planned]);
    expect({ code: landed.code, stderr: landed.code === 0 ? "" : landed.stderr }).toEqual({ code: 0, stderr: "" });
  });
}

test("close --if-plan wraps a 2/3 refusal as a retryable 4 with its lead line, and leaves a `done` result alone", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const lead = "issuemd x: --if-plan no longer matches a safe candidate\n";
  const policy = (given?: string) => ({ guard: { kind: "none" as const }, planToken: given != null ? { given } : {}, wrapIfPlanFailure: { lead, already: / --if-plan no longer matches/ } });
  const refusal = { code: 3, stdout: "", stderr: "issuemd x: no\n" };
  const wrapped = executeWrite(context, path, false, policy("v1:x"), () => refusal, {});
  expect(wrapped.code).toBe(4);
  expect(wrapped.stderr).toBe(lead + refusal.stderr);
  expect(wrapped.meta?.retry?.reason).toBe("plan-changed");
  // Without a given token nothing is wrapped; a `done` result never is.
  expect(executeWrite(context, path, false, policy(), () => refusal, {})).toBe(refusal);
  expect(executeWrite(context, path, false, policy("v1:x"), () => ({ done: refusal }), {})).toBe(refusal);
  // A planner-made token: compared with the given one before the commit (stale → 4), and put on a preview's meta.
  const stale = executeWrite(context, path, false, policy("v1:other"), () => ({ change: { edits: [] }, gate: {}, token: { value: "v1:mine", stale: "issuemd x: --if-plan no longer matches the plan\n" } }), {});
  expect(stale.code).toBe(4);
  expect(stale.stderr).toBe("issuemd x: --if-plan no longer matches the plan\n");
  const preview = executeWrite(context, path, true, policy(), () => ({ change: { edits: [] }, gate: { report: "plan: v1:mine\n" }, token: { value: "v1:mine", stale: "x\n" } }), {});
  expect(preview.code).toBe(0);
  expect(preview.meta?.plan).toBe("v1:mine");
  expect(Buffer.compare(readFileSync(path), fixture("canonical-clean.md"))).toBe(0);
});

// The manifest and its item files are read again under the lock: an edit or a
// removal after the plan check is refused, with nothing written.
for (const [label, change, input] of [
  ["a manifest edited", (m: string) => writeFileSync(m, readFileSync(m, "utf8") + "\n"), "m.json"],
  ["a manifest removed", (m: string) => rmSync(m), "m.json"],
  ["an item file edited", (m: string) => writeFileSync(join(dirname(m), "item-0.md"), "**复核记录**：改了\n"), "item-0.md"],
  ["an item file removed", (m: string) => rmSync(join(dirname(m), "item-0.md")), "item-0.md"],
] as const) {
  test.skipIf(skipOnWin32(WIN32.manifest))(`body --append --from-manifest: ${label} under the lock is refused`, async () => {
    const { dir, path } = fresh("canonical-clean.md");
    const m = manifestBeside(path, [{ id: "2", body: "**复核记录**：通过\n" }]);
    const argv = ["body", path, "--append", "--from-manifest", m];
    const planned = planOf((await run([...argv, "--dry-run"])).stderr);
    expect(planned).toBeDefined();
    let locked = 0;
    const out = await withHook((stage) => { if (stage === "ledger-only-locked" && ++locked === 1) change(m); }, () => run([...argv, "--if-plan", planned!]));
    expect(locked).toBe(1);
    expect({ code: out.code, stdout: out.stdout, stderr: out.stderr, reason: out.meta?.retry?.reason }).toEqual({
      code: 4, stdout: "", reason: "inputs-changed",
      stderr: `issuemd body --append --from-manifest: input '${input === "m.json" ? m : join(realpathSync(dir), input)}' changed while applying; re-run --dry-run\nsnapshot: null (current; re-run the preview)\n`,
    });
    expect(Buffer.compare(readFileSync(path), fixture("canonical-clean.md"))).toBe(0);
    expect(archiveText(path)).toBeNull();
  });
}

test("an apply with a given token but nothing to compare it with is a misconfiguration", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const planner = () => ({ change: { edits: [] }, gate: {} });
  expect(() => executeWrite(context, path, false, { guard: { kind: "none" }, planToken: { given: "v1:x" } }, planner, {}))
    .toThrow("a given plan token needs a token to compare");
  // A preview with no token, and an apply with no given token, are fine.
  expect(executeWrite(context, path, true, { guard: { kind: "none" }, planToken: {} }, planner, {}).code).toBe(0);
  expect(Buffer.compare(readFileSync(path), fixture("canonical-clean.md"))).toBe(0);
});

test("every policy/plan misconfiguration stops before a write with an internal-error message", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const internal = "issuemd internal error: the write policy does not fit the plan: ";
  const plain = () => ({ change: { edits: [] }, gate: {} });
  const ungated = () => ({ change: { edits: [] }, gate: {}, ungatedPreview: { report: "", warnings: [] } });
  const cases: [string, boolean, ApplyPolicy, () => object][] = [
    ["a given plan token needs a token to compare", false, { guard: { kind: "none" }, planToken: { given: "v1:x" } }, plain],
    ["a plan token that gates the apply needs a token", true, { guard: { kind: "none" }, planToken: { gatesApply: true } }, plain],
    ["an ungated preview needs a plan token", true, { guard: { kind: "none" }, planToken: {} }, ungated],
    ["a plan token that gates the apply cannot come with an ungated preview", true,
      { guard: { kind: "none" }, planToken: { gatesApply: true, compute: () => "v1:t", stale: "x\n" } }, ungated],
    ["an ungated plan takes no plan token", false, { guard: { kind: "none" }, planToken: {} },
      () => ({ change: { edits: [] }, gate: { none: true, refuse: () => undefined, report: "", receipt: "" } })],
  ];
  for (const [what, dryRun, policy, planner] of cases) {
    expect(() => executeWrite(context, path, dryRun, policy, planner as never, {}), what).toThrow(internal + what);
  }
  expect(Buffer.compare(readFileSync(path), fixture("canonical-clean.md"))).toBe(0);
});

test("a computed plan token comes with its stale wording (checked statically)", () => {
  const compute = () => "t";
  // @ts-expect-error compute without stale
  const missing: ApplyPolicy["planToken"] = { compute };
  // @ts-expect-error stale without compute
  const orphan: ApplyPolicy["planToken"] = { stale: "x\n" };
  const paired: ApplyPolicy["planToken"] = { compute, stale: "x\n" };
  expect([missing, orphan, paired].length).toBe(3);
});

test.skipIf(skipOnWin32(WIN32.manifest))("snap.recapture() reads the manifest and its items again, as the open captured them", () => {
  const { path } = fresh("canonical-clean.md");
  const m = manifestBeside(path, [{ id: "2", body: "一\n" }]);
  const item = join(dirname(m), "item-0.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const snap = openWriteSnapshot(context, path, true, { manifest: { path: m, verb: "issuemd x", kind: "body" } });
  if ("code" in snap) throw new Error(snap.stderr);
  const opened = snap.input(m, { manifest: true });
  expect(opened.items.map(({ id, bytes }) => [id, bytes.toString()])).toEqual([["2", "一\n"]]);
  const manifest = readFileSync(m);
  expect(opened.manifestBytes.equals(manifest)).toBe(true);
  // Each call reads anew: a change shows, and so does its undoing.
  expect(snap.recapture().changedBodyInput()).toBeUndefined();
  writeFileSync(item, "二\n");
  expect(snap.recapture().changedBodyInput()).toBe(realpathSync(item));
  writeFileSync(item, "一\n");
  expect(snap.recapture().changedBodyInput()).toBeUndefined();
  writeFileSync(m, "[]");
  expect(snap.recapture().changedBodyInput()).toBe(m);
  writeFileSync(m, manifest);
  rmSync(item);
  expect(snap.recapture().changedBodyInput()).toBe(join(realpathSync(dirname(m)), "item-0.md"));
  expect(snap.recapture().identityKey()).toEqual(snap.identityKey());
  // Only the manifest the snapshot was opened with can be read.
  expect(() => snap.input(item, { manifest: true })).toThrow("the snapshot was not opened with the manifest");
});

// compact: its token is a v3 intent (sections), an e1 intent (review rounds)
// or a v2 whole-ledger token (nothing to move).
/** A canonical v3 intent dated 2000-01-01: it decodes, so the date window refuses it. */
const OLD_INTENT = `v3:2000-01-01:${Buffer.from(JSON.stringify({ snapshot: "0".repeat(16), items: [] })).toString("base64url")}:${"0".repeat(64)}`;
const COMPACT_CASES: [string, string, Argv][] = [
  ["--bodies keep-latest=1", "two-rounds.md", (path) => ["compact", path, "--bodies", "keep-latest=1"]],
  ["--section", "custom-h2.md", (path) => ["compact", path, "--section", "设计笔记"]],
  ["both kinds at once", "compact-all.md", (path) => ["compact", path, "--bodies", "keep-latest=1", "--section", "设计笔记"]],
  ["nothing to move (no changes)", "canonical-clean.md", (path) => ["compact", path, "--bodies", "keep-latest=5"]],
  ["a missing section (refusal)", "custom-h2.md", (path) => ["compact", path, "--section", "不存在的节"]],
];
for (const [label, name, argv] of COMPACT_CASES) {
  test.skipIf(!archiveWrites)(`compact: ${label} (${name})`, async () => {
    const out = new Transcript(run);
    const { path } = fresh(name);
    const at = argv(path);
    const planned = planFrom(await out.run(path, [...at, "--dry-run"]), await out.run(path, [...at, "--dry-run", "--json"]));
    for (const probe of [
      // Refusals before the open, in their order: --if-unchanged, neither or both flags, a malformed token, an
      // intent outside its date window, bad --bodies/--keep.
      [...at, "--dry-run", "--if-unchanged", "x"], at, [...at, "--dry-run", "--if-plan", "v1:x"], [...at, "--if-plan", "v1:x"], [...at, "--if-plan", OLD_INTENT],
      // A second, different --bodies is refused since #403; the probes replace the value instead.
      [...withOption(at, "--bodies", "keep-latest=x"), "--if-plan", OLD_INTENT], [...withOption(at, "--bodies", "keep-latest=0"), "--dry-run"],
      ["compact", path, "--dry-run", "--keep", "x"],
      // Well-formed tokens that are not this plan's: v1 and v2 whole-ledger tokens, and an intent with a bad checksum.
      [...at, "--if-plan", `v1:${"0".repeat(64)}`], [...at, "--if-plan", `v2:2026-12-08:${"0".repeat(64)}`],
      ...(planned ? [[...at, "--if-plan", planned.replace(/[0-9a-f]{64}$/, "1".repeat(64))]] : []),
    ]) await out.run(path, probe);
    expect(Buffer.compare(readFileSync(path), fixture(name))).toBe(0);
    if (planned) {
      // The apply, then a replay of its token: an intent whose moves are gone (exit 4), or the same no-op.
      await out.run(path, [...at, "--if-plan", planned]);
      await out.run(path, [...at, "--if-plan", planned, "--json"]);
      out.note("the same apply with --json, on a fresh copy");
      const copy = fresh(name);
      const own = argv(copy.path);
      const again = planFrom(await run([...own, "--dry-run"]), await run([...own, "--dry-run", "--json"]));
      await out.run(copy.path, [...own, "--if-plan", again!, "--json"]);
    }
    expect(out.toString()).toMatchSnapshot();
  });
}


// An apply that meets a ledger race before publishing replans (the executor's
// `replan`, at most three lock attempts in all).
const unrelated = (path: string, attempt: number) => {
  const text = readFileSync(path, "utf8");
  writeFileSync(path, text.replace("## 附录", `<!-- unrelated ${attempt} -->\n\n## 附录`));
};
const REVIEWED = "**复核记录（2026-11-28）**：初测失败。";
for (const [label, race, outcome] of [
  ["an unrelated edit once", (path: string, attempt: number) => { if (attempt === 1) unrelated(path, attempt); },
    { attempts: 2, code: 0, reason: undefined }],
  ["an unrelated edit on every attempt", unrelated, { attempts: 3, code: 4, reason: "ledger-changed" }],
  ["an edit to the reviewed round", (path: string, attempt: number) => {
    if (attempt === 1) writeFileSync(path, readFileSync(path, "utf8").replace("初测失败。", "初测失败，已改写。"));
  }, { attempts: 1, code: 4, reason: "plan-changed" }],
] as const) {
  test.skipIf(!archiveWrites)(`compact: a pre-publish race (${label}) replans`, async () => {
    for (const json of [false, true]) {
      const { path } = fresh("two-rounds.md");
      const at = ["compact", path, "--bodies", "keep-latest=1"];
      const planned = planOf((await run([...at, "--dry-run"])).stderr);
      expect(planned).toMatch(/^e1:2026-12-08:/);
      let attempts = 0, raced = "";
      const out = await withHook((stage) => { if (stage === "ledger-locked") { race(path, ++attempts); raced = readFileSync(path, "utf8"); } },
        () => run([...at, "--if-plan", planned!, ...(json ? ["--json"] : [])]));
      const reason = json ? (JSON.parse(out.stdout) as { reason?: string }).reason : out.meta?.retry?.reason;
      expect({ attempts, code: out.code, reason }).toEqual(outcome);
      if (outcome.code === 0) {
        // The move landed on the newer bytes: the other edit is kept, the round is in the archive only.
        const ledger = readFileSync(path, "utf8");
        expect(ledger).toContain("<!-- unrelated 1 -->");
        expect(ledger).not.toContain(REVIEWED);
        expect(ledger).toContain("**复核记录（2026-11-30）**：复测 3 次通过。");
        expect(ledger).toMatch(/issuemd:archived kind=evidence key=2 /);
        expect(archiveText(path)).toContain(REVIEWED);
        expect(json ? (JSON.parse(out.stdout) as { report: string }).report : out.stderr).toMatch(/applied on newer bytes \(preview snapshot [0-9a-f]{16} → [0-9a-f]{16}\)/);
      } else {
        // Refused: only the other writer's edits are in the ledger, and no archive was made.
        expect(readFileSync(path, "utf8")).toBe(raced);
        expect(raced).toContain("初测失败");
        expect(archiveText(path)).toBeNull();
        expect(out.stderr).toContain(outcome.reason === "ledger-changed" ? "changed after it was read" : "issuemd compact: the reviewed move changed (#2 复核记录（2026-11-28）: changed); re-run --dry-run\n");
        if (json) expect(JSON.parse(out.stdout)).toMatchObject({ ok: false, code: 4 });
        else expect(out.stdout).toBe("");
      }
    }
  });
}

test.skipIf(!archiveWrites)("a pre-publish race replans a plan that asks to, up to its attempts", () => {
  const frame: FrameInput = { kind: "body", key: "2", date: "2026-12-01", payload: ["", "**现象**：侧栏固定 240px，无法拖拽。"] };
  const sha16 = payloadSha(frame.payload).slice(0, 16);
  const attempt = (races: number, replan?: { attempts: number }) => {
    const { path } = fresh("canonical-clean.md");
    const context: RunContext = { argv: [], reads: [], file: path };
    let planned = 0, locked = 0;
    __setTestHook((stage) => { if (stage === "ledger-locked" && ++locked <= races) unrelated(path, locked); });
    try {
      const result = executeWrite(context, path, false, { guard: { kind: "none" }, sourceGate: false }, (snap) => {
        planned++;
        return {
          change: { candidate: setArchivedPointer(snap.source.loaded.lines, snap.source.ledger, "2", sha16) },
          frames: [frame],
          gate: { allowPrePublishReplan: true },
          ...(replan ? { replan } : {}),
        };
      }, {});
      return { code: result.code, reason: result.meta?.retry?.reason, planned, locked, landed: readFileSync(path, "utf8").includes(`sha256=${sha16}`) };
    } finally {
      __setTestHook(undefined);
    }
  };
  expect(attempt(1, { attempts: 3 })).toEqual({ code: 0, reason: undefined, planned: 2, locked: 2, landed: true });
  expect(attempt(5, { attempts: 3 })).toEqual({ code: 4, reason: "ledger-changed", planned: 3, locked: 3, landed: false });
  // Without `replan` the race is refused on the first attempt.
  expect(attempt(1)).toEqual({ code: 4, reason: "ledger-changed", planned: 1, locked: 1, landed: false });
});

test("a refusal that ranks after the plan token runs after the compare, before the commit", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const late = { code: 3, stdout: "", stderr: "issuemd x: cannot become an archive frame\n" };
  const planner = () => ({ change: { edits: [] }, gate: {}, token: { value: "v1:mine", stale: "issuemd x: stale\n" }, afterToken: () => late });
  const policy = (given?: string): ApplyPolicy => ({ guard: { kind: "none" }, planToken: given != null ? { given } : {} });
  expect(executeWrite(context, path, false, policy("v1:other"), planner, {}).stderr).toBe("issuemd x: stale\n");
  expect(executeWrite(context, path, false, policy("v1:mine"), planner, {})).toBe(late);
  expect(executeWrite(context, path, true, policy(), planner, {})).toBe(late);
});

// A replan re-runs compact's argv checks, the intent's date window included:
// the date moves two days at the first lock, so the replanned attempt refuses.
test.skipIf(!archiveWrites)("compact: a replan rechecks the date window of the token", async () => {
  const { path } = fresh("two-rounds.md");
  const at = ["compact", path, "--bodies", "keep-latest=1"];
  // pinnedDate restores the date after the test.
  process.env.ISSUEMD_TEST_DATE = "2026-12-01";
  const planned = planOf((await run([...at, "--dry-run"])).stderr);
  expect(planned).toMatch(/^e1:2026-12-01:/);
  let attempts = 0;
  const out = await withHook((stage) => {
    if (stage !== "ledger-locked" || ++attempts !== 1) return;
    unrelated(path, attempts);
    process.env.ISSUEMD_TEST_DATE = "2026-12-03";
  }, () => run([...at, "--if-plan", planned!]));
  expect({ attempts, code: out.code, stdout: out.stdout, reason: out.meta?.retry?.reason }).toEqual({ attempts: 1, code: 4, stdout: "", reason: "plan-changed" });
  expect(out.stderr).toContain("outside the accepted window");
  expect(readFileSync(path, "utf8")).toBe(fixture("two-rounds.md").toString("utf8").replace("## 附录", "<!-- unrelated 1 -->\n\n## 附录"));
  expect(archiveText(path)).toBeNull();
});

test.skipIf(!archiveWrites)("a thunk input is built again for every replanned attempt", () => {
  const frame: FrameInput = { kind: "body", key: "2", date: "2026-12-01", payload: ["", "**现象**：侧栏固定 240px，无法拖拽。"] };
  const sha16 = payloadSha(frame.payload).slice(0, 16);
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const late = { code: 4, stdout: "", stderr: "issuemd x: the preview date is outside the accepted window\n" };
  let built = 0, locked = 0;
  __setTestHook((stage) => { if (stage === "ledger-locked") unrelated(path, ++locked); });
  try {
    const result = executeWrite(context, path, false, { guard: { kind: "none" }, sourceGate: false }, (snap) => ({
      change: { candidate: setArchivedPointer(snap.source.loaded.lines, snap.source.ledger, "2", sha16) },
      frames: [frame], gate: { allowPrePublishReplan: true }, replan: { attempts: 3 },
    }), { thunk: () => (++built === 1 ? {} : late) });
    expect({ result, built, locked }).toEqual({ result: late, built: 2, locked: 1 });
  } finally {
    __setTestHook(undefined);
  }
});

test("compact's identity binding comes from the opened path, as before", () => {
  const { dir, path } = fresh("canonical-clean.md");
  const link = join(dir, "link.md");
  symlinkSync(path, link);
  const context: RunContext = { argv: [], reads: [], file: link };
  const snap = openWriteSnapshot(context, link, true);
  if ("code" in snap) throw new Error(snap.stderr);
  expect(snap.source.loaded.path).toBe(realpathSync(path));
  // With the given path gone, ledgerIdentity resolves it through its real
  // directory (where `new --create` would put it, first-run spec §3); the
  // opened path still resolves to the target.
  rmSync(link);
  expect(snap.openedIdentityKey().real).toBe(realpathSync(path));
  expect(snap.identityKey().real).toBe(join(realpathSync(dir), "link.md"));
});

// expunge publishes its --to target before the ledger (phase
// "before-ledger"); adopt has no commit gate and writes its --report after the
// ledger and on a preview. The transcript shows the target and report files.
const toOf = (path: string) => join(dirname(path), "gone.md");
const reportPathOf = (path: string, name = "report.txt") => join(dirname(path), name);
/** Preview (plain and --json), then apply with the preview's token. */
const previewThenApply = (argv: Argv) => async (runner: Runner, path: string): Promise<CliResult[]> => {
  const dry = await runner([...argv(path), "--dry-run"]);
  const json = await runner([...argv(path), "--dry-run", "--json"]);
  const token = tokenOf(dry.stderr);
  return [dry, json, ...(token ? [await runner([...argv(path), "--if-unchanged", token])] : [])];
};

const expungeOf = (...ids: string[]) => (path: string) => ["expunge", path, ...ids, "--to", toOf(path)];
const expunged = (...ids: string[]): Setup => async (path) => applied(expungeOf(...ids)(path));
const EXPUNGE_CASES: [string, Argv, Setup?][] = [
  ["expunge creating the --to file", expungeOf("1")],
  ["expunge of two ids", expungeOf("1", "5")],
  ["expunge appending to the --to file", expungeOf("5"), expunged("1")],
  ["expunge with its rows already in the --to file (a rerun after a crash)", expungeOf("1"), async (path) => {
    const before = readFileSync(path);
    await expunged("1")(path);
    writeFileSync(path, before);
  }],
  ["expunge of a closed id with a kept body (attachments)", expungeOf("2"), closed("2", "--keep-body")],
  ["expunge of an open id (refusal)", expungeOf("2")],
  ["expunge of a missing id (refusal)", expungeOf("99")],
  ["expunge of an expunged id (refusal)", expungeOf("1"), then(expunged("1"), async (path) => rmSync(toOf(path)))],
  ["expunge --to the ledger itself (refusal)", (path) => ["expunge", path, "1", "--to", path]],
  ["expunge --to a ledger (refusal)", (path) => ["expunge", path, "1", "--to", beside(path, "other.md", fixture("canonical-clean.md").toString("utf8"))]],
  ["expunge --to a file with another table (refusal)", (path) => ["expunge", path, "1", "--to", beside(path, "gone.md", "# x\n\n| a | b |\n|---|---|\n")]],
  ["expunge --to in a missing directory (refusal)", (path) => ["expunge", path, "1", "--to", join(dirname(path), "nope", "gone.md")]],
];
/** Record `steps` on a fresh copy. */
async function recorded(out: Transcript, fixtureName: string, steps: Steps, setup?: Setup): Promise<void> {
  const { path } = fresh(fixtureName);
  if (setup) await setup(path);
  await steps((argv) => out.run(path, argv), path);
}
for (const [label, argv, setup] of EXPUNGE_CASES) {
  test.skipIf(skipOnWin32(POSIX_SESSION) || setup != null && !archiveWrites)(label, async () => {
    const out = new Transcript(run);
    await recorded(out, "canonical-clean.md", previewThenApply(argv), setup);
    expect(out.toString()).toMatchSnapshot();
  });
}
test.skipIf(skipOnWin32(POSIX_SESSION))("expunge's pre-open refusals and --json apply", async () => {
  const out = new Transcript(run);
  await recorded(out, "canonical-clean.md", async (runner, path) => {
    const at = expungeOf("1")(path);
    const token = tokenOf((await run([...at, "--dry-run"])).stderr)!;
    const results: CliResult[] = [];
    for (const argv of [["expunge", path], ["expunge", path, "1"], ["expunge", path, "1", "--to", ""], at, [...at, "--json"], [...at, "--if-unchanged", token, "--json"]]) results.push(await runner(argv));
    return results;
  });
  out.note("a CRLF ledger with a byte order mark");
  await recorded(out, "crlf-bom.md", previewThenApply(expungeOf("5")));
  expect(out.toString()).toMatchSnapshot();
});

// A target write that lands before the ledger write may be durable, but the
// export is checked again immediately before the source rename. The user must
// inspect it and re-preview rather than assume a rerun is harmless.
const touched = (path: string) => writeFileSync(path, readFileSync(path, "utf8") + "\n");
for (const [label, stage, act, outcome] of [
  ["throws", "ledger-write", () => { throw Object.assign(new Error("disk on fire"), { code: "EIO" }); },
    { code: 2, reason: undefined, target: true, says: "the ledger was not changed: EIO: disk on fire" }],
  ["meets a changed ledger", "ledger-write", touched,
    { code: 4, reason: "ledger-changed", target: true, says: "changed after it was read; the ledger was not changed; inspect the export" }],
  ["meets a ledger changed before the target", "expunge-locked", touched,
    { code: 4, reason: "ledger-changed", target: false, says: "changed after it was read" }],
  // A lost lock before the target writes nothing; after the target landed it names where the rows are.
  ["loses its lock before the target", "expunge-locked", (path: string) => rmSync(lockPath(path)),
    { code: 4, reason: "lock-lost", target: false, says: "nothing written" }],
  ["loses its lock after the target landed", "ledger-write", (path: string) => rmSync(lockPath(path)),
    { code: 4, reason: "lock-lost", target: true, says: "the ledger was not changed; inspect the export" }],
] as const) {
  test.skipIf(skipOnWin32(POSIX_SESSION))(`expunge whose ledger write ${label}`, async () => {
    const { path } = fresh("canonical-clean.md");
    const argv = expungeOf("1")(path);
    const token = tokenOf((await run([...argv, "--dry-run"])).stderr)!;
    let hit = 0;
    const failed = await withHook((at) => { if (at === stage && ++hit === 1) act(path); }, () => run([...argv, "--if-unchanged", token]));
    expect(hit).toBe(1);
    expect({ code: failed.code, stdout: failed.stdout, reason: failed.meta?.retry?.reason }).toEqual({ code: outcome.code, stdout: "", reason: outcome.reason });
    expect(failed.stderr).toContain(outcome.says);
    // The ledger holds #1 still, plus the other writer's edit if there was one; the target exists only when it landed.
    const ledger = fixture("canonical-clean.md").toString("utf8");
    expect(readFileSync(path, "utf8")).toBe(act === touched ? `${ledger}\n` : ledger);
    const target = fileText(toOf(path));
    if (outcome.target) {
      expect(target).toContain("| 1 |");
      expect(failed.stderr).toContain(toOf(path));
    } else expect(target).toBeNull();
    // A rerun from a fresh preview lands, and does not append rows it finds in the target.
    const again = tokenOf((await run([...argv, "--dry-run"])).stderr);
    expect(again).toBeDefined();
    const rerun = await run([...argv, "--if-unchanged", again!]);
    expect({ code: rerun.code, stderr: rerun.code === 0 ? "" : rerun.stderr }).toEqual({ code: 0, stderr: "" });
    expect(readFileSync(path, "utf8")).not.toContain("| 1 | 已修 |");
    expect(fileText(toOf(path))!.match(/^\| 1 \|/gm)).toHaveLength(1);
    expect(existsSync(lockPath(path))).toBe(false);
  });
}

const DUPLICATED = (text: string) => text.replace("| 22 | 输入框焦点丢失 |", "| 1 | 输入框焦点丢失 |");
const ADOPT_FIXTURES = ["orca-shaped.md", "cafe-shaped.md", "canonical-clean.md", "crlf-bom.md"];
for (const name of ADOPT_FIXTURES) {
  test.skipIf(skipOnWin32(POSIX_SESSION))(`adopt (${name}), its report files included`, async () => {
    const out = new Transcript(run);
    await recorded(out, name, async (runner, path) => {
      const dry = await runner(["adopt", path, "--dry-run"]);
      const token = tokenOf(dry.stderr);
      const results = [dry];
      for (const argv of [["--dry-run", "--json"],
        // The preview writes its report; a second preview may not overwrite it.
        ["--dry-run", "--report", reportPathOf(path)], ["--dry-run", "--report", reportPathOf(path)], ["--dry-run", "--report", path],
        ...(token ? [["--if-unchanged", token]] : []),
        // Applied (or already canonical): a rerun changes nothing and still writes its report.
        ["--report", reportPathOf(path, "r2.txt")], ["--json"]]) results.push(await runner(["adopt", path, ...argv]));
      return results;
    });
    out.note("applied with --json and --report, on a fresh copy");
    await recorded(out, name, async (runner, path) => [await runner(["adopt", path, "--json", "--report", reportPathOf(path, "r2.txt")]), await runner(["adopt", path])]);
    expect(out.toString()).toMatchSnapshot();
  });
}
test.skipIf(skipOnWin32(POSIX_SESSION))("adopt refusing a converted ledger with errors (source lines mapped back)", async () => {
  const out = new Transcript(run);
  await recorded(out, "orca-shaped.md", async (runner, path) => [
    await runner(["adopt", path, "--dry-run", "--report", reportPathOf(path)]), await runner(["adopt", path]), await runner(["adopt", path, "--json"]),
  ], async (path) => writeFileSync(path, DUPLICATED(readFileSync(path, "utf8"))));
  expect(out.toString()).toMatchSnapshot();
});
test.skipIf(skipOnWin32(POSIX_SESSION))("adopt's report written after a failed apply's receipt", async () => {
  const out = new Transcript(run);
  await recorded(out, "orca-shaped.md", async (runner, path) => {
    // The report's directory does not exist: the ledger is written, then the report fails after the receipt.
    const report = join(dirname(path), "nope", "r.txt");
    return [await runner(["adopt", path, "--report", report]), await runner(["adopt", path, "--dry-run", "--report", report])];
  });
  expect(out.toString()).toMatchSnapshot();
});

test("an ungated plan writes a preview-too target on a preview, and an after-ledger one after the apply", () => {
  const { dir, path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const report = join(dir, "r.txt");
  const planner = (snap: import("../../src/write/snapshot.js").WriteSnapshot) => ({
    change: { candidate: [...snap.source.loaded.lines.slice(0, -1)] },
    gate: { none: true as const, refuse: () => undefined, report: "R\n", receipt: "adopted ledger" },
    files: [{ phase: snap.dryRun ? "preview-too" as const : "after-ledger" as const, path: report, content: "R\n", failure: () => ({ code: 2, stdout: "", stderr: "no\n" }) }],
  });
  const preview = executeWrite(context, path, true, { guard: { kind: "none" }, loadOnly: true }, planner, {});
  expect({ code: preview.code, report: fileText(report), ledger: readFileSync(path, "utf8") === fixture("canonical-clean.md").toString("utf8") }).toEqual({ code: 0, report: "R\n", ledger: true });
  rmSync(report);
  const applied = executeWrite(context, path, false, { guard: { kind: "none" }, loadOnly: true }, planner, {});
  expect({ code: applied.code, stdout: applied.stdout, report: fileText(report) }).toEqual({ code: 0, stdout: "R\n", report: "R\n" });
  // A second write finds the report there: the receipt line leads the failure.
  const again = executeWrite(context, path, false, { guard: { kind: "none" }, loadOnly: true }, planner, {});
  expect({ code: again.code, stderr: again.stderr.replace(/snapshot \w+/, "snapshot S") }).toEqual({ code: 2, stderr: `wrote ${path} adopted ledger (snapshot S)\nno\n` });
});

test("snap.peek reads through the readers the command lent", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const seen: string[] = [];
  const snap = openWriteSnapshot(context, path, true, { peek: { reportTarget: (ledger, report) => (seen.push(`${ledger} ${report}`), "taken") } });
  if ("code" in snap) throw new Error(snap.stderr);
  expect(snap.peek("r.txt", { reportTarget: true })).toBe("taken");
  expect(seen).toEqual([`${path} r.txt`]);
  expect(() => snap.peek("gone.md", { expungeTarget: { header: [], rows: [], attachments: [] } })).toThrow("the command lent no expunge-target reader");
});

test("snap.peek hands a planner the prepared --to target only; the executor publishes it", () => {
  const { dir, path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  let published = 0;
  const prepared = { shown: "t.md", path: join(dir, "t.md"), recordedPath: "t.md" };
  const snap = openWriteSnapshot(context, path, true, {
    peek: { expungeTarget: { prepare: (() => prepared) as never, publish: (() => (published++, { refusal: "x", code: 2 })) as never } },
  });
  if ("code" in snap) throw new Error(snap.stderr);
  const peeked = snap.peek("t.md", { expungeTarget: { header: [], rows: [], attachments: [] } });
  expect(peeked).toEqual({ prepared, owner: "x.md", existing: [], legacy: new Set() } as never);
  expect(published).toBe(0);
});

// The executor's commit branches differ in where their checks sit and in the
// order of their notes (executor-merge-assessment.md R1-R4). These sessions
// are pinned as literals (tests/oracles/executor-base-pins-r74.ts, whose
// header says how to record them again).
const recordPins = process.env.ISSUEMD_RECORD_PINS;
/** Why the pins below do not run on real Windows. */
const POSIX_PINS = "the pinned sessions were recorded on POSIX: they use symlinks, hard links, chmod 0o444 and POSIX lock-file paths, which Windows treats differently";
/** Run `steps` on a fresh copy, compare results and files with BASE_PINS[name], and return the results. */
async function samePinned(name: string, fixtureName: string, steps: Steps, setup?: Setup): Promise<CliResult[]> {
  const { path } = fresh(fixtureName);
  if (setup) await setup(path);
  let verb: string | undefined;
  const results = await steps((argv) => run(argv).finally(() => { verb = argv[0]; }), path);
  const files = [readFileSync(path, "utf8"), archiveText(path), fileText(toOf(path)), fileText(reportPathOf(path)), fileText(reportPathOf(path, "r2.txt"))];
  const actual = JSON.parse(maskPaths(JSON.stringify([...results, files]), path, verb));
  if (recordPins) appendFileSync(recordPins, `${JSON.stringify({ [name]: actual })}\n`);
  else {
    expect(BASE_PINS[name], `no BASE_PINS entry for "${name}"`).toBeDefined();
    expect(actual).toEqual(BASE_PINS[name]);
  }
  return results;
}
const einval: TestHook = (stage) => {
  if (stage === "fsync-dir") throw Object.assign(new Error("injected"), { code: "EINVAL" });
};
const twinned: Setup = async (path) => linkSync(path, join(dirname(path), "twin.md"));
const readOnly: Setup = async (path) => chmodSync(path, 0o444);

// R3: ledger-only and ungated print the hard-link warning before the
// durability note. A frame-writing close and an expunge --to refuse a
// hard-linked ledger, so their durability notes are pinned without one.
/** Preview, then apply with the preview's token (or plainly when it has none) under `hook`. */
const applyHooked = (argv: Argv, hook: TestHook): Steps => async (runner, path) => {
  const dry = await runner([...argv(path), "--dry-run"]);
  const token = tokenOf(dry.stderr);
  return [dry, await withHook(hook, () => runner([...argv(path), ...(token ? ["--if-unchanged", token] : [])]))];
};
for (const [label, fixtureName, argv, twin, frames] of [
  ["ledger-only (status)", "canonical-clean.md", (path: string) => ["status", path, "2", "观察"], true, false],
  ["ungated (adopt)", "orca-shaped.md", (path: string) => ["adopt", path], true, false],
  ["frames (close publishing #2's body)", "canonical-clean.md", (path: string) => ["close", path, "2", "--criteria-from-body"], false, true],
] as const) {
  const name = `${label}: ${twin ? "a hard-linked ledger whose " : "a "}directory fsync fails; the notes come in order`;
  test.skipIf(skipOnWin32(POSIX_PINS) || frames && !archiveWrites)(name, async () => {
    const seen = await samePinned(name, fixtureName, applyHooked(argv, einval), twin ? twinned : undefined);
    expect(seen.map((result) => result.code)).toEqual([0, 0]);
    if (twin) expect(seen[1]!.stderr).toContain("other hard link(s)");
    expect(seen[1]!.stderr).toContain("durability not confirmed (directory fsync: EINVAL)");
  });
}
test.skipIf(skipOnWin32(POSIX_PINS))("before-ledger target (expunge --to): a hard-linked ledger is refused; a failed directory fsync leaves the export only", async () => {
  const linked = fresh("canonical-clean.md");
  await twinned(linked.path);
  const preview = await run([...expungeOf("1")(linked.path), "--dry-run"]);
  expect(preview.code).toBe(3);
  expect(preview.stderr).toContain("a hard-linked ledger cannot own an archive file");
  expect(Buffer.compare(readFileSync(linked.path), fixture("canonical-clean.md"))).toBe(0);
  expect(fileText(toOf(linked.path))).toBeNull();
  // Preserve the durability test on a ledger that can prove its own archive identity.
  const clean = fresh("canonical-clean.md");
  const [dry, landed] = await applyHooked(expungeOf("1"), einval)(run, clean.path);
  expect([dry?.code, landed?.code]).toEqual([0, 3]);
  expect(landed?.stderr).toContain("durability not confirmed (directory fsync: EINVAL)");
  expect(Buffer.compare(readFileSync(clean.path), fixture("canonical-clean.md"))).toBe(0);
  expect(fileText(toOf(clean.path))).toContain("| 1 |");
});
test.skipIf(skipOnWin32(POSIX_PINS) || !archiveWrites)("a frame-writing close refuses a hard-linked ledger", async () => {
  const seen = await samePinned("a frame-writing close refuses a hard-linked ledger", "canonical-clean.md", applyHooked((path) => ["close", path, "2", "--criteria-from-body"], einval), twinned);
  expect(seen[1]!.stderr).toContain("has 1 other hard link(s); one ledger lock would not cover every writer of its archive file");
});

// R2: where the input and read-only checks sit. expunge --to checks them on
// the apply only, after its gate; adopt skips both when nothing changes.
test.skipIf(process.getuid?.() === 0 /* root ignores the mode */ || skipOnWin32(POSIX_PINS))("expunge --to on a read-only ledger previews, then refuses the apply", async () => {
  const seen = await samePinned("expunge --to on a read-only ledger previews, then refuses the apply", "canonical-clean.md",
    async (runner, path) => [...await previewThenApply(expungeOf("1"))(runner, path), await runner(expungeOf("1")(path))], readOnly);
  expect(seen.map((result) => result.code)).toEqual([0, 0, 2, 2]);
});
test.skipIf(skipOnWin32(POSIX_PINS))("expunge --to applied with another operation's token is refused", async () => {
  const seen = await samePinned("expunge --to applied with another operation's token is refused", "canonical-clean.md", async (runner, path) => {
    const token = tokenOf((await runner([...expungeOf("1")(path), "--dry-run"])).stderr);
    expect(token).toBeDefined();
    return [await runner([...expungeOf("5")(path), "--if-unchanged", token!]), await runner([...expungeOf("1", "5")(path), "--if-unchanged", token!, "--json"])];
  });
  for (const result of seen) expect({ code: result.code, refusal: result.stderr.includes("E132 operation or target changed since the preview") }).toEqual({ code: 4, refusal: true });
});
// The preview token binds the --to target as the preview saw it (owner
// decision 2026-12-09); tests/archive's expunge target binding tests cover
// created, replaced and edited targets.
test.skipIf(!archiveWrites)("expunge --to whose target was removed after the preview is refused", async () => {
  const { path } = fresh("canonical-clean.md");
  await expunged("1")(path);
  const token = tokenOf((await run([...expungeOf("5")(path), "--dry-run"])).stderr)!;
  rmSync(toOf(path));
  const before = readFileSync(path);
  const result = await run([...expungeOf("5")(path), "--if-unchanged", token]);
  expect({ code: result.code, stdout: result.stdout }).toEqual({ code: 4, stdout: "" });
  expect(result.stderr).toMatch(/^issuemd: E132 operation or target changed since the preview; re-run --dry-run\nsnapshot: [a-f0-9]{16} \(current; re-run the preview\)\n$/u);
  expect(result.meta?.retry?.reason).toBe("plan-changed");
  expect(readFileSync(path)).toEqual(before);
  expect(fileText(toOf(path))).toBeNull();
});
for (const [label, fixtureName, codes] of [
  ["an unchanged adopt skips the read-only check", "canonical-clean.md", [0, 0]],
  ["a converting adopt refuses the read-only ledger on the apply only", "orca-shaped.md", [0, 2]],
] as const) {
  test.skipIf(process.getuid?.() === 0 /* root ignores the mode */ || skipOnWin32(POSIX_PINS))(label, async () => {
    const seen = await samePinned(label, fixtureName, applyHooked((path) => ["adopt", path], () => {}), readOnly);
    expect(seen.map((result) => result.code)).toEqual([...codes]);
  });
}
/**
 * A token for this ledger as it stands that another operation made: the
 * snapshot and identity of adopt's own preview (or, when an unchanged adopt
 * previews no token, of a status preview on the same ledger), with the
 * operation segment of `priority 3 P1` previewed on a canonical copy (the
 * operation digest does not bind the file). Only the operation differs.
 */
const foreignToken = async (path: string) => {
  const own = tokenOf((await run(["adopt", path, "--dry-run"])).stderr) ?? tokenOf((await run(["status", path, "2", "观察", "--dry-run"])).stderr);
  const other = join(dirname(path), "other.md");
  writeFileSync(other, fixture("canonical-clean.md"));
  const operation = tokenOf((await run(["priority", other, "3", "P1", "--dry-run"])).stderr);
  rmSync(other);
  expect(own).toMatch(/^[0-9a-f]{16}-[0-9a-f]{48}$/);
  expect(operation).toMatch(/^[0-9a-f]{16}-[0-9a-f]{48}$/);
  expect(own!.slice(-16)).not.toBe(operation!.slice(-16));
  return own!.slice(0, -16) + operation!.slice(-16);
};
// The operation check runs before adopt's own unchanged short-circuit: an
// unchanged adopt refuses another operation's token too.
for (const [label, fixtureName] of [
  ["an unchanged adopt", "canonical-clean.md"],
  ["a converting adopt", "orca-shaped.md"],
] as const) {
  test.skipIf(skipOnWin32(POSIX_PINS))(`${label} refuses another operation's token`, async () => {
    const seen = await samePinned(`${label} refuses another operation's token`, fixtureName, async (runner, path) => [await runner(["adopt", path, "--if-unchanged", await foreignToken(path)])]);
    expect(seen).toHaveLength(1);
    expect({ code: seen[0]!.code, refusal: seen[0]!.stderr.includes("E132 operation or target changed since the preview") }).toEqual({ code: 4, refusal: true });
  });
}

// R1: the ledger-only and ungated branches name the opened (real) path when
// their lock is lost, the target branch the path it was given; a symlinked
// ledger makes the two differ.
for (const [label, fixtureName, argv, named] of [
  ["ledger-only (status)", "canonical-clean.md", (path: string) => ["status", path, "2", "观察"], "x.md"],
  ["ungated (adopt)", "orca-shaped.md", (path: string) => ["adopt", path], "x.md"],
  ["before-ledger target (expunge --to)", "canonical-clean.md", expungeOf("1"), "link.md"],
] as const) {
  test.skipIf(skipOnWin32(POSIX_PINS))(`${label}: a lock lost through a symlinked ledger is reported`, async () => {
    const seen = await samePinned(`${label}: a lock lost through a symlinked ledger is reported`, fixtureName, async (runner, path) => {
      const link = join(dirname(path), "link.md");
      symlinkSync(path, link);
      const lose: TestHook = (stage) => { if (stage === "commit-check") rmSync(lockPath(path), { force: true }); };
      return applyHooked(argv, lose)(runner, link);
    });
    expect(seen[1]!.stderr).toMatch(new RegExp(`lost its lock on '[^']*/${named.replace(".", "\\.")}'`));
  });
}

test.skipIf(!archiveWrites)("body archive receipts preserve JSON order and durability on an apply that reuses every frame", async () => {
  const { path } = fresh("two-rounds.md");
  const argv = ["body", path, "--to-archive", "--all-open", "--keep-latest", "1"];
  const preview = await run([...argv, "--dry-run"]);
  const previewJson = JSON.parse((await run([...argv, "--dry-run", "--json"])).stdout);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toEndWith(`${preview.meta!.batchLine}next: ${preview.meta!.nextCommand}\n`);
  expect(Object.keys(previewJson).slice(-4)).toEqual(["items", "batch", "archive", "warnings"]);
  expect(Object.keys(previewJson.archive)).toEqual(["file", "created", "frames"]);
  expect(previewJson.archive.created).toBe(true);

  const created = await run([...argv, "--if-unchanged", tokenOf(preview.stderr)!]);
  expect(created.code).toBe(0);
  expect(created.stderr).toEndWith("note: created x.archive.md — commit it together with the ledger\n" + created.meta!.batchLine!);
  const archived = archiveText(path);
  expect(archived).not.toBeNull();
  await applied(["body", path, "2", "--from-archive"]);
  const reusePreview = await run([...argv, "--dry-run"]);
  const reused = await withHook(einval, () => run([...argv, "--if-unchanged", tokenOf(reusePreview.stderr)!, "--json"]));
  expect(reused.code).toBe(0);
  expect(reused.stderr).toBe("");
  const json = JSON.parse(reused.stdout);
  expect(Object.keys(json).slice(-4)).toEqual(["items", "batch", "archive", "warnings"]);
  expect(Object.keys(json.archive)).toEqual(["file", "created", "durable", "frames"]);
  expect(json.archive).toEqual({ file: "x.archive.md", created: false, durable: false,
    frames: previewJson.archive.frames.map((frame: object) => ({ ...frame, appended: false })),
  });
  expect(json.report).toContain("note: written; durability not confirmed (directory fsync: EINVAL)\n");
  expect(json.report).toContain("note: x.archive.md holds only frames this command wrote; if it is not committed yet, commit it together with the ledger\n");
  expect(archiveText(path)).toBe(archived);
});

test.skipIf(!archiveWrites)("an unchanged frame plan that skips publication retains only its command extras", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const frame: FrameInput = { kind: "body", key: "2", date: "2026-12-01", payload: ["**现象**：侧栏固定 240px，无法拖拽。"] };
  const apply = () => executeWrite(context, path, false, { guard: { kind: "none" } }, () => ({
    change: { edits: [] }, frames: [frame], gate: {}, archiveReceipt: { extra: { items: ["2"] } },
  }), {});
  const written = apply();
  expect(written.code).toBe(0);
  expect(written.meta?.extra?.archive).toMatchObject({ created: true });
  const archived = archiveText(path);
  const unchanged = apply();
  expect(unchanged).toMatchObject({ code: 0, stdout: "(no changes)\n", stderr: "" });
  expect(unchanged.meta?.extra).toEqual({ items: ["2"] });
  expect(archiveText(path)).toBe(archived);
});

test("a plan's commit branch admits only its own parts (checked statically)", () => {
  const gate = {};
  const none = { none: true as const, refuse: () => undefined, report: "", receipt: "" };
  const frames: FrameInput[] = [];
  const target = {} as ExpungeToTarget;
  const files: FileTarget[] = [];
  const change = { candidate: [] };
  const archiveReceipt = { extra: { items: [] } };
  const receiptFacts = { verb: "status" as const, next: "观察", changes: [], skipped: [] };
  const fits: WritePlan[] = [
    { change, gate }, { change, gate, frames, archiveReceipt, replan: { attempts: 3 } },
    { change, gate, target }, { change, gate: none, files }, { change, gate, receiptFacts },
  ];
  // @ts-expect-error a before-ledger target never comes with frames
  const targetAndFrames: WritePlan = { change, gate, target, frames };
  // @ts-expect-error only the frame branch replans
  const targetReplans: WritePlan = { change, gate, target, replan: { attempts: 3 } };
  // @ts-expect-error file targets belong to the ungated branch
  const gatedFiles: WritePlan = { change, gate, files };
  // @ts-expect-error the ungated branch has no frames
  const ungatedFrames: WritePlan = { change, gate: none, frames };
  // @ts-expect-error nor a before-ledger target
  const ungatedTarget: WritePlan = { change, gate: none, target };
  // @ts-expect-error nor an unchanged plan
  const ungatedUnchanged: WritePlan = { change: { unchanged: { preview: false, diff: false, snapshotNote: false } }, gate: none };
  // @ts-expect-error nor a planner token
  const ungatedToken: WritePlan = { change, gate: none, token: { value: "t", stale: "x\n" } };
  // @ts-expect-error nor a late refusal
  const ungatedLate: WritePlan = { change, gate: none, afterToken: () => undefined };
  // @ts-expect-error nor an ungated preview
  const ungatedPreview: WritePlan = { change, gate: none, ungatedPreview: { report: "", warnings: [] } };
  // @ts-expect-error only the frame branch accepts archive receipt facts
  const receiptWithoutFrames: WritePlan = { change, gate, archiveReceipt };
  // @ts-expect-error an explicit no-op skips cell receipt rendering
  const unchangedCell: WritePlan = { change: { unchanged: { preview: false, diff: false, snapshotNote: false } }, gate, receiptFacts };
  // @ts-expect-error an ungated preview skips cell receipt rendering
  const ungatedCell: WritePlan = { change, gate, receiptFacts, ungatedPreview: { report: "", warnings: [] } };
  expect([
    ...fits, targetAndFrames, targetReplans, gatedFiles, ungatedFrames, ungatedTarget, ungatedUnchanged, ungatedToken,
    ungatedLate, ungatedPreview, receiptWithoutFrames, unchangedCell, ungatedCell,
  ]).toHaveLength(17);
});

test("cell changes stay structured in the plan and the executor renders the batch", () => {
  const { path } = fresh("canonical-clean.md");
  const context: RunContext = { argv: [], reads: [], file: path };
  const snap = openWriteSnapshot(context, path, true);
  if ("code" in snap) throw new Error(snap.stderr);
  const input = { verb: "priority" as const, ids: ["2", "3"], next: "", to: undefined };
  const plan = planCell(snap, input);
  expect(plan).toMatchObject({ receiptFacts: { verb: "priority", next: "", changes: [{ id: "2", from: "P1" }, { id: "3", from: "P2" }], skipped: [] } });
  const result = executeWrite(context, path, true, { guard: { kind: "none" } }, planCell, input);
  expect(result.code).toBe(0);
  expect(result.meta?.receipt).toBe("preview: #2 priority P1 → (none), #3 priority P2 → (none)");
  expect(result.meta?.ids).toEqual(["2", "3"]);
});
