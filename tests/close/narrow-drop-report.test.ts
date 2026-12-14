import { applyReviewed } from "../reviewed-write.js";
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { tempDir, skipOnWin32, WIN32 } from "../kit.js";

// One criteria-loss rule for every write that replaces criteria (#217 #220
// #225): wiping all items is refused unless the caller opts in; a partial loss
// is written but named, and a structured W276 lands in the --json warnings.
// A batch (#215) must also name the non-empty blocks it may remove.

const dir = tempDir("issuemd-r36-loss-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
let seq = 0;
const write = (name: string, text: string) => { const p = join(dir, name); writeFileSync(p, text); return p; };

async function ledgerWith(body: string): Promise<string> {
  const path = write(`${++seq}.md`, template);
  const bodyFile = write(`b-${++seq}.md`, body);
  expect((await run(["new", path, "--title", "t1", "--body-file", bodyFile])).code).toBe(0);
  return path;
}
const three = "**背景**：p\n\n**验收判据**\n- 甲条\n- 乙条\n- 丙条\n";
const items = async (path: string) => JSON.parse((await run(["show", path, "1", "--json"])).stdout).criteriaItems;
function manifest(entries: Record<string, unknown>[]): string {
  return write(`m-${++seq}.json`, JSON.stringify({ version: 1, items: entries }));
}

test("#220 narrow names the items it drops, in text and as W276 in --json", async () => {
  const path = await ledgerWith(three);
  const c = write(`c-${++seq}.txt`, "- 甲条\n");
  const result = await applyReviewed(["narrow", path, "1", "--criteria-file", c, "--status", "部分解决", "--note", "r", "--json"]);
  expect(result.code).toBe(0);
  const envelope = JSON.parse(result.stdout);
  const w = envelope.warnings.find((d: { code: string }) => d.code === "W276");
  expect(w).toBeDefined();
  expect(w.id).toBe("1");
  expect(w.removed).toEqual(["乙条", "丙条"]);
  expect([w.from, w.to]).toEqual([3, 1]);
  expect(envelope.report).toContain("removed 2 of 3 criteria items");
  expect(await items(path)).toEqual(["甲条"]);
});

test("#220 criteria: dry-run shows the item count change; feeding the flat string back warns", async () => {
  const path = await ledgerWith(three);
  const flat = JSON.parse((await run(["show", path, "1", "--json"])).stdout).criteria;
  const dry = await run(["criteria", path, "1", "--criteria", flat, "--dry-run"]);
  expect(dry.stderr).toContain("criteria items: 3 → 1");
  const real = await applyReviewed(["criteria", path, "1", "--criteria", flat]);
  expect(real.code).toBe(0);
  // Round 37 A2: 3 → 1 removes two items; the third became the joined text
  // (a reword, reported as a note, not a removal).
  expect(real.stderr).toContain("warning: removed 2 of 3 criteria items for #1");
  expect(real.stderr).toContain("note: reworded 1 criteria item for #1");
});

test("#220 criteria without a loss stays quiet", async () => {
  const path = await ledgerWith(three);
  const c = write(`c-${++seq}.txt`, "- 甲条\n- 乙条\n- 丙条\n- 丁条\n");
  const result = await run(["criteria", path, "1", "--criteria-file", c, "--json"]);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).warnings).toEqual([]);
});

test("#225 body --body-file partial loss carries a structured W276", async () => {
  const path = await ledgerWith(three);
  const b = write(`b-${++seq}.md`, "**背景**：p\n\n**验收判据**\n- 甲条\n");
  const result = await run(["body", path, "1", "--body-file", b, "--json"]);
  expect(result.code).toBe(0);
  const w = JSON.parse(result.stdout).warnings.find((d: { code: string }) => d.code === "W276");
  expect(w.removed).toEqual(["乙条", "丙条"]);
  // --drop-criteria wipes on purpose and still leaves an acknowledged record.
  const blank = write(`b-${++seq}.md`, "**背景**：p\n");
  const wiped = await run(["body", path, "1", "--body-file", blank, "--drop-criteria", "--json"]);
  expect(wiped.code).toBe(0);
  const ack = JSON.parse(wiped.stdout).warnings.find((d: { code: string }) => d.code === "W276");
  expect(ack.to).toBe(0);
  expect(ack.message).toContain("--drop-criteria");
});

test.skipIf(skipOnWin32(WIN32.manifest))("#217 a batch that wipes an issue's criteria is refused unless the item opts in", async () => {
  const path = await ledgerWith(three);
  const before = readFileSync(path, "utf8");
  const b2 = write(`b-${++seq}.md`, "**背景**：p\n");
  const m = manifest([{ id: "1", file: b2 }]);
  const dry = await run(["body", path, "--from-manifest", m, "--dry-run"]);
  expect(dry.code).toBe(2);
  expect(dry.stderr).toContain("would remove all 3 criteria items for #1");
  expect(readFileSync(path, "utf8")).toBe(before);
  const opt = manifest([{ id: "1", file: b2, dropCriteria: true, allowRemove: ["验收判据"] }]);
  const preview = await run(["body", path, "--from-manifest", opt, "--dry-run"]);
  expect(preview.code).toBe(0);
  const plan = /plan: (v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64})/.exec(preview.stderr)![1]!;
  const applied = await run(["body", path, "--from-manifest", opt, "--if-plan", plan, "--json"]);
  expect(applied.code).toBe(0);
  const w = JSON.parse(applied.stdout).warnings.find((d: { code: string }) => d.code === "W276");
  expect(w.to).toBe(0);
});

test.skipIf(skipOnWin32(WIN32.manifest))("#217 a partial batch loss names the items, the same way as one body", async () => {
  const path = await ledgerWith(three);
  const b = write(`b-${++seq}.md`, "**背景**：p\n\n**验收判据**\n- 甲条\n");
  const m = manifest([{ id: "1", file: b }]);
  const dry = await run(["body", path, "--from-manifest", m, "--dry-run", "--json"]);
  expect(dry.code).toBe(0);
  const envelope = JSON.parse(dry.stdout);
  expect(envelope.report).toContain("warning: removed 2 of 3 criteria items for #1");
  expect(envelope.warnings.find((d: { code: string }) => d.code === "W276").removed).toEqual(["乙条", "丙条"]);
});

test.skipIf(skipOnWin32(WIN32.manifest))("#215 a batch must list the non-empty blocks it removes; --json carries per-item blocks", async () => {
  const path = await ledgerWith("**背景**：p\n\n**复核记录（第十轮）**：最新结论\n\n**验收判据**\n- 甲条\n");
  const b = write(`b-${++seq}.md`, "**背景**：p\n\n**验收判据**\n- 甲条\n");
  const m = manifest([{ id: "1", file: b }]);
  const refused = await run(["body", path, "--from-manifest", m, "--dry-run"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("#1 would remove non-empty block(s) **复核记录（第十轮）**");
  expect(refused.stderr).toContain("allowRemove");
  const ok = manifest([{ id: "1", file: b, allowRemove: ["复核记录（第十轮）"] }]);
  const dry = await run(["body", path, "--from-manifest", ok, "--dry-run", "--json"]);
  expect(dry.code).toBe(0);
  const envelope = JSON.parse(dry.stdout);
  expect(envelope.items[0].id).toBe("1");
  expect(envelope.items[0].blocks.removed.map((b: { label: string }) => b.label)).toEqual(["复核记录（第十轮）"]);
});

test.skipIf(skipOnWin32(WIN32.manifest))("#215 emptying a kept label is a removal too", async () => {
  const path = await ledgerWith("**背景**：p\n\n**根因**：\n一\n二\n三\n\n**验收判据**\n- 甲条\n");
  const b = write(`b-${++seq}.md`, "**背景**：p\n\n**根因**：\n\n**验收判据**\n- 甲条\n");
  const m = manifest([{ id: "1", file: b }]);
  const refused = await run(["body", path, "--from-manifest", m, "--dry-run"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("**根因**");
});

test.skipIf(skipOnWin32(WIN32.manifest))("#218 --if-unchanged is refused in manifest mode and points at --if-plan", async () => {
  const path = await ledgerWith(three);
  const b = write(`b-${++seq}.md`, three.replace("p", "q"));
  const m = manifest([{ id: "1", file: b }]);
  const preview = await run(["body", path, "--from-manifest", m, "--dry-run"]);
  const plan = /plan: (v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64})/.exec(preview.stderr)![1]!;
  const result = await run(["body", path, "--from-manifest", m, "--if-plan", plan, "--if-unchanged", "0000000000000000"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("--if-plan");
});

test("#216 a whole-body rewrite that creates a duplicate label says so", async () => {
  const path = await ledgerWith(three);
  const b = write(`b-${++seq}.md`, "**复核记录**：a\n\n**复核记录**：b\n\n**验收判据**\n- 甲条\n- 乙条\n- 丙条\n");
  const result = await run(["body", path, "1", "--body-file", b]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("duplicate label **复核记录**");
});
