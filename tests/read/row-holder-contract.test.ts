// Round 72: lookups that made `check` quadratic in the ledger size are
// answered from one-time indexes. Each index must give findRow's answer.
import { expect, test } from "bun:test";
import { findRow } from "../../src/ledger-read.js";
import { rowHolder } from "../../src/row-holder.js";
import { parseLedger } from "../../src/ledger.js";
import { canonical } from "../kit.js";

let seed = 72;
const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 0x100000000);

function ledgerWithRows(): string {
  const open: string[] = [];
  const closed: string[] = [];
  let next = 1;
  for (let i = 0; i < 40; i++) {
    const roll = rand();
    const id = roll < 0.15 ? `${next}–${next + 1 + Math.floor(rand() * 5)}` : roll < 0.25 ? `${next}a` : roll < 0.3 ? `${next}, ${next + 2}` : `${next}`;
    next += 8;
    (rand() < 0.4 ? open : closed).push(id);
  }
  return canonical
    .replace(/\| 2 \| 未决[^\n]*\n\| 3 [^\n]*\n\| 4 [^\n]*\n/, open.map((id, n) => `| ${id} | 未决 | P1 | 题 ${n} |\n`).join(""))
    .replace(/\| 1 \| 已修[\s\S]*?(?=\n\n## 正文)/, closed.map((id, n) => `| ${id} | 已修 | | 关 ${n} | 证据 |`).join("\n"));
}

test("rowHolder answers exactly what findRow answers", () => {
  const probes = ["0", "1", "2", "03", "#3", "1a", "9007199254740993", "7–20", "1–3", "", "x", "2b"];
  let held = 0;
  for (let n = 0; n < 200; n++) {
    const ledger = parseLedger(n === 0 ? canonical : ledgerWithRows());
    const holder = rowHolder(ledger);
    const ids = [...probes, ...Array.from({ length: 60 }, (_, i) => String(i)), ...Array.from({ length: 30 }, (_, i) => `${i}a`)];
    for (const row of [...ledger.rows.open, ...ledger.rows.closed]) {
      for (const span of row.ids) ids.push(`${span.start}${span.suffix}`, `${span.start}–${span.end}`);
    }
    for (const id of ids) {
      const expected = findRow(ledger, id) !== undefined;
      expect({ id, held: holder(id) }).toEqual({ id, held: expected });
      if (expected) held++;
    }
  }
  expect(held).toBeGreaterThan(1000);
});
