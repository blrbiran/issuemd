import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { archivePruneFacts, archiveInventory, parseLedger } from "../../src/ledger.js";
import { serializeKeptBodyV3 } from "../../src/ledger-edit.js";

test("overlapping closed ranges retain bounded archive-owner facts", () => {
  const size = 600;
  const template = readFileSync(new URL("../../TEMPLATE.md", import.meta.url), "utf8");
  const closedTable = "|---|---|---|---|---|\n\n## 正文";
  const rows = Array.from({ length: size }, (_, index) =>
    `| 1000–${999 + size} | 已修 | P2 | Duplicate range ${index} | retained |`);
  const bodies = Array.from({ length: size }, (_, index) =>
    serializeKeptBodyV3(String(1000 + index), `Kept body ${index}`, ["**Acceptance criteria**: retained"]).join("\n"));
  const text = template.replace(closedTable, `|---|---|---|---|---|\n${rows.join("\n")}\n\n## 正文`)
    .replace("## 附录\n", `## 附录\n\n${bodies.join("\n\n")}\n`);
  const ledger = parseLedger(text);
  const facts = archivePruneFacts(ledger, archiveInventory(ledger));
  expect(facts.owners.size).toBe(size);
  for (let id = 1000; id < 1000 + size; id++) {
    const owner = facts.owners.get(String(id));
    expect(owner?.count).toBe(size);
    expect(owner?.sole).toBeUndefined();
    expect(owner?.conflictLines.length).toBeLessThanOrEqual(3);
  }
});
