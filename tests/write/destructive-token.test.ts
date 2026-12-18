import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, printedToken, tempDir } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// #308/S3b: a content-only snapshot must not authorize a delete. A preview's
// full S-I also binds the file, its inputs and the reviewed operation.

const dir = tempDir("issuemd-destructive-token-");
let sequence = 0;
const ledger = (text = canonical) => {
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, text);
  return path;
};
const bytes = (path: string) => readFileSync(path, "utf8");
const tokenOf = (text: string) => {
  const full = printedToken(text);
  expect(full).toMatch(/^[0-9a-f]{16}-[0-9a-f]{48}/u);
  return { full, bare: full.slice(0, 16) };
};

test("body --drop-block refuses a bare content snapshot and accepts the preview's S-I", async () => {
  const path = ledger();
  const before = bytes(path);
  const preview = await run(["body", path, "2", "--drop-block", "根因", "--dry-run"]);
  expect(preview.code).toBe(0);
  const { full, bare } = tokenOf(preview.stdout + preview.stderr);
  const refused = await run(["body", path, "2", "--drop-block", "根因", "--if-unchanged", bare]);
  expect(refused.code).toBe(4);
  expect(refused.stderr).toContain("full S-I token");
  const old = await run(["body", path, "2", "--drop-block", "根因", "--if-unchanged", `${bare}-0123456789abcdef`]);
  expect(old.code).toBe(4);
  expect(old.stderr).toContain("E132 this preview came from an older build");
  expect(bytes(path)).toBe(before);
  expect((await run(["body", path, "2", "--drop-block", "根因", "--if-unchanged", full])).code).toBe(0);
});

test("section --drop refuses a bare snapshot and accepts S-I", async () => {
  const path = ledger(canonical.replace("## 附录", "## 备注\n\n临时内容。\n\n## 附录"));
  const before = bytes(path);
  const preview = await run(["section", path, "## 备注", "--drop", "--dry-run"]);
  expect(preview.code).toBe(0);
  const { full, bare } = tokenOf(preview.stdout + preview.stderr);
  expect((await run(["section", path, "## 备注", "--drop", "--if-unchanged", bare])).code).toBe(4);
  expect(bytes(path)).toBe(before);
  expect((await run(["section", path, "## 备注", "--drop", "--if-unchanged", full])).code).toBe(0);
});

test("expunge refuses a bare snapshot and accepts S-I", async () => {
  const path = ledger();
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "x", "--keep-body"])).code).toBe(0);
  const before = bytes(path);
  const to = join(dir, "rows.md");
  const preview = await run(["expunge", path, "2", "--to", to, "--dry-run"]);
  expect(preview.code).toBe(0);
  const { full, bare } = tokenOf(preview.stdout + preview.stderr);
  expect((await run(["expunge", path, "2", "--to", to, "--if-unchanged", bare])).code).toBe(4);
  expect(bytes(path)).toBe(before);
  expect(existsSync(to)).toBe(false);
  expect((await run(["expunge", path, "2", "--to", to, "--if-unchanged", full])).code).toBe(0);
  expect(existsSync(to)).toBe(true);
});

test("prune --confirm refuses a bare snapshot and accepts S-I", async () => {
  const path = ledger();
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "x", "--keep-body"])).code).toBe(0);
  const before = bytes(path);
  const preview = await run(["prune", path, "2", "--dry-run"]);
  expect(preview.code).toBe(0);
  const { full, bare } = tokenOf(preview.stdout + preview.stderr);
  expect((await run(["prune", path, "2", "--confirm", "--if-unchanged", bare])).code).toBe(4);
  expect(bytes(path)).toBe(before);
  expect((await run(["prune", path, "2", "--confirm", "--if-unchanged", full])).code).toBe(0);
});

test("a non-destructive write still accepts the bare content snapshot", async () => {
  const path = ledger();
  const preview = await run(["status", path, "2", "观察", "--dry-run"]);
  expect(preview.code).toBe(0);
  const { bare } = tokenOf(preview.stdout + preview.stderr);
  expect((await run(["status", path, "2", "观察", "--if-unchanged", bare])).code).toBe(0);
});
// #308: a preview with --keep-body + criteria A, applied with --drop-body +
// criteria B through the bare snapshot, wrote unreviewed options and deleted
// the body with no backup. The destructive property is the plan's, not the
// verb's, so close now demands the S-I the preview printed.
test("close --drop-body refuses a bare snapshot and accepts the preview's S-I", async () => {
  const path = ledger(canonical + "\n### Issue 2: 导出\n\n**现场**\nprose text\n\n**验收判据**\n1. A\n");
  const before = bytes(path);
  const preview = await run(["close", path, "2", "--status", "已修", "--drop-body", "--dry-run"]);
  expect(preview.code).toBe(0);
  const { full, bare } = tokenOf(preview.stdout + preview.stderr);
  const refused = await run(["close", path, "2", "--status", "已修", "--drop-body", "--if-unchanged", bare]);
  expect(refused.code).toBe(4);
  expect(bytes(path)).toBe(before);
  expect((await run(["close", path, "2", "--status", "已修", "--drop-body", "--if-unchanged", full])).code).toBe(0);
});

test("a --keep-body preview cannot be applied with --drop-body through a bare snapshot", async () => {
  const path = ledger(canonical + "\n### Issue 2: 导出\n\n**现场**\nprose text\n\n**验收判据**\n1. A\n");
  const before = bytes(path);
  const preview = await run(["close", path, "2", "--status", "已修", "--keep-body", "--dry-run"]);
  expect(preview.code).toBe(0);
  const { bare } = tokenOf(preview.stdout + preview.stderr);
  // The exact hole from the report: the preview reviewed keep-body + criteria
  // A; the apply silently drops the body and stores criteria B.
  const refused = await run(["close", path, "2", "--status", "已修", "--drop-body", "--criteria", "B", "--if-unchanged", bare]);
  expect(refused.code).toBe(4);
  expect(bytes(path)).toBe(before);
});

test("close --criteria that rewrites the cell refuses a bare snapshot", async () => {
  const path = ledger();
  const before = bytes(path);
  const preview = await run(["close", path, "2", "--status", "已修", "--criteria", "reviewed", "--keep-body", "--dry-run"]);
  expect(preview.code).toBe(0);
  const { bare } = tokenOf(preview.stdout + preview.stderr);
  const refused = await run(["close", path, "2", "--status", "已修", "--criteria", "UNREVIEWED", "--keep-body", "--if-unchanged", bare]);
  expect(refused.code).toBe(4);
  expect(bytes(path)).toBe(before);
});

test("a default close (criteria promoted from the body) keeps applying with no preview", async () => {
  const path = ledger(canonical + "\n### Issue 2: 导出\n\n**现场**\nprose text\n\n**验收判据**\n1. A\n");
  expect((await run(["close", path, "2", "--status", "已修", "--keep-body"])).code).toBe(0);
});

test("a criteria correction on an already closed row refuses a bare snapshot", async () => {
  const path = ledger();
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "first", "--keep-body"])).code).toBe(0);
  const preview = await run(["close", path, "2", "--criteria", "second", "--dry-run"]);
  expect(preview.code).toBe(0);
  const { full, bare } = tokenOf(preview.stdout + preview.stderr);
  const before = bytes(path);
  expect((await run(["close", path, "2", "--criteria", "second", "--if-unchanged", bare])).code).toBe(4);
  expect(bytes(path)).toBe(before);
  expect((await run(["close", path, "2", "--criteria", "second", "--if-unchanged", full])).code).toBe(0);
  expect(bytes(path)).toContain("second");
});
