import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writer } from "../kit.js";

// Round 39 §4.1 (#241): a numbered criteria item that lands under a non-criteria
// label is W281, and close refuses to promote the shortened list.

const dir = tempDir("issuemd-round39-continuation-");
const fixture = writer(dir);
async function ledger(body: string): Promise<string> {
  const path = fixture(canonical);
  expect((await run(["body", path, "2", "--body-file", fixture(body)])).code).toBe(0);
  return path;
}
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

const continued = "**验收判据**\n\n1. 甲。\n2. 乙。\n\n**复核记录**：说明。\n\n3. 丙。\n";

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

