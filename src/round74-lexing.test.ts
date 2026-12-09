import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { diagnosticVisibilityOf } from "./body-scope.js";
import { canonical, tempDir } from "../tests/kit.js";

// Round 74 Task 9d: six latent Markdown-lexing disagreements found by the S75
// assessment. Each test pins the reading every recogniser now shares: the
// CommonMark one, except for comments, where an unclosed `<!--` hides what
// follows because it reaches the rendered HTML unclosed (bug 1's
// `<!-- note --> draft <!--` is a type-2 block in the CommonMark AST, and
// `## 附录` below it a heading there; GitHub's page does not show it).

const dir = tempDir("issuemd-round74-lexing-");
let n = 0;
const write = (text: string) => {
  const path = join(dir, `${++n}.md`);
  writeFileSync(path, text);
  return path;
};
const appendixAt = canonical.indexOf("## 附录");
/** The canonical ledger with `before` inserted directly above `## 附录` and `after` appended. */
const aroundAppendix = (before: string, after = "") =>
  canonical.slice(0, appendixAt) + before + canonical.slice(appendixAt).trimEnd() + "\n" + after;
const codes = async (path: string) =>
  (JSON.parse((await run(["check", path, "--json"])).stdout).warnings as { code: string }[]).map(({ code }) => code);

test("bug 1: a second <!-- on a line that closed a first comment still opens a comment that hides ## 附录", async () => {
  const path = write(aroundAppendix("<!-- note --> draft <!--\n", "-->\n"));
  expect(await codes(path)).toContain("W266");
  const before = readFileSync(path, "utf8");
  const closed = await run(["close", path, "2", "--keep-body"]);
  expect(closed.code).toBe(3);
  expect(closed.stderr).toContain("is hidden inside a fence/comment/HTML block");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("bug 1: a line whose last <!-- is closed opens no comment", async () => {
  const path = write(aroundAppendix("<!-- a --> b <!-- c -->\n\n"));
  expect(await codes(path)).not.toContain("W266");
});

test("bug 2: a block tag closed on its own line still runs to the next blank line and hides ## 附录 below it", async () => {
  const path = write(aroundAppendix("<div>note</div>\n"));
  expect(await codes(path)).toContain("W266");
  const before = readFileSync(path, "utf8");
  const closed = await run(["close", path, "2", "--keep-body"]);
  expect(closed.code).toBe(3);
  expect(closed.stderr).toContain("is hidden inside a fence/comment/HTML block");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("bug 2: a blank line after the same-line block keeps ## 附录 visible", async () => {
  const path = write(aroundAppendix("<div>note</div>\n\n"));
  expect(await codes(path)).not.toContain("W266");
});

const inBody2 = (line: string) => canonical.replace("**根因**：宽度写死在 CSS 变量。\n", `**根因**：宽度写死在 CSS 变量。\n${line}\n`);

test("bug 3: text before a stray --> is prose, so sync --fix-hashes wraps the hash check reports", async () => {
  const path = write(inBody2("状态迁移 a1b2c3d4e --> 已修复"));
  expect(await codes(path)).toContain("W202");
  const fixed = await run(["sync", path, "--fix-hashes"]);
  expect(fixed.code).toBe(0);
  expect(fixed.stderr).toContain("W202: wrapped 1, skipped 0, remaining 0");
  expect(readFileSync(path, "utf8")).toContain("状态迁移 `a1b2c3d4e` --> 已修复");
});

test("bug 3: a hash before the --> that closes a real multi-line comment is still skipped as comment text", async () => {
  const path = write(inBody2("<!-- 草稿\n状态迁移 a1b2c3d4e --> 已修复"));
  const before = readFileSync(path, "utf8");
  const fixed = await run(["sync", path, "--fix-hashes"]);
  expect(fixed.stderr).toContain("skipped W202 at L59:6: HTML comment text");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("bug 3: find reads a #N before a stray --> as a prose reference", async () => {
  const path = write(inBody2("依赖 #3 --> 已修复"));
  const found = await run(["find", path, "3"]);
  expect(found.stdout).toContain("L58\t#2\topen\treference\t依赖 #3 --> 已修复");
});

test("bug 4: <pre/> is not a raw-text opener, so check --json size still attributes every section", async () => {
  const path = write(inBody2("\n<pre/>\n"));
  const size = JSON.parse((await run(["check", path, "--json"])).stdout).size;
  expect(size.sectionsComplete).toBe(true);
  expect(size.unattributedBytes).toBe(0);
  expect(size.sections.map(({ title }: { title: string }) => title)).toContain("附录");
});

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

const listFence = "\n- 复现：\n  ```sh\n  npm run export\n```\n";

test("bug 5: close --keep-body refuses a ledger whose list fence an outdented ``` reopens, naming the fence", async () => {
  const noAppendix = canonical.slice(0, appendixAt).trimEnd() + "\n";
  const path = write(noAppendix.replace("仍为 3 行。\n", `仍为 3 行。\n${listFence}`));
  const before = readFileSync(path, "utf8");
  const closed = await run(["close", path, "2", "--keep-body"]);
  expect(closed.code).toBe(3);
  expect(closed.stderr).toContain("ends inside an unclosed code fence");
  expect(closed.stderr).not.toContain("is hidden inside");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("bug 5: body --body-file refuses a body that ends inside a list fence reopened by an outdented ```", async () => {
  const path = write(canonical);
  const body = join(dir, "b5.body");
  writeFileSync(body, `**现象**：x\n${listFence}\n**验收判据**：重启后保持上次宽度。\n`);
  const result = await run(["body", path, "2", "--body-file", body, "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("ends inside an unclosed code fence");
});

test("bug 6: a sibling 2. after a 1. item starts a new item, so backticks do not pair across the two", async () => {
  expect(await codes(write(inBody2("\n1. run `foo\n2. commit a1b2c3d4e bar` x\n")))).toContain("W202");
  expect(await codes(write(inBody2("\n1. a\n\n   run `foo\n2. commit a1b2c3d4e bar` x\n")))).toContain("W202");
  expect(await codes(write(inBody2("\n1. a\n2. run `foo\n3. commit a1b2c3d4e bar` x\n")))).toContain("W202");
});

test("bug 6: a 2. that cannot start a list is paragraph text, and the code span still crosses it", async () => {
  expect(await codes(write(inBody2("\nsee `foo\n2. commit a1b2c3d4e bar` x\n")))).not.toContain("W202");
  expect(await codes(write(inBody2("\nsee foo\n2. run `foo\n3. commit a1b2c3d4e bar` x\n")))).not.toContain("W202");
  // Inside item 1's content margin a `2.` would interrupt its paragraph: text.
  expect(await codes(write(inBody2("\n1. run `foo\n   2. commit a1b2c3d4e bar` x\n")))).not.toContain("W202");
  expect(await codes(write(inBody2("\n10. run `foo\n    2. commit a1b2c3d4e bar` x\n")))).not.toContain("W202");
});

test("bug 6: a 2. left of the open item's content margin leaves that item and starts a new list", async () => {
  expect(await codes(write(inBody2("\n- run `foo\n2. commit a1b2c3d4e bar` x\n")))).toContain("W202");
  expect(await codes(write(inBody2("\n1) run `foo\n2. commit a1b2c3d4e bar` x\n")))).toContain("W202");
  expect(await codes(write(inBody2("\n1. a\n   - b `foo\n2. commit a1b2c3d4e bar` x\n")))).toContain("W202");
});

test("bug 5: a list fence that the appended heading itself closes swallows nothing: close and reopen round-trip", async () => {
  const noAppendix = canonical.slice(0, appendixAt).trimEnd() + "\n";
  const path = write(`${noAppendix}\n## 背景\n\n1. a\n    \`\`\`\n    b\n`);
  expect(await codes(path)).toEqual([]);
  const before = readFileSync(path, "utf8");
  const closed = await run(["close", path, "2", "--keep-body"]);
  expect(closed.code).toBe(0);
  expect(JSON.parse((await run(["show", path, "2", "--json"])).stdout).body?.archived).toBe(true);
  expect((await run(["reopen", path, "2"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("escaped \\<!-- is text everywhere: no W262/W266 and close --keep-body proceeds", async () => {
  for (const line of ["literal \\<!-- marker\n\n", "<!-- a --> b \\<!--\n\n"]) {
    const path = write(aroundAppendix(line));
    const found = await codes(path);
    expect(found).not.toContain("W262");
    expect(found).not.toContain("W266");
    expect((await run(["close", path, "2", "--keep-body"])).code).toBe(0);
  }
  expect(await codes(write(inBody2("literal \\<!-- marker")))).not.toContain("W262");
});

test("an unclosed <!-- on a <div> line hides what follows whether it is the first or a later opener", async () => {
  for (const line of ["<div><!-- b\n\n", "<div><!-- a --> <!-- b\n\n"]) {
    const path = write(aroundAppendix(line, "-->\n"));
    expect(await codes(path)).toContain("W266");
    const before = readFileSync(path, "utf8");
    const closed = await run(["close", path, "2", "--keep-body"]);
    expect(closed.code).toBe(3);
    expect(closed.stderr).toContain("is hidden inside a fence/comment/HTML block");
    expect(readFileSync(path, "utf8")).toBe(before);
  }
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
  expect(await codes(file)).toContain("W287");
  const record = '<!-- issuemd:expunged-to: 1 path="closed.md" -->';
  writeFileSync(file, readFileSync(file, "utf8").replace(record, `<div>x</div>\n${record}`));
  const report = JSON.parse((await run(["check", file, "--json"])).stdout);
  expect(report.warnings.map(({ code }: { code: string }) => code)).not.toContain("W287");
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
