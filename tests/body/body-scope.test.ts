import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { __setTestHook } from "../../src/io.js";
import { run } from "../../src/cli.js";
import { fencesOf, visibilityOf } from "../../src/body-scope.js";
import { bodyFences } from "../../src/ledger-edit.js";
import { tempDir } from "../kit.js";

/**
 * One body is analysed by a dozen passes, each re-deriving the same fence
 * state from the same lines. Before round 60 a body with two criteria blocks,
 * a fence and a raw-text block cost 25.1 fence scans; the shared derivation
 * brings it to 14.1. The budget below sits between them, so it fails on the
 * pre-round-60 build and passes now.
 *
 * The count is per issue body, so it does not depend on the ledger size.
 */
const dir = tempDir("issuemd-body-scope-");

const BODIES = 200;

function canonicalWithBodies(n: number): string {
  const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
  const tableEnd = "|---|---|---|---|\n\n## 已关闭";
  const rows: string[] = [];
  const bodies: string[] = [];
  for (let id = 1; id <= n; id++) {
    rows.push(`| ${id} | 未决 | P2 | Issue ${id} |`);
    // Every branch that used to re-scan: a duplicate label, prose after the
    // criteria, a fenced example and a raw-text HTML block.
    bodies.push(
      `### Issue ${id}: Issue ${id}\n\n` +
      "**现象**：观察。\n\n" +
      "**验收判据**\n\n" +
      "1. 保留结果。\n2. 第二项。\n\n" +
      "**注意**\n\n" +
      "多余的说明。\n\n" +
      "**验收判据**\n\n" +
      "```text\n**验收判据**：这是示例\n```\n\n" +
      "<pre></pre>\n",
    );
  }
  return template
    .replace(tableEnd, `|---|---|---|---|\n${rows.join("\n")}\n\n## 已关闭`)
    .replace("## 附录", `${bodies.join("\n")}\n## 附录`);
}

// 2026-12-19 (#401): reading and diagnosing share one body view; the
// raw-text diagnostic projection and its fixpoint are gone.
test("one body view: fencesOf, bodyFences and visibilityOf share the same derivation", () => {
  for (const lines of [
    ["**验收判据**", "1. 甲", "<pre>", "**现象**：x", "</pre>"],
    ["- item", "  ```", "  <pre/>", "  ```", "<!-- note -->"],
  ]) {
    const fenced = fencesOf(lines).fenced;
    expect(bodyFences(lines)).toBe(fenced);
    expect(visibilityOf(lines, fenced)).toBe(visibilityOf(lines, fenced));
  }
  const lines = ["**验收判据**", "1. 甲", "<pre>", "**现象**：x", "</pre>"];
  expect(visibilityOf(lines, fencesOf(lines).fenced).html).toEqual([false, false, true, true, true]);
});

test("check derives each body's fence state through one shared pass, not once per analysis", async () => {
  const ledger = join(dir, "ledger.md");
  writeFileSync(ledger, canonicalWithBodies(BODIES));
  // An absolute path, never `process.chdir`: bun interleaves test files in one
  // process, so a cwd change here would corrupt every other file's paths.
  let fences = 0;
  __setTestHook((stage) => {
    if (stage === "fence-scan-request") fences++;
  });
  try {
    const result = await run(["check", ledger, "--json"]);
    expect(result.code).toBe(0);
  } finally {
    __setTestHook(undefined);
  }
  const perBody = fences / BODIES;
  // 25.1 before round 60, 14.1 after; 18 is the regression budget.
  expect({ overBudget: perBody > 18, fences, perBody: Math.round(perBody * 10) / 10 }).toEqual({ overBudget: false, fences, perBody: Math.round(perBody * 10) / 10 });
});