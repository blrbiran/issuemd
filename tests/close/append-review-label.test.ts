import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir, pinnedDate } from "../kit.js";

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

// Round 41 A3 (#265 tail): the recommended record-only append
// `**复核记录（日期）**：…` was refused on its second use the same day. A
// repeated dated review-family label is renamed to the next free serial
// before stamping; every other repeated label is still refused.

const root = tempDir("issuemd-round41-relabel-");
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

test("#461 --before renames repeated review labels with the colon inside bold", async () => {
  const path = fresh();
  const add = (n: number) => run(["body", path, "2", "--append", "--before", "验收判据", "--body-file", text("b", `**复测记录（${D}）：**第${n}次。\n`)]);
  expect((await add(1)).code).toBe(0);
  const second = await add(2);
  expect(second.code).toBe(0);
  expect(read(path)).toContain(`**复测记录（${D}） 2：**第2次。`);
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

