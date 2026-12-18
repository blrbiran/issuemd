import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { tempDir } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 38 batch 1: close --keep-body writes the criteria-items record.

const dir = tempDir("issuemd-r38-keep-body-record-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
let seq = 0;
const write = (name: string, text: string) => { const p = join(dir, name); writeFileSync(p, text); return p; };
async function ledgerWith(body: string): Promise<string> {
  const path = write(`${++seq}.md`, template);
  const bodyFile = write(`b-${++seq}.md`, body);
  expect((await run(["new", path, "--title", "t1", "--body-file", bodyFile])).code).toBe(0);
  return path;
}

// --keep-body writes the criteria-items record like default close.
test("close --criteria-from-body --keep-body writes the criteria-items record (no W274)", async () => {
  const path = await ledgerWith("**现象**\n\nx\n\n**验收判据**\n\n1. 甲\n2. 乙\n");
  const closed = await run(["close", path, "1", "--criteria-from-body", "--keep-body"]);
  expect(closed.code).toBe(0);
  const checked = await run(["check", path]);
  expect(checked.stdout + checked.stderr).not.toContain("W274");
  expect(readFileSync(path, "utf8")).toContain("criteria-items");
  // Reopen reclaims both the kept body and the record.
  const reopened = await run(["reopen", path, "1"]);
  expect(reopened.code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).not.toContain("criteria-items");
  expect(text).toContain("**验收判据**\n\n1. 甲\n2. 乙\n");
  const after = await run(["check", path]);
  expect(after.code).toBe(0);
});
