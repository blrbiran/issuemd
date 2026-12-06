import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { makeFixture } from "./test-fixture.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-criteria-lines-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
function fixture(text: string): string {
  return makeFixture(dir, `${++sequence}.md`, text);
}
async function ledger(): Promise<string> {
  const path = fixture(canonical);
  expect((await run(["body", path, "2", "--body-file", fixture("**验收判据**：旧。\n"), "--drop-criteria"])).code).toBe(0);
  return path;
}
async function bodyOf(path: string): Promise<string> {
  return (await run(["show", path, "2", "--body-only"])).stdout;
}

// Finding 6: accepted input must be written as given, or refused outright.
test("an interior blank line in a criteria file is refused, not dropped", async () => {
  const path = await ledger();
  const before = readFileSync(path, "utf8");
  const source = fixture("1. first\n\n2. second\n");
  const result = await run(["criteria", path, "2", "--criteria-file", source]);
  expect(result.code).toBe(2);
  expect(result.stderr).toMatch(/blank/i);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("a single list-item file keeps its list shape", async () => {
  const path = await ledger();
  expect((await run(["criteria", path, "2", "--criteria-file", fixture("1. only\n")])).code).toBe(0);
  const view = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(view.criteriaItems).toEqual(["only"]);
  expect((await bodyOf(path)).startsWith("**验收判据**")).toBe(true);
});

test("a list file is written line for line", async () => {
  const path = await ledger();
  expect((await run(["criteria", path, "2", "--criteria-file", fixture("1. first\n2. second\n")])).code).toBe(0);
  const body = await bodyOf(path);
  expect(body).toContain("1. first\n2. second");
});
// Edge blanks are separators of the file, not criteria text; they are dropped
// deliberately (the interior blank rule above covers what would change shape).
test("leading and trailing blank lines around a block are not part of it", async () => {
  const path = await ledger();
  expect((await run(["criteria", path, "2", "--criteria-file", fixture("\n\n1. first\n2. second\n\n\n")])).code).toBe(0);
  const body = await bodyOf(path);
  expect(body).toContain("1. first\n2. second");
  expect(body).not.toContain("\n\n1. first");
});
