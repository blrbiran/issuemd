// #385: closing files a closed issue as one record pointer; notes on a
// recorded issue, reopen, batch close, the archive-less platform and the
// `compact --closed-records` migration keep every attachment readable.
import { expect, test } from "bun:test";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { __setTestHook } from "../../src/io.js";
import { archiveWrites, printedToken, tempDir, writerInDirs, zhStarter } from "../kit.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../zh.js";

const starter = zhStarter;
const fixture = writerInDirs(tempDir("issuemd-record-write-"), "ledger.md", starter);
const archiveOf = (file: string) => file.replace(/\.md$/u, ".archive.md");

async function ledgerWith(count: number, file = fixture()) {
  for (let i = 1; i <= count; i++) {
    const body = join(dirname(file), `b${i}.md`);
    writeFileSync(body, `**Problem**: p${i}\n\nmore ${i}\n\n**Acceptance criteria**:\n\n- a${i}\n- b${i}\n`);
    expect((await run(["new", file, "--title", `t${i}`, "--body-file", body])).code).toBe(0);
  }
  return file;
}
const json = async (...argv: string[]) => { const r = await run([...argv, "--json"]); return { code: r.code, ...JSON.parse(r.stdout) }; };
const appendix = (file: string) => readFileSync(file, "utf8").split("## 附录")[1] ?? "";
const rowOf = (file: string, id: string) => readFileSync(file, "utf8").split("\n").find((line) => line.startsWith(`| ${id} |`))!;
const strictClean = async (file: string) => expect((await run(["check", file, "--strict"])).code).toBe(0);
async function note(file: string, id: string, text: string) {
  const preview = await json("close", file, id, "--note", text, "--dry-run");
  expect(preview.code).toBe(0);
  return run(["close", file, id, "--note", text, "--if-plan", preview.plan]);
}
function onPlatformWithoutArchives<T>(action: () => Promise<T>): Promise<T> {
  process.env.ISSUEMD_TEST_PLATFORM = "win32";
  return action().finally(() => { delete process.env.ISSUEMD_TEST_PLATFORM; });
}
const view = async (file: string, id: string) => {
  const shown = await json("show", file, id);
  return { notes: (shown.closeNotes ?? []).map((n: any) => [n.key, n.date, n.supersedes ?? null, n.text ?? n.lines]), items: shown.criteriaItems ?? null, criteria: shown.criteria, body: shown.body?.content ?? null };
};

test.skipIf(!archiveWrites)("close leaves only the closed row: one record pointer, nothing in 附录; reopen restores the bytes", async () => {
  const file = await ledgerWith(1);
  const before = readFileSync(file);
  expect((await run(["close", file, "1"])).code).toBe(0);
  expect(rowOf(file, "1")).toMatch(/^\| 1 \| 已修 \| P2 \| t1 \| a1；b1 <!-- issuemd:archived kind=record key=1 sha256=[0-9a-f]{16} --> \|$/u);
  expect(appendix(file).trim()).toBe("");
  const archive = readFileSync(archiveOf(file), "utf8");
  for (const kind of ["body", "criteria", "record"]) expect(archive).toContain(`kind=${kind} key=1 `);
  await strictClean(file);
  expect((await view(file, "1")).items).toEqual(["a1", "b1"]);
  expect((await run(["reopen", file, "1"])).code).toBe(0);
  expect(readFileSync(file)).toEqual(before);
});

test.skipIf(!archiveWrites)("CRLF and BOM survive the record round trip", async () => {
  const file = fixture();
  writeFileSync(file, "\uFEFF" + starter.replaceAll("\n", "\r\n"));
  await ledgerWith(1, file);
  const before = readFileSync(file);
  expect((await run(["close", file, "1"])).code).toBe(0);
  const closed = readFileSync(file, "utf8");
  expect(closed.startsWith("\uFEFF")).toBe(true);
  expect(closed.replaceAll("\r\n", "").includes("\n")).toBe(false);
  expect((await run(["reopen", file, "1"])).code).toBe(0);
  expect(readFileSync(file)).toEqual(before);
});

test.skipIf(!archiveWrites)("notes on a recorded issue number on, stay out of the ledger and read back", async () => {
  const file = await ledgerWith(1);
  expect((await run(["close", file, "1"])).code).toBe(0);
  const pointer = rowOf(file, "1");
  expect((await note(file, "1", "first review")).code).toBe(0);
  expect((await note(file, "1", "second review")).code).toBe(0);
  expect(rowOf(file, "1")).not.toBe(pointer);
  expect(appendix(file).trim()).toBe("");
  const shown = await json("show", file, "1");
  expect(shown.closeNotes.map((n: any) => n.key)).toEqual(["1.1", "1.2"]);
  await strictClean(file);
});

test.skipIf(!archiveWrites)("a batch close records every id", async () => {
  const file = await ledgerWith(3);
  const preview = await run(["close", file, "1", "2", "--dry-run"]);
  const token = printedToken(preview.stderr);
  expect((await run(["close", file, "1", "2", "--if-unchanged", token])).code).toBe(0);
  expect(rowOf(file, "1")).toContain("kind=record key=1 ");
  expect(rowOf(file, "2")).toContain("kind=record key=2 ");
  expect(appendix(file).trim()).toBe("");
  await strictClean(file);
});

test.skipIf(!archiveWrites)("without archive writes a recorded id expands to the legacy form instead", async () => {
  const file = await ledgerWith(1);
  expect((await run(["close", file, "1"])).code).toBe(0);
  const result = await onPlatformWithoutArchives(() => note(file, "1", "offline review"));
  expect(result.code).toBe(0);
  expect(rowOf(file, "1")).not.toContain("kind=record");
  expect(appendix(file)).toContain("kind=body key=1 ");
  expect(appendix(file)).toContain("key=1.1 ");
  expect((await run(["check", file])).code).toBe(0);
});

test.skipIf(!archiveWrites)("a recorded id whose archive is gone refuses writes that need it, writing nothing", async () => {
  const file = await ledgerWith(1);
  expect((await run(["close", file, "1"])).code).toBe(0);
  renameSync(archiveOf(file), join(dirname(file), "held.md"));
  const before = readFileSync(file);
  const refused = await run(["close", file, "1", "--note", "x", "--dry-run"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("closed record cannot be read");
  expect((await run(["reopen", file, "1"])).code).toBe(3);
  expect(readFileSync(file)).toEqual(before);
  expect(existsSync(archiveOf(file))).toBe(false);
});

test.skipIf(!archiveWrites).each([false, true])("compact parses once when hundreds of closed rows have nothing to migrate (unowned damage: %s)", async (damaged) => {
  const rows = Array.from({ length: 250 }, (_, i) => `| ${i + 1} | 已修 | P2 | closed ${i + 1} | works |`).join("\n");
  const source = starter.replace("|---|---|---|---|---|\n\n## 正文", `|---|---|---|---|---|\n${rows}\n\n## 正文`) +
    (damaged ? "\n<!-- issuemd:close-note:broken -->\n" : "");
  expect(source).not.toBe(starter);
  const file = fixture(source);
  const prior = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  let parses = 0;
  const hook = __setTestHook((stage) => { if (stage === "parse-ledger") parses++; });
  try {
    const preview = await json("compact", file, "--closed-records", "--dry-run");
    expect(preview).toMatchObject({ code: 0, noChanges: true, migrated: [] });
    expect(preview.skipped).toHaveLength(damaged ? 250 : 0);
    if (damaged) {
      expect(preview.skipped[0]).toMatchObject({ id: "1", reason: expect.stringContaining("W273") });
      expect(preview.skipped.at(-1)).toMatchObject({ id: "250", reason: preview.skipped[0].reason });
    }
    expect(readFileSync(file, "utf8")).toBe(source);
    expect(existsSync(archiveOf(file))).toBe(false);
    expect(parses).toBe(1);
  } finally {
    __setTestHook(hook);
    if (prior === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = prior;
  }
});

test.skipIf(!archiveWrites)("compact distinguishes a missing companion from an already complete record", async () => {
  const file = await ledgerWith(1);
  expect((await run(["close", file, "1"])).code).toBe(0);
  const args = ["compact", file, "--closed-records"];
  const complete = await json(...args, "--dry-run");
  expect(complete).toMatchObject({ code: 0, noChanges: true, skipped: [] });
  const held = join(dirname(file), "held.md");
  renameSync(archiveOf(file), held);
  writeFileSync(archiveOf(file), readFileSync(held));
  expect(await json(...args, "--if-plan", complete.plan)).toMatchObject({ code: 4 });
  const replacement = await json(...args, "--dry-run");
  renameSync(archiveOf(file), join(dirname(file), "replacement.md"));
  expect(await json(...args, "--if-plan", replacement.plan)).toMatchObject({ code: 4 });
  expect(await json(...args, "--dry-run")).toMatchObject({ code: 0, noChanges: true, skipped: [{ id: "1", reason: "'ledger.archive.md' is not beside the ledger (W294)" }] });
  expect(await json(...args, "--ids", "1", "--dry-run")).toMatchObject({ code: 3, error: expect.stringContaining("#1") });
  expect(rowOf(file, "1")).toContain("kind=record");
  expect(existsSync(archiveOf(file))).toBe(false);
});

test.skipIf(!archiveWrites)("compact does not replace a note with a physically ambiguous companion member", async () => {
  const file = await ledgerWith(1);
  await onPlatformWithoutArchives(async () => {
    expect((await run(["close", file, "1", "--keep-body"])).code).toBe(0);
    expect((await note(file, "1", "first review")).code).toBe(0);
  });
  const before = readFileSync(file);
  const lines = before.toString("utf8").split("\n");
  const start = lines.findIndex((line) => line.startsWith("<!-- issuemd:close-note:v1")) - 1;
  const end = lines.indexOf("<!-- issuemd:close-note:end -->", start);
  expect(end - start).toBe(5);
  const cited = serializeArchiveFrame({ kind: "close-note", key: "1.1", date: "2026-12-22", payload: lines.slice(start, end + 1) });
  writeFileSync(archiveOf(file), [ARCHIVE_HEADER("ledger.md"), cited, cited].map((part) => part.join("\n")).join("\n\n") + "\n");
  const result = await json("compact", file, "--closed-records", "--ids", "1", "--dry-run");
  expect(result).toMatchObject({ code: 3, error: expect.stringContaining("matches 2") });
  expect(readFileSync(file)).toEqual(before);
});

test.skipIf(!archiveWrites)("compact names a record on a shared row rather than declaring it complete", async () => {
  const file = await ledgerWith(1);
  expect((await run(["close", file, "1"])).code).toBe(0);
  writeFileSync(file, readFileSync(file, "utf8").replace("| 1 | 已修", "| 1-2 | 已修"));
  const args = ["compact", file, "--closed-records"];
  expect(await json(...args, "--dry-run")).toMatchObject({ code: 0, noChanges: true, skipped: [{ id: "1", reason: expect.stringContaining("W278") }] });
  expect(await json(...args, "--ids", "1", "--dry-run")).toMatchObject({ code: 3 });
});

test.skipIf(!archiveWrites)("compact refuses a selected record whose body member is not in the companion", async () => {
  const file = await ledgerWith(1);
  expect((await run(["close", file, "1"])).code).toBe(0);
  const archive = readFileSync(archiveOf(file), "utf8");
  const frameHeads = [...archive.matchAll(/^### /gm)].map((m) => m.index!);
  expect(frameHeads.length).toBeGreaterThanOrEqual(3);
  writeFileSync(archiveOf(file), archive.slice(0, frameHeads[0]) + archive.slice(frameHeads[1]));
  expect(await json("compact", file, "--closed-records", "--ids", "1", "--dry-run")).toMatchObject({ code: 3, error: expect.stringContaining("body") });
});

test.skipIf(!archiveWrites)("compact --closed-records migrates the legacy form losslessly and is idempotent", async () => {
  const file = await ledgerWith(2);
  expect((await run(["close", file, "1"])).code).toBe(0);
  expect((await run(["close", file, "2", "--keep-body"])).code).toBe(0);
  // The legacy form: notes written where archives cannot be, then archive writes again.
  await onPlatformWithoutArchives(async () => {
    expect((await note(file, "1", "legacy one")).code).toBe(0);
    expect((await note(file, "1", "legacy two")).code).toBe(0);
  });
  expect(appendix(file)).toContain("key=1.2 lines=1");
  const before = { one: await view(file, "1"), two: await view(file, "2") };
  const preview = await json("compact", file, "--closed-records", "--dry-run");
  expect(preview.code).toBe(0);
  expect((await run(["compact", file, "--closed-records", "--if-plan", preview.plan])).code).toBe(0);
  expect(rowOf(file, "1")).toContain("kind=record key=1 ");
  expect(appendix(file)).not.toContain("issuemd:close-note");
  expect(appendix(file)).not.toContain("关闭判据记录");
  expect(appendix(file)).not.toContain("正文保留");
  expect({ one: await view(file, "1"), two: await view(file, "2") }).toEqual(before);
  expect((await run(["compact", file, "--closed-records", "--dry-run"])).stdout).toContain("(no changes)");
  expect((await run(["check", file])).code).toBe(0);
});

test.skipIf(!archiveWrites)("an explicitly selected id that cannot migrate refuses the run", async () => {
  const file = await ledgerWith(2);
  expect((await run(["close", file, "1"])).code).toBe(0);
  const text = readFileSync(file, "utf8");
  // Two body pointers for one id: W278, so no record can be proved.
  writeFileSync(file, text.replace(/(<!-- issuemd:archived kind=record key=1 [^>]+-->)/u, ""));
  expect((await run(["compact", file, "--closed-records", "--ids", "9", "--dry-run"])).code).toBe(2);
});

test.skipIf(!archiveWrites)("reopen and a later --drop-body close leave the old record as history, not a warning", async () => {
  const file = await ledgerWith(1);
  expect((await run(["close", file, "1"])).code).toBe(0);
  expect((await run(["reopen", file, "1"])).code).toBe(0);
  expect((await run(["close", file, "1", "--criteria", "c2", "--drop-body"])).code).toBe(0);
  expect(rowOf(file, "1")).not.toContain("kind=record");
  await strictClean(file);
  expect((await run(["compact", file, "--closed-records", "--dry-run"])).stdout).toContain("(no changes)");
  expect((await run(["show", file, "1"])).stdout).not.toContain("more 1");
});

test.skipIf(!archiveWrites)("show says a recorded id's history is unavailable when the archive is gone", async () => {
  const file = await ledgerWith(1);
  expect((await run(["close", file, "1"])).code).toBe(0);
  renameSync(archiveOf(file), join(dirname(file), "held.md"));
  const text = await run(["show", file, "1"]);
  expect(text.stderr).toContain("closed record cannot be read (W294)");
  const shown = await json("show", file, "1");
  expect(shown.closeNotesComplete).toBe(false);
  expect(shown.recordUnavailable).toContain("not beside the ledger");
});

test.skipIf(!archiveWrites)("sync --archive-lost records a lost record; reopen then rebuilds a skeleton", async () => {
  const file = await ledgerWith(1);
  expect((await run(["close", file, "1"])).code).toBe(0);
  renameSync(archiveOf(file), join(dirname(file), "gone.md"));
  const preview = await run(["sync", file, "--archive-lost", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("#1 record 1 ");
  expect((await run(["sync", file, "--archive-lost", "--if-unchanged", printedToken(preview.stderr)])).code).toBe(0);
  expect(rowOf(file, "1")).not.toContain("kind=record");
  expect(appendix(file)).toContain("外移内容已丢失：kind=record key=1 ");
  await strictClean(file);
  expect((await run(["reopen", file, "1"])).code).toBe(0);
  expect((await run(["check", file])).code).toBe(0);
});

// Round 34 (spec review): the close note leaves 附录 first; the criteria record was then filed from the row's old line.
test.skipIf(!archiveWrites)("a note and a criteria record collapse together when 附录 sits above the closed table", async () => {
  const file = await ledgerWith(2);
  const text = readFileSync(file, "utf8");
  const at = text.indexOf("## 附录"), closed = text.indexOf("## 已关闭");
  const appendixText = at < 0 ? "## 附录\n\n" : `${text.slice(at).trimEnd()}\n\n`;
  const rest = at < 0 ? text : `${text.slice(0, at).trimEnd()}\n`;
  writeFileSync(file, rest.slice(0, closed) + appendixText + rest.slice(closed));
  const preview = await json("close", file, "2", "--status", "已修", "--note", "复核过", "--dry-run");
  expect(preview.code).toBe(0);
  expect((await run(["close", file, "2", "--status", "已修", "--note", "复核过", "--if-plan", preview.plan])).code).toBe(0);
  expect(rowOf(file, "2")).toContain("issuemd:archived kind=record key=2");
  expect(readFileSync(file, "utf8")).not.toContain("issuemd:close-note:v1");
  expect((await view(file, "2")).items).toEqual(["a2", "b2"]);
  await strictClean(file);
});

// Round 34 (random ledgers): the body backup was an empty frame, and the serializer threw.
test("an issue whose body is only its heading closes; there is nothing to back up", async () => {
  for (const blanks of [0, 1, 3]) for (const flags of [["--no-criteria"], ["--criteria", "done"]]) {
    const file = await ledgerWith(2);
    const text = readFileSync(file, "utf8");
    const from = text.indexOf("### Issue 1:"), to = text.indexOf("### Issue 2:");
    writeFileSync(file, text.slice(0, from) + "### Issue 1: t1\n" + "\n".repeat(blanks) + text.slice(to));
    const preview = await run(["close", file, "1", ...flags, "--dry-run"]);
    expect(preview.code).toBe(0);
    expect(preview.stderr).not.toContain("backed up");
    expect((await run(["close", file, "1", ...flags, "--if-unchanged", printedToken(preview.stderr)])).code).toBe(0);
    expect((await run(["reopen", file, "1"])).code).toBe(0);
    expect((await run(["check", file])).code).toBe(0);
  }
});
