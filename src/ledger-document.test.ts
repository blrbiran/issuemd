import { expect, test } from "bun:test";
import { ledgerDocument, snapshotOf } from "./ledger-document.js";
import { sectionOwners } from "./ledger.js";
import { canonicalLedger } from "../tests/round42-fixtures.js";

// Invalid UTF-8 has the same decoded text as a real U+FFFD, but a different
// byte snapshot. A second BOM and CRLF must survive in the original view.
test("ledger read and write views retain their distinct representations", () => {
  const raw = Buffer.concat([Buffer.from("﻿﻿# example\r\n"), Buffer.from([0xff, 10])]);
  const doc = ledgerDocument(raw);
  expect(doc.raw).toEqual(raw);
  expect(doc.src).toBe("﻿﻿# example\r\n�\n");
  expect(doc.writeDocument()).toEqual({ text: "﻿# example\n�\n", bom: true, eol: "\r\n", finalNewline: true });
  expect(doc.textSnapshot()).toBe(snapshotOf("﻿﻿# example\r\n�\n"));
  expect(doc.byteSnapshot()).toBe(snapshotOf(raw));
  expect(doc.textSnapshot()).not.toBe(doc.byteSnapshot());
});

test("read consumers share the parse of a captured document, not another document's parse", () => {
  const raw = Buffer.from("# ledger\n## 怎么用\n## 索引\n## 已关闭\n## 正文\n## 附录\n");
  const first = ledgerDocument(raw);
  const second = ledgerDocument(raw);
  expect(first.parsed().lines[0]).toBe("# ledger");
  expect(first.parsed()).toBe(first.parsed());
  expect(first.parsed()).not.toBe(second.parsed());
});

test("section ownership does not walk all preceding headings per lookup", () => {
  const source = canonicalLedger() + "\n" + Array.from({ length: 2048 }, (_, id) => `## Section ${id}\n\ntext\n`).join("\n");
  const ledger = ledgerDocument(Buffer.from(source)).parsed();
  let lineReads = 0;
  // Observe immutable heading coordinates without substituting parser values.
  for (const heading of ledger.sections) {
    const line = heading.line_start;
    Object.defineProperty(heading, "line_start", { get: () => { lineReads++; return line; } });
  }
  const owner = sectionOwners(ledger);
  lineReads = 0;
  const last = ledger.lines.length;
  expect(owner(last)?.title).toBe("Section 2047");
  expect(owner(last - 3)?.title).toBe("Section 2046");
  expect(owner(1)).toBeUndefined();
  expect(lineReads).toBeLessThan(64);
});
