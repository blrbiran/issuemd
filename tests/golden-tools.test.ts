// Round 72: the static parser that maps harvested calls to tests and decides
// what a test's body is (scripts/test-ranges.mjs). A wrong range would
// attribute a call to the wrong test or retire too much code.
import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
// @ts-ignore: a plain .mjs build script without declarations (tsc -p tsconfig.test.json needs this; the editor config does not)
import { describeRanges, testRanges } from "../scripts/test-ranges.mjs";
import { tempDir } from "./kit.js";

const dir = tempDir("issuemd-golden-tools-");

test("test ranges cover test, test.each, skipIf and describe nesting, ignoring brackets in strings", () => {
  const file = join(dir, "sample.test.ts");
  writeFileSync(file, [
    'import { describe, expect, test } from "bun:test";',
    'test("plain ) ( } name", async () => {',
    '  expect(")").toBe(")"); // a ) in a comment',
    "});",
    "",
    "test.each([",
    '  ["a", 1],',
    '  ["b", 2],',
    '])("row %s", (name, n) => {',
    "  expect(`${name}${n}`).toBeTruthy();",
    "});",
    "",
    'describe("group", () => {',
    '  test.skipIf(!archiveWrites)("gated", () => {',
    "    expect(1).toBe(1);",
    "  });",
    "  for (const x of [1]) {",
    '    test(`loop ${x}`, () => {});',
    "  }",
    "});",
    "",
  ].join("\n"));
  const ranges = (testRanges(file) as { start: number; end: number; name: string; head: string }[])
    .map(({ start, end, name, head }) => ({ start, end, name, head: head.trim() }));
  expect(ranges).toEqual([
    { start: 2, end: 4, name: "plain ) ( } name", head: "test(" },
    { start: 6, end: 11, name: "row %s", head: "test.each(" },
    { start: 14, end: 16, name: "gated", head: "test.skipIf(" },
    { start: 18, end: 18, name: "loop ${x}", head: "test(" },
  ]);
  expect((describeRanges(file) as { start: number; end: number; name: string }[]).map(({ start, end, name }) => ({ start, end, name })))
    .toEqual([{ start: 13, end: 20, name: "group" }]);
});
