import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { fencesOf, visibilityOf } from "../../src/body-scope.js";
import { canonical, tempDir } from "../kit.js";

// Round 74 Task 9d: six latent Markdown-lexing disagreements found by the S75
// assessment. Each test pins the reading every recogniser now shares: the
// CommonMark one, except for comments, where an unclosed `<!--` hides what
// follows because it reaches the rendered HTML unclosed (bug 1's
// `<!-- note --> draft <!--` is a type-2 block in the CommonMark AST, and
// `## 附录` below it a heading there; GitHub's page does not show it).

const dir = tempDir("issuemd-round74-lexing-");
let n = 0;

const htmlOf = (lines: string[]) => visibilityOf(lines, fencesOf(lines).fenced).html;

test("bug 4: the body view ends a <pre/> or <script/> block at the blank line, not at EOF", () => {
  for (const tag of ["<pre/>", "<script/>"]) {
    const lines = ["a", "", tag, "", "**验收判据**：x", "", "b"];
    expect(htmlOf(lines)).toEqual([false, false, true, false, false, false, false]);
  }
  const lines = ["a", "", "<pre>", "x", "</pre>", "b"];
  expect(htmlOf(lines)).toEqual([false, false, true, true, true, false]);
});

test("bug 2: a <div>x</div> line directly above an expunged-to record makes the record raw HTML (no W287)", async () => {
  const sub = join(dir, `expto-${++n}`);
  mkdirSync(sub);
  const file = join(sub, "issues.md");
  writeFileSync(file, canonical);
  const args = ["expunge", file, "1", "--to", join(sub, "closed.md"), "--json"];
  const preview = JSON.parse((await run([...args, "--dry-run"])).stdout);
  expect((await run([...args, "--if-unchanged", preview.ifUnchanged ?? preview.snapshot])).code).toBe(0);
  renameSync(join(sub, "closed.md"), join(sub, "renamed.md"));
  const reportBefore = JSON.parse((await run(["check", file, "--json"])).stdout);
  expect(reportBefore.diagnostics.warnings).toContainEqual(expect.objectContaining({ code: "W291", ids: ["1"], message: expect.stringContaining("missing") }));
  const record = /^<!-- issuemd:expunged-to:v2 .* -->$/mu;
  writeFileSync(file, readFileSync(file, "utf8").replace(record, (line) => `<div>x</div>\n${line}`));
  const report = JSON.parse((await run(["check", file, "--json"])).stdout);
  expect(report.diagnostics.errors).toContainEqual(expect.objectContaining({ code: "E134", id: "1", message: expect.stringContaining("required") }));
  expect(report.expunged ?? []).toEqual([]);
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
