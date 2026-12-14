import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { tempDir, skipOnWin32, WIN32 } from "../kit.js";

// Round 38 #215: a whole-body rewrite that shrinks a block (the label stays,
// non-empty lines go) was silent: `warnings: []`, exit 0, `check --strict`
// clean. Both write paths (`body --body-file`, `body --from-manifest`) now put
// one W280 record per removed, emptied or shrunk block (and shrunk preamble)
// into the receipt's `warnings[]`. Write-time only, like W276; never a gate.

const dir = tempDir("issuemd-r38-shrink-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
let seq = 0;
const write = (name: string, text: string) => { const p = join(dir, name); writeFileSync(p, text); return p; };
async function ledgerWith(body: string): Promise<string> {
  const path = write(`${++seq}.md`, template);
  expect((await run(["new", path, "--title", "t1", "--body-file", write(`b-${++seq}.md`, body)])).code).toBe(0);
  return path;
}
function manifest(id: string, body: string, allowRemove?: string[]): string {
  const file = `item-${++seq}.md`;
  writeFileSync(join(dir, file), body);
  return write(`m-${++seq}.json`, JSON.stringify({ version: 1, items: [{ id, file, ...(allowRemove ? { allowRemove } : {}) }] }));
}
async function viaManifest(path: string, body: string, allowRemove?: string[]) {
  const m = manifest("1", body, allowRemove);
  const preview = await run(["body", path, "--from-manifest", m, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const plan = JSON.parse(preview.stdout);
  const applied = await run(["body", path, "--from-manifest", m, "--if-plan", plan.plan, "--json"]);
  expect(applied.code).toBe(0);
  return { preview: plan, applied: JSON.parse(applied.stdout), stderr: applied.stderr };
}
const w280 = (envelope: { warnings: { code: string }[] }) => envelope.warnings.filter(({ code }) => code === "W280") as Record<string, any>[];

const ROOT = "**根因**：甲\n- 一\n- 二\n- 三\n- 四\n";
const original = `**现象**：p\n\n${ROOT}\n**验收判据**\n- 判据\n`;
const shrunk = "**现象**：p\n\n**根因**：甲\n\n**验收判据**\n- 判据\n";

test("#215 body --body-file: a block that loses lines is a W280 record", async () => {
  const path = await ledgerWith(original);
  const result = await run(["body", path, "1", "--body-file", write(`s-${++seq}.md`, shrunk), "--json"]);
  expect(result.code).toBe(0);
  const records = w280(JSON.parse(result.stdout));
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({ code: "W280", id: "1", label: "根因", change: "shrunk", lines: { before: 5, after: 1 } });
  expect(records[0]!.bytes.before).toBe(Buffer.byteLength(ROOT.trimEnd(), "utf8"));
  expect(records[0]!.bytes.after).toBe(Buffer.byteLength("**根因**：甲", "utf8"));
  expect(records[0]!.occurrence).toBeUndefined();
  // One short human line (stderr; `report` under --json). Never a check finding.
  expect(JSON.parse(result.stdout).report).toMatch(/W280.*\*\*根因\*\* 5 → 1/);
  const text = await run(["body", await ledgerWith(original), "1", "--body-file", write(`s-${++seq}.md`, shrunk)]);
  expect(text.stderr.split("\n").filter((line) => line.includes("W280"))).toHaveLength(1);
  const check = await run(["check", path, "--strict", "--json"]);
  expect(check.code).toBe(0);
  expect(check.stdout).not.toContain("W280");
});

test.skipIf(skipOnWin32(WIN32.manifest))("#215 body --from-manifest: the same record in dry-run and apply, no allowRemove needed", async () => {
  const path = await ledgerWith(original);
  const { preview, applied } = await viaManifest(path, shrunk);
  for (const envelope of [preview, applied]) {
    const records = w280(envelope);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ id: "1", label: "根因", change: "shrunk", lines: { before: 5, after: 1 } });
  }
});

test.skipIf(skipOnWin32(WIN32.manifest))("#215 preamble that shrinks 2 → 1 lines is reported on both paths", async () => {
  const body = "第一行散文。\n第二行散文。\n\n**现象**：p\n\n**验收判据**\n- 判据\n";
  const next = "第一行散文。\n\n**现象**：p\n\n**验收判据**\n- 判据\n";
  const single = await ledgerWith(body);
  const one = JSON.parse((await run(["body", single, "1", "--body-file", write(`p-${++seq}.md`, next), "--json"])).stdout);
  expect(w280(one)).toEqual([expect.objectContaining({ label: "(preamble)", change: "shrunk", lines: { before: 2, after: 1 } })]);
  const batch = await ledgerWith(body);
  const { applied } = await viaManifest(batch, next);
  expect(w280(applied)).toEqual([expect.objectContaining({ label: "(preamble)", change: "shrunk", lines: { before: 2, after: 1 } })]);
});

test("#215 a rewording that keeps the non-empty line count does not warn", async () => {
  const path = await ledgerWith(original);
  const reworded = original.replace("- 二", "- 二（改写得更长一些）").replace("甲", "乙");
  const result = await run(["body", path, "1", "--body-file", write(`r-${++seq}.md`, reworded), "--json"]);
  expect(result.code).toBe(0);
  expect(w280(JSON.parse(result.stdout))).toEqual([]);
});

test.skipIf(skipOnWin32(WIN32.manifest))("#215 a removed block is a W280 record too, and `blocks` stays", async () => {
  const path = await ledgerWith(original);
  const result = await run(["body", path, "1", "--body-file", write(`d-${++seq}.md`, "**现象**：p\n\n**验收判据**\n- 判据\n"), "--json"]);
  const envelope = JSON.parse(result.stdout);
  expect(w280(envelope)).toEqual([expect.objectContaining({ label: "根因", change: "removed", lines: { before: 5, after: 0 } })]);
  expect(envelope.blocks.removed[0].label).toBe("根因");
  expect(envelope.report).toContain("removed non-empty block(s)");
  // The manifest still gates a removal behind allowRemove, and reports it.
  const batch = await ledgerWith(original);
  const refused = await run(["body", batch, "--from-manifest", manifest("1", "**现象**：p\n\n**验收判据**\n- 判据\n"), "--dry-run"]);
  expect(refused.code).toBe(2);
  const { applied } = await viaManifest(batch, "**现象**：p\n\n**验收判据**\n- 判据\n", ["根因"]);
  expect(w280(applied)).toEqual([expect.objectContaining({ label: "根因", change: "removed" })]);
});

test.skipIf(skipOnWin32(WIN32.manifest))("#215 a same-size rewrite inside the newest round names that round", async () => {
  const path = await ledgerWith(original);
  for (const [date, child, content] of [["2026-11-01", "本轮输出（甲）", "old evidence"], ["2026-11-02", "本轮输出（乙）", "new evidence"]]) {
    const input = write(`a-${++seq}.md`, `**复核记录（${date}）**：\n\n**${child}**：${content}\n`);
    expect((await run(["body", path, "1", "--append", "--body-file", input])).code).toBe(0);
  }
  const body = (await run(["show", path, "1", "--body-only"])).stdout;
  const { preview, applied } = await viaManifest(path, body.replace("new evidence", "bad evidence"));
  for (const envelope of [preview, applied]) {
    expect(envelope.items[0].blocks.replacedNewest).toEqual([expect.objectContaining({ label: "复核记录（2026-11-02）" })]);
    expect(envelope.report).toContain("replaced newest review round");
  }
  const justOld = await viaManifest(path, body.replace("new evidence", "bad evidence").replace("old evidence", "old corrected"));
  expect(justOld.preview.items[0].blocks.replacedNewest).toBeUndefined();
});

test("#215 a shrunk copy of a duplicated label names its occurrence", async () => {
  const body = "**复核记录**：一\n- a\n- b\n\n**复核记录**：二\n- c\n- d\n\n**验收判据**\n- 判据\n";
  const path = await ledgerWith(body);
  const next = "**复核记录**：一\n- a\n- b\n\n**复核记录**：二\n\n**验收判据**\n- 判据\n";
  const result = await run(["body", path, "1", "--body-file", write(`o-${++seq}.md`, next), "--json"]);
  expect(w280(JSON.parse(result.stdout))).toEqual([expect.objectContaining({ label: "复核记录", occurrence: 2, change: "shrunk", lines: { before: 3, after: 1 } })]);
});

test("#215 renaming one copy of a duplicated label is not a removal", async () => {
  const body = "**复核记录**：一\n- a\n\n**复核记录**：二\n- b\n\n**验收判据**\n- 判据\n";
  for (const renamed of [
    "**复核记录**：一\n- a\n\n**复核记录 2**：二\n- b\n\n**验收判据**\n- 判据\n",
    "**复核记录 1**：一\n- a\n\n**复核记录**：二\n- b\n\n**验收判据**\n- 判据\n",
  ]) {
    const path = await ledgerWith(body);
    const result = await run(["body", path, "1", "--body-file", write(`n-${++seq}.md`, renamed), "--json"]);
    expect(result.code).toBe(0);
    const envelope = JSON.parse(result.stdout);
    expect(envelope.report ?? "").not.toContain("removed non-empty block(s)");
    expect(envelope.blocks?.removed ?? []).toEqual([]);
    expect(w280(envelope)).toEqual([]);
  }
});

test.skipIf(skipOnWin32(WIN32.manifest))("#215 a unique label that disappears is still a removal (the manifest gate is unchanged)", async () => {
  const path = await ledgerWith(original);
  const renamed = original.replace("**根因**", "**根因分析**");
  const refused = await run(["body", path, "--from-manifest", manifest("1", renamed), "--dry-run"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("**根因**");
});

test.skipIf(skipOnWin32(WIN32.manifest))("#215 review: a numbered label with unrelated content is a removal, not a rename of a duplicate", async () => {
  const body = "**复核记录**：一\n- a\n\n**复核记录**：二（最新一轮）\n- b\n- c\n\n**验收判据**\n- 判据\n";
  const next = "**复核记录**：一\n- a\n\n**复核记录 3**：完全不同\n- x\n- y\n\n**验收判据**\n- 判据\n";
  const path = await ledgerWith(body);
  const refused = await run(["body", path, "--from-manifest", manifest("1", next), "--dry-run"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain("**复核记录**");
  const result = await run(["body", path, "1", "--body-file", write(`u-${++seq}.md`, next), "--json"]);
  expect(result.code).toBe(0);
  expect(w280(JSON.parse(result.stdout))).toEqual([expect.objectContaining({ label: "复核记录", occurrence: 2, change: "removed" })]);
  // Same content under a numbered label (or its first line kept) is still a rename.
  for (const renamed of [
    "**复核记录**：一\n- a\n\n**复核记录 3**：二（最新一轮）\n- b\n- c\n- d\n\n**验收判据**\n- 判据\n",
    "**复核记录**：一\n- a\n\n**复核记录 3**：二（最新一轮）\n- b2\n- c2\n\n**验收判据**\n- 判据\n",
  ]) {
    const again = await ledgerWith(body);
    const envelope = JSON.parse((await run(["body", again, "1", "--body-file", write(`r-${++seq}.md`, renamed), "--json"])).stdout);
    expect(envelope.blocks?.removed ?? []).toEqual([]);
    expect(w280(envelope)).toEqual([]);
  }
});
