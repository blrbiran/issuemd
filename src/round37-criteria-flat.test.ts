import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 37 B1 (#220 criterion 3): feeding `show --json .criteria` back into
// `criteria --criteria` must not collapse a list whose flat form the #211
// splitter can prove. Unprovable cells stay one item.

const dir = mkdtempSync(join(tmpdir(), "issuemd-r37-flat-"));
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

test("B1 criteria: the tool's own flat numbered output round-trips as 3 items", async () => {
  const path = await ledgerWith("**背景**：p\n\n**验收判据**\n1. 甲\n2. 乙\n3. 丙\n");
  const flat = (await show(path)).criteria;
  expect(flat).toBe("1. 甲；2. 乙；3. 丙");
  const dry = await run(["criteria", path, "1", "--criteria", flat, "--dry-run"]);
  expect(dry.code).toBe(0);
  expect(dry.stderr).toContain("note: split flat criteria into 3 items");
  const real = await run(["criteria", path, "1", "--criteria", flat, "--json"]);
  expect(real.code).toBe(0);
  const envelope = JSON.parse(real.stdout);
  expect(envelope.warnings).toEqual([]);
  expect(envelope.report).toContain("note: split flat criteria into 3 items");
  expect((await show(path)).criteriaItems).toEqual(["甲", "乙", "丙"]);
});

test("B1 narrow splits a provable flat cell too", async () => {
  const path = await ledgerWith("**背景**：p\n\n**验收判据**\n- 甲\n- 乙\n");
  const result = await run(["narrow", path, "1", "--criteria=- 甲；- 乙改"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("note: split flat criteria into 2 items");
  expect((await show(path)).criteriaItems).toEqual(["甲", "乙改"]);
});

test("B1 an unprovable cell is written as one item, with no split note", async () => {
  const path = await ledgerWith("**背景**：p\n\n**验收判据**\n- 甲\n");
  // A `；1. ` inside inline code is not a boundary (#211).
  const result = await run(["criteria", path, "1", "--criteria", "1. `a；2. b` 只有一条"]);
  expect(result.code).toBe(0);
  expect(result.stderr).not.toContain("split flat criteria");
  expect((await show(path)).criteriaItems).toEqual(["`a；2. b` 只有一条"]);
  // Numbers that do not count up by one are not one list.
  const skip = await run(["criteria", path, "1", "--criteria", "1. 甲；3. 乙"]);
  expect(skip.stderr).not.toContain("split flat criteria");
  expect((await show(path)).criteriaItems!.length).toBe(1);
});
