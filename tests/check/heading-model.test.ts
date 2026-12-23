import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { locateSection } from "../../src/drop.js";
import { sectionClaimInventory } from "../../src/section-claims.js";
import { archiveInventory, archiveMasks, parseLedger, sectionOwners } from "../../src/ledger.js";
import { archiveWrites, canonical, makeFixture, tempDir } from "../kit.js";

// Dogfood #401, heading part (spec 2026-12-19-heading-model-design.md): a
// heading is structure exactly when it is an ATX heading outside a code
// fence. Raw HTML and comments never hide structure; where rendering would,
// W292 (raw HTML) or W262 (comment) says so at the block's opening line.

const dir = tempDir("issuemd-heading-model-");
let n = 0;
const fixture = (text: string) => makeFixture(dir, `${++n}.md`, text);

/** Wrap Issue 3 … the end of the file in an unclosed `<pre>` opened in Issue 2's body. */
const unclosedPre = canonical.replace("\n### Issue 3:", "\n<pre>\n\n### Issue 3:");
const check = async (path: string) => JSON.parse((await run(["check", path, "--json"])).stdout);

test("every view reads a heading inside raw HTML or a comment as structure", () => {
  for (const text of [unclosedPre, canonical.replace("\n### Issue 3:", "\n<!--\n\n### Issue 3:")]) {
    const ledger = parseLedger(text);
    const issue3 = ledger.sections.find((section) => section.title.startsWith("Issue 3:"))!;
    const appendix = ledger.sections.find((section) => section.level === 2 && section.title === "附录")!;
    expect(archiveInventory(ledger).appendices.map((section) => section.line_start)).toEqual([appendix.line_start]);
    const owner = sectionOwners(ledger);
    expect(owner(appendix.line_start + 2)).toEqual({ line: appendix.line_start, level: 2, title: "附录" });
    expect(owner(issue3.line_start + 2)?.title).toBe("正文");
  }
});

test("a code fence still quotes headings", () => {
  const fenced = parseLedger(canonical.replace("\n### Issue 3:", "\n```md\n## 附录\n```\n\n### Issue 3:"));
  expect(fenced.sections.filter((section) => section.title === "附录")).toHaveLength(1);
  expect(archiveInventory(fenced).appendices).toHaveLength(1);
});

test("an unclosed <pre> keeps every issue and reports W292 at the <pre> naming what it hides", async () => {
  const path = fixture(unclosedPre);
  const report = await check(path);
  const pre = unclosedPre.split("\n").indexOf("<pre>") + 1;
  expect((await run(["list", path, "--ids-only", "--json"])).stdout).toContain("4");
  const w292 = report.diagnostics.warnings.filter((warning: { code: string }) => warning.code === "W292");
  expect(w292).toHaveLength(1);
  expect(w292[0].line).toBe(pre);
  expect(w292[0].message).toContain("<pre>");
  expect(w292[0].message).toMatch(/L\d+ "### Issue 3: 导出 CSV 丢空行"/u);
  expect(w292[0].message).toContain("code fence");
  expect(w292[0].message).not.toContain(`L${pre}`);
  expect((await run(["check", path, "--strict"])).code).toBe(3);
});

test("a <div> directly above ## 附录 hides it from rendering: W292 says a blank line ends the block", async () => {
  const text = canonical.replace("\n## 附录", "\n<div>note</div>\n## 附录");
  const report = await check(fixture(text));
  const w292 = report.diagnostics.warnings.filter((warning: { code: string }) => warning.code === "W292");
  expect(w292).toHaveLength(1);
  expect(w292[0].message).toContain("\"## 附录\"");
  expect(w292[0].message).toContain("blank line");
});

test("a closed comment around structure is W262's job, not W292", async () => {
  const text = canonical.replace("\n### Issue 4:", "\n<!--\n\n### Issue 4:").replace("\n## 附录", "\n-->\n\n## 附录");
  const report = await check(fixture(text));
  expect(report.diagnostics.warnings.some((warning: { code: string }) => warning.code === "W292")).toBe(false);
  expect(report.diagnostics.warnings.some((warning: { code: string }) => warning.code === "W262")).toBe(true);
});

test("#401: a hand-written <pre> holding ## 示例 or ### Issue 9 is read as structure and named by W292", async () => {
  for (const [inner, title] of [["## 示例", "## 示例"], ["### Issue 9: fake", "### Issue 9: fake"]]) {
    const text = canonical.replace("\n### Issue 3:", `\n<pre>\n${inner}\n</pre>\n\n### Issue 3:`);
    const report = await check(fixture(text));
    const w292 = report.diagnostics.warnings.filter((warning: { code: string }) => warning.code === "W292");
    expect(w292).toHaveLength(1);
    expect(w292[0].message).toContain(`"${title}"`);
  }
  const plain = canonical.replace("\n### Issue 3:", "\n<pre>\nlog line\n</pre>\n\n### Issue 3:");
  expect((await check(fixture(plain))).diagnostics.warnings.some((warning: { code: string }) => warning.code === "W292")).toBe(false);
});

test("body input still refuses a heading inside raw HTML and points to a code fence", async () => {
  const path = fixture(canonical);
  const body = makeFixture(dir, "body.md", "**现象**：x\n\n<pre>\n## 示例\n</pre>\n\n**验收判据**：y\n");
  const result = await run(["body", path, "2", "--body-file", body, "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("code fence");
});

test.skipIf(!archiveWrites)("archive writes still refuse while the structural ## 附录 is hidden in rendering", async () => {
  const path = fixture(unclosedPre);
  const before = readFileSync(path);
  const result = await run(["close", path, "4", "--status", "已修", "--criteria-from-body", "--keep-body"]);
  expect(result.code).not.toBe(0);
  expect(result.stderr).toContain("附录");
  expect(readFileSync(path)).toEqual(before);
});

test("the rendered-view mask: a lone tag after a paragraph line opens no raw HTML block (CommonMark type 7)", () => {
  for (const tag of ["<img src=x>", "<my-tag>"]) {
    expect(archiveMasks(["段落", tag, "### Issue 9: t"]).rawHtml).toEqual([false, true, false]);
    expect(archiveMasks(["", tag, "### Issue 9: t"]).rawHtml).toEqual([false, true, true]);
  }
  expect(archiveMasks(["段落", "<div>", "### Issue 9: t"]).rawHtml).toEqual([false, true, true]);
});

test("a lone tag inside a paragraph is not W292", async () => {
  const text = canonical.replace("\n## 附录", "\nsee the image\n<img src=x>\n## 附录");
  expect((await check(fixture(text))).diagnostics.warnings.some((warning: { code: string }) => warning.code === "W292")).toBe(false);
});

const keptFrame = ["### #2 侧栏宽度不可调（已关闭，正文保留）", "<!-- issuemd:kept-body:v3 -->", "<!-- issuemd:kept-body:start -->",
  "<!-- issuemd:kept-body:lines:1 -->", "Archived evidence.", "", "<!-- issuemd:kept-body:end -->"].join("\n");

test("a kept body wrapped in a comment is a structural heading with an unusable frame: W262 names it, no W269", async () => {
  const text = `${canonical.trimEnd()}\n\n<!--\n${keptFrame}\n-->\n`;
  const report = await check(fixture(text));
  const codes = report.diagnostics.warnings.map((warning: { code: string }) => warning.code);
  expect(codes).not.toContain("W269");
  const w262 = report.diagnostics.warnings.find((warning: { code: string }) => warning.code === "W262");
  expect(w262.message).toContain("### #2 侧栏宽度不可调（已关闭，正文保留）");
  expect(w262.message).not.toContain(`L${w262.line}`);
});

test("a fenced kept body is still W269: only a fence quotes a frame", async () => {
  const text = `${canonical.trimEnd()}\n\n~~~md\n${keptFrame}\n~~~\n`;
  const report = await check(fixture(text));
  expect(report.diagnostics.warnings.some((warning: { code: string; message: string }) => warning.code === "W269" && warning.message.includes("code fence"))).toBe(true);
});

test("a slot-shaped heading inside a comment is a protected boundary, never a user section", async () => {
  const slot = `### 已退休小节 <!-- issuemd:section-retired:v1 key=s-0123456789ab sha256=${"a".repeat(64)} -->`;
  const path = fixture(`${canonical.trimEnd()}\n\n<!-- quoted\n${slot}\n-->\n\n### Real\nordinary\n`);
  const ledger = parseLedger(readFileSync(path, "utf8"));
  expect(ledger.sections.some((section) => section.line_start === ledger.lines.indexOf(slot) + 1)).toBe(true);
  const claims = sectionClaimInventory(ledger);
  expect(claims.slots).toEqual([]);
  expect(claims.boundaries.find((boundary) => boundary.raw === slot)?.managed).toBe("appendix");
  expect(locateSection(ledger, slot)).toMatchObject({ code: 2 });
  expect(locateSection(ledger, "### Real")).toMatchObject({ title: "Real" });
});

// Code review follow-ups (2026-12-19).
test("a type-7 block can start after a thematic break or a setext underline", () => {
  expect(archiveMasks(["***", "<x-y>", "## 附录"]).rawHtml).toEqual([false, true, true]);
  expect(archiveMasks(["Title", "===", "<x-y>", "## 附录"]).rawHtml).toEqual([false, false, true, true]);
});

// Round 17: a line that starts with `<!--` is a type-2 HTML block, never
// paragraph text, so a type-7 start may follow it directly.
test("a type-7 block can start right after a one-line comment", () => {
  expect(archiveMasks(["", "<!-- c -->", "<foo-bar>", "### Issue 9: t"]).rawHtml).toEqual([false, false, true, true]);
  expect(archiveMasks(["", "<!-- c --> tail", "<foo-bar>", "### Issue 9: t"]).rawHtml).toEqual([false, true, true, true]);
  // Text before the comment keeps the paragraph: the lone tag stays inline.
  expect(archiveMasks(["", "x <!-- c -->", "<foo-bar>", "### Issue 9: t"]).rawHtml).toEqual([false, false, true, false]);
  // A multi-line comment that opened at the line start is a block too...
  expect(archiveMasks(["", "<!-- a", "b --> tail", "<foo-bar>", "### Issue 9: t"]).rawHtml).toEqual([false, false, false, true, true]);
  // ...one that opened inside paragraph text is inline: the paragraph goes on.
  expect(archiveMasks(["", "text <!-- a", "b -->", "<foo-bar>", "### Issue 9: t"]).rawHtml).toEqual([false, false, false, true, false]);
  expect(archiveMasks(["p", "    <!-- c -->", "<foo-bar>", "### Issue 9: t"]).rawHtml).toEqual([false, false, true, false]);
});

test("a structural heading a lone tag right after a one-line comment hides is W292", async () => {
  const text = `${canonical.trimEnd()}\n\n<!-- c -->\n<foo-bar>\n### Kept notes\n`;
  const codes = (await check(fixture(text))).diagnostics.warnings.map((warning: { code: string }) => warning.code);
  expect(codes).toContain("W292");
});

test("a refused archive write always has a check line: a comment the W262 scan does not see is W266", async () => {
  const text = canonical.replace("**验收判据**：重启后保持上次宽度。", "**验收判据**：重启后保持上次宽度。\n\n| x <!-- y | z |\n|---|---|");
  const path = fixture(text);
  const close = await run(["close", path, "4", "--status", "已修", "--criteria-from-body", "--keep-body", "--dry-run"]);
  expect(close.code).toBe(3);
  expect(close.stderr).toContain("hidden from rendering");
  const report = await check(path);
  expect(report.diagnostics.warnings.filter((warning: { code: string }) => warning.code === "W266").map((warning: { message: string }) => warning.message))
    .toEqual([expect.stringContaining("hidden from rendering")]);
});

test("relations go before a comment that hides the first H2", async () => {
  const path = fixture(canonical.replace("## 怎么用", "<!--\n## 怎么用").replace("<!-- issuemd:guide:begin -->", "-->\n<!-- issuemd:guide:begin -->"));
  const result = await run(["relate", path, "3", "--depends-on", "4"]);
  expect(result.code, result.stderr).toBe(0);
  const written = readFileSync(path, "utf8");
  expect(written.indexOf("<!-- issuemd:relations:begin v1 -->")).toBeLessThan(written.indexOf("<!--\n## 怎么用"));
});
