import { describe, expect, test } from "bun:test";
import { parseLedger } from "../../src/ledger.js";
import { inventoryCloseNotes } from "../../src/close-notes.js";
import { serializeCloseNote } from "../zh.js";

const ledger = (lines: string[]) => parseLedger(["# Ledger", "## 索引", "## 已关闭", "## 正文", "## 附录", ...lines].join("\n"));
const frame = (id = "7", key = "7.1", count = 1, payload = ["reviewed"]) => [
  `### 关闭复核记录 #${id}（2026-11-30）`,
  `<!-- issuemd:close-note:v1 key=${key} lines=${count} -->`,
  "~~~", ...payload, "~~~", "<!-- issuemd:close-note:end -->",
];

describe("close note serialization", () => {
  test("writes an exact counted frame with a fence longer than payload fences", () => {
    expect(serializeCloseNote("7a", "2026-11-30", 2, ["first", "  ~~~~~ lang", "", "last"])).toEqual([
      "### 关闭复核记录 #7a（2026-11-30）",
      "<!-- issuemd:close-note:v1 key=7a.2 lines=4 -->",
      "~~~~~~", "first", "  ~~~~~ lang", "", "last", "~~~~~~", "<!-- issuemd:close-note:end -->",
    ]);
  });
  test("rejects invalid identifiers, dates, sequences and payloads", () => {
    for (const args of [
      ["0", "2026-11-30", 1, ["x"]], ["07", "2026-11-30", 1, ["x"]],
      ["7", "2026-02-30", 1, ["x"]], ["7", "2026-11-30", 0, ["x"]],
      ["7", "2026-11-30", 1, []], ["7", "2026-11-30", 1, [""]],
      ["7", "2026-11-30", 1, ["x\ny"]], ["7", "2026-11-30", 1, ["x\ry"]],
    ] as [string, string, number, string[]][]) expect(() => serializeCloseNote(...args)).toThrow();
  });
});

describe("close note inventory", () => {
  test("returns raw frame bounds and preserves literal headings and markers in payload", () => {
    const payload = ["### 关闭复核记录 #8（2026-11-30）", "<!-- issuemd:close-note:v1 key=8.1 lines=1 -->", "text"];
    const result = inventoryCloseNotes(ledger(serializeCloseNote("7", "2026-11-30", 1, payload)));
    expect(result).toEqual({ notes: [{ id: "7", key: "7.1", date: "2026-11-30", line: 6, lines: payload, start: 6, end: 13 }], problems: [], reservedIds: ["7"], pointers: [], archived: [], unreadable: [], lost: [], uncertainEnds: [] });
  });
  test("reserves both owners and reports a mismatched key", () => {
    const result = inventoryCloseNotes(ledger(frame("7", "8.1")));
    expect(result.notes).toEqual([]);
    expect(result.reservedIds).toEqual(["7", "8"]);
    expect(result.problems.length).toBeGreaterThan(0);
  });
  test("rejects duplicate keys without hiding either owner", () => {
    const result = inventoryCloseNotes(ledger([...frame(), "", ...frame()]));
    expect(result.reservedIds).toEqual(["7"]);
    expect(result.problems.length).toBeGreaterThan(0);
  });
  test("does not expose a key also claimed by a hidden note", () => {
    const result = inventoryCloseNotes(ledger([...frame(), "", "```", ...frame(), "```"]));
    expect(result.notes).toEqual([]);
    expect(result.problems.map((problem) => problem.line)).toContain(6);
  });
  test("reserves canonically identifiable owners from malformed signatures", () => {
    const result = inventoryCloseNotes(ledger([
      "### 关闭复核记录 #007（bad date）", "<!-- issuemd:close-note:v2 key=8a.1 key=9.2 -->",
    ]));
    expect(result.reservedIds).toEqual(["7", "8a", "9"]);
    expect(result.problems.map((problem) => problem.id)).toEqual(["7", "8a", "9"]);
  });
  test("ignores inline prose quoting a close note marker", () => {
    expect(inventoryCloseNotes(ledger(["Use `<!-- issuemd:close-note:end -->` to end the frame."])).problems).toEqual([]);
  });
  test("reports malformed and truncated frames rather than inventing bounds", () => {
    for (const lines of [frame("7", "7.1", 3), frame().slice(0, -1), [...frame().slice(0, 2), "~~~", "reviewed", "~~~~", "<!-- issuemd:close-note:end -->"], frame("7", "7.0")]) {
      const result = inventoryCloseNotes(ledger(lines));
      expect(result.notes).toEqual([]);
      expect(result.reservedIds).toContain("7");
      expect(result.problems.length).toBeGreaterThan(0);
    }
  });
  test("detects recognizable hidden records in fences, comments and raw HTML", () => {
    for (const [before, after] of [["```", "```"], ["<!--", "-->"], ["<pre>", "</pre>"]]) {
      const result = inventoryCloseNotes(ledger([before!, ...frame(), after!]));
      expect(result.notes).toEqual([]);
      expect(result.reservedIds).toContain("7");
      expect(result.problems.length).toBeGreaterThan(0);
    }
  });
  test("does not skip a visible note claimed by a hidden frame's count", () => {
    const visible = frame("8", "8.1");
    const result = inventoryCloseNotes(ledger([
      "```", `### 关闭复核记录 #7（2026-11-30）`,
      `<!-- issuemd:close-note:v1 key=7.1 lines=${visible.length + 1} -->`,
      "~~~~", "```", ...visible, "~~~~", "<!-- issuemd:close-note:end -->",
    ]));
    expect(result.notes.map((note) => note.key)).toEqual(["8.1"]);
    expect(result.reservedIds).toEqual(["7", "8"]);
    expect(result.problems.map((problem) => problem.id)).toContain("7");
  });
  test("requires a visible v3 tail before ignoring signatures across an H3", () => {
    const visible = frame("8", "8.1");
    const result = inventoryCloseNotes(ledger([
      "### #1 archived（已关闭，正文保留）", "<!-- issuemd:kept-body:v3 -->", "<!-- issuemd:kept-body:start -->",
      `<!-- issuemd:kept-body:lines:${visible.length + 1} -->`, ...visible,
      "<!--", "", "<!-- issuemd:kept-body:end -->",
    ]));
    expect(result.reservedIds).toEqual(["8"]);
    expect(result.problems.map((problem) => problem.id)).toContain("8");
  });
  test("diagnoses notes throughout a v3 claimed range when its tail is hidden", () => {
    const claimed = ["### Ordinary heading", ...frame("8", "8.1"), "<!--"];
    const result = inventoryCloseNotes(ledger([
      "### #1 archived（已关闭，正文保留）", "<!-- issuemd:kept-body:v3 -->", "<!-- issuemd:kept-body:start -->",
      `<!-- issuemd:kept-body:lines:${claimed.length} -->`, ...claimed, "", "<!-- issuemd:kept-body:end -->",
      ...frame("9", "9.1"),
    ]));
    expect(result.notes.map((note) => note.key)).toEqual(["9.1"]);
    expect(result.reservedIds).toEqual(["8", "9"]);
    expect(result.problems).toEqual([expect.objectContaining({ id: "8", line: 11, message: expect.stringContaining("boundary") })]);
  });
  test("extracts key claims only from within the marker comment", () => {
    const result = inventoryCloseNotes(ledger([...frame(), "<!-- issuemd:close-note:end --> key=7.1 key=8.1"]));
    expect(result.notes.map((note) => note.key)).toEqual(["7.1"]);
    expect(result.reservedIds).toEqual(["7"]);
    expect(result.problems).toEqual([expect.objectContaining({ line: 12 })]);
  });
  test("protects note-shaped examples inside counted v3 payload", () => {
    const example = frame("8", "8.1");
    const archive = ["### #1 archived（已关闭，正文保留）", "<!-- issuemd:kept-body:v3 -->", "<!-- issuemd:kept-body:start -->", `<!-- issuemd:kept-body:lines:${example.length} -->`, ...example, "", "<!-- issuemd:kept-body:end -->"];
    const result = inventoryCloseNotes(ledger([...archive, ...frame()]));
    expect(result.notes.map((note) => note.key)).toEqual(["7.1"]);
    expect(result.reservedIds).toEqual(["7"]);
    expect(result.problems).toEqual([]);
  });
  test("reserves an owner when its orphan key has lost the sequence", () => {
    const result = inventoryCloseNotes(ledger(["<!-- issuemd:close-note:v1 key=8a lines=1 -->"]));
    expect(result.reservedIds).toEqual(["8a"]);
    expect(result.problems.map((problem) => problem.id)).toEqual(["8a"]);
  });
  test("does not let duplicate legacy end markers hide a close note signature", () => {
    const result = inventoryCloseNotes(ledger([
      "### #1 archived（已关闭，正文保留）", "old text", "<!-- issuemd:kept-body:end -->",
      "```", ...frame("8", "8.1"), "```", "<!-- issuemd:kept-body:end -->",
    ]));
    expect(result.notes).toEqual([]);
    expect(result.reservedIds).toEqual(["8"]);
    expect(result.problems.map((problem) => problem.id)).toContain("8");
  });
  test("reports an orphan end marker", () => {
    expect(inventoryCloseNotes(ledger(["<!-- issuemd:close-note:end -->"])).problems.length).toBeGreaterThan(0);
  });
  test("reports an adjacent note when a legacy archive has no provable end", () => {
    const result = inventoryCloseNotes(ledger(["### #1 archived（已关闭，正文保留）", "old text", ...frame()]));
    expect(result.notes).toEqual([]);
    expect(result.problems.length).toBeGreaterThan(0);
    expect(result.reservedIds).toContain("7");
  });
  test("finds notes adjacent to v2, v3, and legacy archives", () => {
    const example = ["archived text"];
    for (const archive of [
      ["### #1 archived（已关闭，正文保留）", "<!-- issuemd:kept-body:v2 -->", "<!-- issuemd:kept-body:start -->", ...example, "<!-- issuemd:kept-body:end -->"],
      ["### #1 archived（已关闭，正文保留）", "<!-- issuemd:kept-body:v3 -->", "<!-- issuemd:kept-body:start -->", `<!-- issuemd:kept-body:lines:${example.length} -->`, ...example, "", "<!-- issuemd:kept-body:end -->"],
      ["### #1 archived（已关闭，正文保留）", ...example, "<!-- issuemd:kept-body:end -->"],
    ]) {
      const result = inventoryCloseNotes(ledger([...archive, ...frame()]));
      expect(result.notes.map((note) => note.key)).toEqual(["7.1"]);
      expect(result.reservedIds).toEqual(["7"]);
      expect(result.problems).toEqual([]);
    }
  });
});
