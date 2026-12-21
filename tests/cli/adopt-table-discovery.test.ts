/**
 * A first conversion finds the issue table by its header (first-run spec 2
 * §5, N1): a table with an id column and a 状态 column is read under any
 * heading — `## 问题列表`, `## Bugs`, directly under the H1, or with no
 * heading — while citing tables, body tables and files that already have a
 * canonical index keep the keyword rule.
 */
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { run } from "../../src/cli.js";
import { tempDir } from "../kit.js";

const dir = tempDir("issuemd-adopt-tables-");
let counter = 0;
const file = (text: string) => {
  const path = join(dir, `l-${counter++}.md`);
  writeFileSync(path, text);
  return path;
};
const text = (path: string) => readFileSync(path, "utf8");
const table = "| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 未决 | 甲 |\n| 2 | 已修 | 乙 |\n";

test("a table with # and 状态 columns is read under any heading, or none", async () => {
  for (const [shape, named] of [
    [`# T\n\n## 问题列表\n\n${table}`, "'## 问题列表'"],
    [`# T\n\n## Bugs（2）\n\n${table}`, "'## Bugs（2）'"],
    [`# T\n\n${table}`, "under the H1"],
    [table, "at the top of the file"],
  ] as const) {
    const path = file(shape);
    const result = await run(["adopt", path]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain(`read as issue tables by their header: ${named}`);
    const out = text(path);
    expect(out).toMatch(/## 索引\n\n\| # \| 状态 \| P \| 摘要 \|\n\|---\|---\|---\|---\|\n\| 1 \| 未决 \|  \| 甲 \|/);
    expect(out).toMatch(/## 已关闭[\s\S]*\| 2 \| 已修 \|/);
    // The source table is converted, not also copied as text.
    expect(out.match(/\| 1 \| 未决 \|/g)!.length).toBe(1);
    expect((await run(["check", path])).code).toBe(0);
  }
});

test("#468: adoption cannot move numbered preamble history into an appendix", async () => {
  const source = `<div>\n<!-- issuemd:high-water: 900 -->\n</div>\n\n<!-- issuemd:expunged: 27b -->\n\n## Bugs\n\n${table}`;
  const path = file(source);
  const result = await run(["adopt", path, "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("numbered preamble history");
  expect(text(path)).toBe(source);
});

test("a header only authorizes its own table, not a citing table in the same section", async () => {
  const cite = "| # | 摘要 |\n|---|---|\n| 9 | 外部引用 |\n";
  const path = file(`# T\n\n## Notes\n\n${table}\n${cite}`);
  const result = await run(["adopt", path]);
  expect(result.code).toBe(0);
  expect(text(path)).not.toContain("### Issue 9");
  expect(text(path)).toContain(cite.trimEnd());
});

test("a citing table without a 状态 column and a table inside an issue body stay text; the error names what it saw", async () => {
  const path = file("# T\n\n## 复核记录\n\n| # | 摘要 |\n|---|---|\n| 3 | 见上 |\n\n" +
    "## 正文\n\n### Issue 4: 丁\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 5 | 未决 | 例子 |\n");
  const result = await run(["adopt", path, "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("'## 复核记录' (L5)");
  expect(result.stderr).toContain("状态");
  expect(result.stderr).toContain("--create");
});

test("tables under a keyword heading and under another heading are both read in a first conversion (review I4b)", async () => {
  const path = file("# T\n\n## Open questions\n\n| # | 问题 |\n|---|---|\n| 7 | 要不要做 |\n\n## 问题列表\n\n" + table);
  const result = await run(["adopt", path, "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("+| 1 | 未决 |  | 甲 |");
  expect(result.stdout).toContain("+| 7 | 未决 |  | 要不要做 |");
});

test("a file that already has a canonical index keeps the keyword rule", async () => {
  const canonical = readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8");
  const path = file(canonical.replace("| 2 | 未决 |", "| 2 | 排队中 |") + "\n## 讨论\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 9 | 未决 | 旁注 |\n");
  const result = await run(["adopt", path, "--dry-run"]);
  expect(result.stdout).not.toContain("read as issue tables by their header");
  expect(result.stdout).not.toContain("+| 9 | 未决 |");
});

test("a table inside an issue body is that issue's content, never issue rows (code review I1)", async () => {
  const path = file("# T\n\n## 问题列表\n\n" + table + "\n## 正文\n\n### Issue 1: 甲\n\n**复现**：\n\n| # | 状态 | 步骤 |\n|---|---|---|\n| 1 | 通过 | 打开 |\n| 2 | 失败 | 保存 |\n");
  const legacy = file("# T\n\n## 待处理\n\n" + table + "\n### Issue 1: 甲\n\n| # | 状态 | 步骤 |\n|---|---|---|\n| 1 | 通过 | 打开 |\n");
  for (const ledger of [path, legacy]) {
    const result = await run(["adopt", ledger]);
    expect(result.code).toBe(0);
    expect(result.stdout).not.toContain("statuses disagree");
    const out = text(ledger);
    expect(out).toContain("| 1 | 通过 | 打开 |");
    expect(out).toMatch(/\| 1 \| 未决 \| +\| 甲 \|/);
  }
});

test("the no-rows error names only unread tables with issue ids, before the H1 too (code review I2)", async () => {
  const path = file("| # | 摘要 |\n|---|---|\n| 3 | 前言 |\n\n# T\n\n## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n\n## 笔记\n\n| # | 摘要 |\n|---|---|\n| 4 | 见上 |\n");
  const result = await run(["adopt", path, "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).not.toContain("'## 索引'");
  expect(result.stderr).toContain("at the top of the file (L1)");
  expect(result.stderr).toContain("'## 笔记' (L14)");
  // Not a first conversion: adding a 状态 column would not help, so it is not offered.
  expect(result.stderr).not.toContain("状态 column");
});

test("an issue table without a summary column is named, with the column to add (#421)", async () => {
  for (const heading of ["## 问题列表", "## 待处理"]) {
    const path = file(`# T\n\n${heading}\n\n| # | 状态 |\n|---|---|\n| 1 | 未决 |\n`);
    const result = await run(["adopt", path, "--dry-run"]);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain(`'${heading}' (L5)`);
    expect(result.stderr).toContain("摘要");
    expect(result.stderr).not.toContain("no table with a '#' column");
  }
  // A body's own table is content, and a file without any id table keeps the generic sentence.
  const body = file("# T\n\n## 正文\n\n### Issue 4: 丁\n\n| # | 状态 |\n|---|---|\n| 5 | 未决 |\n");
  const plain = await run(["adopt", body, "--dry-run"]);
  expect(plain.code).toBe(3);
  expect(plain.stderr).toContain("no table with a '#' column");
});

test("a conversion that succeeds still names a summary-less issue table it left as text (#421, review I1)", async () => {
  const path = file("# T\n\n## 问题列表\n\n" + table + "\n## 遗留\n\n| # | 状态 |\n|---|---|\n| 3 | 未决 |\n");
  const result = await run(["adopt", path, "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("titleless-table x1");
  expect(result.stdout).toContain("source L12 the table '## 遗留' has id and status columns but no 摘要 column");
});

test("a summary-less table is named only where a titled one would be read (code review I1)", async () => {
  // A canonical index exists: a `| # | 状态 |` review table elsewhere is a citing table, not a missing issue table.
  const path = file("# T\n\n## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 1 | 未决 | P2 | 甲 |\n\n## 复核记录\n\n| # | 状态 |\n|---|---|\n| 1 | 通过 |\n\n" +
    "## 已关闭\n\n| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n\n## 正文\n\n### Issue 1: 甲\n\n**验收判据**：x\n");
  const result = await run(["adopt", path, "--dry-run"]);
  expect(result.stdout + result.stderr).not.toContain("titleless-table");
  // No rows at all: both reasons are given, neither hides the other.
  const both = file("# T\n\n## 待处理\n\n| # | 状态 |\n|---|---|\n| 1 | 未决 |\n\n## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n\n## 笔记\n\n| # | 摘要 |\n|---|---|\n| 4 | 见上 |\n");
  const error = (await run(["adopt", both, "--dry-run"])).stderr;
  expect(error).toContain("no 摘要 column");
  expect(error).toContain("'## 笔记'");
});
