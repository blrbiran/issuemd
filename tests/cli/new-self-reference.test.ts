import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { tempDir } from "../kit.js";

const dir = tempDir("issuemd-new-self-ref-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
let sequence = 0;
function fixture(content: string): string {
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, content);
  return path;
}
function body(content: string): string {
  const path = join(dir, `body-${++sequence}.txt`);
  writeFileSync(path, content);
  return path;
}

// The candidate ledger (the new body already inserted) recomputed the prose
// ceiling, so a body that mentions its own id reserved that id against itself
// (dogfood #154): `new --body-file <mentions #1>` failed on an empty ledger.
test("a new body that mentions its own id still creates the issue", async () => {
  const path = fixture(`${template}\n`);
  const created = await run(["new", path, "--title", "self reference", "--body-file", body(
    "**现象**：本条 #1 尚未实现。\n\n**验收判据**：1. works\n",
  )]);
  expect(created.code).toBe(0);
  expect(created.stdout.trim()).toBe("1");
});

// Round 35 (#171): W271 tells the user to register a prose-reserved id; an
// explicit --id now does that (with a note) instead of refusing.

