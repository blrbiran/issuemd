import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// #168 / #174: the same multi-line criteria input must reach every verb with
// the same rule. Body write entry points accept a list block; a table cell
// cannot hold a newline, so `close --criteria` refuses instead of folding the
// newlines into spaces (which silently joined items).

const dir = mkdtempSync(join(tmpdir(), "issuemd-criteria-input-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
function fixture(text: string, name = `${++sequence}.md`): string {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}
async function ledger(body = "**现象**：甲。\n\n**验收判据**：旧。\n"): Promise<string> {
  const path = fixture(canonical);
  expect((await run(["body", path, "2", "--body-file", fixture(body)])).code).toBe(0);
  return path;
}
async function show(path: string) {
  return JSON.parse((await run(["show", path, "2", "--json"])).stdout);
}

test("criteria --criteria-file writes a list block that reads back item by item", async () => {
  const path = await ledger();
  const source = fixture("1. 甲。\n2. 乙。\n3. 丙。\n", "three.txt");
  const result = await run(["criteria", path, "2", "--criteria-file", source]);
  expect(result.code).toBe(0);
  const view = await show(path);
  expect(view.criteriaItems).toEqual(["甲。", "乙。", "丙。"]);
  expect(view.body.content).toContain("**验收判据**：\n");
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.errors).toHaveLength(0);
  expect(checked.warnings.filter(({ code }: { code: string }) => ["W264", "W268", "W206", "W261"].includes(code))).toHaveLength(0);
});

test("narrow --criteria-file keeps the items through status and note edits", async () => {
  const path = await ledger();
  const source = fixture("1. 甲。\n2. 乙。\n", "two.txt");
  const result = await run(["narrow", path, "2", "--criteria-file", source, "--status", "部分解决", "--note", "复测。"]);
  expect(result.code).toBe(0);
  const view = await show(path);
  expect(view.status).toBe("部分解决");
  expect(view.criteriaItems).toEqual(["甲。", "乙。"]);
});

test("criteria --criteria with a newline refuses and points at --criteria-file", async () => {
  const path = await ledger();
  const before = readFileSync(path, "utf8");
  const result = await run(["criteria", path, "2", "--criteria", "1. 甲。\n2. 乙。"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("--criteria-file");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("narrow --criteria with a newline refuses the same way", async () => {
  const path = await ledger();
  const result = await run(["narrow", path, "2", "--criteria", "1. 甲。\n2. 乙。"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("--criteria-file");
});

test("close --criteria with a newline refuses instead of folding to spaces", async () => {
  const path = await ledger();
  const open = fixture("**验收判据**：1. x。\n");
  expect((await run(["new", path, "--id", "40", "--title", "gate", "--body-file", open])).code).toBe(0);
  const before = readFileSync(path, "utf8");
  const result = await run(["close", path, "40", "--status", "已修", "--criteria", "1. 甲\n2. 乙\n3. 丙", "--drop-body"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("--criteria-file");
  expect(result.stderr).toContain("--criteria-from-body");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("close --criteria-file with more than one line refuses", async () => {
  const path = await ledger();
  expect((await run(["new", path, "--id", "40", "--title", "gate", "--body-file", fixture("**验收判据**：1. x。\n")])).code).toBe(0);
  const source = fixture("甲\n乙\n", "two-lines.txt");
  const result = await run(["close", path, "40", "--status", "已修", "--criteria-file", source, "--drop-body"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("one");
});

test("close --criteria-file with exactly one line still works", async () => {
  const path = await ledger();
  expect((await run(["new", path, "--id", "40", "--title", "gate", "--body-file", fixture("**验收判据**：1. x。\n")])).code).toBe(0);
  const result = await run(["close", path, "40", "--status", "已修", "--criteria-file", fixture("收尾判据。\n", "one.txt"), "--drop-body"]);
  expect(result.code).toBe(0);
  const view = JSON.parse((await run(["show", path, "40", "--json"])).stdout);
  expect(view.criteria).toBe("收尾判据。");
});

test("--criteria and --criteria-file together refuse", async () => {
  const path = await ledger();
  const result = await run(["criteria", path, "2", "--criteria", "甲。", "--criteria-file", fixture("乙。\n")]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("choose");
});

test("a criteria file that mixes prose after a list item refuses", async () => {
  const path = await ledger();
  const source = fixture("1. 甲。\n这是一段散文。\n", "mixed.txt");
  const result = await run(["criteria", path, "2", "--criteria-file", source]);
  expect(result.code).toBe(2);
});

test("a missing --criteria-file refuses", async () => {
  const path = await ledger();
  const result = await run(["criteria", path, "2", "--criteria-file", join(dir, "nope.txt")]);
  expect(result.code).toBe(2);
});

test("an empty --criteria-file refuses", async () => {
  const path = await ledger();
  const result = await run(["criteria", path, "2", "--criteria-file", fixture("\n\n", "empty.txt")]);
  expect(result.code).toBe(2);
});

test("--criteria-file cannot smuggle a label or heading", async () => {
  const path = await ledger();
  for (const text of ["**现象**：注入\n", "## 注入\n", "<!-- x -->\n"]) {
    const result = await run(["criteria", path, "2", "--criteria-file", fixture(text)]);
    expect(result.code).toBe(2);
  }
});