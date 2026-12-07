import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "./cli.js";
import { __setTestHook } from "./io.js";
import { round42Fixtures } from "../tests/round42-fixtures.js";
import { ledgerDocument } from "./ledger-document.js";
import { inspectLedger, issueReadDiagnostics } from "./ledger-read-use-cases.js";
import { closeNotePointerLabel, closeNotePointerLine, serializeCloseNote } from "./close-notes.js";
import { ARCHIVE_HEADER, parseArchive, payloadSha, serializeArchiveFrame } from "./archive-file.js";
import { archiveBodyResolver } from "./archive-body.js";
import { viewIssue } from "./ledger-read.js";

const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
const { fixture } = round42Fixtures("read-index");

test("body-heavy CLI reads parse once and reserve full fence scans for actual fence inputs", async () => {
  const rows = Array.from({ length: 550 }, (_, index) => `| ${index + 100} | 未决 | P2 | 主题 ${index} |`).join("\n");
  const bodies = Array.from({ length: 550 }, (_, index) =>
    `### Issue ${index + 100}: 主题 ${index}\n\n**现象**：正文。\n\n**验收判据**\n\n1. 保留结果。\n`,
  ).join("\n");
  const path = fixture(canonical.replace("\n\n## 已关闭", `\n${rows}\n\n## 已关闭`).replace("\n## 附录", `\n${bodies}\n## 附录`));
  const prior = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const stages: string[] = [];
  __setTestHook((stage) => stages.push(stage));
  try {
    for (const args of [["list", path, "--with-body", "--json"], ["show", path, "649", "--json"], ["counts", path, "--json"]]) {
      stages.length = 0;
      const result = await run(args);
      expect(result.code).toBe(0);
      const value = JSON.parse(result.stdout);
      expect(value.diagnostics.errors).toEqual([]);
      if (args[0] === "list") {
        expect(value.issues.at(-1).criteriaItems).toEqual(["保留结果。"]);
        expect(stages).not.toContain("indexed-body-scan");
      }
      if (args[0] === "show") expect(value.id).toBe("649");
      if (args[0] === "counts") expect(value.counts.open).toBe(553);
      expect(stages.filter((stage) => stage === "parse-ledger")).toHaveLength(1);
      const requests = stages.filter((stage) => stage === "fence-scan-request").length;
      const fullScans = stages.filter((stage) => stage === "scan-fences").length;
      expect(requests).toBeGreaterThan(fullScans);
      expect(fullScans).toBeLessThanOrEqual(100);
      expect(stages.filter((stage) => stage === "ends-in-fence").length).toBeLessThanOrEqual(100);
    }
  } finally {
    __setTestHook(undefined);
    if (prior === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = prior;
  }
});

test("list and show share the selected fenced body without retaining unselected bodies", async () => {
  const path = fixture(canonical.replace("**现象**：侧栏固定 240px，无法拖拽。", "**现象**：侧栏固定。\n\n```text\n**假标签**：示例。\n```"));
  const prior = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const stages: string[] = [];
  __setTestHook((stage) => stages.push(stage));
  try {
    async function measure(args: string[]) {
      stages.length = 0;
      const result = await run(args);
      expect(result.code).toBe(0);
      return {
        output: JSON.parse(result.stdout),
        scans: stages.filter((stage) => stage === "scan-fences").length,
        indexed: stages.filter((stage) => stage === "indexed-body-scan").length,
      };
    }
    const counts = await measure(["counts", path, "--json"]);
    expect(counts.scans).toBeGreaterThan(0);
    // A fence below every preamble marker cannot require scanning that body
    // when reading high-water, skipped, expunged or limits markers.
    expect(counts.scans).toBeLessThanOrEqual(15);
    const shown = await measure(["show", path, "2", "--json"]);
    expect(shown.indexed).toBe(1);
    // Round 61: the criteria diagnostic view is memoized on the body lines in
    // body-scope, so rendering reuses checkBodies' pass instead of rescanning.
    expect(shown.scans).toBe(counts.scans);
    expect(shown.output.labels).not.toHaveProperty("假标签");
    const listed = await measure(["list", path, "--with-body", "--json", "--status", "未决"]);
    expect(listed.indexed).toBe(1);
    expect(listed.scans).toBe(counts.scans);
    expect(listed.output.issues.map(({ id }: { id: string }) => id)).toEqual(["2"]);
    const closed = await measure(["list", path, "--with-body", "--closed", "--json"]);
    expect(closed.indexed).toBe(0);
    // Closed-only listing still inspects the separate kept-archive view. Round
    // 60's shared body mask removes one whole-ledger re-scan, so the exact
    // count is now one lower; the upper bound keeps this a regression gate.
    expect(closed.scans).toBeLessThanOrEqual(counts.scans + 1);
  } finally {
    __setTestHook(undefined);
    if (prior === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = prior;
  }
});

test("archive close notes do not persist in the local facts of a reused document", () => {
  const date = "2026-12-01";
  const payload = serializeCloseNote("1", date, 1, ["archived original"]);
  const correction = serializeCloseNote("1", date, 2, ["local correction"], "1.1");
  const marker = closeNotePointerLine("1.1", payloadSha(payload).slice(0, 16));
  const head = canonical.slice(0, canonical.indexOf("## 附录"));
  const document = ledgerDocument(Buffer.from([head + "## 附录", "", closeNotePointerLabel("1", 1), marker, "", ...correction, ""].join("\n")));
  const ledger = document.parsed();
  const archive = (lines: string[]) => archiveBodyResolver(ledger, () => ({
    parsed: parseArchive(Buffer.from([
      ...ARCHIVE_HEADER("x.md"), "", ...serializeArchiveFrame({ kind: "close-note", key: "1.1", date, payload: lines }), "",
    ].join("\n"))),
  }));
  expect(typeof document.index().closeNotes).toBe("function");
  const index = document.index();
  const first = viewIssue(ledger, "1", archive(payload), index);
  expect(first?.closeNotes.map(({ text }) => text)).toEqual(["archived original", "local correction"]);
  expect(first?.closeNotes[1]?.supersedes).toBe("1.1");
  const second = viewIssue(ledger, "1", archive(serializeCloseNote("1", date, 1, ["other archive"])), index);
  expect(second?.closeNotes.map(({ text }) => text)).toEqual(["local correction"]);
  expect(second?.closeNotesComplete).toBe(false);
  const local = viewIssue(ledger, "1", undefined, index);
  expect(local?.closeNotes.map(({ text }) => text)).toEqual(["local correction"]);
  expect(local?.closeNotesComplete).toBe(false);
});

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
  const document = ledgerDocument(Buffer.from(`${head}## 附录\n\n${closeNotePointerLabel("1", 1)}\n<!-- issuemd:archived kind=close-note key=1.1 sha256=0123456789abcdef -->\n`));
  let reads = 0;
  const read = () => { reads++; return undefined; };
  expect(issueReadDiagnostics(document, "-", read, "2").warnings.some(({ code }) => code === "W278")).toBe(false);
  expect(reads).toBe(0);
  expect(issueReadDiagnostics(document, "-", read, "1").warnings.some(({ code }) => code === "W278")).toBe(true);
  expect(reads).toBe(1);
});
