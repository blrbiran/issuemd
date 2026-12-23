// Closed records across the rest of an issue's life (dogfood #406, #408,
// #410, #411, #414, #412): readers that judge a closed row's attachments see
// what the record holds, and check advises the merge exactly when the merge
// itself would succeed.
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { __resetTestParseCounts, __testParseCounts } from "../../src/io.js";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, tempDir, writerInDirs } from "../kit.js";

const clean = readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8");
const fixture = writerInDirs(tempDir("issuemd-record-life-"), "l.md", clean);
const json = async (...argv: string[]) => { const r = await run([...argv, "--json"]); return { code: r.code, stderr: r.stderr, ...JSON.parse(r.stdout || "{}") }; };
const archiveOf = (file: string) => file.replace(/\.md$/u, ".archive.md");
const read = (file: string) => readFileSync(file, "utf8");

async function apply(...argv: string[]) {
  const preview = await json(...argv, "--dry-run");
  expect(preview.code).toBe(0);
  const applied = await json(...argv, ...(preview.plan ? ["--if-plan", preview.plan] : ["--if-unchanged", preview.ifUnchanged]));
  expect(applied.code).toBe(0);
  return applied;
}

test.skipIf(!archiveWrites)("#406: a record that holds the criteria items is not reported as unrecorded, and sync proposes nothing", async () => {
  const file = fixture();
  expect((await run(["close", file, "2", "--status", "已修", "--criteria", "1. 甲；2. 乙", "--drop-body"])).code).toBe(0);
  expect(read(file)).toContain("kind=record key=2 ");
  const report = await json("check", file);
  expect(report.diagnostics.warnings.filter((d: any) => d.code === "W274")).toEqual([]);
  const sync = await run(["sync", file, "--criteria-items", "--dry-run"]);
  expect(sync.code).toBe(0);
  expect(sync.stdout).toContain("(no changes)");
  expect((await json("show", file, "2")).criteriaItems).toEqual(["甲", "乙"]);
});

test.skipIf(!archiveWrites)("#406: --drop-record drops items kept in a record, and the cell is unrecorded again", async () => {
  const file = fixture();
  expect((await run(["close", file, "2", "--status", "已修", "--criteria", "1. 甲；2. 乙"])).code).toBe(0);
  const preview = await json("sync", file, "--criteria-items", "--drop-record", "2", "--dry-run");
  expect(preview.code).toBe(0);
  expect((await run(["sync", file, "--criteria-items", "--drop-record", "2", "--confirm", "--if-unchanged", preview.ifUnchanged])).code).toBe(0);
  expect(read(file)).toContain("kind=record key=2 ");
  expect(read(file).split("## 附录")[1]).not.toContain("kind=criteria");
  const w274 = (await json("check", file)).diagnostics.warnings.filter((d: any) => d.code === "W274");
  expect(w274.map((d: any) => d.message).join()).toContain("#2");
  expect((await json("check", file)).diagnostics.warnings.filter((d: any) => d.code === "W278")).toEqual([]);
});

test.skipIf(!archiveWrites)("#406: a record without items still gets W274, and sync files the items into the record, not 附录", async () => {
  const file = fixture();
  // Legacy close (no record), drop its items record, then migrate: a record with no criteria member.
  process.env.ISSUEMD_TEST_CLOSED_RECORDS = "off";
  try {
    expect((await run(["close", file, "2", "--status", "已修", "--criteria", "1. 甲；2. 乙"])).code).toBe(0);
  } finally { delete process.env.ISSUEMD_TEST_CLOSED_RECORDS; }
  const drop = await json("sync", file, "--criteria-items", "--drop-record", "2", "--dry-run");
  if (drop.code === 0) {
    expect((await run(["sync", file, "--criteria-items", "--drop-record", "2", "--confirm", "--if-unchanged", drop.ifUnchanged])).code).toBe(0);
  }
  await apply("compact", file, "--closed-records");
  expect(read(file)).toContain("kind=record key=2 ");
  const w274 = (await json("check", file)).diagnostics.warnings.filter((d: any) => d.code === "W274");
  expect(w274).toHaveLength(1);
  expect(w274[0].message).toContain("#2");
  const preview = await json("sync", file, "--criteria-items", "--dry-run");
  expect(preview.code).toBe(0);
  expect(preview.receipt ?? "").toContain("1 closed row");
  const applied = await run(["sync", file, "--criteria-items", "--confirm", "--if-unchanged", preview.ifUnchanged]);
  expect(applied.code).toBe(0);
  const after = read(file);
  expect(after.split("## 附录")[1]).not.toContain("关闭判据记录");
  expect(after).toContain("kind=record key=2 ");
  const check = await json("check", file, "--strict");
  expect(check.diagnostics.warnings.filter((d: any) => d.code === "W274" || d.code === "W278")).toEqual([]);
  expect((await json("show", file, "2")).criteriaItems).toEqual(["甲", "乙"]);
});

test.skipIf(!archiveWrites)("#408: expunge exports the record frame with the member frames", async () => {
  const file = fixture();
  expect((await run(["close", file, "2", "--status", "已修", "--criteria-from-body"])).code).toBe(0);
  const out = join(dirname(file), "exp.md");
  await apply("expunge", file, "2", "--to", out);
  const exported = read(out);
  expect(exported).toContain("kind=record key=2 ");
  expect(exported).toContain("kind=body key=2 ");
  const again = await json("expunge", file, "2", "--to", out, "--dry-run");
  expect([0, 1, 2]).toContain(again.code);
  expect((await json("check", file)).archive?.orphanFrames ?? []).toEqual([]);
});

/** A recorded #2 with close note 2.1, as the default close writes it. */
async function recordedWithNote() {
  const file = fixture();
  const note = join(dirname(file), "n1.md");
  writeFileSync(note, "first\n");
  expect((await run(["close", file, "2", "--status", "已修", "--criteria-from-body", "--note-file", note])).code).toBe(0);
  expect(read(file)).toContain("kind=record key=2 ");
  return file;
}

/** What an older issuemd appends: an inline close note at the end of the file (after 附录's existing content). */
function olderWriterNoteAtEnd(file: string, key: string, text: string) {
  const block = ["", "### 关闭复核记录 #2（2026-12-18）", `<!-- issuemd:close-note:v1 key=${key} lines=1 -->`, "~~~", text, "~~~", "<!-- issuemd:close-note:end -->", ""];
  writeFileSync(file, read(file).replace(/\n*$/u, "\n") + block.join("\n"));
}

for (const key of ["2.1", "2.2"]) {
  test.skipIf(!archiveWrites)(`#410: an older writer's note after 附录's content (${key}) merges`, async () => {
    const file = await recordedWithNote();
    expect(read(file).split("## 附录")[1]).toContain("复核记录");
    olderWriterNoteAtEnd(file, key, "second");
    const shown = await json("show", file, "2");
    if (key === "2.2") {
      expect(shown.closeNotes.map((n: any) => n.key)).toEqual(["2.1", "2.2"]);
      expect(shown.stderr).not.toContain("not shown");
    }
    const preview = await json("compact", file, "--closed-records", "--dry-run");
    expect(preview.skipped ?? []).toEqual([]);
    await apply("compact", file, "--closed-records", "--ids", "2");
    expect((await json("check", file, "--strict")).ok).toBe(true);
    const notes = (await json("show", file, "2")).closeNotes;
    expect(notes.map((n: any) => n.key)).toEqual(["2.1", "2.2"]);
    expect((await run(["compact", file, "--closed-records", "--dry-run"])).stdout).toContain("(no changes)");
  });
}

test.skipIf(!archiveWrites)("#410: a merge that would change a non-blank line outside the frames is still refused", async () => {
  // The proof keeps its strength: only blank runs at a removed frame's edge are set aside.
  const { closeNoteMoveProblem } = await import("../../src/compaction.js");
  const before = ["## 附录", "", "text", "", "### x", "<!-- issuemd:close-note:v1 key=2.1 lines=1 -->", "~~~", "a", "~~~", "<!-- issuemd:close-note:end -->", ""];
  const after = ["## 附录", "", "other", ""];
  expect(closeNoteMoveProblem(before, after, [])).toBeDefined();
});

function duplicatePointer(file: string, sha16?: string) {
  const text = read(file);
  const record = /kind=record key=2 sha256=([0-9a-f]{16})/u.exec(text)![1]!;
  const archive = read(archiveOf(file));
  const body = /<!-- issuemd:archive kind=body key=2 [^>]*sha256=([0-9a-f]{16})/u.exec(archive)?.[1] ??
    /kind=body key=2 sha256=([0-9a-f]{16})/u.exec(archive)![1]!;
  void record;
  const line = `<!-- issuemd:archived kind=body key=2 sha256=${sha16 ?? body} -->`;
  writeFileSync(file, text.replace("## 附录\n", `## 附录\n\n${line}\n`));
  return line;
}

test.skipIf(!archiveWrites)("#411: a pointer that duplicates a record member exactly merges away (Q4)", async () => {
  const file = await recordedWithNote();
  duplicatePointer(file);
  const w = (await json("check", file)).diagnostics.warnings.filter((d: any) => d.code === "W278" && d.id === "2");
  expect(w.some((d: any) => d.message.includes("--closed-records"))).toBe(true);
  await apply("compact", file, "--closed-records", "--ids", "2");
  expect((await json("check", file, "--strict")).ok).toBe(true);
  expect(read(file).split("## 附录")[1]).not.toContain("kind=body key=2");
});

test.skipIf(!archiveWrites)("#411: a same-kind pointer with another sha is not sent to a merge that must skip", async () => {
  const file = await recordedWithNote();
  duplicatePointer(file, "0123456789abcdef");
  const w = (await json("check", file)).diagnostics.warnings.filter((d: any) => d.code === "W278" && d.id === "2");
  expect(w.length).toBeGreaterThan(0);
  expect(w.every((d: any) => !d.message.includes("--closed-records --ids"))).toBe(true);
  expect(w.some((d: any) => /body pointers/u.test(d.message) && /L\d+ sha256 0123456789abcdef/u.test(d.message))).toBe(true);
  const refused = await run(["close", file, "2", "--note", "x", "--dry-run"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).not.toContain("--closed-records --ids");
});

test.skipIf(!archiveWrites)("#414: with the record frame gone, check names the unreadable record, not a merge", async () => {
  const file = await recordedWithNote();
  olderWriterNoteAtEnd(file, "2.2", "second");
  const archive = read(archiveOf(file));
  const cut = archive.replace(/### #2 关闭记录[^\n]*\n<!-- issuemd:archive:v1 kind=record key=2 [\s\S]*?<!-- issuemd:archive:end -->\n\n?/gu, "");
  expect(cut).not.toBe(archive);
  writeFileSync(archiveOf(file), cut);
  const w = (await json("check", file)).diagnostics.warnings.filter((d: any) => d.code === "W278" && d.id === "2");
  expect(w.length).toBeGreaterThan(0);
  expect(w.every((d: any) => !d.message.includes("--closed-records"))).toBe(true);
});

test.skipIf(!archiveWrites)("record expansion preserves snapshots, physical ledger lines and archive coordinates", async () => {
  const file = fixture();
  writeFileSync(file, read(file).replace("**根因**：宽度写死", "**现象**：第二处\n**根因**：宽度写死"));
  expect((await run(["close", file, "2", "--criteria-from-body", "--status", "已修", "--note", "recorded"])).code).toBe(0);
  expect((await run(["close", file, "3", "--criteria-from-body", "--status", "已修", "--keep-body", "--note", "kept"])).code).toBe(0);
  const [beforeAppendix, appendix] = read(file).split("## 附录\n");
  const physical = beforeAppendix!.replace("## 已关闭\n", `## 附录\n${appendix!.trimEnd()}\n\n## 已关闭\n`);
  const raw = Buffer.from("\uFEFF" + physical.replaceAll("\n", "\r\n"));
  writeFileSync(file, raw);
  const snapshot = createHash("sha256").update(raw).digest("hex").slice(0, 16);
  const lineOf = (text: string, prefix: string) => {
    const index = text.split("\n").findIndex((line) => line.startsWith(prefix));
    expect(index).toBeGreaterThanOrEqual(0);
    return index + 1;
  };
  const archive = read(archiveOf(file));
  const row = lineOf(physical, "| 2 |");
  const archivedCriteria = lineOf(archive, "**验收判据**：重启");
  const keptCriteria = lineOf(physical, "**验收判据**：含 3 个");
  const shown = await json("show", file, "2");
  expect(shown).toMatchObject({ snapshot, line: row, end: row, closeNotesComplete: true });
  expect(shown.closeNotes[0]).toMatchObject({ text: "recorded", archived: true, recordPointerLine: row });
  expect(shown.closeNotes[0].line).toBeUndefined();
  expect(shown.criteriaBlocks[0]).toMatchObject({ archiveFile: "l.archive.md", payloadLine: archivedCriteria });
  expect(shown.criteriaBlocks[0].line).toBeUndefined();

  const listed = await json("list", file, "--closed", "--with-body", "--fields", "criteriaBlocks");
  expect(listed.snapshot).toBe(snapshot);
  expect(listed.issues.find((issue: any) => issue.id === "2").criteriaBlocks).toEqual(shown.criteriaBlocks);
  const kept = listed.issues.find((issue: any) => issue.id === "3");
  expect(kept.criteriaBlocks[0].line).toBe(keptCriteria);
  expect(kept.body.line).toBe(lineOf(physical, "**现象**：导出时") - 1); // leading payload blank
  expect(kept.body.source).toBeUndefined();
  expect((await json("show", file, "4")).body.line).toBe(lineOf(physical, "### Issue 4:"));
  expect((await run(["show", file, "3", "--body-only"])).stdout).toContain("\r\n");
  expect((await run(["show", file, "2"])).stdout).toContain(`record pointer L${row}`);

  const duplicate = await json("show", file, "2", "--label", "现象", "--archived", "--occurrence", "2");
  expect(duplicate.paragraph).toBe("第二处");
  const firstLabel = lineOf(archive, "**现象**：侧栏固定");
  const secondLabel = lineOf(archive, "**现象**：第二处");
  expect(duplicate.labelOccurrences).toEqual([firstLabel, secondLabel].map((payloadLine) => ({ archiveFile: "l.archive.md", payloadLine })));
  expect(duplicate.stderr).toContain(`l.archive.md:L${secondLabel}`);

  const hooks = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  try {
    for (const args of [["show", file, "2"], ["list", file, "--closed", "--with-body"]]) {
      __resetTestParseCounts();
      expect((await json(...args)).code).toBe(0);
      expect(__testParseCounts().parseLedger).toBe(2);
    }
  } finally {
    if (hooks === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = hooks;
  }
});

test.skipIf(!archiveWrites)("an unreadable record leaves table criteria and its own kept body readable", async () => {
  const file = fixture();
  expect((await run(["close", file, "2", "--criteria-from-body", "--status", "已修", "--note", "archived"])).code).toBe(0);
  expect((await run(["close", file, "3", "--criteria-from-body", "--status", "已修", "--keep-body", "--note", "kept"])).code).toBe(0);
  renameSync(archiveOf(file), join(dirname(file), "held.md"));
  const shown = await json("show", file, "2");
  expect(shown).toMatchObject({ code: 0, closeNotesComplete: false, recordUnavailable: expect.stringContaining("missing") });
  const text = await run(["show", file, "2"]);
  expect(text.stdout).toContain("close reviews incomplete");
  expect(text.stdout).toContain("closed record cannot be read");
  for (const flags of [["--body-only"], ["--archived"], ["--label", "根因"], ["--label", "验收判据", "--archived"]]) {
    const result = await run(["show", file, "2", ...flags]);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain("closed record cannot be read");
  }
  const label = await json("show", file, "2", "--label", "根因");
  expect(label).toMatchObject({ code: 3, recordUnavailable: shown.recordUnavailable, closeNotesComplete: false, snapshot: shown.snapshot });
  const canonical = await json("show", file, "2", "--label", "验收判据", "--occurrence", "1");
  expect(canonical).toMatchObject({ code: 0, paragraph: shown.criteria, recordUnavailable: shown.recordUnavailable });
  const outOfRange = await run(["show", file, "2", "--label", "验收判据", "--occurrence", "2"]);
  expect(outOfRange.code).toBe(2);
  expect(outOfRange.stderr).toContain("--archived");
  const kept = await run(["show", file, "3", "--body-only"]);
  expect(kept.code).toBe(0);
  expect(kept.stdout).toContain("**根因**：写入前");
  expect((await json("show", file, "3", "--label", "根因")).paragraph).toBe("写入前对行数组做了去空。");
  const listed = await json("list", file, "--closed", "--with-body");
  expect(listed.issues.find((issue: any) => issue.id === "2")).toMatchObject({ recordUnavailable: shown.recordUnavailable, closeNotesComplete: false });
  expect(listed.stderr).toContain("closed record cannot be read (W278)");
});

test.skipIf(!archiveWrites)("mixed criteria pointers name the closed row and physical appendix pointer", async () => {
  const file = fixture();
  expect((await run(["close", file, "2", "--status", "已修", "--criteria", "1. 甲；2. 乙"])).code).toBe(0);
  const duplicate = /<!-- issuemd:archived kind=criteria key=2 sha256=[0-9a-f]{16} -->/u.exec(read(archiveOf(file)))![0];
  const text = read(file).replace("1. 甲；2. 乙", "短摘要（全文已外移）").replace("## 附录\n", `## 附录\n\n${duplicate}\n`);
  writeFileSync(file, text);
  const lines = text.split("\n");
  const recordLine = lines.findIndex((line) => line.startsWith("| 2 |")) + 1;
  const pointerLine = lines.indexOf(duplicate) + 1;
  const expected = `record pointer L${recordLine}, L${pointerLine}`;
  expect((await json("show", file, "2")).criteriaUnavailable).toContain(expected);
  const listed = await json("list", file, "--closed", "--with-body");
  expect(listed.issues.find((issue: any) => issue.id === "2").criteriaUnavailable).toContain(expected);
});

test.skipIf(!archiveWrites)("a missing member reports its own failure without invalidating the record root", async () => {
  const file = await recordedWithNote();
  const archive = read(archiveOf(file));
  const cut = archive.replace(/^### [^\n]*\n<!-- issuemd:archive:v1 kind=body key=2 [\s\S]*?<!-- issuemd:archive:end -->\n\n?/mu, "");
  expect(cut).not.toBe(archive);
  writeFileSync(archiveOf(file), cut);
  const shown = await json("show", file, "2");
  expect(shown.recordUnavailable).toBeUndefined();
  expect(shown.closeNotesComplete).toBe(true);
  expect(shown.bodyUnavailable).toMatchObject({ recordPointerLine: shown.line, problem: expect.stringContaining("no body frame") });
  expect(shown.bodyUnavailable.pointerLine).toBeUndefined();
  const label = await json("show", file, "2", "--label", "根因");
  expect(label.code).toBe(3);
  expect(label.stderr).toContain("no body frame");
  olderWriterNoteAtEnd(file, "2.2", "legacy note");
  const mixed = await json("show", file, "2");
  expect(mixed.stderr).not.toContain("--closed-records --ids");
  expect(mixed.stderr).toContain("missing or unreadable members");
});

test.skipIf(!archiveWrites)("#412: criteria on a closed row refuses under its own name", async () => {
  const file = await recordedWithNote();
  olderWriterNoteAtEnd(file, "2.2", "second");
  const r = await json("criteria", file, "2", "--criteria", "x；y", "--dry-run");
  expect(r.code).toBe(3);
  expect(r.stderr).toMatch(/^issuemd criteria: /u);
  expect(r.stderr).not.toContain("issuemd close:");
});
