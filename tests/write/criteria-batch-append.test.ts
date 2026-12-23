import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { ledgerArgument } from "../../src/cli-text.js";
import { canonical, pinnedDate, tempDir } from "../kit.js";

pinnedDate("2026-12-23");
const root = tempDir("issuemd-criteria-batch-append-");
let serial = 0;
const withTwoCriteria = canonical.replace("**验收判据**：重启后保持上次宽度。", "**验收判据**\n1. 重启后保持上次宽度。\n2. 用户选择持续有效。");
const fixture = (body = withTwoCriteria) => {
  const dir = join(root, String(++serial));
  const path = join(dir, "ledger.md");
  mkdirSync(dir);
  writeFileSync(path, body);
  return path;
};
const json = async (args: string[]) => {
  const result = await run([...args, "--json"]);
  return { code: result.code, view: JSON.parse(result.stdout) };
};
const applyToken = (view: Record<string, unknown>) => String(view.ifUnchanged);

test("criteria appends ordered items together and proves the one final list", async () => {
  const path = fixture();
  const before = readFileSync(path, "utf8");
  const args = ["criteria", path, "2", "--add-item", "2. Third", "--add-item", "Fourth"];
  const preview = await json([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.view.report).toContain("#2 criteria items appended: 3, 4");
  expect(preview.view.criteriaItemChanges).toEqual([
    { index: 3, after: "Third" }, { index: 4, after: "Fourth" },
  ]);
  expect(readFileSync(path, "utf8")).toBe(before);
  const applied = await json([...args, "--if-unchanged", applyToken(preview.view)]);
  expect(applied.code).toBe(0);
  expect(applied.view.criteriaItemChanges).toEqual(preview.view.criteriaItemChanges);
  const readback = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(readback.criteriaItems).toEqual([
    "重启后保持上次宽度。", "用户选择持续有效。", "Third", "Fourth",
  ]);
  expect(readFileSync(path, "utf8")).toContain("3. Third\n4. Fourth");
});

test("narrow reviews and appends criteria in one r1 guarded write", async () => {
  const path = fixture();
  const before = readFileSync(path, "utf8");
  const note = join(root, "review.md");
  writeFileSync(note, "**复核记录（2026-12-23 batch）**：复现并验证。\n");
  const args = ["narrow", path, "2", "--note-file", note, "--add-item", "Third", "--add-item", "Fourth"];
  const preview = await json([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.view.ifUnchanged).toMatch(/-r1-2026-12-23-/);
  expect(preview.view.criteriaItemChanges).toEqual([
    { index: 3, after: "Third" }, { index: 4, after: "Fourth" },
  ]);
  expect(preview.view.report).toContain("note inserted at L");
  expect(preview.view.report).toContain("criteria items appended: 3, 4");
  expect(readFileSync(path, "utf8")).toBe(before);
  const applied = await json([...args, "--if-unchanged", applyToken(preview.view)]);
  expect(applied.code).toBe(0);
  expect(applied.view.criteriaItemChanges).toEqual(preview.view.criteriaItemChanges);
  const readback = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(readback.criteriaItems).toEqual([
    "重启后保持上次宽度。", "用户选择持续有效。", "Third", "Fourth",
  ]);
  expect(readback.labels["复核记录（2026-12-23 batch）"]).toBe("复现并验证。");
  expect(readFileSync(path, "utf8")).toContain("3. Third\n4. Fourth");
});

test("narrow rejects a changed review input and a reordered append under the old token", async () => {
  const path = fixture();
  const note = join(root, "mutable-review.md");
  writeFileSync(note, "**复核记录（2026-12-23 batch）**：复现。\n");
  const args = ["narrow", path, "2", "--note-file", note, "--add-item", "Third", "--add-item", "Fourth"];
  const preview = await json([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const token = applyToken(preview.view);
  writeFileSync(note, "**复核记录（2026-12-23 batch）**：改了输入。\n");
  expect((await json([...args, "--if-unchanged", token])).code).toBe(4);
  const reordered = ["narrow", path, "2", "--note-file", note, "--add-item", "Fourth", "--add-item", "Third", "--if-unchanged", token];
  expect((await json(reordered)).code).toBe(4);
  expect(readFileSync(path, "utf8")).toBe(withTwoCriteria);
});

test("narrow batch refuses non-r1, bare snapshot, and direct apply tokens", async () => {
  const path = fixture();
  const args = ["narrow", path, "2", "--note", "证据。", "--add-item", "Third"];
  const preview = await json([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const token = applyToken(preview.view);
  const r2 = token.replace(/-r1-/, "-r2-");
  expect((await json([...args, "--if-unchanged", r2])).code).toBe(4);
  expect((await json([...args, "--if-unchanged", preview.view.snapshot])).code).toBe(4);
  expect((await json(args)).code).toBe(2);
  expect(readFileSync(path, "utf8")).toBe(withTwoCriteria);
});

test("narrow batch applies with an optional open status and keeps the original criteria bytes", async () => {
  const path = fixture();
  const args = ["narrow", path, "2", "--note", "证据。", "--add-item", "Third", "--status", "观察"];
  const preview = await json([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.view.ifUnchanged).toMatch(/-r1-2026-12-23-/);
  const applied = await json([...args, "--if-unchanged", applyToken(preview.view)]);
  expect(applied.code).toBe(0);
  const changed = readFileSync(path, "utf8");
  expect(changed).toContain("| 2 | 观察 | P1 | 侧栏宽度不可调 |");
  expect(changed).toContain("**验收判据**\n1. 重启后保持上次宽度。\n2. 用户选择持续有效。\n3. Third");
  expect(changed).toContain("**复核记录（2026-12-23）**：证据。");
});

test("batch refusal is atomic when a later ordinal cannot be represented", async () => {
  const source = canonical.replace("**验收判据**：重启后保持上次宽度。", "**验收判据**\n999999999. Existing.");
  const path = fixture(source);
  const before = readFileSync(path, "utf8");
  const result = await json(["criteria", path, "2", "--add-item", "Next", "--add-item", "Overflow", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.view.error).toContain("999999999");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("batch append preserves an empty criteria label before another label as single-item add does", async () => {
  const source = canonical.replace("**验收判据**：重启后保持上次宽度。", "**验收判据**\n\n**背景**：说明。");
  const path = fixture(source);
  const before = readFileSync(path, "utf8");
  const preview = await json(["criteria", path, "2", "--add-item", "First", "--add-item", "Second", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.view.criteriaItemChanges).toEqual([
    { index: 1, after: "First" }, { index: 2, after: "Second" },
  ]);
  expect(preview.view.diff).toContain("+1. First\n+2. Second\n \n **背景**：说明。");
  expect(readFileSync(path, "utf8")).toBe(before);
  const applied = await json(["criteria", path, "2", "--add-item", "First", "--add-item", "Second", "--if-unchanged", applyToken(preview.view)]);
  expect(applied.code).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before.replace("**验收判据**\n", "**验收判据**\n1. First\n2. Second\n"));
});

test("narrow requires a nonblank review and rejects replacement, other edits, and unguarded previews", async () => {
  const path = fixture();
  const noteFile = join(root, "blank.md");
  writeFileSync(noteFile, "  \n");
  expect((await json(["narrow", path, "2", "--add-item", "Third", "--dry-run"])).code).toBe(2);
  expect((await json(["narrow", path, "2", "--note-file", noteFile, "--add-item", "Third", "--dry-run"])).code).toBe(2);
  expect((await json(["narrow", path, "2", "--note", "证据。", "--add-item", "Third", "--criteria", "x", "--dry-run"])).code).toBe(2);
  expect((await json(["narrow", path, "2", "--note", "证据。", "--add-item", "Third"])).code).toBe(2);
  expect(readFileSync(path, "utf8")).toBe(withTwoCriteria);
});

test("criteria batch appends to a bullet list without changing its marker or original bytes", async () => {
  const source = canonical.replace("**验收判据**：重启后保持上次宽度。", "**验收判据**\n- 重启后保持上次宽度。\n- 用户选择持续有效。");
  const path = fixture(source);
  const preview = await json(["criteria", path, "2", "--add-item", "Third", "--add-item", "Fourth", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.view.criteriaItemChanges).toEqual([
    { index: 3, after: "Third" }, { index: 4, after: "Fourth" },
  ]);
  expect(preview.view.diff).toContain("+- Third\n+- Fourth");
  const applied = await json(["criteria", path, "2", "--add-item", "Third", "--add-item", "Fourth", "--if-unchanged", applyToken(preview.view)]);
  expect(applied.code).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(source.replace("- 用户选择持续有效。", "- 用户选择持续有效。\n- Third\n- Fourth"));
});

test("criteria batch can create the criteria block when none exists", async () => {
  const source = canonical.replace("**验收判据**：重启后保持上次宽度。\n", "");
  const path = fixture(source);
  const preview = await json(["criteria", path, "2", "--add-item", "First", "--add-item", "Second", "--dry-run"]);
  expect(preview.code).toBe(0);
  const applied = await json(["criteria", path, "2", "--add-item", "First", "--add-item", "Second", "--if-unchanged", applyToken(preview.view)]);
  expect(applied.code).toBe(0);
  const readback = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(readback.criteriaItems).toEqual(["First", "Second"]);
});

test("criteria batch rejects a malformed item among valid items without writing", async () => {
  const path = fixture();
  const before = readFileSync(path, "utf8");
  const result = await json(["criteria", path, "2", "--add-item", "Valid", "--add-item", " ", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.view.error).toMatch(/empty|item|criteria/i);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("narrow batch regenerates a copied review stamp and records additions together", async () => {
  const path = fixture();
  const note = join(root, "copied.md");
  writeFileSync(note, "**复核记录（2026-12-23 copied）**：证据。 <!-- issuemd:seq 99 2000-01-01 -->\n");
  const args = ["narrow", path, "2", "--note-file", note, "--add-item", "Third"];
  const preview = await json([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const applied = await json([...args, "--if-unchanged", applyToken(preview.view)]);
  expect(applied.code).toBe(0);
  const changed = readFileSync(path, "utf8");
  expect(changed).not.toContain("2000-01-01");
  expect(changed).toContain("**复核记录（2026-12-23 copied）**：证据。 <!-- issuemd:seq 1 2026-12-23 -->");
  expect(changed).toContain("3. Third");
});

test("single-item add retains the existing receipt contract", async () => {
  const path = fixture();
  const result = await json(["criteria", path, "2", "--add-item", "Third", "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.view.criteriaItemChange).toEqual({ index: 3, after: "Third" });
  expect(result.view.criteriaItemChanges).toBeUndefined();
});

// Round 27 (#475): the refusal names the atomic commands, and both of them work as printed.
test("body --append names the reviewed one-write form when the input holds criteria", async () => {
  const path = fixture();
  const before = readFileSync(path, "utf8");
  const note = join(root, "mixed.md");
  writeFileSync(note, "**复核记录（2026-12-23）**：新发现。\n\n**验收判据**\n\n1. 新一\n2. 新二\n");
  const refused = await run(["body", path, "2", "--append", "--body-file", note]);
  expect(refused.code).toBe(2);
  expect(readFileSync(path, "utf8")).toBe(before);
  expect(refused.stderr).not.toContain("one at a time");
  expect(refused.stderr).toContain(`issuemd narrow ${ledgerArgument(path)} 2 --note-file REVIEW --add-item 'TEXT' --dry-run`);
  expect(refused.stderr).toContain(`issuemd criteria ${ledgerArgument(path)} 2 --add-item 'TEXT' --dry-run`);
  expect(refused.stderr).toContain("repeat --add-item");
  writeFileSync(note, "**复核记录（2026-12-23）**：新发现。\n");
  const preview = await json(["narrow", path, "2", "--note-file", note, "--add-item", "新一", "--add-item", "新二", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.view.criteriaItemChanges).toEqual([{ index: 3, after: "新一" }, { index: 4, after: "新二" }]);
});
