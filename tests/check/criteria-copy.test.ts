import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir, pinnedDate } from "../kit.js";

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

// Round 41 A2/A6/A11/A12: criteria hints that do not cut criteria, one relabel
// command for a qualifier outside the bold label, a renumbered --keep-body
// cell, and a close refusal that names --keep-body only once.

const dir = tempDir("issuemd-round41-criteria-");
const issue2 = "**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死在 CSS 变量。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n";
let sequence = 0;
function ledger(body: string): string {
  if (!canonical.includes(issue2)) throw new Error("fixture changed");
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, canonical.replace(issue2, body));
  return path;
}
type Warning = { code: string; message: string; id?: string; line: number };
const warningsOf = async (path: string) =>
  (JSON.parse((await run(["check", path, "--json"])).stdout).warnings as Warning[]).filter(({ id }) => id === "2");
const showJson = async (path: string) => JSON.parse((await run(["show", path, "2", "--json"])).stdout);

const continued = "**验收判据**\n\n1. 甲。\n2. 乙。\n\n**复核记录**：说明。\n\n3. 丙。\n";
const qualified = "**现象**：x\n\n**验收判据**（全局）\n\n1. a\n2. b\n";

const aliasBody = "**现象**：x\n\n**验收标准**\n\n1. a\n2. b\n";

test("A6: W261, new and sync --criteria-labels agree on an alias rename", async () => {
  const path = ledger(aliasBody);
  const w261 = (await warningsOf(path)).find(({ code }) => code === "W261")!;
  expect(w261.message).toContain("sync FILE --criteria-labels");

  const bodyFile = join(dir, `body-${++sequence}.md`);
  writeFileSync(bodyFile, aliasBody);
  const made = await run(["new", ledger(continued), "--title", "x", "--body-file", bodyFile, "--dry-run"]);
  expect(made.code).toBe(0);
  expect(made.stderr).toContain("After applying this preview: rename it with issuemd sync");

  const sync = await run(["sync", path, "--criteria-labels", "--dry-run"]);
  expect(sync.code).toBe(0);
  expect(sync.stdout).toContain("-**验收标准**");
  expect(sync.stdout).toContain("+**验收判据**");
  expect((await run(["sync", path, "--criteria-labels"])).code).toBe(0);
  expect((await warningsOf(path)).filter(({ code }) => code === "W261")).toEqual([]);
  expect((await showJson(path)).criteriaItems).toEqual(["a", "b"]);
});

test.each(["new", "body"] as const)("a pending %s previews alias repair only after the write", async (verb) => {
  const path = ledger("**现象**：x\n");
  const source = join(dir, `body-${++sequence}.md`);
  writeFileSync(source, "**验收标准**\n\n1. a\n");
  const bytes = readFileSync(path);
  const args = verb === "new" ? [verb, path, "--title", "preview target"] : [verb, path, "2"];
  const preview = await run([...args, "--body-file", source, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("After applying this preview: rename it with issuemd sync");
  expect(readFileSync(path)).toEqual(bytes);
});

test("a qualified criteria label in a pending write is already current", async () => {
  const path = ledger(continued);
  const source = join(dir, `body-${++sequence}.md`);
  writeFileSync(source, qualified);
  const preview = await run(["new", path, "--title", "preview qualified", "--body-file", source, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).not.toContain("W261");
  const made = await run(["new", path, "--title", "preview qualified", "--body-file", source]);
  expect(made.code).toBe(0);
  const id = made.stdout.trim();
  expect((await warningsOf(path)).filter(({ code }) => code === "W261")).toEqual([]);
  const shown = JSON.parse((await run(["show", path, id, "--json"])).stdout);
  expect(shown.criteriaItems).toEqual(["a", "b"]);
});

// #239: a single qualified 验收判据（…） block is the current criteria when no
// exact **验收判据** exists; two qualified blocks stay ambiguous.
test("a unique qualified criteria label provides the current criteria", async () => {
  const path = ledger("**现象**：x\n\n**验收判据**（全局）\n\n1. 甲。\n2. 乙。\n");
  expect((await showJson(path)).criteriaItems).toEqual(["甲。", "乙。"]);
  expect(await warningsOf(path)).toEqual([]);
  expect((await run(["check", path, "--strict"])).code).toBe(0);
  const close = await run(["close", path, "2", "--criteria-from-body", "--dry-run"]);
  expect(close.code).toBe(0);
  expect(close.stdout).toContain("1. 甲。；2. 乙。");
  const sync = await run(["sync", path, "--criteria-labels", "--dry-run"]);
  expect(sync.code).toBe(0);
  expect(sync.stdout).toContain("(no changes)");
  expect(sync.stderr).toContain("already provides the current criteria");
});

test("two qualified criteria labels stay ambiguous", async () => {
  const path = ledger("**背景**：p\n\n**验收判据**（全局）：\n\n1. 甲。\n\n**验收判据**（本轮）：\n\n1. 乙。\n");
  expect((await showJson(path)).criteriaItems).toEqual([]);
  expect((await warningsOf(path)).some(({ code }) => code === "W261")).toBe(true);
  expect((await run(["check", path, "--strict"])).code).toBe(3);
});


