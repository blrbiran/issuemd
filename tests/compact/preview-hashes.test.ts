import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { inCommentSpan } from "../../src/round-stamps.js";
import { canonical, tempDir, archiveWrites, pinnedDate } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

// Round 41 A13 + A5: a preview with nothing to apply does not ask to apply it;
// --fix-hashes sees past a round stamp on the same line.

const root = tempDir("issuemd-round41-preview-");
let seq = 0;
const fixture = (text = canonical) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return path;
};

const emptyPreviews: [string, (path: string) => string[]][] = [
  ["reopen of an open id", (path) => ["reopen", path, "2", "--dry-run"]],
  ["sync --criteria-items", (path) => ["sync", path, "--criteria-items", "--dry-run"]],
  ["sync --fix-hashes", (path) => ["sync", path, "--fix-hashes", "--dry-run"]],
  ["adopt", (path) => ["adopt", path, "--dry-run"]],
];

for (const [name, argv] of emptyPreviews) {
  test(`${name}: a no-change preview says there is nothing to apply`, async () => {
    const path = fixture();
    const result = await run(argv(path));
    expect(result.code).toBe(0);
    expect(result.stdout.startsWith("(no changes)")).toBe(true);
    expect(result.stderr).toMatch(/snapshot: [0-9a-f]{16}(?:-[0-9a-f]{48})? \(no changes to apply\)/);
    expect(result.stderr).not.toContain("apply this reviewed operation");
    expect(result.stderr).not.toContain("next:");
    const json = JSON.parse((await run([...argv(path), "--json"])).stdout);
    expect(json.snapshot).toMatch(/^[0-9a-f]{16}$/);
    expect(json.nextCommand).toBeUndefined();
  });
}

test.skipIf(!archiveWrites)("prune --to-archive of a default-closed id: nothing to apply", async () => {
  const path = fixture();
  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  const result = await run(["prune", path, "2", "--to-archive", "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stdout.startsWith("(no changes)")).toBe(true);
  expect(result.stderr).not.toContain("apply this reviewed operation");
  expect(result.stderr).not.toContain("next:");
});

test("inCommentSpan tests the column against the line's comments", () => {
  const line = "a 1a2b3c4d b <!-- issuemd:seq 1 2026-12-03 --> c";
  expect(inCommentSpan(line, 3)).toBe(false);
  expect(inCommentSpan(line, line.indexOf("<!--") + 1)).toBe(true);
  expect(inCommentSpan(line, line.indexOf("seq") + 1)).toBe(true);
  expect(inCommentSpan(line, line.length)).toBe(false);
  expect(inCommentSpan("x <!-- open 1a2b3c4d", 12)).toBe(true);
  expect(inCommentSpan("tail 1a2b3c4d --> after", 6, true)).toBe(true);
  // Round 74: with no comment open above, a stray --> is text (S75 bug 3).
  expect(inCommentSpan("tail 1a2b3c4d --> after", 6)).toBe(false);
});

