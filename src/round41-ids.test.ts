import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 41 A8 A9 A14 E4: W282 restore hint, W271 "registered, row removed"
// ids are retired by `sync --expunged`, suffixed jumps are recorded.

const root = mkdtempSync(join(tmpdir(), "issuemd-round41-ids-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
const dropped = canonical.replace("| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n", "");
const citing = (prose: string, text: string) => text.replace("## 附录", `${prose}\n\n## 附录`);
const small = canonical
  .replace("| 4 | 观察 | P3 | 长列表滚动掉帧 |\n", "")
  .replace("| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n", "")
  .replace("| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n", "")
  .replace("| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n", "")
  .replace(/### Issue 4: 长列表滚动掉帧\n[\s\S]*?(?=## 附录)/, "");

// small trimmed further to a single row #1 (max 1).
const onlyOne = small
  .replace(/\| 2 \|[^\n]*\n/, "")
  .replace(/\| 3 \|[^\n]*\n/, "")
  .replace(/### Issue 2:[\s\S]*?(?=## 附录)/, "");

let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return path;
};
const read = (path: string) => readFileSync(path, "utf8");
const warnings = async (path: string, code: string) => JSON.parse((await run(["check", path, "--json"])).stdout).warnings.filter((w: { code: string }) => w.code === code) as { id?: string; message: string; missingIds?: number[] }[];
const snapshotOf = (stdout: string) => /snapshot[: ]+(\S+)/.exec(stdout)?.[1] ?? JSON.parse(stdout).snapshot;

test("A8: W282 and the expunged preview say to restore a mistakenly deleted row first", async () => {
  const path = fresh(dropped);
  const [w282] = await warnings(path, "W282");
  expect(w282).toBeDefined();
  expect(w282!.message).toContain("; if a row was deleted by mistake, restore it (for example from git) first — --expunged retires the ids for good");
  const preview = await run(["sync", path, "--expunged", "--dry-run"]);
  expect(preview.stderr).toContain("restore it (for example from git) first");
});

test("A9: a cited removed row is retired by sync --expunged; W271 and W282 then stay quiet", async () => {
  const path = fresh(citing("见 #5 的后续。", dropped));
  const [w271] = await warnings(path, "W271");
  expect(w271!.id).toBe("5");
  expect(w271!.message).toContain("records it as retired");
  expect(w271!.message).toContain("add a source prefix");
  expect(w271!.message).not.toContain("(or expunged)");
  const preview = await run(["sync", path, "--expunged", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).toMatch(/issuemd:expunged: [^>]*\b5\b/);
  const applied = await run(["sync", path, "--expunged", "--confirm", "--if-unchanged", snapshotOf(preview.stdout + preview.stderr)]);
  expect(applied.code).toBe(0);
  expect(await warnings(path, "W271")).toEqual([]);
  expect(await warnings(path, "W282")).toEqual([]);
});

test("A9: a skipped id cited from prose is not registered by sync --expunged", async () => {
  const path = fresh(citing("见 #5 的后续。", dropped.replace("# Demo Issue 台账\n", "# Demo Issue 台账\n\n<!-- issuemd:skipped: 5 -->\n")));
  const [w271] = await warnings(path, "W271");
  expect(w271!.message).toContain("was skipped by new");
  const preview = await run(["sync", path, "--expunged", "--dry-run"]);
  expect(preview.stdout).not.toMatch(/issuemd:expunged: [^>]*\b5\b/);
});

test("A14: new --id 5a over max 1 records 2-4 as skipped", async () => {
  const path = fresh(onlyOne);
  expect((await run(["new", path, "--title", "跳", "--id", "5a", "--dry-run"])).stderr).toContain("note: skipped #2–4 (jumped over by --id 5a)");
  const result = await run(["new", path, "--title", "跳", "--id", "5a", "--json"]);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).skipped.map(({ id }: { id: number }) => id)).toEqual([2, 3, 4]);
  expect(read(path)).toContain("<!-- issuemd:skipped: 2-4 -->");
  expect(await warnings(path, "W282")).toEqual([]);
});

test("A14 note text: stderr names the jump", async () => {
  const path = fresh(canonical);
  const result = await run(["new", path, "--title", "跳", "--id", "24a"]);
  expect(result.stderr).toContain("note: skipped #21–23 (jumped over by --id 24a)");
});

test("E4: an integer with a suffixed sibling is not retired by sync --expunged", async () => {
  const path = fresh(canonical);
  expect((await run(["new", path, "--title", "后缀", "--id", "22a"])).code).toBe(0);
  await run(["sync", path, "--expunged", "--dry-run"]);
  const cited = fresh(citing("见 #22 的后续。", read(path)));
  const [w271] = await warnings(cited, "W271");
  expect(w271!.id).toBe("22");
  expect(w271!.message).not.toContain("records it as retired");
  const preview = await run(["sync", cited, "--expunged", "--dry-run"]);
  expect(preview.stdout).not.toMatch(/issuemd:expunged:[^>]*\b22\b/);
});

test("a close-note-held id cited in prose is not retired by sync --expunged", async () => {
  const path = fresh(canonical);
  expect((await run(["close", path, "2", "--status", "已修", "--note", "reviewed", "--drop-body"])).code).toBe(0);
  const text = read(path).replace(/\| 2 \|[^\n]*\n/, "");
  writeFileSync(path, citing("见 #2 的后续。", text));
  expect(await warnings(path, "W282")).toEqual([]);
  const found = (await warnings(path, "W271")).filter((w) => w.id === "2");
  for (const w of found) expect(w.message).not.toContain("records it as retired");
  const preview = await run(["sync", path, "--expunged", "--dry-run"]);
  expect(preview.stdout).not.toMatch(/issuemd:expunged:[^>]*\b2\b/);
});
