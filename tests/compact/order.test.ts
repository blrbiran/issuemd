import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { classifyLabelLine, planEvidenceMove, roundBlocks, type EvidencePlan } from "../../src/compaction.js";
import { parseLedger } from "../../src/ledger.js";
import { tempDir, archiveWrites } from "../kit.js";

// Round 38 Task 3 (spec §4.3, §8 R2/R12, §9 Q1–Q3): rank review rounds by the
// stamp on their head line, infer legacy order from evidence, and keep every
// unstamped block that is not provably older than the stamped rounds.

const dir = tempDir("issuemd-r38-order-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
const PLACEHOLDER = "PLACEHOLDER-BODY\n\n**验收判据**\n- 甲\n";
const stamp = (seq: number, date = "2026-12-02") => ` <!-- issuemd:seq ${seq} ${date} -->`;

let files = 0;
/** A ledger file whose issue 1 body is `body` verbatim. */
async function ledgerFile(body: string): Promise<string> {
  const path = join(dir, `l${++files}.md`);
  const bodyFile = join(dir, `b${files}.md`);
  writeFileSync(path, template);
  writeFileSync(bodyFile, PLACEHOLDER);
  expect((await run(["new", path, "--title", "t1", "--body-file", bodyFile])).code).toBe(0);
  const text = readFileSync(path, "utf8").replace(PLACEHOLDER, body);
  expect(text).not.toContain("PLACEHOLDER-BODY");
  writeFileSync(path, text);
  return path;
}

async function ledgerWith(lines: string[]) {
  const ledger = parseLedger(readFileSync(await ledgerFile(lines.join("\n") + "\n"), "utf8"));
  expect(ledger.errors).toEqual([]);
  return ledger;
}

function plan(ledger: ReturnType<typeof parseLedger>, select: Parameters<typeof planEvidenceMove>[2] = { keepLatest: 1, keep: [] }): EvidencePlan {
  const result = planEvidenceMove(ledger, "1", select);
  if ("error" in result) throw new Error(`unexpected error ${result.code}: ${result.error}`);
  return result;
}

const moved = (result: EvidencePlan) => result.runs.flatMap((run) => run.blocks.map((block) => block.label));
const keptAs = (result: EvidencePlan, reason: string) => result.kept.filter((kept) => kept.reason === reason).map((kept) => kept.label);

test("classifyLabelLine: a stamp promotes other and sentence labels; stop families and continuations hold", () => {
  const s = stamp(1);
  expect(classifyLabelLine("复测记录", `**复测记录**${s}`)).toBe("round");
  expect(classifyLabelLine("复测记录", "**复测记录**")).toBe("other");
  expect(classifyLabelLine("它依赖 PATH 里有 node。", `**它依赖 PATH 里有 node。**${s}`)).toBe("round");
  expect(classifyLabelLine("它依赖 PATH 里有 node。", "**它依赖 PATH 里有 node。**")).toBe("stop");
  expect(classifyLabelLine("结论", `**结论**：通过${s}`)).toBe("stop");
  expect(classifyLabelLine("验收判据", `**验收判据**${s}`)).toBe("stop");
  expect(classifyLabelLine("补充", `**补充**：x${s}`)).toBe("continue");
  expect(classifyLabelLine("第三轮复核", "**第三轮复核**：x")).toBe("round");
  // A stamp swallowed by an unclosed comment on its own line is quoted text.
  expect(classifyLabelLine("复测记录", `**复测记录** <!-- note${s}`)).toBe("other");
});

test("stamps order recognized review heads without upgrading structural text", async () => {
  const ledger = await ledgerWith([
    `**复测记录（2026-12-01）**：a${stamp(1)}`,
    "",
    `**它依赖 PATH 里有 node。**${stamp(2)}`,
    "",
    `**复测记录**：c${stamp(3)}`,
  ]);
  const { blocks } = roundBlocks(ledger, "1");
  expect(blocks.map((block) => [block.stamp, block.stampDate])).toEqual([[1, "2026-12-02"], [3, "2026-12-02"]]);
  const result = plan(ledger);
  expect(result.order).toBe("stamps");
  expect(result.unordered).toBeUndefined();
  expect(moved(result)).toEqual(["复测记录（2026-12-01）"]);
  expect(keptAs(result, "latest 1")).toEqual(["复测记录"]);
  expect(keptAs(result, "structural label")).toContain("它依赖 PATH 里有 node。");
});

test("stamps beat document position: a --before block at the top is newest", async () => {
  const ledger = await ledgerWith([
    `**复测记录 2**：new${stamp(3)}`,
    "",
    `**复测记录**：a${stamp(1)}`,
    "",
    `**复测记录（2026-12-01）**：b${stamp(2)}`,
  ]);
  const result = plan(ledger);
  expect(result.order).toBe("stamps");
  expect(keptAs(result, "latest 1")).toEqual(["复测记录 2"]);
  expect(moved(result)).toEqual(["复测记录", "复测记录（2026-12-01）"]);
});

test("continuation rides: its stamp does not rank the block", async () => {
  const ledger = await ledgerWith([
    `**复测记录**：s1${stamp(1)}`,
    "",
    `**补充**：late note${stamp(3)}`,
    "",
    `**复测记录 2**：s2${stamp(2)}`,
  ]);
  const { blocks } = roundBlocks(ledger, "1");
  expect(blocks.map((block) => [block.label, block.stamp, block.riding])).toEqual([["复测记录", 1, ["补充"]], ["复测记录 2", 2, []]]);
  const result = plan(ledger);
  expect(keptAs(result, "latest 1")).toEqual(["复测记录 2"]);
  expect(moved(result)).toEqual(["复测记录"]);
});

test("older client late append kept", async () => {
  const ledger = await ledgerWith([
    "**第一轮复核（2026-11-01）**：a",
    "",
    "**第二轮复核（2026-11-10）**：b",
    "",
    `**复测记录（2026-12-02）**：s1${stamp(1)}`,
    "",
    "**复测（2026-12-01）**：appended by a round-37 client",
  ]);
  const result = plan(ledger);
  expect(result.order).toBe("stamps");
  expect(keptAs(result, "latest 1")).toEqual(["复测记录（2026-12-02）"]);
  expect(keptAs(result, "may be newer")).toEqual(["复测（2026-12-01）"]);
  expect(moved(result)).toEqual(["第一轮复核（2026-11-01）", "第二轮复核（2026-11-10）"]);
});

test("older client late append with a newer date stays when direction is unknown", async () => {
  const ledger = await ledgerWith([
    `**复测记录**：s1${stamp(1)}`,
    "",
    "**复测（2026-12-03）**：appended by a round-37 client",
  ]);
  const result = plan(ledger);
  expect(keptAs(result, "may be newer")).toEqual(["复测（2026-12-03）"]);
  expect(keptAs(result, "latest 1")).toEqual(["复测记录"]);
  expect(result.runs).toEqual([]);
});

test("stamped 结论 stays stop", async () => {
  const ledger = await ledgerWith([
    `**复测记录**：a${stamp(1)}`,
    "",
    `**结论**：通过${stamp(2)}`,
    "",
    `**复测记录 2**：b${stamp(3)}`,
  ]);
  const { blocks, stops } = roundBlocks(ledger, "1");
  expect(blocks.map((block) => block.label)).toEqual(["复测记录", "复测记录 2"]);
  expect(stops.map((stop) => stop.label)).toEqual(["结论"]);
  const result = plan(ledger);
  expect(keptAs(result, "stop label")).toEqual(["结论"]);
  expect(moved(result)).toEqual(["复测记录"]);
});

test("reverse legacy keeps undated blocks", async () => {
  // Newest legacy round at the top, written by an older client; one stamped
  // append at the bottom. The legacy evidence says reverse, so the old side
  // of the stamp is below it: nothing above it is provably older (§9 Q2).
  const ledger = await ledgerWith([
    "**第九轮复核**：undated, newest legacy",
    "",
    "**复测（2026-11-20）**：b",
    "",
    "**复测（2026-11-10）**：c",
    "",
    `**复测记录（2026-12-02）**：s1${stamp(1)}`,
  ]);
  const result = plan(ledger);
  expect(result.order).toBe("stamps");
  expect(keptAs(result, "latest 1")).toEqual(["复测记录（2026-12-02）"]);
  expect(keptAs(result, "may be newer")).toEqual(["第九轮复核", "复测（2026-11-20）", "复测（2026-11-10）"]);
  expect(result.runs).toEqual([]);
});

test("reverse legacy with a stamp above the older rounds moves only the provably older ones", async () => {
  const ledger = await ledgerWith([
    "**第九轮复核**：undated, above the stamp",
    "",
    `**复测记录（2026-12-02）**：s1${stamp(1)}`,
    "",
    "**复测（2026-11-20）**：b",
    "",
    "**复测（2026-11-10）**：c",
  ]);
  const result = plan(ledger);
  expect(keptAs(result, "latest 1")).toEqual(["复测记录（2026-12-02）"]);
  expect(keptAs(result, "may be newer")).toEqual(["第九轮复核"]);
  expect(moved(result)).toEqual(["复测（2026-11-20）", "复测（2026-11-10）"]);
});

test("same-day and later-dated unstamped blocks kept", async () => {
  // After the stamp in a forward issue: never moves.
  const after = await ledgerWith([
    "**第一轮复核（2026-11-01）**：a",
    "",
    "**第二轮复核（2026-11-10）**：b",
    "",
    `**复测记录（2026-12-02）**：s1${stamp(1)}`,
    "",
    "**第三轮复核**：undated",
    "",
    "**复测（2026-12-02）**：same day",
    "",
    "**复测（2026-12-05）**：later",
  ]);
  const late = plan(after);
  expect(keptAs(late, "may be newer")).toEqual(["第三轮复核", "复测（2026-12-02）", "复测（2026-12-05）"]);
  expect(moved(late)).toEqual(["第一轮复核（2026-11-01）", "第二轮复核（2026-11-10）"]);

  // Before the stamps, with legacy evidence against the stamp direction: only
  // a label date earlier than the earliest stamp date proves a block older.
  const before = await ledgerWith([
    "**复测（2026-12-02）**：same day as the first stamp",
    "",
    "**复测（2026-11-01）**：older",
    "",
    `**复测记录**：s1${stamp(1)}`,
    "",
    `**复测记录 2**：s2${stamp(2, "2026-12-03")}`,
  ]);
  const early = plan(before);
  expect(early.order).toBe("stamps");
  expect(keptAs(early, "may be newer")).toEqual(["复测（2026-12-02）"]);
  expect(keptAs(early, "latest 1")).toEqual(["复测记录 2"]);
  expect(moved(early)).toEqual(["复测（2026-11-01）", "复测记录"]);
});

test("a parsed round number below a stamped round's proves a block older", async () => {
  const ledger = await ledgerWith([
    "**第三轮复核**：r3",
    "",
    "**2026-11-01 复测**：dated",
    "",
    `**第五轮复核**：r5${stamp(1)}`,
    "",
    `**复测记录**：s2${stamp(2)}`,
  ]);
  // Stamps say forward; legacy has no comparable pair; 第三轮 < 第五轮, and
  // 2026-11-01 is before the stamp dates.
  const result = plan(ledger);
  expect(moved(result)).toEqual(["第三轮复核", "2026-11-01 复测", "第五轮复核"]);
  expect(keptAs(result, "latest 1")).toEqual(["复测记录"]);
});

test("boundary inside stamps ignores legacy conflict", async () => {
  const ledger = await ledgerWith([
    "**第一轮复核**：a",
    "",
    "**第三轮复核**：b",
    "",
    "**第二轮复核**：c",
    "",
    `**复测记录**：s1${stamp(1)}`,
    "",
    `**复测记录 2**：s2${stamp(2)}`,
  ]);
  const result = plan(ledger);
  expect(result.unordered).toBeUndefined();
  expect(result.order).toBe("stamps");
  expect(keptAs(result, "latest 1")).toEqual(["复测记录 2"]);
  expect(moved(result)).toContain("复测记录");
  // Conflicting legacy evidence and no dates: those blocks are not provably older.
  expect(keptAs(result, "may be newer")).toEqual(["第一轮复核", "第三轮复核", "第二轮复核"]);
});

test("kept may-be-newer blocks do not count toward N", async () => {
  const ledger = await ledgerWith([
    "**第一轮复核（2026-11-01）**：a",
    "",
    "**第二轮复核（2026-11-10）**：b",
    "",
    "**第三轮复核（2026-11-20）**：c",
    "",
    `**复测记录**：s1${stamp(1)}`,
    "",
    "**复测（2026-12-05）**：late legacy",
  ]);
  const result = plan(ledger, { keepLatest: 2, keep: [] });
  expect(keptAs(result, "may be newer")).toEqual(["复测（2026-12-05）"]);
  expect(keptAs(result, "latest 2")).toEqual(["第三轮复核（2026-11-20）", "复测记录"]);
  expect(moved(result)).toEqual(["第一轮复核（2026-11-01）", "第二轮复核（2026-11-10）"]);
  expect(result.order).toBe("parsed");
});

test("inferred reverse", async () => {
  const ledger = await ledgerWith([
    "**第三轮复核**：newest",
    "",
    "**第二轮复核**：middle",
    "",
    "**2026-11-01 复测**：no round number",
  ]);
  const result = plan(ledger);
  expect(result.unordered).toBeUndefined();
  expect(result.order).toBe("inferred-reverse");
  expect(keptAs(result, "latest 1")).toEqual(["第三轮复核"]);
  expect(moved(result)).toEqual(["第二轮复核", "2026-11-01 复测"]);
});

test("inferred forward", async () => {
  const ledger = await ledgerWith(["**第三轮复核**：a", "", "**2026-11-30 复测**：b", "", "**第五轮复核**：c"]);
  const result = plan(ledger);
  expect(result.order).toBe("inferred-forward");
  expect(keptAs(result, "latest 1")).toEqual(["第五轮复核"]);
  expect(moved(result)).toEqual(["第三轮复核", "2026-11-30 复测"]);
});

test("conflicting evidence unordered", async () => {
  const ledger = await ledgerWith([
    "**第一轮复核**：a",
    "",
    "**第三轮复核**：b",
    "",
    "**第二轮复核**：c",
    "",
    "**2026-11-01 复测**：d",
  ]);
  const result = plan(ledger);
  expect(result.unordered).toBe(true);
  expect(result.order).toBe("unordered");
  expect(result.orderReason).toBe("conflicting evidence");
  expect(result.runs).toEqual([]);
});

test("no evidence unordered", async () => {
  const ledger = await ledgerWith(["**第一轮复核**：a", "", "**2026-11-01 复测**：b"]);
  const result = plan(ledger);
  expect(result.unordered).toBe(true);
  expect(result.orderReason).toBe("no evidence");
});

test("quoted stamp is inert", async () => {
  const ledger = await ledgerWith([
    "**第一轮复核（2026-11-01）**：quotes a ledger",
    "```",
    `**复测记录**：quoted${stamp(9)}`,
    "```",
    "",
    `**复测记录**：s1${stamp(1)}`,
  ]);
  const { blocks } = roundBlocks(ledger, "1");
  expect(blocks.map((block) => [block.label, block.stamp])).toEqual([["第一轮复核（2026-11-01）", undefined], ["复测记录", 1]]);
  const result = plan(ledger);
  expect(keptAs(result, "latest 1")).toEqual(["复测记录"]);
  // The quoted stamp has no effect and the label date is older than the real stamp.
  expect(moved(result)).toEqual(["第一轮复核（2026-11-01）"]);
});

test.skipIf(!archiveWrites)("--block on stamped sentence label", async () => {
  const path = await ledgerFile([
    `**它依赖 PATH 里有 node。**${stamp(1)}`,
    "",
    `**复测记录**：b${stamp(2)}`,
    "",
  ].join("\n"));
  const result = await run(["body", path, "1", "--to-archive", "--block", "它依赖 PATH 里有 node。", "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("#1 move ");
  // Unstamped, the same sentence label is a stop and never moves.
  const plain = await ledgerFile("**它依赖 PATH 里有 node。**\n\n**复测记录**：b\n");
  expect((await run(["body", plain, "1", "--to-archive", "--block", "它依赖 PATH 里有 node。", "--dry-run"])).code).toBe(2);
});

test("--keep accepts a stamped head and keeps it outside N", async () => {
  const ledger = await ledgerWith([`**复测记录**：a${stamp(1)}`, "", `**复测记录 3**：b${stamp(2)}`, "", `**复测记录 2**：c${stamp(3)}`]);
  const result = plan(ledger, { keepLatest: 1, keep: ["复测记录 3"] });
  expect(keptAs(result, "--keep")).toEqual(["复测记录 3"]);
  expect(keptAs(result, "latest 1")).toEqual(["复测记录 2"]);
  expect(moved(result)).toEqual(["复测记录"]);
});

test.skipIf(!archiveWrites)("dry-run text and --json carry the order source", async () => {
  const stamped = await ledgerFile([`**复测记录**：a${stamp(1)}`, "", `**复测记录 2**：b${stamp(2)}`, ""].join("\n"));
  const text = await run(["body", stamped, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(text.code).toBe(0);
  expect(text.stderr).toContain("#1 order: stamps\n");
  expect(text.stderr).toContain("**复测记录 2** [latest 1]");
  const json = await run(["body", stamped, "1", "--to-archive", "--keep-latest", "1", "--dry-run", "--json"]);
  expect(json.code).toBe(0);
  const items = JSON.parse(json.stdout).items as { id: string; order: string; orderReason?: string }[];
  expect(items[0]).toMatchObject({ id: "1", order: "stamps" });
  expect(items[0]!.orderReason).toBeUndefined();

  const reverse = await ledgerFile("**第三轮复核**：a\n\n**第二轮复核**：b\n\n**2026-11-01 复测**：c\n");
  const inferred = await run(["body", reverse, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(inferred.code).toBe(0);
  expect(inferred.stderr).toContain("#1 order: inferred (reverse document order)\n");

  const forward = await ledgerFile("**第三轮复核**：a\n\n**2026-11-30 复测**：b\n\n**第五轮复核**：c\n");
  expect((await run(["body", forward, "1", "--to-archive", "--keep-latest", "1", "--dry-run"])).stderr).toContain("#1 order: inferred (document order)\n");

  const parsed = await ledgerFile("**第三轮复核**：a\n\n**第五轮复核**：c\n");
  expect((await run(["body", parsed, "1", "--to-archive", "--keep-latest", "1", "--dry-run"])).stderr).toContain("#1 order: parsed\n");

  const conflict = await ledgerFile("**第一轮复核**：a\n\n**第三轮复核**：b\n\n**第二轮复核**：c\n\n**2026-11-01 复测**：d\n");
  const single = await run(["body", conflict, "1", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(single.code).toBe(3);
  expect(single.stderr).toContain("order: unordered (conflicting evidence)");
  expect(single.stderr).toContain("--block");
  const all = await run(["body", conflict, "--all-open", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(all.code).toBe(0);
  expect(all.stderr).toContain("#1 order: unordered (conflicting evidence)\n");
  expect(all.stderr).toMatch(/#1 skip: unordered/);
  const allJson = await run(["body", conflict, "--all-open", "--to-archive", "--keep-latest", "1", "--dry-run", "--json"]);
  expect(JSON.parse(allJson.stdout).items[0]).toMatchObject({ id: "1", order: "unordered", orderReason: "conflicting evidence", unordered: true });

  const compact = await run(["compact", reverse, "--bodies", "keep-latest=1", "--dry-run"]);
  expect(compact.code).toBe(0);
  expect(compact.stderr).toContain("#1 order: inferred (reverse document order)\n");
});

// ---- ranking review follow-ups (Part C) ----

test("an unstamped block dated on or after the earliest stamp is kept even when evidence agrees", async () => {
  for (const date of ["2026-12-09", "2026-12-02"]) {
    const ledger = await ledgerWith([
      "**第一轮复核**：a",
      "",
      "**第二轮复核**：b",
      "",
      `**复测（${date}）**：old client --before`,
      "",
      `**复测记录**：s1${stamp(1, "2026-12-02")}`,
      "",
      `**复测记录 2**：s2${stamp(2, "2026-12-03")}`,
    ]);
    const result = plan(ledger);
    expect(result.order).toBe("stamps");
    expect(keptAs(result, "may be newer")).toEqual([`复测（${date}）`]);
    expect(moved(result)).toEqual(["第一轮复核", "第二轮复核", "复测记录"]);
  }
});

test("a single stamp: an unstamped block dated after it is kept", async () => {
  const ledger = await ledgerWith([
    "**复测（2026-12-05）**：a",
    "",
    `**复测记录**：s1${stamp(1, "2026-12-02")}`,
    "",
    "**第三轮复核**：c",
    "",
    "**第四轮复核**：d",
  ]);
  const result = plan(ledger);
  expect(keptAs(result, "may be newer")).toContain("复测（2026-12-05）");
  expect(moved(result)).not.toContain("复测（2026-12-05）");
});

test("an unstamped round number above every stamped round number is kept", async () => {
  const ledger = await ledgerWith([
    "**第一轮复核**：a",
    "",
    "**第二轮复核**：b",
    "",
    "**第九轮复核**：late legacy round",
    "",
    `**第七轮复核**：s1${stamp(1)}`,
    "",
    `**复测记录**：s2${stamp(2)}`,
  ]);
  const result = plan(ledger);
  expect(keptAs(result, "may be newer")).toEqual(["第九轮复核"]);
  expect(moved(result)).toEqual(["第一轮复核", "第二轮复核", "第七轮复核"]);
});

test("no stamps and N covers every round: a planned no-op even when unorderable", async () => {
  const path = await ledgerFile("**第一轮复核**：a\n\n**2026-11-01 复测**：b\n");
  const result = plan(parseLedger(readFileSync(path, "utf8")), { keepLatest: 2, keep: [] });
  expect(result.unordered).toBeUndefined();
  expect(result.runs).toEqual([]);
  expect(keptAs(result, "latest 2").sort()).toEqual(["2026-11-01 复测", "第一轮复核"].sort());
  const single = await run(["body", path, "1", "--to-archive", "--keep-latest", "2", "--dry-run"]);
  expect(single.code).toBe(0);
  expect(single.stderr).not.toContain("skip: unordered");
  expect(single.stderr).toContain("move 0 blocks");
  const all = await run(["body", path, "--all-open", "--to-archive", "--keep-latest", "5", "--dry-run"]);
  expect(all.code).toBe(0);
  expect(all.stderr).not.toContain("skip: unordered");
});

test("the unordered message names only the blocks the ranking had to order", async () => {
  // Only 第一轮复核 and 2026-11-01 复测 are provably older; they cannot be
  // compared. The may-be-newer rounds after the stamps (9 then 8) disagree
  // with document order, but the ranking never needed them, so the message
  // must not cite them.
  const path = await ledgerFile([
    "**第一轮复核**：a",
    "",
    "**2026-11-01 复测**：b",
    "",
    `**第五轮复核**：s1${stamp(1)}`,
    "",
    `**复测记录**：s2${stamp(2)}`,
    "",
    "**第九轮复核**：c",
    "",
    "**第八轮复核**：d",
    "",
  ].join("\n"));
  const single = await run(["body", path, "1", "--to-archive", "--keep-latest", "3", "--dry-run"]);
  expect(single.code).toBe(3);
  expect(single.stderr).toContain("order: unordered (no evidence)");
  expect(single.stderr).toMatch(/\*\*第一轮复核\*\* \(L\d+, round 1\) and \*\*2026-11-01 复测\*\* \(L\d+, [^)]*\) cannot be compared/u);
  expect(single.stderr).not.toContain("第九轮复核");
  expect(single.stderr).not.toContain("reversed");
});

test("a single-id unordered refusal carries order and orderReason in --json", async () => {
  const path = await ledgerFile("**第一轮复核**：a\n\n**第三轮复核**：b\n\n**第二轮复核**：c\n\n**2026-11-01 复测**：d\n");
  const result = await run(["body", path, "1", "--to-archive", "--keep-latest", "1", "--dry-run", "--json"]);
  expect(result.code).toBe(3);
  expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, code: 3, order: "unordered", orderReason: "conflicting evidence" });
});

test("heads sharing a stamp are one round: kept together and counted once toward N", async () => {
  // One append wrote `**第7轮复测**` and `**第8轮复测**` (spec §4.2: same number).
  const ledger = await ledgerWith([
    `**第5轮复测**：a${stamp(1)}`,
    "",
    `**第6轮复测**：b${stamp(2)}`,
    "",
    `**第7轮复测**：c${stamp(3)}`,
    "",
    `**第8轮复测**：d${stamp(3)}`,
  ]);
  const one = plan(ledger);
  expect(keptAs(one, "latest 1")).toEqual(["第7轮复测", "第8轮复测"]);
  expect(moved(one)).toEqual(["第5轮复测", "第6轮复测"]);
  const two = plan(ledger, { keepLatest: 2, keep: [] });
  expect(keptAs(two, "latest 2")).toEqual(["第6轮复测", "第7轮复测", "第8轮复测"]);
  expect(moved(two)).toEqual(["第5轮复测"]);
  // Two distinct stamps cover N = 3 with room for nothing else to move.
  expect(moved(plan(ledger, { keepLatest: 3, keep: [] }))).toEqual([]);
});

test("a narrow note before 验收判据 with the highest stamp mixes the direction: unstamped rounds stay may be newer", async () => {
  const ledger = await ledgerWith([
    // `narrow --note` writes its stamped note just above 验收判据.
    `**复核记录（2026-12-02）**：窄注${stamp(3)}`,
    "",
    "**验收判据**",
    "- 甲",
    "",
    "**第一轮复核**：legacy",
    "",
    `**复测记录**：s1${stamp(1)}`,
    "",
    `**复测记录 2**：s2${stamp(2)}`,
  ]);
  const result = plan(ledger);
  expect(keptAs(result, "may be newer")).toEqual(["第一轮复核"]);
  expect(keptAs(result, "latest 1")).toEqual(["复核记录（2026-12-02）"]);
  expect(moved(result)).toEqual(["复测记录", "复测记录 2"]);
});
