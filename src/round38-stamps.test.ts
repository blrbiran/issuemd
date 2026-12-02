import { expect, test } from "bun:test";
import { isSeqStampComment, maxStampSeq, parseStamp, stampLine, stripSeqStamp } from "./round-stamps.js";

// Round 38 round-order stamps (spec §4.1, §8 R4/R5, §9).
// A stamp is ` <!-- issuemd:seq N YYYY-MM-DD -->` at the end of a label line.

const STAMP = "<!-- issuemd:seq 7 2026-12-02 -->";

test("parseStamp reads only a trailing stamp in the exact grammar", () => {
  expect(parseStamp(`**复测记录** ${STAMP}`)).toEqual({ seq: 7, date: "2026-12-02" });
  expect(parseStamp(`**复测记录**：结论一句 <!-- issuemd:seq 12 2026-01-31 -->`)).toEqual({ seq: 12, date: "2026-01-31" });
  expect(parseStamp("**a** <!-- issuemd:seq 0 2026-12-02 -->")).toBeUndefined();
  expect(parseStamp("**a** <!-- issuemd:seq 07 2026-12-02 -->")).toBeUndefined();
  expect(parseStamp("**a** <!-- issuemd:seq x 2026-12-02 -->")).toBeUndefined();
  expect(parseStamp("**a**<!-- issuemd:seq 7 2026-12-02 -->")).toBeUndefined();
  expect(parseStamp("**a** <!--issuemd:seq 7 2026-12-02 -->")).toBeUndefined();
  expect(parseStamp("**a** <!-- issuemd:seq 7 2026-12-2 -->")).toBeUndefined();
  expect(parseStamp(`**a** ${STAMP} tail`)).toBeUndefined();
  expect(parseStamp(`**a** ${STAMP} `)).toBeUndefined();
  expect(parseStamp("**a**")).toBeUndefined();
});

test("stripSeqStamp removes a trailing stamp and its single leading space only", () => {
  expect(stripSeqStamp(`**复测记录** ${STAMP}`)).toBe("**复测记录**");
  expect(stripSeqStamp(`**a**：x  ${STAMP}`)).toBe("**a**：x ");
  expect(stripSeqStamp(`**a** ${STAMP} tail`)).toBe(`**a** ${STAMP} tail`);
  expect(stripSeqStamp("**a** <!-- issuemd:seq 0 2026-12-02 -->")).toBe("**a** <!-- issuemd:seq 0 2026-12-02 -->");
  expect(stripSeqStamp("plain")).toBe("plain");
});

test("stampLine appends a stamp that strips back to the original line", () => {
  const stamp = { seq: 3, date: "2026-12-02" };
  for (const line of ["**复测记录（2026-12-02）**", "**结论**：通过", "**a** `code` 尾", "**a** <!-- note --> 尾", "**a** \\`x"]) {
    const stamped = stampLine(line, stamp);
    expect(stamped).toBe(`${line} <!-- issuemd:seq 3 2026-12-02 -->`);
    expect(parseStamp(stamped!)).toEqual(stamp);
    expect(stripSeqStamp(stamped!)).toBe(line);
  }
});

test("stampLine refuses unsafe lines (R5) and already-stamped lines", () => {
  const stamp = { seq: 3, date: "2026-12-02" };
  expect(stampLine("**a** <!-- x", stamp)).toBeUndefined();
  expect(stampLine("**a** `x", stamp)).toBeUndefined();
  expect(stampLine("**a** ``x` y", stamp)).toBeUndefined();
  expect(stampLine("**a**  ", stamp)).toBeUndefined();
  expect(stampLine("**a**\\", stamp)).toBeUndefined();
  expect(stampLine(`**a** ${STAMP}`, stamp)).toBeUndefined();
});

test("isSeqStampComment matches only the seq stamp comment", () => {
  expect(isSeqStampComment(STAMP)).toBe(true);
  expect(isSeqStampComment("<!-- issuemd:seq 0 2026-12-02 -->")).toBe(false);
  expect(isSeqStampComment("<!-- issuemd:archived #3 body 0123456789abcdef -->")).toBe(false);
  expect(isSeqStampComment("<!-- issuemd:kept-body v3 -->")).toBe(false);
  expect(isSeqStampComment(`x ${STAMP}`)).toBe(false);
});

test("maxStampSeq ignores stamps inside fences and HTML comments", () => {
  const lines = [
    "### Issue 1: t",
    "",
    "**一** <!-- issuemd:seq 2 2026-12-01 -->",
    "",
    "```",
    "**引用** <!-- issuemd:seq 90 2026-12-02 -->",
    "```",
    "",
    "<!--",
    "**注释** <!-- issuemd:seq 80 2026-12-02 -->",
    "-->",
    "",
    "<!-- open",
    "still inside",
    "-->",
    "x <!-- foo **b** <!-- issuemd:seq 70 2026-12-02 -->",
    "",
    "**二** <!-- issuemd:seq 5 2026-12-02 -->",
  ];
  expect(maxStampSeq(lines)).toBe(5);
  expect(maxStampSeq(["plain", "**a**"])).toBe(0);
  expect(maxStampSeq([])).toBe(0);
});
