import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { inCommentSpan } from "./round-stamps.js";

// Round 41 A13 + A5: a preview with nothing to apply does not ask to apply it;
// --fix-hashes sees past a round stamp on the same line.

const root = mkdtempSync(join(tmpdir(), "issuemd-round41-preview-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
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

test("prune --to-archive of a default-closed id: nothing to apply", async () => {
  const path = fixture();
  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  const result = await run(["prune", path, "2", "--to-archive", "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stdout.startsWith("(no changes)")).toBe(true);
  expect(result.stderr).not.toContain("apply this reviewed operation");
  expect(result.stderr).not.toContain("next:");
});

test("a preview with changes keeps its apply hint and next:", async () => {
  const path = fixture();
  const result = await run(["close", path, "2", "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stdout).not.toStartWith("(no changes)");
  expect(result.stderr).toContain("apply this reviewed operation");
  expect(result.stderr).toContain("next: ");
});

test("inCommentSpan tests the column against the line's comments", () => {
  const line = "a 1a2b3c4d b <!-- issuemd:seq 1 2026-12-03 --> c";
  expect(inCommentSpan(line, 3)).toBe(false);
  expect(inCommentSpan(line, line.indexOf("<!--") + 1)).toBe(true);
  expect(inCommentSpan(line, line.indexOf("seq") + 1)).toBe(true);
  expect(inCommentSpan(line, line.length)).toBe(false);
  expect(inCommentSpan("x <!-- open 1a2b3c4d", 12)).toBe(true);
  expect(inCommentSpan("tail 1a2b3c4d --> after", 6)).toBe(true);
});

test("fix-hashes wraps a hash on a stamped label line and keeps the stamp", async () => {
  const stamped = "**复核记录（z）**：修复在 1a2b3c4d 提交。 <!-- issuemd:seq 1 2026-12-03 -->";
  const text = canonical.replace(/(### Issue 2[^\n]*\n(?:[^\n]*\n)*?)(\*\*现象\*\*)/, `$1${stamped}\n\n$2`);
  expect(text).not.toBe(canonical);
  const path = fixture(text);
  const result = await run(["sync", path, "--fix-hashes"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("wrapped W202");
  const after = readFileSync(path, "utf8");
  expect(after).toContain("修复在 `1a2b3c4d` 提交。 <!-- issuemd:seq 1 2026-12-03 -->");
});

test("fix-hashes still skips a hash inside the comment", async () => {
  const text = canonical.replace(/(### Issue 2[^\n]*\n(?:[^\n]*\n)*?)(\*\*现象\*\*)/, "$1正文 <!-- see 1a2b3c4d -->\n\n$2");
  const path = fixture(text);
  const result = await run(["sync", path, "--fix-hashes"]);
  expect(readFileSync(path, "utf8")).toContain("<!-- see 1a2b3c4d -->");
  expect(result.stderr).toMatch(/skipped W202.*HTML comment text/);
});
