import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { payloadSha } from "../../src/archive-file.js";
import { run } from "../../src/cli.js";
import { closeNotePointerLine } from "../../src/record-pointer.js";
import type { IssueView, ListedIssue } from "../../src/ledger-read.js";
import { canonical, tempDir } from "../kit.js";
import { ARCHIVE_HEADER, closeNotePointerLabel, serializeArchiveFrame, serializeCloseNote } from "../zh.js";

const root = tempDir("issuemd-r42-range-notes-");
let counter = 0;
function fixture(source = canonical, archive?: string[]) {
  const dir = join(root, String(++counter));
  mkdirSync(dir);
  const path = join(dir, "ledger.md");
  writeFileSync(path, source);
  if (archive) writeFileSync(join(dir, "ledger.archive.md"), archive.join("\n") + "\n");
  return path;
}

const date = "2026-12-03";
const note = (id: string, sequence: number, text: string) => serializeCloseNote(id, date, sequence, [text]);
const append = (...lines: string[]) => canonical.trimEnd() + "\n\n" + lines.join("\n") + "\n";
type View = IssueView & { diagnostics: { errors: { code: string }[]; warnings: { code: string }[] } };
async function show(path: string, id = "7–20"): Promise<View> {
  const result = await run(["show", path, id, "--json"]);
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout);
}

const withNotes = () => fixture(append(...note("20", 1, "twenty"), "", ...note("7", 2, "seven again"), "",
  ...note("9", 1, "nine"), "", ...note("7", 1, "seven"), "", ...note("1", 1, "outside the range")));

test("a clean range row has a complete empty note list", async () => {
  const path = fixture();
  const view = await show(path);
  expect(view.closeNotes).toEqual([]);
  expect(view.closeNotesComplete).toBe(true);
  const text = await run(["show", path, "7–20"]);
  expect(text.stderr).toBe("");
  expect(text.stdout).not.toContain("close reviews incomplete");
});

test("a range lists its notes by owner and sequence, matching each single-id view", async () => {
  const path = withNotes();
  const view = await show(path);
  expect(view.closeNotes.map(({ id, key, text }) => [id, key, text])).toEqual([
    ["7", "7.1", "seven"], ["7", "7.2", "seven again"], ["9", "9.1", "nine"], ["20", "20.1", "twenty"],
  ]);
  expect(view.closeNotesComplete).toBe(true);
  for (const id of ["7", "9", "20"]) {
    expect((await show(path, id)).closeNotes).toEqual(view.closeNotes.filter((entry) => entry.id === id));
  }
});

test("list with body attributes notes on range and expanded entries", async () => {
  const path = withNotes();
  const list = async (...flags: string[]): Promise<ListedIssue[]> => {
    const result = await run(["list", path, "--closed", "--json", "--with-body", ...flags]);
    expect(result.code).toBe(0);
    return JSON.parse(result.stdout).issues;
  };
  const view = await show(path);
  const range = (await list()).find(({ id }) => id === "7–20");
  expect(range?.closeNotes?.map(({ id }) => id)).toEqual(["7", "7", "9", "20"]);
  expect(range?.closeNotes).toEqual(view.closeNotes);
  expect((await list("--expand")).find(({ id }) => id === "9")?.closeNotes).toEqual(view.closeNotes.filter(({ id }) => id === "9"));
});

test("a note-heavy list keeps each row's note and source line", async () => {
  const ids = Array.from({ length: 512 }, (_, index) => String(index + 21));
  const rows = ids.map((id) => `| ${id} | 撤回 | | Issue ${id} | Retired ${id} |`);
  const ledger = canonical.replace("\n## 正文", `\n${rows.join("\n")}\n\n## 正文`).trimEnd();
  const frames = ids.flatMap((id) => [...note(id, 1, `Review for ${id}`), ""]);
  const path = fixture(`${ledger}\n\n${frames.join("\n")}`);
  const result = await run(["list", path, "--closed", "--json", "--with-body"]);
  expect(result.code).toBe(0);
  const { issues } = JSON.parse(result.stdout) as { issues: ListedIssue[] };
  const firstNoteLine = ledger.split("\n").length + 2;
  expect(issues.slice(-ids.length).map(({ id, closeNotes, closeNotesComplete }) => ({ id, closeNotes, closeNotesComplete })))
    .toEqual(ids.map((id, index) => ({
      id,
      closeNotes: [{ id, key: `${id}.1`, date, text: `Review for ${id}`, line: firstNoteLine + 7 * index, archived: false }],
      closeNotesComplete: true,
    })));
});

test("a broken note makes its owner and the range incomplete with W273", async () => {
  const frame = note("9", 1, "body").slice(0, -1);
  const path = fixture(append(...frame));
  const view = await show(path);
  expect(view.closeNotesComplete).toBe(false);
  expect(view.diagnostics.warnings.map(({ code }) => code)).toContain("W273");
  expect((await show(path, "9")).closeNotesComplete).toBe(false);
  expect((await show(path, "7")).closeNotesComplete).toBe(true);
});

test("a range loads an interior owner's moved note", async () => {
  const payload = note("9", 1, "archived review");
  const source = append(closeNotePointerLabel("9", 1), closeNotePointerLine("9.1", payloadSha(payload).slice(0, 16)));
  const frame = serializeArchiveFrame({ kind: "close-note", key: "9.1", date, payload });
  const path = fixture(source, [...ARCHIVE_HEADER("ledger.md"), "", ...frame]);
  const view = await show(path);
  // The diagnostics name why, should a platform read the archive differently (round 74: failed once on Windows).
  expect(view.closeNotesComplete, JSON.stringify(view.diagnostics)).toBe(true);
  expect(view.closeNotes).toEqual([expect.objectContaining({ id: "9", key: "9.1", text: "archived review", archived: true })]);
});

test("an absent archive makes the range incomplete with W294", async () => {
  const path = fixture(append(closeNotePointerLabel("9", 1), closeNotePointerLine("9.1", "0123456789abcdef")));
  const view = await show(path);
  expect(view.closeNotesComplete).toBe(false);
  expect(view.diagnostics.warnings.map(({ code }) => code)).toContain("W294");
});

test("show reports a broken moved note only for a selection that reaches its pointer", async () => {
  const payload = note("9", 1, "orphaned review");
  const source = append(...note("7", 1, "inline review"), "", closeNotePointerLabel("9", 1),
    closeNotePointerLine("9.1", "0123456789abcdef"));
  const frame = serializeArchiveFrame({ kind: "close-note", key: "9.1", date, payload });
  const path = fixture(source, [...ARCHIVE_HEADER("ledger.md"), "", ...frame]);
  const inline = await show(path, "7");
  expect(inline.closeNotesComplete).toBe(true);
  expect(inline.closeNotes.map(({ id, text }) => [id, text])).toEqual([["7", "inline review"]]);
  const inlineWarnings = inline.diagnostics.warnings.map(({ code }) => code);
  expect(inlineWarnings).not.toContain("W278");
  expect(inlineWarnings).not.toContain("W279");
  const moved = await show(path, "9");
  expect(moved.closeNotesComplete).toBe(false);
  expect(moved.diagnostics.warnings.map(({ code }) => code)).toContain("W278");
  expect(moved.diagnostics.warnings.map(({ code }) => code)).not.toContain("W279");
  expect((await run(["check", path])).stdout).toContain("W279");
});

test("a matching archive frame with an unreadable note payload reports W278", async () => {
  const payload = ["not a close note frame"];
  const source = append(closeNotePointerLabel("9", 1), closeNotePointerLine("9.1", payloadSha(payload).slice(0, 16)));
  const frame = serializeArchiveFrame({ kind: "close-note", key: "9.1", date, payload });
  const view = await show(fixture(source, [...ARCHIVE_HEADER("ledger.md"), "", ...frame]));
  expect(view.closeNotesComplete).toBe(false);
  expect(view.diagnostics.warnings.map(({ code }) => code)).toContain("W278");
});

test("overlap with another row makes the range incomplete with E103", async () => {
  const path = fixture(canonical.replace("| 6 | 并入", "| 19–25 | 撤回 | | 重叠 | 重叠 |\n| 6 | 并入"));
  const view = await show(path);
  expect(view.closeNotesComplete).toBe(false);
  expect(view.diagnostics.errors.map(({ code }) => code)).toContain("E103");
  expect((await show(path, "7")).closeNotesComplete).toBe(true);
});

test("a range of 500 million ids is complete with no per-id work", async () => {
  const id = "7–500000000";
  const view = await show(fixture(canonical.replace("7–20", id)), id);
  expect(view.closeNotesComplete).toBe(true);
  expect(view.closeNotes).toEqual([]);
});

test("show still refuses a comma selector", async () => {
  const path = fixture(canonical.replace("7–20", "7, 9, 20"));
  expect((await run(["show", path, "7, 9, 20", "--json"])).code).toBe(2);
});
