import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 40 C Task 6 (spec §6, §11 S4; dogfood #247): text in 附录 that follows
// a managed block and sits under no heading belongs to no block (W284).

const root = mkdtempSync(join(tmpdir(), "issuemd-round40-stray-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fresh = (text: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path };
};
const read = (path: string) => readFileSync(path, "utf8");
const checkJson = async (path: string, ...extra: string[]) => {
  const result = await run(["check", path, "--json", ...extra]);
  return { code: result.code, json: JSON.parse(result.stdout) };
};
const w284 = (json: { warnings: { code: string; message: string; line: number }[] }) => json.warnings.filter(({ code }) => code === "W284");
const gateOf = (stderr: string) => /add --if-unchanged ([0-9a-f]{16}(?:-[0-9a-f]{48})?)\)/.exec(stderr)![1]!;

/** A ledger with close note #1.1 as the last thing in 附录, then `after` straight after its end marker. */
async function withNote(after: string[]) {
  const f = fresh(canonical);
  const closed = await run(["close", f.path, "1", "--note", "复核：12/12"]);
  expect(closed.code).toBe(0);
  const lines = read(f.path).split("\n");
  const end = lines.indexOf("<!-- issuemd:close-note:end -->");
  expect(end).toBeGreaterThan(0);
  lines.splice(end + 1, 0, ...after);
  writeFileSync(f.path, lines.join("\n"));
  return { ...f, endLine: end + 1 };
}
const stray = (count: number) => Array.from({ length: count }, (_, index) => `游离第 ${index + 1} 行`);
const bytes = (lines: string[]) => lines.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0);

test("text after a close-note frame is one W284 with its range and bytes; --strict fails", async () => {
  const text = stray(3);
  const f = await withNote(text);
  const { code, json } = await checkJson(f.path);
  const found = w284(json);
  expect(found).toHaveLength(1);
  expect(found[0]!.line).toBe(f.endLine + 1);
  expect(found[0]!.message).toBe(
    `L${f.endLine + 1}–L${f.endLine + 3}: 3 line(s) (3 with text), ${bytes(text)} bytes after the close note #1.1 belong to no block; ` +
    `add a ### heading above them, then issuemd section FILE "### TITLE" --drop or --to-archive; ` +
    "or, if it introduces the appendix, move it directly under ## 附录");
  expect(code).toBe(0);
  const strict = await run(["check", f.path, "--strict"]);
  expect(strict.code).toBe(3);
  expect(json.size.strayAppendixBytes).toBe(bytes(text));
});

test("the tester's shape: 63 stray lines after a frame, with blank lines inside the run", async () => {
  const text = stray(63);
  const withBlanks = [...text.slice(0, 30), "", ...text.slice(30)];
  const f = await withNote(["", ...withBlanks]);
  const { json } = await checkJson(f.path);
  const found = w284(json);
  expect(found).toHaveLength(1);
  // Round 41 A10: the range counts the blank line inside it (64 lines, 63 with text).
  expect(found[0]!.message).toContain("64 line(s) (63 with text)");
  expect(found[0]!.message).toContain(`${bytes(withBlanks)} bytes`);
  expect(found[0]!.message).toMatch(new RegExp(`^L${f.endLine + 2}–L${f.endLine + 2 + 63}: `));
  expect(json.size.strayAppendixBytes).toBe(bytes(withBlanks));
});

test("a ### heading above the run clears W284, and the section exit the message offers works", async () => {
  const f = await withNote(["", "### 杂项", "", ...stray(3)]);
  const { code, json } = await checkJson(f.path, "--strict");
  expect(w284(json)).toEqual([]);
  expect(code).toBe(0);
  expect(json.size.strayAppendixBytes).toBe(0);
  // The exit the message offers, with the title filled in, must work as written.
  const offered = /issuemd section FILE "(### TITLE)" --drop/.exec((await checkJson((await withNote(stray(3))).path)).json.warnings.find((w: { code: string }) => w.code === "W284").message);
  expect(offered).not.toBeNull();
  const selector = offered![1]!.replace("TITLE", "杂项");
  const dry = await run(["section", f.path, selector, "--drop", "--dry-run"]);
  expect(dry.code).toBe(0);
  const before = read(f.path);
  const applied = await run(["section", f.path, selector, "--drop", "--if-unchanged", gateOf(dry.stderr)]);
  expect(applied.code).toBe(0);
  expect(read(f.path)).not.toContain("游离第 1 行");
  expect(read(f.path)).toContain("<!-- issuemd:close-note:end -->");
  expect(before).toContain("游离第 1 行");
});

test("lines inside a fence or an HTML comment after a frame are not stray", async () => {
  const f = await withNote(["", "```", "游离", "```", "<!-- 注释", "游离二", "-->"]);
  const { json } = await checkJson(f.path);
  expect(w284(json)).toEqual([]);
  expect(json.size.strayAppendixBytes).toBe(0);
});

test("text after a kept-body archive (no end marker of its own kind) is not W284", async () => {
  const archive = "### #1 登录页闪烁（已关闭，正文保留）\n<!-- issuemd:kept-body:v3 -->\n<!-- issuemd:kept-body:start -->\n<!-- issuemd:kept-body:lines:1 -->\nold body\n\n<!-- issuemd:kept-body:end -->\n";
  const f = fresh(`${canonical.trimEnd()}\n\n${archive}游离一\n游离二\n`);
  const { json } = await checkJson(f.path);
  expect(w284(json)).toEqual([]);
  expect(json.size.strayAppendixBytes).toBe(0);
});

test("text after a close-note pointer block is W284 and names the moved note", async () => {
  const f = fresh(canonical);
  for (const note of ["第一", "第二"]) expect((await run(["close", f.path, "1", "--note", note])).code).toBe(0);
  const preview = await run(["close", f.path, "1", "--notes-to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect((await run(["close", f.path, "1", "--notes-to-archive", "--keep-latest", "1", "--if-unchanged", gateOf(preview.stderr)])).code).toBe(0);
  const lines = read(f.path).split("\n");
  const marker = lines.findIndex((line) => line.startsWith("<!-- issuemd:archived kind=close-note key=1.1 "));
  expect(marker).toBeGreaterThan(0);
  lines.splice(marker + 1, 0, "游离甲", "游离乙");
  writeFileSync(f.path, lines.join("\n"));
  const { json } = await checkJson(f.path);
  const found = w284(json);
  expect(found).toHaveLength(1);
  expect(found[0]!.message).toContain("2 line(s) (2 with text)");
  expect(found[0]!.message).toContain("after the moved close note #1.1");
});

test("text after a criteria pointer is W284", async () => {
  const flat = canonical.replace("| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |", "| 1 | 已修 | P3 | 登录页闪烁 | 1. 甲；2. 乙；3. 丙 |");
  const f = fresh(flat);
  const preview = await run(["close", f.path, "1", "--criteria-to-archive", "--dry-run"]);
  expect(preview.code).toBe(0);
  const snapshot = /snapshot: ([0-9a-f]{16})/.exec(preview.stderr)![1]!;
  expect((await run(["close", f.path, "1", "--criteria-to-archive", "--if-unchanged", snapshot])).code).toBe(0);
  const lines = read(f.path).split("\n");
  const marker = lines.findIndex((line) => line.startsWith("<!-- issuemd:archived kind=criteria "));
  expect(marker).toBeGreaterThan(0);
  lines.splice(marker + 1, 0, "游离甲");
  writeFileSync(f.path, lines.join("\n"));
  const { json } = await checkJson(f.path);
  expect(w284(json)).toHaveLength(1);
  expect(w284(json)[0]!.message).toContain("1 line(s) (1 with text)");
});

test("a clean ledger and a ledger with frames and no stray text have no W284 and zero stray bytes", async () => {
  const clean = await checkJson(fresh(canonical).path);
  expect(w284(clean.json)).toEqual([]);
  expect(clean.json.size.strayAppendixBytes).toBe(0);
  const framed = await withNote([]);
  expect(w284((await checkJson(framed.path)).json)).toEqual([]);
});

test("a #### heading after a frame ends the run", async () => {
  const f = await withNote(["", "#### 子节", "", "有标题的文字"]);
  expect(w284((await checkJson(f.path)).json)).toEqual([]);
});

test("a pointer-shaped marker inside a kept-body payload in 附录 does not start a run", async () => {
  const marker = "<!-- issuemd:archived kind=criteria key=1 sha256=0123456789abcdef -->";
  const archive = `### #1 登录页闪烁（已关闭，正文保留）\n<!-- issuemd:kept-body:v3 -->\n<!-- issuemd:kept-body:start -->\n<!-- issuemd:kept-body:lines:3 -->\n${marker}\n后续旧正文\n再一行\n\n<!-- issuemd:kept-body:end -->\n`;
  const f = fresh(`${canonical.trimEnd()}\n\n${archive}`);
  const { json } = await checkJson(f.path);
  expect(w284(json)).toEqual([]);
  expect(json.size.strayAppendixBytes).toBe(0);
});

test("text after a criteria items record is W284 naming the record", async () => {
  const { criteriaCellFingerprint } = await import("./criteria-items-record.js");
  const cell = "`a1b2c3d`：连续 3 轮 12/12";
  const record = ["### 关闭判据记录 #1（2026-12-01）", `<!-- issuemd:criteria-items:v1 id=1 cell=${criteriaCellFingerprint(cell)} lines=1 -->`, "~~~", cell, "~~~", "<!-- issuemd:criteria-items:end -->"];
  const f = fresh(canonical.replace("## 附录\n", `## 附录\n\n${record.join("\n")}\n游离甲\n游离乙\n`));
  const found = w284((await checkJson(f.path)).json);
  expect(found).toHaveLength(1);
  expect(found[0]!.message).toContain("2 line(s) (2 with text)");
  expect(found[0]!.message).toContain("after the criteria items record #1");
});
