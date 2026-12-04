import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-round44-candidates-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let serial = 0;
function fixture(body: string): string {
  const path = join(dir, `${++serial}.md`);
  const source = canonical.replace(/(### Issue 2:[^\n]*\n)[\s\S]*?(?=### Issue 3:)/, `$1\n${body}\n\n`);
  writeFileSync(path, source);
  return path;
}
const base = "**验收判据**\n\n1. A\n2. B\n\n";

test.each([
  ["ordinary prose and a changed list", "说明段落。\n\n- C"],
  ["ordinary prose and a restarted list", "说明段落。\n\n1. C"],
  ["short caution and a changed list", "**注意**\n\n- C"],
  ["short caution and a restarted list", "**注意**\n\n1. C"],
  ["partial bold prose and a changed list", "**必须**先跑完 A。\n\n- C"],
  ["literal HTML comment opener and a changed list", "**注意**\n\n<pre>\n<!--\n</pre>\n\n- C"],
  ["literal HTML fence opener and a changed list", "**注意**\n\n<pre>\n```\n</pre>\n\n- C"],
])("%s is visible and blocks body-sourced close", async (_name, suffix) => {
  const path = fixture(base + suffix);
  const before = readFileSync(path);
  const checked = await run(["check", path, "--strict", "--json"]);
  const report = JSON.parse(checked.stdout);
  const firstItemLine = before.toString().split("\n").findIndex((line) => /^[-1][ .]+C$/.test(line)) + 1;
  const warning = report.warnings.find((warning: { code: string; id?: string }) => warning.code === "W290" && warning.id === "2");
  expect(warning).toMatchObject({ line: firstItemLine, candidates: [{ firstItemLine }] });
  expect(checked.code).toBe(3);
  const shown = await run(["show", path, "2", "--json"]);
  expect(JSON.parse(shown.stdout)).toMatchObject({ criteriaItems: ["A", "B"], diagnostics: { warnings: expect.arrayContaining([warning]) } });
  expect(shown.stderr).toContain("W290");
  const listed = await run(["list", path, "--json", "--with-body"]);
  expect(JSON.parse(listed.stdout).diagnostics.warnings).toContainEqual(warning);
  expect(listed.stderr).toContain("W290");
  for (const options of [["--dry-run", "--drop-body"], ["--drop-body"], ["--keep-body"]]) {
    const result = await run(["close", path, "2", "--criteria-from-body", ...options]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("W290");
    expect(readFileSync(path)).toEqual(before);
  }
});

test.each([
  ["review section", "**复测记录（2026-12-04）**\n\n- C"],
  ["stamped round", "**现场**：补充。 <!-- issuemd:seq 1 2026-12-04 -->\n\n- C"],
  ["non-goals", "**非目标**\n\n- C"],
  ["next steps", "**后续步骤**\n\n- C"],
  ["fenced list", "```\n- C\n```"],
  ["marker without criterion text", "说明。\n\n-   "],
  ["known numbered continuation", "**注意**\n\n3. C"],
])("%s is not a candidate list", async (_name, suffix) => {
  const path = fixture(base + suffix);
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(report.warnings.some((warning: { code: string; id?: string }) => warning.code === "W290" && warning.id === "2")).toBe(false);
});

test("an ambiguous member refuses the batch before any write", async () => {
  const path = fixture(base + "说明。\n\n- C");
  const before = readFileSync(path);
  const result = await run(["close", path, "3", "2", "--criteria-from-body", "--drop-body", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("nothing written");
  expect(result.stderr).toContain("W290");
  expect(readFileSync(path)).toEqual(before);
});

test("inserting a round before the candidate cannot hide the warning", async () => {
  const path = fixture(base + "**注意**\n\n- C");
  const fragment = join(dir, "review.txt");
  writeFileSync(fragment, "**复测记录**：补充独立复测。\n");
  const before = readFileSync(path);
  const result = await run(["body", path, "2", "--append", "--before", "注意", "--body-file", fragment]);
  expect(result.code).toBe(2);
  expect(readFileSync(path)).toEqual(before);
});

test("reviewed explicit criteria can still close the issue", async () => {
  const path = fixture(base + "说明。\n\n- C");
  const preview = await run(["close", path, "2", "--status", "已修", "--criteria", "A、B、C", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).toContain("| A、B、C |");
});
