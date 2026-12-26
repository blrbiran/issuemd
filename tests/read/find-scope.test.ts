import { expect, test } from "bun:test";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writer } from "../kit.js";
import { round42Fixtures } from "../ledger-fixtures.js";
const { fixture } = round42Fixtures("find-scope", "flat");

test("text zero-match output names the scan scope and keeps exit 0", async () => {
  const result = await run(["find", fixture(), "zzz-not-there"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toMatch(/^\(no matches; scanned \d+ rows, \d+ bodies, \d+ archives/);
});

// #514: these are found after parsing, so a count of the parse errors missed them.
const damaged = writer(tempDir("issuemd-find-scope-"));
test.each([
  ["E106", (text: string) => text.replace("### Issue 2: 侧栏宽度不可调", "### Issue 2: 侧栏另一个题目")],
  ["E112", (text: string) => text.replace("| 1 | 已修 |", "| 1 | 未决 |")],
  ["E131", (text: string) => text.replace(/## 附录\n/u, "## 附录\n\n### 关闭判据记录 #4（2026-12-25）\n\n正文\n")],
  ["E133", (text: string) => text.replace("## 怎么用", "<!-- issuemd:expunged: 3,,5 -->\n\n## 怎么用")],
  ["E135", (text: string) => text.replace("## 怎么用", "<!-- issuemd:relations:begin -->\n\n## 怎么用")],
] as const)("find is not complete over a ledger with %s", async (code, damage) => {
  const text = damage(canonical);
  expect(text).not.toBe(canonical);
  const result = await run(["find", damaged(text), "侧栏", "--json"]);
  expect(result.code).toBe(0);
  const out = JSON.parse(result.stdout);
  expect(out.diagnostics.errors.map((entry: { code: string }) => entry.code)).toContain(code);
  expect(out.scope.complete).toBe(false);
  expect(out.matches.length).toBeGreaterThan(0);
  expect(JSON.parse((await run(["find", damaged(canonical), "侧栏", "--json"])).stdout).scope.complete).toBe(true);
});
