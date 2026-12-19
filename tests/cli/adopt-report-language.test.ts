/**
 * Round 11 §8 (D1, #429) and §3 (#426): adopt's report and refusals are CLI
 * prose, English for every ledger, while the words it quotes stay as the
 * ledger spells them; a role spelled twice is merged like any duplicate.
 */
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { tempDir } from "../kit.js";

const HAN = /[\u3400-\u9fff]/u;

test("an undeclared English hand ledger: the structure and the report are English (#429)", async () => {
  const dir = tempDir("issuemd-adopt-report-");
  const path = join(dir, "l.md");
  writeFileSync(path, "# Proj\n\n## Open\n\n| # | Status | Summary |\n|---|---|---|\n| 1 | Open | Login fails |\n| 2 | Shipped | Export |\n\n## Details\n\n### Issue 1: Login fails\n\n**Symptom**: blank page\n");
  const preview = await run(["adopt", path, "--dry-run", "--json"]);
  expect(preview.code, preview.stderr).toBe(0);
  const { report } = JSON.parse(preview.stdout) as { report: string };
  expect(report).toContain("Mechanical changes:");
  expect(report).toContain("Defaults to review (written when applied)");
  expect(HAN.test(report), report).toBe(false);
  const reportFile = join(dir, "report.txt");
  const applied = await run(["adopt", path, "--report", reportFile]);
  expect(applied.code, applied.stderr).toBe(0);
  expect(HAN.test(readFileSync(reportFile, "utf8"))).toBe(false);
  expect(readFileSync(path, "utf8")).toContain("## How to use");
});

test("a Chinese ledger's report is English and quotes its words as written", async () => {
  const dir = tempDir("issuemd-adopt-report-");
  const path = join(dir, "l.md");
  writeFileSync(path, "# 项目\n\n## 待处理\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 开发中 | 登录失败 |\n");
  const preview = await run(["adopt", path, "--dry-run"]);
  expect(preview.code, preview.stderr).toBe(0);
  expect(preview.stdout).toContain("Mechanical changes:");
  expect(preview.stdout).toContain("status '开发中' is not in the vocabulary: added to 状态口径 as open (a common open word)");
  expect(preview.stdout).toContain("preview with --status-class 开发中=closed");
});

test("an English ledger with a Chinese duplicate of its index merges its rows (#426)", async () => {
  const dir = tempDir("issuemd-adopt-report-");
  const path = join(dir, "l.md");
  expect((await run(["new", path, "--title", "Base", "--criteria", "Ok", "--create"])).code).toBe(0);
  writeFileSync(path, `${readFileSync(path, "utf8")}\n## 索引\n\n| # | Status | P | Summary |\n|---|---|---|---|\n| 9 | Open | P2 | Stray |\n`);
  const precheck = await run(["check", path]);
  expect(precheck.stdout).toContain("Duplicate section: 索引 (same role as Index at L");
  const adopted = await run(["adopt", path]);
  expect(adopted.code, adopted.stderr).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).not.toContain("## 索引");
  expect(text).toContain("| 9 | Open | P2 | Stray |");
  expect((await run(["check", path])).stdout).toContain("0 errors");
});
