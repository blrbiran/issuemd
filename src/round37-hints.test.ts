import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { describeLock } from "./lock.js";

// Round 37 A3: hints written before round 36 still told callers to pick
// --keep-body/--drop-body, although a default close now backs a prose body
// up to <stem>.archive.md. Dry-run spoke in the past tense; the unlock hint
// nested shell quotes.

const root = mkdtempSync(join(tmpdir(), "issuemd-round37-hints-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fresh = (text = canonical) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return path;
};

test("#188: close --criteria on an open issue without --status no longer demands --keep-body/--drop-body", async () => {
  const path = fresh();
  const result = await run(["close", path, "2", "--criteria", "done"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("--status");
  expect(result.stderr).not.toContain("plus --keep-body to retain the body or --drop-body to delete it");
  expect(result.stderr).toContain("backed up to x.archive.md");
});

test("#195: body on a closed issue points at the default close, not --keep-body", async () => {
  const path = fresh();
  const file = join(root, `b${seq}.md`);
  writeFileSync(file, "x\n");
  const result = await run(["body", path, "1", "--body-file", file]);
  expect(result.code).toBe(2);
  expect(result.stderr).not.toContain("close again with --keep-body");
  expect(result.stderr).toContain("backs the body up to x.archive.md");
});

test("no-criteria refusal: --no-criteria alone is the way out (the default backs the body up)", async () => {
  const path = fresh(canonical.replace("**验收判据**：重启后保持上次宽度。\n", ""));
  const result = await run(["close", path, "2"]);
  expect(result.code).toBe(2);
  expect(result.stderr).not.toContain("--no-criteria --drop-body to leave the cell empty");
  expect(result.stderr).toContain("--no-criteria to leave the cell empty (the body is backed up to x.archive.md");
});

test("backslash-pipe refusal: --no-criteria alone keeps the body verbatim in the archive file", async () => {
  const path = fresh(canonical.replace("**验收判据**：重启后保持上次宽度。", "**验收判据**：运行 `a \\| b` 通过。"));
  const result = await run(["close", path, "2", "--criteria-from-body"]);
  expect(result.code).toBe(2);
  expect(result.stderr).not.toContain("--keep-body --no-criteria to keep the body verbatim in 附录");
  expect(result.stderr).toContain("--no-criteria");
  expect(result.stderr).toContain("x.archive.md");
});

test("close --dry-run says the body would be backed up", async () => {
  const path = fresh();
  const result = await run(["close", path, "2", "--criteria-from-body", "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("#2 body would be backed up to x.archive.md");
  expect(result.stderr).toContain("reopen would restore it");
  expect(result.stderr).not.toContain("body backed up to");
});

test("the dead-lock hint is one copy-pasteable command with proper quoting", () => {
  const hint = describeLock({ path: "/d/it's.md.lock", kind: "file", pid: 99999, host: "h", ageMs: 120_000, liveness: "dead" }, "/d/it's.md");
  expect(hint).toContain("issuemd unlock '/d/it'\\''s.md' --dry-run");
  expect(hint).toContain("issuemd unlock '/d/it'\\''s.md' --confirm");
  expect(hint).not.toContain("'issuemd unlock");
  expect(hint).not.toContain("'--confirm'");
});
