import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// #182: `body --body-file` is the only sanctioned way to rewrite a body, so a
// rewrite that drops criteria must be a hard refusal, not the advisory W261.
// `--drop-criteria` is the explicit opt-in.

const dir = mkdtempSync(join(tmpdir(), "issuemd-body-criteria-gate-"));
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
  // The canonical row starts with its own criterion; the fixture sets the
  // baseline body deliberately, so it opts in once.
  expect((await run(["body", path, "2", "--body-file", fixture(body), "--drop-criteria"])).code).toBe(0);
  return path;
}
const TWO = "**现象**：正文。\n\n**验收判据**\n\n1. 甲。\n2. 乙。\n";

test("clearing every criterion refuses and names the loss", async () => {
  const path = await ledger(TWO);
  const before = readFileSync(path, "utf8");
  const result = await run(["body", path, "2", "--body-file", fixture("**现象**：正文。\n\n**验收判据**\n")]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("would remove all 2 criteria items");
  expect(result.stderr).toContain("--drop-criteria");
  expect(result.stderr).toContain("甲。");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("dropping some criteria writes but names the loss", async () => {
  const path = await ledger(TWO);
  const result = await run(["body", path, "2", "--body-file", fixture("**验收判据**\n\n1. 甲。\n")]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("removed 1 of 2 criteria items");
  expect(result.stderr).toContain("乙。");
});

test("reordering the same items is not a loss", async () => {
  const path = await ledger(TWO);
  const result = await run(["body", path, "2", "--body-file", fixture("**验收判据**\n\n1. 乙。\n2. 甲。\n")]);
  expect(result.code).toBe(0);
});

test("--drop-criteria allows the removal and reports it", async () => {
  const path = await ledger(TWO);
  const result = await run(["body", path, "2", "--body-file", fixture("**现象**：正文。\n"), "--drop-criteria"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("removed 2 of 2 criteria items");
  const view = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(view.criteria).toBe("");
});

test("adding criteria is never blocked", async () => {
  const path = await ledger("**现象**：正文。\n");
  const result = await run(["body", path, "2", "--body-file", fixture("**验收判据**：1. 甲。\n")]);
  expect(result.code).toBe(0);
});

test("--append is not gated", async () => {
  const path = await ledger(TWO);
  const result = await run(["body", path, "2", "--append", "--body-file", fixture("**复核记录**：复测。\n")]);
  expect(result.code).toBe(0);
});

test("an empty body file is still a no-op, not a deletion", async () => {
  const path = await ledger(TWO);
  const before = readFileSync(path, "utf8");
  const result = await run(["body", path, "2", "--body-file", fixture("")]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("(no changes)");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("--drop-criteria only makes sense with a replacement body", async () => {
  const path = await ledger(TWO);
  const result = await run(["body", path, "2", "--append", "--body-file", fixture("x\n"), "--drop-criteria"]);
  expect(result.code).toBe(2);
});

test("an open issue with no criteria exposes empty fields (#182 judge 5)", async () => {
  const path = await ledger("**现象**：没有判据。\n");
  const view = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(view.criteria).toBe("");
  expect(view.criteriaItems).toEqual([]);
});