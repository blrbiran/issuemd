import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ledgerDocument } from "./ledger-document.js";
import { inspectLedger, issueReadDiagnostics } from "./ledger-read-use-cases.js";
import { closeNotePointerLabel } from "./close-notes.js";

const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");

test("stdin inspection runs static validation without inspecting sidecars or paths", () => {
  const document = ledgerDocument(Buffer.from(canonical));
  const inspection = inspectLedger(document, "-", {
    readArchive: () => { throw new Error("stdin has no archive"); },
    bodySizeAdvice: () => { throw new Error("stdin has no writable path"); },
  });
  expect(inspection.report.ok).toBe(true);
  expect(inspection.archive).toBeUndefined();
  expect(inspection.siblings).toBeUndefined();
});

test("issue diagnostics resolve the archive only for a selected moved note", () => {
  const head = canonical.slice(0, canonical.indexOf("## 附录"));
  const ledger = ledgerDocument(Buffer.from(`${head}## 附录\n\n${closeNotePointerLabel("1", 1)}\n<!-- issuemd:archived kind=close-note key=1.1 sha256=0123456789abcdef -->\n`)).parsed();
  let reads = 0;
  const read = () => { reads++; return undefined; };
  expect(issueReadDiagnostics(ledger, "-", read, "2").warnings.some(({ code }) => code === "W278")).toBe(false);
  expect(reads).toBe(0);
  expect(issueReadDiagnostics(ledger, "-", read, "1").warnings.some(({ code }) => code === "W278")).toBe(true);
  expect(reads).toBe(1);
});
