import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { serializeCloseNote } from "../../src/close-notes.js";
import { printedToken, canonical, tempDir, archiveWrites } from "../kit.js";
import { ledgerArgument } from "../../src/cli-text.js";

// Round 40 C Task 6 (spec §6, §11 S4; dogfood #247): text in 附录 that follows
// a managed block and sits under no heading belongs to no block (W284).

const root = tempDir("issuemd-round40-stray-");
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

const repairArgs = (file: string) => ["sync", file, "--appendix-strays", "--json"];

test("reviewed W284 repair wraps the actual original records without editing them", async () => {
  const f = await withNote(["", "<!-- an author comment -->", "~~~", "code  with spaces", "~~~", "", "保留取证甲", "保留取证乙"]);
  const args = repairArgs(f.path);
  const original = read(f.path);
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const { appendixStrays, ifUnchanged, nextCommand } = JSON.parse(preview.stdout);
  expect(appendixStrays).toMatchObject({ wrapped: [{ title: "未归类附录 1" }], skipped: [] });
  expect(nextCommand).toContain("--appendix-strays");
  expect(read(f.path)).toBe(original);
  expect((await run(args)).code).toBe(2);
  expect((await run([...args, "--if-unchanged", ifUnchanged])).code).toBe(0);
  const after = read(f.path);
  expect(after.replace("### 未归类附录 1\n\n", "")).toBe(original);
  expect((await checkJson(f.path, "--strict")).code).toBe(0);
  expect((await run(["section", f.path, "### 未归类附录 1", "--drop", "--dry-run"])).code).toBe(0);
  const repeat = JSON.parse((await run([...args, "--dry-run"])).stdout);
  expect(repeat.nextCommand).toBeUndefined();
});

test("a W284 repair never takes ownership of a following H4", async () => {
  const f = await withNote(["", "保留取证", "", "#### 已有小节", "已有内容"]);
  const original = read(f.path);
  const preview = await run([...repairArgs(f.path), "--dry-run"]);
  expect(preview.code).toBe(0);
  const data = JSON.parse(preview.stdout);
  expect(data.appendixStrays).toMatchObject({ wrapped: [], skipped: [{ reason: "nested-heading" }] });
  expect(data.nextCommand).toBeUndefined();
  expect(read(f.path)).toBe(original);
  expect((await checkJson(f.path, "--strict")).code).toBe(3);
});

test("safe wraps before the next managed heading leave a later unsafe range reported", async () => {
  const next = serializeCloseNote("1", "2026-12-15", 2, ["不得改变本帧。"]);
  const f = await withNote(["", "只包裹这一段。", "", ...next, "", "此段保持游离。", "#### 已有小节", "已有内容"]);
  const args = repairArgs(f.path);
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const { appendixStrays, ifUnchanged } = JSON.parse(preview.stdout);
  expect(appendixStrays).toMatchObject({ wrapped: [{ title: "未归类附录 1" }], skipped: [{ reason: "nested-heading" }] });
  expect((await run([...args, "--if-unchanged", ifUnchanged.slice(0, 16)])).code).toBe(4);
  expect((await run(["rename", f.path, "2", "并发更正标题"])).code).toBe(0);
  const changed = read(f.path);
  expect((await run([...args, "--if-unchanged", ifUnchanged])).code).toBe(4);
  expect(read(f.path)).toBe(changed);
  const fresh = JSON.parse((await run([...args, "--dry-run"])).stdout);
  expect((await run([...args, "--if-unchanged", fresh.ifUnchanged])).code).toBe(0);
  expect(read(f.path).replace("### 未归类附录 1\n\n", "")).toBe(changed);
  const { json } = await checkJson(f.path, "--strict");
  expect(w284(json)).toHaveLength(1);
  expect(w284(json)[0]!.line).toBe(appendixStrays.skipped[0].start + 2);
});

test("an unclosed fence in one gap does not block other safe repairs", async () => {
  const note = serializeCloseNote("1", "2026-12-15", 2, ["Keep the frame."]);
  const f = await withNote(["", "safe stray", "", ...note, "", "unsafe stray", "", "~~~", "not closed"]);
  const result = await run([...repairArgs(f.path), "--dry-run"]);
  expect(result.code).toBe(0);
  const { appendixStrays, nextCommand } = JSON.parse(result.stdout);
  expect(appendixStrays).toMatchObject({ wrapped: [{ title: "未归类附录 1" }], skipped: [{ reason: "unclosed-container" }] });
  expect(nextCommand).toContain("--appendix-strays");
});

test("many insertion-only W284 hunks never preview old content as removed", async () => {
  const count = 1_015;
  const after: string[] = ["", "keep original line 1", ""];
  for (let sequence = 2; sequence <= count; sequence++) {
    after.push(...serializeCloseNote("1", "2026-12-15", sequence, [`Note ${sequence}`]), "", `keep original line ${sequence}`, "");
  }
  const f = await withNote(after);
  const preview = await run([...repairArgs(f.path), "--dry-run"]);
  expect(preview.code).toBe(0);
  const { diff, appendixStrays } = JSON.parse(preview.stdout);
  expect(appendixStrays.wrapped).toHaveLength(count);
  expect(diff.match(/^\+### 未归类附录 /gm)).toHaveLength(count);
  expect(diff.split("\n").slice(2).some((line: string) => line.startsWith("-"))).toBe(false);
});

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
    `preview safe repairs with issuemd sync ${ledgerArgument(f.path)} --appendix-strays --dry-run; ambiguous ranges stay untouched`);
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
  // An already named subsection still uses the ordinary section lifecycle.
  const selector = "### 杂项";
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

test.skipIf(!archiveWrites)("text after a close-note pointer block is W284 and names the moved note", async () => {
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

test.skipIf(!archiveWrites)("text after a criteria pointer is W284", async () => {
  const flat = canonical.replace("| 1 | 已修 | P3 | 登录页闪烁 | `a1b2c3d`：连续 3 轮 12/12 |", "| 1 | 已修 | P3 | 登录页闪烁 | 1. 甲；2. 乙；3. 丙 |");
  const f = fresh(flat);
  const preview = await run(["close", f.path, "1", "--criteria-to-archive", "--dry-run"]);
  expect(preview.code).toBe(0);
  const snapshot = printedToken(preview.stderr);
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

