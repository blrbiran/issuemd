import { expect, test } from "bun:test";
import { criteriaItemsFromCell } from "../../src/criteria-items-record.js";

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

