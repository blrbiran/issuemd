import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 38 batch 1: #123, sync --merge-nearby on an alias block.

const dir = mkdtempSync(join(tmpdir(), "issuemd-r38-merge-alias-"));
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

// #123: merging an alias block renumbers and leaves no double blank.
test("#123 sync --merge-nearby renumbers an alias block and leaves no double blank line", async () => {
  const path = await ledgerWith("**现象**\n\nx\n\n**验收判据**\n\n1. 甲。\n\n**追加判据**\n\n1. 乙。\n");
  const merged = await run(["sync", path, "--merge-nearby"]);
  expect(merged.code).toBe(0);
  const text = readFileSync(path, "utf8");
  // The supplement keeps its own paragraph, but continues the numbering.
  expect(text).toContain("1. 甲。\n\n2. 乙。");
  expect(text).not.toMatch(/1\. 甲。\n+1\. 乙。/);
  expect(text).not.toMatch(/\n\n\n/);
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(view.criteriaItems).toEqual(["甲。", "乙。"]);
  expect(view.criteria).toBe("1. 甲。；2. 乙。");
  expect((await run(["check", path, "--strict"])).code).toBe(0);
});

