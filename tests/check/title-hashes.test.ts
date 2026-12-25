// Round 34 (dogfood #27): a hash in an issue's title is one title in several
// places. `sync --fix-hashes` wraps every copy at once, as `rename` would.
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, pinnedDate, tempDir } from "../kit.js";

pinnedDate("2026-12-25");
const root = tempDir("issuemd-title-hashes-");
let seq = 0;
async function filed(...titles: string[]) {
  const file = join(root, `${++seq}.md`);
  for (const [at, title] of titles.entries()) {
    expect((await run(["new", file, "--title", title, "--criteria", "works", ...(at === 0 ? ["--create"] : [])])).code).toBe(0);
  }
  return file;
}
const read = (file: string) => readFileSync(file, "utf8");
const fix = (file: string, ...more: string[]) => run(["sync", file, "--fix-hashes", ...more]);

test("wraps the table summary and the body title together, once", async () => {
  const file = await filed("Regression from 47f9892 and a1b2c3d", "Already `47f9892`");
  const fixed = await fix(file, "--require-complete");
  expect(fixed.code).toBe(0);
  expect(fixed.stderr).toContain("W202: wrapped 4, skipped 0, remaining 0");
  expect(read(file)).toContain("| Regression from `47f9892` and `a1b2c3d` |");
  expect(read(file)).toContain("### Issue 1: Regression from `47f9892` and `a1b2c3d`\n");
  expect((await run(["check", file, "--strict"])).stdout).toContain("0 errors, 0 warnings");
  expect((await fix(file)).stdout).toBe("(no changes)\n");
});

test("a title with a pipe keeps its escaped cell", async () => {
  const file = await filed("a | b since 47f9892");
  expect((await fix(file)).code).toBe(0);
  expect(read(file)).toContain("| a \\| b since `47f9892` |");
  expect((await run(["check", file, "--strict"])).code).toBe(0);
});

test("a hash inside a longer identifier stays as it is", async () => {
  const file = await filed("Broken in v1.2.3-abcdef1 and 47f9892(");
  const before = read(file);
  const result = await fix(file);
  expect(result.code).toBe(0);
  expect(read(file).match(/`47f9892`/g)).toHaveLength(2);
  expect(read(file)).toContain("v1.2.3-abcdef1");
  expect(before).not.toBe(read(file));
});

test("titles that already differ are not reconciled", async () => {
  const file = await filed("Regression from 47f9892");
  const drifted = read(file).replace("### Issue 1: Regression from 47f9892", "### Issue 1: Another title 47f9892");
  writeFileSync(file, drifted);
  const result = await fix(file);
  expect(result.stderr).toContain("skipped 2");
  expect(result.stderr).toContain("differ");
  expect(read(file)).toBe(drifted);
});

test.skipIf(!archiveWrites)("a closed row's summary is wrapped too, and reopen still restores the issue", async () => {
  const file = await filed("Regression from 47f9892");
  expect((await run(["close", file, "1"])).code).toBe(0);
  expect((await fix(file)).stderr).toContain("remaining 0");
  expect(read(file)).toContain("| Regression from `47f9892` |");
  expect((await run(["reopen", file, "1"])).code).toBe(0);
  expect((await run(["check", file, "--strict"])).stdout).toContain("0 errors, 0 warnings");
});
