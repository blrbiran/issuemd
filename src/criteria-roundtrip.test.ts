import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// #169 / #173: a closed table cell is `；`-joined. When the parts carry list
// markers (`1. 甲；2. 乙`), the boundaries are recoverable; the flat cell no
// longer forces `criteriaItems` to length 1 and reopen rebuilds the list.
// `criteriaJoined` means "has `；` and the boundaries cannot be proven".

const dir = mkdtempSync(join(tmpdir(), "issuemd-criteria-roundtrip-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
function fixture(text: string, name = `${++sequence}.md`): string {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}
async function ledger(body: string): Promise<string> {
  const path = fixture(canonical);
  expect((await run(["body", path, "2", "--body-file", fixture(body)])).code).toBe(0);
  return path;
}
async function show(path: string, id = "2") {
  return JSON.parse((await run(["show", path, id, "--json"])).stdout);
}
const THREE = "**验收判据**\n\n1. 甲\n2. 乙；乙里含分号\n3. 丙\n";

test("default close keeps three items and reopen restores the list", async () => {
  const path = await ledger(THREE);
  const before = (await show(path)).criteriaItems;
  expect(before).toEqual(["甲", "乙；乙里含分号", "丙"]);

  expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  const closed = await show(path);
  expect(closed.criteriaItems).toEqual(["甲", "乙；乙里含分号", "丙"]);
  expect(closed.criteriaJoined).toBeUndefined();

  expect((await run(["reopen", path, "2"])).code).toBe(0);
  const reopened = await show(path);
  expect(reopened.criteriaItems).toEqual(["甲", "乙；乙里含分号", "丙"]);
  const body = (await run(["show", path, "2", "--body-only"])).stdout;
  // A list block, one item per line, under the label line.
  expect(body).toContain("**验收判据**：\n1. 甲\n2. 乙；乙里含分号\n3. 丙");
});

test("close → reopen → close leaves the cell byte-identical", async () => {
  const path = await ledger(THREE);
  expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  const first = (await show(path)).criteria;
  expect((await run(["reopen", path, "2"])).code).toBe(0);
  expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  expect((await show(path)).criteria).toBe(first);
});

test("a single criterion containing a semicolon is not 'joined'", async () => {
  const path = await ledger("**验收判据**\n\n1. 只有一个条件，但里面带分号：先做 A；再做 B。\n");
  expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  // One item: the close writes no record, and the cell opens with a marker,
  // so the compatibility heuristic treats it as a proven single item.
  const view = await show(path);
  expect(view.criteriaItems).toEqual(["只有一个条件，但里面带分号：先做 A；再做 B。"]);
  expect(view.criteriaJoined).toBeUndefined();
  // A single item is recorded too: the cell cannot prove it is one item.
  expect(readFileSync(path, "utf8")).toContain("criteria-items:v1");
});

test("an ambiguous cell is restored from the record, not the heuristic (#169)", async () => {
  // The flattened cell `1. 甲；2. 乙` is also one criterion reading "甲；2. 乙".
  // Only the record written at close time can tell; reopen must use it.
  const path = await ledger("**验收判据**\n\n1. 甲\n2. 乙\n");
  expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("criteria-items:v1 id=2");
  expect((await show(path)).criteriaItems).toEqual(["甲", "乙"]);
  expect((await run(["reopen", path, "2"])).code).toBe(0);
  const body = (await run(["show", path, "2", "--body-only"])).stdout;
  expect(body).toContain("1. 甲\n2. 乙");
});

test("a criteria correction invalidates the stale record", async () => {
  const path = await ledger("**验收判据**\n\n1. 甲\n2. 乙\n");
  expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  expect((await run(["close", path, "2", "--criteria", "单一判据；含分号", "--drop-body"])).code).toBe(0);
  const view = await show(path);
  expect(view.criteria).toBe("单一判据；含分号");
  // The recorded items no longer describe this cell; the cell is one item.
  expect(view.criteriaItems).toEqual(["单一判据；含分号"]);
  expect(view.criteriaJoined).toBe(true);
});

test("a legacy cell with no record uses the compatibility heuristic", async () => {
  const path = fixture(canonical);
  // Simulate a ledger closed by an older build: cell only, no record frame.
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "1. 甲；2. 乙", "--drop-body"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).not.toContain("criteria-items:v1");
  expect((await show(path)).criteriaItems).toEqual(["甲", "乙"]);
  // The read view still reports the compatibility split, but reopen does not
  // write a guess into the body; the corrected cell is restored verbatim.
  expect((await run(["reopen", path, "2"])).code).toBe(0);
  expect((await run(["show", path, "2", "--body-only"])).stdout).toContain("**验收判据**：1. 甲；2. 乙");
});

test("a flat cell without list markers keeps the joined signal", async () => {
  const path = fixture(canonical);
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "甲；乙", "--drop-body"])).code).toBe(0);
  const view = await show(path);
  expect(view.criteriaItems).toEqual(["甲；乙"]);
  expect(view.criteriaJoined).toBe(true);
});

test("a flat cell without a semicolon is one clean item", async () => {
  const path = fixture(canonical, "one.md");
  const view = await show(path, "1");
  expect(view.criteriaItems).toEqual(["`a1b2c3d`：连续 3 轮 12/12"]);
  expect(view.criteriaJoined).toBeUndefined();
});

test("partial items (2 of 3) still separate", async () => {
  const path = await ledger("**验收判据**\n\n1. 甲\n2. 乙\n");
  expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  expect((await show(path)).criteriaItems).toEqual(["甲", "乙"]);
});

test("a closed row reopened with a non-已修 status keeps the list under 关闭理由", async () => {
  const path = await ledger(THREE);
  expect((await run(["close", path, "2", "--status", "决定不改", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  expect((await run(["reopen", path, "2"])).code).toBe(0);
  const body = (await run(["show", path, "2", "--body-only"])).stdout;
  expect(body).toContain("**关闭理由**");
  // The items survive either as list lines or as the closing-reason text.
  expect(body).toContain("乙；乙里含分号");
});