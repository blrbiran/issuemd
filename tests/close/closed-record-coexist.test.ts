// #385 follow-up: an issuemd older than closed records cannot see a record,
// so a close note it adds to a recorded issue lands in 附录 next to the
// record, usually reusing a key the record already holds. `check` says so,
// writes on that id point at the merge, and `compact --closed-records`
// merges the two (renumbering the newer notes) into one fresh record.
import { expect, test } from "bun:test";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { ledgerArgument } from "../../src/cli-text.js";
import { archiveWrites, printedToken, tempDir, writerInDirs } from "../kit.js";

const starter = readFileSync(new URL("../../TEMPLATE.md", import.meta.url), "utf8");
const fixture = writerInDirs(tempDir("issuemd-record-coexist-"), "ledger.md", starter);
const json = async (...argv: string[]) => { const r = await run([...argv, "--json"]); return { code: r.code, stderr: r.stderr, ...JSON.parse(r.stdout || "{}") }; };
const appendix = (file: string) => readFileSync(file, "utf8").split("## 附录")[1] ?? "";
const rowOf = (file: string, id: string) => readFileSync(file, "utf8").split("\n").find((line) => line.startsWith(`| ${id} |`))!;

/** #1 closed as a record holding close note 1.1 ("first"). */
async function recorded() {
  const file = fixture();
  const body = join(dirname(file), "b.md");
  writeFileSync(body, "**Problem**: p\n\n**Acceptance criteria**:\n\n- a1\n- b1\n");
  expect((await run(["new", file, "--title", "t1", "--body-file", body])).code).toBe(0);
  expect((await run(["close", file, "1", "--status", "Fixed", "--note", "first"])).code).toBe(0);
  expect(rowOf(file, "1")).toContain("kind=record key=1 ");
  expect(appendix(file).trim()).toBe("");
  return file;
}

/** What an older issuemd's `close --note` appends: an inline note in 附录 (the ledger ends with 附录). */
function olderWriterNote(file: string, key: string, text: string, supersedes?: string) {
  const block = [
    "", "### 关闭复核记录 #1（2026-12-18）",
    `<!-- issuemd:close-note:v1 key=${key}${supersedes ? ` supersedes=${supersedes}` : ""} lines=1 -->`,
    "~~~", text, "~~~", "<!-- issuemd:close-note:end -->", "",
  ];
  writeFileSync(file, readFileSync(file, "utf8").replace(/\n*$/u, "\n") + block.join("\n"));
}

const noteKeys = async (file: string) => (await json("show", file, "1")).closeNotes.map((n: any) => [n.key, n.text ?? n.lines.join("\n"), n.supersedes ?? null]);

test.skipIf(!archiveWrites)("check reports a record that an older writer's close note sits next to, with the merge command", async () => {
  const file = await recorded();
  olderWriterNote(file, "1.1", "second");
  const report = await json("check", file);
  const w = report.diagnostics.warnings.filter((d: any) => d.code === "W278" && d.id === "1");
  expect(w).toHaveLength(1);
  expect(w[0].message).toContain("older issuemd");
  expect(w[0].message).toContain(`issuemd compact ${ledgerArgument(file)} --closed-records --ids 1 --dry-run`);
});

test.skipIf(!archiveWrites)("with the archive missing, check names only the missing archive, not a merge that must fail", async () => {
  const file = await recorded();
  olderWriterNote(file, "1.1", "second");
  renameSync(file.replace(/\.md$/u, ".archive.md"), join(dirname(file), "moved-away.md"));
  const report = await json("check", file);
  const w = report.diagnostics.warnings.filter((d: any) => d.code === "W278");
  expect(w.map((d: any) => d.ids)).toEqual([["1"]]);
  expect(w[0].message).toContain("which is missing");
  expect(w[0].message).not.toContain("--closed-records");
  const refused = await run(["close", file, "1", "--note", "third", "--dry-run"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("cannot be read");
  expect(refused.stderr).not.toContain("--closed-records");
});

test.skipIf(!archiveWrites)("a write on that id refuses with the merge command instead of an opaque W273", async () => {
  const file = await recorded();
  olderWriterNote(file, "1.1", "second");
  const before = readFileSync(file);
  const r = await run(["close", file, "1", "--note", "third", "--dry-run"]);
  expect(r.code).toBe(3);
  expect(r.stderr).toContain(`issuemd compact ${ledgerArgument(file)} --closed-records --ids 1 --dry-run`);
  expect(readFileSync(file)).toEqual(before);
});

test.skipIf(!archiveWrites)("compact --closed-records merges them, renumbering the reused key after the record's notes", async () => {
  const file = await recorded();
  olderWriterNote(file, "1.1", "second");
  const preview = await json("compact", file, "--closed-records", "--dry-run");
  expect(preview.code).toBe(0);
  expect(preview.migrated).toEqual(["1"]);
  expect(preview.renumbered).toEqual([{ id: "1", from: "1.1", to: "1.2" }]);
  expect((await run(["compact", file, "--closed-records", "--if-plan", preview.plan])).code).toBe(0);
  expect(appendix(file).trim()).toBe("");
  expect(rowOf(file, "1")).toContain("kind=record key=1 ");
  expect((await run(["check", file, "--strict"])).code).toBe(0);
  expect(await noteKeys(file)).toEqual([["1.1", "first", null], ["1.2", "second", null]]);
  // Healed: notes and reopen work again, and the merge is idempotent.
  expect((await run(["compact", file, "--closed-records", "--dry-run"])).stdout).toContain("(no changes)");
  expect((await run(["close", file, "1", "--note", "third"])).code).toBe(0);
  expect((await noteKeys(file)).map(([key]: string[]) => key)).toEqual(["1.1", "1.2", "1.3"]);
  expect((await run(["reopen", file, "1"])).code).toBe(0);
});

test.skipIf(!archiveWrites)("the older writer's own corrections follow its renumbered keys", async () => {
  const file = await recorded();
  olderWriterNote(file, "1.1", "second");
  olderWriterNote(file, "1.2", "second, corrected", "1.1");
  const preview = await json("compact", file, "--closed-records", "--ids", "1", "--dry-run");
  expect(preview.code).toBe(0);
  expect(preview.renumbered).toEqual([{ id: "1", from: "1.1", to: "1.2" }, { id: "1", from: "1.2", to: "1.3" }]);
  expect((await run(["compact", file, "--closed-records", "--ids", "1", "--if-plan", preview.plan])).code).toBe(0);
  expect((await run(["check", file, "--strict"])).code).toBe(0);
  expect(await noteKeys(file)).toEqual([["1.1", "first", null], ["1.2", "second", null], ["1.3", "second, corrected", "1.2"]]);
});

test.skipIf(!archiveWrites)("a note that does not collide merges with its key unchanged", async () => {
  const file = await recorded();
  olderWriterNote(file, "1.2", "second");
  const preview = await json("compact", file, "--closed-records", "--dry-run");
  expect(preview.code).toBe(0);
  expect(preview.renumbered).toEqual([]);
  expect((await run(["compact", file, "--closed-records", "--if-plan", preview.plan])).code).toBe(0);
  expect((await run(["check", file, "--strict"])).code).toBe(0);
  expect(await noteKeys(file)).toEqual([["1.1", "first", null], ["1.2", "second", null]]);
});

test.skipIf(!archiveWrites)("expunging a recorded issue leaves its record as history, not an orphan (W279)", async () => {
  const file = await recorded();
  const to = join(dirname(file), "closed.md");
  const preview = await run(["expunge", file, "1", "--to", to, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect((await run(["expunge", file, "1", "--to", to, "--if-unchanged", printedToken(preview.stdout + preview.stderr)])).code).toBe(0);
  const report = await json("check", file);
  expect(report.diagnostics.warnings.filter((d: any) => d.code === "W279")).toEqual([]);
});

test.skipIf(!archiveWrites)("show says the close notes are incomplete until the merge, with the command", async () => {
  const file = await recorded();
  olderWriterNote(file, "1.1", "second");
  const shown = await run(["show", file, "1", "--json"]);
  expect(shown.code).toBe(0);
  expect(shown.stderr).toContain(`issuemd compact ${ledgerArgument(file)} --closed-records --ids 1 --dry-run`);
  const payload = JSON.parse(shown.stdout);
  expect(payload.closeNotesComplete).toBe(false);
  expect(payload.recordNeedsMerge).toBe(true);
  const text = await run(["show", file, "1"]);
  expect(text.stderr).toContain("older issuemd");
});
