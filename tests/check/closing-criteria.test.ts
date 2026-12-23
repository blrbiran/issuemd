import { applyReviewed } from "../reviewed-write.js";
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { closingCriteriaMismatch, normalizedCriteriaItems } from "../../src/ledger-edit.js";
import { canonical, tempDir, archiveWrites, pinnedDate } from "../kit.js";
import { ledgerArgument } from "../../src/cli-text.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

// Round 41 H1 + I1–I5 (#237 criterion 4): a body reopened from a non-已修
// close keeps its old **验收判据** and gains **关闭时判据** with the criteria
// it was closed with. When the two differ, `check` reports W285 (advisory)
// and a close that would take its criteria from the body refuses (exit 2,
// no bytes written); --criteria TEXT and --no-criteria pass.

const root = tempDir("issuemd-round41-closing-criteria-");

let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return path;
};
const read = (path: string) => readFileSync(path, "utf8");
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const withCriteria = (block: string) => canonical.replace("**验收判据**：重启后保持上次宽度。", block);
const bodyOf = (path: string) => {
  const text = read(path);
  return text.slice(text.indexOf("### Issue 2:"), text.indexOf("### Issue 3:"));
};
type Warning = { code: string; id?: string; line?: number; message: string };
const w285 = async (path: string) =>
  (JSON.parse((await run(["check", path, "--json"])).stdout).diagnostics.warnings as Warning[]).filter(({ code }) => code === "W285");
const ok = async (args: string[]) => {
  const result = args[0] === "criteria" && !args.includes("--dry-run") ? await applyReviewed(args) : await run(args);
  expect({ args: args.slice(2), code: result.code, stderr: result.code === 0 ? "" : result.stderr })
    .toEqual({ args: args.slice(2), code: 0, stderr: "" });
  return result;
};

/**
 * A reopened body whose criteria history says something else than its
 * 验收判据 — what an earlier reopen wrote when the table's criteria could not
 * be promoted (round 41 #237). Since round 11 (D2) a non-fixed close's cell
 * comes back as **关闭理由**, so the state is written directly.
 */
async function deferredReopened(criteria = "new-a；new-b") {
  return fresh(withCriteria(`**验收判据**：重启后保持上次宽度。\n\n**关闭时判据**：${criteria}`));
}

test.each(["", "**验收判据**：\n\n"])("close treats historical criteria as history, not current criteria: %j", async (current) => {
  const path = fresh(withCriteria(`${current}**关闭时判据**：历史结论`));
  const before = read(path);
  const { diagnostics: { warnings } } = JSON.parse((await run(["check", path, "--json"])).stdout) as { diagnostics: { warnings: Warning[] } };
  expect(warnings.filter(({ id }) => id === "2").map(({ code }) => code)).toContain("W261");
  expect(warnings.some(({ id, code }) => id === "2" && code === "W285")).toBe(false);
  expect(warnings.find(({ id, code }) => id === "2" && code === "W261")?.message).toContain("historical");
  for (const mode of [[], ["--criteria-from-body"], ["--keep-body"]]) {
    const refused = await run(["close", path, "2", "--status", "已修", ...mode, "--dry-run"]);
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain("historical");
    expect(read(path)).toBe(before);
  }
  for (const mode of [["--criteria", "新判据"], ["--no-criteria"]]) {
    expect((await run(["close", path, "2", "--status", "已修", "--keep-body", ...mode, "--dry-run"])).code).toBe(0);
  }
});

test("W261 does not offer a mechanical rename for explicitly historical or repeated qualified labels", async () => {
  for (const source of [
    "**验收判据**：\n\n**验收判据（关闭历史，仅供追溯）**：\n\n- 历史结论",
    "**验收判据**（本轮，局部）\n\n**验收判据**（本轮，局部）\n\n- 仅有一处非空",
  ]) {
    const path = fresh(withCriteria(source));
    const before = read(path);
    const warnings = JSON.parse((await run(["check", path, "--json"])).stdout).diagnostics.warnings as Warning[];
    const hint = warnings.find(({ id, code }) => id === "2" && code === "W261");
    expect(hint?.message).toBeDefined();
    expect(hint?.message).not.toMatch(/--relabel|sync FILE --criteria-labels|sync FILE --merge-nearby/);
    const rewrite = await run(["sync", path, "--criteria-labels", "--dry-run"]);
    expect(rewrite.stdout).toBe("(no changes)\n");
    expect(read(path)).toBe(before);
  }
});

test("normalizedCriteriaItems: cell escapes, hash wrapping, `；`, list markers and numbering, whitespace", () => {
  expect(normalizedCriteriaItems("1. new-a；2. new-b")).toEqual(["new-a", "new-b"]);
  expect(normalizedCriteriaItems("\n1. new-a\n2) new-b\n")).toEqual(["new-a", "new-b"]);
  expect(normalizedCriteriaItems("- new-a\n* new-b；")).toEqual(["new-a", "new-b"]);
  expect(normalizedCriteriaItems("fixed in ` a1b2c3d4 `, verified")).toEqual(["fixed in a1b2c3d4, verified"]);
  expect(normalizedCriteriaItems("fixed in a1b2c3d4, verified")).toEqual(["fixed in a1b2c3d4, verified"]);
  expect(normalizedCriteriaItems("a \\| b")).toEqual(["a | b"]);
  expect(normalizedCriteriaItems("  a   b  ")).toEqual(["a b"]);
  expect(normalizedCriteriaItems("")).toEqual([]);
  expect(normalizedCriteriaItems("；\n  \n")).toEqual([]);
});

test("closingCriteriaMismatch compares the last non-empty **关闭时判据** with 验收判据, outside fences", () => {
  const body = (...lines: string[]) => ["### Issue 2: t", "", ...lines];
  expect(closingCriteriaMismatch(body("**验收判据**：a；b", "", "**关闭时判据**：a；b"), 10)).toBeUndefined();
  expect(closingCriteriaMismatch(body("**验收判据**：a；b", "", "**关闭时判据**：c"), 10)).toMatchObject({ line: 15 });
  expect(closingCriteriaMismatch(body("**验收判据**：a", "", "**关闭时判据**："), 0)).toBeUndefined();
  // The last non-empty one counts.
  expect(closingCriteriaMismatch(body("**验收判据**：a", "", "**关闭时判据**：c", "", "**关闭时判据**：a"), 0)).toBeUndefined();
  expect(closingCriteriaMismatch(body("**验收判据**：a", "", "**关闭时判据**：a", "", "**关闭时判据**：c", "", "**关闭时判据**："), 0)).toMatchObject({ line: 7 });
  // A fenced example is not a label.
  expect(closingCriteriaMismatch(body("**验收判据**：a", "", "```", "**关闭时判据**：c", "```"), 0)).toBeUndefined();
  // The canonical side may be a list; hash wrapping is undone.
  expect(closingCriteriaMismatch(body("**验收判据**：", "1. fixed a1b2c3d4", "2. b", "", "**关闭时判据**：1. fixed ` a1b2c3d4 `；2. b"), 0)).toBeUndefined();
});

test("a criteria history that differs → W285 points to reviewed choices; check --strict still passes", async () => {
  const path = await deferredReopened();
  const warnings = await w285(path);
  expect(warnings).toHaveLength(1);
  const line = read(path).split("\n").findIndex((text) => text.startsWith("**关闭时判据**")) + 1;
  expect(warnings[0]!.id).toBe("2");
  expect(warnings[0]!.line).toBe(line);
  expect(warnings[0]!.message).toStartWith("**关闭时判据** differs from **验收判据**");
  expect(warnings[0]!.message).toContain(`issuemd show ${ledgerArgument(path)} 2 --body-only`);
  expect(warnings[0]!.message).toContain(`issuemd criteria ${ledgerArgument(path)} 2 --criteria-file PATH --dry-run`);
  expect(warnings[0]!.message).not.toContain("--drop-block");
  const strict = await run(["check", path, "--strict"]);
  expect(strict.code).toBe(0);
  expect(strict.stdout).toContain("other 1");
});

test("close refuses while 关闭时判据 differs: default, --criteria-from-body, --keep-body, multi-id; no bytes written", async () => {
  const path = await deferredReopened();
  const before = sha(path);
  const line = read(path).split("\n").findIndex((text) => text.startsWith("**关闭时判据**")) + 1;
  for (const args of [
    ["close", path, "2"],
    ["close", path, "2", "--dry-run"],
    ["close", path, "2", "--criteria-from-body"],
    ["close", path, "2", "--criteria-from-body", "--keep-body", "--dry-run"],
    ["close", path, "2", "--keep-body"],
    ["close", path, "2", "--status", "延后", "--drop-body"],
    ["close", path, "2", "3", "--dry-run"],
    ["close", path, "3", "2", "--criteria-from-body", "--dry-run"],
  ]) {
    const result = await run(args);
    expect({ args: args.slice(2), code: result.code }).toEqual({ args: args.slice(2), code: 2 });
    expect(result.stderr).toContain(`L${line}: **关闭时判据** differs from **验收判据**`);
    // Final review Minor 4: the refusal names the real file and id.
    expect(result.stderr).toContain(`issuemd criteria ${ledgerArgument(path)} 2 --criteria-file PATH --dry-run`);
    expect(result.stderr).toContain(`issuemd show ${ledgerArgument(path)} 2 --body-only`);
    expect(result.stderr).not.toContain("FILE ID");
    expect(result.stderr).not.toContain("--drop-block");
    expect(result.stderr).toContain("--criteria");
    expect(result.stderr).not.toContain("use --keep-body");
    expect(sha(path)).toBe(before);
  }
});

test("the compaction reference documents the drop-block gate", () => {
  const docs = readFileSync(new URL("../../skills/issuemd/references/compaction.md", import.meta.url), "utf8");
  expect(docs).toContain("--drop-block LABEL (--dry-run | --if-unchanged S-I)");
  expect(docs).not.toMatch(/(?:--drop-block LABEL|--drop) \(.*--if-unchanged (?:SNAPSHOT|S)\)/u);
  expect(docs).toContain("The full preview token binds the file, id and operation");
});

test.skipIf(!archiveWrites)("close --criteria TEXT and --no-criteria pass", async () => {
  const path = await deferredReopened();
  expect((await run(["close", path, "2", "--no-criteria", "--dry-run"])).code).toBe(0);
  await ok(["close", path, "2", "--status", "已修", "--criteria", "new-a；new-b"]);
  expect(read(path)).toContain("| 2 | 已修 | P1 | 侧栏宽度不可调 | new-a；new-b |");
});

test.skipIf(!archiveWrites)("criteria set to a third text still reports; aligned criteria or --drop-block 关闭时判据 clear W285 and close works", async () => {
  const path = await deferredReopened();
  await ok(["criteria", path, "2", "--criteria", "third"]);
  expect(await w285(path)).toHaveLength(1);
  await ok(["criteria", path, "2", "--criteria", "new-a；new-b"]);
  expect(await w285(path)).toEqual([]);
  expect((await run(["close", path, "2", "--dry-run"])).code).toBe(0);

  const dropped = await deferredReopened();
  const args = ["body", dropped, "2", "--drop-block", "关闭时判据"];
  const preview = JSON.parse((await run([...args, "--dry-run", "--json"])).stdout);
  await ok([...args, "--if-unchanged", preview.ifUnchanged]);
  expect(bodyOf(dropped)).not.toContain("关闭时判据");
  expect(await w285(dropped)).toEqual([]);
  await ok(["close", dropped, "2"]);
  expect(read(dropped)).toContain("| 2 | 已修 | P1 | 侧栏宽度不可调 | 重启后保持上次宽度。 |");
});

test.skipIf(!archiveWrites)("已修 + reopen promotes the table criteria: no W285 for a hash, a `；`-joined cell, or a multi-line list", async () => {
  for (const [block, criteria] of [
    ["**验收判据**：old", "fixed in a1b2c3d4, 12/12"],
    ["**验收判据**：old", "new-a；new-b"],
    ["**验收判据**：\n1. old-a\n2. old-b", "1. new-a；2. new-b"],
  ] as const) {
    const path = fresh(withCriteria(block));
    await ok(["close", path, "2", "--criteria", criteria, "--status", "已修"]);
    await ok(["reopen", path, "2"]);
    expect(bodyOf(path)).toContain("**重开前的验收条件**");
    expect({ criteria, w285: await w285(path) }).toEqual({ criteria, w285: [] });
  }
});

test.skipIf(!archiveWrites)("two rounds of 延后-close-reopen leave one **关闭理由**, holding the latest reason, and no W285 (D2)", async () => {
  const path = fresh(canonical);
  await ok(["close", path, "2", "--status", "延后", "--criteria", "first-a；first-b"]);
  await ok(["reopen", path, "2"]);
  await ok(["close", path, "2", "--status", "延后", "--criteria", "second"]);
  await ok(["reopen", path, "2"]);
  const body = bodyOf(path);
  expect(body.match(/\*\*关闭理由\*\*/g)).toHaveLength(1);
  expect(body).toContain("**关闭理由**：second\n");
  expect(body).not.toContain("关闭时判据");
  expect(body).toContain("**验收判据**：重启后保持上次宽度。");
  expect(await w285(path)).toEqual([]);
});

test.skipIf(!archiveWrites)("a closing reason a person wrote earlier in the body is not overwritten (review M3)", async () => {
  const path = fresh(withCriteria("**关闭理由**：作者写的\n\n**验收判据**：重启后保持上次宽度。"));
  await ok(["close", path, "2", "--status", "延后", "--criteria", "等 v2"]);
  await ok(["reopen", path, "2"]);
  const body = bodyOf(path);
  expect(body).toContain("**关闭理由**：作者写的");
  expect(body).toContain("**关闭理由**：等 v2");
});

test.skipIf(!archiveWrites)("narrow is not blocked by an existing W285", async () => {
  const path = await deferredReopened();
  const narrowed = await run(["narrow", path, "2", "--criteria", "重启后保持上次宽度", "--dry-run"]);
  expect(narrowed.stderr).not.toContain("W285");
  expect(narrowed.code).toBe(0);
});
