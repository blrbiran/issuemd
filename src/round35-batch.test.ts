import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 35 (#198): priority/status change several issues in one write.

const dir = mkdtempSync(join(tmpdir(), "issuemd-round35-batch-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
const listed = async (path: string) => JSON.parse((await run(["list", path, "--json"])).stdout).issues as { id: string; priority: string; status: string }[];

test("priority FILE ID ID VALUE writes both in one commit", async () => {
  const path = fixture();
  const result = await run(["priority", path, "2", "3", "P0", "--json"]);
  expect(result.code).toBe(0);
  const envelope = JSON.parse(result.stdout);
  expect(envelope).toMatchObject({ ok: true, command: "priority", ids: ["2", "3"] });
  expect(envelope.id).toBeUndefined();
  const rows = await listed(path);
  expect(rows.filter((row) => ["2", "3"].includes(row.id)).map((row) => row.priority)).toEqual(["P0", "P0"]);
  expect(envelope.snapshot).toBe(JSON.parse((await run(["list", path, "--json"])).stdout).snapshot);
});

test("one unknown id refuses the whole batch byte for byte and names it", async () => {
  const path = fixture();
  const before = readFileSync(path);
  const result = await run(["priority", path, "2", "99", "P0"]);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("no such issue: 99");
  expect(result.stderr).toContain("nothing written");
  expect(readFileSync(path)).toEqual(before);
});

test("status batch refuses crossing the open/closed boundary for any id", async () => {
  const path = fixture();
  const before = readFileSync(path);
  const result = await run(["status", path, "2", "1", "观察"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("#1");
  expect(readFileSync(path)).toEqual(before);
  expect((await run(["status", path, "2", "3", "观察"])).code).toBe(0);
  expect((await listed(path)).filter((row) => ["2", "3"].includes(row.id)).map((row) => row.status)).toEqual(["观察", "观察"]);
});

test("ids already at the value are skipped; all at the value is a no-op", async () => {
  const path = fixture();
  expect((await run(["priority", path, "2", "P0"])).code).toBe(0);
  const partly = await run(["priority", path, "2", "3", "P0"]);
  expect(partly.code).toBe(0);
  expect(partly.stderr).toContain("#2 already P0");
  const none = await run(["priority", path, "2", "3", "P0"]);
  expect(none.stdout).toBe("(no changes)\n");
});

test("a repeated id is a usage error", async () => {
  expect((await run(["priority", fixture(), "2", "2", "P1"])).code).toBe(2);
});

test("comma ids point at separate arguments", async () => {
  const result = await run(["priority", fixture(), "2,3", "P1"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("pass ids as separate arguments");
});

test("rename with several ids says one issue per write", async () => {
  const result = await run(["rename", fixture(), "2", "3", "x"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("one issue per write");
});

test("single-id priority output is unchanged", async () => {
  const result = await run(["priority", fixture(), "2", "P0"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toMatch(/^wrote .* #2 priority P1 → P0 \(snapshot [0-9a-f]{16}\)\n$/);
});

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

test("a refused multi-id batch envelope names ids, never a single id", async () => {
  const envelope = JSON.parse((await run(["priority", fixture(), "2", "99", "P1", "--json"])).stdout);
  expect(envelope).toMatchObject({ ok: false, ids: ["2", "99"] });
  expect(envelope.id).toBeUndefined();
});

test("a batch whose value was forgotten says the last argument is the value", async () => {
  const result = await run(["priority", fixture(), "2", "3"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("the last argument is the value");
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
