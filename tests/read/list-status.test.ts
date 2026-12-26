import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { archiveWrites, canonical, tempDir, writer } from "../kit.js";

// Round 35 (#506): `--status` names rows, wherever they stand.

const fixture = writer(tempDir("issuemd-list-status-"), undefined, canonical);
const closedOnly = canonical.replace("| 1 | 已修 |", "| 1 | 历史词 |");
const inBoth = closedOnly.replace("| 2 | 未决 |", "| 2 | 历史词 |");
const list = async (text: string, ...args: string[]) => {
  const file = fixture(text);
  const plain = await run(["list", file, ...args]);
  const json = await run(["list", file, ...args, "--json"]);
  const out = JSON.parse(json.stdout);
  return { plain, code: json.code, table: out.table, rows: out.issues?.map((issue: { id: string; table?: string }) => [issue.id, issue.table]) };
};

test("an undeclared status is found in the closed table, in both, and beside another", async () => {
  expect(await list(closedOnly, "--status", "历史词")).toMatchObject({ code: 0, table: "all", rows: [["1", "closed"]] });
  expect(await list(inBoth, "--status", "历史词")).toMatchObject({ code: 0, rows: [["2", "open"], ["1", "closed"]] });
  const mixed = await list(closedOnly, "--status", "历史词,未决");
  expect(mixed.rows).toContainEqual(["1", "closed"]);
  expect(mixed.rows).toContainEqual(["2", "open"]);
  expect(mixed.plain.stdout).toContain("## 已关闭\n");
  const closed = await list(closedOnly, "--status", "已修,历史词");
  expect(new Set(closed.rows.map((row: string[]) => row[1]))).toEqual(new Set(["closed"]));
  // One table's rows need no header.
  expect(closed.plain.stdout).not.toContain("##");
  expect(closed.plain.stderr.match(/W220/gu)).toHaveLength(1);
});

test("--open and --closed narrow; a match left out is named", async () => {
  const open = await list(closedOnly, "--status", "历史词", "--open");
  expect(open).toMatchObject({ code: 1, table: "open", rows: [] });
  expect(open.plain.stderr).toBe("note: 1 matching row is in the closed table; drop --open to list it\n");
  expect(await list(inBoth, "--status", "历史词", "--closed")).toMatchObject({ code: 0, table: "closed", rows: [["1", undefined]] });
  expect((await list(canonical, "--status", "未决", "--closed")).plain.stderr).toContain("drop --closed");
});

test("without --status the open table is the default, --status \"\" included", async () => {
  const all = await list(canonical);
  expect(all.table).toBe("open");
  expect(await list(canonical, "--status", "")).toMatchObject({ code: 0, table: "open", rows: all.rows });
  const text = canonical.replace(/\| 1 \| 已修 \| P\d \|/u, "| 1 | 已修 | Q9 |");
  const priority = await list(text, "--priority", "Q9");
  expect(priority.code).toBe(1);
  expect(priority.plain.stderr).toContain("add --closed to list it");
});

test.skipIf(!archiveWrites)("a row whose status is an open one is not moved to the archive file", async () => {
  const file = fixture(canonical.replace("| 1 | 已修 |", "| 1 | 未决 |"));
  const before = readFileSync(file, "utf8");
  const refused = await run(["expunge", file, "1", "--dry-run"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("(E112)");
  expect(readFileSync(file, "utf8")).toBe(before);
  const range = await run(["expunge", file, "1-5", "--dry-run", "--json"]);
  expect(JSON.parse(range.stdout).leftInRange).toContainEqual({ id: "1", reason: "its status '未决' is an open one" });
});
