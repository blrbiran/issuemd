import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { comparable, compareRoundOrder, planEvidenceMove, roundBlocks, type EvidencePlan } from "./compaction.js";
import { parseLedger } from "./ledger.js";

// Round 39 Task 5 (#240, spec §4.5 as ruled by §12 item 5): a review head with
// no stamp, date or round number is kept and named, never riding; round
// numbers compare across heads that also carry a date; the date an old
// `narrow --note` wrote right after the label's colon is order evidence.

const dir = mkdtempSync(join(tmpdir(), "issuemd-r39-review-heads-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
const PLACEHOLDER = "PLACEHOLDER-BODY\n\n**验收判据**\n- 甲\n";
const snapshot = (stderr: string) => /snapshot: ([0-9a-f]{16})/.exec(stderr)![1]!;
const stamp = (seq: number, date = "2026-12-02") => ` <!-- issuemd:seq ${seq} ${date} -->`;

let files = 0;
/** A ledger file whose issue 1 body is `lines` verbatim. */
async function ledgerFile(lines: string[]): Promise<string> {
  const path = join(dir, `l${++files}.md`);
  const bodyFile = join(dir, `b${files}.md`);
  writeFileSync(path, template);
  writeFileSync(bodyFile, PLACEHOLDER);
  expect((await run(["new", path, "--title", "t1", "--body-file", bodyFile])).code).toBe(0);
  const text = readFileSync(path, "utf8").replace(PLACEHOLDER, lines.join("\n") + "\n");
  writeFileSync(path, text);
  return path;
}

function plan(path: string): EvidencePlan {
  const ledger = parseLedger(readFileSync(path, "utf8"));
  expect(ledger.errors).toEqual([]);
  const result = planEvidenceMove(ledger, "1", { keepLatest: 1, keep: [] });
  if ("error" in result) throw new Error(`unexpected error ${result.code}: ${result.error}`);
  return result;
}
const moved = (result: EvidencePlan) => result.runs.flatMap((run) => run.blocks.map((block) => block.label));

test("bare review head is kept and named", async () => {
  const path = await ledgerFile([
    "**复核记录（2026-11-01 第一轮）**：一",
    "",
    "**复核记录**：最新",
    "",
    "**复核记录（2026-11-03 第三轮）**：三",
  ]);
  const { blocks } = roundBlocks(parseLedger(readFileSync(path, "utf8")), "1");
  expect(blocks.map((block) => [block.label, block.riding])).toEqual([["复核记录（2026-11-01 第一轮）", []], ["复核记录（2026-11-03 第三轮）", []]]);

  const dry = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(dry.code).toBe(0);
  expect(dry.stderr).not.toContain("riding labels");
  expect(dry.stderr).toMatch(/#1 skip L\d+ \*\*复核记录\*\* \[review head without order\]/);
  expect(dry.stderr).toMatch(/#1 move L\d+(?:-L\d+)? .*\*\*复核记录（2026-11-01 第一轮）\*\*/);

  const json = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run", "--json"]);
  expect(json.code).toBe(0);
  const item = JSON.parse(json.stdout).items[0];
  expect(item.skipped).toContainEqual({ label: "复核记录", reason: "review head without order" });
  expect(item.runs.flatMap((run: { blocks: { label: string; riding: string[] }[] }) => run.blocks.map((block) => [block.label, block.riding])))
    .toEqual([["复核记录（2026-11-01 第一轮）", []]]);

  // The real write leaves the bare head in place, untouched.
  const written = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--if-unchanged", snapshot(dry.stderr)]);
  expect(written.code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(text).toContain("**复核记录**：最新");
  expect(text).toContain("**复核记录（2026-11-03 第三轮）**：三");
  expect(text).not.toContain("**复核记录（2026-11-01 第一轮）**");
});

test("three undated heads explain no changes", async () => {
  const path = await ledgerFile(["**复核记录**：a", "", "**复核记录 2**：b", "", "**复核记录 3**：c"]);
  const before = readFileSync(path, "utf8");
  const dry = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(dry.code).toBe(0);
  const result = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--if-unchanged", snapshot(dry.stderr)]);
  expect(result.code).toBe(0);
  expect(result.stdout).toBe("(no changes)\n");
  expect(result.stderr).toContain("3 review heads");
  expect(result.stderr).toContain("no stamp, date or round number");
  expect(readFileSync(path, "utf8")).toBe(before);

  const all = await run(["body", path, "--all-open", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(all.code).toBe(0);
  expect(all.stderr).toContain("3 review heads");

  const check = await run(["check", path, "--json"]);
  const compaction = JSON.parse(check.stdout).compaction;
  expect(compaction.unordered).toContainEqual({ id: "1", reason: "review head without order" });
  expect(compaction.candidates).toEqual([]);
});

test("old narrow date after colon is evidence", async () => {
  const path = await ledgerFile(["**复核记录**：2026-11-01 旧", "", "**复核记录**：2026-11-05 新"]);
  const result = plan(path);
  expect(result.unordered).toBeUndefined();
  expect(result.skipped).toEqual([]);
  const { blocks } = roundBlocks(parseLedger(readFileSync(path, "utf8")), "1");
  expect(blocks.map((block) => block.order)).toEqual([{ date: "2026-11-01" }, { date: "2026-11-05" }]);
  expect(result.runs.flatMap((run) => run.payload)).toEqual(["**复核记录**：2026-11-01 旧"]);
  expect(result.kept).toContainEqual({ label: "复核记录", reason: "latest 1" });

  // Only a date right after the colon counts; one later in the prose does not.
  const prose = await ledgerFile(["**复核记录**：见 2026-11-01 旧", "", "**复核记录**：2026-11-05 新"]);
  const proseResult = plan(prose);
  expect(proseResult.runs).toEqual([]);
  expect(proseResult.skipped).toContainEqual({ label: "复核记录", reason: "review head without order" });
});

test("round numbers compare across date+round heads", async () => {
  expect(comparable({ date: "2026-12-01", round: 53 }, { round: 66 })).toBe(true);
  expect(compareRoundOrder({ date: "2026-12-01", round: 53 }, { round: 66 })).toBeLessThan(0);
  // Date-only against round-only stays incomparable.
  expect(comparable({ date: "2026-12-01" }, { round: 66 })).toBe(false);

  const path = await ledgerFile(["**复核记录（2026-12-01 第五十三轮）**：旧", "", "**复核记录（第六十六轮）**：新"]);
  const dry = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(dry.code).toBe(0);
  const result = plan(path);
  expect(result.unordered).toBeUndefined();
  expect(moved(result)).toEqual(["复核记录（2026-12-01 第五十三轮）"]);

  // Reversed in the document, round numbers still pick the newest.
  const reversed = await ledgerFile(["**复核记录（第六十六轮）**：新", "", "**复核记录（2026-12-01 第五十三轮）**：旧"]);
  expect(moved(plan(reversed))).toEqual(["复核记录（2026-12-01 第五十三轮）"]);
});

test("stamps still win over round numbers", async () => {
  const path = await ledgerFile([
    `**复核记录（第九轮）**：先写${stamp(1)}`,
    "",
    `**复核记录（第二轮）**：后写${stamp(2)}`,
  ]);
  const result = plan(path);
  expect(result.order).toBe("stamps");
  expect(moved(result)).toEqual(["复核记录（第九轮）"]);
  expect(result.kept).toContainEqual({ label: "复核记录（第二轮）", reason: "latest 1" });
});

test("an unordered head between stamped rounds changes no gate and does not count toward N", async () => {
  const path = await ledgerFile([
    `**复核记录（2026-11-01）**：一${stamp(1, "2026-11-01")}`,
    "",
    "**复核记录**：无序",
    "",
    `**复核记录（2026-11-02）**：二${stamp(2, "2026-11-02")}`,
  ]);
  const result = plan(path);
  expect(result.order).toBe("stamps");
  expect(moved(result)).toEqual(["复核记录（2026-11-01）"]);
  expect(result.skipped).toEqual([{ label: "复核记录", reason: "review head without order" }]);
});

// Fix round 1 (task review): only the review head noun is a review head on its
// own, and only the label narrow writes takes the date after its colon.

test("case A: a dated sub-label does not outrank the latest round", async () => {
  const path = await ledgerFile([
    "**复核（2026-11-01 第一轮）**：a",
    "**复测结果**：2026-11-09 通过",
    "",
    "**复核（2026-11-05 第二轮）**：b",
  ]);
  const result = plan(path);
  expect(moved(result)).toEqual(["复核（2026-11-01 第一轮）"]);
  expect(result.runs[0]!.blocks[0]!.riding).toEqual(["复测结果"]);
  expect(result.kept).toContainEqual({ label: "复核（2026-11-05 第二轮）", reason: "latest 1" });
  expect(result.skipped).toEqual([]);
});

test("case B: a bare sub-result rides with its round, as before round 39", async () => {
  const path = await ledgerFile([
    "**复核（2026-11-01 第一轮）**：a",
    "**复测结果**",
    "- 数据一",
    "",
    "**复核（2026-11-05 第二轮）**：b",
    "**复测结果**",
    "- 数据二",
  ]);
  const result = plan(path);
  expect(moved(result)).toEqual(["复核（2026-11-01 第一轮）"]);
  expect(result.runs[0]!.payload).toEqual(["**复核（2026-11-01 第一轮）**：a", "**复测结果**", "- 数据一"]);
  expect(result.skipped).toEqual([]);
});

test("case D: labels that only contain a review word ride and the id is not unordered", async () => {
  const path = await ledgerFile([
    "**复核（2026-11-01 第一轮）**：a",
    "**未复核项**：x",
    "**踩中的坑**：y",
    "",
    "**复核（2026-11-05 第二轮）**：b",
  ]);
  const result = plan(path);
  expect(result.runs[0]!.blocks[0]!.riding).toEqual(["未复核项", "踩中的坑"]);
  expect(result.skipped).toEqual([]);
  const check = JSON.parse((await run(["check", path, "--json"])).stdout).compaction;
  expect(check.unordered).toEqual([]);
  expect(check.candidates.map((candidate: { id: string }) => candidate.id)).toEqual(["1"]);
});

test("only narrow's label takes the colon date; other head nouns stay unordered", async () => {
  const path = await ledgerFile(["**复测**：2026-11-01 旧", "", "**复测 2**：2026-11-05 新"]);
  const result = plan(path);
  expect(result.runs).toEqual([]);
  expect(result.skipped.map((skip) => skip.label)).toEqual(["复测", "复测 2"]);
});

test("only unordered heads: order line says so; repeated labels point at --occurrence", async () => {
  const path = await ledgerFile(["**复核记录**：a", "", "**复核记录**：b"]);
  const dry = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(dry.code).toBe(0);
  expect(dry.stderr).toContain("#1 order: unordered review heads");
  expect(dry.stderr).not.toContain("order: parsed");
  expect(dry.stderr).toContain("--occurrence N");
});
