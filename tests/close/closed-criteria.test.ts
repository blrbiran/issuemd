// 2026-12-18 (#188 overturned): `close ID --criteria TEXT` closes an open
// issue with the default closed status, and the `criteria` verb corrects a
// closed issue's table cell exactly as `close ID --criteria` does.
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, tempDir, writerInDirs } from "../kit.js";

const starter = readFileSync(new URL("../../TEMPLATE.md", import.meta.url), "utf8");
const fixture = writerInDirs(tempDir("issuemd-closed-criteria-"), "ledger.md", starter);
const rowOf = (file: string, id: string) => readFileSync(file, "utf8").split("\n").find((line) => line.startsWith(`| ${id} |`))!;
const cellOf = (file: string, id: string) => rowOf(file, id).split(" | ")[4]!.replace(/ ?<!-- issuemd:archived kind=record [^>]+-->/u, "").replace(/ \|$/u, "");

async function ledger(body = "**Problem**: p\n\n**Acceptance criteria**:\n\n- a\n- b\n") {
  const file = fixture();
  const path = join(dirname(file), "b.md");
  writeFileSync(path, body);
  expect((await run(["new", file, "--title", "t", "--body-file", path])).code).toBe(0);
  return file;
}

test("close --criteria without --status closes with the default closed status", async () => {
  const file = await ledger();
  const closed = await run(["close", file, "1", "--criteria", "verified by hand"]);
  expect(closed.code).toBe(0);
  expect(rowOf(file, "1")).toStartWith("| 1 | Fixed | P2 | t | verified by hand");
  expect((await run(["check", file, "--strict"])).code).toBe(0);
});

test("criteria replaces a closed issue's cell; list items join with ；", async () => {
  const file = await ledger("**Problem**: p\n");
  expect((await run(["close", file, "1", "--criteria", "first"])).code).toBe(0);
  const list = join(dirname(file), "c.md");
  writeFileSync(list, "- one\n- two\n");
  const preview = await run(["criteria", file, "1", "--criteria-file", list, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect((await run(["criteria", file, "1", "--criteria-file", list])).code).toBe(0);
  expect(cellOf(file, "1")).toBe("one；two");
  expect((await run(["check", file, "--strict"])).code).toBe(0);
});

test("item edits on a closed issue name the whole-cell replacement", async () => {
  const file = await ledger("**Problem**: p\n");
  expect((await run(["close", file, "1", "--criteria", "first"])).code).toBe(0);
  const refused = await run(["criteria", file, "1", "--add-item", "x", "--dry-run"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("replace them whole");
});

test.skipIf(!archiveWrites)("archived criteria still need --replace-archived-criteria, on criteria as on close", async () => {
  const file = await ledger();
  expect((await run(["close", file, "1"])).code).toBe(0);
  const before = readFileSync(file);
  const refused = await run(["criteria", file, "1", "--criteria", "new"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("--replace-archived-criteria");
  expect(readFileSync(file)).toEqual(before);
  expect((await run(["criteria", file, "1", "--criteria", "new", "--replace-archived-criteria"])).code).toBe(0);
  expect(cellOf(file, "1")).toBe("new");
  expect((await run(["criteria", file, "1", "--criteria", "x", "--replace-archived-criteria", "--dry-run"])).code).toBe(0);
});

test("--replace-archived-criteria on an open issue is refused", async () => {
  const file = await ledger();
  const refused = await run(["criteria", file, "1", "--criteria", "x", "--replace-archived-criteria", "--dry-run"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("applies to a closed issue");
});
