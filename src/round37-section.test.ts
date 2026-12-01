import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 37 #214: `section --help` names the 附录 H3 form, and a duplicate H3
// title has a working exit (`--line L`) instead of "rename one first" with no
// verb that renames.

const dir = mkdtempSync(join(tmpdir(), "issuemd-round37-section-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let n = 0;
const write = (text: string) => {
  const path = join(dir, `${++n}.md`);
  writeFileSync(path, text);
  return path;
};

test("section --help describes H3 subsections of 附录", async () => {
  const help = await run(["section", "--help"]);
  expect(help.stdout + help.stderr).toContain("### TITLE");
  expect(help.stdout + help.stderr).toContain("--line");
  expect(help.stdout + help.stderr).not.toContain("delete a custom H2 section (preview");
});

test("duplicate H3 titles: the refusal offers --line, and --line drops exactly that copy", async () => {
  const path = write(canonical.trimEnd() + "\n\n### 同名\n\n甲\n\n### 同名\n\n乙\n");
  const dup = await run(["section", path, "### 同名", "--drop", "--dry-run"]);
  expect(dup.code).toBe(2);
  expect(dup.stderr).not.toContain("rename one first");
  const lines = [...dup.stderr.matchAll(/L(\d+)/g)].map((match) => Number(match[1]));
  const second = lines[1]!;
  expect(dup.stderr).toContain(`--line ${second}`);
  const dry = await run(["section", path, "### 同名", "--drop", "--line", String(second), "--dry-run"]);
  expect(dry.code).toBe(0);
  const snapshot = /snapshot: ([0-9a-f]{16})/.exec(dry.stderr)![1]!;
  expect((await run(["section", path, "### 同名", "--drop", "--line", String(second), "--if-unchanged", snapshot])).code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).toContain("### 同名\n\n甲");
  expect(text).not.toContain("乙");
});

test("--line must name one of the matching headings", async () => {
  const path = write(canonical.trimEnd() + "\n\n### 同名\n\n甲\n\n### 同名\n\n乙\n");
  const wrong = await run(["section", path, "### 同名", "--drop", "--line", "3", "--dry-run"]);
  expect(wrong.code).toBe(2);
  expect(wrong.stderr).toMatch(/L3 is not a '### 同名' heading; matches: L\d+, L\d+/);
  const bad = await run(["section", path, "### 同名", "--drop", "--line", "x", "--dry-run"]);
  expect(bad.code).toBe(2);
});
