import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { diagnosticVisibilityOf } from "../../src/body-scope.js";
import { canonical, tempDir } from "../kit.js";

// Round 74 Task 9d: six latent Markdown-lexing disagreements found by the S75
// assessment. Each test pins the reading every recogniser now shares: the
// CommonMark one, except for comments, where an unclosed `<!--` hides what
// follows because it reaches the rendered HTML unclosed (bug 1's
// `<!-- note --> draft <!--` is a type-2 block in the CommonMark AST, and
// `## 附录` below it a heading there; GitHub's page does not show it).

const dir = tempDir("issuemd-round74-lexing-");
let n = 0;

test("bug 4: body diagnostics end a <pre/> or <script/> block at the blank line, not at EOF", () => {
  for (const tag of ["<pre/>", "<script/>"]) {
    const lines = ["a", "", tag, "", "**验收判据**：x", "", "b"];
    const view = diagnosticVisibilityOf(lines);
    expect(view.rawText).toEqual(lines.map(() => false));
    expect(view.html).toEqual([false, false, true, false, false, false, false]);
  }
  const lines = ["a", "", "<pre>", "x", "</pre>", "b"];
  expect(diagnosticVisibilityOf(lines).rawText).toEqual([false, false, true, true, true, false]);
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
  expect(reportBefore.errors).toContainEqual(expect.objectContaining({ code: "E134", id: "1", message: expect.stringContaining("missing") }));
  const record = /^<!-- issuemd:expunged-to:v2 .* -->$/mu;
  writeFileSync(file, readFileSync(file, "utf8").replace(record, (line) => `<div>x</div>\n${line}`));
  const report = JSON.parse((await run(["check", file, "--json"])).stdout);
  expect(report.errors).toContainEqual(expect.objectContaining({ code: "E134", id: "1", message: expect.stringContaining("required") }));
  expect(report.expunged ?? []).toEqual([]);
});

test("bug 4 is narrow: a bare <pre at end of line still opens no raw-text block in body diagnostics", () => {
  // Before fa063ce the opener needed whitespace, `/` or `>` after the tag
  // (`(?=[\s/>])`); only the `/` was dropped. A line ending at `<pre`
  // (no trailing whitespace) kept its reading: not a raw-text opener.
  for (const tag of ["<pre", "<script", "  <style", "<TEXTAREA"]) {
    const lines = ["a", "", tag, "x", "", "b"];
    expect(diagnosticVisibilityOf(lines).rawText).toEqual(lines.map(() => false));
  }
  // Whitespace after the tag still opens one, to the closing tag.
  const lines = ["a", "", "<pre ", "x", "</pre>", "b"];
  expect(diagnosticVisibilityOf(lines).rawText).toEqual([false, false, true, true, true, false]);
});
