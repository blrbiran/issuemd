/**
 * A class adopt guessed can be corrected after the write (first-run spec 2
 * §4, #416): the apply receipt names the 状态口径 row and the verb that moves
 * the issues, and that verb works — close repairs its own misplaced row (E112).
 */
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { run } from "../../src/cli.js";
import { ledgerArgument } from "../../src/cli-text.js";
import { printedToken, tempDir } from "../kit.js";

const dir = tempDir("issuemd-adopt-reclass-");
let counter = 0;
const file = (text: string) => {
  const path = join(dir, `l-${counter++}.md`);
  writeFileSync(path, text);
  return path;
};
const text = (path: string) => readFileSync(path, "utf8");

test("apply → edit the 状态口径 row → the receipt's close command moves the issues", async () => {
  const path = file("# T\n\n## 待办\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 已上线 | 甲 |\n| 2 | 已上线 | 乙 |\n| 3 | 未决 | 丙 |\n");
  const adopted = await run(["adopt", path]);
  expect(adopted.code).toBe(0);
  expect(text(path)).toContain("| 已上线 | open |");
  const hint = `把「## 状态口径」里「已上线」的分类改成 closed，再预览 issuemd close ${ledgerArgument(path)} 1 2 --status 已上线 --no-criteria --dry-run`;
  expect(adopted.stdout).toContain(hint);
  expect(adopted.stdout).not.toContain("--status-class");

  writeFileSync(path, text(path).replace("| 已上线 | open |", "| 已上线 | closed |"));
  expect((await run(["check", path])).stdout).toContain("E112");
  const preview = await run(["close", path, "1", "2", "--status", "已上线", "--no-criteria", "--dry-run"]);
  expect(preview.code).toBe(0);
  const applied = await run(["close", path, "1", "2", "--status", "已上线", "--no-criteria", "--if-unchanged", printedToken(preview.stdout + preview.stderr)]);
  expect(applied.code).toBe(0);
  expect(text(path)).toMatch(/## 已关闭[\s\S]*\| 1 \| 已上线 \|[\s\S]*\| 2 \| 已上线 \|/);
  expect((await run(["check", path])).code).toBe(0);
});

test("close repairs only its own issue's misplaced row; another misplaced row still refuses", async () => {
  const path = file("# T\n\n## 待办\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 已上线 | 甲 |\n| 2 | 已上线 | 乙 |\n");
  expect((await run(["adopt", path])).code).toBe(0);
  writeFileSync(path, text(path).replace("| 已上线 | open |", "| 已上线 | closed |"));
  const single = await run(["close", path, "1", "--status", "已上线", "--no-criteria"]);
  expect(single.code).toBe(0);
  expect((await run(["check", path])).stdout).toMatch(/#2[^\n]*E112|E112[\s\S]*#2/);
});

test("the other way: a word guessed closed is reopened with reopen", async () => {
  const path = file("# T\n\n## 已关闭\n\n| # | 状态 | 摘要 | 判据 |\n|---|---|---|---|\n| 1 | 搁置 | 甲 | ok |\n");
  const adopted = await run(["adopt", path]);
  expect(adopted.code).toBe(0);
  expect(adopted.stdout).toContain(`把「## 状态口径」里「搁置」的分类改成 open，再逐条运行 issuemd reopen ${ledgerArgument(path)} ID --status 搁置（#1）`);
  writeFileSync(path, text(path).replace("| 搁置 | closed |", "| 搁置 | open |"));
  const reopened = await run(["reopen", path, "1", "--status", "搁置"]);
  expect(reopened.code).toBe(0);
  expect(text(path)).toMatch(/## 索引[\s\S]*\| 1 \| 搁置 \|[\s\S]*## 已关闭/);
  // Pre-existing: reopen keeps the closed row's criteria as the close reason.
  expect(text(path)).toContain("**关闭理由**：ok");
  expect((await run(["check", path])).stdout).not.toContain("E112");
});

test("a multi-id row is addressed by its first id; a long list points at list --status (code review M1)", async () => {
  const path = file("# T\n\n## 待办\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1, 2 | 搞定 | 甲 |\n| 4 | 搞定 | 乙 |\n");
  const adopted = await run(["adopt", path]);
  expect(adopted.code).toBe(0);
  expect(adopted.stdout).toContain(`再预览 issuemd close ${ledgerArgument(path)} 1 4 --status 搞定 --no-criteria --dry-run`);
  const rows = Array.from({ length: 25 }, (_, at) => `| ${at + 1} | 搞定 | 第${at + 1}条 |`).join("\n");
  const many = file(`# T\n\n## 待办\n\n| # | 状态 | 摘要 |\n|---|---|---|\n${rows}\n`);
  const long = await run(["adopt", many]);
  expect(long.stdout).toContain(`issuemd close ${ledgerArgument(many)} ID… --status 搞定 --no-criteria --dry-run（25 条，用 issuemd list ${ledgerArgument(many)} --all --status 搞定 列出）`);
});
