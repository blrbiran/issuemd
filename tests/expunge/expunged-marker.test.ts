import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { expungedIds, formatIdRanges, parseLedger, parseRetirementIds, setIdMarker, skippedIds } from "../../src/ledger.js";
import { canonical, tempDir } from "../kit.js";

// Round 40 C Task 1 (spec §3.1, §11 B2/S3/S5): the `expunged` and `skipped`
// id markers, and what allocation, reopen, show and check make of them.

const root = tempDir("issuemd-round40-expunged-");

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
    errors: report.diagnostics.errors.map((entry: { code: string }) => entry.code) as string[],
    warnings: report.diagnostics.warnings.map((entry: { code: string }) => entry.code) as string[],
  };
};

test("parseRetirementIds and formatIdRanges round-trip ascending, compressed lists", () => {
  expect(parseRetirementIds("3,5-9")).toEqual([3, 5, 6, 7, 8, 9]);
  expect(formatIdRanges([9, 3, 5, 6, 7, 8])).toBe("3,5-9");
  expect(formatIdRanges([5, 6])).toBe("5-6");
  expect(formatIdRanges([4, 4, 1])).toBe("1,4");
  expect(formatIdRanges([])).toBe("");
  for (const bad of ["3,,5", "", "0", "9-5", "3, 5", "a", "3-", "-3", "5–9", "1-900000000"]) {
    expect(parseRetirementIds(bad)).toBeUndefined();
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
  expect([...expungedIds(ledger).ids]).toEqual([4, 6, 7]);
  expect([...skippedIds(ledger).ids]).toEqual([8]);
  expect(expungedIds(ledger).problems).toEqual([]);
  const bad = parseLedger(withPreamble("<!-- issuemd:skipped: x -->"));
  expect(skippedIds(bad).problems).toHaveLength(1);
  expect(skippedIds(bad).problems[0]!.line).toBe(3);
});

test("mixed retirement records are canonicalized without widening numeric skipped markers", () => {
  const ledger = parseLedger(withPreamble("<!-- issuemd:expunged: 6b,5-7,3,6b -->\n<!-- issuemd:skipped: 6b -->"));
  expect([...expungedIds(ledger).ids]).toEqual([3, 5, 6, "6b", 7]);
  expect(expungedIds(ledger).problems).toEqual([]);
  expect(skippedIds(ledger).problems).toHaveLength(1);
  expect(setIdMarker(ledger.lines, ledger, "expunged", [...expungedIds(ledger).ids])).toContain("<!-- issuemd:expunged: 3,5-7,6b -->");
  for (const list of ["0b", "03b", "3B", "3bb", "3-5b", "3b-5", "3b,,5", "9007199254740992b", "1-100000,6b", "1-100000,1-1"]) {
    const marker = parseLedger(withPreamble(`<!-- issuemd:expunged: ${list} -->`));
    expect(expungedIds(marker).problems).toHaveLength(1);
  }
  const atLimit = parseLedger(withPreamble("<!-- issuemd:expunged: 1-99998,99999b,9007199254740991 -->"));
  expect(expungedIds(atLimit).ids.size).toBe(100_000);
  expect(expungedIds(atLimit).problems).toEqual([]);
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
