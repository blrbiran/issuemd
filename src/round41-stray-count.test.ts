import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 41 A10 (#247): W284 counts the whole stray range, blank and hidden
// lines included, so its numbers match what `section --drop` removes.

const root = mkdtempSync(join(tmpdir(), "issuemd-round41-stray-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const bytesOf = (lines: string[]) => lines.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0);
const gateOf = (stderr: string) => /add --if-unchanged ([0-9a-f]{16}(?:-[0-9a-f]{32})?)\)/.exec(stderr)![1]!;

async function build(stray: string[]) {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, canonical);
  expect((await run(["close", path, "1", "--note", "复核：12/12"])).code).toBe(0);
  const lines = readFileSync(path, "utf8").split("\n");
  const end = lines.indexOf("<!-- issuemd:close-note:end -->");
  lines.splice(end + 1, 0, ...stray);
  writeFileSync(path, lines.join("\n"));
  return { path, endLine: end + 1 };
}

test("W284 counts the range with blank and fenced lines; section --drop removes exactly range + heading", async () => {
  const stray = ["甲一", "", "```", "围栏内", "```", "甲二", "", "", "甲三"];
  const f = await build(stray);
  const first = f.endLine + 1;
  const check = JSON.parse((await run(["check", f.path, "--json"])).stdout);
  const w = check.warnings.filter((x: { code: string }) => x.code === "W284");
  expect(w).toHaveLength(1);
  expect(w[0].message).toStartWith(`L${first}–L${first + 8}: 9 line(s) (3 with text), ${bytesOf(stray)} bytes after the close note #1.1 belong to no block;`);
  expect(check.size.strayAppendixBytes).toBe(bytesOf(stray));
  // Add a heading above the run and drop it: the section loses exactly the range plus the heading.
  const lines = readFileSync(f.path, "utf8").split("\n");
  lines.splice(first - 1, 0, "### 游离");
  writeFileSync(f.path, lines.join("\n"));
  const before = readFileSync(f.path, "utf8");
  const dry = await run(["section", f.path, "### 游离", "--drop", "--dry-run"]);
  expect(dry.code).toBe(0);
  expect((await run(["section", f.path, "### 游离", "--drop", "--if-unchanged", gateOf(dry.stderr)])).code).toBe(0);
  const after = readFileSync(f.path, "utf8");
  // Round 42 A4 no longer lets the close note leave an extra blank above the
  // stray run, so the section now owns exactly the range plus its heading and
  // leaves the single separator blank in place.
  expect(before.split("\n").length - after.split("\n").length).toBe(9 + 1);
  expect(Buffer.byteLength(before) - Buffer.byteLength(after)).toBe(bytesOf(stray) + Buffer.byteLength("### 游离") + 1);
});
