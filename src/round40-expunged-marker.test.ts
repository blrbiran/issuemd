import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { expungedIds, formatIdRanges, parseIdRanges, parseLedger, setIdMarker, skippedIds } from "./ledger.js";

// Round 40 C Task 1 (spec §3.1, §11 B2/S3/S5): the `expunged` and `skipped`
// id markers, and what allocation, reopen, show and check make of them.

const root = mkdtempSync(join(tmpdir(), "issuemd-round40-expunged-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");

/** canonical trimmed to ids 1–3 (no 4, no 5–20), so the table maximum is 3. */
const small = canonical
  .replace("| 4 | 观察 | P3 | 长列表滚动掉帧 |\n", "")
  .replace("| 5 | 决定不改 | | 支持 IE11 | 产品裁决：只支持常青浏览器 |\n", "")
  .replace("| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |\n", "")
  .replace("| 6 | 并入 | | 重复的导出问题 | 并入 #3 |\n", "")
  .replace(/### Issue 4: 长列表滚动掉帧\n[\s\S]*?(?=## 附录)/, "");

const withPreamble = (markers: string, text = small) =>
  text.replace("# Demo Issue 台账\n", `# Demo Issue 台账\n\n${markers}\n`);

let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return path;
};
const codes = async (path: string, ...extra: string[]) => {
  const result = await run(["check", path, "--json", ...extra]);
  const report = JSON.parse(result.stdout);
  return {
    code: result.code,
    errors: report.errors.map((entry: { code: string }) => entry.code) as string[],
    warnings: report.warnings.map((entry: { code: string }) => entry.code) as string[],
  };
};

test("parseIdRanges and formatIdRanges round-trip ascending, compressed lists", () => {
  expect(parseIdRanges("3,5-9")).toEqual([3, 5, 6, 7, 8, 9]);
  expect(formatIdRanges([9, 3, 5, 6, 7, 8])).toBe("3,5-9");
  expect(formatIdRanges([5, 6])).toBe("5-6");
  expect(formatIdRanges([4, 4, 1])).toBe("1,4");
  expect(formatIdRanges([])).toBe("");
  for (const bad of ["3,,5", "", "0", "9-5", "3, 5", "a", "3-", "-3", "5–9", "1-900000000"]) {
    expect(parseIdRanges(bad)).toBeUndefined();
  }
});

test("the small fixture is a clean ledger whose maximum is 3", async () => {
  const path = fresh(small);
  const report = await codes(path);
  expect(report.code).toBe(0);
  expect(report.errors).toEqual([]);
});

test("new skips an expunged id above the table maximum", async () => {
  const path = fresh(withPreamble("<!-- issuemd:expunged: 4 -->"));
  const result = await run(["new", path, "--title", "下一条"]);
  expect(result.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("| 5 | 未决 |");
  expect(readFileSync(path, "utf8")).toContain("<!-- issuemd:high-water: 5 -->");
});

test("new --id refuses an expunged id", async () => {
  const path = fresh(withPreamble("<!-- issuemd:high-water: 4 -->\n<!-- issuemd:expunged: 4 -->"));
  const before = readFileSync(path, "utf8");
  const result = await run(["new", path, "--title", "复用", "--id", "4"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("expunged");
  expect(readFileSync(path, "utf8")).toBe(before);
  // A suffixed id is a different issue and stays allowed.
  expect((await run(["new", path, "--title", "后缀", "--id", "4a", "--dry-run"])).code).toBe(0);
});

test("reopen of an expunged id says so", async () => {
  const path = fresh(withPreamble("<!-- issuemd:high-water: 4 -->\n<!-- issuemd:expunged: 4 -->"));
  const result = await run(["reopen", path, "4"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("no such issue");
  expect(result.stderr).toContain("#4 was expunged");
  // A plain missing id is still exit 1.
  expect((await run(["reopen", path, "9"])).code).toBe(1);
});

test("show of an expunged id: exit 1 with a stderr note, and the --json envelope", async () => {
  const path = fresh(withPreamble("<!-- issuemd:high-water: 4 -->\n<!-- issuemd:expunged: 4 -->"));
  const text = await run(["show", path, "4"]);
  expect(text.code).toBe(1);
  expect(text.stdout).toBe("");
  expect(text.stderr).toContain("#4 was expunged (destination not recorded)");
  const json = await run(["show", path, "4", "--json"]);
  expect(json.code).toBe(1);
  const body = JSON.parse(json.stdout);
  expect(body).toMatchObject({ ok: false, code: 1, command: "show", id: "4" });
  expect(body.error).toContain("#4 was expunged (destination not recorded)");
});

test("check: an expunged id keeps the high-water mark explained (no W265)", async () => {
  const kept = await codes(fresh(withPreamble("<!-- issuemd:high-water: 4 -->\n<!-- issuemd:expunged: 4 -->")));
  expect(kept.code).toBe(0);
  expect(kept.warnings).not.toContain("W265");
  expect(kept.errors).toEqual([]);
  // A high-water mark above every row and every expunged id still warns.
  const above = await codes(fresh(withPreamble("<!-- issuemd:high-water: 5 -->\n<!-- issuemd:expunged: 4 -->")));
  expect(above.warnings).toContain("W265");
});

test("check: a malformed or duplicated marker is E133 (exit 3, --strict too)", async () => {
  for (const markers of [
    "<!-- issuemd:expunged: 3,,5 -->",
    "<!-- issuemd:skipped: 9-5 -->",
    "<!-- issuemd:expunged: 4 -->\n<!-- issuemd:expunged: 5 -->",
  ]) {
    const path = fresh(withPreamble(`<!-- issuemd:high-water: 5 -->\n${markers}`));
    const plain = await codes(path);
    expect(plain.code).toBe(3);
    expect(plain.errors).toContain("E133");
    expect((await codes(path, "--strict")).code).toBe(3);
    // `new` refuses to allocate past a marker it cannot read.
    const before = readFileSync(path, "utf8");
    const result = await run(["new", path, "--title", "下一条"]);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain("E133");
    expect(readFileSync(path, "utf8")).toBe(before);
  }
});

test("markers count in the preamble only, not in a fence or after the first H2", async () => {
  const fenced = withPreamble("```\n<!-- issuemd:expunged: 3,,5 -->\n```");
  expect((await codes(fresh(fenced))).errors).not.toContain("E133");
  const later = small.replace("## 附录\n", "## 附录\n\n<!-- issuemd:expunged: 3,,5 -->\n");
  expect((await codes(fresh(later))).errors).not.toContain("E133");
  const ledger = parseLedger(withPreamble("```\n<!-- issuemd:expunged: 4 -->\n```"));
  expect([...expungedIds(ledger).ids]).toEqual([]);
});

test("expungedIds and skippedIds read their own markers", () => {
  const ledger = parseLedger(withPreamble("<!-- issuemd:high-water: 9 -->\n<!-- issuemd:expunged: 4,6-7 -->\n<!-- issuemd:skipped: 8 -->"));
  expect([...expungedIds(ledger).ids].sort((a, b) => a - b)).toEqual([4, 6, 7]);
  expect([...skippedIds(ledger).ids]).toEqual([8]);
  expect(expungedIds(ledger).problems).toEqual([]);
  const bad = parseLedger(withPreamble("<!-- issuemd:skipped: x -->"));
  expect(skippedIds(bad).problems).toHaveLength(1);
  expect(skippedIds(bad).problems[0]!.line).toBe(3);
});

test("setIdMarker writes under the high-water marker, rewrites in place, and adds a high-water marker first when missing", async () => {
  const withMark = withPreamble("<!-- issuemd:high-water: 3 -->");
  let ledger = parseLedger(withMark);
  let lines = setIdMarker(withMark.split("\n"), ledger, "expunged", [3, 2]);
  expect(lines.slice(2, 4)).toEqual(["<!-- issuemd:high-water: 3 -->", "<!-- issuemd:expunged: 2-3 -->"]);
  // Rewriting changes only that line.
  ledger = parseLedger(lines.join("\n"));
  const again = setIdMarker(lines, ledger, "expunged", [2, 3, 9]);
  expect(again.length).toBe(lines.length);
  expect(again[3]).toBe("<!-- issuemd:expunged: 2-3,9 -->");
  // skipped goes after an expunged marker that sits under high-water.
  const both = setIdMarker(again, parseLedger(again.join("\n")), "skipped", [7]);
  expect(both.slice(2, 5)).toEqual(["<!-- issuemd:high-water: 3 -->", "<!-- issuemd:expunged: 2-3,9 -->", "<!-- issuemd:skipped: 7 -->"]);

  // No high-water marker: one is written first, at the current maximum
  // (table rows and expunged ids included).
  const bare = small.split("\n");
  const added = setIdMarker(bare, parseLedger(small), "expunged", [5]);
  const at = added.indexOf("<!-- issuemd:high-water: 5 -->");
  expect(at).toBeGreaterThan(0);
  expect(added[at + 1]).toBe("<!-- issuemd:expunged: 5 -->");
  expect(added.length).toBe(bare.length + 2);
  const path = fresh(added.join("\n"));
  const report = await codes(path);
  expect(report.errors).toEqual([]);
  expect(report.warnings).not.toContain("W265");
  // The written ledger allocates past the expunged id.
  expect((await run(["new", path, "--title", "下一条"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("| 6 | 未决 |");
});
