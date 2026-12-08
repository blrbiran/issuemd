import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Round 73 (spec §6.3, §13 I7): a write planner reads only through its
 * WriteSnapshot. It may not import the file system, the ledger IO module,
 * the lock or the archive readers, and may not read the environment or the
 * clock; the executor owns all of that. Transitive reads through
 * parseLedger/checkLedger are allowed (I7). Modules a task migrates into a
 * planner's direct imports are added to EXTRA below in that task.
 */
const src = new URL("../src/", import.meta.url).pathname;
const plannerDir = join(src, "write", "planners");
const EXTRA: string[] = [];

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return walk(path);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [path] : [];
  });
}

const FORBIDDEN_MODULES = /^(?:node:)?fs(?:\/promises)?$|(?:^|\/)(?:io|lock|archive-file|archive-index)\.js$/;
const FORBIDDEN_TEXT = [/process\.env/, /new Date\b/, /Date\.now\b/];

test("the write planners exist", () => {
  expect(walk(plannerDir).map((path) => relative(src, path)).sort()).toEqual(expect.arrayContaining(["write/planners/cell.ts", "write/planners/rename.ts"]));
});

test("write planners do no IO of their own", () => {
  const files = [...walk(plannerDir), ...EXTRA.map((name) => join(src, name))];
  const problems = files.flatMap((path) => {
    const text = readFileSync(path, "utf8");
    const specifiers = [...text.matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)].map((match) => match[1]!);
    return [
      ...specifiers.filter((spec) => FORBIDDEN_MODULES.test(spec)).map((spec) => `${relative(src, path)} imports ${spec}`),
      ...FORBIDDEN_TEXT.filter((pattern) => pattern.test(text)).map((pattern) => `${relative(src, path)} uses ${pattern.source}`),
    ];
  });
  expect(problems).toEqual([]);
});

test("the purity scan catches what it forbids", () => {
  expect(FORBIDDEN_MODULES.test("node:fs")).toBe(true);
  expect(FORBIDDEN_MODULES.test("fs")).toBe(true);
  expect(FORBIDDEN_MODULES.test("../../io.js")).toBe(true);
  expect(FORBIDDEN_MODULES.test("../../lock.js")).toBe(true);
  expect(FORBIDDEN_MODULES.test("../../archive-file.js")).toBe(true);
  expect(FORBIDDEN_MODULES.test("../../archive-index.js")).toBe(true);
  expect(FORBIDDEN_MODULES.test("../../archive-index-config.js")).toBe(false);
  expect(FORBIDDEN_MODULES.test("../../edit-plan.js")).toBe(false);
});
