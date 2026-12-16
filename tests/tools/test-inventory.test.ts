import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../kit.js";

const old = "src/round-test.test.ts > preserves the contract";
const target = "src/contract.test.ts > preserves the contract";
const other = "tests/other.test.ts > preserves the contract";
const moved = { kind: "move", old, new: target };
const ran = { assertions: 3, count: 2 };

function compare(base: object, candidate: object, registry: readonly object[], fileMoves = {}) {
  const dir = tempDir("issuemd-inventory-test-");
  for (const module of ["test-inventory.mjs", "golden-corpus.mjs"]) {
    copyFileSync(new URL(`../../scripts/${module}`, import.meta.url), join(dir, module));
  }
  for (const [name, data] of Object.entries({ base, candidate, retirements: registry, "test-layout-moves": fileMoves })) {
    writeFileSync(join(dir, `${name}.json`), JSON.stringify(data));
  }
  return spawnSync(process.execPath, ["test-inventory.mjs", "compare", "base.json", "candidate.json"], { cwd: dir, encoding: "utf8" });
}

test("a registered exact move preserves its contract instances and assertions", () => {
  const result = compare({ [old]: ran }, { [target]: ran }, [moved]);
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout.trim()).losses).toBe(0);
  expect(compare({ [target]: ran }, { [target]: ran }, [moved]).status).toBe(0);
});

test("a legacy zero-assertion inventory can move when every candidate instance ran", () => {
  const before = { assertions: 0, count: 2 };
  const after = { ...before, executed: 2, executedAssertions: 0 };
  expect(compare({ [old]: before }, { [target]: after }, [moved]).status).toBe(0);
  const unknown = compare({ [old]: before }, { [target]: { ...after, executed: 1 } }, [moved]);
  expect(unknown.status).toBe(1);
  expect(unknown.stdout).toContain("recapture the baseline inventory");
});

test("file moves preserve executions and old per-test destinations", () => {
  const fileMoves = { "src/contract.test.ts": "tests/write/contract.test.ts" };
  const final = "tests/write/contract.test.ts > preserves the contract";
  expect(compare({ [target]: ran }, { [final]: ran }, [moved], fileMoves).status).toBe(0);
  expect(compare({ [old]: ran }, { [final]: ran }, [moved], fileMoves).status).toBe(0);
  expect(compare({ [old]: ran }, { [target]: ran }, [moved], fileMoves).status).toBe(0);
  expect(compare({ [target]: ran }, { [final]: { ...ran, executed: 1 } }, [moved], fileMoves).stdout).toContain("weaker move");
  expect(compare({ [old]: ran, [target]: ran }, { [final]: ran }, [moved], fileMoves).stdout).toContain("duplicate move destination");
});

const base = { [old]: ran };
const cand = { [target]: ran };
test.each([
  { name: "assertions drop", base, cand: { [target]: { ...ran, assertions: 2 } }, registry: [moved], error: "weaker move" },
  { name: "one test stopped running", base, cand: { [target]: { ...ran, executed: 1 } }, registry: [moved], error: "weaker move" },
  { name: "target is occupied", base: { ...base, ...cand }, cand, registry: [moved], error: "move destination exists in baseline" },
  { name: "source survives", base, cand: { ...base, ...cand }, registry: [moved], error: "move source still exists" },
  { name: "two sources have one target", base: { ...base, [other]: ran }, cand, registry: [moved, { ...moved, old: other }], error: "duplicate move destination" },
  { name: "paths must be canonical", base, cand, registry: [{ ...moved, new: `./${target}` }], error: "invalid move key" },
  { name: "moves cannot chain", base, cand, registry: [moved, { ...moved, old: target, new: other }], error: "move chain" },
])("rejects an invalid move when $name", ({ base, cand, registry, error }) => {
  const result = compare(base, cand, registry);
  expect(result.status).toBe(1);
  expect(result.stdout + result.stderr).toContain(error);
});
