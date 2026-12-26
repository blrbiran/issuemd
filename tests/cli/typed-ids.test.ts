import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { listTypedIds, readTypedIds } from "../../src/typed-ids.js";
import { archiveWrites, canonical, tempDir, writer } from "../kit.js";

// Round 35 (#511, #524): an id typed on the command line has one spelling and
// one list grammar, whichever verb or option reads it.

const fixture = writer(tempDir("issuemd-typed-ids-"), undefined, canonical);

test("the list reader: single ids, ranges, spaces; every fault is named", () => {
  expect(readTypedIds(["1,5", "22a", "7-20, 30"])).toEqual({ singles: ["1", "5", "22a", "30"], ranges: [{ start: 7, end: 20, suffix: "" }] });
  // The tables print a range with an en dash; pasting it back works.
  expect(readTypedIds(["7–20"])).toEqual({ singles: [], ranges: [{ start: 7, end: 20, suffix: "" }] });
  for (const bad of ["1,,5", ",1", "1-3,", ","]) expect(readTypedIds([bad]), bad).toEqual({ problem: expect.stringContaining("empty item") });
  expect(readTypedIds([""])).toEqual({ problem: "an id is empty" });
  for (const bad of ["01", "001", "01a", "01-01", "7-020"]) expect(readTypedIds([bad]), bad).toEqual({ problem: expect.stringContaining("no leading zeros") });
  for (const bad of ["x", "5-3", "0", "1a-3", "#5"]) expect(readTypedIds([bad]), bad).toEqual({ problem: expect.stringContaining("is not an issue id") });
  expect(listTypedIds(["5-7,6,2", "3a"])).toEqual({ ids: [2, "3a", 5, 6, 7] });
  expect(listTypedIds(["3a"], true)).toEqual({ problem: expect.stringContaining("suffix") });
  expect(listTypedIds(["1-9007199254740991"])).toEqual({ problem: expect.stringContaining("at most") });
});

const lists: [string, (list: string) => string[]][] = [
  ["compact --closed-records --ids", (list) => ["compact", "FILE", "--closed-records", "--ids", list]],
  ["sync --expunged --ids", (list) => ["sync", "FILE", "--expunged", "--ids", list]],
  ["sync --skipped --ids", (list) => ["sync", "FILE", "--skipped", "--ids", list]],
  ["sync --merge-nearby --ids", (list) => ["sync", "FILE", "--merge-nearby", "--ids", list]],
  ["expunge", (list) => ["expunge", "FILE", list]],
];
test.each(lists)("%s refuses an empty item and a leading zero", async (_name, argv) => {
  const file = fixture();
  for (const [list, why] of [["1,,5", "empty item"], [",1", "empty item"], ["1-3,", "empty item"], [",", "empty item"], ["01", "no leading zeros (1)"], ["01-01", "no leading zeros (1-1)"]] as const) {
    const result = await run([...argv(list).map((word) => word === "FILE" ? file : word), "--dry-run", "--json"]);
    expect({ list, code: result.code }).toEqual({ list, code: 2 });
    expect(JSON.parse(result.stdout).error).toContain(why);
  }
  expect(readFileSync(file, "utf8")).toBe(canonical);
});

test.each<string[]>([
  ["show", "01"], ["show", "01-05"], ["close", "3", "02"], ["reopen", "01"], ["status", "02", "观察"], ["priority", "02", "P1"], ["rename", "02", "T"],
  ["body", "02", "--from-archive"], ["criteria", "02", "--criteria", "c"], ["narrow", "02", "--note", "n"], ["split", "02"], ["prune", "01"],
  ["relate", "2", "--depends-on", "3a", "--remove"], ["new", "--title", "T", "--id", "021"], ["limits", "--id", "02"],
])("a leading zero is refused before the ledger is asked: %s %s", async (...argv) => {
  const [verb, ...rest] = argv as [string, ...string[]];
  const file = fixture();
  if (verb === "relate") rest[0] = "02";
  const result = await run([verb, file, ...rest]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain(`issuemd ${verb}: `);
  expect(result.stderr).toContain("no leading zeros");
  expect(readFileSync(file, "utf8")).toBe(canonical);
});

test("a title or a status may start with zero; only ids are judged", async () => {
  const file = fixture();
  expect((await run(["rename", file, "2", "07 mode", "--dry-run"])).code).toBe(0);
  const status = await run(["status", file, "2", "01"]);
  expect(status.stderr).not.toContain("leading zeros");
});

test("a ledger that spells 01 is still read as #1", async () => {
  const file = writer(tempDir("issuemd-typed-ids-stored-"), undefined, canonical.replace("| 1 | 已修", "| 01 | 已修"))();
  expect((await run(["check", file])).code).toBe(0);
  expect((await run(["show", file, "1"])).code).toBe(0);
});

test.skipIf(!archiveWrites)("a valid list still moves rows and leaves what a range passes over", async () => {
  const result = await run(["expunge", fixture(), "1-3, 5", "--dry-run", "--json"]);
  expect(result.code, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout).ids).toEqual(["1", "5"]);
});

test("--depends-on says the same about a leading zero", async () => {
  const refused = await run(["relate", "nowhere.md", "3", "--depends-on", "04", "--dry-run"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("ids have no leading zeros (4)");
});
