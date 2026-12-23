// The diagnostic contract of `check`: its scopes agree, and one missing
// companion is one diagnostic. The generator is seeded: the same 240 damaged
// ledgers every run. Between them they reach table-shape errors, count
// suffixes, stray rows/tables, unclosed fences and comments, criteria notes
// and the high-water markers. The CLI bytes are pinned by the golden corpus.
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkLedgerWithIndex } from "../../src/ledger-check.js";
import { parseLedger } from "../../src/ledger.js";
import { built } from "../built.js";
import { canonical, tempDir } from "../kit.js";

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

describe("check scopes", () => {
  test("the errors scope and the per-id criteria scope agree", () => {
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

test("a missing archive is one W278 and every other W278 stays individual", () => {
  const dir = tempDir("issuemd-check-missing-group-");
  const path = join(dir, "ledger.md");
  writeFileSync(path, missingArchiveLedger(96));
  const candidate = built("bin/issuemd.js");
  const text = cli(candidate, ["check", path]);
  expect(text.stdout).toContain("97 archive pointer(s)/marker(s)");
  expect(text.stdout).toContain("… (1 more, use --json for all)");
  expect(text.stdout).toContain("W278 x5");
  const report = JSON.parse(cli(candidate, ["check", path, "--json"]).stdout);
  expect(report).not.toHaveProperty("errors");
  expect(report).not.toHaveProperty("warnings");
  const w278 = report.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W278");
  expect(w278).toHaveLength(5);
  expect(w278.filter(({ message }: { message: string }) => message.includes("which is missing;"))).toHaveLength(1);
});
