import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 38 #195: after reopen, earlier `### 关闭复核记录 #N` frames stay as
// history; `show` of the open issue lists them, and a later close + note
// continues the numbering.

const dir = mkdtempSync(join(tmpdir(), "issuemd-r38-reopen-notes-"));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

test.skipIf(!archiveWrites)("close notes survive reopen, show lists them, and numbering continues at 1.2", async () => {
  const path = join(dir, "L.md");
  writeFileSync(path, readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8"));
  const body = join(dir, "b.md");
  writeFileSync(body, "**现象**：x\n\n**验收判据**：\n- y\n");
  expect((await run(["new", path, "--title", "t", "--body-file", body])).code).toBe(0);
  const first = await run(["close", path, "1", "--status", "已修", "--note", "first review"]);
  expect(first.code).toBe(0);
  expect(first.stderr).toContain("note: 1.1");
  expect((await run(["reopen", path, "1"])).code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text.match(/^### 关闭复核记录 #1（/gm)?.length).toBe(1);
  const shown = await run(["show", path, "1"]);
  expect(shown.code).toBe(0);
  expect(shown.stdout).toMatch(/#1 {2}未决/);
  expect(shown.stdout).toMatch(/关闭复核记录 1\.1 \(\d{4}-\d{2}-\d{2}, L\d+, before reopen\)\nfirst review/);
  expect((await run(["close", path, "1"])).code).toBe(0);
  const second = await run(["close", path, "1", "--note", "second review"]);
  expect(second.code).toBe(0);
  expect(second.stderr).toContain("note: 1.2");
  const after = (await run(["show", path, "1"])).stdout;
  expect(after).toMatch(/关闭复核记录 1\.1 \([^)]*\)\nfirst review/);
  expect(after).toMatch(/关闭复核记录 1\.2 \([^)]*\)\nsecond review/);
  expect((await run(["check", path])).code).toBe(0);
});
