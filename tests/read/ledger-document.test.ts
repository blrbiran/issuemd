import { expect, test } from "bun:test";
import { __setTestHook } from "../../src/io.js";
import { ledgerDocument, snapshotOf } from "../../src/ledger-document.js";
import { bodyBlocks, sectionOwners } from "../../src/ledger.js";
import { findRow } from "../../src/ledger-read.js";
import { scanFences } from "../../src/scan.js";
import { canonicalLedger } from "../ledger-fixtures.js";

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

test("arbitrary Markdown sections retain source lines without parsing a ledger", () => {
  const prior = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const stages: string[] = [];
  const hook = __setTestHook((stage) => stages.push(stage));
  try {
    const document = ledgerDocument(Buffer.from("﻿# Notes\r\n## First\r\ntext\n```md\r\n## hidden\n```\r\n## Last\r\nkept\r"));
    expect(typeof document.sections).toBe("function");
    const sections = document.sections().filter((section) => section.level === 2);
    expect(sections.map(({ title, line_start, line_end }) => [title, line_start, line_end])).toEqual([
      ["First", 2, 6], ["Last", 7, 8],
    ]);
    expect(document.sectionText(sections[0]!)).toBe("## First\ntext\n```md\n## hidden\n```");
    expect(document.sectionText(sections[1]!)).toBe("## Last\nkept\r");
    expect(stages).not.toContain("parse-ledger");
    expect(ledgerDocument(Buffer.from("﻿")).sections()).toEqual([]);
  } finally {
    __setTestHook(hook);
    if (prior === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = prior;
  }
});

test("document indexes defer parsing and share body facts only within a snapshot", () => {
  const prior = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const stages: string[] = [];
  __setTestHook((stage) => stages.push(stage));
  try {
    const source = canonicalLedger();
    const first = ledgerDocument(Buffer.from(source));
    const second = ledgerDocument(Buffer.from(source.replace("### Issue 2: 侧栏宽度不可调", "### Issue 2: 新标题")));
    expect(stages).toEqual([]);
    expect(typeof first.index).toBe("function");
    const index = first.index();
    expect(first.index()).toBe(index);
    expect(stages).toEqual([]);
    const blocks = index.bodyBlocks();
    expect(index.bodyBlocks()).toBe(blocks);
    expect(blocks[0]?.title).toBe("侧栏宽度不可调");
    const parsed = first.parsed();
    expect(first.parsed()).toBe(parsed);
    expect(parsed.lines[0]).toBe("# Demo Issue 台账");
    expect(stages.filter((stage) => stage === "parse-ledger")).toHaveLength(1);
    expect(ledgerDocument(first.raw).parsed()).not.toBe(parsed);
    expect(second.index().bodyBlocks()[0]?.title).toBe("新标题");
  } finally {
    __setTestHook(undefined);
    if (prior === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = prior;
  }
});

test("indexed row lookups preserve table and span order on overlapping input", () => {
  const source = canonicalLedger().replace(
    "| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |",
    "| 7–9007199254740991 | 撤回 | | 第一段 | 旧记录 |\n" +
    "| 8 | 已修 | | 迟来的精确行 | 旧记录 |\n" +
    "| 9–10 | 撤回 | | 重叠段 | 旧记录 |",
  );
  const doc = ledgerDocument(Buffer.from(source));
  expect(typeof doc.index).toBe("function");
  const index = doc.index();
  for (const id of ["7–9007199254740991", "8", "008", "9–10", "10", "9007199254740991", "2", "2a", "0002", "n/a"]) {
    expect(index.findRow(id)).toEqual(findRow(doc.parsed(), id));
  }
  expect(index.findRow("8")?.row.summary).toBe("第一段");
  expect(index.findRow("008")?.id).toBe("8");
  expect(index.findRow("9–10")?.row.summary).toBe("重叠段");
});

test("indexed rows find disjoint ranges by numeric coverage without expanding them", () => {
  const source = canonicalLedger().replace(
    "| 7–20 | 撤回 | | 无记录 | 早期关闭，编号已退休 |",
    "| 31 | 已修 | | 先到的精确行 | 旧记录 |\n" +
    "| 30–9007199254740991 | 撤回 | | 大区间 | 旧记录 |\n" +
    "| 7–20 | 撤回 | | 小区间 | 旧记录 |\n" +
    "| 8 | 已修 | | 迟来的精确行 | 旧记录 |\n" +
    "| 25a | 已修 | | 后缀 | 旧记录 |",
  );
  const doc = ledgerDocument(Buffer.from(source));
  expect(typeof doc.index).toBe("function");
  const index = doc.index();
  for (const id of ["2", "8", "007", "7–20", "20", "21", "25a", "25", "30", "31", "9007199254740991"]) {
    expect(index.findRow(id)).toEqual(findRow(doc.parsed(), id));
  }
  expect(index.findRow("8")?.row.summary).toBe("小区间");
  expect(index.findRow("31")?.row.summary).toBe("先到的精确行");
  expect(index.findRow("9007199254740991")?.row.summary).toBe("大区间");
  expect(index.findRow("25a")?.row.summary).toBe("后缀");
});

test("indexed body boundaries keep the heading scanner's visibility rules across encodings", () => {
  const source = canonicalLedger().replace("### Issue 3: 导出 CSV 丢空行", [
    "<!--", "### Issue 88: comment", "-->",
    "```", "### Issue 89: fenced", "```", "    ### Issue 90: indented",
    "### Issue 3: 导出 CSV 丢空行",
  ].join("\n")) + "\n```\n### Issue 91: unclosed fence\n";
  // The same range can inherit a document fence or start a fresh local scan.
  expect(scanFences(["```", "text"], false).fenced[1]).toBe(true);
  expect(scanFences(["text"], true).fenced[0]).toBe(false);
  for (const prefix of ["", "﻿", "﻿﻿"]) {
    const doc = ledgerDocument(Buffer.from(prefix + source.replaceAll("\n", "\r\n")));
    expect(typeof doc.index).toBe("function");
    expect(doc.index().bodyBlocks()).toEqual(bodyBlocks(doc.parsed()));
    expect(doc.index().bodyBlocks().map(({ id }) => id.start)).toEqual([2, 88, 3, 4]);
  }
});

test("body-local scans are reused for exactly the original requested extent", () => {
  const index = ledgerDocument(Buffer.from("**标签**\n```\n**假标签**\n```\n")).index();
  expect(typeof index.localBody).toBe("function");
  const body = index.localBody(1, 4);
  expect(index.localBody(1, 4)).toBe(body);
  expect(body.fences.fenced).toEqual([false, true, true, true]);
  expect(index.localBody(2, 3).fences.unclosed?.line).toBe(1);
  expect(index.localBody(3, 3).fences.fenced).toEqual([false]);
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
