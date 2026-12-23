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
import { printedToken, tempDir, starter1214 } from "../kit.js";

const dir = tempDir("issuemd-adopt-words-");
let counter = 0;
const file = (text: string) => {
  const path = join(dir, `l-${counter++}.md`);
  writeFileSync(path, text);
  return path;
};
const text = (path: string) => readFileSync(path, "utf8");
const codes = async (path: string) =>
  JSON.parse((await run(["check", path, "--json"])).stdout).diagnostics.warnings.map(({ code }: { code: string }) => code);

const single = "# T\n\n## 状态总览\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 已完成 | 甲 |\n| 2 | 进行中 | 乙 |\n| 3 | 待处理 | 丙 |\n| 4 | 待处理 | 丁 |\n\n" +
  "## 正文\n\n### Issue 1: 甲\n\n**现象**：a\n\n### Issue 2: 乙\n\n**现象**：b\n\n**验收判据**：\n1. x\n\n### Issue 3: 丙\n\n**现象**：c\n\n### Issue 4: 丁\n\n**现象**：d\n";

test("words of a single table are kept; common words take their class, one decision per word (spec 2 §3)", async () => {
  const path = file(single);
  const result = await run(["adopt", path]);
  expect(result.code).toBe(0);
  const out = text(path);
  // 已完成 is a common closing word: #1 goes to 已关闭 under its own word.
  expect(out).toContain("| 已完成 | closed |");
  for (const word of ["进行中", "待处理"]) expect(out).toContain(`| ${word} | open |`);
  expect(out).toMatch(/## 已关闭[\s\S]*\| 1 \| 已完成 \|/);
  expect(out).toContain("| 3 | 待处理 |  | 丙 |");
  expect(out).not.toContain("原状态");
  expect(out).not.toContain("原表格");
  expect(result.stdout).toContain("added-status x3");
  expect(result.stdout).toContain("a common closed word");
  expect(result.stdout).not.toContain("unknown-status");
  expect(result.stdout).not.toContain("extra-columns");
  // A guessed class carries the way back, written for the mode it ran in.
  expect(result.stdout).toContain("change the class of '进行中' in ## 状态口径 to closed");
  expect(result.stdout).not.toContain("preview with --status-class");
  const preview = await run(["adopt", file(single), "--dry-run"]);
  expect(preview.stdout).toContain("preview with --status-class 进行中=closed");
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
  expect(result.stdout).toContain("#1, with a copy there, stay closed");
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
  const english = starter1214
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

test("the copy that decides the status coins; a losing copy's word is a note (spec 2 §2)", async () => {
  const path = file("# T\n\n## 索引\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 开发中 | 甲 |\n| 2 | 开发中 | 乙 |\n| 3 | 未决 | 丙 |\n\n" +
    "## 已关闭\n\n| # | 状态 | 摘要 | 判据 |\n|---|---|---|---|\n| 2 | 已修 | 乙 | 测过 |\n| 3 | 搁置 | 丙 | x |\n\n## 正文\n\n### Issue 1: 甲\n\n**现象**：a\n\n### Issue 3: 丙\n\n**现象**：c\n");
  const result = await run(["adopt", path]);
  expect(result.code).toBe(0);
  const out = text(path);
  // #2 and #3 have a closed copy: the closed copy decides, the index word is a note.
  expect(out).toMatch(/\| 2 \| 已修 \|[^\n]*原状态：开发中/);
  expect(out).toMatch(/\| 3 \| 搁置 \|[^\n]*原状态：未决/);
  expect(out).toContain("| 搁置 | closed |");
  expect(out).toContain("| 开发中 | open |");
  expect(result.stdout).toContain("the copies' statuses disagree");
});

test("#415: an index word never overrides the closed copy's word, and is not added", async () => {
  for (const closedWord of ["已修", "Fixed"]) {
    const path = file("# T\n\n## 索引\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 2 | 开发中 | 甲 |\n\n" +
      `## 已关闭\n\n| # | 状态 | 摘要 | 判据 |\n|---|---|---|---|\n| 2 | ${closedWord} | 甲 | ok |\n\n## 正文\n\n### Issue 2: 甲\n\n**现象**：x\n`);
    const result = await run(["adopt", path]);
    expect(result.code).toBe(0);
    const out = text(path);
    expect(out).toMatch(new RegExp(`\\| 2 \\| ${closedWord} \\| +\\| 甲 \\| ok；原状态：开发中 \\|`));
    expect(out).not.toContain("| 开发中 |");
    expect((await run(["check", path])).code).toBe(0);
    expect((await run(["new", path, "--title", "X", "--status", "开发中", "--dry-run"])).stderr).not.toContain("closed status");
  }
});

test("cafe shape: the index's own closing word decides an issue whose closed copy declares none (review B1)", async () => {
  const path = file("# T\n\n## 状态总览\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 已上线 | 甲 |\n| 2 | 未决 | 乙 |\n\n" +
    "## 已关闭\n\n| # | 摘要 | 判据 |\n|---|---|---|\n| 1 | 甲 | ok |\n\n## 正文\n\n### Issue 2: 乙\n\n**现象**：b\n");
  const result = await run(["adopt", path]);
  expect(result.code).toBe(0);
  const out = text(path);
  expect(out).toContain("| 已上线 | closed |");
  expect(out).toMatch(/## 已关闭[\s\S]*\| 1 \| 已上线 \| +\| 甲 \| ok \|/);
  expect(out).not.toContain("原状态");
});

test("a known open word: in 已关闭 itself it reopens with a decision; from the index it keeps the issue closed (review I1, I2)", async () => {
  const own = file("# T\n\n## 已关闭\n\n| # | 状态 | 摘要 | 判据 |\n|---|---|---|---|\n| 1 | 未决 | 甲 | ok |\n");
  const reopened = await run(["adopt", own]);
  expect(reopened.code).toBe(0);
  expect(text(own)).toMatch(/## 索引[\s\S]*\| 1 \| 未决 \|[\s\S]*## 已关闭/);
  expect(reopened.stdout).toMatch(/#1 [^\n]*is in the closed table but '未决' is an open status: moved back to the index/);
  const index = file("# T\n\n## 索引\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 未决 | 甲 |\n\n" +
    "## 已关闭\n\n| # | 摘要 | 判据 |\n|---|---|---|\n| 1 | 甲 | ok |\n");
  const kept = await run(["adopt", index]);
  expect(kept.code).toBe(0);
  expect(text(index)).toMatch(/\| 1 \| 未分类 \| +\| 甲 \| ok；原状态：未决 \|/);
  expect(kept.stdout).toMatch(/#1 [^\n]*未决[^\n]*read as 未分类/);
});

test("#418: case and emphasis are neutral; a priority in any case is never a word", async () => {
  const english = starter1214
    .replace("## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n",
      "## 索引\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 1 | open | P2 | one |\n| 2 | OPEN | P2 | two |\n| 3 | **Open** | P2 | three |\n| 4 | p2 | P2 | four |\n");
  const path = file(english);
  const result = await run(["adopt", path]);
  expect(result.code).toBe(0);
  const out = text(path);
  for (const id of [1, 2, 3]) expect(out).toMatch(new RegExp(`\\| ${id} \\| Open \\| P2 \\|`));
  expect(out).not.toContain("原状态：open");
  expect(out).not.toContain("原状态：OPEN");
  expect(out).not.toContain("原状态：**Open**");
  expect(out).not.toContain("| p2 | open |");
  expect(out).toContain("Original status: p2");
  expect(result.stdout).not.toContain("去掉格式后");
  const chinese = file("# T\n\n## 待处理\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | fixed | 一 |\n| 2 | **未决** | 二 |\n| 3 | 未决（50%） | 三 |\n");
  const report = await run(["adopt", chinese]);
  expect(report.stdout).not.toMatch(/status cell '(fixed|\*\*未决\*\*)'/);
  // A trailing note is more than costume: kept, and reported.
  expect(report.stdout).toContain("status cell '未决（50%）' read as '未决' without its formatting");
  expect(text(chinese)).toContain("原状态：未决（50%）");
});

test("common words match whole, case-folded; candidates fold to their first spelling (review M2, M4)", async () => {
  const path = file("# T\n\n## 待处理\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 未完成 | 一 |\n| 2 | Doing | 二 |\n| 3 | doing | 三 |\n| 4 | In Progress | 四 |\n| 5 | DONE | 五 |\n");
  const result = await run(["adopt", path, "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("+| 未完成 | open |");
  expect(result.stdout).toContain("status '未完成' is not in the vocabulary: added to 状态口径 as open (no issue using it is in the closed table)");
  expect(result.stdout).toContain("+| Doing | open |");
  expect(result.stdout).not.toContain("+| doing |");
  expect(result.stdout).toContain("+| 3 | Doing |");
  expect(result.stdout).toContain("+| In Progress | open |");
  expect(result.stdout).toContain("+| DONE | closed |");
  expect(result.stdout).toContain("--status-class 'In Progress=closed'");
});

test("--status-class naming a word that decides nothing is accepted and named (review M3)", async () => {
  const path = file("# T\n\n## 索引\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 2 | 开发中 | 甲 |\n\n" +
    "## 已关闭\n\n| # | 状态 | 摘要 | 判据 |\n|---|---|---|---|\n| 2 | 已修 | 甲 | ok |\n");
  const result = await run(["adopt", path, "--dry-run", "--status-class", "开发中=closed"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("'开发中' is no issue's status: --status-class had no effect");
  expect((await run(["adopt", path, "--dry-run", "--status-class", "开放中=closed"])).code).toBe(2);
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

test("--status-class matches a word in any case, and names a class that decides nothing (code review M6)", async () => {
  const path = file("# T\n\n## 待处理\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | Shipped | 一 |\n");
  const result = await run(["adopt", path, "--dry-run", "--status-class", "shipped=closed"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("+| Shipped | closed |");
  const held = file("# T\n\n## 索引\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 2 | 挂起 | 甲 |\n\n" +
    "## 已关闭\n\n| # | 摘要 | 判据 |\n|---|---|---|\n| 2 | 甲 | ok |\n");
  const kept = await run(["adopt", held, "--dry-run", "--status-class", "挂起=open"]);
  expect(kept.code).toBe(0);
  expect(kept.stdout).toContain("'挂起' is no issue's status: --status-class had no effect");
  expect(kept.stdout).toContain("it has a copy in the closed table and stays closed");
});

test("--status-class names fold by case before the clash check (#420)", async () => {
  const path = file("# T\n\n## 待处理\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | Shipped | 一 |\n");
  const before = text(path);
  for (const pair of [["shipped=closed", "Shipped=open"], ["Shipped=closed", "SHIPPED=open"]]) {
    const clash = await run(["adopt", path, "--dry-run", "--status-class", pair[0]!, "--status-class", pair[1]!]);
    expect(clash.code).toBe(2);
    expect(clash.stderr).toContain("two classes");
  }
  const same = await run(["adopt", path, "--dry-run", "--status-class", "shipped=closed", "--status-class", "Shipped=closed"]);
  expect(same.code).toBe(0);
  expect(same.stdout).toContain("+| Shipped | closed |");
  expect(text(path)).toBe(before);
});

test("an unknown --status-class name: the words the conversion adds are told apart from the others it reads (#420)", async () => {
  const losing = file("# T\n\n## 索引\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 2 | 开发中 | 甲 |\n\n" +
    "## 已关闭\n\n| # | 状态 | 摘要 | 判据 |\n|---|---|---|---|\n| 2 | 已修 | 甲 | ok |\n");
  const none = await run(["adopt", losing, "--dry-run", "--status-class", "开放中=closed"]);
  expect(none.code).toBe(2);
  expect(none.stderr).toContain("it adds no status words");
  expect(none.stderr).not.toContain("the words it adds");
  expect(none.stderr).toContain("other new words it reads: '开发中'");
  const adds = file("# T\n\n## 待处理\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | Shipped | 一 |\n");
  const listed = await run(["adopt", adds, "--dry-run", "--status-class", "Shiped=closed"]);
  expect(listed.code).toBe(2);
  expect(listed.stderr).toContain("the words it adds: 'Shipped'");
});
