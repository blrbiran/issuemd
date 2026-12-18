import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { __resetTestParseCounts, __setTestHook, __testParseCounts } from "../../src/io.js";

const dir = tempDir("issuemd-r45-counts-");

async function measure(args: string[], enabled = true) {
  const previous = process.env.ISSUEMD_TEST_HOOKS;
  if (enabled) process.env.ISSUEMD_TEST_HOOKS = "1";
  // Off, not unset: the golden harvest turns unset hooks on to pin the date.
  else process.env.ISSUEMD_TEST_HOOKS = "0";
  try {
    __resetTestParseCounts();
    const result = await run(args);
    return { result, parses: __testParseCounts().parseLedger };
  } finally {
    if (previous === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = previous;
  }
}

test("check parses its one stable read once", async () => {
  const path = join(dir, "l.md");
  writeFileSync(path, canonical);
  const { result, parses } = await measure(["check", path, "--json"]);
  expect(result.code).toBe(0);
  expect(parses).toBe(1);
});

test.each(["check", "list", "counts"] as const)("%s reads a custom declaration from its one ledger parse", async (verb) => {
  const path = join(dir, `${verb}-custom.md`);
  writeFileSync(path, canonical.replace("<!-- issuemd:statuses:end -->", "| 待复测 | open |\n<!-- issuemd:statuses:end -->")
    .replace("| 2 | 未决 |", "| 2 | 待复测 |"));
  const { result, parses } = await measure([verb, path, ...(verb === "list" ? ["--status", "待复测"] : [])]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("待复测");
  expect(parses).toBe(1);
});

test.each([["status", "观察"], ["rename", "新标题"], ["priority", "P0"]] as const)("%s checks the original and candidate once each", async (verb, value) => {
  const path = join(dir, `${verb}.md`);
  writeFileSync(path, canonical);
  let checks = 0;
  __setTestHook((stage) => { if (stage === "check-parsed-ledger") checks++; });
  try {
    const { result, parses } = await measure([verb, path, "2", value, "--dry-run"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain(value);
    expect(parses).toBe(2);
    expect(checks).toBe(2);
    expect(readFileSync(path, "utf8")).toBe(canonical);
  } finally { __setTestHook(undefined); }
});

test.each([["status", "观察"], ["priority", "P0"]] as const)("%s batch applies every edit with one indexed original and one candidate check", async (verb, value) => {
  const path = join(dir, `${verb}-batch.md`);
  const rows = Array.from({ length: 60 }, (_, index) => `| ${index + 100} | 未决 | P2 | 主题 ${index} |`).join("\n");
  const source = canonical.replace("\n\n## 已关闭", `\n${rows}\n\n## 已关闭`);
  writeFileSync(path, source);
  const ids = Array.from({ length: 60 }, (_, index) => String(index + 100)).reverse();
  const stages: string[] = [];
  __setTestHook((stage) => stages.push(stage));
  try {
    const { result, parses } = await measure([verb, path, ...ids, value, "--json"]);
    expect(result.code).toBe(0);
    const out = readFileSync(path, "utf8");
    expect(out).toBe(source.replace(rows, verb === "status" ? rows.replaceAll("| 未决 |", "| 观察 |") : rows.replaceAll("| P2 |", "| P0 |")));
    expect(JSON.parse(result.stdout).ids).toEqual(ids);
    expect(parses).toBe(2);
    expect(stages.filter((stage) => stage === "check-parsed-ledger")).toHaveLength(2);
    expect(stages.filter((stage) => stage === "index-ledger-rows")).toHaveLength(1);
  } finally { __setTestHook(undefined); }
});

test.skipIf(!archiveWrites).each(["\n", "\r\n"] as const)("close reuses serially identical source and final candidate work (%p)", async (eol) => {
  const path = join(dir, "close.md");
  const source = "﻿" + canonical.replaceAll("\n", eol);
  writeFileSync(path, source);
  const { result, parses } = await measure(["close", path, "2", "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("archive close.archive.md (new file): append 1 frame(s)");
  expect(parses).toBeLessThanOrEqual(8);
  expect(readFileSync(path, "utf8")).toBe(source);
});

test("the counter ignores commands outside the test hook", async () => {
  const path = join(dir, "m.md");
  writeFileSync(path, canonical);
  const { result, parses } = await measure(["check", path], false);
  expect(result.code).toBe(0);
  expect(parses).toBe(0);
});
// Round 62: one `check` derives each shared projection at most once, and the
// W201 advice no longer recomputes the source parse (the baseline the report
// already had is reused). Both are structural: a second execution of the same
// projection for one snapshot is the regression this pins.
import { projectionStats, resetProjectionStats, countingProjections } from "../../src/ledger-facts.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

test("one check executes each shared projection once (round 62)", async () => {
  const path = join(dir, "projections.md");
  writeFileSync(path, canonical);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  try {
    resetProjectionStats();
    const result = await run(["check", path, "--json"]);
    expect(result.code).toBe(0);
    if (!countingProjections) return;
    const stats = projectionStats();
    for (const name of ["archiveInventory", "bodyBlockList", "closeNoteInventory", "proseScan", "blankRuns"]) {
      expect({ name, count: stats[name] }).toEqual({ name, count: 1 });
    }
  } finally {
    delete process.env.ISSUEMD_TEST_HOOKS;
  }
});
