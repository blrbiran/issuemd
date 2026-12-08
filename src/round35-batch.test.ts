import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { canonicalLedger, round42Fixtures } from "../tests/round42-fixtures.js";

// Round 35 (#198): priority/status change several issues in one write.

const { root: dir, fixture } = round42Fixtures("round35-batch", "flat");
const canonical = canonicalLedger();

// #154/#166: the bare-reference ceiling is visible, and matches W271.
test("check --json exposes the reference ceiling W271 uses", async () => {
  const path = fixture();
  const view = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(view.references).toEqual({ ceiling: 21, tableMax: 20, highWater: null });
  await run(["body", path, "2", "--append", "--body-file", (() => { const p = join(dir, "ref.md"); writeFileSync(p, "见 #21 与 #22\n"); return p; })()]);
  const warned = JSON.parse((await run(["check", path, "--json"])).stdout).warnings.filter((w: { code: string }) => w.code === "W271").map((w: { id: string }) => w.id);
  expect(warned).toEqual(["21"]);
});

// D3 (#204 problem 2): notes for one id read oldest first, in the file too.
test("repeated close notes for one id are stored and listed in key order", async () => {
  const path = fixture();
  expect((await run(["close", path, "3", "--status", "已修", "--criteria", "x", "--note", "FIRST", "--drop-body"])).code).toBe(0);
  expect((await run(["close", path, "3", "--note", "SECOND", "--drop-body"])).code).toBe(0);
  expect((await run(["close", path, "3", "--note", "THIRD", "--drop-body"])).code).toBe(0);
  const notes = JSON.parse((await run(["show", path, "3", "--json"])).stdout).closeNotes as { key: string; line: number; text: string }[];
  expect(notes.map((note) => note.key)).toEqual(["3.1", "3.2", "3.3"]);
  expect(notes.map((note) => note.text)).toEqual(["FIRST", "SECOND", "THIRD"]);
  expect(notes[0]!.line).toBeLessThan(notes[2]!.line);
  expect(readFileSync(path, "utf8")).toContain("<!-- issuemd:close-note:end -->\n\n### 关闭复核记录 #3");
  expect(readFileSync(path, "utf8")).not.toMatch(/close-note:end -->\n\n\n### 关闭复核记录/);
  expect(JSON.parse((await run(["check", path, "--json"])).stdout).warnings.filter((w: { code: string }) => w.code === "W273")).toEqual([]);
});

test("a note for another id still goes to the top of 附录", async () => {
  const path = fixture();
  expect((await run(["close", path, "3", "--status", "已修", "--criteria", "x", "--note", "three", "--drop-body"])).code).toBe(0);
  expect((await run(["close", path, "1", "--note", "one", "--drop-body"])).code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text.indexOf("关闭复核记录 #1")).toBeLessThan(text.indexOf("关闭复核记录 #3"));
});

test("closeNotes is key-ordered even for an older file written newest first", async () => {
  const frame = (key: string, text: string) => `### 关闭复核记录 #1（2026-11-30）\n<!-- issuemd:close-note:v1 key=${key} lines=1 -->\n~~~\n${text}\n~~~\n<!-- issuemd:close-note:end -->\n`;
  const path = fixture(canonical.replace("## 附录\n", `## 附录\n\n${frame("1.2", "second")}\n${frame("1.1", "first")}`));
  const notes = JSON.parse((await run(["show", path, "1", "--json"])).stdout).closeNotes as { key: string }[];
  expect(notes.map((note) => note.key)).toEqual(["1.1", "1.2"]);
});

test("D3: a gap in note keys continues after the highest key, at the end of that id's notes", async () => {
  const frame = (key: string, text: string) => `### 关闭复核记录 #1（2026-11-30）\n<!-- issuemd:close-note:v1 key=${key} lines=1 -->\n~~~\n${text}\n~~~\n<!-- issuemd:close-note:end -->\n`;
  const path = fixture(canonical.replace("## 附录\n", `## 附录\n\n${frame("1.2", "second")}\n`));
  expect((await run(["close", path, "1", "--note", "third", "--drop-body"])).code).toBe(0);
  const notes = JSON.parse((await run(["show", path, "1", "--json"])).stdout).closeNotes as { key: string; line: number }[];
  expect(notes.map((note) => note.key)).toEqual(["1.2", "1.3"]);
  expect(notes[0]!.line).toBeLessThan(notes[1]!.line);
});

test("D3: damage before the same-id notes sends the new note to the top", async () => {
  const frame = (key: string, text: string) => `### 关闭复核记录 #1（2026-11-30）\n<!-- issuemd:close-note:v1 key=${key} lines=1 -->\n~~~\n${text}\n~~~\n<!-- issuemd:close-note:end -->\n`;
  const damaged = "### 关闭复核记录 #5（2026-12-01）\n\n手写段落。\n";
  const path = fixture(canonical.replace("## 附录\n", `## 附录\n\n${damaged}\n${frame("1.1", "first")}`));
  const result = await run(["close", path, "1", "--note", "second", "--drop-body"]);
  expect({ code: result.code, stderr: result.stderr }).toMatchObject({ code: 0 });
  const text = readFileSync(path, "utf8");
  expect(text.indexOf("key=1.2")).toBeLessThan(text.indexOf("关闭复核记录 #5"));
});
