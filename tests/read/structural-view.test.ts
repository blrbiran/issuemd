import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { inventoryCloseNotes } from "../../src/close-notes.js";
import { inventoryCriteriaItemsRecords } from "../../src/criteria-items-record.js";
import { tableRange } from "../../src/ledger-edit.js";
import {
  archiveFramingSnapshot, archiveInventory, archivePayloadSnapshot, parseLedger, structuralView,
} from "../../src/ledger.js";

/**
 * Round 63: a close proof that only reads the archive inventory or the
 * appendix frame records runs on `structuralView` of the same bytes instead of
 * a full parse. That substitution is only sound while both views answer these
 * queries identically, so the equivalence is a contract, not an assumption.
 *
 * The inputs include surfaces the writers care about: kept-body archives, a
 * close-note frame, a criteria-items record, a fenced appendix example, and
 * the two real ledgers on this machine.
 */
const fixtures = [
  new URL("../../fixtures/canonical-clean.md", import.meta.url),
  new URL("../../fixtures/cafe-shaped.md", import.meta.url),
  new URL("../../fixtures/orca-shaped.md", import.meta.url),
  new URL("../../fixtures/crlf-bom.md", import.meta.url),
];
const real = [
  "/Users/biran/code/skills/orca/issuemd_dogfooding/issue-20261124.md",
  "/Users/biran/code/skills/orca/issuemd/docs/handoff/handoff.md",
];
const synthetic = `# Ledger

## 索引

| # | 状态 | P | 摘要 |
|---|---|---|---|
| 1 | 未决 | P2 | one |
| 2 | 已修 | P2 | two |

## 已关闭

| # | 状态 | P | 摘要 | 判据 |
|---|---|---|---|---|
| 2 | 已修 | P2 | two | 保留 |

## 附录

<!-- issuemd:archived kind=body key=2 sha256=0123456789abcdef -->

### #2 two（已关闭，正文保留）
<!-- issuemd:kept-body:v3 -->
<!-- issuemd:kept-body:start -->
~~~
body of two
~~~
<!-- issuemd:kept-body:end -->

### 关闭判据记录 #2（2026-12-01）
<!-- issuemd:criteria-items:v1 id=2 cell=deadbeefdeadbeef lines=1 -->
~~~
1. keep
~~~

### 关闭复核记录 #2（2026-12-01）
<!-- issuemd:close-note:v1 id=2 seq=1 date=2026-12-01 lines=1 -->
~~~
reviewed
~~~

\`\`\`
### 关闭复核记录 #9（2026-12-01）
<!-- issuemd:close-note:v1 id=9 seq=1 date=2026-12-01 lines=1 -->
~~~
quoted example
~~~
\`\`\`
`;

function views(text: string) {
  const full = parseLedger(text);
  const structural = structuralView(full.lines, full.finalNewline);
  return { full, structural };
}

function archiveFacts(ledger: ReturnType<typeof parseLedger>) {
  const inventory = archiveInventory(ledger);
  return JSON.stringify({
    appendices: inventory.appendices,
    archives: inventory.archives.map(({ id, section }) => [id, section.line_start, section.line_end]),
    hidden: inventory.hiddenArchives,
    masks: [inventory.masks.fenced, inventory.masks.rawHtml, inventory.masks.comments],
    payload: archivePayloadSnapshot(ledger),
    framing: archiveFramingSnapshot(ledger),
  });
}

function frameFacts(ledger: ReturnType<typeof parseLedger>) {
  const notes = inventoryCloseNotes(ledger);
  const records = inventoryCriteriaItemsRecords(ledger);
  return JSON.stringify({
    notes: notes.notes.map(({ key, start, end }) => [key, start, end]),
    pointers: notes.pointers,
    lost: notes.lost,
    problems: notes.problems,
    records: records.records.map(({ id, start, end, cell, items }) => [id, start, end, cell, items]),
    recordProblems: records.problems,
  });
}

for (const [name, text] of [
  ["synthetic", synthetic],
  ...fixtures.map((url) => [url.pathname, readFileSync(url, "utf8")] as const),
  ...real.filter((path) => { try { readFileSync(path); return true; } catch { return false; } })
    .map((path) => [path, readFileSync(path, "utf8")] as const),
]) {
  test(`structuralView answers the archive and frame queries identically: ${name}`, () => {
    const { full, structural } = views(text);
    expect(structural.lines).toEqual(full.lines);
    expect(structural.finalNewline).toBe(full.finalNewline);
    expect(archiveFacts(structural)).toBe(archiveFacts(full));
    expect(frameFacts(structural)).toBe(frameFacts(full));
  });
}

test("both views read all blocks of the first table section and edits locate only its first block", () => {
  const canonical = readFileSync(fixtures[0]!, "utf8");
  const text = canonical.replace("## 已关闭", `| 81 | 未决 | P2 | 二块 |
| bad | 未决 | P2 | 坏编号 |

## 索引

| 82 | 未决 | P2 | 重复节 |

## 已关闭`);
  const { full, structural } = views(text);
  const extraLine = text.split("\n").findIndex((line) => line.startsWith("| 81")) + 1;
  expect(full.rows.open).toEqual(structural.rows.open);
  expect(full.rows.open.map((row) => row.ids[0]?.start)).toContain(81);
  expect(full.rows.open.map((row) => row.ids[0]?.start)).not.toContain(82);
  expect(tableRange(full, "open")).toEqual(tableRange(structural, "open"));
  expect(tableRange(full, "open")?.end).toBeLessThan(extraLine);
  expect(full.errors.findIndex(({ code }) => code === "E122")).toBeLessThan(
    full.errors.findIndex(({ message }) => message === "索引 must contain one table"),
  );
  expect(structural.errors.map(({ code }) => code)).toContain("E109");
});