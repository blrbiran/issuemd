// Round 72 (S72-1): read verbs compute only the diagnostics they print.
import { legacyDiagnosticText, legacyDisplayText, legacyLedgerArgument, legacyReadJson } from "../oracles/reviewed-contract-normalize.js";
// Plain `list` and text `counts` take the "errors" scope; text `show` takes
// `{ criteriaFor: {id} }`. Every --json form stays "full". Two gates:
// (1) in-process, on generated ledgers dense in W268/W281/W290, the narrow
//     scopes give the full errors and, for the selected ids, the full
//     W268/W281/W290 warnings;
// (2) the CLI output of the affected verbs is byte-identical to the round-72
//     base build when one is present (.superpowers/sdd/round72-base/build).
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkLedgerWithIndex } from "../../src/ledger-check.js";
import { parseLedger } from "../../src/ledger.js";
import { canonical, makeFixture, tempDir } from "../kit.js";
import { built } from "../built.js";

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

const base = join(import.meta.dir, "../../.superpowers/sdd/round72-base/build/bin/issuemd.js");
test.skipIf(!existsSync(base))("read verbs print the same bytes as the round-72 base build", () => {
  const dir = tempDir("issuemd-round72-scope-");
  const cli = (bin: string, args: string[], input?: string) => {
    const res = spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", input, env: { ...process.env, TZ: "UTC" } });
    return { code: res.status, stdout: res.stdout, stderr: res.stderr };
  };
  seed = 11;
  for (let n = 0; n < 4; n++) {
    const text = generated();
    const path = makeFixture(dir, `${n}.md`, text);
    const cases: [string[], string?][] = [];
    for (const form of [[], ["--json"]]) {
      cases.push([["list", path, ...form]], [["counts", path, ...form]]);
      for (const id of ["2", "3", "#3", "03", "4", "9", "99"]) cases.push([["show", path, id, ...form]]);
    }
    cases.push([["show", path, "2", "--body-only"]], [["show", "-", "2"], text], [["list", "-"], text], [["list", path, "--with-body"]]);
    // find: text takes the errors scope; its references come from the cached prose scan.
    for (const needle of ["#3", "3", "说明", "验收判据"]) cases.push([["find", path, needle]], [["find", path, needle, "--json"]], [["find", path, needle, "--positions"]]);
    for (const [args, input] of cases) {
      const legacyFile = (result: ReturnType<typeof cli>) => ({ ...result, stdout: legacyLedgerArgument(result.stdout, args[1]!), stderr: legacyLedgerArgument(result.stderr, args[1]!) });
      const expected = legacyFile(cli(base, args, input));
      // #325: the old fixture's open #2–4 print the same criteria again
      // in the body. Drop only the retired text summary, not closed/JSON data.
      if (args[0] === "show" && !args.includes("--json") && !args.includes("--body-only") &&
          /\n### Issue [234]:/.test(expected.stdout)) expected.stdout = expected.stdout.replace(/^判据: .*\n/m, "");
      const actual = legacyFile(cli(built("bin/issuemd.js"), args, input));
      if (args.includes("--json")) actual.stdout = legacyReadJson(actual.stdout, args[0] !== "find");
      else actual.stdout = legacyDisplayText(actual.stdout);
      actual.stderr = legacyDiagnosticText(actual.stderr);
      expect({ args, ...actual }).toEqual({ args, ...expected });
    }
  }
}, 120_000);
