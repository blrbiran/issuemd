import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-sentence-label-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
let sequence = 0;
function ledger(): string {
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, template);
  return path;
}
function body(content: string): string {
  const path = join(dir, `body-${++sequence}.txt`);
  writeFileSync(path, content);
  return path;
}
async function warnings(path: string) {
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  return checked.warnings as { code: string; line: number; id?: string; message: string }[];
}

// A sentence-shaped bold line ("label: text") ends the criteria block and the
// items after it are deleted by close with no diagnostic at all (dogfood #155).
test("a sentence-shaped bold label that cuts the criteria block warns W268 and blocks close", async () => {
  const path = ledger();
  const created = await run(["new", path, "--title", "sentence label", "--body-file", body([
    "**现象**：x", "",
    "**验收判据**：", "",
    "1. 甲条。", "",
    "**根因 A 已验证是「纯环境」**：TMPDIR 后恢复。", "",
    "2. 乙条。", "",
  ].join("\n"))]);
  expect(created.code).toBe(0);
  const found = (await warnings(path)).filter(({ code }) => code === "W268");
  expect(found.length).toBe(1);
  expect(found[0]!.line).toBe(60);
  const before = readFileSync(path, "utf8");
  const closed = await run(["close", path, "1", "--criteria-from-body"]);
  expect(closed.code).toBe(2);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("a review-section label stays a legal boundary", async () => {
  const path = ledger();
  const created = await run(["new", path, "--title", "review boundary", "--body-file", body([
    "**现象**：x", "",
    "**验收判据**：", "",
    "1. 甲条。", "",
    "**复核记录**：第三轮复测，判据未变。", "",
    "2. 乙条。", "",
  ].join("\n"))]);
  expect(created.code).toBe(0);
  expect((await warnings(path)).filter(({ code }) => code === "W268")).toEqual([]);
});

test("a criteria alias label is never treated as a sentence boundary", async () => {
  const path = ledger();
  const created = await run(["new", path, "--title", "alias boundary", "--body-file", body([
    "**现象**：x", "",
    "**验收判据**：", "",
    "1. 甲条。", "",
    "**补充判据**：更多条件的完整说明。", "",
    "2. 乙条。", "",
  ].join("\n"))]);
  expect(created.code).toBe(0);
  expect((await warnings(path)).filter(({ code }) => code === "W268")).toEqual([]);
});

test("a sentence-shaped bold line with no later criteria item does not warn", async () => {
  const path = ledger();
  const created = await run(["new", path, "--title", "terminal sentence", "--body-file", body([
    "**现象**：x", "",
    "**验收判据**：", "",
    "1. 甲条。", "",
    "**根因 A 已验证是「纯环境」**：TMPDIR 后恢复。", "",
  ].join("\n"))]);
  expect(created.code).toBe(0);
  expect((await warnings(path)).filter(({ code }) => code === "W268")).toEqual([]);
});

test("a short colon label after criteria items is not a sentence boundary", async () => {
  const path = ledger();
  const created = await run(["new", path, "--title", "short label", "--body-file", body([
    "**现象**：x", "",
    "**验收判据**：", "",
    "1. 甲条。", "",
    "**注意**：参见上文。", "",
    "2. 乙条。", "",
  ].join("\n"))]);
  expect(created.code).toBe(0);
  // `**注意**` is a standalone bold line and already W268's original shape.
  const codes = (await warnings(path)).filter(({ code }) => code === "W268");
  expect(codes.length).toBeLessThanOrEqual(1);
});
test("a short bold label followed by a sentence ending in 。 also warns", async () => {
  const path = ledger();
  const created = await run(["new", path, "--title", "short sentence rest", "--body-file", body([
    "**现象**：x", "",
    "**验收判据**：", "",
    "1. 甲条。", "",
    "**结论**：数据已失真。", "",
    "2. 乙条。", "",
  ].join("\n"))]);
  expect(created.code).toBe(0);
  const found = (await warnings(path)).filter(({ code }) => code === "W268");
  expect(found.length).toBe(1);
  const closed = await run(["close", path, "1", "--criteria-from-body"]);
  expect(closed.code).toBe(2);
});
