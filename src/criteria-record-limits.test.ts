import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { makeFixture } from "./test-fixture.js";

// Second independent review of the criteria items record: the record limits
// must fail cleanly, reopen must not touch a record it cannot prove unique,
// and repeated close/reopen must be byte-stable.

const dir = mkdtempSync(join(tmpdir(), "issuemd-record-limits-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
function fixture(text: string): string {
  return makeFixture(dir, `${++sequence}.md`, text);
}
async function ledgerWithCriterion(): Promise<string> {
  const path = fixture(canonical);
  expect((await run(["body", path, "2", "--body-file", fixture("**验收判据**：旧。\n"), "--drop-criteria"])).code).toBe(0);
  return path;
}

test("a body above the record limit is refused cleanly, not a crash", async () => {
  const path = await ledgerWithCriterion();
  const items = Array.from({ length: 501 }, (_, index) => `${index + 1}. 条目${index + 1}。`).join("\n");
  expect((await run(["body", path, "2", "--body-file", fixture(`**验收判据**\n\n${items}\n`), "--drop-criteria"])).code).toBe(0);
  const before = readFileSync(path, "utf8");
  const result = await run(["close", path, "2", "--criteria-from-body", "--drop-body"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("500");
  expect(readFileSync(path, "utf8")).toBe(before);
  // The row was never closed, so reopen is a normal no-op on the open row.
  expect((await run(["reopen", path, "2"])).code).toBe(0);
});

test("reopen refuses when a record is duplicated", async () => {
  const path = await ledgerWithCriterion();
  expect((await run(["body", path, "2", "--body-file", fixture("**验收判据**\n\n1. 甲\n2. 乙\n"), "--drop-criteria"])).code).toBe(0);
  expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  const text = readFileSync(path, "utf8");
  const start = text.indexOf("### 关闭判据记录 #2");
  const marker = "<!-- issuemd:criteria-items:end -->";
  const end = text.indexOf(marker) + marker.length;
  writeFileSync(path, `${text.slice(0, end)}\n${text.slice(start, end)}${text.slice(end)}`);
  const before = readFileSync(path, "utf8");
  const result = await run(["reopen", path, "2"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("criteria items");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("reopen refuses when a record is malformed", async () => {
  const path = await ledgerWithCriterion();
  expect((await run(["body", path, "2", "--body-file", fixture("**验收判据**\n\n1. 甲\n2. 乙\n"), "--drop-criteria"])).code).toBe(0);
  expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  const text = readFileSync(path, "utf8").replace(/<!-- issuemd:criteria-items:v1 id=2 cell=[0-9a-f]{16} lines=\d+ -->/, "<!-- issuemd:criteria-items:v1 id=2 cell=0123456789abcdef lines=9 -->");
  writeFileSync(path, text);
  const before = readFileSync(path, "utf8");
  const result = await run(["reopen", path, "2"]);
  expect(result.code).toBe(3);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("close -> reopen -> close is byte-identical with a user appendix", async () => {
  const path = await ledgerWithCriterion();
  expect((await run(["body", path, "2", "--body-file", fixture("**验收判据**\n\n1. 甲\n2. 乙\n"), "--drop-criteria"])).code).toBe(0);
  expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  const closed = readFileSync(path, "utf8");
  for (let cycle = 0; cycle < 3; cycle++) {
    expect((await run(["reopen", path, "2"])).code).toBe(0);
    expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  }
  expect(readFileSync(path, "utf8")).toBe(closed);
});

test("sync --criteria-items previews the proposed items", async () => {
  const path = fixture(canonical);
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "1. 甲；2. 乙", "--drop-body"])).code).toBe(0);
  const preview = await run(["sync", path, "--criteria-items"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("甲");
  expect(preview.stderr).toContain("乙");
});