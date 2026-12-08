import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { materializeEdits, renameEdits, type EditSource } from "./edit-plan.js";
import { run } from "./cli.js";
import { joinDocument, readDocument } from "./io.js";
import { parseLedger } from "./ledger.js";
import { findRow } from "./ledger-read.js";
import { canonicalLedger, round42Fixtures } from "../tests/round42-fixtures.js";

const { fixture } = round42Fixtures("edit-plan");

function editSource(source: string): EditSource {
  const path = fixture(source);
  const doc = readDocument(path);
  const ledger = parseLedger(source);
  return { loaded: { doc, lines: ledger.lines, path, links: 1, snapshot: "test" }, ledger, errors: [], warnings: [] };
}

test("materializing replacements leaves the original snapshot intact", () => {
  const source = editSource(canonicalLedger());
  const original = source.loaded.lines.slice();
  const candidate = materializeEdits({ source, edits: [{ line: 1, text: "# First" }, { line: 2, text: "second" }] });
  expect(candidate.slice(0, 3)).toEqual(["# First", "second", original[2]]);
  expect(source.loaded.lines).toEqual(original);
  expect(candidate).not.toBe(source.loaded.lines);
});

test("rename with an unchanged summary still plans the managed title repair", async () => {
  const source = canonicalLedger().replace("### Issue 2: 侧栏宽度不可调", "### Issue 2: 已漂移");
  const input = editSource(source);
  const plan = renameEdits(input, findRow(input.ledger, "2")!, "2", "侧栏宽度不可调");
  expect(plan.changes).toEqual([{ copy: "body title", old: "已漂移" }]);
  expect(joinDocument(materializeEdits({ source: input, edits: plan.edits }), input.loaded.doc)).toBe(canonicalLedger());
  const path = input.loaded.path;
  const preview = await run(["rename", path, "2", "侧栏宽度不可调", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toMatch(/snapshot: .*\nupdated #2 body title: "已漂移" → "侧栏宽度不可调"\nnext:/);
  expect(preview.stdout).toContain("-### Issue 2: 已漂移\n+### Issue 2: 侧栏宽度不可调");
  expect(readFileSync(path, "utf8")).toBe(source);
  const result = await run(["rename", path, "2", "侧栏宽度不可调"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toMatch(/wrote .*\nupdated #2 body title: "已漂移" → "侧栏宽度不可调"\n/);
  expect(readFileSync(path, "utf8")).toBe(canonicalLedger());
});

test("all-skipped batch keeps the historical report boundary", async () => {
  const source = canonicalLedger().replaceAll("| P1 |", "| P0 |").replaceAll("| P2 |", "| P0 |");
  const path = fixture(source);
  const args = ["priority", path, "2", "3", "P0"];
  const preview = await run([...args, "--dry-run"]);
  expect(preview.stderr).toContain("#2 already P0; #3 already P0\n");
  const plain = await run(args);
  expect(plain).toMatchObject({ code: 0, stdout: "(no changes)\n", stderr: "" });
  const json = await run([...args, "--json"]);
  expect(JSON.parse(json.stdout)).toMatchObject({ ids: ["2", "3"], report: "#2 already P0; #3 already P0\n" });
  expect(readFileSync(path, "utf8")).toBe(source);
});
