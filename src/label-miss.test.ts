import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { canonical, tempDir } from "../tests/kit.js";

// #199/#192: a `--before` miss printed every label on one line, so labels
// containing commas or parentheses were cut in half and could not be copied;
// there was no near-miss suggestion and no reminder of what --before does.

const dir = tempDir("issuemd-label-miss-");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
const note = () => { const p = join(dir, `n-${++seq}.txt`); writeFileSync(p, "补充正文。\n"); return p; };

test("--before lists at most six candidates when there are many labels", async () => {
  const many = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛"].map((label) => `**${label}**：x`).join("\n\n");
  const path = fixture(canonical.replace(/(### Issue 2: [^\n]*\n)[\s\S]*?(?=\n### Issue 3:)/, (_m, head) => `${head}\n${many}\n`));
  const result = await run(["body", path, "2", "--append", "--before", "不存在", "--body-file", note()]);
  expect(result.code).toBe(2);
  const listed = result.stderr.split("\n").filter((line) => line.trimStart().startsWith("**"));
  expect(listed.length).toBeLessThanOrEqual(6);
  expect(result.stderr).toMatch(/more; all of them \(the labels field\): issuemd show .* --json/);
});

