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
  { label: "第六十七轮复核（2026-12-01）", stamped: newest, reason: "older round and date" },
  { label: "第六十七轮复核（2026-12-01）", stamped: head("日志", 1), reason: "older date with no stamped round number" },
])("one stamp moves an unstamped round with $reason", async ({ label, stamped }) => {
  await expectConsistentPreview(fixture(head(label), stamped), [label]);
});

test.skipIf(!archiveWrites).each(["2026-10-10", "0099-01-01", "0000-01-01"])("one stamp moves an unstamped round with valid date %s alone", async (date) => {
  const label = `复测（${date}）`;
  await expectConsistentPreview(fixture(head(label), newest), [label]);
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
  const older = `${head("日志", 1)}\n[archived evidence](#issuemd-evidence-10)`;
  const recent = head("日志", 2);
  const explicit = "复测（2026-12-04）";
  const path = fixture(older, recent, head(explicit, 3));
  const result = await dryRun(path, "2", "--keep", explicit);
  expect(result.code).toBe(0);
  expect(result.stderr.split("\n").find((line) => line.includes("**日志** [latest 1]"))).toContain(`(${Buffer.byteLength(recent)} bytes)`);
  expect(result.stderr).toContain("**日志** [contains a --move-evidence link]");
});
