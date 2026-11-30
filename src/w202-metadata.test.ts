import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-w202-meta-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text: string) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };

test("a criteria-items record fingerprint is not a pinned commit hash", async () => {
  const path = fixture(canonical);
  // Give #3 two items so close writes a record frame.
  writeFileSync(join(dir, "b.md"), "**验收判据**：\n\n1. 甲。\n2. 乙。\n");
  expect((await run(["body", path, "3", "--body-file", join(dir, "b.md"), "--drop-criteria"])).code).toBe(0);
  expect((await run(["close", path, "3", "--status", "已修"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("criteria-items:v1");
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(report.warnings.filter((w: { code: string }) => w.code === "W202")).toEqual([]);
});

test("a metadata line with visible text beside it still reports W202", async () => {
  const path = fixture(canonical.replace("## 正文", "<!-- issuemd:limits: x --> abcdef1234567\n\n## 正文"));
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(report.warnings.some((w: { code: string; message: string }) => w.code === "W202" && w.message.includes("abcdef1234567"))).toBe(true);
});