import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// #193: W250 says "run 'issuemd prune FILE ID'" on every kept-body heading,
// but prune only accepts a closed *singleton* row. On a ledger whose closed
// rows hold several ids, every W250 was a dead end, and prune's refusal named
// a table line without saying the row needs splitting.

const dir = mkdtempSync(join(tmpdir(), "issuemd-prune-messages-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };

/** Close #2 with a kept body, then merge its closed row with #5's. */
async function mergedArchive(): Promise<string> {
  const path = fixture();
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "ok", "--keep-body"])).code).toBe(0);
  const text = readFileSync(path, "utf8");
  // Closed #2 and #5 sit as singleton rows; fold them into `2, 5`.
  const merged = /^(\| 2 \|[^\n]*\n)/m.exec(text);
  const five = /^(\| 5 \|[^\n]*\n)/m.exec(text);
  expect(merged).not.toBeNull();
  expect(five).not.toBeNull();
  const combined = text
    .replace(five![1]!, "")
    .replace(merged![1]!, "| 2, 5 | 已修 | P2 | 侧栏宽度不可调 | ok |\n");
  writeFileSync(path, combined);
  return path;
}

test("prune on an open issue says it is open, not 'singleton row'", async () => {
  const path = fixture();
  const result = await run(["prune", path, "2", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("is open, not a closed row");
  expect(result.stderr).not.toContain("singleton");
});

test("prune on a merged closed row names split", async () => {
  const path = await mergedArchive();
  const result = await run(["prune", path, "2", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("split");
  expect(result.stderr).toContain("split it first with `issuemd split FILE 2`");
});

test("W250 on a closed singleton keeps its exact wording", async () => {
  const path = fixture();
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "ok", "--keep-body"])).code).toBe(0);
  const check = await run(["check", path]);
  const closedRow = readFileSync(path, "utf8").split("\n").findIndex((line) => /^\| 2 \|/.test(line)) + 1;
  expect(check.stdout).toContain(`Issue body kept in 附录 by close --keep-body (closed row L${closedRow}); remove with 'issuemd prune FILE ID' when reopen is no longer needed`);
});

test("W250 on a merged closed row points at split first", async () => {
  const path = await mergedArchive();
  const check = await run(["check", path]);
  expect(check.stdout).toContain("holds several ids");
  expect(check.stdout).toContain("issuemd split FILE ID");
});