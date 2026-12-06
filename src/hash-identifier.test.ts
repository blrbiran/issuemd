import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { makeFixture } from "./test-fixture.js";

// #179: `sync --fix-hashes` used to wrap a hash-shaped run even when it was the
// middle of a longer identifier (`g-a4533921`, `orca/g-7bc46b3e`,
// `v1.2.3-abcdef1`, `src/abc1234.ts`, `sha256:d0adbeef`). Wrapping half of an
// id makes the id unusable while the receipt still says "wrapped N".

const dir = mkdtempSync(join(tmpdir(), "issuemd-hash-identifier-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
function fixture(text: string): string {
  return makeFixture(dir, `${++sequence}.md`, text);
}

const IDENTIFIER_LINE = "**现象**：组 g-a4533921、分支 orca/g-7bc46b3e、tag v1.2.3-abcdef1、路径 src/abc1234.ts、sha256:d0adbeef。";

async function ledgerWithPreamble(body: string): Promise<string> {
  const path = fixture(canonical);
  const bodyFile = fixture(`**现象**：${body}\n\n**验收判据**：1. x。\n`);
  expect((await run(["body", path, "2", "--body-file", bodyFile])).code).toBe(0);
  return path;
}

test("--fix-hashes leaves identifiers alone and names each skip", async () => {
  const path = await ledgerWithPreamble(IDENTIFIER_LINE.replace("**现象**：", ""));
  const before = readFileSync(path, "utf8");
  const result = await run(["sync", path, "--fix-hashes"]);
  expect(result.code).toBe(0);
  // Every identifier keeps its shape: no backtick in the middle of the id.
  const after = readFileSync(path, "utf8");
  expect(after).toBe(before);
  expect(after).not.toContain("g-`a4533921`");
  expect(result.stderr).toContain("W202: wrapped 0, skipped 5");
  for (const token of ["g-a4533921", "orca/g-7bc46b3e", "v1.2.3-abcdef1", "src/abc1234.ts", "sha256:d0adbeef"]) {
    expect(result.stderr).toContain(`part of a longer identifier: ${token}`);
  }
});

test("--require-complete refuses when identifier skips remain", async () => {
  const path = await ledgerWithPreamble(IDENTIFIER_LINE.replace("**现象**：", ""));
  const before = readFileSync(path, "utf8");
  const result = await run(["sync", path, "--fix-hashes", "--require-complete"]);
  expect(result.code).toBe(3);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("a standalone hash token is still wrapped", async () => {
  const path = await ledgerWithPreamble("见 01a207f9 的提交。");
  const result = await run(["sync", path, "--fix-hashes"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("W202: wrapped 1");
  expect(readFileSync(path, "utf8")).toContain("`01a207f9`");
});

test("an identifier already inside inline code is not reported", async () => {
  const path = await ledgerWithPreamble("已写成 `g-a4533921` 的组。");
  const check = await run(["check", path, "--json"]);
  const w202 = JSON.parse(check.stdout).warnings.filter(({ code }: { code: string }) => code === "W202");
  expect(w202).toHaveLength(0);
});

test("a hash adjacent to ordinary punctuation is still wrapped", async () => {
  const path = await ledgerWithPreamble("（d0adbeef）、[cafe123]、\"ab12cd34\"。");
  const result = await run(["sync", path, "--fix-hashes"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("W202: wrapped 3");
});