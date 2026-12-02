import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// #201: `body --append` wrote a second copy of an existing label without a
// word, but `--before` then refused to target a label that occurs twice — one
// successful write made the label permanently unaddressable. The write side
// and the locate side now share one rule: the label must stay unique.

const dir = mkdtempSync(join(tmpdir(), "issuemd-append-duplicate-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
const body = (text: string) => { const p = join(dir, `b-${++seq}.md`); writeFileSync(p, text); return p; };

async function issueWith(label: string): Promise<string> {
  const path = fixture();
  // #2 already has 现象/根因/期望/验收判据; add a distinct label block.
  expect((await run(["body", path, "2", "--append", "--before", "验收判据", "--body-file", body(`**${label}**：第一段。\n`)])).code).toBe(0);
  return path;
}

test("appending the same label twice is refused with three ways out", async () => {
  const path = await issueWith("复测记录 A");
  const before = readFileSync(path);
  const again = await run(["body", path, "2", "--append", "--before", "根因", "--body-file", body("**复测记录 A**：第二段。\n")]);
  expect(again.code).toBe(2);
  expect(readFileSync(path)).toEqual(before);
  expect(again.stderr).toContain("duplicate label **复测记录 A**");
  expect(again.stderr).toContain("rename it");
  expect(again.stderr).toContain("--before");
  expect(again.stderr).toContain("--body-file");
});

test("a brand-new label appends once, and the auto review label stays unique", async () => {
  const path = await issueWith("复测记录 A");
  // A fresh label is fine.
  expect((await run(["body", path, "2", "--append", "--before", "根因", "--body-file", body("**新补充**：x。\n")])).code).toBe(0);
  // Plain prose after criteria still injects a unique 复测记录.
  expect((await run(["body", path, "2", "--append", "--body-file", body("普通一段。\n")])).code).toBe(0);
  const view = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  // Round 38 §8 R8: the injected label is dated.
  expect(Object.keys(view.labels).some((key) => /^复测记录（\d{4}-\d{2}-\d{2}）$/u.test(key))).toBe(true);
});

test("Q/A dialogue may repeat (W206 exempts it)", async () => {
  const path = fixture();
  expect((await run(["body", path, "2", "--append", "--before", "验收判据", "--body-file", body("**Q**：问题一？\n\n**A**：答案一。\n")])).code).toBe(0);
  const again = await run(["body", path, "2", "--append", "--before", "验收判据", "--body-file", body("**Q**：问题二？\n\n**A**：答案二。\n")]);
  expect(again.code).toBe(0);
});