import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-find-scope-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };

test("find --json reports what it scanned", async () => {
  const path = fixture();
  const listed = JSON.parse((await run(["list", path, "--json"])).stdout);
  const result = JSON.parse((await run(["find", path, "zzz-not-there", "--json"])).stdout);
  expect(result.matches).toEqual([]);
  expect(result.scope.summaries).toBe(listed.rowCount);
  expect(result.scope.criteria).toBeGreaterThan(0);
  expect(result.scope.bodies).toBeGreaterThan(0);
  expect(result.scope.complete).toBe(true);
});

test("an unreadable row makes complete false", async () => {
  const path = fixture(canonical.replace("| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |", "| 3 | 部分解决 | P2 | 导出 CSV 丢空行 | extra |"));
  const result = JSON.parse((await run(["find", path, "zzz-not-there", "--json"])).stdout);
  expect(result.scope.complete).toBe(false);
});

test("text zero-match output names the scan scope and keeps exit 0", async () => {
  const result = await run(["find", fixture(), "zzz-not-there"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toMatch(/^\(no matches; scanned \d+ rows, \d+ bodies, \d+ archives/);
});