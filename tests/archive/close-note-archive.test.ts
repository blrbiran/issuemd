import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { FRAME_KINDS, parseArchive, payloadSha } from "../../src/archive-file.js";
import { inventoryCloseNotes } from "../../src/close-notes.js";
import { closeNotesPreserved } from "../../src/close-note-protection.js";
import { parseLedger } from "../../src/ledger.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";
import { legacyNotesMoved } from "../legacy-archive.js";
import { ARCHIVE_HEADER, closeNotePointerLabel, serializeArchiveFrame, serializeCloseNote } from "../zh.js";

// Round 40 C Task 4 (spec §4, §11 S1/S2; dogfood #235): older close-note
// frames move into `<stem>.archive.md`, a pointer block stays in 附录, and
// every reader sees the same notes as before; W283 names a skipped key.

const root = tempDir("issuemd-round40-close-note-archive-");
afterEach(() => {
  delete process.env.ISSUEMD_TEST_HOOKS;
});
let seq = 0;
const fresh = (text = canonical) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const read = (path: string) => readFileSync(path, "utf8");
const showJson = async (path: string, id: string) => JSON.parse((await run(["show", path, id, "--json"])).stdout);
const checkJson = async (path: string, ...extra: string[]) => JSON.parse((await run(["check", path, "--json", ...extra])).stdout);
const codes = (report: { diagnostics: { warnings: { code: string }[] } }) => report.diagnostics.warnings.map(({ code }) => code);
/** `show` text with the line numbers taken out: they move when frames leave 附录. */
const withoutLines = (text: string) => text.replace(/^L\d+-\d+$/m, "L…").replace(/, L\d+/g, ", L…");

/** #1 (closed) gets notes 1.1, 1.2 (supersedes 1.1) and 1.3; #5 gets 5.1 and 5.2. */
const withNotes = async () => {
  const f = fresh();
  for (const args of [
    ["1", "--note", "原结论：见 #3"],
    ["1", "--note", "更正：原结论有误", "--supersedes", "1.1"],
    ["1", "--note", "复核：12/12"],
    ["5", "--note", "五号第一条"],
    ["5", "--note", "五号第二条"],
  ]) {
    const result = await run(["close", f.path, ...args]);
    expect({ code: result.code, stderr: result.code === 0 ? "" : result.stderr }).toEqual({ code: 0, stderr: "" });
  }
  return f;
};
const frameOf = (text: string, key: string) => {
  const lines = text.split("\n");
  const marker = lines.findIndex((line) => line.startsWith(`<!-- issuemd:close-note:v1 key=${key} `));
  const end = lines.findIndex((line, index) => index > marker && line === "<!-- issuemd:close-note:end -->");
  return lines.slice(marker - 1, end + 1);
};
const moveOne = (path: string) => legacyNotesMoved(path, "1", 1);

test("the legacy form: 附录 keeps 1.3 and a pointer block; the frames are verbatim, supersedes included", async () => {
  const f = await withNotes();
  const original = read(f.path);
  const frames = { "1.1": frameOf(original, "1.1"), "1.2": frameOf(original, "1.2") };
  expect(frames["1.2"][1]).toContain("supersedes=1.1");
  expect(moveOne(f.path)).toEqual(["1.1", "1.2"]);
  const text = read(f.path);
  const lines = text.split("\n");
  expect(frameOf(text, "1.3")).toEqual(frameOf(original, "1.3"));
  expect(frameOf(text, "5.1")).toEqual(frameOf(original, "5.1"));
  const label = lines.indexOf("**外移记录**：2 条关闭复核记录已外移到归档文件（逐字保留；issuemd show FILE 1 可读）");
  expect(label).toBeGreaterThan(0);
  expect(lines[label + 1]).toBe(`<!-- issuemd:archived kind=close-note key=1.1 sha256=${payloadSha(frames["1.1"]).slice(0, 16)} -->`);
  expect(lines[label + 2]).toBe(`<!-- issuemd:archived kind=close-note key=1.2 sha256=${payloadSha(frames["1.2"]).slice(0, 16)} -->`);
  const archive = parseArchive(readFileSync(f.archive));
  expect(archive.problems).toEqual([]);
  expect(archive.frames.map(({ payload }) => payload)).toEqual([frames["1.1"], frames["1.2"]]);
  expect(archive.frames[0]!.heading).toBe("### #1.1 外移的关闭复核记录（issuemd 外置，勿手改）");
  const report = await checkJson(f.path);
  expect(report.diagnostics.errors).toEqual([]);
  expect(codes(report).filter((code) => ["W273", "W277", "W278", "W279", "W283"].includes(code))).toEqual([]);
});

test.skipIf(!archiveWrites)("show reads the moved notes back: text and --json closeNotes are the same as before", async () => {
  const f = await withNotes();
  const textBefore = (await run(["show", f.path, "1"])).stdout;
  const jsonBefore = (await showJson(f.path, "1")).closeNotes;
  moveOne(f.path);
  const textAfter = (await run(["show", f.path, "1"])).stdout;
  const jsonAfter = await showJson(f.path, "1");
  expect(withoutLines(textAfter)).toBe(withoutLines(textBefore));
  expect(textAfter).toContain("关闭复核记录 1.1 (");
  expect(textAfter).toContain("superseded by 1.2");
  expect(jsonAfter.closeNotesComplete).toBe(true);
  expect(jsonAfter.closeNotes.map((note: { archived: boolean }) => note.archived)).toEqual([true, true, false]);
  const strip = (notes: Record<string, unknown>[]) => notes.map(({ line: _line, archived: _archived, ...rest }) => rest);
  expect(strip(jsonAfter.closeNotes)).toEqual(strip(jsonBefore));
  // An archived note's line is its pointer marker line in the ledger.
  const lines = read(f.path).split("\n");
  expect(lines[jsonAfter.closeNotes[0].line - 1]).toStartWith("<!-- issuemd:archived kind=close-note key=1.1 ");
});

test.skipIf(!archiveWrites)("a reopened issue keeps beforeReopen on archived notes", async () => {
  const f = await withNotes();
  moveOne(f.path);
  const reopened = await run(["reopen", f.path, "1"]);
  expect(reopened.code).toBe(0);
  const view = await showJson(f.path, "1");
  expect(view.closeNotes.map((note: { key: string; beforeReopen?: boolean; archived: boolean }) => [note.key, note.beforeReopen, note.archived]))
    .toEqual([["1.1", true, true], ["1.2", true, true], ["1.3", true, false]]);
  expect((await run(["show", f.path, "1"])).stdout).toContain("before reopen, superseded by 1.2");
});

test.skipIf(!archiveWrites)("note keys stay reserved: a new note after the move is 1.4", async () => {
  const f = await withNotes();
  moveOne(f.path);
  const added = await run(["close", f.path, "1", "--note", "第四条"]);
  expect(added.code).toBe(0);
  expect(added.stderr).toContain("note: 1.4");
  const keys = (await showJson(f.path, "1")).closeNotes.map((note: { key: string }) => note.key);
  expect(keys).toEqual(["1.1", "1.2", "1.3", "1.4"]);
  // --supersedes may name an archived note that nothing supersedes yet… 1.1 is taken by 1.2.
  const taken = await run(["close", f.path, "1", "--note", "再更正", "--supersedes", "1.1"]);
  expect(taken.code).toBe(2);
  expect(taken.stderr).toContain("already superseded by 1.2");
});

test.skipIf(!archiveWrites)("a second run extends the id's pointer block", async () => {
  const f = await withNotes();
  moveOne(f.path);
  expect((await run(["close", f.path, "1", "--note", "第四条"])).code).toBe(0);
  moveOne(f.path);
  const lines = read(f.path).split("\n");
  const label = lines.indexOf("**外移记录**：3 条关闭复核记录已外移到归档文件（逐字保留；issuemd show FILE 1 可读）");
  expect(label).toBeGreaterThan(0);
  expect(lines.slice(label + 1, label + 4).map((line) => /key=(\S+)/.exec(line)?.[1])).toEqual(["1.1", "1.2", "1.3"]);
  expect(lines.filter((line) => line.startsWith("**外移记录**"))).toHaveLength(1);
  expect((await showJson(f.path, "1")).closeNotes.map((note: { key: string; archived: boolean }) => `${note.key}:${note.archived}`))
    .toEqual(["1.1:true", "1.2:true", "1.3:true", "1.4:false"]);
  expect((await run(["check", f.path])).code).toBe(0);
});

test.skipIf(!archiveWrites)("the archive file deleted: W294, and show says the notes are incomplete", async () => {
  const f = await withNotes();
  moveOne(f.path);
  unlinkSync(f.archive);
  const report = await checkJson(f.path);
  const away = report.diagnostics.warnings.filter((warning: { code: string }) => warning.code === "W294");
  expect(away).toMatchObject([{ ids: ["1"], message: expect.stringContaining("2 archive pointer(s)/marker(s) (#1) lead into") }]);
  const view = await showJson(f.path, "1");
  expect(view.closeNotesComplete).toBe(false);
  expect(view.closeNotes.map((note: { key: string }) => note.key)).toEqual(["1.3"]);
  expect((await run(["show", f.path, "1"])).stdout).toContain("close reviews incomplete");
  // A write that relies on the archive refuses rather than starting a new one.
  if (!archiveWrites) return;
  const again = await run(["compact", f.path, "--closed-records", "--ids", "1", "--dry-run"]);
  expect(again.code).toBe(3);
  expect(again.stderr).toContain("is not beside the ledger (W294)");
});

test("W283: a hand-deleted middle frame leaves a key gap", async () => {
  const f = await withNotes();
  const text = read(f.path);
  const gone = frameOf(text, "1.2").join("\n") + "\n";
  writeFileSync(f.path, text.replace(gone, ""));
  const report = await checkJson(f.path);
  const w283 = report.diagnostics.warnings.filter((warning: { code: string }) => warning.code === "W283");
  expect(w283.map((warning: { id: string; message: string }) => [warning.id, warning.message])).toEqual([["1", "#1 close note keys skip 1.2"]]);
  // Advisory: neither check nor --strict fails on it alone.
  expect((await run(["check", f.path])).code).toBe(0);
  expect((await run(["check", f.path, "--strict"])).code).toBe(0);
  // The latest frame deleted is no gap (spec §11: only middle gaps).
  const g = await withNotes();
  const latest = read(g.path);
  writeFileSync(g.path, latest.replace(frameOf(latest, "1.3").join("\n") + "\n", ""));
  expect(codes(await checkJson(g.path))).not.toContain("W283");
});

test.skipIf(!archiveWrites)("W283 counts archived keys: no gap after a move", async () => {
  const f = await withNotes();
  moveOne(f.path);
  expect(codes(await checkJson(f.path))).not.toContain("W283");
});

test.skipIf(!archiveWrites)("W279: a moved close-note frame whose pointer is gone", async () => {
  const f = await withNotes();
  moveOne(f.path);
  const text = read(f.path);
  const stripped = text.split("\n").filter((line) => !line.startsWith("<!-- issuemd:archived kind=close-note key=1.1 ")).join("\n");
  writeFileSync(f.path, stripped);
  const report = await checkJson(f.path);
  expect(codes(report)).toContain("W279");
  expect(report.archive.orphanFrames.map((frame: { kind: string; key: string }) => `${frame.kind} ${frame.key}`)).toEqual(["close-note 1.1"]);
});

test("the write gate refuses a candidate that drops a close-note pointer", () => {
  const ledger = (text: string) => parseLedger(text);
  const frame = [
    "### 关闭复核记录 #1（2026-12-01）", "<!-- issuemd:close-note:v1 key=1.1 lines=1 -->", "~~~", "旧", "~~~", "<!-- issuemd:close-note:end -->",
  ];
  const latest = [
    "### 关闭复核记录 #1（2026-12-02）", "<!-- issuemd:close-note:v1 key=1.2 lines=1 -->", "~~~", "新", "~~~", "<!-- issuemd:close-note:end -->",
  ];
  const head = canonical.slice(0, canonical.indexOf("## 附录"));
  const pointer = (sha16: string) => ["**外移记录**：1 条关闭复核记录已外移到归档文件（逐字保留；issuemd show FILE 1 可读）", `<!-- issuemd:archived kind=close-note key=1.1 sha256=${sha16} -->`];
  const doc = (body: string[]) => `${head}## 附录\n\n${body.join("\n")}\n`;
  const inLedger = ledger(doc([...frame, "", ...latest]));
  const moved = ledger(doc([...pointer(payloadSha(frame).slice(0, 16)), "", ...latest]));
  const wrong = ledger(doc([...pointer("0".repeat(16)), "", ...latest]));
  const dropped = ledger(doc(latest));
  expect(closeNotesPreserved(inLedger, moved)).toBe(true);
  expect(closeNotesPreserved(inLedger, wrong)).toBe(false);
  expect(closeNotesPreserved(moved, dropped)).toBe(false);
  expect(closeNotesPreserved(moved, moved)).toBe(true);
  // The pointer reserves its key: inventory knows 1.1 without the archive.
  const inventory = inventoryCloseNotes(moved);
  expect(inventory.pointers.map((pointer) => pointer.key)).toEqual(["1.1"]);
  expect(inventory.reservedIds).toContain("1");
});

test("refusals that pointed at each other name compact --closed-records", async () => {
  const f = await withNotes();
  const title = /^### (关闭复核记录 #1（\d{4}-\d{2}-\d{2}）)$/m.exec(read(f.path))![1]!;
  const appendix = await run(["compact", f.path, "--section", "附录", "--dry-run"]);
  expect(appendix.code).toBe(2);
  expect(appendix.stderr).toContain("--closed-records --dry-run");
  const sectionAppendix = await run(["section", f.path, "附录", "--to-archive", "--dry-run"]);
  expect(sectionAppendix.stderr).toContain("--closed-records --dry-run");
  const frame = await run(["compact", f.path, "--section", `### ${title}`, "--dry-run"]);
  expect(frame.code).toBe(2);
  expect(frame.stderr).toContain("--closed-records --dry-run");
  expect(frame.stderr).not.toContain("--occurrence N");
  const sectionFrame = await run(["section", f.path, `### ${title}`, "--to-archive", "--occurrence", "1", "--dry-run"]);
  expect(sectionFrame.code).toBe(2);
  expect(sectionFrame.stderr).toContain("--closed-records --dry-run");
});

test.skipIf(!archiveWrites)("size counts appendix frames and moved notes by kind", async () => {
  const f = await withNotes();
  moveOne(f.path);
  const { size } = await checkJson(f.path);
  expect(size.archivedOut.closeNote).toBe(2);
  expect(size.appendixFrames.closeNote.frames).toBe(3);
  expect(size.appendixFrames.closeNote.bytes).toBeGreaterThan(0);
  expect(size.archiveFile.byKind["close-note"].frames).toBe(2);
});

test.skipIf(!archiveWrites)("an archive frame of a kind this version does not know is W277, kept as is", async () => {
  expect(FRAME_KINDS).toContain("close-note");
  const f = await withNotes();
  moveOne(f.path);
  const future = serializeArchiveFrame({ kind: "body", key: "1", date: "2026-12-03", payload: ["未来的帧"] })
    .map((line) => line.replace("kind=body", "kind=future-kind"));
  writeFileSync(f.archive, read(f.archive) + "\n" + future.join("\n") + "\n");
  const archive = parseArchive(readFileSync(f.archive));
  expect(archive.frames.some((frame) => frame.kind === "future-kind")).toBe(true);
  expect(archive.problems.map((problem) => problem.message).join("\n")).toContain("kind=future-kind");
  const report = await checkJson(f.path);
  expect(report.diagnostics.warnings.some((warning: { code: string; message: string }) => warning.code === "W277" && warning.message.includes("future-kind"))).toBe(true);
  expect(report.archive.orphanFrames).toEqual([]);
  expect(report.archive.unclaimedFrames).toEqual([]);
  // Reads still work.
  expect((await showJson(f.path, "1")).closeNotesComplete).toBe(true);
});

test.skipIf(!archiveWrites)("find searches moved notes under their owner id", async () => {
  const f = await withNotes();
  moveOne(f.path);
  const found = JSON.parse((await run(["find", f.path, "原结论有误", "--json"])).stdout);
  const hits = (found.matches ?? found.hits ?? found) as { id: string; kind?: string; where: string }[];
  expect(hits.map(({ id, kind, where }) => [id, kind, where])).toEqual([["1", "close-note", "archive-file"]]);
});

test.skipIf(!archiveWrites)("a pointer block without its label line is W278 and is not read back", async () => {
  const f = await withNotes();
  moveOne(f.path);
  writeFileSync(f.path, read(f.path).split("\n").filter((line) => !line.startsWith("**外移记录**")).join("\n"));
  const report = await checkJson(f.path);
  expect(report.diagnostics.warnings.some((warning: { code: string; message: string }) => warning.code === "W278" && warning.message.includes("no **外移记录** line"))).toBe(true);
  expect((await showJson(f.path, "1")).closeNotesComplete).toBe(false);
  if (!archiveWrites) return;
  const refused = await run(["compact", f.path, "--closed-records", "--ids", "1", "--dry-run"]);
  expect(refused.code).toBe(3);
});

// ---- review fixes (round 40 C Task 4 review) ----

test.skipIf(!archiveWrites)("--supersedes refuses while a moved note cannot be read; check reports a second correction (W273)", async () => {
  const f = await withNotes();
  moveOne(f.path);
  const away = `${f.archive}.away`;
  renameSync(f.archive, away);
  const before = sha(f.path);
  const refused = await run(["close", f.path, "1", "--note", "d", "--supersedes", "1.1"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("cannot be read from the archive file");
  expect(refused.stderr).toContain("'issuemd check' says which");
  expect(sha(f.path)).toBe(before);
  renameSync(away, f.archive);
  // The archive back, the same request is an ordinary refusal: 1.1 is taken by 1.2.
  const taken = await run(["close", f.path, "1", "--note", "d", "--supersedes", "1.1"]);
  expect(taken.code).toBe(2);
  expect(taken.stderr).toContain("already superseded by 1.2");
  // What an older build (or the pre-fix one) could write: 1.4 superseding moved 1.1.
  const text = read(f.path);
  const last = frameOf(text, "1.3").join("\n");
  const date = /（(\d{4}-\d{2}-\d{2})）/.exec(last)![1]!;
  writeFileSync(f.path, text.replace(last, `${last}\n\n${serializeCloseNote("1", date, 4, ["d"], "1.1").join("\n")}`));
  const report = await checkJson(f.path);
  const w273 = report.diagnostics.warnings.filter((warning: { code: string }) => warning.code === "W273");
  expect(w273.some((warning: { message: string }) => warning.message.includes("superseded by more than one note (1.2, 1.4)"))).toBe(true);
  expect((await run(["check", f.path])).code).toBe(0);
  expect((await run(["check", f.path, "--strict"])).code).toBe(3);
  const shown = await showJson(f.path, "1");
  expect(shown.closeNotesComplete).toBe(false);
  expect(shown.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W273")).toEqual(w273);
});

test("the write gate also keeps each moved note's label line", () => {
  const frame = [
    "### 关闭复核记录 #1（2026-12-01）", "<!-- issuemd:close-note:v1 key=1.1 lines=1 -->", "~~~", "旧", "~~~", "<!-- issuemd:close-note:end -->",
  ];
  const latest = [
    "### 关闭复核记录 #1（2026-12-02）", "<!-- issuemd:close-note:v1 key=1.2 lines=1 -->", "~~~", "新", "~~~", "<!-- issuemd:close-note:end -->",
  ];
  const head = canonical.slice(0, canonical.indexOf("## 附录"));
  const marker = `<!-- issuemd:archived kind=close-note key=1.1 sha256=${payloadSha(frame).slice(0, 16)} -->`;
  const doc = (body: string[]) => parseLedger(`${head}## 附录\n\n${body.join("\n")}\n`);
  const moved = doc([closeNotePointerLabel("1", 1), marker, "", ...latest]);
  expect(closeNotesPreserved(moved, doc([marker, "", ...latest]))).toBe(false);
  expect(closeNotesPreserved(moved, doc(["**外移记录**：改过的说明", marker, "", ...latest]))).toBe(false);
  expect(closeNotesPreserved(moved, doc(["", marker, "", ...latest]))).toBe(false);
  expect(closeNotesPreserved(moved, doc([closeNotePointerLabel("1", 1), marker, "", ...latest, "", "附加段落"]))).toBe(true);
});

test("new steps over an id reserved only by moved close-note frames", async () => {
  const f = fresh();
  const note = serializeCloseNote("21", "2026-12-01", 1, ["只在归档里"]);
  writeFileSync(f.archive, [...ARCHIVE_HEADER("x.md"), "", ...serializeArchiveFrame({ kind: "close-note", key: "21.1", date: "2026-12-01", payload: note })].join("\n") + "\n");
  expect(read(f.path)).not.toContain("issuemd:close-note");
  const added = await run(["new", f.path, "--title", "下一条"]);
  expect(added.code).toBe(0);
  expect(read(f.path)).toContain("| 22 | 未决 |");
  expect(read(f.path)).not.toContain("| 21 |");
});
