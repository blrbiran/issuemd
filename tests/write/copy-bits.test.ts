import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 41 Task 14 (F3a-F3c, F4; G6-G9): list --all section headers, W250
// closed-row line, W278 copy hint naming both header lines, stamp docs.

const root = tempDir("issuemd-round41-copy-");
const reference = (name: string) => readFileSync(new URL(`../../skills/issuemd/references/${name}`, import.meta.url), "utf8");
let seq = 0;
const fresh = () => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, canonical);
  return path;
};

test.skipIf(!archiveWrites)("G8: W278 says which companion to copy, and the copy is accepted as it is", async () => {
  const path = fresh();
  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  const copy = join(path, "..", "y.md");
  copyFileSync(path, copy);
  const checked = await run(["check", copy]);
  expect(checked.stdout).toContain("copy 'x.archive.md' to 'y.archive.md'");
  const renamed = join(path, "..", "z.md");
  copyFileSync(path, renamed);
  copyFileSync(join(path, "..", "x.archive.md"), join(path, "..", "z.archive.md"));
  const rename = await run(["check", renamed]);
  expect(rename.stdout).not.toMatch(/W27[78]/u);
});

test("G9: writing.md says stop-family first labels do not stamp; 决定 is not a stop word", () => {
  const writing = reference("writing.md");
  const paragraph = writing.split("\n").find((line) => line.includes("stop family"));
  expect(paragraph).toBeDefined();
  expect(paragraph).toContain("结论");
  expect(paragraph).toContain("决定");
  expect(paragraph).toContain("stamp");
});
