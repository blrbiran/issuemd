import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-close-receipt-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const canonicalCopy = () => { const p = join(dir, `${++seq}.md`); writeFileSync(p, canonical); return p; };

test("close reports the body lines it removes", async () => {
  const removed = await run(["close", canonicalCopy(), "3", "--status", "已修", "--dry-run", "--drop-body"]);
  expect(removed.code).toBe(0);
  expect(removed.stderr).toContain("removed 6 body line(s)");
  // Round 35 D1: --drop-body is the explicit choice, so no keep-body hint.
  expect(removed.stderr).not.toContain("use --keep-body");
});

test("close --keep-body reports what it kept instead", async () => {
  const kept = await run(["close", canonicalCopy(), "3", "--status", "已修", "--keep-body", "--dry-run"]);
  expect(kept.code).toBe(0);
  expect(kept.stderr).toContain("kept 6 body line(s)");
  expect(kept.stderr).not.toContain("removed 6 body line(s)");
});

test("the notice also appears on the real write", async () => {
  const path = canonicalCopy();
  const result = await run(["close", path, "3", "--status", "已修", "--drop-body"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("removed 6 body line(s)");
});