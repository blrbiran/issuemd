// Round 69: the W201 advice takes two shortcuts, each of which must agree with
// the path it replaces.
//
// S69-3: when movesFreeNothing proves the move frees no reserved id, the
// advice skips the reservation comparison (freedIdsWithArchiveFacts). So on
// every candidate the advice can build, "proof holds" must imply "nothing is
// freed", whatever the archive already reserves.
import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { parseLedger } from "./ledger.js";
import { planEvidenceMove } from "./compaction.js";
import { planEvidenceCandidate } from "./evidence-workflow.js";
import { freedIdsWithArchiveFacts, movesFreeNothing } from "./drop.js";
import { archiveReservationFactsOf } from "./ledger-search.js";
import { idText } from "./issue-id.js";
import { canonical } from "../tests/kit.js";

type Ledger = ReturnType<typeof parseLedger>;

const documents: { name: string; text: string }[] = [];
const fixtures = new URL("../fixtures/", import.meta.url);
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
});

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
  let proved = 0, built = 0, freeing = 0;
  for (let n = 0; n < 600; n++) {
    const lead = LEADS[Math.floor(random() * LEADS.length)]!;
    let text = canonical.replace("\n### Issue 3:", `${lead ? `${lead}\n` : ""}${round("2026-11-01", 1)}\n${round("2026-11-02", 2)}\n### Issue 3:`);
    if (random() < 0.4) text = text.replace("\n\n## 怎么用", "\n\n<!-- issuemd:high-water: 70 -->\n\n## 怎么用");
    if (random() < 0.4) text = text.replace("## 附录\n", `## 附录\n\n外部散文提到 #${55 + Math.floor(random() * 11)}。\n`);
    const result = expectProofImpliesNothingFreed(`generated ${n}`, text);
    built += result.built;
    proved += result.proved;
    freeing += result.freeing;
  }
  // Both outcomes occur, so the property is exercised, not vacuous.
  expect(built).toBeGreaterThan(300);
  expect(proved).toBeGreaterThan(20);
  expect(proved).toBeLessThan(built);
  // Some candidates really free an id, so a proof that wrongly holds is caught.
  expect(freeing).toBeGreaterThan(10);
});
