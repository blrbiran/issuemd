// #385: a closed issue's archived pointer block collapsed into one `record`
// frame, with one pointer in the closed row's criteria cell. These tests
// build the record by hand so `check` is pinned independently of the writers.
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { payloadSha, serializeArchiveFrame } from "../../src/archive-file.js";
import { run } from "../../src/cli.js";
import { archiveWrites, legacyCloseForm, tempDir, writerInDirs } from "../kit.js";
import { recordPointerText, splitRecordCell, withRecordPointer } from "../../src/record-pointer.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

const starter = readFileSync(new URL("../../TEMPLATE.md", import.meta.url), "utf8");
const fixture = writerInDirs(tempDir("issuemd-record-check-"), "ledger.md", starter);
const archiveOf = (file: string) => file.replace(/\.md$/u, ".archive.md");

async function closedWithBackup() {
  const file = fixture();
  const body = join(dirname(file), "b.md");
  writeFileSync(body, "**Problem**: p\n\nmore prose\n\n**Acceptance criteria**: done\n");
  expect((await run(["new", file, "--title", "one", "--body-file", body])).code).toBe(0);
  expect((await run(["close", file, "1", "--status", "Fixed", "--criteria", "done"])).code).toBe(0);
  return file;
}

/** Collapse #1's appendix pointers into a record frame by hand. */
function recordize(file: string, mutate: (payload: string[]) => string[] = (payload) => payload) {
  const lines = readFileSync(file, "utf8").split("\n");
  const pointers = lines.filter((line) => /^<!-- issuemd:archived kind=(body|criteria) key=1 /u.test(line));
  expect(pointers.length).toBeGreaterThan(0);
  const payload = mutate(pointers);
  const frame = serializeArchiveFrame({ kind: "record", key: "1", date: "2026-12-18", payload });
  writeFileSync(archiveOf(file), readFileSync(archiveOf(file), "utf8").replace(/\n?$/u, "\n") + "\n" + frame.join("\n") + "\n");
  const sha16 = payloadSha(payload).slice(0, 16);
  // The close also left a criteria items record; a real collapse moves it into a criteria frame.
  const start = lines.findIndex((line) => line.startsWith("### 关闭判据记录 #1"));
  const end = lines.findIndex((line) => line === "<!-- issuemd:criteria-items:end -->");
  if (start >= 0) lines.splice(start, end - start + 1);
  const out = lines.filter((line) => !pointers.includes(line))
    .map((line) => /^\| 1 \| Fixed \|/u.test(line) ? line.replace(/ \|$/u, ` ${recordPointerText("1", sha16)} |`) : line);
  writeFileSync(file, out.join("\n"));
  return sha16;
}

const check = async (file: string, ...extra: string[]) => {
  const result = await run(["check", file, "--json", ...extra]);
  return { code: result.code, report: JSON.parse(result.stdout) };
};
const w278 = (report: any) => report.diagnostics.warnings.filter((w: any) => w.code === "W278");

test.skipIf(!archiveWrites)("a valid record checks clean, keeps the visible cell and claims its members", async () => {
  const file = await closedWithBackup();
  recordize(file);
  const { code, report } = await check(file, "--strict");
  expect(w278(report)).toEqual([]);
  expect(report.diagnostics.warnings.filter((w: any) => w.code === "W279")).toEqual([]);
  expect(code).toBe(0);
  const listed = JSON.parse((await run(["list", file, "--closed", "--json"])).stdout);
  expect(listed.issues[0].criteria).toBe("done");
});

test.skipIf(!archiveWrites)("a record pointer in the middle of the visible text is still read", async () => {
  const file = await closedWithBackup();
  recordize(file);
  writeFileSync(file, readFileSync(file, "utf8").replace(/done (<!-- issuemd:archived kind=record [^>]+-->) \|/u, "$1 done |"));
  expect(w278((await check(file)).report)).toEqual([]);
});

test.skipIf(!archiveWrites)("W278: a missing, foreign or non-canonical record and a missing member", async () => {
  const lost = await closedWithBackup();
  recordize(lost);
  writeFileSync(lost, readFileSync(lost, "utf8").replace(/sha256=[0-9a-f]{16} -->/u, "sha256=0000000000000000 -->"));
  expect(w278((await check(lost)).report).map((w: any) => w.message).join("\n")).toContain("names no record frame");

  const bad = await closedWithBackup();
  recordize(bad, (payload) => [...payload, ...payload]);
  expect(w278((await check(bad)).report).map((w: any) => w.message).join("\n")).toContain("is not valid");

  const member = await closedWithBackup();
  recordize(member, (payload) => payload.map((line) => line.replace(/sha256=[0-9a-f]{16}/u, "sha256=1111111111111111")));
  const missing = await check(member, "--strict");
  expect(w278(missing.report).map((w: any) => w.message).join("\n")).toContain("does not hold");
  expect(missing.code).not.toBe(0);
});

test.skipIf(!archiveWrites)("W278 when a closed row lost its record pointer while the archive still holds the record", async () => {
  const file = await closedWithBackup();
  recordize(file);
  writeFileSync(file, readFileSync(file, "utf8").replace(/ <!-- issuemd:archived kind=record [^>]+-->/u, ""));
  const { code, report } = await check(file, "--strict");
  expect(w278(report).map((w: any) => w.message).join("\n")).toContain("has no record pointer");
  expect(code).not.toBe(0);
});

test.skipIf(!archiveWrites)("--verify-commits does not read the record digest as a commit", async () => {
  const file = await closedWithBackup();
  recordize(file);
  const { report } = await check(file, "--verify-commits");
  expect(report.diagnostics.warnings.filter((w: any) => w.code === "W240" || w.code === "W202")).toEqual([]);
});

test("adding then removing a record pointer gives the cell back byte for byte", () => {
  const pointer = recordPointerText("7", "0123456789abcdef");
  for (const cell of ["", " ", "  ", " a ", " a  b ", " a", "a ", "\ta\t"]) {
    const added = withRecordPointer(cell, pointer);
    expect(added).toContain(pointer);
    expect(splitRecordCell(added).visible).toBe(cell.trim());
    expect(withRecordPointer(added, undefined)).toBe(cell);
    expect(withRecordPointer(withRecordPointer(added, recordPointerText("7", "fedcba9876543210")), undefined)).toBe(cell);
  }
});
