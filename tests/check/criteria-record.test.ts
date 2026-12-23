import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { criteriaCellFingerprint } from "../../src/criteria-items-record.js";
import { canonical, tempDir } from "../kit.js";
import { ledgerArgument } from "../../src/cli-text.js";

// Round 37 B2 (#211 criterion 3 and the missing exit): a record written by the
// pre-#211 splitter can be removed mechanically with
// `sync --criteria-items --drop-record ID`, and `--confirm` refuses to write
// other records while a wrong-split record is still in the ledger.

const dir = tempDir("issuemd-r37-record-");
let sequence = 0;
const CELL = '`cafe ask "a；1. b"` 只有一个判据';

/** A ledger with #2 closed on CELL and a wrong-split record for it; returns [path, bytes before the record]. */
async function wrongSplit(extra?: string): Promise<[string, string]> {
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, canonical);
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", CELL, "--drop-body"])).code).toBe(0);
  if (extra) {
    expect((await run(["close", path, "3", "--status", "已修", "--criteria", "Legacy placeholder", "--drop-body"])).code).toBe(0);
    const text = readFileSync(path, "utf8");
    expect(text).toContain("| Legacy placeholder |");
    writeFileSync(path, text.replace("| Legacy placeholder |", `| ${extra} |`));
  }
  const clean = readFileSync(path, "utf8");
  const record = [
    "### 关闭判据记录 #2（2026-12-01）",
    `<!-- issuemd:criteria-items:v1 id=2 cell=${criteriaCellFingerprint(CELL)} lines=2 -->`,
    "~~~", '`cafe ask "a', 'b"` 只有一个判据', "~~~",
    "<!-- issuemd:criteria-items:end -->",
  ].join("\n");
  writeFileSync(path, clean.replace("## 附录\n", `## 附录\n\n${record}\n`));
  return [path, clean];
}
const snapshotOf = (stderr: string) => /--if-unchanged ([0-9a-f]{16})/.exec(stderr)![1]!;

test("B2 W274 for a wrong-split record names the drop command", async () => {
  const [path] = await wrongSplit();
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  const w = report.diagnostics.warnings.find((d: { code: string; id?: string }) => d.code === "W274" && d.id === "2");
  expect(w.message).toContain(`issuemd sync ${ledgerArgument(path)} --criteria-items --drop-record 2`);
  expect(w.message).not.toContain("by hand");
  expect(w.message).toContain("unproven split");
});

test("B2 --drop-record previews, then removes the frame byte-exactly with --confirm --if-unchanged", async () => {
  const [path, clean] = await wrongSplit();
  const before = readFileSync(path, "utf8");
  const preview = await run(["sync", path, "--criteria-items", "--drop-record", "2"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("drop record #2");
  expect(preview.stderr).toContain(CELL);
  expect(readFileSync(path, "utf8")).toBe(before);
  const dry = await run(["sync", path, "--criteria-items", "--drop-record", "2", "--dry-run"]);
  expect(dry.code).toBe(0);
  expect(dry.stdout).toContain("-### 关闭判据记录 #2");
  expect(readFileSync(path, "utf8")).toBe(before);
  const unguarded = await run(["sync", path, "--criteria-items", "--drop-record", "2", "--confirm"]);
  expect(unguarded.code).toBe(2);
  const applied = await run(["sync", path, "--criteria-items", "--drop-record", "2", "--confirm", "--if-unchanged", snapshotOf(preview.stderr)]);
  expect(applied.code).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(clean);
  const view = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(view.criteriaItems).toEqual([CELL]);
});

test("B2 retrying an applied --drop-record with the current snapshot is (no changes), exit 0", async () => {
  const [path, clean] = await wrongSplit();
  const preview = await run(["sync", path, "--criteria-items", "--drop-record", "2"]);
  expect((await run(["sync", path, "--criteria-items", "--drop-record", "2", "--confirm", "--if-unchanged", snapshotOf(preview.stderr)])).code).toBe(0);
  const now = JSON.parse((await run(["show", path, "2", "--json"])).stdout).snapshot;
  const retry = await run(["sync", path, "--criteria-items", "--drop-record", "2", "--confirm", "--if-unchanged", now]);
  expect(retry.code).toBe(0);
  expect(retry.stdout).toBe("(no changes)\n");
  expect(readFileSync(path, "utf8")).toBe(clean);
});

test("B2 --drop-record on an id with no record is refused", async () => {
  const [path] = await wrongSplit();
  const result = await run(["sync", path, "--criteria-items", "--drop-record", "3", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("no criteria items record for #3");
});

test("B2 --confirm refuses while a wrong-split record exists, naming id and offset", async () => {
  const [path] = await wrongSplit("1. 甲；2. 乙");
  const preview = await run(["sync", path, "--criteria-items"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("record #3");
  expect(preview.stderr).toMatch(/wrong-split record #2 .*offset \d+/);
  const before = readFileSync(path, "utf8");
  const applied = await run(["sync", path, "--criteria-items", "--confirm", "--if-unchanged", snapshotOf(preview.stderr)]);
  expect(applied.code).toBe(2);
  expect(applied.stderr).toMatch(/#2 .*offset \d+/);
  expect(applied.stderr).toContain("--drop-record 2");
  expect(readFileSync(path, "utf8")).toBe(before);
});
