import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// #199/#192: a `--before` miss printed every label on one line, so labels
// containing commas or parentheses were cut in half and could not be copied;
// there was no near-miss suggestion and no reminder of what --before does.

const dir = mkdtempSync(join(tmpdir(), "issuemd-label-miss-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
const note = () => { const p = join(dir, `n-${++seq}.txt`); writeFileSync(p, "补充正文。\n"); return p; };

test("--before suggests a near-missing label and explains the flag", async () => {
  const path = fixture();
  const result = await run(["body", path, "2", "--append", "--before", "验收标准", "--body-file", note()]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("did you mean **验收判据**");
  expect(result.stderr).toContain("--before LABEL inserts the new text just before that label");
});

test("--before lists at most six candidates when there are many labels", async () => {
  const many = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛"].map((label) => `**${label}**：x`).join("\n\n");
  const path = fixture(canonical.replace(/(### Issue 2: [^\n]*\n)[\s\S]*?(?=\n### Issue 3:)/, (_m, head) => `${head}\n${many}\n`));
  const result = await run(["body", path, "2", "--append", "--before", "不存在", "--body-file", note()]);
  expect(result.code).toBe(2);
  const listed = result.stderr.split("\n").filter((line) => line.trimStart().startsWith("**"));
  expect(listed.length).toBeLessThanOrEqual(6);
  expect(result.stderr).toMatch(/more; all of them \(the labels field\): issuemd show .* --json/);
});

test("show --label lists candidates one per line, ready to copy", async () => {
  const path = fixture();
  const result = await run(["show", path, "2", "--label", "不存在"]);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("labels in #2:\n  **现象**\n");
  // No comma-joined run remains.
  expect(result.stderr).not.toContain("**现象**, **根因**");
});