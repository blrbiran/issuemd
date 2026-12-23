import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { payloadSha, type Frame } from "../../src/archive-file.js";
import { run } from "../../src/cli.js";
import {
  applyEvidencePlans, applyEvidenceSwaps, conservationProblem, planEvidenceMove, planEvidenceRestore, roundBlocks,
  type EvidencePlan,
} from "../../src/compaction.js";
import { parseLedger } from "../../src/ledger.js";
import { archivedPointerLine } from "../../src/record-pointer.js";
import { spliceLines } from "../../src/splice-lines.js";
import { tempDir } from "../kit.js";

// Round 37 C (spec §4.1, §5.2, §5.3, §5.6, §15.4, §15.6, §15.9, §15.10):
// plan, apply and restore moves of old review-round runs out of an open body.

const dir = tempDir("issuemd-r37-evidence-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
const PLACEHOLDER = "PLACEHOLDER-BODY\n\n**验收判据**\n- 甲\n";

/** Ledger text with `count` issues; issue 1's body is `body` verbatim. */
async function ledgerText(body: string, count = 1): Promise<string> {
  const path = join(dir, `l${count}.md`);
  const bodyFile = join(dir, "b.md");
  writeFileSync(path, template);
  writeFileSync(bodyFile, PLACEHOLDER);
  for (let at = 1; at <= count; at++) {
    if (at === 2) writeFileSync(bodyFile, "**现象**：other\n\n**验收判据**\n- 乙\n");
    expect((await run(["new", path, "--title", `t${at}`, "--body-file", bodyFile])).code).toBe(0);
  }
  const text = readFileSync(path, "utf8").replace(PLACEHOLDER, body);
  expect(text).not.toContain("PLACEHOLDER-BODY");
  return text;
}

async function ledgerWith(body: string) {
  const ledger = parseLedger(await ledgerText(body));
  expect(ledger.errors).toEqual([]);
  return ledger;
}

function plan(ledger: ReturnType<typeof parseLedger>, id: string, select: Parameters<typeof planEvidenceMove>[2]): EvidencePlan {
  const result = planEvidenceMove(ledger, id, select);
  if ("error" in result) throw new Error(`unexpected error ${result.code}: ${result.error}`);
  return result;
}

const frameOf = (id: string, payload: string[]): Frame =>
  ({ kind: "evidence", key: id, sha256: payloadSha(payload), date: "2026-12-02", payload, line: 1, end: 1 });

const framesOf = (plans: EvidencePlan[]): Frame[] => plans.flatMap((p) => p.runs.map((r) => frameOf(p.id, r.payload)));

const visible = (label: string, blocks: number, id = "1") =>
  `**${label}**：${blocks} 块旧轮次已外移到归档文件（逐字保留；\`issuemd show FILE ${id} --archived\` 可读）`;

test("keep-latest 1 keeps the newest by order not position", async () => {
  const ledger = await ledgerWith([
    "**现象**：p",
    "",
    "**第六十三轮复核**：r63",
    "",
    "**第五十七轮复核**：r57",
    "- detail",
    "",
    "**验收判据**",
    "- 甲",
    "",
  ].join("\n"));
  const at = (text: string) => ledger.lines.findIndex((line) => line.startsWith(text));
  const result = plan(ledger, "1", { keepLatest: 1, keep: [] });
  expect(result.unordered).toBeUndefined();
  expect(result.runs).toHaveLength(1);
  const [only] = result.runs;
  expect(only!.blocks.map((block) => block.label)).toEqual(["第五十七轮复核"]);
  expect(only!.from).toBe(at("**第五十七轮"));
  expect(only!.to).toBe(at("- detail") + 1);
  expect(only!.payload).toEqual(["**第五十七轮复核**：r57", "- detail"]);
  expect(only!.sha256).toBe(payloadSha(only!.payload));
  expect(only!.pointer).toEqual([visible("外移记录", 1), archivedPointerLine("1", only!.sha256.slice(0, 16), "evidence")]);
  expect(result.kept).toContainEqual({ label: "第六十三轮复核", reason: "latest 1" });

  const applied = applyEvidencePlans(ledger.lines, [result]);
  expect(applied.slice(at("**第五十七轮"), at("**第五十七轮") + 3)).toEqual([...only!.pointer, ""]);
  expect(applied.length).toBe(ledger.lines.length);
});

test("kept block splits runs", async () => {
  const ledger = await ledgerWith([
    "**第一轮复核**：a",
    "",
    "**第二轮复核**：k",
    "",
    "**第三轮复核**：b",
    "",
    "**第四轮复核**：latest",
    "",
  ].join("\n"));
  const result = plan(ledger, "1", { keepLatest: 1, keep: ["第二轮复核"] });
  expect(result.runs.map((r) => r.blocks.map((block) => block.label))).toEqual([["第一轮复核"], ["第三轮复核"]]);
  expect(result.runs.map((r) => r.pointer[0])).toEqual([visible("外移记录", 1), visible("外移记录 2", 1)]);
  expect(result.kept).toContainEqual({ label: "第二轮复核", reason: "--keep" });
  expect(result.kept).toContainEqual({ label: "第四轮复核", reason: "latest 1" });

  const applied = applyEvidencePlans(ledger.lines, [result]);
  const reparsed = parseLedger(`${applied.join("\n")}\n`);
  const restored = planEvidenceRestore(reparsed, "1", framesOf([result]));
  if ("error" in restored) throw new Error(restored.error);
  expect(restored.lines).toEqual(ledger.lines);
});

test("adjacent moved blocks share one run and one pointer", async () => {
  const ledger = await ledgerWith("**第一轮复核**：a\n\n---\n\n**第二轮复核**：b\n\n**第三轮复核**：c\n");
  const result = plan(ledger, "1", { keepLatest: 1, keep: [] });
  expect(result.runs).toHaveLength(1);
  expect(result.runs[0]!.blocks.map((block) => block.label)).toEqual(["第一轮复核", "第二轮复核"]);
  expect(result.runs[0]!.payload).toEqual(["**第一轮复核**：a", "", "---", "", "**第二轮复核**：b"]);
  expect(result.runs[0]!.pointer[0]).toBe(visible("外移记录", 2));
});

test("evidence round-trip is byte-identical on whitespace-only and CRLF lines", async () => {
  const body = [
    "**第一轮复核**：a",
    "  ",
    "x\r",
    "\t",
    "**第二轮复核**：b\r",
    "",
    "**第三轮复核**：c",
    "",
  ].join("\n");
  const text = (await ledgerText(body)).replaceAll("\n", "\r\n");
  const ledger = parseLedger(text);
  expect(ledger.lines).toContain("x\r");
  expect(ledger.lines).toContain("  ");
  const result = plan(ledger, "1", { keepLatest: 1, keep: [] });
  expect(result.runs).toHaveLength(1);
  expect(result.runs[0]!.payload).toEqual(["**第一轮复核**：a", "  ", "x\r", "\t", "**第二轮复核**：b\r"]);
  const applied = applyEvidencePlans(ledger.lines, [result]);
  const reparsed = parseLedger(`${applied.join("\r\n")}\r\n`);
  const restored = planEvidenceRestore(reparsed, "1", framesOf([result]));
  if ("error" in restored) throw new Error(restored.error);
  expect(restored.lines).toEqual(ledger.lines);
  expect(`${restored.lines.join("\r\n")}\r\n`).toBe(text);
});

test("two compactions then restore all", async () => {
  const ledger = await ledgerWith([
    "**第一轮复核**：a",
    "",
    "**第二轮复核**：b",
    "",
    "**第三轮复核**：c",
    "",
    "**第四轮复核**：d",
    "",
  ].join("\n"));
  const first = plan(ledger, "1", { keepLatest: 3, keep: [] });
  expect(first.runs.map((r) => r.blocks.map((block) => block.label))).toEqual([["第一轮复核"]]);
  const once = parseLedger(`${applyEvidencePlans(ledger.lines, [first]).join("\n")}\n`);
  expect(once.errors).toEqual([]);

  const second = plan(once, "1", { keepLatest: 1, keep: [] });
  expect(second.runs.map((r) => r.blocks.map((block) => block.label))).toEqual([["第二轮复核", "第三轮复核"]]);
  expect(second.runs[0]!.pointer[0]).toBe(visible("外移记录 2", 2));
  expect(second.kept).toContainEqual({ label: "外移记录", reason: "stop label" });
  const twice = parseLedger(`${applyEvidencePlans(once.lines, [second]).join("\n")}\n`);
  expect(twice.lines.filter((line) => line.startsWith("<!-- issuemd:archived kind=evidence"))).toHaveLength(2);

  // A later --keep-latest still never picks a pointer block.
  const third = plan(twice, "1", { keepLatest: 1, keep: [] });
  expect(third.runs).toEqual([]);

  const restored = planEvidenceRestore(twice, "1", framesOf([first, second]));
  if ("error" in restored) throw new Error(restored.error);
  expect(restored.lines).toEqual(ledger.lines);
});

test("stop and managed blocks never move", async () => {
  const ledger = await ledgerWith([
    "**现象**：p",
    "",
    "**第一轮复核**：a [证据](#issuemd-evidence-1)",
    "",
    "**验收判据**",
    "- 甲",
    "",
    "**第二轮复核**：b",
    "",
    "**第三轮复核**：c",
    "",
  ].join("\n"));
  const result = plan(ledger, "1", { keepLatest: 1, keep: [] });
  expect(result.runs.map((r) => r.blocks.map((block) => block.label))).toEqual([["第二轮复核"]]);
  expect(result.kept).toContainEqual({ label: "现象", reason: "stop label" });
  expect(result.kept).toContainEqual({ label: "验收判据", reason: "stop label" });
  expect(result.skipped).toEqual([{ label: "第一轮复核", reason: "contains a --move-evidence link" }]);
});

test("candidates within N change nothing", async () => {
  const ledger = await ledgerWith("**第一轮复核**：a\n\n**第二轮复核**：b\n");
  const result = plan(ledger, "1", { keepLatest: 2, keep: [] });
  expect(result.runs).toEqual([]);
  expect(applyEvidencePlans(ledger.lines, [result])).toEqual(ledger.lines);
});

test("--block, --keep and keep-latest refusals", async () => {
  const ledger = await ledgerWith([
    "**现象**：p",
    "",
    "**第一轮复核**：a",
    "<!-- issuemd:something -->",
    "",
    "**第二轮复核**：b",
    "",
    "**注**：n",
    "",
    "**第三轮复核**：c",
    "",
    "**验收判据**",
    "- 甲",
    "",
  ].join("\n"));
  const code = (select: Parameters<typeof planEvidenceMove>[2]) => {
    const result = planEvidenceMove(ledger, "1", select);
    return "error" in result ? result.code : 0;
  };
  expect(code({ block: ["现象"] })).toBe(2);
  expect(code({ block: ["验收判据"] })).toBe(2);
  expect(code({ block: ["第一轮复核"] })).toBe(3);
  expect(code({ block: ["没有这个"] })).toBe(2);
  expect(code({ keepLatest: 0, keep: [] })).toBe(2);
  expect(code({ keepLatest: 1, keep: ["注"] })).toBe(0);
  expect(code({ keepLatest: 1, keep: ["没有这个"] })).toBe(2);
  expect(code({ block: ["第二轮复核", "第三轮复核"], occurrence: 1 })).toBe(2);
  const keepError = planEvidenceMove(ledger, "1", { keepLatest: 1, keep: ["没有这个"] });
  expect("error" in keepError && keepError.error).toContain("第二轮复核");
});

test("--block moves a round block or a plain label block", async () => {
  const ledger = await ledgerWith([
    "**第一轮复核**：a",
    "- a1",
    "",
    "**注**：n",
    "",
    "**第二轮复核**：b",
    "",
  ].join("\n"));
  const round = plan(ledger, "1", { block: ["第一轮复核"] });
  // An independent note is not an implicit part of the surrounding reviews.
  expect(round.runs.map((r) => r.payload)).toEqual([["**第一轮复核**：a", "- a1"]]);
  const note = plan(ledger, "1", { block: ["注"] });
  expect(note.runs.map((r) => r.payload)).toEqual([["**注**：n"]]);
  const both = plan(ledger, "1", { block: ["第一轮复核", "第二轮复核"] });
  expect(both.runs.map(({ blocks }) => blocks.map(({ label }) => label))).toEqual([["第一轮复核"], ["第二轮复核"]]);
  const adjacent = plan(ledger, "1", { block: ["第一轮复核", "注"] });
  expect(adjacent.runs[0]!.blocks.map(({ label }) => label)).toEqual(["第一轮复核", "注"]);
});

test("--block --occurrence picks one of repeated labels", async () => {
  const ledger = await ledgerWith("**注**：one\n\n**第一轮复核**：a\n\n**注**：two\n");
  const ambiguous = planEvidenceMove(ledger, "1", { block: ["注"] });
  expect("error" in ambiguous && ambiguous.code).toBe(2);
  const second = plan(ledger, "1", { block: ["注"], occurrence: 2 });
  expect(second.runs.map((r) => r.payload)).toEqual([["**注**：two"]]);
  const missing = planEvidenceMove(ledger, "1", { block: ["注"], occurrence: 3 });
  expect("error" in missing && missing.code).toBe(2);
});

test("merged open row is code 2", async () => {
  const text = await ledgerText("**第一轮复核**：a\n\n**第二轮复核**：b\n", 2);
  const lines = text.split("\n");
  const row1 = lines.findIndex((line) => /^\|\s*1\s*\|/.test(line));
  const row2 = lines.findIndex((line) => /^\|\s*2\s*\|/.test(line));
  expect(row1).toBeGreaterThan(0);
  expect(row2).toBeGreaterThan(0);
  lines[row1] = lines[row1]!.replace(/^\|\s*1\s*\|/, "| 1, 2 |");
  lines.splice(row2, 1);
  const merged = parseLedger(lines.join("\n"));
  const result = planEvidenceMove(merged, "1", { keepLatest: 1, keep: [] });
  expect("error" in result && result.code).toBe(2);
  expect("error" in result && result.error).toContain("split");

  // Two bodies for one id.
  const single = parseLedger(text);
  const heading = single.lines.findIndex((line) => line.startsWith("### Issue 1:"));
  const end = single.lines.findIndex((line, at) => at > heading && /^#{2,3} /.test(line));
  const doubled = [...single.lines.slice(0, heading), ...single.lines.slice(heading, end), ...single.lines.slice(heading)];
  const twice = planEvidenceMove(parseLedger(`${doubled.join("\n")}\n`), "1", { keepLatest: 1, keep: [] });
  expect("error" in twice && twice.code).toBe(2);
  expect("error" in twice && twice.error).toContain("split");
  const restore = planEvidenceRestore(parseLedger(lines.join("\n")), "1", []);
  expect("error" in restore && restore.code).toBe(2);
});

test("unknown or closed id is code 2", async () => {
  const ledger = await ledgerWith("**第一轮复核**：a\n");
  const result = planEvidenceMove(ledger, "9", { keepLatest: 1, keep: [] });
  expect("error" in result && result.code).toBe(2);
});

test("unordered id", async () => {
  // Round 38 §4.3 rule 2c infers order when every comparable pair agrees, so
  // this ledger needs conflicting evidence (第三轮 before 第五轮, 第五轮 before 第四轮).
  const ledger = await ledgerWith("**第三轮复核**：a\n\n**2026-11-30 复测**：b\n\n**第五轮复核**：c\n\n**第四轮复核**：d\n");
  const result = plan(ledger, "1", { keepLatest: 1, keep: [] });
  expect(result.unordered).toBe(true);
  expect(result.runs).toEqual([]);
  // --block is the way out.
  expect(plan(ledger, "1", { block: ["第三轮复核"] }).runs).toHaveLength(1);
});

test("dates order before rounds; a missing round sorts first", async () => {
  const ledger = await ledgerWith([
    "**2026-12-01 第九轮复核**：x",
    "",
    "**2026-11-30 复测**：y",
    "",
    "**2026-12-01 复测**：z",
    "",
  ].join("\n"));
  const result = plan(ledger, "1", { keepLatest: 1, keep: [] });
  expect(result.kept).toContainEqual({ label: "2026-12-01 第九轮复核", reason: "latest 1" });
  expect(result.runs.flatMap((r) => r.blocks.map((block) => block.label))).toEqual(["2026-11-30 复测", "2026-12-01 复测"]);
});

test("restore refuses a missing or ambiguous frame with code 3", async () => {
  const ledger = await ledgerWith("**第一轮复核**：a\n\n**第二轮复核**：b\n");
  const result = plan(ledger, "1", { keepLatest: 1, keep: [] });
  const moved = parseLedger(`${applyEvidencePlans(ledger.lines, [result]).join("\n")}\n`);
  const missing = planEvidenceRestore(moved, "1", []);
  expect("error" in missing && missing.code).toBe(3);
  const wrongKey = planEvidenceRestore(moved, "1", [{ ...framesOf([result])[0]!, key: "2" }]);
  expect("error" in wrongKey && wrongKey.code).toBe(3);
  const real = framesOf([result])[0]!;
  const twin: Frame = { ...real, sha256: `${real.sha256.slice(0, 16)}${"0".repeat(48)}`, payload: ["other"] };
  const ambiguous = planEvidenceRestore(moved, "1", [real, twin]);
  expect("error" in ambiguous && ambiguous.code).toBe(3);
  // The same frame twice is not ambiguous.
  const dup = planEvidenceRestore(moved, "1", [real, { ...real, line: 9 }]);
  expect("lines" in dup && dup.lines).toEqual(ledger.lines);
});

test("restore refuses a marker whose 外移记录 line was renamed or deleted", async () => {
  const ledger = await ledgerWith("**第一轮复核**：a\n\n**第二轮复核**：b\n");
  const result = plan(ledger, "1", { keepLatest: 1, keep: [] });
  const applied = applyEvidencePlans(ledger.lines, [result]);
  const label = applied.findIndex((line) => line.startsWith("**外移记录**"));
  expect(label).toBeGreaterThan(0);
  const renamed = [...applied];
  renamed[label] = renamed[label]!.replace("**外移记录**", "**旧轮次**");
  const deleted = applied.filter((_, at) => at !== label);
  for (const lines of [renamed, deleted]) {
    const restored = planEvidenceRestore(parseLedger(`${lines.join("\n")}\n`), "1", framesOf([result]));
    expect("error" in restored && restored.code).toBe(3);
  }
});

test("conservationProblem checks the byte round-trip", async () => {
  const ledger = await ledgerWith("**第一轮复核**：a\n\n**第二轮复核**：b\n\n**第三轮复核**：c\n");
  const result = plan(ledger, "1", { keepLatest: 1, keep: [] });
  const candidate = applyEvidencePlans(ledger.lines, [result]);
  const marker = candidate.findIndex((line) => line.startsWith("<!-- issuemd:archived kind=evidence")) + 1;
  const payload = result.runs[0]!.payload;
  expect(conservationProblem(ledger.lines, candidate, [{ pointerLine: marker, payload }])).toBeUndefined();
  expect(conservationProblem(ledger.lines, candidate, [{ pointerLine: marker, payload: payload.slice(1) }])).toBeString();
  const touched = [...candidate];
  touched[0] = `${touched[0]} `;
  expect(conservationProblem(ledger.lines, touched, [{ pointerLine: marker, payload }])).toBeString();
  expect(conservationProblem(ledger.lines, candidate, [{ pointerLine: 1, payload }])).toBeString();
});

test("a setext underline stays with its block; only a break after a blank line is trimmed", async () => {
  const ledger = await ledgerWith([
    "**第一轮复核**：a",
    "para",
    "---",
    "",
    "**第二轮复核**：b",
    "",
    "   ***",
    "",
    "**第三轮复核**：c",
    "",
    "    ***",
    "",
    "**第四轮复核**：d",
    "",
  ].join("\n"));
  const at = (text: string) => ledger.lines.findIndex((line) => line === text);
  const { blocks } = roundBlocks(ledger, "1");
  // Text directly above `---` makes it a setext underline: it stays in the block.
  expect(blocks[0]!.to).toBe(at("---") + 1);
  // Up to three spaces of indent is still a thematic break after a blank line.
  expect(blocks[1]!.to).toBe(at("**第二轮复核**：b") + 1);
  // Four spaces is indented code, not a break: it stays.
  expect(blocks[2]!.to).toBe(at("    ***") + 1);
});

describe("splices of a whole payload (round 73 final review)", () => {
  test("a 1.2M-line archived payload swaps in for its pointer without overflowing the stack", () => {
    // `out.splice(at, 2, ...payload)` spread the payload into arguments: past
    // ~120k lines (node; bun near 1M) that threw RangeError (call stack).
    const size = 1_200_000;
    const payload = Array.from({ length: size }, (_, index) => `line ${index}`);
    const lines = ["# t", "**外移记录**：", "<!-- issuemd:archived kind=evidence -->", "tail"];
    const swapped = applyEvidenceSwaps(lines, [{ label: 1, marker: 2, sha16: "x", frame: { payload } as unknown as Frame }]);
    expect(swapped.length).toBe(size + 2);
    expect(swapped[0]).toBe("# t");
    expect(swapped[1]).toBe("line 0");
    expect(swapped[size]).toBe(`line ${size - 1}`);
    expect(swapped[size + 1]).toBe("tail");
  }, 60000);

  test("spliceLines matches Array#splice", () => {
    for (const [start, count, items] of [[0, 0, ["a"]], [1, 2, ["x", "y", "z"]], [3, 5, []], [5, 0, ["end"]], [2, 1, ["q"]]] as const) {
      const native = ["0", "1", "2", "3", "4"];
      native.splice(start, count, ...items);
      const ours = ["0", "1", "2", "3", "4"];
      spliceLines(ours, start, count, items);
      expect(ours).toEqual(native);
    }
  });
});
