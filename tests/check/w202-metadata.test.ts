import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writer } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

const dir = tempDir("issuemd-w202-meta-");
const fixture = writer(dir);

test("a criteria-items record fingerprint is not a pinned commit hash", async () => {
  const path = fixture(canonical);
  // Give #3 two items so close writes a record frame.
  writeFileSync(join(dir, "b.md"), "**验收判据**：\n\n1. 甲。\n2. 乙。\n");
  expect((await run(["body", path, "3", "--body-file", join(dir, "b.md"), "--drop-criteria"])).code).toBe(0);
  expect((await run(["close", path, "3", "--status", "已修"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("criteria-items:v1");
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(report.diagnostics.warnings.filter((w: { code: string }) => w.code === "W202")).toEqual([]);
});

