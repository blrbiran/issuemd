import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { archiveWrites, tempDir, writer } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
const file = writer(tempDir("issuemd-explicit-criteria-record-"));
const list = "1. Keep blank rows.；2. Keep their order.";
const items = ["Keep blank rows.", "Keep their order."];

async function checked(...argv: string[]) {
  const result = await run(argv);
  expect(result.code, result.stderr || result.stdout).toBe(0);
  return result;
}

async function issue() {
  const ledger = file(template);
  await checked("new", ledger, "--title", "Export rows", "--body-file", file("**验收判据**：Previous criterion.\n"));
  return ledger;
}

async function assertCriteria(ledger: string, cell: string, expected: string[]) {
  const shown = JSON.parse((await checked("show", ledger, "1", "--json")).stdout);
  expect(shown.criteria).toBe(cell);
  expect(shown.criteriaItems).toEqual(expected);
  const check = JSON.parse((await checked("check", ledger, "--json")).stdout);
  expect(check.diagnostics.warnings.map((warning: {code: string}) => warning.code)).not.toContain("W274");
}

for (const mode of ["--criteria", "--criteria-file"]) {
  test(`close records explicit ${mode} boundaries in one reviewed write`, async () => {
    const ledger = await issue();
    const args = ["close", ledger, "1", "--status", "已修", "--drop-body", mode, mode === "--criteria" ? list : file(`${list}\n`)];
    const preview = JSON.parse((await checked(...args, "--dry-run", "--json")).stdout);
    expect(preview.ifUnchanged).toBeTruthy();
    expect(preview.diff).toContain("criteria-items:v1");
    await checked(...args, "--if-unchanged", preview.ifUnchanged);
    await assertCriteria(ledger, list, items);
    await checked("reopen", ledger, "1");
    expect(JSON.parse((await checked("show", ledger, "1", "--json")).stdout).criteriaItems).toEqual(items);
  });
}

test("closed criteria correction replaces the old fingerprint and records the new list", async () => {
  const ledger = await issue();
  await checked("close", ledger, "1", "--criteria-from-body", "--drop-body");
  await checked("close", ledger, "1", "--criteria", list);
  expect(readFileSync(ledger, "utf8").match(/criteria-items:v1/g)).toHaveLength(1);
  await assertCriteria(ledger, list, items);
});

test("an inline separator in quoted or coded text is never a persisted list boundary", async () => {
  const ledger = await issue();
  const cell = "1. 解释「甲；2. 乙」；2. 保留 `x；3. y` 原样";
  await checked("close", ledger, "1", "--status", "已修", "--criteria", cell, "--drop-body");
  await assertCriteria(ledger, cell, ["解释「甲；2. 乙」", "保留 `x；3. y` 原样"]);
});

test("accept-flat replaces a mistaken record only under its own preview token", async () => {
  const ledger = await issue();
  await checked("close", ledger, "1", "--status", "已修", "--criteria", list, "--drop-body");
  const args = ["sync", ledger, "--criteria-items", "--accept-flat", "1"];
  const preview = JSON.parse((await checked(...args, "--dry-run", "--json")).stdout);
  expect(preview.ifUnchanged).toBeTruthy();
  const before = readFileSync(ledger);
  const other = await run(["sync", ledger, "--criteria-items", "--drop-record", "1", "--confirm", "--if-unchanged", preview.ifUnchanged]);
  expect(other.code).toBe(4);
  expect(readFileSync(ledger)).toEqual(before);
  await checked(...args, "--confirm", "--if-unchanged", preview.ifUnchanged);
  await assertCriteria(ledger, list, [list]);
  const after = readFileSync(ledger);
  const repeated = JSON.parse((await checked(...args, "--dry-run", "--json")).stdout);
  expect(repeated.noChanges).toBe(true);
  expect(readFileSync(ledger)).toEqual(after);
});

test("an unfinished quote cannot confirm any part of an otherwise list-shaped cell", async () => {
  const ledger = await issue();
  const cell = "1. First.；2. 解释「甲；3. 乙";
  await checked("close", ledger, "1", "--status", "已修", "--criteria", cell, "--drop-body");
  expect(readFileSync(ledger, "utf8")).not.toContain("criteria-items:v1");
  const shown = JSON.parse((await checked("show", ledger, "1", "--json")).stdout);
  expect(shown.criteria).toBe(cell);
  expect(shown.criteriaItems).toEqual(["First.；2. 解释「甲；3. 乙"]);
  expect(shown.criteriaJoined).toBe(true);
});

test("accept-flat cannot overrule a retained body's exact item evidence", async () => {
  const ledger = file(template);
  await checked("new", ledger, "--title", "Keep the real boundaries", "--body-file",
    file("**验收判据**：\n\n1. Keep blank rows.\n2. Keep their order.\n"));
  await checked("close", ledger, "1", "--criteria-from-body", "--keep-body");
  const before = readFileSync(ledger);
  const refusal = await run(["sync", ledger, "--criteria-items", "--accept-flat", "1", "--dry-run"]);
  expect(refusal.code).toBe(3);
  expect(refusal.stderr).toContain("preserved body supplies different item boundaries");
  expect(readFileSync(ledger)).toEqual(before);
});

test.skipIf(!archiveWrites)("criteria externalization carries the explicit record and reopen restores the list", async () => {
  const ledger = await issue();
  await checked("close", ledger, "1", "--status", "已修", "--criteria", list, "--drop-body");
  const args = ["close", ledger, "1", "--criteria-to-archive", "--summary", "none"];
  const preview = JSON.parse((await checked(...args, "--dry-run", "--json")).stdout);
  expect(preview.ifUnchanged).toBeTruthy();
  await checked(...args, "--if-unchanged", preview.ifUnchanged);
  expect(readFileSync(ledger, "utf8")).not.toContain("criteria-items:v1");
  await assertCriteria(ledger, "（全文已外移）", items);
  expect((await checked("show", ledger, "1", "--archived")).stdout).toContain(list);
  await checked("reopen", ledger, "1");
  expect(JSON.parse((await checked("show", ledger, "1", "--json")).stdout).criteriaItems).toEqual(items);
});
