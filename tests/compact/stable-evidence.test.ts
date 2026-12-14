import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, canonical, tempDir } from "../kit.js";

const dir = tempDir("stable-evidence-");
let current = 0;
const old = "复核记录（2026-12-02 第一轮）";
const latest = "复核记录（2026-12-10 第二轮）";
const constraint = "写权威分区（本条的硬约束）";
const stamp = (label: string, seq: number, date: string) => `**${label}**：实测。 <!-- issuemd:seq ${seq} ${date} -->`;
const earlier = stamp(old, 1, "2026-12-02");
const later = stamp(latest, 2, "2026-12-10");
function ledger(...parts: string[]) {
  const file = join(dir, `ledger-${++current}.md`);
  writeFileSync(file, canonical.replace("\n### Issue 3:", `\n${parts.join("\n\n")}\n\n### Issue 3:`));
  return file;
}
async function json(args: string[], code = 0) {
  const actual = await run([...args, "--json"]);
  expect(actual.code, actual.stderr || actual.stdout).toBe(code);
  return JSON.parse(actual.stdout);
}
const body = (file: string, id: string) => ["body", file, id, "--to-archive", "--keep-latest", "1"];
function runs(view: { items: { runs: { blocks: { label: string; riding: string[] }[] }[] }[] }) {
  return view.items.flatMap((item) => item.runs.flatMap((range) => range.blocks));
}

test.skipIf(!archiveWrites)("structural labels do not ride on an old review; `--keep` is equally protective in batch", async () => {
  const file = ledger(earlier, `**${constraint}**：只准一个写端。`, later);
  const original = (await json(["show", file, "2"])).body.content;
  const noFlag = await json([...body(file, "2"), "--dry-run"]);
  expect(runs(noFlag)).toEqual([expect.objectContaining({ label: old, riding: [] })]);
  expect(noFlag.items[0].retainedLabels).toEqual(expect.arrayContaining([constraint, latest, "验收判据"]));
  expect(noFlag.items[0].retainedLabels).not.toContain(old);
  for (const target of ["2", "--all-open"]) {
    const preview = await json([...body(file, target), "--keep", constraint, "--dry-run"]);
    expect(runs(preview)).toEqual([expect.objectContaining({ label: old, riding: [] })]);
  }
  await json([...body(file, "2"), "--if-unchanged", noFlag.ifUnchanged]);
  expect((await json(["show", file, "2"])).body.content).toContain("只准一个写端。");
  const restore = ["body", file, "2", "--from-archive"];
  const reviewed = await json([...restore, "--dry-run"]);
  await json([...restore, "--if-unchanged", reviewed.ifUnchanged]);
  expect((await json(["show", file, "2"])).body.content).toBe(original);
  const exact = await json(["body", file, "2", "--to-archive", "--block", constraint, "--dry-run"]);
  expect(runs(exact)).toEqual([expect.objectContaining({ label: constraint })]);
});

test.skipIf(!archiveWrites)("a stamped structural label does not occupy a review slot", async () => {
  const file = ledger(stamp("编号对照", 1, "2026-12-01"), earlier.replace("seq 1", "seq 2"), later.replace("seq 2", "seq 3"));
  const preview = await json([...body(file, "2"), "--dry-run"]);
  expect(runs(preview).map(({ label }) => label)).toEqual([old]);
});

test.skipIf(!archiveWrites).each(["body", "compact"])("%s cannot make a retained mixed date newly eligible by moving its witness", async (verb) => {
  const noStamp = "实测（2026-12-02）";
  const file = ledger(`**${noStamp}**：另一次测试。`, earlier, later);
  const args = verb === "body" ? body(file, "--all-open") : ["compact", file, "--bodies", "keep-latest=1"];
  const preview = await json([...args, "--dry-run"]);
  expect(runs(preview).map(({ label }) => label)).toEqual([old]);
  await json([...args, ...(verb === "body" ? ["--if-unchanged", preview.ifUnchanged] : ["--if-plan", preview.plan])]);
  expect(runs(await json([...args, "--dry-run"]))).toEqual([]);
  expect((await json(["check", file])).compaction.bytes).toBe(0);
  expect(readFileSync(file, "utf8")).toContain(`**${noStamp}**`);
});

test("a protection name absent from every batch target refuses instead of quietly selecting other rounds", async () => {
  const file = ledger(earlier, later);
  const original = readFileSync(file);
  await json([...body(file, "--all-open"), "--keep", "不存在的结构标签", "--dry-run"], 2);
  expect(readFileSync(file)).toEqual(original);
});

test.skipIf(!archiveWrites)("deduplicating one physical move does not split a stamped append", async () => {
  const file = ledger(earlier, `**${constraint}**：live.`, earlier, later);
  const preview = await json([...body(file, "--all-open"), "--dry-run"]);
  expect(runs(preview)).toEqual([]);
});

test.skipIf(!archiveWrites)("physical reuse preserves the run identity that retained a duplicate", async () => {
  const a = "复测（2026-12-01）";
  const b = "实测（2026-12-03）";
  const pair = [`**${a}**：A。`, `**${b}**：B。`];
  const file = ledger(...pair, `**${constraint}**：live.`, ...pair, "**复测（2026-12-10）**：C。");
  const exact = ["body", file, "2", "--to-archive", "--block", a, "--occurrence", "1"];
  await applyReview(exact);
  await applyReview(["body", file, "2", "--from-archive"]);
  const args = body(file, "--all-open");
  const preview = await json([...args, "--dry-run"]);
  expect(runs(preview).map(({ label }) => label)).toEqual([a, b]);
  await json([...args, "--if-unchanged", preview.ifUnchanged]);
  expect(runs(await json([...args, "--dry-run"]))).toEqual([]);
});

test.skipIf(!archiveWrites)("a duplicate payload cannot leave part of the same declared round behind", async () => {
  const sameDeclaredRound = stamp("复测（2026-12-02 第一轮）", 2, "2026-12-02");
  const file = ledger(earlier, `**${constraint}**：live.`, earlier, "**发布约束**：Keep.", sameDeclaredRound, later.replace("seq 2", "seq 3"));
  await applyReview(["body", file, "2", "--to-archive", "--block", old, "--occurrence", "1"]);
  const preview = await json([...body(file, "--all-open"), "--dry-run"]);
  expect(runs(preview)).toEqual([]);
  expect(preview.items.find((item: { id: string }) => item.id === "2").roundSplit).toBeDefined();
});

test.skipIf(!archiveWrites)("explicitly moving a stamped structural label carries only established continuations", async () => {
  const name = "专项记录";
  const file = ledger(stamp(name, 1, "2026-12-02"), "**补充**：配套证据。", `**${constraint}**：live.`, later);
  const view = await json(["body", file, "2", "--to-archive", "--block", name, "--dry-run"]);
  expect(runs(view)).toEqual([expect.objectContaining({ label: name, riding: ["补充"] })]);
  expect(view.items[0].retainedLabels).toContain(constraint);
});

async function applyReview(args: string[]) {
  const { ifUnchanged } = await json([...args, "--dry-run"]);
  return json([...args, "--if-unchanged", ifUnchanged]);
}
