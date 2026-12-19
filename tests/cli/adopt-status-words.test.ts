/**
 * adopt keeps the ledger's own status words (first-run spec §1): an unknown
 * word is added to 状态口径 instead of being rewritten to 未决/未分类, its class
 * comes from --status-class, the other starter vocabulary, or the table its
 * rows are in (open by default), and the row's leftovers keep their kind.
 */
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { run } from "../../src/cli.js";
import { printedToken, tempDir } from "../kit.js";

const dir = tempDir("issuemd-adopt-words-");
let counter = 0;
const file = (text: string) => {
  const path = join(dir, `l-${counter++}.md`);
  writeFileSync(path, text);
  return path;
};
const text = (path: string) => readFileSync(path, "utf8");
const codes = async (path: string) =>
  JSON.parse((await run(["check", path, "--json"])).stdout).warnings.map(({ code }: { code: string }) => code);

const single = "# T\n\n## 状态总览\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 已完成 | 甲 |\n| 2 | 进行中 | 乙 |\n| 3 | 待处理 | 丙 |\n| 4 | 待处理 | 丁 |\n\n" +
  "## 正文\n\n### Issue 1: 甲\n\n**现象**：a\n\n### Issue 2: 乙\n\n**现象**：b\n\n**验收判据**：\n1. x\n\n### Issue 3: 丙\n\n**现象**：c\n\n### Issue 4: 丁\n\n**现象**：d\n";

test("words of a single table are kept and declared open, one decision per word", async () => {
  const path = file(single);
  const result = await run(["adopt", path]);
  expect(result.code).toBe(0);
  const out = text(path);
  for (const word of ["已完成", "进行中", "待处理"]) expect(out).toContain(`| ${word} | open |`);
  expect(out).toContain("| 1 | 已完成 |  | 甲 |");
  expect(out).toContain("| 3 | 待处理 |  | 丙 |");
  expect(out).not.toContain("原状态");
  expect(out).not.toContain("原表格");
  expect(result.stdout).toContain("added-status x3");
  expect(result.stdout).not.toContain("unknown-status");
  expect(result.stdout).not.toContain("extra-columns");
  expect(result.stdout).toContain("--status-class 已完成=closed");
  // The conversion causes no warning of its own about the status words.
  const warnings = await codes(path);
  expect(warnings).not.toContain("W220");
  expect(warnings).not.toContain("W264");
  expect((await run(["list", path, "--status", "待处理"])).stdout).toContain("3  待处理");
});

test("a word whose rows are all in a closed table is closed; a starter word of the other vocabulary keeps its class", async () => {
  const path = file("# T\n\n## 待处理\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | Fixed | 一 |\n| 2 | 进行中 | 二 |\n\n" +
    "## 已关闭\n\n| # | 状态 | 摘要 | 判据 |\n|---|---|---|---|\n| 5 | done | 五 | ok |\n");
  const result = await run(["adopt", path]);
  expect(result.code).toBe(0);
  const out = text(path);
  expect(out).toContain("| done | closed |");
  expect(out).toContain("| Fixed | closed |");
  expect(out).toContain("| 进行中 | open |");
  expect(out).toMatch(/\| 5 \| done \| {2}\| 五 \| ok \|/);
  expect(out).toMatch(/## 已关闭[\s\S]*\| 1 \| Fixed \|/);
  expect((await run(["check", path])).code).toBe(0);
});

test("--status-class decides the class, binds the preview token, and refuses names adopt does not add", async () => {
  const path = file(single);
  const before = text(path);
  const preview = await run(["adopt", path, "--dry-run", "--status-class", "已完成=closed"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).toContain("+| 已完成 | closed |");
  // A token from a preview without the option does not apply a run with it.
  const plain = await run(["adopt", path, "--dry-run"]);
  const stale = await run(["adopt", path, "--status-class", "已完成=closed", "--if-unchanged", printedToken(plain.stdout + plain.stderr)]);
  expect(stale.code).toBe(4);
  expect(text(path)).toBe(before);

  const typo = await run(["adopt", path, "--dry-run", "--status-class", "已完层=closed"]);
  expect(typo.code).toBe(2);
  expect(typo.stderr).toContain("已完成");
  const clash = await run(["adopt", path, "--dry-run", "--status-class", "已完成=closed", "--status-class", "已完成=open"]);
  expect(clash.code).toBe(2);
  const bad = await run(["adopt", path, "--dry-run", "--status-class", "已完成"]);
  expect(bad.code).toBe(2);

  const applied = await run(["adopt", path, "--status-class", "已完成=closed", "--if-unchanged", printedToken(preview.stdout + preview.stderr)]);
  expect(applied.code).toBe(0);
  expect(text(path)).toMatch(/## 已关闭[\s\S]*\| 1 \| 已完成 \|/);
  expect((await run(["check", path])).code).toBe(0);
});

test("a decorated unknown word is kept bare; the cell as written goes under 原表格列", async () => {
  const path = file("# T\n\n## 待处理\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | **进行中** | 一 |\n| 2 | 进行中（50%） | 二 |\n\n" +
    "## 已关闭\n\n| # | 状态 | 摘要 | 判据 |\n|---|---|---|---|\n| 5 | done（v2） | 五 | ok |\n");
  expect((await run(["adopt", path])).code).toBe(0);
  const out = text(path);
  expect(out).toContain("| 1 | 进行中 |  | 一 |");
  expect(out).toContain("| 2 | 进行中 |  | 二 |");
  expect(out).toContain("**原表格列**：原状态：进行中（50%）");
  expect(out).not.toContain("原状态：**进行中**");
  expect(out).toMatch(/\| 5 \| done \| {2}\| 五 \| ok；原状态：done（v2） \|/);
});

test("negated, doubtful and struck cells are never read as closed", async () => {
  const path = file("# T\n\n## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 1 | ❌ 已修 | P2 | reverted fix |\n| 3 | 已修？ | P2 | unsure |\n| 4 | ~~已修~~ | P2 | struck |\n\n" +
    "## 正文\n\n### Issue 1: reverted fix\n\n**现象**：x\n\n### Issue 3: unsure\n\nz\n\n### Issue 4: struck\n\nq\n");
  const result = await run(["adopt", path]);
  expect(result.code).toBe(0);
  const out = text(path);
  expect(out).toContain("| 1 | ❌ 已修 | P2 |");
  expect(out).toContain("| ❌ 已修 | open |");
  expect(out).toContain("| 3 | 已修？ | P2 |");
  // `~~已修~~` cannot be a status name: the default word, the cell kept as a note.
  expect(out).toContain("| 4 | 未决 | P2 |");
  expect(out).toContain("**原表格列**：原状态：~~已修~~");
  expect(result.stdout).toContain("unknown-status x1");
});

test("extra columns go under 原表格列 with a decision; criteria leftovers stay 原表格判据", async () => {
  const path = file("# T\n\n## 待处理\n\n| # | 状态 | 摘要 | 判据 | 负责人 |\n|---|---|---|---|---|\n| 1 | 未决 | 一 | 能登录 | bob |\n\n## 正文\n\n### Issue 1: 一\n\n**现象**：x\n");
  const result = await run(["adopt", path]);
  expect(result.code).toBe(0);
  const out = text(path);
  expect(out).toContain("**原表格判据**：能登录");
  expect(out).toContain("**原表格列**：负责人：bob");
  expect(result.stdout).toContain("extra-columns x1");
});

test("a canonical ledger whose only problem is an undeclared word gets the word declared", async () => {
  const canonical = readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8");
  const path = file(canonical.replace("| 2 | 未决 |", "| 2 | 排队中 |"));
  expect(await codes(path)).toContain("W220");
  expect((await run(["adopt", path])).code).toBe(0);
  expect(text(path)).toContain("| 排队中 | open |");
  expect(await codes(path)).not.toContain("W220");
});

test("an issue listed in the index and in 已关闭 with an unknown word stays closed (review B1)", async () => {
  const path = file("# T\n\n## 索引\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 已完成 | 甲 |\n| 2 | 进行中 | 乙 |\n\n" +
    "## 已关闭\n\n| # | 状态 | 摘要 | 判据 |\n|---|---|---|---|\n| 1 | 已完成 | 甲 | 测过 |\n\n## 正文\n\n### Issue 2: 乙\n\n**现象**：b\n");
  const result = await run(["adopt", path]);
  expect(result.code).toBe(0);
  const out = text(path);
  expect(out).toContain("| 已完成 | closed |");
  expect(out).toContain("| 进行中 | open |");
  expect(out).toMatch(/## 已关闭[\s\S]*\| 1 \| 已完成 \|/);
});

test("a word split across both sides is open, and its closed issues are not reopened (review B1)", async () => {
  const path = file("# T\n\n## 索引\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 2 | 挂起 | 乙 |\n\n" +
    "## 已关闭\n\n| # | 状态 | 摘要 | 判据 |\n|---|---|---|---|\n| 1 | 挂起 | 甲 | 测过 |\n\n## 正文\n\n### Issue 2: 乙\n\n**现象**：b\n");
  const result = await run(["adopt", path]);
  expect(result.code).toBe(0);
  const out = text(path);
  expect(out).toContain("| 挂起 | open |");
  expect(out).toMatch(/## 已关闭[\s\S]*\| 1 \| 未分类 \| {2}\| 甲 \| 测过；原状态：挂起 \|/);
  expect(out).toContain("| 2 | 挂起 |");
  expect(result.stdout).toContain("#1 保持关闭");
  expect((await run(["check", path])).code).toBe(0);
});

test("sentences, pairs, placeholders and priorities are not coined; a known word with a reason is that word (review I1)", async () => {
  const path = file("# T\n\n## 待处理\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 部分完成，等 B 合入后再验 | 一 |\n| 2 | 已修 / 待验证 | 二 |\n" +
    "| 3 | - | 三 |\n| 4 | P1 | 四 |\n| 5 | 延后：等 v2 | 五 |\n");
  const result = await run(["adopt", path]);
  expect(result.code).toBe(0);
  const out = text(path);
  for (const word of ["部分完成，等 B 合入后再验", "已修 / 待验证", "P1"]) expect(out).not.toContain(`| ${word} | open |`);
  expect(out).toContain("| 1 | 未决 |");
  expect(out).toContain("**原表格列**：原状态：部分完成，等 B 合入后再验");
  // `-` declares nothing: no note, the default with the "no status" decision.
  expect(out).toContain("| 3 | 未决 |");
  expect(out).not.toContain("原状态：-");
  expect(out).toMatch(/\| 5 \| 延后 \| {2}\| 五 \| 原状态：延后：等 v2 \|/);
  expect(result.stdout).not.toContain("added-status");
});

test("a different letter case reads as the vocabulary word (review M1)", async () => {
  const english = readFileSync(new URL("../../TEMPLATE.md", import.meta.url), "utf8")
    .replace("## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n", "## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 1 | open | P2 | one |\n| 2 | fixed | P2 | two |\n");
  const path = file(english);
  const result = await run(["adopt", path]);
  expect(result.code).toBe(0);
  const out = text(path);
  expect(out).toContain("| 1 | Open | P2 | one |");
  expect(out).toMatch(/\| 2 \| Fixed \| P2 \| two \|/);
  expect(result.stdout).not.toContain("added-status");
});

test("--status-class splits at the last '=' (review M2)", async () => {
  const path = file("# T\n\n## 待处理\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | a=b | 一 |\n");
  const result = await run(["adopt", path, "--dry-run", "--status-class", "a=b=closed"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("+| a=b | closed |");
});

test("a file without issue rows is pointed at new --create (review M4)", async () => {
  const path = file("# Notes\n\njust prose\n");
  const result = await run(["adopt", path, "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("--create");
});

test("a header-less table's guessed status column never coins a word (code review I3)", async () => {
  const path = file("# T\n\n## 索引\n\n| 1 | 张三 | P1 | 甲 |\n| 2 | 李四 | P2 | 乙 |\n");
  const result = await run(["adopt", path]);
  expect(result.code).toBe(0);
  const out = text(path);
  expect(out).not.toContain("| 张三 | open |");
  expect(result.stdout).not.toContain("added-status");
  expect(out).toContain("原状态：张三");
});

test("the copy that decides the status coins; a losing copy's word is a note (code review M1, M2)", async () => {
  const path = file("# T\n\n## 索引\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 开发中 | 甲 |\n| 2 | 开发中 | 乙 |\n| 3 | 未决 | 丙 |\n\n" +
    "## 已关闭\n\n| # | 状态 | 摘要 | 判据 |\n|---|---|---|---|\n| 2 | 已修 | 乙 | 测过 |\n| 3 | 搁置 | 丙 | x |\n\n## 正文\n\n### Issue 1: 甲\n\n**现象**：a\n\n### Issue 3: 丙\n\n**现象**：c\n");
  const result = await run(["adopt", path]);
  expect(result.code).toBe(0);
  const out = text(path);
  // #2 has a closed copy: it stays closed with that copy's word, and the report says so.
  expect(out).toMatch(/\| 2 \| 已修 \|[^\n]*原状态：开发中/);
  expect(result.stdout).toMatch(/#2 状态格「开发中」所在 issue 在已关闭表里有一份[^\n]*按 已修 处理/);
  // 搁置 decides nothing (#3 takes the index copy's 未决): it is not added.
  expect(out).not.toContain("| 搁置 |");
  expect(out).toContain("原状态：搁置");
  expect(out).toContain("| 开发中 | open |");
});

test("a starter word in another case takes the starter's spelling and class (code review M3)", async () => {
  const path = file("# T\n\n## 待处理\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | fixed | 一 |\n");
  expect((await run(["adopt", path])).code).toBe(0);
  const out = text(path);
  expect(out).toContain("| Fixed | closed |");
  expect(out).toMatch(/## 已关闭[\s\S]*\| 1 \| Fixed \|/);
});

test("--status-class on a ledger that is already canonical is refused (code review M4)", async () => {
  const path = file(readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8"));
  const result = await run(["adopt", path, "--dry-run", "--status-class", "x=open"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("adds no status words");
});
