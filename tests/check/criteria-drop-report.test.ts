import { applyReviewed } from "../reviewed-write.js";
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { tempDir, skipOnWin32, WIN32 } from "../kit.js";

// Round 37 A2: W276 means "items removed with no counterpart". Rewording an
// item while the count stays the same is a change, reported as a note and in
// --json `criteriaChanged`, never as a W276 removal.

const dir = tempDir("issuemd-r37-loss-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
let seq = 0;
const write = (name: string, text: string) => { const p = join(dir, name); writeFileSync(p, text); return p; };

async function ledgerWith(body: string): Promise<string> {
  const path = write(`${++seq}.md`, template);
  const bodyFile = write(`b-${++seq}.md`, body);
  expect((await run(["new", path, "--title", "t1", "--body-file", bodyFile])).code).toBe(0);
  return path;
}
const w276 = (stdout: string) => JSON.parse(stdout).warnings.filter((d: { code: string }) => d.code === "W276");

test("A2 body --body-file: rewording the only item is not a W276 removal", async () => {
  const path = await ledgerWith("**背景**：p\n\n**验收判据**\n1. 甲。\n");
  const b = write(`b-${++seq}.md`, "**背景**：p\n\n**验收判据**\n1. 甲改。\n");
  const result = await run(["body", path, "1", "--body-file", b, "--json"]);
  expect(result.code).toBe(0);
  const envelope = JSON.parse(result.stdout);
  expect(w276(result.stdout)).toEqual([]);
  expect(envelope.criteriaChanged).toEqual([{ id: "1", from: "甲。", to: "甲改。" }]);
  const text = await run(["body", path, "1", "--body-file", write(`b-${++seq}.md`, "**背景**：p\n\n**验收判据**\n1. 甲再改。\n")]);
  expect(text.stderr).not.toContain("removed");
  expect(text.stderr).toContain("note: reworded 1 criteria item for #1");
});

test("A2 criteria: a reword plus a drop reports only the dropped item", async () => {
  const path = await ledgerWith("**背景**：p\n\n**验收判据**\n- 甲条第一\n- 乙条第二\n- 丙条第三\n");
  const c = write(`c-${++seq}.txt`, "- 甲条第一（改）\n- 丙条第三\n");
  const result = await applyReviewed(["criteria", path, "1", "--criteria-file", c, "--json"]);
  expect(result.code).toBe(0);
  const [w] = w276(result.stdout);
  expect(w.removed).toEqual(["乙条第二"]);
  expect([w.from, w.to]).toEqual([3, 2]);
  expect(JSON.parse(result.stdout).criteriaChanged).toEqual([{ id: "1", from: "甲条第一", to: "甲条第一（改）" }]);
});

test("A2 narrow: same count reworded is quiet on W276", async () => {
  const path = await ledgerWith("**背景**：p\n\n**验收判据**\n- 甲\n- 乙\n");
  const c = write(`c-${++seq}.txt`, "- 甲\n- 乙改\n");
  const result = await applyReviewed(["narrow", path, "1", "--criteria-file", c, "--json"]);
  expect(result.code).toBe(0);
  expect(w276(result.stdout)).toEqual([]);
});

test.skipIf(skipOnWin32(WIN32.manifest))("A2 manifest: reword is not W276; a manifest wipe names the manifest switch", async () => {
  const path = await ledgerWith("**背景**：p\n\n**验收判据**\n1. 甲。\n");
  const b = write(`b-${++seq}.md`, "**背景**：p\n\n**验收判据**\n1. 甲改。\n");
  const m = write(`m-${++seq}.json`, JSON.stringify({ version: 1, items: [{ id: "1", file: b }] }));
  const dry = await run(["body", path, "--from-manifest", m, "--dry-run", "--json"]);
  expect(dry.code).toBe(0);
  expect(w276(dry.stdout)).toEqual([]);
  const blank = write(`b-${++seq}.md`, "**背景**：p\n");
  const m2 = write(`m-${++seq}.json`, JSON.stringify({ version: 1, items: [{ id: "1", file: blank, dropCriteria: true, allowRemove: ["验收判据"] }] }));
  const wipe = await run(["body", path, "--from-manifest", m2, "--dry-run", "--json"]);
  expect(wipe.code).toBe(0);
  const [w] = w276(wipe.stdout);
  expect(w.message).toContain("\"dropCriteria\": true");
  expect(w.message).not.toContain("--drop-criteria");
});

// Review follow-up: pairing needs a similarity floor (bigram Dice ≥ 0.3).
test("A2 two rewords plus one removal: only the removal is W276", async () => {
  const path = await ledgerWith("**背景**：p\n\n**验收判据**\n- 启动后十秒内响应\n- 日志写入磁盘\n- 完全无关的第三条\n");
  const c = write(`c-${++seq}.txt`, "- 启动后五秒内响应\n- 日志写入本地磁盘\n");
  const result = await applyReviewed(["criteria", path, "1", "--criteria-file", c, "--json"]);
  const [w] = w276(result.stdout);
  expect(w.removed).toEqual(["完全无关的第三条"]);
  expect(JSON.parse(result.stdout).criteriaChanged.map((x: { from: string }) => x.from)).toEqual(["启动后十秒内响应", "日志写入磁盘"]);
});

test("A2 an unrelated replacement is a removal plus an addition, not a reword", async () => {
  const path = await ledgerWith("**背景**：p\n\n**验收判据**\n- 甲乙丙丁\n");
  const c = write(`c-${++seq}.txt`, "- 子丑寅卯\n");
  const result = await applyReviewed(["criteria", path, "1", "--criteria-file", c, "--json"]);
  expect(w276(result.stdout)[0].removed).toEqual(["甲乙丙丁"]);
  expect(JSON.parse(result.stdout).criteriaChanged).toBeUndefined();
});

test("A2 reordered items: no W276 and no reworded note", async () => {
  const path = await ledgerWith("**背景**：p\n\n**验收判据**\n- 甲条\n- 乙条\n");
  const c = write(`c-${++seq}.txt`, "- 乙条\n- 甲条\n");
  const result = await run(["criteria", path, "1", "--criteria-file", c]);
  expect(result.code).toBe(0);
  expect(result.stderr).not.toContain("removed");
  expect(result.stderr).not.toContain("reworded");
});

test("A2 criteria: dropping one of two duplicate items is W276 for that copy", async () => {
  const path = await ledgerWith("**背景**：p\n\n**验收判据**\n- 甲条\n- 甲条\n- 乙条\n");
  const c = write(`c-${++seq}.txt`, "- 甲条\n- 乙条\n");
  const result = await applyReviewed(["criteria", path, "1", "--criteria-file", c, "--json"]);
  expect(w276(result.stdout)[0].removed).toEqual(["甲条"]);
  expect(JSON.parse(result.stdout).criteriaChanged).toBeUndefined();
});

test("A2 the reworded note quotes items without JSON escaping", async () => {
  const path = await ledgerWith("**背景**：p\n\n**验收判据**\n- 甲条\n");
  const c = write(`c-${++seq}.txt`, "- 甲条改\n");
  const result = await applyReviewed(["criteria", path, "1", "--criteria-file", c]);
  expect(result.stderr).toContain("note: reworded 1 criteria item for #1: '甲条' → '甲条改'");
});
