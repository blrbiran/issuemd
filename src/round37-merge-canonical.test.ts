import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 37 (#123): `sync --merge-nearby` folds duplicate canonical
// **验收判据** blocks into the first when every extra block is a plain list:
// items are appended in order (ordered markers continue the numbering) and
// exact duplicates are dropped. Prose is still skipped with the reason.

const dir = mkdtempSync(join(tmpdir(), "issuemd-r37-merge-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
let seq = 0;
const write = (name: string, text: string) => { const p = join(dir, name); writeFileSync(p, text); return p; };
async function ledgerWith(body: string): Promise<string> {
  const path = write(`${++seq}.md`, template);
  const bodyFile = write(`b-${++seq}.md`, body);
  expect((await run(["new", path, "--title", "t1", "--body-file", bodyFile])).code).toBe(0);
  return path;
}
const show = async (path: string) => JSON.parse((await run(["show", path, "1", "--json"])).stdout);

const twoBlocks = "**现象**\n\n先给一组旧判据：\n\n**验收判据**\n\n1. OLD-A\n2. OLD-B\n\n**根因**\n\n再给一组新判据：\n\n**验收判据**\n\n1. NEW-A\n2. OLD-B\n";

test("#123 two plain-list canonical blocks merge into the first; duplicates dropped, numbering continues", async () => {
  const path = await ledgerWith(twoBlocks);
  const dry = await run(["sync", path, "--merge-nearby", "--dry-run"]);
  expect(dry.code).toBe(0);
  expect(dry.stderr).not.toContain("skipped");
  expect(dry.stderr).toMatch(/#1 L\d+: merged \*\*验收判据\*\*/);
  const applied = await run(["sync", path, "--merge-nearby"]);
  expect(applied.code).toBe(0);
  const view = await show(path);
  expect(view.criteriaItems).toEqual(["OLD-A", "OLD-B", "NEW-A"]);
  expect(view.criteria).toBe("1. OLD-A；2. OLD-B；3. NEW-A");
  expect(view.labels["根因"]).toContain("再给一组新判据");
  const check = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(check.warnings.filter((w: { code: string }) => w.code === "W206")).toEqual([]);
});

test("#123 a prose extra canonical block is still skipped with the reason", async () => {
  const path = await ledgerWith("**验收判据**\n\n1. A\n\n**根因**：r\n\n**验收判据**：这一段是散文，不是列表。\n");
  const before = readFileSync(path, "utf8");
  const result = await run(["sync", path, "--merge-nearby"]);
  expect(result.stderr).toContain("skipped #1");
  expect(result.stderr).toMatch(/L\d+: \*\*验收判据\*\* .*not a plain list/);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("#123 list markers that differ are skipped: merge by hand", async () => {
  for (const extra of ["1. C\n2. D\n", "1) C\n"]) {
    const canonical = extra.startsWith("1)") ? "1. A\n" : "- A\n";
    const path = await ledgerWith(`**验收判据**\n\n${canonical}\n**根因**：r\n\n**验收判据**\n\n${extra}`);
    const before = readFileSync(path, "utf8");
    const result = await run(["sync", path, "--merge-nearby"]);
    expect(result.stderr).toContain("skipped #1");
    expect(result.stderr).toContain("list markers differ; merge by hand");
    expect(readFileSync(path, "utf8")).toBe(before);
  }
});

test("#123 an extra block that only repeats items is removed as a duplicate", async () => {
  const path = await ledgerWith("**验收判据**\n\n- A\n- B\n\n**根因**：r\n\n**验收判据**\n\n- B\n");
  const result = await run(["sync", path, "--merge-nearby"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toMatch(/dropped duplicate \*\*验收判据\*\*/);
  expect((await show(path)).criteriaItems).toEqual(["A", "B"]);
});
