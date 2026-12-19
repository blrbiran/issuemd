// Round 69: the W201 advice takes two shortcuts, each of which must agree with
// the path it replaces.
//
// S69-2: the advice checks its candidate for errors only
// (`checkLedgerWithIndex(…, "errors")`), so that scope must return exactly
// the full check's errors on every ledger and candidate, and no pass it skips
// may be able to add an error.
//
// S69-3: when movesFreeNothing proves the move frees no reserved id, the
// advice skips the reservation comparison (freedIdsWithArchiveFacts). So on
// every candidate the advice can build, "proof holds" must imply "nothing is
// freed", whatever the archive already reserves.
import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { parseLedger } from "../../src/ledger.js";
import { checkLedgerWithIndex } from "../../src/ledger-check.js";
import { planEvidenceMove } from "../../src/compaction.js";
import { planEvidenceCandidate } from "../../src/evidence-workflow.js";
import { freedIdsWithArchiveFacts, movesFreeNothing } from "../../src/drop.js";
import { archiveReservationFactsOf } from "../../src/ledger-search.js";
import { idText } from "../../src/issue-id.js";
import { canonical } from "../kit.js";

type Ledger = ReturnType<typeof parseLedger>;

const documents: { name: string; text: string }[] = [];
const fixtures = new URL("../../fixtures/", import.meta.url);
for (const name of readdirSync(fixtures).filter((entry) => entry.endsWith(".md")).sort()) {
  documents.push({ name, text: readFileSync(new URL(name, fixtures), "utf8") });
}
for (const path of (process.env.ISSUEMD_REAL_LEDGERS ?? "").split(":").filter(Boolean)) {
  if (existsSync(path)) documents.push({ name: path, text: readFileSync(path, "utf8") });
}

/** Every candidate the W201 advice could build: one per open body with older rounds. */
export function adviceCandidates(text: string) {
  const ledger = parseLedger(text);
  const out: { id: string; ledger: Ledger; runs: { key: string; from: number; to: number; payload: readonly string[] }[]; candidate: string[]; frames: { kind: string; key: string; payload: string[] }[] }[] = [];
  const ids = ledger.rows.open.flatMap((row) => row.ids.filter((span) => span.start === span.end).map(idText));
  for (const id of ids) {
    const plan = planEvidenceMove(ledger, id, { keepLatest: 1, keep: [] });
    if ("error" in plan || plan.runs.length === 0) continue;
    const evidence = planEvidenceCandidate(ledger, ledger.lines, [plan], [], "2026-12-08");
    if ("error" in evidence) continue;
    out.push({ id, ledger, runs: plan.runs.map((run) => ({ ...run, key: plan.id })), candidate: evidence.candidate, frames: evidence.frames as never });
  }
  return out;
}

// Archive-side reservations: none, and a moved round that cites prose ids.
const NO_FACTS = { cited: [], notes: [], prose: [] };
const ARCHIVED_PROSE = archiveReservationFactsOf(
  [{ kind: "evidence", key: "2", payload: ["**复测记录（2026-10-01）**", "仍见 #61 与 #3。", "", "| # | 结论 |", "|---|---|", "| 62 | 待查 |"] }] as never,
  ((frame: { payload: string[] }) => frame.payload) as never,
);

function expectProofImpliesNothingFreed(name: string, text: string): { built: number; proved: number; freeing: number } {
  let built = 0, proved = 0, freeing = 0;
  for (const { id, ledger, runs, candidate, frames } of adviceCandidates(text)) {
    built++;
    const after = parseLedger(candidate.join("\n"));
    const appended = archiveReservationFactsOf(frames as never, ((frame: { payload: string[] }) => frame.payload) as never);
    const freed = [NO_FACTS, ARCHIVED_PROSE].map((facts) => freedIdsWithArchiveFacts(ledger, after, facts as never, appended));
    if (freed.some(Boolean)) freeing++;
    if (!movesFreeNothing(ledger, runs)) continue;
    proved++;
    expect({ name, id, freed }).toEqual({ name, id, freed: ["", ""] });
  }
  return { built, proved, freeing };
}

test("movesFreeNothing implies nothing freed on fixtures and real ledgers", () => {
  let built = 0;
  for (const { name, text } of documents) built += expectProofImpliesNothingFreed(name, text).built;
  if (process.env.ISSUEMD_REAL_LEDGERS) expect(built).toBeGreaterThan(0);
}, 300_000);

// Generated bodies: an older round and a newer one, each line drawn from
// shapes the reservation rules branch on (ids with and without rows, ranges,
// cited tables, link definitions, headings, code spans, fences, comments).
const LINES = [
  "普通记录，没有编号。", "见 #3 的修复。", "复现与 #55 有关。", "Orca 台账 #56 已记录。", "`#57` 只在代码里。",
  "| 58 | 待查 |", "[ref]: https://example.com/x", "#### 小标题", "<!-- #59 -->", "```", "#60 在行首", "参见 #2、#4。",
  "- 列表项提到 #63", "  缩进续行 #64", "**结论**：与 #65 合并。", "一轮 #900", "一轮 #485", "", "", "",
];
// Lines above the rounds that change how a moved `#N` reads (round 38 §4.4):
// a `本台账：` declaration makes it local, and an unclosed code span, link
// destination or HTML tag can pair with the pointer line that replaces it.
const LEADS = ["", "", "本台账：", "前言 `未闭合", "见 [文档](", "文 <span title=\"q"];

test("movesFreeNothing implies nothing freed on generated bodies (high-water, cited rows, archived prose)", () => {
  let state = 69;
  const random = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = () => LINES[Math.floor(random() * LINES.length)]!;
  const round = (date: string, seq: number) => {
    const lines = Array.from({ length: 2 + Math.floor(random() * 6) }, pick);
    if (lines.filter((line) => line === "```").length % 2) lines.push("```");
    return `**复测记录（${date}）** <!-- issuemd:seq ${seq} 2026-12-05 -->\n${lines.join("\n")}\n`;
  };
  let proved = 0, built = 0, freeing = 0, candidates = 0, pointed = 0;
  for (let n = 0; n < 600; n++) {
    const lead = LEADS[Math.floor(random() * LEADS.length)]!;
    let text = canonical.replace("\n### Issue 3:", `${lead ? `${lead}\n` : ""}${round("2026-10-01", 1)}\n${round("2026-11-01", 2)}\n${round("2026-11-02", 3)}\n### Issue 3:`);
    if (random() < 0.4) text = text.replace("\n\n## 怎么用", "\n\n<!-- issuemd:high-water: 70 -->\n\n## 怎么用");
    if (random() < 0.4) text = text.replace("## 附录\n", `## 附录\n\n外部散文提到 #${55 + Math.floor(random() * 11)}。\n`);
    // The source, then a second generation whose source already holds the
    // evidence pointer the first move left (the shape the advice gate sees
    // on a ledger that was compacted before).
    const later = adviceCandidates(text).map(({ candidate }) =>
      candidate.join("\n").replace("\n### Issue 3:", `${round("2026-11-03", 4)}\n### Issue 3:`));
    for (const source of [text, ...later]) {
      const result = expectProofImpliesNothingFreed(`generated ${n}`, source);
      built += result.built;
      proved += result.proved;
      freeing += result.freeing;
      // S69-2 on the same corpus: the source and every candidate the advice builds.
      expectSameErrors(`generated ${n} source`, source);
      for (const { id, candidate } of adviceCandidates(source)) {
        expectSameErrors(`generated ${n} #${id}`, candidate.join("\n"));
        candidates++;
        if (source !== text) pointed++;
      }
    }
  }
  expect(candidates).toBeGreaterThan(600);
  expect(pointed).toBeGreaterThan(100);
  // Both outcomes occur, so the property is exercised, not vacuous.
  expect(built).toBeGreaterThan(600);
  expect(proved).toBeGreaterThan(20);
  expect(proved).toBeLessThan(built);
  // Some candidates really free an id, so a proof that wrongly holds is caught.
  expect(freeing).toBeGreaterThan(10);
}, 120_000);

// ---------------------------------------------------------------- S69-2 ---

type Diagnostic = ReturnType<typeof checkLedgerWithIndex>["errors"][number];
const errorsOf = (text: string, scope: "full" | "errors"): Diagnostic[] =>
  // A fresh parse per scope: the advice checks a ledger nothing else touched.
  checkLedgerWithIndex(parseLedger(text), "ledger.md", {}, undefined, scope).errors;

function expectSameErrors(name: string, text: string): Diagnostic[] {
  const full = errorsOf(text, "full");
  expect({ name, errors: errorsOf(text, "errors") }).toEqual({ name, errors: full });
  return full;
}

test("the errors scope returns the full check's errors on fixtures, real ledgers and every advice candidate", () => {
  let candidates = 0;
  for (const { name, text } of documents) {
    expectSameErrors(name, text);
    for (const { id, candidate } of adviceCandidates(text)) {
      candidates++;
      expectSameErrors(`${name} #${id}`, candidate.join("\n"));
    }
  }
  if (process.env.ISSUEMD_REAL_LEDGERS) expect(candidates).toBeGreaterThan(0);
}, 300_000);

// Error shapes, each a small text edit of the canonical ledger; generated
// ledgers combine one to four of them.
const preamble = (marker: string) => (text: string) => text.replace("\n\n## 怎么用", `\n\n${marker}\n\n## 怎么用`);
const MUTATIONS: ((text: string) => string)[] = [
  (t) => t.replace("| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n", "| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |\n| 3 | 未决 | P2 | 导出 CSV 丢空行 |\n"),
  (t) => t.replace("| 1 | 已修 |", "| 2 | 已修 | P1 | 侧栏宽度不可调 | x |\n| 1 | 已修 |"),
  (t) => t.replace("### Issue 4: 长列表滚动掉帧\n", ""),
  (t) => t.replace("### Issue 3: 导出 CSV 丢空行", "### Issue 3: 导出 CSV 丢空格"),
  (t) => t.replace("**期望**：保留原样。", "**期望**：保留原样。\n**状态**：未决"),
  (t) => t.replace("## 附录", "### Issue 99: 未登记\n\n**验收判据**：x\n\n## 附录"),
  (t) => t.replace("## 附录", "### Issue 1: 登录页闪烁\n\n正文\n\n## 附录"),
  (t) => t.replace("## 已关闭\n", "## 已关闭（4）\n"),
  (t) => t.replace("| 4 | 观察 |", "| 4 | 坏状态 |"),
  (t) => t.replace("| 未决 | open |", "| 未决 | closed |"),
  (t) => t.replace("## 索引\n", "## 目录\n"),
  (t) => t.replace("**根因**：未做虚拟滚动。", "根因\n===="),
  (t) => t.replace("**根因**：未做虚拟滚动。", "#### 小节"),
  (t) => t.replace("### Issue 4:", "### Issue x4:"),
  (t) => t.replace("\n## 正文\n", "\n## 正文\n\n### Issue 2: 侧栏宽度不可调\n\n重复\n"),
  preamble("<!-- issuemd:high-water: 30 -->\n<!-- issuemd:expunged: 3,,5 -->"),
  preamble("<!-- issuemd:skipped: 9-5 -->"),
  preamble("<!-- issuemd:expunged: 21 -->\n<!-- issuemd:expunged: 22 -->"),
  (t) => `${t.trimEnd()}\n\n### 关闭判据记录 #1（2026-11-30）\n<!-- issuemd:criteria-items:v1 id=1 cell=0123456789abcdef lines=9 -->\n~~~\n甲\n~~~\n<!-- issuemd:criteria-items:end -->\n`,
  // Warning-only shapes: the scopes must still agree (no error appears).
  (t) => t.replace("**现象**：2000 行", "**现象**：见 #77 与 #3，2000 行"),
  (t) => t.replace("**验收判据**：重启后保持上次宽度。", ""),
  (t) => t.replace("**期望**：60fps 稳定。", "```\n未闭合"),
  (t) => t.replace("| `npm test` | 128/128 |", "| `npm test` | 128/128 |\n\n\n\n尾随文字"),
];

test("the errors scope matches on generated ledgers dense in error shapes", () => {
  let state = 69;
  const random = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
  const seen = new Set<string>();
  for (let n = 0; n < 1500; n++) {
    let text = canonical;
    const picks = 1 + Math.floor(random() * 4);
    for (let k = 0; k < picks; k++) text = MUTATIONS[Math.floor(random() * MUTATIONS.length)]!(text);
    for (const diagnostic of expectSameErrors(`generated ${n}`, text)) seen.add(diagnostic.code);
  }
  // The generator reaches every error pass the scope keeps.
  const wanted = ["E101", "E102", "E103", "E104", "E105", "E106", "E107", "E109", "E110", "E111", "E112", "E120", "E121", "E131", "E133"];
  expect(wanted.filter((code) => !seen.has(code))).toEqual([]);
});

// The structural gate. Every block the errors scope skips is marked in
// ledger-check.ts; none may mention `errors` (so none can push, splice or hand
// the array on), and neither may any ledger-check function called from one.
// Outside ledger.ts and ledger-check.ts no runtime module writes `.errors`.
test("the errors scope refuses options whose output it would drop", () => {
  const ledger = parseLedger(canonical);
  for (const options of [{ expungeTargetDir: "." }, { bodySizeAdvice: () => undefined }, { bodySizeAdviceWithBaseline: () => undefined }]) {
    expect(() => checkLedgerWithIndex(ledger, "ledger.md", options, undefined, "errors")).toThrow("errors scope");
    expect(() => checkLedgerWithIndex(ledger, "ledger.md", options, undefined, "full")).not.toThrow();
  }
});

const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
// #406: the unrecorded-cell W274 runs after the archive check, in its own skipped block.
// Round 10: W293 (structure spelled in another language than declared) is one more.
const SKIPPED_BLOCKS = 8;

test("no pass the errors scope skips can add an error", () => {
  const source = readFileSync(new URL("../../src/ledger-check.ts", import.meta.url), "utf8");
  const blocks = [...source.matchAll(/\/\/ errors-scope: skip\n([\s\S]*?)\/\/ errors-scope: end/g)].map((match) => stripComments(match[1]!));
  expect(blocks.length).toBe(SKIPPED_BLOCKS);
  const defined = new Map<string, string>();
  // Top-level helpers: function declarations (exported or not) and arrow consts.
  for (const match of source.matchAll(/\n(?:export )?(?:function (\w+)\(|const (\w+) = (?:\([^)]*\)|\w+)(?:: [^=]+)? =>)/g)) {
    const end = source.indexOf("\n}", match.index! + 1);
    const lineEnd = source.indexOf("\n", match.index! + 1);
    const arrowOneLiner = match[2] && !source.slice(match.index!, lineEnd).trimEnd().endsWith("{");
    defined.set((match[1] ?? match[2])!, stripComments(source.slice(match.index!, arrowOneLiner ? lineEnd : end)));
  }
  const checked = new Set<string>();
  const visit = (code: string, where: string) => {
    expect({ where, mentionsErrors: /\berrors\b/.test(code) }).toEqual({ where, mentionsErrors: false });
    for (const call of code.matchAll(/\b(\w+)\(/g)) {
      const name = call[1]!;
      if (!defined.has(name) || checked.has(name)) continue;
      checked.add(name);
      visit(defined.get(name)!, name);
    }
  };
  blocks.forEach((block, index) => visit(block, `skipped block ${index + 1}`));
  // The gate really follows calls into helpers.
  for (const name of ["checkAppendix", "checkHashes", "checkEvidenceEntries", "checkArchiveMarkers", "checkBodySize"]) expect(checked.has(name)).toBe(true);

  const root = new URL("../../src/", import.meta.url);
  const runtime = [...readdirSync(root).map((name) => name), ...readdirSync(new URL("commands/", root)).map((name) => `commands/${name}`)]
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".d.ts") && name !== "ledger.ts" && name !== "ledger-check.ts");
  // A write through the property, or through a bare `errors` binding (the
  // destructuring idiom ledger-check itself uses to push), outside the two
  // modules that own diagnostics. Reading a report's errors is fine.
  const writers = runtime.filter((name) => {
    const code = stripComments(readFileSync(new URL(name, root), "utf8"));
    return /\.errors\s*(?:\.(?:push|splice|unshift|pop|shift|sort|reverse|fill|copyWithin)\(|=(?!=)|\.length\s*=(?!=))/.test(code) ||
      /(?:^|[^.\w])errors\.(?:push|splice|unshift|pop|shift|sort|reverse|fill|copyWithin)\(/m.test(code);
  });
  expect(writers).toEqual([]);
});
