import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { tempDir, writer } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

const dir = tempDir("issuemd-review-fixes-");
const fixture = writer(dir);

// 1. new --id self-reference must not index the pre-write ledger with a candidate line.
// Round 35 (#171): a body citing its own new id is accepted with --id, as it
// already was with default allocation; the long-body crash must stay fixed.

// 2. JSON receipts keep metadata on the keep-body and dry-run paths.
test("close --keep-body --json keeps dryRun, snapshot, report and plan", async () => {
  const path = fixture();
  const json = JSON.parse((await run(["close", path, "3", "--status", "已修", "--note", "review", "--keep-body", "--dry-run", "--json"])).stdout);
  expect(json.dryRun).toBe(true);
  expect(json.snapshot).toBe(JSON.parse((await run(["show", path, "3", "--json"])).stdout).snapshot);
  expect(json.plan).toMatch(/^v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64}$/);
  expect(json.report).toContain("kept 6 body line(s)");
  expect(json.diff).toContain("+");
});

test("a real keep-body close reports its post-write snapshot", async () => {
  const path = fixture();
  const json = JSON.parse((await run(["close", path, "3", "--keep-body", "--json"])).stdout);
  expect(json.dryRun).toBe(false);
  expect(json.snapshot).toBe(JSON.parse((await run(["show", path, "3", "--json"])).stdout).snapshot);
  expect(json.report).toContain("kept 6 body line(s)");
});

// 3. Pre-dispatch usage failures still carry the envelope.
test("a stray option and a bad snapshot on a write still emit JSON", async () => {
  const path = fixture();
  const stray = await run(["close", path, "2", "--json", "--title", "x", "--drop-body"]);
  expect(stray.code).toBe(2);
  expect(JSON.parse(stray.stdout)).toMatchObject({ ok: false, command: "close" });
  const bad = await run(["close", path, "2", "--json", "--if-unchanged", "zzz", "--drop-body"]);
  expect(bad.code).toBe(2);
  expect(JSON.parse(bad.stdout).ok).toBe(false);
});

// 4. Closed-note append ownership.
test("a note containing a literal appendix heading does not poison the next append", async () => {
  const path = fixture();
  expect((await run(["close", path, "1", "--note", "## 附录" , "--drop-body"])).code).toBe(0);
  const second = await run(["close", path, "1", "--note", "second", "--drop-body"]);
  expect(second.code).toBe(0);
  expect(second.stderr).toContain("note: 1.2");
});

// 5. Two empty canonical blocks: refuse rather than guess the destination.

// 6. find must not claim complete coverage it did not have.

// 7. Archived preambles.
test("a kept-body archive keeps the first payload line in its preamble", async () => {
  const path = fixture();
  writeFileSync(join(dir, "pre.md"), "first\n\nsecond\n\n**验收判据**：y\n");
  await run(["new", path, "--title", "pre", "--body-file", join(dir, "pre.md")]);
  expect((await run(["close", path, "21", "--keep-body"])).code).toBe(0);
  const view = JSON.parse((await run(["show", path, "21", "--json"])).stdout);
  expect(view.preamble).toBe("first\n\nsecond");
});

test("list --closed --with-body reports an archived preamble", async () => {
  const path = fixture();
  writeFileSync(join(dir, "pre2.md"), "alpha\n\n**验收判据**：y\n");
  await run(["new", path, "--title", "pre2", "--body-file", join(dir, "pre2.md")]);
  await run(["close", path, "21", "--keep-body"]);
  const listed = JSON.parse((await run(["list", path, "--closed", "--json", "--with-body", "--fields", "all"])).stdout);
  const row = listed.issues.find((issue: { ids: string[] }) => issue.ids.includes("21"));
  expect(row.preamble).toBe("alpha");
});

// Minor: wording for --no-criteria.
