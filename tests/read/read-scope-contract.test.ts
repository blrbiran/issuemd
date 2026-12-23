// Read verbs compute only the diagnostics they print: plain `list` and text
// `counts` take the "errors" scope, text `show` takes `{ criteriaFor: {id} }`,
// every --json form stays "full". On generated ledgers dense in
// W268/W281/W290 the narrow scopes give the full errors and, for the selected
// ids, the full W268/W281/W290 warnings. The golden corpus pins the bytes.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { checkLedgerWithIndex } from "../../src/ledger-check.js";
import { parseLedger } from "../../src/ledger.js";
import { canonical } from "../kit.js";

const CRITERIA_CODES = new Set(["W268", "W281", "W290"]);
const tails = [
  "说明段落。\n\n- C", "说明段落。\n\n1. C", "**注意**\n\n- C", "**必须**先跑完 A。\n\n- C",
  "**复核记录**：说明。\n\n3. 丙。", "这段是说明。\n\n3. 丙。", "**补充：**\n\n3. C",
  "```\ncode\n```\n\n3. C", "<!-- x -->\n\n- C", "", "**复核记录**：说明。\n\n**现象**：\n\n3. 丙。",
];
const heads = ["**验收判据**\n\n1. A\n2. B\n\n", "**验收判据**：A\n\n", "**现象**：x\n\n**验收判据**\n\n1. 甲。\n2. 乙。\n\n", "**现象**：只有现象。\n\n"];

let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 0x100000000);
const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;

function generated(): string {
  let text = canonical;
  for (const id of [2, 3, 4]) {
    const body = pick(heads) + pick(tails) + (rand() < 0.3 ? `\n\n${pick(tails)}` : "");
    text = text.replace(new RegExp(`(### Issue ${id}:[^\\n]*\\n)[\\s\\S]*?(?=### Issue ${id + 1}:|$)`), `$1\n${body}\n\n`);
  }
  // Occasionally break the structure so errors are present too.
  if (rand() < 0.2) text = text.replace("| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |", "| 3 | 部分解决 | P2 | 另一个标题 |");
  return text;
}

test("narrow scopes agree with full on errors and on the selected criteria warnings", () => {
  const sources = [canonical, ...Array.from({ length: 1500 }, generated)];
  const real = process.env.ISSUEMD_REAL_LEDGERS?.split(":").filter(Boolean) ?? [];
  for (const path of real) sources.push(readFileSync(path, "utf8"));
  let criteriaSeen = 0;
  for (const text of sources) {
    const full = checkLedgerWithIndex(parseLedger(text), "x.md", {});
    const errorsOnly = checkLedgerWithIndex(parseLedger(text), "x.md", {}, undefined, "errors");
    expect(errorsOnly.errors).toEqual(full.errors);
    expect(errorsOnly.counts).toEqual(full.counts);
    for (const id of ["2", "3", "4"]) {
      const narrow = checkLedgerWithIndex(parseLedger(text), "x.md", {}, undefined, { criteriaFor: new Set([id]) });
      const pickCriteria = (report: typeof full) => report.warnings.filter((w) => CRITERIA_CODES.has(w.code) && w.id === id);
      expect(narrow.errors).toEqual(full.errors);
      expect(pickCriteria(narrow)).toEqual(pickCriteria(full));
      criteriaSeen += pickCriteria(full).length;
    }
  }
  // The generator must actually reach the criteria notes.
  expect(criteriaSeen).toBeGreaterThan(500);
}, 120_000);
