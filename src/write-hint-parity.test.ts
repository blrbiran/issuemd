import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { makeFixture } from "./test-fixture.js";

// #178: a write verb printed "W261/W264 … nearby criteria labels" for a block
// that `check` (the single adjudicator) considered already covered. The two
// sides must agree on the same id and line.

const dir = mkdtempSync(join(tmpdir(), "issuemd-hint-parity-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
function fixture(text: string): string {
  return makeFixture(dir, `${++sequence}.md`, text);
}

type Diag = { code: string; id?: string; line: number };

async function criteriaDiagnostics(path: string): Promise<Diag[]> {
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  return [...report.errors, ...report.warnings].filter(({ code }: { code: string }) => code === "W261" || code === "W264");
}

function hintLines(stderr: string): string[] {
  return stderr.split("\n").filter((line) => line.includes("W261") || line.includes("W264"));
}

test("a byte-identical supplement is silent on both sides", async () => {
  const path = fixture(canonical);
  const body = fixture("**验收判据**\n\n1. 甲。\n\n**判据**\n\n1. 甲。\n");
  const written = await run(["body", path, "2", "--body-file", body, "--drop-criteria"]);
  expect(written.code).toBe(0);
  expect(hintLines(written.stderr)).toEqual([]);
  expect(await criteriaDiagnostics(path)).toEqual([]);
});

test("a genuinely new supplement is named at the same line on both sides", async () => {
  const path = fixture(canonical);
  const body = fixture("**验收判据**\n\n1. 甲。\n\n**追加判据**\n\n1. 乙。\n");
  const written = await run(["body", path, "2", "--body-file", body, "--drop-criteria"]);
  expect(written.code).toBe(0);
  const check = await criteriaDiagnostics(path);
  expect(check).toHaveLength(1);
  expect(check[0]!.code).toBe("W264");
  const hints = hintLines(written.stderr);
  expect(hints).toHaveLength(1);
  expect(hints[0]).toContain(`L${check[0]!.line}`);
  expect(hints[0]).toContain("W264");
});

test("a missing canonical block is named at the same line on both sides", async () => {
  const path = fixture(canonical);
  const body = fixture("**现象**：没有判据。\n\n**验收判据（复测用）**：甲。\n");
  const written = await run(["body", path, "2", "--body-file", body, "--drop-criteria"]);
  expect(written.code).toBe(0);
  const check = await criteriaDiagnostics(path);
  expect(check).toHaveLength(1);
  expect(check[0]!.code).toBe("W261");
  const hints = hintLines(written.stderr);
  expect(hints).toHaveLength(1);
  expect(hints[0]).toContain(`L${check[0]!.line}`);
});

test("a clean body is silent after new", async () => {
  const path = fixture(canonical);
  const body = fixture("**验收判据**：甲。\n");
  const written = await run(["new", path, "--title", "干净", "--body-file", body]);
  expect(written.code).toBe(0);
  expect(hintLines(written.stderr)).toEqual([]);
});