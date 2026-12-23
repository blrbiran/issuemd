import { expect, test } from "bun:test";
import { run } from "../../src/cli.js";
import { archiveMasks, htmlBlockLines, limitsRecords, parseLedger, preambleEnd, renderHiddenStructure } from "../../src/ledger.js";
import { bodyVisibility, closesFence, commentEnd, FenceTracker, fenceOpener, multilineInlineCodeRanges, plainBodyFences, scanComments, withoutComments } from "../../src/scan.js";
import { canonical, makeFixture, tempDir } from "../kit.js";

// Round 18 (docs/superpowers/specs/2026-12-21-comment-lexer-design.md): where
// an HTML comment opens and closes is decided in one place.

test("a comment ends at the first --> from two past its opener: <!--> and <!---> are complete", () => {
  expect(commentEnd("<!-->", 0)).toBe(5);
  expect(commentEnd("<!--->", 0)).toBe(6);
  expect(commentEnd("<!---->", 0)).toBe(7);
  expect(commentEnd("a <!-- b --> c", 2)).toBe(12);
  expect(commentEnd("<!-- open", 0)).toBe(-1);
});

test("scanComments: spans, the state at the end of the line, and a reopen after a continued close", () => {
  const spans = (text: string, open = false) => {
    const seen: [number, number][] = [];
    const state = scanComments(text, open, undefined, (start, end) => seen.push([start, end]));
    return { seen, state };
  };
  expect(spans("a <!-- b --> c <!-- d")).toEqual({ seen: [[2, 12], [15, 21]], state: 15 });
  expect(spans("still inside", true)).toEqual({ seen: [[0, 12]], state: -2 });
  expect(spans("b --> x <!-- c", true)).toEqual({ seen: [[0, 5], [8, 14]], state: 8 });
  expect(spans("b --> x", true)).toEqual({ seen: [[0, 5]], state: -1 });
  expect(spans("<!--> tail")).toEqual({ seen: [[0, 5]], state: -1 });
});

test("skip is asked once per opener, in order, with where the scan started", () => {
  const asked: [number, number][] = [];
  const state = scanComments("x --> `<!--` <!-- y", true, (at, from) => {
    asked.push([at, from]);
    return at === 7;
  });
  expect(asked).toEqual([[7, 5], [13, 5]]);
  expect(state).toBe(13);
});

const both = (lines: string[]) => ({
  masks: archiveMasks(lines).comments,
  body: bodyVisibility(lines, plainBodyFences(lines).fenced).hidden,
});

test("an empty comment hides nothing after it, in both walks", () => {
  const seen = both(["", "<!--> tail", "### Issue 9: t", "x"]);
  expect(seen.masks).toEqual([false, false, false, false]);
  expect(seen.body.slice(2)).toEqual([false, false]);
});

test("a comment reopened on the line that closes another hides what follows, in both walks", () => {
  const seen = both(["", "<!-- a", "b --> x <!-- c", "### Issue 9: t", "-->", "y"]);
  expect(seen.masks).toEqual([false, true, true, true, true, false]);
  // A line that leaves a comment open is hidden, as an opener line always was.
  expect(seen.body).toEqual([false, true, true, true, true, false]);
});

const dir = tempDir("issuemd-comment-lexer-");
let n = 0;
const codes = async (text: string) => {
  const path = makeFixture(dir, `${++n}.md`, text);
  return JSON.parse((await run(["check", path, "--json"])).stdout).diagnostics.warnings.map((warning: { code: string }) => warning.code);
};

test("check: a structural H2 after an empty comment is not hidden; one after a reopened comment is W262", async () => {
  expect(await codes(`${canonical.trimEnd()}\n\n<!--> note\n\n## Extra notes\n`)).not.toContain("W262");
  expect(await codes(`${canonical.trimEnd()}\n\n<!-- a\nb --> x <!-- c\n\n## Extra notes\n\n-->\n`)).toContain("W262");
});

test("paired cross-line code does not turn a literal comment into an appendix blocker", async () => {
  const literal = ["paragraph `left", "right <!-- literal`"];
  expect(both([...literal, "", "## Tail"]).masks).toEqual([false, false, false, false]);
  const text = canonical.replace("## 附录", `${literal.join("\n")}\n\n## 附录`);
  expect(await codes(text)).not.toContain("W262");
  const path = makeFixture(dir, "literal-code.md", canonical);
  const body = makeFixture(dir, "literal-body.md", literal.join("\n") + "\n\n**验收判据**：可读。\n");
  expect((await run(["new", path, "--title", "Literal comment in code", "--body-file", body, "--dry-run"])).code).toBe(0);
});

test("a pipe row isolates its inline code from prose without exposing literal comments", async () => {
  const table = ["| Header |", "| --- |", "| `<!--` |"];
  expect(archiveMasks([...table, "", "## Tail"]).comments).toEqual([false, false, false, false, false]);
  const warnings = await codes(canonical.replace("## 附录", `${table.join("\n")}\n\n## 附录`));
  expect(warnings).not.toContain("W266");
  expect(warnings).not.toContain("W262");
});

for (const [shape, literal] of [
  ["indented text", ["paragraph `left", "    right <!-- literal`"]],
  ["a lone type-7 tag", ["paragraph `left", "<custom-tag>", "right <!-- literal`"]],
] as const) {
  test(`cross-line code includes ${shape} when it continues a paragraph`, async () => {
    expect(archiveMasks([...literal]).comments).not.toContain(true);
    expect(await codes(canonical.replace("## 附录", `${literal.join("\n")}\n\n## 附录`))).not.toContain("W262");
  });
}

test("a line-start HTML block, a table row, and a true comment after a code closer do not hide their own opener", async () => {
  for (const text of [
    "paragraph `left\n<!-- literal`",
    "| Head |\n| --- |\n| cell `left |\nright <!-- literal`",
    "paragraph `left\nright` <!-- actually open",
    "paragraph <!-- comment `\nright `",
  ]) {
    expect(await codes(canonical.replace("## 附录", `${text}\n\n## 附录`))).toContain("W262");
  }
});

// Code review of round 18: a line that closes a comment and opens another
// starts inside a comment; it is not an opener line (preambleEnd and the
// other readers of `commentOpeners` ask exactly that).
test("a reopening line is not a comment opener: the preamble ends before the comment", () => {
  const lines = ["# T", "", "intro", "<!-- note", "## 状态总览 --> <!-- more", "-->", "", "## 索引", ""];
  const masks = archiveMasks(lines);
  expect([...masks.commentOpeners.keys()]).toEqual([3]);
  const ledger = parseLedger(lines.join("\n"));
  expect(preambleEnd(ledger.lines, ledger.sections)).toBe(3);
});

test("withoutComments keeps an unclosed comment's text", () => {
  expect(withoutComments("a <!-- x --> b <!-- open\nmore")).toBe("a  b <!-- open\nmore");
  expect(withoutComments("<!--> a")).toBe(" a");
});

// Round 19: one fence rule (fenceOpener / closesFence) and one walk (FenceTracker).
test("a fence opens with three backticks or tildes (no backtick in a backtick info string) and closes with the same, no shorter", () => {
  expect(fenceOpener("```js", 0)).toEqual({ char: "`", length: 3 });
  expect(fenceOpener("~~~~ a`b", 0)).toEqual({ char: "~", length: 4 });
  expect(fenceOpener("```a`b", 0)).toBeUndefined();
  expect(fenceOpener("``", 0)).toBeUndefined();
  expect(closesFence("````  ", 0, { char: "`", length: 3 })).toBe(true);
  expect(closesFence("``` x", 0, { char: "`", length: 3 })).toBe(false);
  expect(closesFence("~~", 0, { char: "~", length: 3 })).toBe(false);
});

test("FenceTracker follows a list item's content column in a body, and reports an unclosed fence", () => {
  const walk = (lines: string[], inBody: boolean) => {
    const tracker = new FenceTracker(inBody);
    return { fenced: lines.map((line, index) => tracker.step(line, index)), unclosed: tracker.unclosed };
  };
  expect(walk(["1.  item", "    ```", "    code", "    ```", "x"], true).fenced).toEqual([false, true, true, true, false]);
  expect(walk(["1.  item", "    ```", "x"], false).fenced).toEqual([false, false, false]);
  expect(walk(["~~~", "a"], false)).toEqual({ fenced: [true, true], unclosed: { line: 1 } });
});

// Round 19: `--!>` ends a comment as the HTML tokenizer ends it (from four
// past the opener: `<!--!>` does not); a line-start comment it ends without
// a `-->` leaves the type-2 HTML block open to the next `-->`.
test("--!> ends a comment, but not right after the opener", () => {
  expect(commentEnd("<!-- a --!> b", 0)).toBe(11);
  expect(commentEnd("<!----!>", 0)).toBe(8);
  expect(commentEnd("<!--!> x -->", 0)).toBe(12);
  expect(commentEnd("<!---!>", 0)).toBe(-1);
  expect(scanComments("a --!> b <!-- c", true)).toBe(9);
});

test("a comment --!> ends in prose hides nothing after it", () => {
  const seen = both(["", "x <!-- a --!> y", "**根因**：z"]);
  expect(seen.masks).toEqual([false, false, false]);
  expect(seen.body).toEqual([false, false, false]);
});

test("a line-start comment --!> ends leaves its HTML block open to the next -->, in both walks", () => {
  const lines = ["", "<!-- a --!> b", "## H", "c -->", "d"];
  expect(archiveMasks(lines).rawHtml).toEqual([false, true, true, true, false]);
  const view = bodyVisibility(lines, plainBodyFences(lines).fenced);
  expect(view.html).toEqual([false, true, true, true, false]);
});

// Round 19: htmlBlockLines reads rawHtmlBlockEnd's rules (it kept a copy
// that let a lone closing raw-text tag start no block).
test("htmlBlockLines: a lone </pre> starts a block that runs to a blank line, as every reader says", () => {
  expect(htmlBlockLines(["</pre>", "x", "", "y"], [false, false, false, false])).toEqual([true, true, false, false]);
  expect(htmlBlockLines(["<pre>", "x", "</pre>", "y"], [false, false, false, false])).toEqual([true, true, true, false]);
});

test("limits markers: an empty comment above one does not hide it; a reopened one does", () => {
  const records = (preamble: string) => limitsRecords(parseLedger(`# T\n${preamble}\n<!-- issuemd:limits: body-lines=10 -->\n\n## 索引\n`));
  expect(records("<!--> note")).toHaveLength(1);
  expect(records("<!-- a --> <!-- b")).toHaveLength(0);
});

// Code review of round 19: the type-2 block a `--!>` leaves open.
test("a heading after a multi-line comment --!> ends is named (W292 at the close), and the preamble ends above the comment", () => {
  const lines = ["# T", "", "## 状态总览", "", "x", "<!-- a", "b --!> c", "## 附录", "-->"];
  const ledger = parseLedger(lines.join("\n"));
  const hidden = renderHiddenStructure(ledger.lines, ledger.sections, archiveMasks(ledger.lines));
  expect([...hidden.raw.entries()]).toEqual([[6, [8]]]);
  expect(archiveMasks(ledger.lines).rawOpeners.get(6)?.tag).toBe("<!--");
  const pre = ["# T", "intro", "<!-- a", "b --!> c", "## 索引", "-->", "", "## 正文"];
  const parsed = parseLedger(pre.join("\n"));
  expect(preambleEnd(parsed.lines, parsed.sections)).toBe(2);
});

test("a line-start comment whose block ended on its own line leaves nothing open after a later --!>", () => {
  const lines = ["", "<!-- a --> b <!-- c", "c --!> d", "e", "", "f"];
  expect(archiveMasks(lines).rawHtml).toEqual([false, false, false, false, false, false]);
  const body = ["### Issue 1: t", ...lines];
  expect(bodyVisibility(body, plainBodyFences(body).fenced).hidden).toEqual([false, false, true, false, false, false, false]);
});

test("a comment opened in raw HTML is no type-2 block when a --!> ends it", () => {
  const body = ["### Issue 1: t", "<!-- a -->", "", "<div>", "<!-- b", "", "c --!> d", "e", "", "f"];
  expect(bodyVisibility(body, plainBodyFences(body).fenced).hidden.slice(7)).toEqual([false, false, false]);
});

// Round 19: an HTML block (types 1–6 and a line-start comment) ends a
// paragraph and holds no code spans, so a code span cannot cross it; a lone
// tag (type 7) cannot interrupt the paragraph and the span goes on.
test("a code span does not cross an HTML block start, but does cross a lone tag inside a paragraph", () => {
  const spans = (lines: string[]) => [...multilineInlineCodeRanges(lines, lines.map(() => false)).keys()];
  expect(spans(["a `b", "<!-- c --> d`"])).toEqual([]);
  expect(spans(["a `b", "<div>", "`"])).toEqual([]);
  expect(spans(["a `b", "<span>", "c`"])).toEqual([0, 1, 2]);
  expect(spans(["a `b", "c`"])).toEqual([0, 1]);
  // Inside an HTML block nothing pairs: the block runs to its blank line.
  expect(spans(["<div>", "a `b", "c`", "", "d"])).toEqual([]);
});
