/**
 * Round 10 §5 phase C: a ledger started from the English template stays
 * English through the everyday verbs — no CJK ideograph and no fullwidth
 * punctuation except the language-neutral item separator `；` (review B3)
 * reaches the ledger or its companion archive.
 */
import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { applyReviewed } from "../reviewed-write.js";
import { archiveWrites, tempDir } from "../kit.js";

const NOT_ENGLISH = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uff1a\uff1c-\uffef]/u;

async function cli(...argv: string[]) {
  const out = argv.includes("--if-unchanged") || !needsReview(argv) ? await run(argv) : await applyReviewed(argv);
  expect(out.code, `${argv.join(" ")}\n${out.stderr}`).toBe(0);
  return out;
}
const needsReview = (argv: string[]) => argv[0] === "narrow" || (argv[0] === "body" && argv.includes("--drop-block"));

function english(path: string) {
  for (const file of [path, path.replace(/\.md$/, ".archive.md")]) {
    if (!existsSync(file)) continue;
    const offenders = readFileSync(file, "utf8").split("\n").map((line, at) => [at + 1, line] as const).filter(([, line]) => NOT_ENGLISH.test(line));
    expect(offenders.map(([at, line]) => `${file.split("/").at(-1)}:${at}: ${line}`)).toEqual([]);
  }
}

test("the English starter stays English through new, criteria, body, narrow, close, reopen and compact", async () => {
  const dir = tempDir("issuemd-english-ledger-");
  const path = join(dir, "issues.md");
  await cli("new", path, "--title", "Login page is blank", "--criteria", "Reload shows the form", "--create");
  await cli("new", path, "--title", "Export drops rows", "--criteria", "1. Rows survive；2. Order kept");
  await cli("new", path, "--title", "Slow list");
  const body = join(dir, "body.md");
  writeFileSync(body, "**Symptom**: scrolling stutters\n\n**Acceptance criteria**: 60 fps\n");
  await cli("body", path, "3", "--body-file", body);
  const note = join(dir, "note.md");
  writeFileSync(note, "Measured 48 fps on the old laptop.\n");
  await cli("body", path, "3", "--append", "--body-file", note);
  await cli("narrow", path, "3", "--criteria", "55 fps", "--note", "Staging review");
  english(path);
  expect(readFileSync(path, "utf8")).toContain("## Details");

  await cli("close", path, "1");
  await cli("close", path, "2");
  await cli("close", path, "3", "--status", "Deferred", "--criteria", "Waiting for the new renderer");
  await cli("close", path, "1", "--note", "Verified in production");
  english(path);
  await cli("reopen", path, "3");
  await cli("reopen", path, "2");
  english(path);
  const check = await run(["check", path, "--json"]);
  expect(JSON.parse(check.stdout).diagnostics.errors).toEqual([]);

  if (archiveWrites) {
    await cli("close", path, "2", "--keep-body");
    await cli("compact", path, "--closed-records", "--dry-run");
    english(path);
  }
});

test("an English ledger with the 2026-12-14 zh structure still reads, says W293, and adopt converts it", async () => {
  const dir = tempDir("issuemd-english-w293-");
  const path = join(dir, "old.md");
  const template = readFileSync(new URL("../../TEMPLATE.md", import.meta.url), "utf8")
    .replace("## How to use", "## 怎么用").replace("## Statuses", "## 状态口径").replace("## Index", "## 索引")
    .replace("## Closed", "## 已关闭").replace("## Details", "## 正文").replace("## Appendix", "## 附录")
    .replace("| Status | Class |", "| 状态 | 分类 |").replace("| # | Status | P | Summary |", "| # | 状态 | P | 摘要 |")
    .replace("| # | Status | P | Summary | Criteria |", "| # | 状态 | P | 摘要 | 判据 |");
  writeFileSync(path, template);
  await cli("new", path, "--title", "Old shape", "--criteria", "Works");
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.diagnostics.errors).toEqual([]);
  expect(checked.diagnostics.warnings.map(({ code }: { code: string }) => code)).toContain("W293");
  await cli("adopt", path);
  const converted = readFileSync(path, "utf8");
  for (const heading of ["## How to use", "## Statuses", "## Index", "## Closed", "## Details"]) expect(converted).toContain(heading);
  expect(JSON.parse((await run(["check", path, "--json"])).stdout).diagnostics.warnings.map(({ code }: { code: string }) => code)).not.toContain("W293");
  expect(JSON.parse((await run(["show", path, "1", "--json"])).stdout).criteriaItems).toEqual(["Works"]);
});

test("review findings: adopt keeps an English hand-made ledger's own sections; --summary none and E107 speak English", async () => {
  const dir = tempDir("issuemd-english-review-");
  const handMade = join(dir, "hand.md");
  writeFileSync(handMade, "# Proj\n\n## Open\n\n| # | Status | Summary |\n|---|---|---|\n| 1 | Open | Login blank |\n| 2 | Fixed | Crash |\n\n" +
    "## Details\n\n### Issue 1: Login blank\n\n**Symptom**: x\n\n**Acceptance criteria**: shows\n\n## Appendix\n\nNotes here.\n");
  await cli("adopt", handMade);
  const adopted = readFileSync(handMade, "utf8");
  expect(adopted.match(/^## Details$/gmu)).toHaveLength(1);
  expect(adopted.match(/^## Appendix$/gmu)).toHaveLength(1);
  expect(adopted).toContain("Notes here.");
  expect(JSON.parse((await run(["check", handMade, "--json"])).stdout).diagnostics.errors).toEqual([]);
  english(handMade);

  const path = join(dir, "issues.md");
  await cli("new", path, "--title", "One", "--criteria", "Works", "--create");
  if (archiveWrites) {
    await cli("close", path, "1");
    const preview = await run(["close", path, "1", "--criteria-to-archive", "--summary", "none", "--dry-run"]);
    expect(preview.code, preview.stderr).toBe(0);
    expect(preview.stdout + preview.stderr).toContain("(full text in archive)");
    expect(preview.stdout + preview.stderr).not.toContain("全文");
  }
  writeFileSync(path, readFileSync(path, "utf8").replace("## Details\n", "## Details\n\n### Issue 9: Extra\n\n**Status**: Fixed\n"));
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.diagnostics.errors.find((e: { code: string }) => e.code === "E107")?.message).toContain("**Status**");
});
