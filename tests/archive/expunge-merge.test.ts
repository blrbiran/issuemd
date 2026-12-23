import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { canonicalLedger, round42Fixtures } from "../ledger-fixtures.js";

// Round 42 A2 (#276): `expunge` refuses a move that would leave a closed
// `并入 #N` row pointing at an id no remaining open or closed row holds
// (the same relation `check` reports as W210).

const { fixture } = round42Fixtures("round42-expunge-merge");
const canonical = canonicalLedger();
const ROW6 = "| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n";
const MERGED = "| 91 | 并入 | | 重复的导出器 | 并入 #98 |\n| 98 | 已修 | | 旧导出器 | 已替换 |\n";
const mergedLedger = (rows = MERGED) => canonical.replace(ROW6, ROW6 + rows);
const targetOf = (path: string) => join(dirname(path), "rows.md");

/** Preview with `--dry-run --json`, then apply with the preview's token. */
const applyExpungePreview = async (path: string, ids: string[]) => {
  const target = targetOf(path);
  const preview = await run(["expunge", path, ...ids, "--to", target, "--dry-run", "--json"]);
  if (preview.code !== 0) return preview;
  const json = JSON.parse(preview.stdout);
  return run(["expunge", path, ...ids, "--to", target, "--if-unchanged", json.ifUnchanged ?? json.snapshot]);
};

test("a dangling merge is refused at preview, and a bare snapshot never reaches the plan", async () => {
  const path = fixture(mergedLedger());
  const target = targetOf(path);
  const before = readFileSync(path);
  const preview = await run(["expunge", path, "98", "--to", target, "--dry-run", "--json"]);
  expect(preview.code).toBe(2);
  expect(preview.stderr).toContain("#91 is merged into #98");
  // A read view's content snapshot is no longer a delete ticket (#308/S3b).
  const snapshot = createHash("sha256").update(before).digest("hex").slice(0, 16);
  const applied = await run(["expunge", path, "98", "--to", target, "--if-unchanged", snapshot]);
  expect(applied.code).toBe(4);
  expect(readFileSync(path)).toEqual(before);
  expect(existsSync(target)).toBe(false);
});

test("expunging target and dependent together succeeds", async () => {
  // 21 and 22 sit right above canonical's closed 7–20 range, so the fixture
  // has no unrelated W282 gaps and "0 warnings" can be asserted exactly.
  const path = fixture(mergedLedger("| 21 | 并入 | | 重复的导出器 | 并入 #22 |\n| 22 | 已修 | | 旧导出器 | 已替换 |\n"));
  expect((await applyExpungePreview(path, ["21", "22"])).code).toBe(0);
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect({ errors: report.diagnostics.errors, warnings: report.diagnostics.warnings }).toEqual({ errors: [], warnings: [] });
});

test("expunging only the dependent leaves the target and succeeds", async () => {
  const path = fixture(mergedLedger());
  expect((await applyExpungePreview(path, ["91"])).code).toBe(0);
  const checked = await run(["check", path]);
  expect(checked.stdout).not.toContain("W210");
});



test("a suffix merge target needs its exact dependent even when the bare target survives", async () => {
  const path = fixture(mergedLedger("| 91b | 并入 | | dependent | 并入 #98b |\n| 98 | 已修 | | sibling | done |\n| 98b | 已修 | | exact target | done |\n"));
  const result = await applyExpungePreview(path, ["98b"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("#91b is merged into #98b");
  expect(result.stderr).toContain("add 91b to the ids");
  expect(existsSync(targetOf(path))).toBe(false);
  expect((await applyExpungePreview(path, ["98b", "91b"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("| 98 | 已修 | | sibling | done |");
});
