import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { makeFixture } from "./test-fixture.js";

// Regression tests for the independent review of the round-32 criteria items
// record. Each test reproduces a finding on the pre-fix build.

const dir = mkdtempSync(join(tmpdir(), "issuemd-record-integrity-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
function fixture(text: string): string {
  return makeFixture(dir, `${++sequence}.md`, text);
}

async function closedWithThree(): Promise<string> {
  const path = fixture(canonical);
  const body = fixture("**验收判据**\n\n1. 甲\n2. 乙\n3. 丙\n");
  expect((await run(["body", path, "2", "--body-file", body, "--drop-criteria"])).code).toBe(0);
  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  return path;
}

test("reopen keeps prose that sits immediately before the record (finding 1)", async () => {
  const path = await closedWithThree();
  const text = readFileSync(path, "utf8");
  const heading = "### 关闭判据记录 #2（";
  const at = text.indexOf(heading);
  expect(at).toBeGreaterThan(0);
  // The user's own paragraph is the line directly above the generated record.
  writeFileSync(path, `${text.slice(0, at)}用户在附录里自己写的一段话。\n${text.slice(at)}`);
  expect((await run(["reopen", path, "2"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("用户在附录里自己写的一段话。");
});

test("reopen keeps prose that sits immediately after the record (finding 1)", async () => {
  const path = await closedWithThree();
  const text = readFileSync(path, "utf8");
  const marker = "<!-- issuemd:criteria-items:end -->";
  const at = text.indexOf(marker) + marker.length;
  // No blank line: the record's end marker is immediately followed by the
  // user's line, which is where the off-by-one removal reaches.
  writeFileSync(path, `${text.slice(0, at)}\n紧跟在记录之后的用户文字。${text.slice(at)}`);
  expect((await run(["reopen", path, "2"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("紧跟在记录之后的用户文字。");
});

test("a single criterion that looks like a list is recorded at close (finding 2)", async () => {
  // One item whose text contains `；2. ` — a cell reader cannot tell it from
  // two items, so close must record the real boundary.
  const path = fixture(canonical);
  const body = fixture("**验收判据**\n\n1. 甲；2. 乙\n");
  expect((await run(["body", path, "2", "--body-file", body, "--drop-criteria"])).code).toBe(0);
  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  const view = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(view.criteriaItems).toEqual(["甲；2. 乙"]);
  expect((await run(["reopen", path, "2"])).code).toBe(0);
  const bodyOnly = (await run(["show", path, "2", "--body-only"])).stdout;
  expect(bodyOnly).not.toContain("2. 2. 乙");
  expect(bodyOnly).toContain("甲；2. 乙");
});

test("close with both --note and a multi-item record succeeds (finding 3)", async () => {
  const path = fixture(canonical);
  const body = fixture("**验收判据**\n\n1. 甲\n2. 乙\n");
  expect((await run(["body", path, "2", "--body-file", body, "--drop-criteria"])).code).toBe(0);
  const result = await run(["close", path, "2", "--status", "已修", "--criteria-from-body", "--note", "本轮复核。"]);
  expect(result.code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).toContain("关闭判据记录 #2");
  expect(text).toContain("关闭复核记录 #2");
});

test("a stale record can be re-recorded by the command W274 names (finding 4)", async () => {
  const path = await closedWithThree();
  // Change the cell, then run the command the diagnostic recommends.
  expect((await run(["close", path, "2", "--criteria", "1. 甲；2. 乙；3. 丙；4. 丁"])).code).toBe(0);
  const check = JSON.parse((await run(["check", path, "--json"])).stdout);
  const warning = check.warnings.find(({ code }: { code: string }) => code === "W274");
  expect(warning).toBeDefined();
  // `close --criteria` removes the record it invalidates, so this cell looks
  // unrecorded; the named command previews the boundaries it would record.
  const result = await run(["sync", path, "--criteria-items"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("#2");
});

test("A -> B -> A does not resurrect the old item record (finding 5)", async () => {
  const path = await closedWithThree();
  expect((await run(["close", path, "2", "--criteria", "1. 甲；2. 乙；3. 丙；4. 丁"])).code).toBe(0);
  expect((await run(["close", path, "2", "--criteria", "1. 甲；2. 乙；3. 丙"])).code).toBe(0);
  // The cell is byte-identical to the original, but the record was invalidated
  // by the corrections; it must not come back to life.
  const check = JSON.parse((await run(["check", path, "--json"])).stdout);
  const stale = check.warnings.find(({ code }: { code: string }) => code === "W274");
  expect(stale).toBeDefined();
  const view = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(view.criteriaItems).toEqual(["甲", "乙", "丙"]);
});