import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 40 C Task 7 (spec §7, §11 S3; dogfood #250 #256): W271 says why a
// number is taken, and `new` records the ids it skipped for forward references.

const root = mkdtempSync(join(tmpdir(), "issuemd-round40-reservations-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");

/** canonical trimmed to ids 1–3, so the table maximum is 3. */
const small = canonical
  .replace("| 4 | 观察 | P3 | 长列表滚动掉帧 |\n", "")
  .replace("| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n", "")
  .replace("| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n", "")
  .replace("| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n", "")
  .replace(/### Issue 4: 长列表滚动掉帧\n[\s\S]*?(?=## 附录)/, "");
const withPreamble = (markers: string, text = small) => text.replace("# Demo Issue 台账\n", `# Demo Issue 台账\n\n${markers}\n`);
/** Adds a prose line citing the given text to the end of the 正文 section. */
const citing = (prose: string, text = small) => text.replace("## 附录", `${prose}\n\n## 附录`);

let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return path;
};
const read = (path: string) => readFileSync(path, "utf8");
const w271 = async (path: string) => {
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  return report.warnings.filter((w: { code: string }) => w.code === "W271") as { id: string; line: number; message: string }[];
};

test("W271 on a skipped id says it was skipped by new and offers --id N", async () => {
  const path = fresh(citing("见 #5 的后续。", withPreamble("<!-- issuemd:high-water: 5 -->\n<!-- issuemd:skipped: 5 -->")));
  const [warning] = await w271(path);
  expect(warning!.id).toBe("5");
  expect(warning!.message).toBe(`#5 was skipped by new (cited at L${warning!.line}); if it is meant to be filed, use new --id 5`);
});

test("W271 on a registered id whose row is gone does not suggest new --id", async () => {
  const path = fresh(citing("见 #2 的后续。", small.replace("| 2 | 未决 | P1 | 侧栏宽度不可调 |\n", "")));
  const found = (await w271(path)).filter((w) => w.id === "2");
  const gone = found.length ? found : (await w271(fresh(citing("见 #2 的后续。", withPreamble("<!-- issuemd:high-water: 9 -->", small.replace(/\| 2 \|[^\n]*\n/, ""))))));
  expect(gone.length).toBeGreaterThan(0);
  expect(gone[0]!.message).toContain("#2 was registered and its row was removed (or expunged)");
  expect(gone[0]!.message).not.toContain("new FILE --id");
});

test("W271 beyond the upper bound keeps today's copy; an expunged id is not reported", async () => {
  const path = fresh(citing("见 #4 的后续。"));
  const [warning] = await w271(path);
  expect(warning!.message).toContain("Prose references #4, which is not tracked in this ledger");
  expect(warning!.message).toContain("issuemd new FILE --id 4");
  const expunged = fresh(citing("见 #2 的后续。", withPreamble("<!-- issuemd:high-water: 3 -->\n<!-- issuemd:expunged: 2 -->", small.replace(/\| 2 \|[^\n]*\n/, ""))));
  expect((await w271(expunged)).filter((w) => w.id === "2")).toEqual([]);
});

test("new records the id it skipped for a forward reference, in the preview and the write", async () => {
  const text = citing("这与 #4 有关，见 #4。");
  const path = fresh(text);
  const preview = await run(["new", path, "--title", "新问题", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr + preview.stdout).toContain("issuemd:skipped: 4");
  expect(read(path)).toBe(text);
  const result = await run(["new", path, "--title", "新问题"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toBe("5\n");
  // The line check shows after the write (fix wave: not the pre-write line).
  const line = read(path).split("\n").findIndex((l) => l.includes("见 #4")) + 1;
  expect(result.stderr).toContain(`note: skipped #4 (cited at L${line}); if #4 is this new issue, use --id 4`);
  expect(read(path)).toContain("<!-- issuemd:skipped: 4 -->");
  expect(read(path)).toContain("<!-- issuemd:high-water: 5 -->");
});

test("new --json carries skipped: [{id, cited: [{line}]}], empty when none", async () => {
  const path = fresh(citing("见 #4。"));
  const json = JSON.parse((await run(["new", path, "--title", "甲", "--json"])).stdout);
  expect(json.id).toBe("5");
  expect(json.skipped).toEqual([{ id: 4, cited: [{ line: expect.any(Number) }] }]);
  const none = JSON.parse((await run(["new", fresh(small), "--title", "乙", "--json"])).stdout);
  expect(none.skipped).toEqual([]);
  const dry = JSON.parse((await run(["new", fresh(citing("见 #4。")), "--title", "丙", "--dry-run", "--json"])).stdout);
  expect(dry.skipped).toEqual([{ id: 4, cited: [{ line: expect.any(Number) }] }]);
});

test("new does not reallocate a skipped id after its prose reference is gone", async () => {
  const path = fresh(withPreamble("<!-- issuemd:high-water: 3 -->\n<!-- issuemd:skipped: 4 -->"));
  const result = await run(["new", path, "--title", "丁"]);
  expect(result.stdout).toBe("5\n");
  expect(read(path)).toContain("<!-- issuemd:skipped: 4 -->");
});

test("new --id N for a skipped N is allowed and removes N from the marker in the same write", async () => {
  const path = fresh(citing("见 #4。"));
  expect((await run(["new", path, "--title", "甲"])).stdout).toBe("5\n");
  const claim = await run(["new", path, "--title", "乙", "--id", "4"]);
  expect(claim.code).toBe(0);
  expect(claim.stderr).not.toContain("W211");
  expect(read(path)).not.toContain("issuemd:skipped");
  expect(read(path)).toContain("| 4 | 未决 | P2 | 乙 |");
});

test("W282 reports a missing id but not a skipped one", async () => {
  const path = fresh(withPreamble("<!-- issuemd:high-water: 6 -->\n<!-- issuemd:skipped: 4 -->"));
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  const [w282] = report.warnings.filter((w: { code: string }) => w.code === "W282");
  expect(w282.missingIds).toEqual([5, 6]);
  expect(w282.missingIds).not.toContain(4);
});
