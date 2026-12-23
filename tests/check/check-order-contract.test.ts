import { legacyOwnLineMessage, legacyDiagnosticText, legacyLedgerArgument, legacyReadJson } from "../oracles/reviewed-contract-normalize.js";
// Round 75 (spec §5 W1, §10 I1/I2): the diagnostic contract of `check`.
//
// The frozen round-75 base build is the oracle. Every later slice rewrites
// how `check` is assembled (ordered steps instead of one traversal); this
// test fails if any input yields a different report. It compares the *whole*
// result — counts, errors and warnings with every field, the ok flag and the
// expunge destinations — for the three scopes (`full`, `errors`,
// `{criteriaFor}`), and the CLI bytes (text, `--json`, `--strict`) on the
// committed fixtures.
//
// The generator is seeded: the same 240 damaged ledgers every run. Between
// them they reach table-shape errors, count suffixes, stray rows/tables,
// unclosed fences and comments, criteria notes and the high-water markers.
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkLedgerWithIndex } from "../../src/ledger-check.js";
import { renderLedgerArgument } from "../../src/cli-text.js";
import { parseLedger } from "../../src/ledger.js";
import { built } from "../built.js";
import { canonical, tempDir } from "../kit.js";

const BASE = new URL("../../.superpowers/sdd/round75-base/build/", import.meta.url);
const hasBase = existsSync(new URL("src/ledger-check.js", BASE));
const requireBase = process.env.ISSUEMD_REQUIRE_BASE === "1";

// `bun test` resolves this module once; a missing build only skips the
// differential tests, except under ISSUEMD_REQUIRE_BASE=1 (the round-closing
// gate), where their absence is a failure.
test.skipIf(!requireBase)("ISSUEMD_REQUIRE_BASE=1: the frozen round-75 base build is present", () => {
  expect(hasBase, `ISSUEMD_REQUIRE_BASE=1 but the frozen build is missing: ${BASE.pathname}`).toBe(true);
});

const base = hasBase
  // @ts-ignore: the frozen build is plain emitted JavaScript without declarations
  ? await import(new URL("src/ledger-check.js", BASE).href) as typeof import("../../src/ledger-check.js") & {
    // @ts-ignore
    parseLedger: typeof parseLedger;
  }
  : undefined;
const baseLedger = hasBase
  // @ts-ignore: as above
  ? await import(new URL("src/ledger.js", BASE).href) as typeof import("../../src/ledger.js")
  : undefined;

const tails = [
  "说明段落。\n\n- C", "**注意**\n\n1. C", "**必须**先跑完 A。\n\n- C",
  "**复核记录**：说明。\n\n3. 丙。", "```\ncode\n```\n\n3. C", "<!-- 未闭合注释\n\n正文",
  "```\n未闭合围栏\n\n### Issue 4: 假标题", "**验收判据**\n\n1. 甲\n2. 乙",
];
const heads = [
  "**验收判据**\n\n1. A\n2. B\n\n", "**验收判据**：A\n\n", "**现象**：x\n\n",
  "**复核记录**：第一轮。\n\n**验收判据**\n\n1. 甲。\n2. 乙。\n\n",
];
let seed = 75;
const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 0x100000000);
const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;

/** Structural damage on purpose: both clean and broken ledgers must agree. */
function generated(): string {
  let text = canonical;
  for (const id of [2, 3, 4]) {
    const body = pick(heads) + pick(tails);
    text = text.replace(new RegExp(`(### Issue ${id}:[^\\n]*\\n)[\\s\\S]*?(?=### Issue ${id + 1}:|$)`), `$1\n${body}\n\n`);
  }
  const damage = Math.floor(rand() * 9);
  if (damage === 0) text = text.replace("| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |", "| 3 | 部分解决 | P2 |");
  if (damage === 1) text = text.replace("| 3 | 部分解决 | P2 | 导出 CSV 丢空行 |", "| 2 | 部分解决 | P2 | 导出 CSV 丢空行 |");
  if (damage === 2) text = text.replace("## 已关闭", "## 已关闭（3）");
  if (damage === 3) text = text.replace("## 附录", "| # | 说明 |\n|---|---|\n| 9 | 外部引用 |\n\n## 附录");
  if (damage === 4) text = text.replace("## 怎么用", "## 用法");
  if (damage === 5) text = text.replace("| 2 | 未决 | P1 | 侧栏宽度不可调 |", "| 2 | 未决 | P1 | 侧栏宽度不可调 |\n| 2 | 未决 | P1 | 重复 |");
  if (damage === 6) text = text.replace("<!-- issuemd:guide:end -->", "");
  if (damage === 7) text += "\n\n| 8 | 待定 | 无 |\n";
  if (damage === 8) text = text.replace("| 4 | 观察 | P3 | 长列表滚动掉帧 |", "| 4 | 未定义状态 | P3 | 长列表滚动掉帧 |");
  return text;
}

const sources = [canonical, generated(), ...Array.from({ length: 240 }, generated)];
const real = process.env.ISSUEMD_REAL_LEDGERS?.split(":").filter(Boolean) ?? [];
for (const path of real) sources.push(readFileSync(path, "utf8"));

// The library leaves the ledger placeholder for run() to render; render it as
// a caller without a file would see it, then compare under the old spelling.
// 2026-12-19: messages no longer repeat their own line; put it back for the old build.
const ownLine = (report: ReturnType<typeof checkLedgerWithIndex>) => ({
  ...report,
  errors: report.errors.map((d) => ({ ...d, message: legacyOwnLineMessage(d.line, d.message) })),
  warnings: report.warnings.map((d) => ({ ...d, message: legacyOwnLineMessage(d.line, d.message) })),
});
const normalized = (report: ReturnType<typeof checkLedgerWithIndex>, current = false) =>
  legacyDiagnosticText(legacyLedgerArgument(renderLedgerArgument(JSON.stringify(current ? ownLine(report) : report), undefined, true), "x.md"));

describe("check is byte-identical to the frozen round-75 base", () => {
  test.skipIf(!hasBase)("full scope: counts, errors, warnings, ok and destinations", () => {
    for (const [index, text] of sources.entries()) {
      const ours = checkLedgerWithIndex(parseLedger(text), "x.md", {});
      const theirs = base!.checkLedgerWithIndex(baseLedger!.parseLedger(text), "x.md", {});
      // The build is JavaScript without types; the shapes are the same.
      expect(normalized(ours, true), `source ${index}`).toBe(normalized(theirs as ReturnType<typeof checkLedgerWithIndex>));
    }
  });

  test.skipIf(!hasBase)("errors scope and the per-id criteria scope agree", () => {
    for (const [index, text] of sources.entries()) {
      const full = checkLedgerWithIndex(parseLedger(text), "x.md", {});
      const errors = checkLedgerWithIndex(parseLedger(text), "x.md", {}, undefined, "errors");
      expect(errors.errors, `errors scope, source ${index}`).toEqual(full.errors);
      expect(errors.counts).toEqual(full.counts);
      for (const id of ["2", "3", "4"]) {
        const narrow = checkLedgerWithIndex(parseLedger(text), "x.md", {}, undefined, { criteriaFor: new Set([id]) });
        const pickCriteria = (report: typeof full) =>
          report.warnings.filter((warning) => ["W268", "W281", "W290"].includes(warning.code) && warning.id === id);
        expect(narrow.errors).toEqual(full.errors);
        expect(pickCriteria(narrow)).toEqual(pickCriteria(full));
      }
    }
  });
});

/** Spawn one CLI bin and return what a script sees. */
function cli(bin: string, args: string[]) {
  const result = spawnSync(process.execPath, [bin, ...args], {
    encoding: "utf8", env: { ...process.env, TZ: "UTC" },
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

test.skipIf(!hasBase)("the CLI text, --json and --strict bytes are unchanged on the fixtures", () => {
  const dir = tempDir("issuemd-check-contract-");
  const fixtures = ["canonical-clean.md", "crlf-bom.md", "cafe-shaped.md", "orca-shaped.md"];
  const candidate = built("bin/issuemd.js");
  const baseBin = join(BASE.pathname, "bin", "issuemd.js");
  for (const name of fixtures) {
    const path = join(dir, name);
    writeFileSync(path, readFileSync(join(import.meta.dir, "../../fixtures", name)));
    for (const args of [["check", path], ["check", path, "--json"], ["check", path, "--strict"]]) {
      const ours = cli(candidate, args);
      const theirs = cli(baseBin, args);
      expect({ args, ...ours, stdout: args.includes("--json") ? legacyReadJson(ours.stdout) : legacyDiagnosticText(ours.stdout) }).toEqual({ args, ...theirs });
    }
  }
});

const marker = (id: string, kind = "body") => `<!-- issuemd:archived kind=${kind} key=${id} sha256=0123456789abcdef -->`;

function missingArchiveLedger(count: number): string {
  const rows = Array.from({ length: count }, (_, n) => `| ${21 + n} | 已修 | | Closed ${n} | Done |`);
  const markers = Array.from({ length: count }, (_, n) => marker(String(21 + n)));
  return canonical.replace("\n## 正文\n", `${rows.join("\n")}\n\n## 正文\n`).trimEnd() + "\n\n" +
    [...markers, marker("20"), marker("20a"), marker("99999999999999999"), marker("2", "criteria"), marker("3"), marker("3")].join("\n") + "\n";
}

test("archive pointer ownership handles ranges and misses without scanning the tables per pointer", () => {
  const parsed = parseLedger(missingArchiveLedger(96));
  let scans = 0;
  for (const table of ["open", "closed"] as const) {
    parsed.rows[table] = new Proxy(parsed.rows[table], {
      get(rows, key, receiver) {
        if (key === "find") scans++;
        return Reflect.get(rows, key, receiver);
      },
    });
  }
  const report = checkLedgerWithIndex(parsed, "ledger.md", { archive: { name: "ledger.archive.md", missing: true } });
  const missing = report.warnings.filter(({ file }) => file === "ledger.archive.md");
  expect(missing.map(({ ids }) => ids)).toEqual([[...Array.from({ length: 96 }, (_, n) => String(21 + n)), "20"]]);
  const w278 = report.warnings.filter(({ code }) => code === "W278");
  expect(w278.filter(({ file }) => file === undefined).map(({ id }) => id)).toEqual(["20a", "99999999999999999", "2", "3"]);
  expect(scans).toBeLessThan(16);
});

test.skipIf(!hasBase)("a missing archive is one W278 and every other W278 reads as before", () => {
  const dir = tempDir("issuemd-check-missing-group-");
  const path = join(dir, "ledger.md");
  writeFileSync(path, missingArchiveLedger(96));
  const args = ["check", path];
  const candidate = built("bin/issuemd.js");
  const baseBin = join(BASE.pathname, "bin", "issuemd.js");
  const text = cli(candidate, args);
  expect(text.stdout).toContain("97 archive pointer(s)/marker(s)");
  expect(text.stdout).toContain("… (1 more, use --json for all)");
  // The recovery recipe and the counts differ (round 27: one cause, one
  // warning); the text, order and individual W278 facts still match the frozen reader.
  const advice = (value: string) => legacyLedgerArgument(value, path).replace(/restore it \(for example from git\); (?:if this ledger was copied or renamed, copy |if this ledger was copied or renamed and you have the original companion, preview it with |archive adoption requires a platform)[^;\n]+; if it cannot be found, record the loss with issuemd sync (?:FILE|'[^']+') --archive-lost --dry-run/gu, "<ARCHIVE-RECOVERY>");
  const baseText = cli(baseBin, args);
  const counted = (value: string) => advice(value).replace("W278 x101", "W278 x5").replace("101 warnings · strict 101", "5 warnings · strict 5")
    .replace("marker(s) lead into", "marker(s) (#20–116) lead into");
  expect({ ...text, stdout: advice(text.stdout) }).toEqual({ ...baseText, stdout: counted(baseText.stdout) });
  const currentJson = cli(candidate, [...args, "--json"]);
  const baseJson = cli(baseBin, [...args, "--json"]);
  const { diagnostics, errors, warnings } = JSON.parse(currentJson.stdout);
  const { diagnostics: _new, ...current } = JSON.parse(legacyReadJson(currentJson.stdout));
  const { diagnostics: _legacy, ...previous } = JSON.parse(baseJson.stdout);
  expect(diagnostics).toEqual({ errors, warnings });
  const individual = (list: { message: string }[]) => list.filter(({ message }) => !message.includes("which is missing;"));
  expect(current.warnings).toHaveLength(5);
  expect(previous.warnings).toHaveLength(101);
  expect(individual(current.warnings)).toEqual(individual(previous.warnings));
  const rest = ({ warnings: _warnings, strict: _strict, ...others }: Record<string, unknown>) => JSON.stringify(others);
  expect({ ...currentJson, stdout: advice(rest(current)) }).toEqual({ ...baseJson, stdout: advice(rest(previous)) });
});
