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
  const closed = await run(["close", path, "1", "--criteria-from-body", "--drop-body"]);
  expect(closed.code).toBe(2);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("sentence boundaries followed by a different list still block destructive close", async () => {
  for (const [first, second, between] of [
    ["1. 甲条。", "- 乙条。", ""],
    ["- 甲条。", "1. 乙条。", ""],
    ["2. 甲条。", "1. 乙条。", ""],
    ["1. 甲条。", "- 乙条。", "下面还有一项。\n\n"],
  ]) {
    const path = ledger();
    expect((await run(["new", path, "--title", "boundary probe", "--body-file", body(`**验收判据**：\n\n${first}\n\n${between}**重启后必须保留窗口宽度。**\n\n${second}\n`)])).code).toBe(0);
    const found = (await warnings(path)).filter(({ code }) => code === "W268");
    expect(found.length).toBeGreaterThan(0);
    expect(found[0]!.id).toBe("1");
    expect(found[0]!.line).toBe(readFileSync(path, "utf8").split("\n").findIndex((line) => line.includes("**重启后必须保留窗口宽度。**")) + 1);
    expect((await run(["check", path, "--strict"])).code).toBe(3);
    const before = readFileSync(path);
    for (const args of [[], ["--criteria-from-body"], ["--dry-run"], ["--criteria-from-body", "--dry-run"]]) {
      expect((await run(["close", path, "1", ...args, "--drop-body"])).code).toBe(2);
      expect(readFileSync(path).equals(before)).toBe(true);
    }
    expect((await run(["close", path, "1", "--keep-body", "--dry-run"])).code).toBe(0);
    expect((await run(["close", path, "1", "--status", "已修", "--criteria", "甲乙均已审阅", "--dry-run", "--drop-body"])).code).toBe(0);
    expect((await run(["close", path, "1", "--no-criteria", "--dry-run", "--drop-body"])).code).toBe(0);
    expect(readFileSync(path).equals(before)).toBe(true);
  }
});

test.each(["**离线复核必须全部通过。**", "**重启后必须保留窗口宽度。**（Windows）：下列情况也适用"])("sentence boundary %s cannot hide criteria", async (middle) => {
    const path = ledger();
    const text = `**验收判据**：\n\n1. 甲条。\n\n${middle}\n\n- 乙条。\n`;
    expect((await run(["new", path, "--title", "sentence probe", "--body-file", body(text)])).code).toBe(0);
    const expectedLine = readFileSync(path, "utf8").split("\n").findIndex((line) => line.includes(middle)) + 1;
    expect((await warnings(path)).some(({ code, line }) => code === "W268" && line === expectedLine), middle).toBe(true);
    expect((await run(["close", path, "1", "--criteria-from-body", "--drop-body"])).code).toBe(2);
});

test("inline criteria list followed by a sentence and new list blocks close", async () => {
  const path = ledger();
  const text = "**验收判据**：1. 甲条。\n\n**必须离线通过。**\n\n- 乙条。\n";
  expect((await run(["new", path, "--title", "inline list", "--body-file", body(text)])).code).toBe(0);
  expect((await warnings(path)).some(({ code }) => code === "W268")).toBe(true);
  expect((await run(["close", path, "1", "--criteria-from-body", "--dry-run", "--drop-body"])).code).toBe(2);
});

test("sentence scan sees real items but ignores literal examples", async () => {
  for (const [suffix, expectWarning] of [
    ["- 乙条。 <!-- 解释 -->", true],
    ["```\n- 示例\n```", false],
    ["<pre>\n- 示例\n</pre>", false],
    ["<!--\n- 示例\n-->", false],
    ["- - -", false],
    ["    - 示例", false],
  ] as const) {
    const path = ledger();
    const text = `**验收判据**：\n\n1. 甲条。\n\n**必须离线通过。**\n\n${suffix}\n`;
    expect((await run(["new", path, "--title", "visibility probe", "--body-file", body(text)])).code).toBe(0);
    expect((await warnings(path)).some(({ code }) => code === "W268"), suffix).toBe(expectWarning);
  }
});

test("a hidden HTML label cannot hide a following visible criteria item", async () => {
  const path = ledger();
  const text = "**验收判据**：\n\n1. 甲条。\n\n<pre>\n**示例**\n</pre>\n\n2. 乙条。\n";
  expect((await run(["new", path, "--title", "hidden label probe", "--body-file", body(text)])).code).toBe(0);
  expect((await warnings(path)).some(({ code }) => code === "W268")).toBe(true);
  const before = readFileSync(path);
  expect((await run(["close", path, "1", "--criteria-from-body", "--drop-body"])).code).toBe(2);
  expect(readFileSync(path).equals(before)).toBe(true);
});

test("a labelled review boundary with a later list is not a criteria warning", async () => {
  const path = ledger();
  const text = "**验收判据**：\n\n1. 甲条。\n\n**诚实边界**：本轮结果尚未达成。\n\n**第三轮实测**：如下。\n\n- 一项实际观察。\n";
  expect((await run(["new", path, "--title", "review section", "--body-file", body(text)])).code).toBe(0);
  expect((await warnings(path)).some(({ code }) => code === "W268")).toBe(false);
});

test("nested items and literal HTML markers cannot bypass the close guard", async () => {
  for (const middle of [
    "   **必须离线通过。**\n\n    - 乙项",
    "**必须离线通过。**\n\n**仅在离线**运行这条检查\n\n- 乙项",
    "**必须离线通过。**\n\n<textarea>\n```\n</textarea>\n\n- 乙项",
    "**必须离线通过。**\n\n<textarea>\n<!--\n</textarea>\n\n- 乙项",
    "**必须离线通过。**\n\n<textarea>\n```\n</textarea>\n\n<textarea>\n<!--\n</textarea>\n\n- 乙项",
    "**必须离线通过。**\n\n<!--\n<textarea>\n-->\n\n- 乙项",
  ]) {
    const path = ledger();
    expect((await run(["new", path, "--title", "visibility regression", "--body-file", body("**验收判据**：\n\n1. 甲项\n\nPLACEHOLDER\n")])).code).toBe(0);
    writeFileSync(path, readFileSync(path, "utf8").replace("PLACEHOLDER", middle));
    expect((await warnings(path)).some(({ code }) => code === "W268"), middle).toBe(true);
    const before = readFileSync(path);
    expect((await run(["close", path, "1", "--criteria-from-body", "--dry-run", "--drop-body"])).code).toBe(2);
    expect(readFileSync(path).equals(before)).toBe(true);
  }
});

test("ordinary bold prose and literal HTML do not create a sentence boundary", async () => {
  for (const middle of [
    "**环境** 已检查。\n\n- 独立列表",
    "<pre>\n**环境** 已检查。\n</pre>\n\n- 独立列表",
    "**必须离线通过。**\n\n     - 示例",
  ]) {
    const path = ledger();
    expect((await run(["new", path, "--title", "non-boundary probe", "--body-file", body(`**验收判据**：\n\n1. 甲项\n\n${middle}\n`)])).code).toBe(0);
    expect((await warnings(path)).some(({ code }) => code === "W268"), middle).toBe(false);
  }
});

test("a punctuated review heading with a round is not treated as a criteria cut", async () => {
  const path = ledger();
  const text = "**验收判据**：\n\n1. 甲条。\n\n**2026-11-26 第二十四轮复核（`6fe42c8`）：部分达成，按「部分解决」保留。**\n\n已达成的内容。\n\n- 一项观察。\n";
  expect((await run(["new", path, "--title", "review heading", "--body-file", body(text)])).code).toBe(0);
  expect((await warnings(path)).some(({ code }) => code === "W268")).toBe(false);
  expect((await run(["close", path, "1", "--criteria-from-body", "--dry-run", "--drop-body"])).code).toBe(0);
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
  const closed = await run(["close", path, "1", "--criteria-from-body", "--drop-body"]);
  expect(closed.code).toBe(2);
});
