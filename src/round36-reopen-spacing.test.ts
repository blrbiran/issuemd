import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Reopen that appends `**关闭时判据**` keeps one blank above it and the blank
// separator before the next issue heading (pre-existing spacing bug).

const dir = mkdtempSync(join(tmpdir(), "issuemd-r36-spacing-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");

test("reopen with a differing closed criterion keeps the separators", async () => {
  const path = join(dir, "L.md");
  writeFileSync(path, template);
  const body = join(dir, "b.md");
  writeFileSync(body, "**背景**：p\n\n**验收判据**\n- a\n");
  expect((await run(["new", path, "--title", "t1", "--body-file", body])).code).toBe(0);
  expect((await run(["new", path, "--title", "t2", "--body-file", body])).code).toBe(0);
  expect((await run(["close", path, "1", "--status", "已修", "--criteria", "不同的判据", "--keep-body"])).code).toBe(0);
  expect((await run(["reopen", path, "1"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("- a\n\n**关闭时判据**：不同的判据\n\n### Issue 2: t2");
});
