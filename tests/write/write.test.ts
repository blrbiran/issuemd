/**
 * Unit tests for src/write.ts — the `--dry-run` diff renderer.
 */

import { describe, test, expect } from "bun:test";
import { unifiedDiff } from "../../src/write.js";

describe("unifiedDiff", () => {
  test("returns empty string for identical arrays", () => {
    expect(unifiedDiff(["a", "b"], ["a", "b"], "f.md")).toBe("");
  });

  test("shows replaced lines with - and +", () => {
    const diff = unifiedDiff(["a", "b", "c"], ["a", "x", "c"], "f.md");
    expect(diff).toContain("-b");
    expect(diff).toContain("+x");
    expect(diff).toContain("--- a/f.md");
    expect(diff).toContain("+++ b/f.md");
    expect(diff).toContain("@@");
  });

  test("keeps three context lines and absolute hunk coordinates", () => {
    const old = Array.from({ length: 15 }, (_, index) => String(index + 1));
    const next = old.slice();
    next[7] = "X";
    expect(unifiedDiff(old, next, "f.md")).toBe([
      "--- a/f.md", "+++ b/f.md", "@@ -5,7 +5,7 @@",
      " 5", " 6", " 7", "-8", "+X", " 9", " 10", " 11", "",
    ].join("\n"));
  });

  test("handles insertions (new lines added)", () => {
    const diff = unifiedDiff(["a", "c"], ["a", "b", "c"], "f.md");
    expect(diff).toContain("+b");
    expect(diff).not.toContain("-b");
  });

  test("handles deletions", () => {
    const diff = unifiedDiff(["a", "b", "c"], ["a", "c"], "f.md");
    expect(diff).toContain("-b");
    expect(diff).not.toContain("+b");
  });

  test("change at the very first line — no context before", () => {
    const diff = unifiedDiff(["X", "b", "c"], ["Y", "b", "c"], "f.md");
    expect(diff).toContain("-X");
    expect(diff).toContain("+Y");
    expect(diff).toContain("@@ -1,");
  });

  test("change at the very last line — no context after", () => {
    const diff = unifiedDiff(["a", "b", "X"], ["a", "b", "Y"], "f.md");
    expect(diff).toContain("-X");
    expect(diff).toContain("+Y");
  });

  test("full-file replacement", () => {
    const diff = unifiedDiff(["old"], ["new"], "f.md");
    expect(diff).toContain("-old");
    expect(diff).toContain("+new");
  });

  test("output ends with a newline", () => {
    const diff = unifiedDiff(["a"], ["b"], "f.md");
    expect(diff.endsWith("\n")).toBe(true);
  });
});

describe("unifiedDiff: separate hunks for distant edits (dogfood #26)", () => {
  const big = Array.from({ length: 200 }, (_, i) => `line ${i + 1}`);

  test("two distant one-line edits are two small hunks", () => {
    const next = [...big];
    next[9] = "changed 10";
    next.splice(150, 1); // delete line 151
    const diff = unifiedDiff(big, next, "f.md");
    expect(diff.match(/^@@ /gm)?.length).toBe(2);
    const changed = diff.split("\n").filter((line) => /^[-+](?![-+]{2} )/.test(line));
    expect(changed).toEqual(["-line 10", "+changed 10", "-line 151"]);
    expect(diff.split("\n").length).toBeLessThan(30);
  });

  test("a moved row (close: index → closed table) prints only the moved line", () => {
    const next = [...big];
    const [row] = next.splice(20, 1);
    next.splice(120, 0, row!);
    const diff = unifiedDiff(big, next, "f.md");
    const changed = diff.split("\n").filter((line) => /^[-+](?![-+]{2} )/.test(line));
    expect(changed).toEqual(["-line 21", "+line 21"]);
  });

  test("hunk headers are valid line ranges", () => {
    const next = [...big];
    next.splice(0, 0, "new first");
    next.push("new last");
    const diff = unifiedDiff(big, next, "f.md");
    expect(diff).toContain("@@ -1,3 +1,4 @@");
    expect(diff).toContain("@@ -198,3 +199,4 @@");
  });
});

describe("unifiedDiff: very large change runs (round 73 fix wave)", () => {
  test("a 1.2M-line run of changes renders without overflowing the stack", () => {
    // compact --bodies keep-latest=2 on a ~20 MB ledger produced one run this
    // large; spreading it into push() threw RangeError (call stack). Node
    // overflows below 300k arguments, bun near 1M, so the run is 1.2M lines.
    const size = 600_000;
    const old = Array.from({ length: size }, (_, index) => `old ${index}`);
    const next = Array.from({ length: size }, (_, index) => `new ${index}`);
    const diff = unifiedDiff(old, next, "f.md");
    const expected = [
      "--- a/f.md", "+++ b/f.md", `@@ -1,${size} +1,${size} @@`,
      ...old.map((line) => `-${line}`),
      ...next.map((line) => `+${line}`),
    ].join("\n") + "\n";
    expect(diff === expected).toBe(true);
  }, 60000);

  test("removals still precede additions inside an interleaved run", () => {
    // Same ordering rule as the small case: within one run all `-` then all `+`.
    const diff = unifiedDiff(["k", "a", "b", "k2"], ["k", "x", "y", "k2"], "f.md");
    expect(diff.split("\n").slice(4, 8)).toEqual(["-a", "-b", "+x", "+y"]);
  });
});
