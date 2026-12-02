import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { classifyLabel, comparable, roundBlocks, roundOrder, type LabelClass } from "./compaction.js";
import { bodyBlocks, parseLedger } from "./ledger.js";
import { isSentenceLikeLabel } from "./ledger-edit.js";

// Round 37 C (spec §5.1, §15.3, §15.4, §15.9): which bold-label blocks of an
// open body are review rounds, how they order, and where each block ends.

type FixtureLabel = { ledger: string; id: string; label: string; expected: LabelClass; note?: string };
const fixture = JSON.parse(readFileSync(new URL("./fixtures/round37-labels.json", import.meta.url), "utf8")) as { labels: FixtureLabel[] };
const classify = (label: string) => classifyLabel(label, isSentenceLikeLabel(label));

test("classifyLabel matches every hand-labelled real ledger label", () => {
  const wrong = fixture.labels
    .filter((entry) => classify(entry.label) !== entry.expected)
    .map((entry) => `${entry.ledger} #${entry.id} **${entry.label}** expected ${entry.expected}, got ${classify(entry.label)}`);
  expect(wrong).toEqual([]);
});

test("fixture covers every second-review sample id", () => {
  const required: Record<string, string[]> = {
    "orca_archived_files/issue-20261023.md": ["498", "508", "518", "527", "543", "576"],
    "cafe_dogfooding/issue-20261119.md": ["127", "176", "200", "266"],
    "issuemd_dogfooding/issue-20261124.md": ["104", "115", "123", "124", "127", "134", "159", "213"],
  };
  for (const [ledger, ids] of Object.entries(required)) {
    for (const id of ids) {
      expect(fixture.labels.some((entry) => entry.ledger === ledger && entry.id === id)).toBe(true);
    }
  }
});

test("first-review counterexamples", () => {
  expect(classify("第五十八轮 owner 裁定")).toBe("stop");
  expect(classify("第五十八轮 owner 裁定（2026-12-01）：维持原裁定")).toBe("stop");
  expect(classify("历史轮次复核（外置）")).toBe("stop");
  expect(classify("本轮实测（…）")).toBe("continue");
  expect(classify("判据 3 未达标")).toBe("stop");
  expect(classify("复核结果总表")).toBe("other");
  expect(classify("第四十三轮复核（…）：判据 1/2 仍红")).toBe("round");
});

test("§15.3 head/outer: families 2/3 only look outside parentheses and before the colon", () => {
  // 建议 after the colon is prose, not a conclusion label.
  expect(classify("第三十九轮复核（2026-11-29，HEAD `x`）：建议转已修")).toBe("round");
  // 口径 inside the parenthetical does not make it a stop; no review word outside → other.
  expect(classify("真实台账的影响面（第三十轮重新实测，口径见下）")).toBe("other");
  // A sequence only inside the parenthetical, no review word outside → rides along.
  expect(classify("量化（第十轮取证）")).toBe("other");
  expect(classify("已修的一半（第三十一轮复核仍在）")).toBe("other");
  // New stop words 现状 / 答案.
  expect(classify("各 agent 的现状（本机实测，2026-11-27）")).toBe("stop");
  expect(classify("「到底要不要重启」的实测答案（2026-11-27）")).toBe("stop");
  // A colon inside the parenthetical does not split the head.
  expect(classify("复核记录（2026-11-30 第四十三轮复测：127 变成 409）")).toBe("round");
  // (i) outer starts with a sequence, no review word needed.
  expect(classify("第七十七轮再复现（2026-11-27，HEAD `2731ddaa`）")).toBe("round");
  expect(classify("2026-12-01 复核")).toBe("round");
  // Continuation wins over (ii).
  expect(classify("本轮补记（2026-12-01 第六十三轮）")).toBe("continue");
  expect(classify("同轮误判更正（Orca #503）")).toBe("continue");
  // Skeleton forms stay stops.
  expect(classify("根因 A 已验证是「纯环境」")).toBe("stop");
  expect(classify("期望（按优先级）")).toBe("stop");
  // A sentence label that is not a round head stops the previous block.
  expect(classify("它依赖 PATH 里有 `node`。")).toBe("stop");
  expect(classifyLabel("注", false)).toBe("other");
  // Family 4 (pointer) matches the whole label, prose after the colon included.
  expect(classify("2026-11-26 21:2x 现场：不是历史组")).toBe("stop");
  expect(classify("第三十九轮复核（2026-11-29）：更早的读数作废")).toBe("stop");
});

test("roundOrder reads the date and the round number from the head", () => {
  expect(roundOrder("第五十五轮复核（2026-11-30，HEAD x）")).toEqual({ date: "2026-11-30", round: 55 });
  expect(roundOrder("2026-12-01 复核")).toEqual({ date: "2026-12-01" });
  expect(roundOrder("第 41 轮复核（2026-11-29，HEAD `03e31e9`）：判据 2 达成")).toEqual({ date: "2026-11-29", round: 41 });
  expect(roundOrder("复核记录（2026-11-30 第四十三轮复测：127 变成 409）")).toEqual({ date: "2026-11-30", round: 43 });
  expect(roundOrder("复核记录（2026-12-01 第四十七轮·续，HEAD x）")).toEqual({ date: "2026-12-01", round: 47 });
  expect(roundOrder("第四十三轮复核（HEAD `0d0119f`）：判据 1/2 仍红，2026-12-09 再看")).toEqual({ round: 43 });
  expect(roundOrder("复核结果总表")).toEqual({});
});

test("roundOrder parses Chinese numerals up to 一百九十九", () => {
  const cases: [string, number][] = [
    ["一", 1], ["九", 9], ["十", 10], ["十五", 15], ["二十", 20], ["二十五", 25], ["九十九", 99],
    ["一百", 100], ["百", 100], ["一百零三", 103], ["一百一十", 110], ["一百十二", 112], ["一百二十", 120],
    ["一百九十九", 199], ["两", 2],
  ];
  for (const [numeral, value] of cases) expect(roundOrder(`第${numeral}轮复核`)).toEqual({ round: value });
  expect(roundOrder("第一百零三轮复核（2026-12-02）")).toEqual({ date: "2026-12-02", round: 103 });
});

test("comparable (§15.4)", () => {
  expect(comparable({ date: "2026-11-30" }, { round: 55 })).toBe(false);
  // Round 39 §12 item 5 (owner ruling): two round numbers compare even when one head also has a date.
  expect(comparable({ date: "2026-11-30", round: 55 }, { round: 56 })).toBe(true);
  expect(comparable({ date: "2026-11-30" }, { date: "2026-12-01", round: 3 })).toBe(true);
  expect(comparable({ date: "2026-11-30", round: 9 }, { date: "2026-11-30", round: 3 })).toBe(true);
  expect(comparable({ round: 9 }, { round: 3 })).toBe(true);
  expect(comparable({}, { round: 3 })).toBe(false);
  expect(comparable({}, {})).toBe(false);
});

const dir = mkdtempSync(join(tmpdir(), "issuemd-r37-classify-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
/**
 * A one-issue ledger whose body is `body` verbatim. `new` would refuse a
 * dangling evidence link or an unclosed fence, so the body is spliced in over
 * a placeholder; the classifier only reads.
 */
async function ledgerWith(body: string) {
  const path = join(dir, "l.md");
  const bodyFile = join(dir, "b.md");
  writeFileSync(path, template);
  writeFileSync(bodyFile, "PLACEHOLDER-BODY\n\n**验收判据**\n- 甲\n");
  const result = await run(["new", path, "--title", "t1", "--body-file", bodyFile]);
  expect(result.code).toBe(0);
  const text = readFileSync(path, "utf8").replace("PLACEHOLDER-BODY\n\n**验收判据**\n- 甲\n", body);
  expect(text).not.toContain("PLACEHOLDER-BODY");
  const ledger = parseLedger(text);
  expect(ledger.errors).toEqual([]);
  return ledger;
}

const body = [
  "**现象**：p",
  "",
  "**第五十五轮复核（2026-11-30，HEAD x）**：r55",
  "",
  "**注**：riding note",
  "",
  "```",
  "**第九十轮复核（2026-12-09）**：fenced example",
  "```",
  "",
  "**本轮实测（a）**",
  "- x",
  "",
  "",
  "**验收判据**",
  "- 甲",
  "",
  "**第五十六轮复核（2026-12-01）**：r56 [证据](#issuemd-evidence-1)",
  "",
  "**第五十七轮复核（2026-12-01）**：r57",
  "",
  "#### 附注",
  "",
  "**补充**：after the heading",
  "",
  "**第五十八轮复核（2026-12-02）**：r58",
  "",
].join("\n");

test("roundBlocks: riding labels, managed blocks, stops, and heading ends", async () => {
  const ledger = await ledgerWith(body);
  const at = (text: string) => ledger.lines.findIndex((line) => line.startsWith(text));
  const { blocks, stops } = roundBlocks(ledger, "1");
  expect(blocks.map((block) => block.label)).toEqual([
    "第五十五轮复核（2026-11-30，HEAD x）",
    "第五十六轮复核（2026-12-01）",
    "第五十七轮复核（2026-12-01）",
    "第五十八轮复核（2026-12-02）",
  ]);
  const [r55, r56, r57, r58] = blocks;
  expect(r55!.line).toBe(at("**第五十五轮") + 1);
  expect(r55!.from).toBe(at("**第五十五轮"));
  // Half-open, trailing blank lines excluded; the fenced bold line is content.
  expect(r55!.to).toBe(at("- x") + 1);
  expect(r55!.riding).toEqual(["注", "本轮实测（a）"]);
  expect(r55!.order).toEqual({ date: "2026-11-30", round: 55 });
  expect(r55!.managed).toBeUndefined();
  expect(r56!.managed).toContain("move-evidence");
  expect(r56!.to).toBe(r56!.from + 1);
  // §15.9: a block ends at any heading line.
  expect(r57!.to).toBe(at("**第五十七轮") + 1);
  expect(r57!.riding).toEqual([]);
  // `**补充**` after the heading belongs to no block.
  expect(r58!.riding).toEqual([]);
  expect(r58!.from).toBe(at("**第五十八轮"));
  expect(ledger.lines[r58!.to - 1]).toBe("**第五十八轮复核（2026-12-02）**：r58");
  expect(stops).toEqual([
    { label: "现象", line: at("**现象") + 1 },
    { label: "验收判据", line: at("**验收判据") + 1 },
  ]);
});

test("roundBlocks flags issuemd markers and unclosed fences as managed", async () => {
  const ledger = await ledgerWith([
    "**现象**：p",
    "",
    "**第一轮复核**：a",
    "<!-- issuemd:archived kind=evidence key=1 sha256=0123456789abcdef -->",
    "",
    "**第二轮复核**：b",
    "",
    "**验收判据**",
    "- 甲",
    "",
    "**第三轮复核**：c",
    "```",
    "open fence",
    "",
  ].join("\n"));
  const { blocks } = roundBlocks(ledger, "1");
  expect(blocks.map((block) => [block.label, block.managed != null])).toEqual([
    ["第一轮复核", true],
    ["第二轮复核", false],
    ["第三轮复核", true],
  ]);
});

test("roundBlocks returns nothing for an unknown id", async () => {
  const ledger = await ledgerWith("**现象**：p\n\n**验收判据**\n- 甲\n");
  expect(roundBlocks(ledger, "99")).toEqual({ blocks: [], stops: [], unorderedHeads: [] });
});

test("roundBlocks returns nothing for an id with more than one body", async () => {
  const ledger = await ledgerWith("**第一轮复核**：a\n");
  const heading = ledger.lines.findIndex((line) => line.startsWith("### Issue 1:"));
  const copy = ledger.lines.slice(heading, ledger.lines.findIndex((line, at) => at > heading && /^#{2,3} /.test(line)));
  const lines = [...ledger.lines.slice(0, heading), ...copy, ...ledger.lines.slice(heading)];
  const doubled = parseLedger(`${lines.join("\n")}\n`);
  expect(bodyBlocks(doubled).filter((block) => block.id.start === 1)).toHaveLength(2);
  expect(roundBlocks(doubled, "1")).toEqual({ blocks: [], stops: [], unorderedHeads: [] });
});

test("roundBlocks flags an unclosed HTML comment as managed", async () => {
  const ledger = await ledgerWith([
    "**第一轮复核**：a <!-- closed --> b",
    "",
    "**第二轮复核**：c",
    "<!-- never closed",
    "",
  ].join("\n"));
  const { blocks } = roundBlocks(ledger, "1");
  expect(blocks.map((block) => [block.label, block.managed])).toEqual([
    ["第一轮复核", undefined],
    ["第二轮复核", "contains an unclosed HTML comment"],
  ]);
});

test("a trailing thematic break stays outside the block", async () => {
  const ledger = await ledgerWith([
    "**第一轮复核**：a",
    "",
    "---",
    "",
    "**第二轮复核**：b",
    "- x",
    "",
    "* * *",
    "___",
    "",
  ].join("\n"));
  const at = (text: string) => ledger.lines.findIndex((line) => line.startsWith(text));
  const { blocks } = roundBlocks(ledger, "1");
  expect(blocks.map((block) => [block.from, block.to])).toEqual([
    [at("**第一轮"), at("**第一轮") + 1],
    [at("**第二轮"), at("- x") + 1],
  ]);
});
