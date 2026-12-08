import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { canonical, tempDir } from "../tests/kit.js";

// Round 35 (#159, #196): delete a custom section or one body block, with the
// same safety the ledger verbs give — never managed data, never occupancy.

const dir = tempDir("issuemd-round35-drop-");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
/** A ledger with a custom H2 between 正文 and 附录. */
const withSection = (section: string) => fixture(canonical.replace("## 附录\n", `${section}\n## 附录\n`));
const snapshot = (stderr: string) => /snapshot: ([0-9a-f]{16})/.exec(stderr)![1]!;

test("section --drop previews, requires the snapshot, then deletes the whole section", async () => {
  const path = withSection("## 复核记录汇总\n\n第一轮：通过。\n\n第二轮：通过。\n");
  const before = readFileSync(path, "utf8");
  const preview = await run(["section", path, "复核记录汇总", "--drop", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toMatch(/section "复核记录汇总": L\d+–L\d+, \d+ lines, \d+ bytes/);
  expect(readFileSync(path, "utf8")).toBe(before);
  const bare = await run(["section", path, "复核记录汇总", "--drop"]);
  expect(bare.code).toBe(2);
  expect(bare.stderr).toContain("--if-unchanged");
  const applied = await run(["section", path, "复核记录汇总", "--drop", "--if-unchanged", snapshot(preview.stderr)]);
  expect(applied.code).toBe(0);
  expect(applied.stderr).toMatch(/dropped section "复核记录汇总" \(\d+ lines, \d+ bytes\)/);
  const after = readFileSync(path, "utf8");
  expect(after).not.toContain("复核记录汇总");
  expect(after).toContain("\n\n## 附录\n");
  expect(after.length).toBeLessThan(before.length);
  expect(JSON.parse((await run(["check", path, "--json"])).stdout).errors).toEqual([]);
});

test("section --drop of the last section before EOF leaves the file well formed", async () => {
  const path = fixture(`${canonical.trimEnd()}\n\n## 尾节\n\n最后一段。\n`);
  const preview = await run(["section", path, "尾节", "--drop", "--dry-run"]);
  expect(preview.code).toBe(0);
  const applied = await run(["section", path, "尾节", "--drop", "--if-unchanged", snapshot(preview.stderr)]);
  expect(applied.code).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(`${canonical.trimEnd()}\n`);
});

