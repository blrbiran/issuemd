import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 39 §4.1 (#241): a numbered criteria item that lands under a non-criteria
// label is W281, and close refuses to promote the shortened list.

const dir = mkdtempSync(join(tmpdir(), "issuemd-round39-continuation-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
function fixture(text: string, name = `${++sequence}.md`): string {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}
async function ledger(body: string): Promise<string> {
  const path = fixture(canonical);
  expect((await run(["body", path, "2", "--body-file", fixture(body)])).code).toBe(0);
  return path;
}
type Warning = { code: string; message: string; id?: string; line: number };
async function warnings(path: string): Promise<Warning[]> {
  return JSON.parse((await run(["check", path, "--json"])).stdout).warnings;
}
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

const continued = "**验收判据**\n\n1. 甲。\n2. 乙。\n\n**复核记录**：说明。\n\n3. 丙。\n";

test("W281 when a numbered item continues the criteria under another label", async () => {
  const path = await ledger(continued);
  const found = (await warnings(path)).filter(({ code }) => code === "W281");
  expect(found).toHaveLength(1);
  expect(found[0]!.id).toBe("2");
  expect(found[0]!.message).toContain("**复核记录**");
  expect(found[0]!.message).toContain("3. 丙");
  expect(found[0]!.message).toContain("move the item into 验收判据 (renumbering it only hides it from the criteria)");
  const strict = await run(["check", path, "--strict"]);
  expect(strict.code).toBe(3);
});

test("close refuses while W281 applies", async () => {
  const path = await ledger(continued);
  const before = sha(path);
  const result = await run(["close", path, "2", "--keep-body", "--criteria-from-body"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("W281");
  expect(sha(path)).toBe(before);
});

test("default close refuses while W281 applies", async () => {
  const path = await ledger(continued);
  const before = sha(path);
  const result = await run(["close", path, "2"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("W281");
  expect(sha(path)).toBe(before);
});

test("reviewed --criteria TEXT still closes past W281", async () => {
  const path = await ledger(continued);
  const result = await run(["close", path, "2", "--status", "已修", "--criteria", "甲。；乙。；丙。", "--keep-body"]);
  expect(result.code).toBe(0);
});

test("no W281 when the list under the next label restarts at 1", async () => {
  const path = await ledger("**验收判据**\n\n1. 甲。\n2. 乙。\n\n**复核记录**：说明。\n\n1. x\n");
  expect((await warnings(path)).filter(({ code }) => code === "W281")).toHaveLength(0);
});

test("W281 looks only at the first non-criteria block after the criteria", async () => {
  const path = await ledger("**验收判据**\n\n1. 甲。\n2. 乙。\n\n**复核记录**：说明。\n\n**现象**：\n\n3. 丙。\n");
  expect((await warnings(path)).filter(({ code }) => code === "W281")).toHaveLength(0);
});

test("W268 hint does not suggest a label when numbered items follow", async () => {
  const path = await ledger("**验收判据**\n\n1. 甲。\n2. 乙。\n\n这段是说明。\n\n3. 丙。\n");
  const found = (await warnings(path)).filter(({ code }) => code === "W268");
  expect(found).toHaveLength(1);
  expect(found[0]!.message).not.toContain("label");
  expect(found[0]!.message).toContain("move");
});
