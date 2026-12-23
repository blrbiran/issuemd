/**
 * Round 10 §2 (spec 2026-12-19-ledger-vocabulary-design): the companion
 * archive holds only what the ledger cannot express, so closing a simple
 * issue touches one file and reopening it gives a clean body.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { archiveWrites, tempDir, writer } from "../kit.js";

const empty = [
  "# T Issue 台账", "", "## 怎么用", "", "<!-- issuemd:guide:begin -->", "<!-- issuemd:guide:end -->", "",
  "## 状态口径", "", "<!-- issuemd:statuses:begin -->", "| 状态 | 分类 |", "|---|---|",
  ...["未决|open", "部分解决|open", "观察|open", "已修|closed", "延后|closed", "决定不改|closed", "不是缺陷|closed", "范围外|closed", "撤回|closed", "并入|closed", "未分类|closed"]
    .map((row) => `| ${row.replace("|", " | ")} |`),
  "<!-- issuemd:statuses:end -->", "", "## 索引", "", "| # | 状态 | P | 摘要 |", "|---|---|---|---|", "",
  "## 已关闭", "", "| # | 状态 | P | 摘要 | 判据 |", "|---|---|---|---|---|", "", "## 正文", "",
].join("\n");
const fixture = writer(tempDir("issuemd-companion-minimal-"), undefined, empty);

async function cli(...argv: string[]) {
  const out = await run(argv);
  expect(out.code, out.stderr || out.stdout).toBe(0);
  return out;
}
const archive = (path: string) => path.replace(/\.md$/, ".archive.md");
const show = async (path: string, id: string) => JSON.parse((await cli("show", path, id, "--json")).stdout);

let minBytes: string | undefined;
beforeEach(() => { minBytes = process.env.ISSUEMD_ARCHIVE_INDEX_MIN_BYTES; delete process.env.ISSUEMD_ARCHIVE_INDEX_MIN_BYTES; });
afterEach(() => { if (minBytes === undefined) delete process.env.ISSUEMD_ARCHIVE_INDEX_MIN_BYTES; else process.env.ISSUEMD_ARCHIVE_INDEX_MIN_BYTES = minBytes; });

test("an empty skeleton closed with --criteria writes no companion and reopens with that criterion", async () => {
  const path = fixture();
  await cli("new", path, "--title", "登录页白屏");
  await cli("close", path, "1", "--status", "已修", "--criteria", "刷新后正常");
  expect(existsSync(archive(path))).toBe(false);
  expect(readFileSync(path, "utf8")).not.toContain("issuemd:archived");
  expect(readFileSync(path, "utf8")).toContain("| 1 | 已修 | P2 | 登录页白屏 | 刷新后正常 |");
  await cli("reopen", path, "1");
  const body = (await show(path, "1")).body.content as string;
  expect(body).toContain("**验收判据**：刷新后正常");
  expect(body).not.toContain("重开前的验收条件");
  expect(body).not.toContain("关闭时判据");
});

test("a single plain criterion closes without an items record, a record pointer or a companion", async () => {
  const path = fixture();
  await cli("new", path, "--title", "甲");
  await cli("criteria", path, "1", "--criteria", "页面正常");
  await cli("close", path, "1");
  expect(existsSync(archive(path))).toBe(false);
  const text = readFileSync(path, "utf8");
  expect(text).not.toContain("issuemd:archived");
  expect(text).not.toContain("criteria-items");
  expect(text).toContain("| 1 | 已修 | P2 | 甲 | 页面正常 |");
  expect((await show(path, "1")).criteriaItems).toEqual(["页面正常"]);
  await cli("reopen", path, "1");
  expect((await show(path, "1")).criteriaItems).toEqual(["页面正常"]);
});

test.skipIf(!archiveWrites)("several criteria, or one that reads as several, keep their record", async () => {
  const two = fixture();
  const list = `${tempDir("issuemd-companion-list-")}/c.md`;
  writeFileSync(list, "1. 甲\n2. 乙\n");
  await cli("new", two, "--title", "两条");
  await cli("criteria", two, "1", "--criteria-file", list);
  await cli("close", two, "1");
  expect(readFileSync(two, "utf8")).toContain("kind=record");
  expect((await show(two, "1")).criteriaItems).toEqual(["甲", "乙"]);

  const joined = fixture();
  await cli("new", joined, "--title", "一条带分号");
  await cli("criteria", joined, "1", "--criteria", "页面正常；无报错");
  await cli("close", joined, "1");
  expect(readFileSync(joined, "utf8")).toContain("kind=record");
  expect((await show(joined, "1")).criteriaJoined).toBeUndefined();
});

test.skipIf(!archiveWrites)("a body with prose is still backed up; the index waits for a large archive", async () => {
  const path = fixture();
  await cli("new", path, "--title", "有散文");
  const body = `${tempDir("issuemd-companion-body-")}/b.md`;
  writeFileSync(body, "**现象**：点击后白屏\n\n**验收判据**：\n");
  await cli("body", path, "1", "--body-file", body);
  await cli("close", path, "1", "--status", "已修", "--criteria", "刷新后正常");
  expect(existsSync(archive(path))).toBe(true);
  expect(existsSync(`${archive(path)}.idx`)).toBe(false);
  await cli("reopen", path, "1");
  const reopened = (await show(path, "1")).body.content as string;
  expect(reopened).toContain("**现象**：点击后白屏");
  expect(reopened).toContain("**验收判据**：刷新后正常");
  expect(reopened).not.toContain("重开前的验收条件");
  expect(reopened).not.toContain("关闭时判据");

  process.env.ISSUEMD_ARCHIVE_INDEX_MIN_BYTES = "0";
  await cli("close", path, "1", "--status", "已修", "--criteria", "刷新后正常");
  expect(existsSync(`${archive(path)}.idx`)).toBe(true);
});

test.skipIf(!archiveWrites)("a non-fixed close's cell comes back as its closing reason, not criteria history (round 11 §6, D2)", async () => {
  const path = fixture();
  await cli("new", path, "--title", "等上游");
  const body = `${tempDir("issuemd-companion-reason-")}/b.md`;
  writeFileSync(body, "**现象**：依赖上游修复\n\n**验收判据**：上游发版\n");
  await cli("body", path, "1", "--body-file", body);
  await cli("close", path, "1", "--status", "延后", "--criteria", "等上游 2.0");
  await cli("reopen", path, "1");
  const reopened = (await show(path, "1")).body.content as string;
  expect(reopened).toContain("**验收判据**：上游发版");
  expect(reopened).toContain("**关闭理由**：等上游 2.0");
  expect(reopened).not.toContain("关闭时判据");
  const check = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(check.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W285")).toEqual([]);
});

test.skipIf(!archiveWrites)("review finding 2: when promotion cannot run, reopen keeps the closed criteria as history", async () => {
  const path = fixture();
  await cli("new", path, "--title", "混合标签");
  const body = `${tempDir("issuemd-companion-mixed-")}/b.md`;
  // Both spellings, both empty: mixed criteria lines block the promotion.
  writeFileSync(body, "**现象**：有散文\n\n**验收判据**：\n\n**Acceptance criteria**:\n");
  await cli("body", path, "1", "--body-file", body);
  await cli("close", path, "1", "--status", "已修", "--criteria", "刷新后正常");
  await cli("reopen", path, "1");
  expect((await show(path, "1")).body.content as string).toContain("刷新后正常");
});
