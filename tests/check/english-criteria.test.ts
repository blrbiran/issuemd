import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { inventoryCriteriaItemsRecords } from "../../src/criteria-items-record.js";
import { parseLedger } from "../../src/ledger.js";
import { archiveWrites, tempDir, starter1214 } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

const dir = tempDir("english-criteria-");
let count = 0;
const starter = starter1214;
function fixture() {
  const file = join(dir, `ledger-${++count}.md`);
  writeFileSync(file, starter);
  return file;
}
async function json(args: string[], code = 0) {
  const result = await run([...args, "--json"]);
  expect(result.code, result.stderr || result.stdout).toBe(code);
  return JSON.parse(result.stdout);
}
async function create(file: string, body: string) {
  const input = join(dir, `input-${count}.md`);
  writeFileSync(input, body);
  await json(["new", file, "--title", "Example", "--body-file", input]);
}

const labels = "**Symptom**: It fails.\n\n**Reproduction steps**:\n\n1. Open the example.\n\n";
const criteria = "**Acceptance criteria**:\n\n1. Keeps the first item.\n2. Reads the second item.\n";

test("English criteria and reproduction sections are real body roles and close from body keeps two items", async () => {
  const file = fixture();
  await create(file, labels + criteria);
  const open = await json(["show", file, "1"]);
  expect(open.criteriaItems).toEqual(["Keeps the first item.", "Reads the second item."]);
  expect(open.labelBlocks["Reproduction steps"]).toBeDefined();
  expect(open.labelBlocks["Acceptance criteria"]).toBeDefined();
  expect((await json(["check", file])).diagnostics.warnings.some(({ code }: { code: string }) => code === "W261")).toBe(false);
  await json(["close", file, "1", "--criteria-from-body", "--keep-body"]);
  expect((await json(["show", file, "1"])).criteriaItems).toEqual(open.criteriaItems);
  await json(["reopen", file, "1"]);
  expect((await json(["show", file, "1"])).criteriaItems).toEqual(open.criteriaItems);
});

test("English starter generates English new and reopen skeletons", async () => {
  const file = fixture();
  await json(["new", file, "--title", "Skeleton"]);
  const body = (await json(["show", file, "1"])).body.content;
  for (const label of ["Symptom", "Root cause", "Expected behavior", "Acceptance criteria"]) expect(body).toContain(`**${label}**`);
  const missing = (await json(["check", file])).diagnostics.warnings.find(({ code }: { code: string }) => code === "W261");
  expect(missing.message).toContain("**Acceptance criteria**");
  await json(["close", file, "1", "--status", "Fixed", "--criteria", "It works.", "--drop-body"]);
  await json(["reopen", file, "1"]);
  const open = await json(["show", file, "1"]);
  expect(open.criteriaItems).toEqual(["It works."]);
  expect(open.body.content).toContain("**Acceptance criteria**");
  expect(open.body.content).not.toContain("**验收判据**");
});

test("English template criteria can close and reopen without a body backup", async () => {
  const file = fixture();
  await json(["new", file, "--title", "Fast-path template"]);
  await json(["criteria", file, "1", "--criteria", "Works."]);
  const before = (await json(["show", file, "1"])).body.content;
  const closed = await json(["close", file, "1", "--criteria-from-body"]);
  expect(closed.archive).toBeUndefined();
  expect(readFileSync(file, "utf8")).not.toContain("（已关闭，正文保留）");
  await json(["reopen", file, "1"]);
  expect((await json(["show", file, "1"])).body.content).toBe(before);
});

test("an English criteria item edit keeps the original heading", async () => {
  const file = fixture();
  await create(file, labels + criteria);
  const edit = ["criteria", file, "1", "--set-item", "1", "--item-text", "Keeps the edited item."];
  const review = await json([...edit, "--dry-run"]);
  await json([...edit, "--if-unchanged", review.ifUnchanged]);
  const open = await json(["show", file, "1"]);
  expect(open.criteriaItems).toEqual(["Keeps the edited item.", "Reads the second item."]);
  expect(open.body.content).toContain("**Acceptance criteria**:");
  expect(open.body.content).not.toContain("**验收判据**");
});

test.each(["Acceptance criteria", "验收判据"])("a second canonical spelling is a conflict even when empty, with %s first", async (first) => {
  const file = fixture();
  const second = first === "验收判据" ? "Acceptance criteria" : "验收判据";
  await create(file, `**${first}**:\n\n1. Keep this.\n\n**${second}**:\n`);
  const before = readFileSync(file);
  const close = await json(["close", file, "1", "--criteria-from-body", "--keep-body"], 2);
  expect(close.error).toMatch(/L\d+.*L\d+/);
  expect(readFileSync(file)).toEqual(before);
});

test.each(["criteria", "narrow"])("%s cannot discard a previously named item without reviewing the exact replacement", async (verb) => {
  const file = fixture();
  await create(file, labels + criteria);
  const before = readFileSync(file);
  const extra = verb === "narrow" ? ["--status", "Watching", "--note", "Reviewed reasons."] : [];
  const args = [verb, file, "1", "--criteria", "Only the replacement.", ...extra];
  const direct = await json(args, 2);
  expect(direct.error).toContain("--dry-run");
  expect(readFileSync(file)).toEqual(before);
  const { snapshot } = await json(["show", file, "1"]);
  await json([...args, "--if-unchanged", snapshot], 4);
  expect(readFileSync(file)).toEqual(before);
  const { ifUnchanged } = await json([...args, "--dry-run"]);
  await json([...args, "--if-unchanged", ifUnchanged]);
  const shown = await json(["show", file, "1"]);
  expect(shown.criteriaItems).toEqual(["Only the replacement."]);
  if (verb === "narrow") expect(shown.status).toBe("Watching");
});

test.skipIf(!archiveWrites)("an unitemized legacy closure note is archived without an invented count", async () => {
  const file = fixture();
  await json(["new", file, "--title", "Legacy flat cell"]);
  await json(["close", file, "1", "--status", "Fixed", "--drop-body", "--criteria", "Reviewed today; product semantics unchanged."]);
  const preview = await json(["close", file, "1", "--criteria-to-archive", "--summary", "auto", "--dry-run"]);
  expect(preview.report).toContain(" (full text in archive)");
  expect(preview.report).not.toContain("1 条判据");
});

test.skipIf(!archiveWrites)("an exact kept-body match proves a count even if its old closed row has no item record", async () => {
  const file = fixture();
  await create(file, "**Acceptance criteria**: A；B\n");
  await json(["close", file, "1", "--criteria-from-body", "--keep-body"]);
  const lines = readFileSync(file, "utf8").split("\n");
  const record = inventoryCriteriaItemsRecords(parseLedger(lines.join("\n"))).records[0]!;
  lines.splice(record.start - 1, record.end - record.start + 1);
  writeFileSync(file, lines.join("\n"));
  const preview = await json(["close", file, "1", "--criteria-to-archive", "--summary", "auto", "--dry-run"]);
  expect(preview.report).toContain("1 criteria (full text in archive)");
});

test.each([false, true])("a conflicting kept body changes current criteria only with an explicit authority record (legacy: %s)", async (legacy) => {
  const file = fixture();
  await create(file, labels + criteria);
  await json(["close", file, "1", "--status", "Fixed", "--criteria", "Replacement authorized during closure.", "--keep-body"]);
  const closed = readFileSync(file, "utf8");
  expect(closed).toContain("issuemd:criteria-items:v2");
  if (legacy) writeFileSync(file, closed.replace("issuemd:criteria-items:v2", "issuemd:criteria-items:v1"));
  await json(["reopen", file, "1"]);
  const open = await json(["show", file, "1"]);
  expect(open.criteriaItems).toEqual(legacy ? ["Keeps the first item.", "Reads the second item."] : ["Replacement authorized during closure."]);
  expect(open.body.content).toContain("Replacement authorized during closure.");
  if (legacy) await json(["close", file, "1", "--criteria-from-body", "--keep-body"], 2);
});

test("two different nonempty English canonical blocks cannot be implicitly promoted", async () => {
  const file = fixture();
  await create(file, "**Acceptance criteria**: One.\n\n**Acceptance criteria:** Two.\n");
  await json(["close", file, "1", "--criteria-from-body", "--drop-body"], 2);
});

test("legacy item-boundary disagreements survive reopen and block a body-derived reclose", async () => {
  const file = fixture();
  await create(file, "**Acceptance criteria**: A；B\n");
  await json(["close", file, "1", "--status", "Fixed", "--criteria", "1. A；2. B", "--keep-body"]);
  const closed = readFileSync(file, "utf8");
  expect(closed).toContain("issuemd:criteria-items:v2");
  writeFileSync(file, closed.replace("issuemd:criteria-items:v2", "issuemd:criteria-items:v1"));
  await json(["reopen", file, "1"]);
  expect((await json(["show", file, "1"])).criteriaItems).toEqual(["A；B"]);
  await json(["close", file, "1", "--criteria-from-body", "--keep-body"], 2);
});

test("reopen preserves the closed cell when an older history line only matches semantically", async () => {
  const file = fixture();
  await create(file, "**Acceptance criteria**: Run A\n\n**关闭时判据**：Run B\n");
  await json(["close", file, "1", "--status", "Fixed", "--criteria", "1. Run B", "--keep-body"]);
  const closed = readFileSync(file, "utf8");
  expect(closed).toContain("issuemd:criteria-items:v2");
  writeFileSync(file, closed.replace(/^### (?:关闭判据记录|Closing criteria record) #1[^\n]*\n[\s\S]*?^<!-- issuemd:criteria-items:end -->\n/mu, ""));
  await json(["reopen", file, "1"]);
  const body = (await json(["show", file, "1"])).body.content;
  expect(body).toContain("**Criteria at close**: 1. Run B");
  expect(body).toContain("**Acceptance criteria**: Run A");
});

test("a fenced example is not an English canonical occurrence in a legacy body", async () => {
  const file = fixture();
  await create(file, "**验收判据**：明确项。\n\n**现象**：示例。\n\n```md\n**Acceptance criteria**: Example.\n```\n");
  expect((await json(["show", file, "1"])).criteriaItems).toEqual(["明确项。"]);
  await json(["close", file, "1", "--criteria-from-body", "--keep-body"]);
});
