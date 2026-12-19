/**
 * Round 11 §9 (D6, review I3/I4/M1): W293 and adopt read one list of format
 * words spelled in the other language; after adopt the ledger has none.
 */
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { foreignSpellings } from "../../src/foreign-spellings.js";
import { parseLedger } from "../../src/ledger.js";
import { starter1214, tempDir, zhStarter } from "../kit.js";

const w293 = async (path: string) => (JSON.parse((await run(["check", path, "--json"])).stdout).warnings as { code: string; message: string }[])
  .filter(({ code }) => code === "W293");
const withBody = (starter: string, body: string) => starter.replace(/(## (?:正文|Details)\n)/u, `$1\n### Issue 1: 甲\n\n${body}\n`)
  .replace(/(\|---\|---\|---\|---\|\n)/u, "$1| 1 | Open | P2 | 甲 |\n");

test("a 2026-12-14 ledger: adopt respells headings, headers, guide and body labels; W293 is gone after", async () => {
  const dir = tempDir("issuemd-foreign-");
  const path = join(dir, "l.md");
  writeFileSync(path, withBody(starter1214, "**现象**：慢\n\n**验收判据**：快"));
  const before = await w293(path);
  expect(before).toHaveLength(1);
  expect(before[0]!.message).toStartWith("the ledger spells some of its format in Chinese; it reads as is");
  expect((await run(["adopt", path])).code).toBe(0);
  const text = readFileSync(path, "utf8");
  for (const word of ["## How to use", "## Statuses", "## Index", "| # | Status | P | Summary |", "| Status | Class |", "**Symptom**: 慢", "**Acceptance criteria**: 快", "| Task | Command |"]) {
    expect(text, word).toContain(word);
  }
  expect(text).not.toMatch(/## (?:怎么用|状态口径|索引|已关闭|正文|附录)|\*\*(?:现象|验收判据)\*\*/u);
  expect(await w293(path)).toEqual([]);
});

test("a Chinese ledger's English labels are W293 too, and adopt gives them the ledger's spelling", async () => {
  const dir = tempDir("issuemd-foreign-");
  const path = join(dir, "l.md");
  writeFileSync(path, withBody(zhStarter, "**Symptom**: slow\n\n**Acceptance criteria**: fast").replace("| 1 | Open |", "| 1 | 未决 |"));
  expect((await w293(path))[0]?.message).toContain("in English");
  expect((await run(["adopt", path])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("**现象**：slow\n\n**验收判据**：fast");
  expect(await w293(path)).toEqual([]);
});

test("a body with both spellings of its criteria label is left alone (review I3)", () => {
  const ledger = parseLedger(withBody(zhStarter, "**现象**：x\n\n**验收判据**：a\n\n**Acceptance criteria**: b").replace("| 1 | Open |", "| 1 | 未决 |"));
  expect([...foreignSpellings(ledger).values()]).toEqual([]);
});

test("a fenced label and a qualified label are not format words", () => {
  const ledger = parseLedger(withBody(zhStarter, "```\n**Symptom**: example\n```\n\n**Acceptance criteria (v2)**: b").replace("| 1 | Open |", "| 1 | 未决 |"));
  expect(foreignSpellings(ledger).size).toBe(0);
});
