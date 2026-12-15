import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { operationDigest } from "../../src/preview-operation.js";
import { canonical, tempDir, writer } from "../kit.js";

const fixture = writer(tempDir("issuemd-criteria-item-"));
const original = "**验收判据**：重启后保持上次宽度。";
const list = "**验收判据**\n\n1. 甲 ； 分号\n2. 重复\n3. 重复\n4. 尾项";
const make = (block: string) => fixture(canonical.replace(original, block));
const items = async (file: string) => JSON.parse((await run(["show", file, "2", "--json"])).stdout).criteriaItems;

async function edit(file: string, flags: string[], wanted: { index: number; before?: string; after?: string }) {
  const argv = ["criteria", file, "2", ...flags, "--json"];
  const before = readFileSync(file);
  const result = await run([...argv, "--dry-run"]);
  expect(result.code).toBe(0);
  const preview = JSON.parse(result.stdout);
  expect(preview.criteriaItemChange).toEqual(wanted);
  expect(readFileSync(file)).toEqual(before);
  const applied = await run([...argv, "--if-unchanged", preview.ifUnchanged]);
  expect(applied.code).toBe(0);
  expect(JSON.parse(applied.stdout).criteriaItemChange).toEqual(wanted);
}

test("adding or setting a pasted list item keeps only the target list marker", async () => {
  const file = make(list);
  await edit(file, ["--add-item", "99) 粘贴新增"], { index: 5, after: "粘贴新增" });
  await edit(file, ["--set-item", "2", "--item-text=- 粘贴替换"], { index: 2, before: "重复", after: "粘贴替换" });
  expect(await items(file)).toEqual(["甲 ； 分号", "粘贴替换", "重复", "尾项", "粘贴新增"]);
  expect(readFileSync(file, "utf8")).toBe(canonical.replace(original, list.replace("2. 重复", "2. 粘贴替换") + "\n5. 粘贴新增"));
  expect((await run(["check", file, "--strict"])).code).toBe(0);
});

test("a prefixed item does not apply with the old operation digest", async () => {
  const file = make(list);
  const arg = "- 同一参数，新语义";
  const argv = ["criteria", file, "2", `--add-item=${arg}`, "--json"];
  const result = await run([...argv, "--dry-run"]);
  expect(result.code).toBe(0);
  const pre = JSON.parse(result.stdout);
  const legacy = pre.ifUnchanged.slice(0, -16) + operationDigest("criteria", ["2"], { "add-item": [arg] });
  expect((await run([...argv, "--if-unchanged", legacy])).code).toBe(4);
  expect(readFileSync(file, "utf8")).toBe(canonical.replace(original, list));
  expect((await run([...argv, "--if-unchanged", pre.ifUnchanged])).code).toBe(0);
});

test("an empty or nested Markdown item is ambiguous; escaped literals are not", async () => {
  const file = make(original);
  for (const arg of ["- ", "1. - 内容", "- - -", "---", "***", "___", "- ---"]) {
    expect((await run(["criteria", file, "2", "--add-item=" + arg, "--dry-run"])).code).toBe(2);
  }
  await edit(file, ["--add-item", "1\\. 保留文字编号"], { index: 2, after: "1\\. 保留文字编号" });
  expect(readFileSync(file, "utf8")).toContain("1. 1\\. 保留文字编号");
});

test("criteria item edits bind JSON order and preserve unselected bytes through a numbering gap", async () => {
  const file = make(list);
  await edit(file, ["--remove-item", "2"], { index: 2, before: "重复" });
  expect(readFileSync(file, "utf8")).toBe(canonical.replace(original, list.replace("2. 重复\n", "")));
  await edit(file, ["--set-item", "2", "--item-text", "只改此项"], { index: 2, before: "重复", after: "只改此项" });
  expect(await items(file)).toEqual(["甲 ； 分号", "只改此项", "尾项"]);
  await edit(file, ["--add-item", "新判据；仍是一项"], { index: 4, after: "新判据；仍是一项" });
  expect(await items(file)).toEqual(["甲 ； 分号", "只改此项", "尾项", "新判据；仍是一项"]);
  expect(readFileSync(file, "utf8")).toBe(canonical.replace(original,
    "**验收判据**\n\n1. 甲 ； 分号\n3. 只改此项\n4. 尾项\n5. 新判据；仍是一项"));
});

test("removing the last criterion keeps the label on a CRLF BOM ledger", async () => {
  const source = `﻿${canonical.replace(original, "**验收判据**\n\n- 最后一条").replaceAll("\n", "\r\n")}`;
  const file = fixture(source);
  await edit(file, ["--remove-item", "1"], { index: 1, before: "最后一条" });
  expect(readFileSync(file, "utf8")).toBe(source.replace("- 最后一条\r\n", ""));
  expect((await items(file)) ?? []).toEqual([]);
});

test("criteria item replacement with a pipe warns about the closed-cell boundary", async () => {
  const file = make("**验收判据**：原文。");
  const preview = JSON.parse((await run(["criteria", file, "2", "--set-item", "1", "--item-text", "a\\|b", "--dry-run", "--json"])).stdout);
  expect(preview.criteriaItemChange).toEqual({ index: 1, before: "原文。", after: "a\\|b" });
  expect(preview.report).toContain("contains '\\|'");
  expect((await run(["criteria", file, "2", "--set-item", "1", "--item-text", "a\\|b", "--if-unchanged", preview.ifUnchanged])).code).toBe(0);
});

test("a last-item removal refuses to erase unselected final blank lines", async () => {
  // Reorder the core headings so the sole open body ends at EOF without an LF.
  const [head, body] = canonical.split("\n## 正文\n");
  const [open, appendix] = body!.split("\n## 附录");
  const witness = "**验收判据**\n\n\n1. 最后一项";
  const file = fixture(`${head}\n\n## 附录${appendix!.trimEnd()}\n\n## 正文\n${open!.trimEnd()}\n\n### Issue 21: 边界样例\n\n${witness}`
    .replace("\n## 已关闭", "| 21 | 未决 | P2 | 边界样例 |\n\n## 已关闭"));
  const before = readFileSync(file);
  expect(JSON.parse((await run(["show", file, "21", "--json"])).stdout).criteriaItems).toEqual(["最后一项"]);
  const result = await run(["criteria", file, "21", "--remove-item", "1", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("final blank lines");
  expect(readFileSync(file)).toEqual(before);
});

test("replacing an inline criterion preserves Unicode delimiter spacing", async () => {
  const file = make("**验收判据**：　原文。  ");
  await edit(file, ["--set-item", "1", "--item-text", "新文。"], { index: 1, before: "原文。", after: "新文。" });
  expect(readFileSync(file, "utf8")).toBe(canonical.replace(original, "**验收判据**：　新文。  "));
});

test.each([
  ["separate index", ["--remove-item", "1", "--remove-item", "2"]],
  ["attached index", ["--remove-item=1", "--remove-item=2"]],
  ["replacement text", ["--set-item", "1", "--item-text", "first", "--item-text=second"]],
] as const)("item edits refuse repeated %s arguments", async (_name, flags) => {
  const file = make(list);
  const before = readFileSync(file);
  const result = await run(["criteria", file, "2", ...flags, "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("only one");
  expect(readFileSync(file)).toEqual(before);
});

test("item selectors need a preview and reject a moved snapshot or another operation", async () => {
  const file = make(list);
  const argv = ["criteria", file, "2", "--remove-item", "2", "--json"];
  const preview = JSON.parse((await run([...argv, "--dry-run"])).stdout);
  const bytes = readFileSync(file, "utf8");
  expect((await run(argv)).code).toBe(2);
  expect((await run([...argv, "--if-unchanged", preview.snapshot])).code).toBe(4);
  expect((await run(["criteria", file, "2", "--remove-item", "3", "--if-unchanged", preview.ifUnchanged])).code).toBe(4);
  expect(readFileSync(file, "utf8")).toBe(bytes);
  writeFileSync(file, bytes.replace("2. 重复", "2. 新值"));
  expect((await run([...argv, "--if-unchanged", preview.ifUnchanged])).code).toBe(4);
  expect(readFileSync(file, "utf8")).toBe(bytes.replace("2. 重复", "2. 新值"));
});

test.each([
  ["nested", "**验收判据**\n\n- 外部\n    - 子项", ["--remove-item", "1"], /criteria|item/],
  ["competing", "**验收判据**：甲。\n\n**验收判据**：乙。", ["--remove-item", "1"], /competing criteria/],
  ["out of range", list, ["--remove-item", "5"], /out of range/],
  ["empty text", list, ["--add-item", " "], /empty/],
] as const)("item edits refuse %s without changing the ledger", async (_label, block, flags, reason) => {
  const file = make(block);
  const before = readFileSync(file);
  const result = await run(["criteria", file, "2", ...flags, "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toMatch(reason);
  expect(readFileSync(file)).toEqual(before);
});
