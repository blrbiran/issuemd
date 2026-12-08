import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { criteriaItemsFromCell } from "./criteria-items-record.js";
import { canonical, tempDir } from "../tests/kit.js";

// Dogfood #211: a `；1. ` inside inline code, quotes or plain prose is not an
// item boundary. A flattened cell is only split when the cell itself opens
// with a list marker and every part continues the same list (bullets, or
// numbers counting up by one); a `；` inside a code span never splits.

const dir = tempDir("issuemd-r36-split-");
let sequence = 0;
async function closedWith(cell: string): Promise<string> {
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, canonical);
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", cell, "--drop-body"])).code).toBe(0);
  return path;
}

test("quoted, code and prose `；1. ` are one item, not a boundary", () => {
  for (const cell of ['`cafe ask "a；1. b"` 只有一个判据', '他说 "x；2. y" 是一条', "只有一句；1. 里面带编号样式"]) {
    const parsed = criteriaItemsFromCell(cell);
    expect(parsed.items).toEqual([cell]);
    expect(parsed.joined).toBe(true);
  }
});

test("a real flattened list still splits", () => {
  expect(criteriaItemsFromCell("1. 甲；2. 乙；3. 丙").items).toEqual(["甲", "乙", "丙"]);
  expect(criteriaItemsFromCell("- 甲；- 乙").items).toEqual(["甲", "乙"]);
  expect(criteriaItemsFromCell("1) 甲；2) 乙").items).toEqual(["甲", "乙"]);
});

test("numbers that do not count up, or mixed markers, are not proven boundaries", () => {
  for (const cell of ["1. 甲；3. 乙", "1. 甲；1. 乙", "1. 甲；- 乙", "2. 甲；1. 乙"]) {
    const parsed = criteriaItemsFromCell(cell);
    expect(parsed.items.length).toBe(1);
    expect(parsed.joined).toBe(true);
  }
});

test("a `；2. ` inside a code span of a real list item does not split that item", () => {
  expect(criteriaItemsFromCell("1. 运行 `a；2. b`；2. 丙").items).toEqual(["运行 `a；2. b`", "丙"]);
});

test("sync --criteria-items skips an unprovable cell instead of recording a wrong split", async () => {
  const path = await closedWith('`cafe ask "a；1. b"` 只有一个判据');
  const preview = await run(["sync", path, "--criteria-items"]);
  expect(preview.stderr).not.toContain("record #2");
  const view = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(view.criteriaItems).toEqual(['`cafe ask "a；1. b"` 只有一个判据']);
});
