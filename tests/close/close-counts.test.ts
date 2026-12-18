import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { __resetTestParseCounts, __setTestHook, __testParseCounts } from "../../src/io.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 51: one close attempt parses its final candidate bytes once. The
// budget is exact: a regression that adds a redundant parse must fail here.
// The default backup already used one final parse before this change.
const dir = tempDir("issuemd-r51-counts-");

async function measure(args: string[], source = canonical) {
  const previous = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const path = args[1]!;
  writeFileSync(path, source);
  try {
    __resetTestParseCounts();
    const result = await run(args);
    return { result, parses: __testParseCounts().parseLedger };
  } finally {
    if (previous === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = previous;
  }
}

test.skipIf(!archiveWrites)("close with a body backup parses the source and the final candidate only", async () => {
  const path = join(dir, "backup.md");
  const { result, parses } = await measure(["close", path, "2", "--dry-run"]);
  expect(result.code).toBe(0);
  // Round 63: the note/items candidate's archive and criteria proofs run on a
  // structural view of the same bytes, so only the source and the final
  // candidate are full parses.
  expect(parses).toBe(2);
});

test("close --keep-body shares one candidate parse between the archive proof and the gate", async () => {
  const path = join(dir, "keep.md");
  const { result, parses } = await measure(["close", path, "2", "--dry-run", "--keep-body"]);
  expect(result.code).toBe(0);
  expect(parses).toBe(2);
});

test("close --drop-body shares the candidate parse with the gate", async () => {
  const path = join(dir, "drop.md");
  const { result, parses } = await measure(["close", path, "2", "--dry-run", "--drop-body"]);
  expect(result.code).toBe(0);
  expect(parses).toBe(2);
});

test.skipIf(!archiveWrites)("close with a note proves the first valid padding only", async () => {
  const path = join(dir, "note.md");
  const { result, parses } = await measure(["close", path, "2", "--dry-run", "--status", "已修", "--note", "done"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("note:");
  // Round 63: source + final candidate; the note candidate and the padding
  // strip prove the same bytes structurally instead of parsing them.
  expect(parses).toBe(2);
});

test("a four-id batch hands its last candidate to the final commit", async () => {
  const path = join(dir, "batch.md");
  const rows = Array.from({ length: 8 }, (_, index) => `| ${index + 100} | 未决 | P2 | 主题 ${index} |`).join("\n");
  const source = canonical.replace("\n\n## 已关闭", `\n${rows}\n\n## 已关闭`);
  const { result, parses } = await measure(["close", path, "2", "101", "102", "103", "--dry-run", "--no-criteria", "--drop-body"], source);
  expect(result.code).toBe(0);
  expect(parses).toBe(5);
});

test.each(["﻿", "﻿﻿"])("a CRLF batch with BOM %j preserves exact bytes through preview and apply", async (bom) => {
  const rows = Array.from({ length: 3 }, (_, index) => `| ${index + 100} | 未决 | P2 | 主题 ${index} |`).join("\n");
  const source = bom + canonical.replace("\n\n## 已关闭", `\n${rows}\n\n## 已关闭`).trimEnd().replaceAll("\n", "\r\n");
  const batchPath = join(dir, "batch-bom.md");
  const args = ["close", batchPath, "2", "101", "102", "--json", "--no-criteria", "--drop-body"];
  const { result } = await measure([...args, "--dry-run"], source);
  expect(result.code).toBe(0);
  expect(readFileSync(batchPath, "utf8")).toBe(source);
  const { ifUnchanged } = JSON.parse(result.stdout);
  expect(typeof ifUnchanged).toBe("string");
  const applied = await run([...args, "--if-unchanged", ifUnchanged]);
  expect(applied.code).toBe(0);
  const sequentialPath = join(dir, "sequential-bom.md");
  writeFileSync(sequentialPath, source);
  for (const id of ["2", "101", "102"]) {
    const one = await run(["close", sequentialPath, id, "--no-criteria", "--drop-body"]);
    expect(one.code).toBe(0);
  }
  expect(readFileSync(batchPath)).toEqual(readFileSync(sequentialPath));
  expect(readFileSync(batchPath, "utf8").endsWith("\n")).toBe(false);
});

test("batch reuses step diagnostics without skipping the final gate", async () => {
  const path = join(dir, "batch-checks.md");
  let checks = 0;
  __setTestHook((stage) => { if (stage === "check-parsed-ledger") checks++; });
  try {
    const { result } = await measure(["close", path, "2", "3", "--no-criteria", "--drop-body", "--dry-run", "--json"]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).closed).toEqual(["2", "3"]);
    // Original, each of the two ordered candidates, and the final gate.
    expect(checks).toBe(4);
  } finally { __setTestHook(undefined); }
});

for (const verb of ["close", "reopen", "compact"] as const) test.skipIf(!archiveWrites && verb === "compact")(`${verb} preview checks one stable source and one final candidate`, async () => {
  const path = join(dir, `${verb}-source-check.md`);
  const source = verb === "compact"
    ? canonical.replace("**期望**：60fps 稳定。", "**期望**：60fps 稳定。\n\n**第一轮复核（2026-11-01）**：前次。\n\n**第二轮复核（2026-11-02）**：本次。")
    : canonical;
  const task = verb === "close" ? ["2", "--drop-body"] : verb === "reopen" ? ["1"] : ["--bodies", "keep-latest=1"];
  let checks = 0;
  __setTestHook((stage) => { if (stage === "check-parsed-ledger") checks++; });
  try {
    const { result } = await measure([verb, path, ...task, "--dry-run", "--json"], source);
    expect(result.code).toBe(0);
    const preview = JSON.parse(result.stdout);
    expect(preview.diff).toContain("@@");
    expect(readFileSync(path, "utf8")).toBe(source);
    expect(checks).toBe(2);
  } finally { __setTestHook(undefined); }
});

// Round 73: the executor's frame branch reuses the opened source's warnings,
// so the gate does not check the source a second time (Task 9b for body,
// Task 10a for section: 3 checks before). Parse budgets are pinned as they
// stand at round 73.
const TO_ARCHIVE: [string, string, string[], number][] = [
  ["body", canonical.replace("**期望**：可拖拽并记忆。\n", "**期望**：可拖拽并记忆。\n**复核记录（2026-11-30）**：复测 3 次通过。\n"), ["2", "--to-archive", "--block", "复核记录（2026-11-30）"], 4],
  ["section", canonical.replace("\n## 附录\n", "\n## 设计笔记\n\n侧栏宽度方案：拖拽柄。\n\n## 附录\n"), ["设计笔记", "--to-archive"], 5],
];
for (const [verb, source, task, budget] of TO_ARCHIVE) test.skipIf(!archiveWrites)(`${verb} --to-archive previews with one source and one final candidate check`, async () => {
  const path = join(dir, `${verb}-to-archive.md`);
  let checks = 0;
  __setTestHook((stage) => { if (stage === "check-parsed-ledger") checks++; });
  try {
    const { result, parses } = await measure([verb, path, ...task, "--dry-run"], source);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("append 1 frame(s)");
    expect(readFileSync(path, "utf8")).toBe(source);
    expect({ parses, checks }).toEqual({ parses: budget, checks: 2 });
  } finally { __setTestHook(undefined); }
});

// Round 73 Task 10c: the close archive moves run through the executor's frame
// branch, so the gate reuses the opened source's warnings (3 checks before).
const CLOSE_MOVES: [string, (path: string) => string[], number][] = [
  ["--criteria-to-archive", (path) => ["close", path, "1", "--criteria-to-archive"], 3],
  ["--criteria-manifest", (path) => {
    writeFileSync(`${path}.json`, JSON.stringify([{ id: "1", summary: null }, { id: "5", summary: null }]));
    return ["close", path, "--criteria-manifest", `${path}.json`];
  }, 6],
  ["--notes-to-archive", (path) => ["close", path, "1", "--notes-to-archive", "--keep-latest", "1"], 7],
];
for (const [mode, argv, budget] of CLOSE_MOVES) test.skipIf(!archiveWrites)(`close ${mode} previews with one source and one final candidate check`, async () => {
  const path = join(dir, `close${mode}.md`);
  writeFileSync(path, canonical);
  if (mode === "--notes-to-archive") {
    for (const note of ["复核一", "复核二"]) expect((await run(["close", path, "1", "--note", note])).code).toBe(0);
  }
  const source = readFileSync(path, "utf8");
  let checks = 0;
  __setTestHook((stage) => { if (stage === "check-parsed-ledger") checks++; });
  try {
    const { result, parses } = await measure([...argv(path), "--dry-run"], source);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("append ");
    expect(readFileSync(path, "utf8")).toBe(source);
    expect({ parses, checks }).toEqual({ parses: budget, checks: 2 });
  } finally { __setTestHook(undefined); }
});
