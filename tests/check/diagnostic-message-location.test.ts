import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { checkLedger } from "../../src/ledger-check.js";

// A diagnostic carries its own line; the renderers print it (`L72 #2 W268:`,
// `warning: W268 L72:`). The message names other lines only. Before
// 2026-12-19 W268/W285/W261/W264/W281/W266/W271/W284 repeated their own line
// (`L72 #2 W268: L72: prose between …`).
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");

function ledgerWith(bodies: string[]): string {
  const rows = bodies.map((_, index) => `| ${index + 1} | 未决 | P2 | t${index + 1} |`).join("\n");
  const text = bodies.map((body, index) => `### Issue ${index + 1}: t${index + 1}\n\n${body}\n`).join("\n");
  return template
    .replace(/(\| # \| 状态 \| P \| 摘要 \|\n\|[-| ]+\|\n)/, `$1${rows}\n`)
    .replace(/## 正文\n/, `## 正文\n\n${text}`);
}

const bodies = [
  // W268: prose between criteria and a later list.
  "**验收判据**：\n\n1. 甲\n\n中间的说明。\n\n2. 乙",
  // W261 with a bare-label hint.
  "**现象**：x\n\n验收判据：\n\n1. 甲",
  // W281: numbered item continues under another label.
  "**验收判据**：\n\n1. 甲\n2. 乙\n\n**补充**：\n\n3. 丙",
  // W264: a supplement criteria block.
  "**验收判据**：\n\n1. 甲\n\n**补充判据**：\n\n- 乙",
  // W285: reopen's closing criteria differ.
  "**验收判据**：\n\n1. 甲\n\n**关闭时判据**：乙",
];

test("no diagnostic message repeats its own line", () => {
  const result = checkLedger(ledgerWith(bodies), "l.md");
  const all = [...result.errors, ...result.warnings];
  const codes = new Set(all.map(({ code }) => code));
  for (const code of ["W268", "W261", "W281", "W264"]) expect(codes.has(code)).toBe(true);
  for (const { code, line, message } of all) {
    if (line == null) continue;
    expect({ code, message, startsWithOwnLine: message.startsWith(`L${line}`) }).toEqual({ code, message, startsWithOwnLine: false });
    expect({ code, message, repeatsOwnLine: message.includes(`L${line}: `) || message.includes(` at L${line} `) })
      .toEqual({ code, message, repeatsOwnLine: false });
  }
});
