import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { run } from "./cli.js";

// Round 42 A2 (#276): `expunge` refuses a move that would leave a closed
// `并入 #N` row pointing at an id no remaining open or closed row holds
// (the same relation `check` reports as W210).

const root = mkdtempSync(join(tmpdir(), "issuemd-round42-expunge-merge-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return path;
};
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

test("expunging a merge target alone is refused", async () => {
  const path = fixture(mergedLedger());
  const target = targetOf(path);
  const before = readFileSync(path);
  const r = await run(["expunge", path, "98", "--to", target, "--dry-run"]);
  expect(r.code).toBe(2);
  expect(r.stderr).toContain("issuemd expunge: #91 is merged into #98; expunging #98 would leave it dangling (W210); add 91 to the ids, or keep 98");
  expect(readFileSync(path)).toEqual(before);
  expect(existsSync(target)).toBe(false);
});

test("applying with a bare snapshot still refuses the dangling merge", async () => {
  const path = fixture(mergedLedger());
  const target = targetOf(path);
  const before = readFileSync(path);
  // The preview itself is refused (the gate is in the plan), so take the
  // content snapshot directly, as a read view would.
  const snapshot = createHash("sha256").update(before).digest("hex").slice(0, 16);
  const applied = await run(["expunge", path, "98", "--to", target, "--if-unchanged", snapshot]);
  expect(applied.code).toBe(2);
  expect(applied.stderr).toContain("#91 is merged into #98");
  expect(readFileSync(path)).toEqual(before);
  expect(existsSync(target)).toBe(false);
});

test("expunging target and dependent together succeeds", async () => {
  // 21 and 22 sit right above canonical's closed 7–20 range, so the fixture
  // has no unrelated W282 gaps and "0 warnings" can be asserted exactly.
  const path = fixture(mergedLedger("| 21 | 并入 | | 重复的导出器 | 并入 #22 |\n| 22 | 已修 | | 旧导出器 | 已替换 |\n"));
  expect((await applyExpungePreview(path, ["21", "22"])).code).toBe(0);
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect({ errors: report.errors, warnings: report.warnings }).toEqual({ errors: [], warnings: [] });
});

test("expunging only the dependent leaves the target and succeeds", async () => {
  const path = fixture(mergedLedger());
  expect((await applyExpungePreview(path, ["91"])).code).toBe(0);
  const checked = await run(["check", path]);
  expect(checked.stdout).not.toContain("W210");
});

test("a suffixed merge target is a different id: #98a is not covered by #98", async () => {
  // #98a exists: expunging #98 cannot dangle #91, which merges into #98a.
  const with98a = fixture(mergedLedger("| 91 | 并入 | | 重复的导出器 | 并入 #98a |\n| 98a | 已修 | | 新导出器 | 已替换 |\n| 98 | 已修 | | 旧导出器 | 已替换 |\n"));
  const target = targetOf(with98a);
  const r = await run(["expunge", with98a, "98", "--to", target, "--dry-run"]);
  expect(r.code).toBe(0);
  expect(r.stderr).not.toContain("would leave it dangling");
  expect(existsSync(target)).toBe(false);

  // Only #98 exists: #91 merges into the missing #98a, which check already
  // reports as W210. Expunging #98 is not what made it dangle, so it applies.
  const only98 = fixture(mergedLedger("| 91 | 并入 | | 重复的导出器 | 并入 #98a |\n| 98 | 已修 | | 旧导出器 | 已替换 |\n"));
  const w210 = JSON.parse((await run(["check", only98, "--json"])).stdout).warnings.filter((w: { code: string }) => w.code === "W210");
  expect(w210.map((w: { id: string }) => w.id)).toEqual(["91"]);
  const other = await run(["expunge", only98, "98", "--to", targetOf(only98), "--dry-run"]);
  expect(other.code).toBe(0);
  expect(other.stderr).not.toContain("would leave it dangling");
});

test("a plain range or comma row as the dependent: the remedy is the split, not a non-runnable add", async () => {
  const rows = "| 91–92 | 并入 | | 重复的导出器 | 并入 #98 |\n| 98 | 已修 | | 旧导出器 | 已替换 |\n";
  const path = fixture(mergedLedger(rows));
  const r = await run(["expunge", path, "98", "--to", targetOf(path), "--dry-run"]);
  expect(r.code).toBe(2);
  expect(r.stderr).toContain("expunging #98 would leave it dangling (W210); split 91–92 first (issuemd split FILE 91), then expunge it with the target, or keep 98");
  expect(r.stderr).not.toContain("add 91–92 to the ids");

  const comma = fixture(mergedLedger("| 91, 92 | 并入 | | 重复的导出器 | 并入 #98 |\n| 98 | 已修 | | 旧导出器 | 已替换 |\n"));
  const c = await run(["expunge", comma, "98", "--to", targetOf(comma), "--dry-run"]);
  expect(c.code).toBe(2);
  expect(c.stderr).toContain("split 91, 92 first (issuemd split FILE 91), then expunge it with the target, or keep 98");
});

test("a suffixed or too-wide source row: manual advice, no command that cannot run", async () => {
  const manual = "split the source row into plain single ids by hand, then expunge it with the target, or keep #98";
  // A lone suffixed id: `split` refuses a single-id row, `expunge` refuses a suffix.
  const lone = fixture(mergedLedger("| 91a | 并入 | | 重复的导出器 | 并入 #98 |\n| 98 | 已修 | | 旧导出器 | 已替换 |\n"));
  const l = await run(["expunge", lone, "98", "--to", targetOf(lone), "--dry-run"]);
  expect(l.code).toBe(2);
  expect(l.stderr).toContain("#91a is merged into #98; expunging #98 would leave it dangling (W210); " + manual);
  expect(l.stderr).not.toContain("issuemd split");
  expect(l.stderr).not.toContain("add 91a to the ids");

  // Any suffixed member blocks a one-step split.
  const mixed = fixture(mergedLedger("| 91a, 92 | 并入 | | 重复的导出器 | 并入 #98 |\n| 98 | 已修 | | 旧导出器 | 已替换 |\n"));
  const m = await run(["expunge", mixed, "98", "--to", targetOf(mixed), "--dry-run"]);
  expect(m.code).toBe(2);
  expect(m.stderr).toContain("#91a is merged into #98; expunging #98 would leave it dangling (W210); " + manual);
  expect(m.stderr).not.toContain("issuemd split");
  expect(m.stderr).not.toContain("add 91a");

  // Wider than split's 1000-id cap (and not covering the target).
  const wide = fixture(mergedLedger("| 121–1320 | 并入 | | 重复的导出器 | 并入 #98 |\n| 98 | 已修 | | 旧导出器 | 已替换 |\n"));
  const w = await run(["expunge", wide, "98", "--to", targetOf(wide), "--dry-run"]);
  expect(w.code).toBe(2);
  expect(w.stderr).toContain("#121 is merged into #98; expunging #98 would leave it dangling (W210); " + manual);
  expect(w.stderr).not.toContain("issuemd split");
});

test("more than five dangling relationships: the first five, then the count", async () => {
  const rows = [91, 92, 93, 94, 95, 96].map((id) => `| ${id} | 并入 | | 重复 ${id} | 并入 #98 |\n`).join("") +
    "| 98 | 已修 | | 旧导出器 | 已替换 |\n";
  const path = fixture(mergedLedger(rows));
  const r = await run(["expunge", path, "98", "--to", targetOf(path), "--dry-run"]);
  expect(r.code).toBe(2);
  for (const id of [91, 92, 93, 94, 95]) expect(r.stderr).toContain(`#${id} is merged into #98`);
  expect(r.stderr).not.toContain("#96 is merged into #98");
  expect(r.stderr).toContain("… and 1 more");
});

test("relationships list the most affected target first", async () => {
  const rows = "| 91 | 并入 | | 重复 91 | 并入 #97 |\n" +
    "| 92 | 并入 | | 重复 92 | 并入 #98 |\n| 93 | 并入 | | 重复 93 | 并入 #98 |\n" +
    "| 97 | 已修 | | 旧导出器 | 已替换 |\n| 98 | 已修 | | 旧导出器 | 已替换 |\n";
  const path = fixture(mergedLedger(rows));
  const r = await run(["expunge", path, "97", "98", "--to", targetOf(path), "--dry-run"]);
  expect(r.code).toBe(2);
  const lines = r.stderr.split("\n");
  const at97 = lines.findIndex((line) => line.includes("#91 is merged into #97"));
  const at98 = lines.findIndex((line) => line.includes("#92 is merged into #98"));
  expect(at97).toBeGreaterThan(-1);
  expect(at98).toBeGreaterThan(-1);
  expect(at98).toBeLessThan(at97);
});

test("a remaining range row still covers the target: no refusal", async () => {
  // #99 is held by the range row 99–100, which stays; expunging #98 cannot
  // dangle #91, and the check must not enumerate the range to decide.
  const path = fixture(mergedLedger("| 91 | 并入 | | 重复的导出器 | 并入 #99 |\n| 99–100 | 撤回 | | 无记录 | 早期关闭 |\n| 98 | 已修 | | 旧导出器 | 已替换 |\n"));
  const r = await run(["expunge", path, "98", "--to", targetOf(path), "--dry-run"]);
  expect(r.code).toBe(0);
  expect(r.stderr).not.toContain("would leave it dangling");
});