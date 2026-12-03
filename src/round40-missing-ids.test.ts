import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 40 C Task 3 (spec §3.3, §11 S3/S5; dogfood #245): W282 lists ids
// missing from the tables (advisory), and `sync --expunged` records them once.

const root = mkdtempSync(join(tmpdir(), "issuemd-round40-missing-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");

/** canonical (rows 1-6, range 7–20) with rows 5 and 6 gone: 5 and 6 are missing, 7–20 are covered by the range. */
const gapped = canonical
  .replace("| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n", "")
  .replace("| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n", "");
const withPreamble = (markers: string, text = gapped) => text.replace("# Demo Issue 台账\n", `# Demo Issue 台账\n\n${markers}\n`);

let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return path;
};
const read = (path: string) => readFileSync(path, "utf8");
const report = async (path: string, ...extra: string[]) => {
  const result = await run(["check", path, "--json", ...extra]);
  const json = JSON.parse(result.stdout);
  return { code: result.code, w282: json.warnings.filter((w: { code: string }) => w.code === "W282") as { message: string; missingIds: number[] }[], json };
};

test("one W282 per ledger lists the missing ids; a range row covers its ids; --strict still passes", async () => {
  const path = fresh(gapped);
  const { code, w282 } = await report(path, "--strict");
  expect(w282).toHaveLength(1);
  expect(w282[0]!.missingIds).toEqual([5, 6]);
  expect(w282[0]!.message).toBe("ids missing from the tables: 5, 6 (not expunged); run 'issuemd sync FILE --expunged --dry-run' to record existing gaps; if a row was deleted by mistake, restore it (for example from git) first — --expunged retires the ids for good");
  expect(code).toBe(0);
  const text = await run(["check", path]);
  expect(text.stdout + text.stderr).toContain("W282");
});

test("a clean ledger with no gaps has no W282", async () => {
  expect((await report(fresh(canonical))).w282).toEqual([]);
});

test("ids above the table maximum count only up to the high-water marker", async () => {
  const gaps = await report(fresh(withPreamble("<!-- issuemd:high-water: 23 -->")));
  expect(gaps.w282[0]!.missingIds).toEqual([5, 6, 21, 22, 23]);
  expect((await report(fresh(gapped))).w282[0]!.missingIds).toEqual([5, 6]);
});

test("expunged, skipped and prose-cited ids are not W282; the cited one stays W271", async () => {
  const path = fresh(withPreamble("<!-- issuemd:high-water: 20 -->\n<!-- issuemd:expunged: 5-6 -->"));
  expect((await report(path)).w282).toEqual([]);
  const skipped = fresh(withPreamble("<!-- issuemd:high-water: 20 -->\n<!-- issuemd:skipped: 5,6 -->"));
  expect((await report(skipped)).w282).toEqual([]);
  const cited = fresh(gapped.replace("## 附录", "见 #6 的后续。\n\n## 附录"));
  const result = await report(cited);
  expect(result.w282[0]!.missingIds).toEqual([5]);
  expect(result.json.warnings.filter((w: { code: string; id?: string }) => w.code === "W271").map((w: { id: string }) => w.id)).toEqual(["6"]);
});

test("more than 20 missing ids list the first 20 and `… N more`; --json carries them all", async () => {
  const path = fresh(withPreamble("<!-- issuemd:high-water: 60 -->"));
  const { w282 } = await report(path);
  expect(w282[0]!.missingIds).toEqual([5, 6, ...Array.from({ length: 40 }, (_, i) => 21 + i)]);
  expect(w282[0]!.message).toContain("5, 6, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, …");
  expect(w282[0]!.message).toContain("… 22 more (not expunged)");
});

test("sync --expunged --dry-run previews the marker; applying it clears W282 and merges with the existing marker", async () => {
  const path = fresh(withPreamble("<!-- issuemd:high-water: 22 -->\n<!-- issuemd:expunged: 21 -->"));
  const before = read(path);
  const preview = await run(["sync", path, "--expunged", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).toContain("+<!-- issuemd:expunged: 5-6,21-22 -->");
  expect(preview.stdout).toContain("-<!-- issuemd:expunged: 21 -->");
  expect(preview.stderr).toContain("apply this reviewed operation:");
  expect(preview.stderr).toContain("next:");
  expect(read(path)).toBe(before);
  const snapshot = /--if-unchanged ([0-9a-f]{16})/.exec(preview.stderr)?.[1];
  expect(snapshot).toBeTruthy();
  const applied = await run(["sync", path, "--expunged", "--if-unchanged", snapshot!]);
  expect(applied.code).toBe(0);
  expect(read(path)).toContain("<!-- issuemd:expunged: 5-6,21-22 -->");
  expect((await report(path, "--strict")).w282).toEqual([]);
  const again = await run(["sync", path, "--expunged"]);
  expect(again.stdout).toBe("(no changes)\n");
});

const snapshotOf = (stderr: string) => /--if-unchanged ([0-9a-f]{16})/.exec(stderr)![1]!;
const syncExpunged = async (path: string) => {
  const preview = await run(["sync", path, "--expunged", "--dry-run"]);
  expect(preview.code).toBe(0);
  return run(["sync", path, "--expunged", "--if-unchanged", snapshotOf(preview.stderr)]);
};

test("sync --expunged adds the marker (and a high-water marker) when none exists; nothing missing is (no changes)", async () => {
  const path = fresh(gapped);
  expect((await syncExpunged(path)).code).toBe(0);
  const text = read(path);
  expect(text).toContain("<!-- issuemd:high-water: 20 -->");
  expect(text).toContain("<!-- issuemd:expunged: 5-6 -->");
  const clean = fresh(canonical);
  const result = await run(["sync", clean, "--expunged"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toBe("(no changes)\n");
  expect(read(clean)).toBe(canonical);
});

test("sync --expunged with missing ids needs --dry-run or --if-unchanged: exit 2, bytes unchanged", async () => {
  const path = fresh(gapped);
  const result = await run(["sync", path, "--expunged"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply");
  expect(read(path)).toBe(gapped);
});

test("an id held only by a moved round's table in the archive file is not W282 and not recorded", async () => {
  const dir = join(root, `moved${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "ledger.md");
  const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
  writeFileSync(path, template);
  const stamp = (n: number) => ` <!-- issuemd:seq ${n} 2026-12-02 -->`;
  const body = ["**复测记录（2026-11-01）**" + stamp(1), "一轮", "", "| 编号 | 摘要 |", "|---|---|", "| 4 | 旧引用 |", "",
    "**复测记录（2026-11-02）**" + stamp(2), "二轮", "", "**验收判据**", "- 甲", ""].join("\n");
  writeFileSync(join(dir, "body.md"), body);
  expect((await run(["new", path, "--title", "t1", "--body-file", join(dir, "body.md")])).code).toBe(0);
  const dry = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect((await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--if-unchanged", /snapshot: ([0-9a-f]{16})/.exec(dry.stderr)![1]!])).code).toBe(0);
  writeFileSync(path, read(path).replace("<!-- issuemd:high-water: 1 -->", "<!-- issuemd:high-water: 6 -->"));
  expect(read(path)).toContain("high-water: 6");
  expect(read(path)).not.toContain("| 4 | 旧引用 |");
  expect((await report(path)).w282[0]!.missingIds).toEqual([2, 3, 5, 6]);
  expect((await syncExpunged(path)).code).toBe(0);
  expect(read(path)).toContain("<!-- issuemd:expunged: 2-3,5-6 -->");
});

test("a W225 cited table's ids are not W282", async () => {
  const text = gapped.replace("## 附录", "## 变更记录\n\n| 编号 | 摘要 |\n|---|---|\n| 5 | 旧 |\n\n## 附录");
  const result = await report(fresh(text));
  expect(result.json.warnings.map((w: { code: string }) => w.code)).toContain("W225");
  expect(result.w282[0]!.missingIds).toEqual([6]);
});

test("an id a close note reserves is not W282", async () => {
  const path = fresh(canonical);
  expect((await run(["close", path, "5", "--note", "五号备注"])).code).toBe(0);
  writeFileSync(path, read(path).replace("| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n", "").replace("| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n", ""));
  expect((await report(path)).w282[0]!.missingIds).toEqual([6]);
});

test("a suffixed row 3a counts as present for 3", async () => {
  const text = gapped.replace("| 5 | ", "| 5 | ").replace("| 4 | 观察 | P3 | 长列表滚动掉帧 |\n", "| 4a | 观察 | P3 | 长列表滚动掉帧 |\n");
  const found = (await report(fresh(text))).w282[0]?.missingIds;
  expect(found).toEqual([5, 6]);
});

test("an id range above 100,000 skips W282 with a note in check text and --json, and in sync --expunged", async () => {
  const text = gapped.replace("7–20", "7–200000");
  const path = fresh(text);
  const json = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(json.warnings.filter((w: { code: string }) => w.code === "W282")).toEqual([]);
  expect(json.notes).toEqual(["W282 skipped: the id range exceeds 100,000"]);
  expect((await run(["check", path])).stdout).toContain("note: W282 skipped: the id range exceeds 100,000");
  const sync = await run(["sync", path, "--expunged"]);
  expect(sync.code).toBe(0);
  expect(sync.stdout + sync.stderr).toContain("W282 skipped: the id range exceeds 100,000");
  expect(read(path)).toBe(text);
});

test("sync --expunged conflicts with other modes", async () => {
  const result = await run(["sync", fresh(gapped), "--expunged", "--fix-tables"]);
  expect(result.code).toBe(2);
});
