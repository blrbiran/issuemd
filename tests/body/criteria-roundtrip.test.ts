import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { canonicalLedger, round42Fixtures } from "../ledger-fixtures.js";

// #169 / #173: a closed table cell is `；`-joined. When the parts carry list
// markers (`1. 甲；2. 乙`), the boundaries are recoverable; the flat cell no
// longer forces `criteriaItems` to length 1 and reopen rebuilds the list.
// `criteriaJoined` means "has `；` and the boundaries cannot be proven".

const { fixture } = round42Fixtures("criteria-roundtrip");
const canonical = canonicalLedger();
async function ledger(body: string): Promise<string> {
  const path = fixture(canonical);
  expect((await run(["body", path, "2", "--body-file", fixture(body)])).code).toBe(0);
  return path;
}
async function show(path: string, id = "2") {
  return JSON.parse((await run(["show", path, id, "--json"])).stdout);
}
const THREE = "**验收判据**\n\n1. 甲\n2. 乙；乙里含分号\n3. 丙\n";

test("a legacy cell with no record uses the compatibility heuristic", async () => {
  const path = fixture(canonical);
  // Simulate a ledger closed by an older build: cell only, no record frame.
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "Legacy placeholder", "--drop-body"])).code).toBe(0);
  const old = readFileSync(path, "utf8");
  expect(old).toContain("| Legacy placeholder |");
  writeFileSync(path, old.replace("| Legacy placeholder |", "| 1. 甲；2. 乙 |"));
  expect(readFileSync(path, "utf8")).not.toContain("criteria-items:v1");
  expect((await show(path)).criteriaItems).toEqual(["甲", "乙"]);
  // The read view still reports the compatibility split, but reopen does not
  // write a guess into the body; the corrected cell is restored verbatim.
  expect((await run(["reopen", path, "2"])).code).toBe(0);
  expect((await run(["show", path, "2", "--body-only"])).stdout).toContain("**验收判据**：1. 甲；2. 乙");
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