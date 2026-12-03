import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 41 A3 (#265 tail): the recommended record-only append
// `**复核记录（日期）**：…` was refused on its second use the same day. A
// repeated dated review-family label is renamed to the next free serial
// before stamping; every other repeated label is still refused.

const root = mkdtempSync(join(tmpdir(), "issuemd-round41-relabel-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fresh = () => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, canonical);
  return path;
};
const text = (name: string, content: string) => {
  const p = join(root, `${++seq}-${name}.md`);
  writeFileSync(p, content);
  return p;
};
const read = (path: string) => readFileSync(path, "utf8");
const D = "2026-12-03";

test("three same-day review appends become the label, 2 and 3, each stamped", async () => {
  const path = fresh();
  const results = [];
  for (const n of [1, 2, 3]) {
    results.push(await run(["body", path, "2", "--append", "--body-file", text("r", `**复核记录（${D}）**：第${n}次。\n`)]));
  }
  expect(results.map((r) => r.code)).toEqual([0, 0, 0]);
  const out = read(path);
  expect(out).toContain(`**复核记录（${D}）**：第1次。`);
  expect(out).toContain(`**复核记录（${D}） 2**：第2次。`);
  expect(out).toContain(`**复核记录（${D}） 3**：第3次。`);
  expect(results[0]!.stderr).not.toContain("renamed");
  expect(results[1]!.stderr).toContain(`note: renamed **复核记录（${D}）** to **复核记录（${D}） 2**`);
  expect(results[2]!.stderr).toContain(`note: renamed **复核记录（${D}）** to **复核记录（${D}） 3**`);
  const json = await run(["body", path, "2", "--append", "--json", "--body-file", text("j", `**复核记录（${D}）**：第4次。\n`)]);
  expect(json.code).toBe(0);
  expect(JSON.parse(json.stdout).relabeled).toEqual({ from: `复核记录（${D}）`, to: `复核记录（${D}） 4` });
  expect(out).toMatch(/\*\*复核记录（2026-12-03） 3\*\*：第3次。 <!-- issuemd:seq 3 /u);
});

test("--before 验收判据 renames the same way", async () => {
  const path = fresh();
  const add = (n: number) => run(["body", path, "2", "--append", "--before", "验收判据", "--body-file", text("b", `**复测记录（${D}）**：第${n}次。\n`)]);
  expect((await add(1)).code).toBe(0);
  const second = await add(2);
  expect(second.code).toBe(0);
  expect(second.stderr).toContain(`renamed **复测记录（${D}）** to **复测记录（${D}） 2**`);
  expect(read(path)).toContain(`**复测记录（${D}） 2**：第2次。`);
});

test("a non-review label still repeats into the old refusal", async () => {
  const path = fresh();
  const before = read(path);
  const refused = await run(["body", path, "2", "--append", "--body-file", text("p", "**现象**：再写一遍。\n")]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("append would create duplicate label **现象**");
  expect(read(path)).toBe(before);
});
