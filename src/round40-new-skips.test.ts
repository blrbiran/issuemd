import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 40 fix wave (whole-branch review): `new --id N` past the next free id
// records the ids it jumps over in the skipped marker, and the prose-skip
// note is one line per id with the line number `check` will show.

const root = mkdtempSync(join(tmpdir(), "issuemd-round40-new-skips-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
// canonical's highest id is 20 (the 7–20 range row), so the next free id is 21.
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");

let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return path;
};
const read = (path: string) => readFileSync(path, "utf8");
const w282 = async (path: string) => JSON.parse((await run(["check", path, "--json"])).stdout).warnings.filter(({ code }: { code: string }) => code === "W282");

test("new --id N past the next free id records the jumped ids as skipped, in the preview and the write", async () => {
  const path = fresh(canonical);
  const preview = await run(["new", path, "--title", "跳号", "--id", "24", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).toContain("+<!-- issuemd:skipped: 21-23 -->");
  expect(preview.stderr).toContain("note: skipped #21–23 (jumped over by --id 24); file one later with issuemd new FILE --id N");
  expect(read(path)).toBe(canonical);

  const written = await run(["new", path, "--title", "跳号", "--id", "24", "--json"]);
  expect(written.code).toBe(0);
  const json = JSON.parse(written.stdout);
  expect(json.skipped).toEqual([{ id: 21, cited: [] }, { id: 22, cited: [] }, { id: 23, cited: [] }]);
  expect(read(path)).toContain("<!-- issuemd:high-water: 24 -->\n<!-- issuemd:skipped: 21-23 -->\n");
  expect(await w282(path)).toEqual([]);

  // Still fileable: --id 22 takes 22 out of the marker, the default skips the rest.
  expect((await run(["new", path, "--title", "补登", "--id", "22"])).code).toBe(0);
  expect(read(path)).toContain("<!-- issuemd:skipped: 21,23 -->");
  expect((await run(["new", path, "--title", "下一个"])).stdout).toBe("25\n");
  expect(await w282(path)).toEqual([]);
});

test("new --id N equal to the next free id, or below it, records nothing", async () => {
  const next = fresh(canonical);
  expect((await run(["new", next, "--title", "正好", "--id", "21"])).code).toBe(0);
  expect(read(next)).not.toContain("issuemd:skipped");
  const suffixed = fresh(canonical);
  expect((await run(["new", suffixed, "--title", "后缀", "--id", "24a"])).code).toBe(0);
  // Round 41 A14: a suffixed id jumps by its integer part, like 24.
  expect(read(suffixed)).toContain("<!-- issuemd:skipped: 21-23 -->");
});

test("ids a cited table holds are not recorded as jumped", async () => {
  const cited = canonical.replace("## 附录\n", "## 变更记录\n\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 22 | 未决 | P2 | 外部编号 |\n\n## 附录\n");
  const path = fresh(cited);
  const before = await run(["check", path, "--json"]);
  expect(JSON.parse(before.stdout).warnings.some(({ code }: { code: string }) => code === "W225")).toBe(true);
  expect((await run(["new", path, "--title", "跳号", "--id", "24"])).code).toBe(0);
  expect(read(path)).toContain("<!-- issuemd:skipped: 21,23 -->");
});

test("a prose skip prints one note per id with the line check shows after the write", async () => {
  const text = canonical.replace("## 附录\n", "见 #21 的后续。\n\n## 附录\n");
  const path = fresh(text);
  const json = await run(["new", fresh(text), "--title", "新问题", "--json"]);
  const result = await run(["new", path, "--title", "新问题"]);
  expect(result.code).toBe(0);
  const after = read(path).split("\n");
  const line = after.findIndex((entry) => entry === "见 #21 的后续。") + 1;
  expect(line).toBeGreaterThan(text.split("\n").findIndex((entry) => entry === "见 #21 的后续。") + 1);
  expect(result.stderr).toContain(`note: skipped #21 (cited at L${line}); if #21 is this new issue, use --id 21`);
  expect(result.stderr).not.toContain("reserved by a prose reference");
  expect(JSON.parse(json.stdout).skipped).toEqual([{ id: 21, cited: [{ line }] }]);
});

test("new --help mentions the skipped JSON field", async () => {
  expect((await run(["new", "--help"])).stdout).toContain("skipped");
});
