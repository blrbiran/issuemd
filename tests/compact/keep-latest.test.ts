import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { rankRoundBlocks, type RoundBlock } from "../../src/compaction.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";

const dir = tempDir("issuemd-r42-keep-latest-");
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

test.skipIf(!archiveWrites).each([
  { label: "复测（2026-12-01）", stamped: newest, reason: "older date alone" },
  { label: "复核记录（第六十七轮，HEAD `322327e`）", stamped: newest, reason: "older round number alone" },
  { label: "第六十七轮复核（2026-12-01）", stamped: newest, reason: "older round and date" },
  { label: "第六十七轮复核（2026-12-01）", stamped: head("复测记录", 1), reason: "older date with no stamped round number" },
])("one stamp moves an unstamped round with $reason", async ({ label, stamped }) => {
  await expectConsistentPreview(fixture(head(label), stamped), [label]);
});

test.skipIf(!archiveWrites).each(["2026-10-10", "0099-01-01", "0000-01-01"])("one stamp moves an unstamped round with valid date %s alone", async (date) => {
  const label = `复测（${date}）`;
  await expectConsistentPreview(fixture(head(label), newest), [label]);
});

test.skipIf(!archiveWrites)("one stamp leaves a newer unstamped round in place", async () => {
  const label = "复核记录（第八十九轮，HEAD `322327e`）";
  const item = await expectConsistentPreview(fixture(head(label), newest), []);
  expect(item.kept).toContainEqual(expect.objectContaining({ label, reason: "may be newer" }));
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

test("an overflowing equal round number cannot be ignored as evidence of a tie", () => {
  const block = { ...datedLegacy, order: { date: "2026-12-03", round: Infinity } };
  const stamped = { ...datelessStamp, order: { round: Infinity }, stampDate: "2026-12-04" };
  expect(rankRoundBlocks([block, stamped], 1, new Set()).move).toEqual([]);
});

test("known stamp direction retains its existing date comparison when stamp dates are missing", () => {
  const laterStamp = { ...datelessStamp, label: "日志 2", line: 3, from: 2, to: 3, stamp: 2 };
  expect(rankRoundBlocks([datedLegacy, datelessStamp, laterStamp], 1, new Set()).move).toEqual([datedLegacy, datelessStamp]);
});


test("a no-move preview with an explicit keep names retained blocks and their bytes", async () => {
  const older = "**复测（2026-11-01）**：OLD";
  const note = "**本轮裁定**：KEEP";
  const recent = "**复测（2026-11-04）**：NEW";
  const path = fixture(older, note, recent);
  const before = readFileSync(path);
  const result = await dryRun(path, "2", "--keep", "复测（2026-11-04）");
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("no rounds moved: --keep protections are in addition to --keep-latest");
  for (const [text, label, reason] of [
    [older, "复测（2026-11-01）", "latest 1"],
    [note, "本轮裁定", "stop label"],
    [recent, "复测（2026-11-04）", "--keep"],
  ] as const) {
    expect(result.stderr.split("\n").find((line) => line.includes(`**${label}**`))).toContain(`(${Buffer.byteLength(text)} bytes)`);
    expect(result.stderr).toContain(`**${label}** [${reason}]`);
  }
  const json = await dryRun(path, "2", "--keep", "复测（2026-11-04）", "--json");
  expect(JSON.parse(json.stdout)).toMatchObject({ noChanges: true, report: expect.stringContaining("no rounds moved: --keep protections") });
  expect(readFileSync(path)).toEqual(before);
  expect(existsSync(path.replace(/\.md$/, ".archive.md"))).toBe(false);
});


test("retained bytes belong to the actual round when a skipped older round has the same label", async () => {
  const older = `${head("复测记录", 1)}\n[archived evidence](#issuemd-evidence-10)`;
  const recent = head("复测记录", 2);
  const explicit = "复测（2026-12-04）";
  const path = fixture(older, recent, head(explicit, 3));
  const result = await dryRun(path, "2", "--keep", explicit);
  expect(result.code).toBe(0);
  expect(result.stderr.split("\n").find((line) => line.includes("**复测记录** [latest 1]"))).toContain(`(${Buffer.byteLength(recent)} bytes)`);
  expect(result.stderr).toContain("**复测记录** [contains a --move-evidence link]");
});

// #332: one human round written by two appends is one logical round. N counts
// rounds, not appends, and the round is never split.
const stamp = (seq: number, date = "2026-12-02") => ` <!-- issuemd:seq ${seq} ${date} -->`;
const sameRound = (suffix: string, seq: number) =>
  `**复核记录（2026-12-02 第九十九轮）${suffix}**：${suffix === "" ? "first" : "second"} part.${stamp(seq)}`;

test("a round written by two appends stays whole", async () => {
  const path = fixture(sameRound("", 1), sameRound(" 2", 2));
  const result = await dryRun(path, "2");
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("note: round 99, 2026-12-02 spans 2 appends and stays whole");
  expect(result.stderr).toContain("#2 total: move 0 blocks");
  expect(result.stderr).toContain("order: stamps");

  const json = await dryRun(path, "2", "--json");
  const item = (JSON.parse(json.stdout) as { items: PreviewItem[] }).items.find((entry) => entry.id === "2")!;
  expect(item).toMatchObject({ order: "stamps", rounds: [{ key: "round 99, 2026-12-02", blocks: 2, appends: 2 }] });
  const reasons = item.kept.filter(({ label }) => label.includes("第九十九轮")).map(({ reason }) => reason);
  expect(reasons).toEqual(["latest 1", "latest 1"]);
});

test.skipIf(!archiveWrites)("a split round is kept whole when N is raised, and refused when it would split", async () => {
  // 99 (two appends), then 100: keeping 1 must keep only 100, moving both 99 parts.
  const round = (n: number, suffix: string, seq: number) =>
    `**复核记录（2026-12-02 第${n}轮）${suffix}**：round ${n}.${stamp(seq)}`;
  const path = fixture(round(99, "", 1), round(99, " 2", 2), round(100, "", 3));
  const one = await dryRun(path, "2");
  expect(one.code).toBe(0);
  expect(one.stderr).toContain("#2 total: move 2 blocks in 1 runs");

  // 99, then 100, then 99 again: the same number in two non-adjacent groups.
  const split = fixture(round(99, "", 1), round(100, "", 2), round(99, " 2", 3));
  const refused = await dryRun(split, "2");
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("round 99, 2026-12-02 spans 2 non-adjacent appends");
  // N=2 would keep round 100 and the later round-99 group, splitting 99. N=3
  // keeps every group, so nothing moves.
  const all = await run(["body", split, "2", "--to-archive", "--keep-latest", "3", "--dry-run"]);
  expect(all.code).toBe(0);
  expect(all.stderr).toContain("#2 total: move 0 blocks");
});


test.skipIf(!archiveWrites)("a reused round number on a different label date does not join", async () => {
  const path = fixture(`**复核记录（2026-12-01 第九十九轮）**：previous.${stamp(1)}`, sameRound(" 2", 2));
  const result = await dryRun(path, "2", "--json");
  expect(result.code).toBe(0);
  const items: PreviewItem[] = JSON.parse(result.stdout).items;
  expect(labelsMoved(items)).toEqual(["复核记录（2026-12-01 第九十九轮）"]);
  expect(items[0]).not.toHaveProperty("rounds");
});


test("a newer append inserted before its round partner still keeps the round whole", async () => {
  const path = fixture(sameRound(" 2", 2), sameRound("", 1));
  const preview = await dryRun(path, "2", "--json");
  expect(preview.code).toBe(0);
  const items: PreviewItem[] = JSON.parse(preview.stdout).items;
  expect(labelsMoved(items)).toEqual([]);
  expect(items[0]).toMatchObject({ rounds: [{ blocks: 2, appends: 2 }] });
});


test.skipIf(!archiveWrites)("a longer invalid date cannot group by its valid prefix", async () => {
  const invalid = "复核记录（2026-12-020 第九十九轮）";
  const path = fixture(`**${invalid}**：previous.${stamp(1)}`, sameRound(" 2", 2));
  const preview = await dryRun(path, "2", "--json");
  expect(preview.code).toBe(0);
  const { items } = JSON.parse(preview.stdout) as { items: PreviewItem[] };
  expect(labelsMoved(items)).toEqual([invalid]);
});
