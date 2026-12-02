import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { inventoryCloseNotes, serializeCloseNote } from "./close-notes.js";
import { closeNotesPreserved } from "./close-note-protection.js";
import { parseLedger } from "./ledger.js";

// Round 40 §6 + §12 R8/N3 (dogfood #264): `close --note … --supersedes KEY`
// appends a corrected note that marks an earlier one; the old frame stays.

const root = mkdtempSync(join(tmpdir(), "issuemd-round40-supersedes-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fresh = () => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, canonical);
  return { dir, path };
};
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const show = async (path: string, id: string) => JSON.parse((await run(["show", path, id, "--json"])).stdout);
/** #1 is closed in the fixture; give it note 1.1. */
const withNote = async () => {
  const f = fresh();
  expect((await run(["close", f.path, "1", "--note", "原结论"])).code).toBe(0);
  return f;
};

test("--supersedes writes a new frame with the attribute; the old frame stays", async () => {
  const f = await withNote();
  const before = readFileSync(f.path, "utf8");
  const oldFrame = before.split("\n").filter((line) => line.includes("key=1.1"));
  const result = await run(["close", f.path, "1", "--note", "更正", "--supersedes", "1.1"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("note: 1.2");
  const text = readFileSync(f.path, "utf8");
  expect(text.split("\n")).toContain("<!-- issuemd:close-note:v1 key=1.2 supersedes=1.1 lines=1 -->");
  expect(text.split("\n").filter((line) => line.includes("key=1.1"))).toEqual(oldFrame);
  expect(text).toContain("原结论");

  const view = await show(f.path, "1");
  expect(view.closeNotesComplete).toBe(true);
  expect(view.closeNotes.map((note: Record<string, unknown>) => ({ key: note.key, supersedes: note.supersedes, supersededBy: note.supersededBy })))
    .toEqual([{ key: "1.1", supersedes: undefined, supersededBy: "1.2" }, { key: "1.2", supersedes: "1.1", supersededBy: undefined }]);
  const shown = await run(["show", f.path, "1"]);
  expect(shown.stdout).toMatch(/关闭复核记录 1\.1（\d{4}-\d{2}-\d{2}，L\d+，已被 1\.2 取代）/);
  expect(shown.stdout).toMatch(/关闭复核记录 1\.2（\d{4}-\d{2}-\d{2}，L\d+，取代 1\.1）/);
  const check = await run(["check", f.path, "--json"]);
  expect(check.stdout).not.toContain("W273");
});

test("a bad KEY exits 2 and names the available keys", async () => {
  const f = await withNote();
  const before = sha(f.path);
  const missing = await run(["close", f.path, "1", "--note", "更正", "--supersedes", "1.9"]);
  expect(missing.code).toBe(2);
  expect(missing.stderr).toContain("1.9");
  expect(missing.stderr).toContain("available: 1.1");
  const other = await run(["close", f.path, "1", "--note", "更正", "--supersedes", "2.1"]);
  expect(other.code).toBe(2);
  expect(other.stderr).toContain("available: 1.1");
  const shape = await run(["close", f.path, "1", "--note", "更正", "--supersedes", "abc"]);
  expect(shape.code).toBe(2);
  expect(sha(f.path)).toBe(before);
});

test("a key already superseded exits 2; a replay is a no-op first (R8)", async () => {
  const f = await withNote();
  expect((await run(["close", f.path, "1", "--note", "更正", "--supersedes", "1.1"])).code).toBe(0);
  const before = sha(f.path);
  const replay = await run(["close", f.path, "1", "--note", "更正", "--supersedes", "1.1", "--json"]);
  expect(replay.code).toBe(0);
  const envelope = JSON.parse(replay.stdout);
  expect(envelope.duplicate).toBe(true);
  expect(sha(f.path)).toBe(before);
  const text = await run(["close", f.path, "1", "--note", "更正", "--supersedes", "1.1"]);
  expect(text.stdout).toBe("(no changes)\n");

  const again = await run(["close", f.path, "1", "--note", "再更正", "--supersedes", "1.1"]);
  expect(again.code).toBe(2);
  expect(again.stderr).toContain("1.1 is already superseded by 1.2");
  expect(again.stderr).toContain("available: 1.2");
  expect(sha(f.path)).toBe(before);
  // Superseding the correction is fine.
  expect((await run(["close", f.path, "1", "--note", "再更正", "--supersedes", "1.2"])).code).toBe(0);
  const keys = (await show(f.path, "1")).closeNotes.map((note: Record<string, unknown>) => [note.key, note.supersedes ?? null, note.supersededBy ?? null]);
  expect(keys).toEqual([["1.1", null, "1.2"], ["1.2", "1.1", "1.3"], ["1.3", "1.2", null]]);
});

test("--supersedes always writes, even with the same text as the latest note", async () => {
  const f = await withNote();
  const result = await run(["close", f.path, "1", "--note", "原结论", "--supersedes", "1.1"]);
  expect(result.code).toBe(0);
  expect((await show(f.path, "1")).closeNotes.map((note: { key: string }) => note.key)).toEqual(["1.1", "1.2"]);
});

test("dry-run plan binds supersedes and applies", async () => {
  const f = await withNote();
  const before = sha(f.path);
  const preview = await run(["close", f.path, "1", "--note", "更正", "--supersedes", "1.1", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(sha(f.path)).toBe(before);
  const plan = /plan: (\S+)/.exec(preview.stderr)?.[1];
  expect(plan).toBeDefined();
  // A different (also valid) choice would not match this plan.
  const plain = await run(["close", f.path, "1", "--note", "更正", "--dry-run"]);
  expect(/plan: (\S+)/.exec(plain.stderr)?.[1]).not.toBe(plan);
  const applied = await run(["close", f.path, "1", "--note", "更正", "--supersedes", "1.1", "--if-plan", plan!]);
  expect(applied.code).toBe(0);
  expect(readFileSync(f.path, "utf8")).toContain("key=1.2 supersedes=1.1 lines=1");
});

test("an open (reopened) row can close with --supersedes an earlier key", async () => {
  const f = await withNote();
  expect((await run(["reopen", f.path, "1"])).code).toBe(0);
  const bad = await run(["close", f.path, "1", "--status", "已修", "--note", "x", "--supersedes", "1.5"]);
  expect(bad.code).toBe(2);
  expect(bad.stderr).toContain("available: 1.1");
  const preview = await run(["close", f.path, "1", "--status", "已修", "--note", "x", "--supersedes", "1.1", "--dry-run"]);
  expect(preview.code).toBe(0);
  const plan = /plan: (\S+)/.exec(preview.stderr)?.[1];
  const plain = await run(["close", f.path, "1", "--status", "已修", "--note", "x", "--dry-run"]);
  expect(/plan: (\S+)/.exec(plain.stderr)?.[1]).not.toBe(plan);
  const result = await run(["close", f.path, "1", "--status", "已修", "--note", "x", "--supersedes", "1.1", "--if-plan", plan!]);
  expect({ code: result.code, stderr: result.code === 0 ? "" : result.stderr }).toEqual({ code: 0, stderr: "" });
  expect(readFileSync(f.path, "utf8").split("\n")).toContain("<!-- issuemd:close-note:v1 key=1.2 supersedes=1.1 lines=1 -->");
  const view = await show(f.path, "1");
  expect(view.table).toBe("closed");
  expect(view.closeNotes.map((note: Record<string, unknown>) => [note.key, note.supersededBy ?? null])).toEqual([["1.1", "1.2"], ["1.2", null]]);
});

test("--supersedes needs a note and one id", async () => {
  const f = await withNote();
  const before = sha(f.path);
  for (const args of [
    ["close", f.path, "1", "--supersedes", "1.1"],
    ["close", f.path, "1", "--no-criteria", "--supersedes", "1.1"],
    ["close", f.path, "1", "2", "--note", "x", "--status", "已修", "--supersedes", "1.1"],
    ["close", f.path, "1", "--note", "x", "--supersedes", "1.1", "--supersedes", "1.1"],
    ["close", f.path, "1", "--criteria-to-archive", "--dry-run", "--supersedes", "1.1"],
  ]) {
    const result = await run(args);
    expect({ args, code: result.code }).toEqual({ args, code: 2 });
    expect(result.stderr).toContain("--supersedes");
  }
  expect(sha(f.path)).toBe(before);
});

test("a hand-edited dangling, cross-id, later or twice-superseded marker is W273", async () => {
  for (const [edit, message] of [
    [(text: string) => text.replace("key=1.2 supersedes=1.1", "key=1.2 supersedes=1.7"), "supersedes 1.7, which does not exist"],
    [(text: string) => text.replace("key=1.2 supersedes=1.1", "key=1.2 supersedes=2.1"), "supersedes 2.1, which belongs to another issue"],
    [(text: string) => text.replace("key=1.2 supersedes=1.1", "key=1.2 supersedes=1.2"), "supersedes 1.2, which is not an earlier note"],
    [(text: string) => text.replace("key=1.3 lines=", "key=1.3 supersedes=1.1 lines="), "1.1 is superseded by more than one note (1.2, 1.3)"],
  ] as const) {
    const f = await withNote();
    expect((await run(["close", f.path, "1", "--note", "更正", "--supersedes", "1.1"])).code).toBe(0);
    expect((await run(["close", f.path, "1", "--note", "第三"])).code).toBe(0);
    writeFileSync(f.path, edit(readFileSync(f.path, "utf8")));
    const check = JSON.parse((await run(["check", f.path, "--json"])).stdout);
    const w273 = check.warnings.filter((warning: { code: string }) => warning.code === "W273");
    expect(w273.length).toBeGreaterThan(0);
    expect(w273.map((warning: { message: string }) => warning.message).join("\n")).toContain(message);
    expect(w273.every((warning: { id?: string }) => warning.id === "1")).toBe(true);
    expect((await show(f.path, "1")).closeNotesComplete).toBe(false);
    const write = await run(["close", f.path, "1", "--note", "再一条"]);
    expect(write.code).toBe(3);
  }
});

test("old frames without supersedes parse and preserve as before", () => {
  const frame = serializeCloseNote("1", "2026-12-01", 1, ["旧"]);
  expect(frame[1]).toBe("<!-- issuemd:close-note:v1 key=1.1 lines=1 -->");
  const next = serializeCloseNote("1", "2026-12-02", 2, ["新"], "1.1");
  expect(next[1]).toBe("<!-- issuemd:close-note:v1 key=1.2 supersedes=1.1 lines=1 -->");
  expect(() => serializeCloseNote("1", "2026-12-02", 2, ["新"], "2.1")).toThrow();
  expect(() => serializeCloseNote("1", "2026-12-02", 2, ["新"], "1.2")).toThrow();
  const base = canonical.replace(/## 附录\n/, `## 附录\n\n${frame.join("\n")}\n`);
  const ledger = parseLedger(base);
  const inventory = inventoryCloseNotes(ledger);
  expect(inventory.problems).toEqual([]);
  expect(inventory.notes.map((note) => [note.key, note.supersedes])).toEqual([["1.1", undefined]]);
  expect(closeNotesPreserved(ledger, parseLedger(base))).toBe(true);
  const both = parseLedger(base.replace(`${frame.join("\n")}\n`, `${frame.join("\n")}\n\n${next.join("\n")}\n`));
  const pair = inventoryCloseNotes(both);
  expect(pair.problems).toEqual([]);
  expect(pair.notes.map((note) => [note.key, note.supersedes])).toEqual([["1.1", undefined], ["1.2", "1.1"]]);
});

test("close --help lists --supersedes", async () => {
  const help = await run(["close", "--help"]);
  expect(help.stdout).toContain("--supersedes");
});

test("fix wave: show never presents an invalid relation (W273) as a link", async () => {
  for (const edit of [
    (text: string) => text.replace("key=1.1 lines=", "key=1.1 supersedes=1.2 lines="), // a later key
    (text: string) => text.replace("key=1.2 lines=", "key=1.2 supersedes=1.7 lines="), // a missing key
    (text: string) => text.replace("key=1.2 lines=", "key=1.2 supersedes=2.1 lines="), // another id
    (text: string) => text.replace("key=1.2 lines=", "key=1.2 supersedes=1.1 lines=").replace("key=1.3 lines=", "key=1.3 supersedes=1.1 lines="), // twice
  ]) {
    const f = await withNote();
    expect((await run(["close", f.path, "1", "--note", "第二"])).code).toBe(0);
    expect((await run(["close", f.path, "1", "--note", "第三"])).code).toBe(0);
    const before = readFileSync(f.path, "utf8");
    const after = edit(before);
    expect(after).not.toBe(before);
    writeFileSync(f.path, after);
    const view = await show(f.path, "1");
    expect(view.closeNotesComplete).toBe(false);
    expect(view.closeNotes.map((note: Record<string, unknown>) => [note.key, "supersedes" in note, "supersededBy" in note]))
      .toEqual([["1.1", false, false], ["1.2", false, false], ["1.3", false, false]]);
    const shown = await run(["show", f.path, "1"]);
    expect(shown.stdout).not.toContain("取代");
    expect(shown.stdout).toContain("关闭复核记录不完整");
  }
});

test("fix wave: a reopened row shows 重开前 before the supersede marks", async () => {
  const f = await withNote();
  expect((await run(["close", f.path, "1", "--note", "更正", "--supersedes", "1.1"])).code).toBe(0);
  expect((await run(["reopen", f.path, "1"])).code).toBe(0);
  const shown = await run(["show", f.path, "1"]);
  expect(shown.code).toBe(0);
  expect(shown.stdout).toMatch(/关闭复核记录 1\.1（\d{4}-\d{2}-\d{2}，L\d+，重开前，已被 1\.2 取代）/);
  expect(shown.stdout).toMatch(/关闭复核记录 1\.2（\d{4}-\d{2}-\d{2}，L\d+，重开前，取代 1\.1）/);
});

test("fix wave: --note-file works with --supersedes", async () => {
  const f = await withNote();
  const noteFile = join(f.dir, "note.txt");
  writeFileSync(noteFile, "文件里的更正\n第二行\n");
  const result = await run(["close", f.path, "1", "--note-file", noteFile, "--supersedes", "1.1"]);
  expect(result.code).toBe(0);
  expect(readFileSync(f.path, "utf8").split("\n")).toContain("<!-- issuemd:close-note:v1 key=1.2 supersedes=1.1 lines=2 -->");
  const view = await show(f.path, "1");
  expect(view.closeNotes.at(-1)).toMatchObject({ key: "1.2", supersedes: "1.1", text: "文件里的更正\n第二行" });
});

test("fix wave: a --dry-run replay of an applied --supersedes is (no changes) without a plan", async () => {
  const f = await withNote();
  expect((await run(["close", f.path, "1", "--note", "更正", "--supersedes", "1.1"])).code).toBe(0);
  const before = sha(f.path);
  const replay = await run(["close", f.path, "1", "--note", "更正", "--supersedes", "1.1", "--dry-run"]);
  expect(replay.code).toBe(0);
  expect(replay.stdout).toBe("(no changes)\n");
  expect(replay.stderr).not.toContain("plan:");
  expect(sha(f.path)).toBe(before);
});
