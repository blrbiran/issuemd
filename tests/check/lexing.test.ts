import { expect, test } from "bun:test";
import { fencesOf, visibilityOf } from "../../src/body-scope.js";

// Round 74 Task 9d: six latent Markdown-lexing disagreements found by the S75
// assessment. Each test pins the reading every recogniser now shares: the
// CommonMark one, except for comments, where an unclosed `<!--` hides what
// follows because it reaches the rendered HTML unclosed (bug 1's
// `<!-- note --> draft <!--` is a type-2 block in the CommonMark AST, and
// `## 附录` below it a heading there; GitHub's page does not show it).

const htmlOf = (lines: string[]) => visibilityOf(lines, fencesOf(lines).fenced).html;

test("bug 4: the body view ends a <pre/> or <script/> block at the blank line, not at EOF", () => {
  for (const tag of ["<pre/>", "<script/>"]) {
    const lines = ["a", "", tag, "", "**验收判据**：x", "", "b"];
    expect(htmlOf(lines)).toEqual([false, false, true, false, false, false, false]);
  }
  const lines = ["a", "", "<pre>", "x", "</pre>", "b"];
  expect(htmlOf(lines)).toEqual([false, false, true, true, true, false]);
});

// 2026-12-19 (#401): CommonMark type 1 starts at `<pre`, `<script`,
// `<style` or `<textarea` followed by a space, a tab, `>` or the end of the
// line; a bare `<pre` at the end of a line opens a raw-text block, to its
// closing tag (round 74 pinned the opposite).
test("a bare <pre at end of line opens a raw-text block, as CommonMark type 1 does", () => {
  for (const tag of ["<pre", "<script", "  <style", "<TEXTAREA"]) {
    const lines = ["a", "", tag, "x", "", "b"];
    expect(htmlOf(lines)).toEqual([false, false, true, true, true, true]);
  }
  const lines = ["a", "", "<pre ", "x", "</pre>", "b"];
  expect(htmlOf(lines)).toEqual([false, false, true, true, true, false]);
});
