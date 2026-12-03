import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { rankRoundBlocks, type RoundBlock } from "./compaction.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-r42-keep-latest-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
const anchor = "**验收判据**：重启后保持上次宽度。\n";
let files = 0;

function fixture(...heads: string[]): string {
  const path = join(dir, `l${++files}.md`);
  expect(canonical).toContain(anchor);
  writeFileSync(path, canonical.replace(anchor, `${anchor}\n${heads.join("\n\n")}\n`));
  return path;
}

const head = (label: string, seq?: number) => `**${label}**：本轮结果。${seq == null ? "" : ` <!-- issuemd:seq ${seq} 2026-12-02 -->`}`;
const newest = head("第八十一轮复核", 1);
const dryRun = (path: string, target = "2", ...flags: string[]) =>
  run(["body", path, target, "--to-archive", "--keep-latest", "1", "--dry-run", ...flags]);

type PreviewItem = {
  id: string;
  runs: { bytes: number; blocks: { label: string }[] }[];
  kept: { label: string; reason: string }[];
};

const labelsMoved = (items: PreviewItem[]) => items.flatMap((item) =>
  item.runs.flatMap((run) => run.blocks.map((block) => block.label)));

async function expectConsistentPreview(path: string, moved: string[]) {
  const before = readFileSync(path);
  const preview = await dryRun(path, "--all-open", "--json");
  expect(preview.code).toBe(0);
  const { items } = JSON.parse(preview.stdout) as { items: PreviewItem[] };
  expect(labelsMoved(items)).toEqual(moved);

  const check = await run(["check", path, "--json"]);
  expect(check.code).toBe(0);
  const bytes = items.flatMap((item) => item.runs).reduce((total, run) => total + run.bytes, 0);
  expect(JSON.parse(check.stdout).compaction.bytes).toBe(bytes);
  expect(readFileSync(path)).toEqual(before);
  expect(existsSync(path.replace(/\.md$/, ".archive.md"))).toBe(false);
  return items.find((item) => item.id === "2")!;
}

test("one stamp moves an older unstamped round even when it follows the stamp", async () => {
  const label = "第六十七轮复核";
  const path = fixture(newest, head(label));
  const text = await dryRun(path);
  expect(text.code).toBe(0);
  expect(text.stderr).toContain("move 1 blocks");
  expect(text.stderr).toMatch(/#2 move .* \*\*第六十七轮复核\*\*/u);
  const json = await dryRun(path, "2", "--json");
  expect(json.code).toBe(0);
  expect(labelsMoved(JSON.parse(json.stdout).items)).toEqual([label]);
  await expectConsistentPreview(path, [label]);
});

test.each([
  { label: "第九十九轮复核", stamped: [newest], reason: "newer round" },
  { label: "第八十一轮复测", stamped: [newest], reason: "equal round" },
  { label: "第七十轮复核", stamped: [head("第六十轮复核", 1), newest], reason: "one stamp across two numbered heads" },
  { label: "第六十七轮复核（2026-12-03）", stamped: [newest], reason: "older round and newer date" },
  { label: "第九十九轮复核（2026-12-01）", stamped: [newest], reason: "newer round and older date" },
  { label: "复测（2026-12-03）", stamped: [newest], reason: "newer date alone" },
  { label: "复测（2026-12-02）", stamped: [newest], reason: "equal date" },
  { label: "第六十七轮复核", stamped: [head("日志", 1)], reason: "no stamped round number for comparison" },
])("one stamp keeps $reason as may be newer", async ({ label, stamped }) => {
  const path = fixture(head(label), ...stamped);
  const item = await expectConsistentPreview(path, []);
  expect(item.kept).toContainEqual({ label, reason: "may be newer" });
});

test.each([
  { label: "复测（2026-12-01）", stamped: newest, reason: "older date alone" },
  { label: "第六十七轮复核（2026-12-01）", stamped: newest, reason: "older round and date" },
  { label: "第六十七轮复核（2026-12-01）", stamped: head("日志", 1), reason: "older date with no stamped round number" },
])("one stamp moves an unstamped round with $reason", async ({ label, stamped }) => {
  await expectConsistentPreview(fixture(head(label), stamped), [label]);
});

test.each([
  { label: "复测（2026-00-10）", reason: "an invalid calendar date" },
  { label: "复测（2026-02-30）", reason: "a day the month does not have" },
])("one stamp keeps an unstamped round whose only evidence is $reason", async ({ label }) => {
  const path = fixture(head(label), newest);
  const item = await expectConsistentPreview(path, []);
  expect(item.kept).toContainEqual({ label, reason: "may be newer" });
});

test.each(["2026-10-10", "0099-01-01", "0000-01-01"])("one stamp moves an unstamped round with valid date %s alone", async (date) => {
  const label = `复测（${date}）`;
  await expectConsistentPreview(fixture(head(label), newest), [label]);
});

test("an unstamped review head with no order can still be moved explicitly by name", async () => {
  const label = "复测记录";
  const path = fixture(head(label));
  await expectConsistentPreview(path, []);
  const named = await run(["body", path, "2", "--to-archive", "--block", label, "--dry-run", "--json"]);
  expect(named.code).toBe(0);
  expect(labelsMoved(JSON.parse(named.stdout).items)).toEqual([label]);
});

test("two distinct stamps preserve the original forward-direction move set", async () => {
  const path = fixture(head("第六十七轮复核"), head("第六十轮复核", 1), head("第八十一轮复核", 2), head("第五十九轮复核"));
  // Stamps point forward. Round 67 sits before both and is below 81. Stamp 1
  // is outside the newest one stamp. Round 59 sits after both stamps and stays.
  const item = await expectConsistentPreview(path, ["第六十七轮复核", "第六十轮复核"]);
  expect(item.kept).toContainEqual({ label: "第五十九轮复核", reason: "may be newer" });
});

test("conflicting positions of distinct stamps still keep unstamped rounds", async () => {
  const label = "第五十九轮复核";
  const path = fixture(head("第八十轮复核", 2), head(label), head("第六十轮复核", 1), head("第八十一轮复核", 2));
  const item = await expectConsistentPreview(path, ["第六十轮复核"]);
  expect(item.kept).toContainEqual({ label, reason: "may be newer" });
});

const datedLegacy: RoundBlock = { label: "复测（2026-12-03）", line: 1, from: 0, to: 1, order: { date: "2026-12-03" }, riding: [] };
const datelessStamp: RoundBlock = { label: "日志", line: 2, from: 1, to: 2, order: {}, riding: [], stamp: 1 };

test("one stamp without a date cannot prove a date-only legacy block older", () => {
  const result = rankRoundBlocks([datedLegacy, datelessStamp], 1, new Set());
  expect(result.move).toEqual([]);
  expect(result.keep.get(datedLegacy)).toBe("may be newer");
});

test("one stamp with a later date proves a date-only legacy block older", () => {
  const stamped = { ...datelessStamp, stampDate: "2026-12-04" };
  expect(rankRoundBlocks([datedLegacy, stamped], 1, new Set()).move).toEqual([datedLegacy]);
});

test("known stamp direction retains its existing date comparison when stamp dates are missing", () => {
  const laterStamp = { ...datelessStamp, label: "日志 2", line: 3, from: 2, to: 3, stamp: 2 };
  expect(rankRoundBlocks([datedLegacy, datelessStamp, laterStamp], 1, new Set()).move).toEqual([datedLegacy, datelessStamp]);
});
