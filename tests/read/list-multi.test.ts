import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { tempDir } from "../kit.js";

// #200: `list --priority P0 --priority P1` silently kept the last value, so a
// "P0 ∪ P1" query returned only P1. `counts` had no byPriority at all.

const dir = tempDir("issuemd-list-multi-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
let seq = 0;
const fixture = () => { const p = join(dir, `${++seq}.md`); writeFileSync(p, template); return p; };
const body = () => { const p = join(dir, `b-${++seq}.txt`); writeFileSync(p, "**验收判据**：x\n"); return p; };

async function seeded(): Promise<string> {
  const path = fixture();
  for (const [title, priority, status] of [["a", "P0", "未决"], ["b", "P1", "未决"], ["c", "P1", "观察"], ["d", "P2", "未决"]] as const) {
    expect((await run(["new", path, "--title", title, "--priority", priority, "--status", status, "--body-file", body()])).code).toBe(0);
  }
  return path;
}

test("repeated --priority is a union, matching the comma form", async () => {
  const path = await seeded();
  const repeated = await run(["list", path, "--priority", "P0", "--priority", "P1"]);
  const comma = await run(["list", path, "--priority", "P0,P1"]);
  expect(repeated.code).toBe(0);
  expect(repeated.stdout).toBe(comma.stdout);
  const ids = repeated.stdout.trim().split("\n").map((line) => line.split(/\s+/)[0]);
  expect(ids.sort()).toEqual(["1", "2", "3"]);
});

test("repeated --status is a union, matching the comma form", async () => {
  const path = await seeded();
  const repeated = await run(["list", path, "--status", "未决", "--status", "观察"]);
  const comma = await run(["list", path, "--status", "未决,观察"]);
  expect(repeated.code).toBe(0);
  expect(repeated.stdout).toBe(comma.stdout);
});

test("an unknown value in a comma list exits 2 and names it", async () => {
  const path = await seeded();
  const result = await run(["list", path, "--priority", "P9,P1"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("P9");
});

test("single-value and --closed output are unchanged", async () => {
  const path = await seeded();
  expect((await run(["list", path, "--priority", "P1"])).stdout.trim().split("\n")).toHaveLength(2);
  expect((await run(["list", path, "--closed"])).code).toBe(1);
});

// Round 35 (D4): byPriority answers "how many open P0/P1" directly; the
// closed table is counted separately instead of being mixed in.
test("counts --json byPriority splits open and closed, each summing to its table", async () => {
  const path = await seeded();
  const counts = JSON.parse((await run(["counts", path, "--json"])).stdout).counts;
  const sum = (bucket: Record<string, number>) => Object.values(bucket).reduce((a, b) => a + b, 0);
  expect(Object.keys(counts.byPriority).sort()).toEqual(["closed", "open"]);
  expect(sum(counts.byPriority.open)).toBe(counts.open);
  expect(sum(counts.byPriority.closed)).toBe(counts.closed);
  // check --json shares the same counts object.
  const check = JSON.parse((await run(["check", path, "--json"])).stdout).counts;
  expect(check.byPriority).toEqual(counts.byPriority);
});
test("counts --help names byPriority so the one-read path is discoverable (#344)", async () => {
  const help = (await run(["counts", "--help"])).stdout;
  expect(help).toContain("counts.byPriority");
  expect(help).toContain("--json");
});
test("an empty element in a --priority list is a usage error", async () => {
  const path = await seeded();
  const result = await run(["list", path, "--priority", "P2,"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("empty value");
});

// Round 35 review: "" alone filters the unset bucket; it used to be ignored.
test("--priority \"\" lists only rows with no priority", async () => {
  const path = join(dir, `${++seq}-canonical.md`);
  writeFileSync(path, readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8"));
  const all = JSON.parse((await run(["list", path, "--closed", "--json"])).stdout).issues as { priority: string }[];
  const rows = JSON.parse((await run(["list", path, "--closed", "--priority", "", "--json"])).stdout).issues as { priority: string }[];
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.length).toBeLessThan(all.length);
  expect(rows.every((row) => row.priority === "")).toBe(true);
});

test("unset combined with another priority is refused with the separate spelling", async () => {
  const path = await seeded();
  const result = await run(["list", path, "--priority", "P3", "--priority", ""]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("--priority \"\"");
});
