import { expect, test } from "bun:test";

test("criteriaOccurrences returns source-preserving canonical and supplement occurrences", async () => {
  const { criteriaOccurrences } = await import("../../src/ledger-edit.js");
  const body = [
    "**验收判据**：",
    "1. 第一条；含字面分号。",
    "",
    "**验收判据**：",
    "2. 第二条。",
    "",
    "**追加判据**：",
    "3. 第三条。",
    "",
    "**关闭时判据**：历史值。",
  ];
  const occurrences = criteriaOccurrences(body, 100);
  expect(occurrences.map(({ line, label, kind }) => ({ line, label, kind }))).toEqual([
    { line: 101, label: "验收判据", kind: "canonical" },
    { line: 104, label: "验收判据", kind: "canonical" },
    { line: 107, label: "追加判据", kind: "supplement" },
  ]);
  expect(occurrences[0]?.lines).toContain("1. 第一条；含字面分号。");
});

