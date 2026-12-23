/**
 * A class adopt guessed can be corrected after the write (first-run spec 3
 * §1, #416/#419): the apply receipt names the 状态口径 row and sends the reader
 * to `check`, whose E112 for each misplaced row carries the command that
 * moves it — close with or without --no-criteria by the body, reopen, or
 * split first for a row of several ids. Every printed command works.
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
const reclass = (path: string, word: string, from: string, to: string) =>
  writeFileSync(path, text(path).replace(`| ${word} | ${from} |`, `| ${word} | ${to} |`));
/** The E112 lines `check` prints. */
const misplaced = async (path: string) => (await run(["check", path])).stdout.split("\n").filter((line) => line.includes("belongs in the"));
/** Run a printed preview, then apply it with its token. */
async function previewThenApply(argv: string[]) {
  const preview = await run([...argv, "--dry-run"]);
  expect(preview.code).toBe(0);
  const applied = await run([...argv, "--if-unchanged", printedToken(preview.stdout + preview.stderr)]);
  expect(applied.code).toBe(0);
}

test("apply → edit the 状态口径 row → check names each move; criteria the body holds are kept (#419)", async () => {
  const path = file("# T\n\n## 待办\n\n| # | 状态 | 摘要 | 判据 |\n|---|---|---|---|\n| 1 | 已上线 | 甲 | 能登录 |\n| 2 | 已上线 | 乙 | 能保存 |\n| 3 | 未决 | 丙 | x |\n");
  const adopted = await run(["adopt", path]);
  expect(adopted.code).toBe(0);
  expect(text(path)).toContain("| 已上线 | open |");
  expect(adopted.stdout).toContain(`change the class of '已上线' in ## 状态口径 to closed, then run issuemd check ${ledgerArgument(path)}; each E112 names the command that moves its row`);
  expect(adopted.stdout).not.toContain("--status-class");

  reclass(path, "已上线", "open", "closed");
  const lines = await misplaced(path);
  expect(lines).toHaveLength(2);
  for (const id of ["1", "2"]) {
    const line = lines.find((entry) => entry.includes(`#${id}:`))!;
    expect(line).toContain(`preview the move with issuemd close ${ledgerArgument(path)} ${id} --status 已上线 --dry-run`);
    expect(line).not.toContain("--no-criteria");
    await previewThenApply(["close", path, id, "--status", "已上线"]);
  }
  for (const id of ["1", "2"]) {
    expect(JSON.parse((await run(["show", path, id, "--json"])).stdout).criteria).toBe(id === "1" ? "能登录" : "能保存");
  }
  expect((await run(["check", path])).code).toBe(0);
});

test("a body without criteria gets --no-criteria in its move, and that close works", async () => {
  const path = file("# T\n\n## 待办\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 已上线 | 甲 |\n");
  expect((await run(["adopt", path])).code).toBe(0);
  reclass(path, "已上线", "open", "closed");
  const [line] = await misplaced(path);
  expect(line).toContain(`issuemd close ${ledgerArgument(path)} 1 --status 已上线 --no-criteria --dry-run`);
  await previewThenApply(["close", path, "1", "--status", "已上线", "--no-criteria"]);
  expect((await run(["check", path])).code).toBe(0);
});

test("a row of several ids, either way: split first (it keeps the row's E112), then each piece's move (#419)", async () => {
  const path = file("# T\n\n## 待办\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1, 2 | 搞定 | 甲 |\n| 4 | 搞定 | 乙 |\n");
  expect((await run(["adopt", path])).code).toBe(0);
  reclass(path, "搞定", "open", "closed");
  const lines = await misplaced(path);
  expect(lines.find((line) => line.includes("#1:"))).toContain(`the row holds several ids: split it first with issuemd split ${ledgerArgument(path)} 1`);
  await previewThenApply(["split", path, "1"]);
  for (const id of ["1", "2", "4"]) {
    expect((await misplaced(path)).find((line) => line.includes(`#${id}:`))).toContain(`issuemd close ${ledgerArgument(path)} ${id} --status 搞定 --no-criteria --dry-run`);
  }
  await previewThenApply(["close", path, "1", "2", "4", "--status", "搞定", "--no-criteria"]);
  expect((await run(["check", path])).code).toBe(0);

  const range = file("# T\n\n## 已关闭\n\n| # | 状态 | 摘要 | 判据 |\n|---|---|---|---|\n| 7–9 | 搁置 | 甲 | ok |\n");
  expect((await run(["adopt", range])).code).toBe(0);
  reclass(range, "搁置", "closed", "open");
  expect((await misplaced(range))[0]).toContain(`split it first with issuemd split ${ledgerArgument(range)} 7`);
  const split = await run(["split", range, "7"]);
  expect(split.code).toBe(0);
  // The pieces share the range's summary: once #7 is open, reopen refuses a
  // second open 「甲」 and names rename as the fix.
  expect((await run(["reopen", range, "7", "--status", "搁置"])).code).toBe(0);
  expect((await run(["reopen", range, "8", "--status", "搁置", "--dry-run"])).stderr).toContain("issuemd rename");
  for (const id of ["8", "9"]) expect((await run(["rename", range, id, `甲 ${id}`])).code).toBe(0);
  for (const id of ["8", "9"]) {
    expect((await misplaced(range)).find((line) => line.includes(`#${id}:`))).toContain(`preview the move with issuemd reopen ${ledgerArgument(range)} ${id} --status 搁置 --dry-run`);
    await previewThenApply(["reopen", range, id, "--status", "搁置"]);
  }
  expect((await run(["check", range])).code).toBe(0);
});

test("close repairs only its own issue's misplaced row; another misplaced row still refuses", async () => {
  const path = file("# T\n\n## 待办\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 已上线 | 甲 |\n| 2 | 已上线 | 乙 |\n");
  expect((await run(["adopt", path])).code).toBe(0);
  reclass(path, "已上线", "open", "closed");
  const single = await run(["close", path, "1", "--status", "已上线", "--no-criteria"]);
  expect(single.code).toBe(0);
  expect((await run(["check", path])).stdout).toMatch(/#2[^\n]*belongs in the closed table/);
});

test("the other way: a word guessed closed is reopened with the command its E112 names", async () => {
  const path = file("# T\n\n## 已关闭\n\n| # | 状态 | 摘要 | 判据 |\n|---|---|---|---|\n| 1 | 搁置 | 甲 | ok |\n");
  const adopted = await run(["adopt", path]);
  expect(adopted.code).toBe(0);
  expect(adopted.stdout).toContain(`change the class of '搁置' in ## 状态口径 to open, then run issuemd check ${ledgerArgument(path)}`);
  reclass(path, "搁置", "closed", "open");
  expect((await misplaced(path))[0]).toContain(`issuemd reopen ${ledgerArgument(path)} 1 --status 搁置 --dry-run`);
  await previewThenApply(["reopen", path, "1", "--status", "搁置"]);
  // #424: a misplaced open row's cell is acceptance criteria, not a close reason.
  expect(text(path)).toContain("**验收判据**：ok");
  expect(text(path)).not.toContain("**关闭理由**");
  expect((await run(["check", path])).code).toBe(0);
});

test("the move is not the error's identity: a criteria write on a misplaced issue still applies (review B1)", async () => {
  const path = file("# T\n\n## 待办\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 已上线 | 甲 |\n");
  expect((await run(["adopt", path])).code).toBe(0);
  reclass(path, "已上线", "open", "closed");
  const errors = JSON.parse((await run(["check", path, "--json"])).stdout).diagnostics.errors;
  expect(errors).toContainEqual(expect.objectContaining({
    code: "E112", id: "1", message: "Status 已上线 belongs in the closed table",
    next: `preview the move with issuemd close ${ledgerArgument(path)} 1 --status 已上线 --no-criteria --dry-run`,
  }));
  // Adding criteria changes the move (no --no-criteria) but not the error.
  expect((await run(["criteria", path, "1", "--criteria", "能登录"])).code).toBe(0);
  expect((await misplaced(path))[0]).toContain(`issuemd close ${ledgerArgument(path)} 1 --status 已上线 --dry-run`);
});

test("the merge status moves with its target; a range wider than split takes is split by hand", async () => {
  const path = file("# T\n\n## 待办\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 未决 | 甲 |\n| 2 | 未决 | 乙 |\n");
  expect((await run(["adopt", path])).code).toBe(0);
  writeFileSync(path, text(path).replace("| 2 | 未决 |", "| 2 | 并入 |"));
  expect((await misplaced(path))[0]).toContain(`issuemd close ${ledgerArgument(path)} 2 --status 并入 --criteria '并入 #N' --dry-run`);
  const wide = file("# T\n\n## 已关闭\n\n| # | 状态 | 摘要 | 判据 |\n|---|---|---|---|\n| 1–1001 | 搁置 | 甲 | ok |\n");
  expect((await run(["adopt", wide])).code).toBe(0);
  reclass(wide, "搁置", "closed", "open");
  expect((await misplaced(wide))[0]).toContain("the row holds 1001 ids, more than split takes (1000): split it by hand");
});
