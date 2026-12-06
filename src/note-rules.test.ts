import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { makeFixture } from "./test-fixture.js";

// #170 / #163 judge 3: SKILL documents `**复核记录**：` for review notes, yet
// narrow rejected it while body --append accepted it. Both verbs, and the
// close note, must accept the same text; an author-written label is kept as
// written (no second label, no second date).

const dir = mkdtempSync(join(tmpdir(), "issuemd-note-rules-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
function fixture(text: string): string {
  return makeFixture(dir, `${++sequence}.md`, text);
}
async function ledger(): Promise<string> {
  const path = fixture(canonical);
  expect((await run(["narrow", path, "2", "--criteria", "新判据。"])).code).toBe(0);
  return path;
}
async function view(path: string) {
  return JSON.parse((await run(["show", path, "2", "--json"])).stdout);
}

test("narrow --note accepts an author-written 复核记录 label", async () => {
  const path = await ledger();
  const result = await run(["narrow", path, "2", "--criteria", "新判据。", "--status", "部分解决", "--note", "**复核记录**：结论"]);
  expect(result.code).toBe(0);
  const shown = await view(path);
  expect(shown.labels["复核记录"]).toBe("结论");
  expect(shown.body.content.match(/\*\*复核记录\*\*/g)).toHaveLength(1);
  expect(shown.body.content).not.toContain("**复核记录**：20");
});

test("narrow --note-file and --note agree", async () => {
  const a = await ledger();
  const b = await ledger();
  const withInline = await run(["narrow", a, "2", "--criteria", "新判据。", "--note", "**复核记录**：结论"]);
  const withFile = await run(["narrow", b, "2", "--criteria", "新判据。", "--note-file", fixture("**复核记录**：结论\n")]);
  expect(withInline.code).toBe(withFile.code);
  expect((await view(a)).labels["复核记录"]).toBe((await view(b)).labels["复核记录"]);
});

test("a plain note still gets the dated 复核记录 wrapper, once", async () => {
  const path = await ledger();
  const result = await run(["narrow", path, "2", "--criteria", "新判据。", "--note", "第 41 轮复核（2026-11-30）：结论"]);
  expect(result.code).toBe(0);
  const shown = await view(path);
  const content = shown.body.content as string;
  expect(content).toMatch(/\*\*复核记录（\d{4}-\d{2}-\d{2}）\*\*：第 41 轮复核/u);
  // The author's date is kept and the note text gets no second date.
  expect(content.match(/2026-11-30/g)).toHaveLength(1);
});

test("a colliding author label is renamed and the receipt says so", async () => {
  const path = await ledger();
  expect((await run(["narrow", path, "2", "--criteria", "新判据。", "--note", "**复核记录**：第一次"])).code).toBe(0);
  const second = await run(["narrow", path, "2", "--criteria", "新判据。", "--note", "**复核记录**：第二次"]);
  expect(second.code).toBe(0);
  const shown = await view(path);
  expect(shown.labels["复核记录"]).toBe("第一次");
  const renamed = Object.keys(shown.labels).find((key) => /^复核记录（\d{4}-\d{2}-\d{2}）$/u.test(key));
  expect(shown.labels[renamed!]).toBe("第二次");
});

test("close --note accepts the same author label as narrow", async () => {
  const path = fixture(canonical);
  const closed = await run(["close", path, "2", "--status", "已修", "--criteria-from-body", "--note", "**复核记录**：结论", "--drop-body"]);
  expect(closed.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("**复核记录**：结论");
});

test("narrow still rejects a top-level heading in a note", async () => {
  const path = await ledger();
  const result = await run(["narrow", path, "2", "--criteria", "新判据。", "--note", "## 标题"]);
  expect(result.code).toBe(2);
});