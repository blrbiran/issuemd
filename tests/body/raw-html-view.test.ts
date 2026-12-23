import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { fencesOf, visibilityOf } from "../../src/body-scope.js";
import { tempDir } from "../kit.js";
import { appendBoundaryRefusal } from "../../src/write/append-edit.js";
import { bodyEndProblem } from "../../src/write/text.js";

// Dogfood #401 (spec 2026-12-19): inside an issue body a raw HTML block is
// read the way it renders: an opaque paragraph that holds no label, item,
// status line or criteria text, but still ends a list. One view serves
// reading (show, close) and diagnosing (W261/W268/W281/W290, E107).

const view = (lines: string[]) => {
  const fenced = fencesOf(lines).fenced;
  return { fenced, ...visibilityOf(lines, fenced) };
};

test("each CommonMark start condition opens a raw HTML block; a blank line ends types 6 and 7", () => {
  expect(view(["<pre>", "**验收判据**：x", "</pre>", "y"]).html).toEqual([true, true, true, false]);
  expect(view(["<script>", "", "x", "</script>", "y"]).html).toEqual([true, true, true, true, false]);
  expect(view(["<?php", "x", "?>", "y"]).html).toEqual([true, true, true, false]);
  expect(view(["<!DOCTYPE html", "x>", "y"]).html).toEqual([true, true, false]);
  expect(view(["<![CDATA[", "x", "]]>", "y"]).html).toEqual([true, true, true, false]);
  expect(view(["<div>", "1. x", "", "1. y"]).html).toEqual([true, true, false, false]);
  expect(view(["", "<my-box>", "x", "", "y"]).html).toEqual([false, true, true, false, false]);
});

test("a lone tag (type 7) cannot interrupt a paragraph; block tags (type 6) can", () => {
  expect(view(["段落", "<span>", "续行"]).html).toEqual([false, false, false]);
  expect(view(["段落", "<div>", "续行"]).html).toEqual([false, true, true]);
  expect(view(["", "<span>", "续行"]).html).toEqual([false, true, true]);
});

test("a line that starts with <!-- is an HTML block, so a lone tag after it opens one (round 17)", () => {
  expect(view(["", "<!-- c -->", "<span>", "**根因**：x"]).html).toEqual([false, false, true, true]);
  expect(view(["", "<!-- c --> tail", "<span>", "**根因**：x"]).html).toEqual([false, true, true, true]);
  expect(view(["", "x <!-- c -->", "<span>", "**根因**：x"]).html).toEqual([false, false, false, false]);
  expect(view(["", "<!-- a", "b --> tail", "<span>", "**根因**：x"]).html).toEqual([false, false, true, true, true]);
  expect(view(["", "text <!-- a", "b -->", "<span>", "**根因**：x"]).html).toEqual([false, false, false, false, false]);
  // Indented four, a comment line inside a paragraph is a continuation, not a block.
  expect(view(["p", "    <!-- c -->", "<span>", "**根因**：x"]).html).toEqual([false, false, false, false]);
});

test("inline tags inside prose are text", () => {
  const seen = view(["前文 <b>注意</b>：x", "**验收判据**：<i>y</i>"]);
  expect(seen.html).toEqual([false, false]);
  expect(seen.hidden).toEqual([false, false]);
});

test("a fence delimiter inside raw HTML is HTML; a <pre> inside a fence or a comment opens nothing", () => {
  const inPre = view(["<textarea>", "```", "</textarea>", "", "- 乙项"]);
  expect(inPre.fenced).toEqual([false, false, false, false, false]);
  expect(inPre.hidden).toEqual([true, true, true, false, false]);
  expect(view(["```", "<pre>", "```", "x"]).html).toEqual([false, false, false, false]);
  const inComment = view(["<!--", "<pre>", "-->", "x"]);
  expect(inComment.html).toEqual([false, false, false, false]);
  expect(inComment.hidden).toEqual([true, true, true, false]);
});

test("<!-- is literal inside <textarea>/<script>/<style>; inside other raw HTML an open comment carries out", () => {
  expect(view(["<textarea>", "<!--", "</textarea>", "", "- 乙项"]).hidden).toEqual([true, true, true, false, false]);
  expect(view(["<div><!--", "", "**验收判据**：假", "-->", "真"]).hidden).toEqual([true, true, true, true, false]);
});

test("an unclosed <pre> runs to the end of the body", () => {
  expect(view(["a", "<pre>", "x", "", "**验收判据**：y"]).html).toEqual([false, true, true, true, true]);
});

test("comment rules are unchanged: the issue heading never opens one; pipe rows neither open nor close", () => {
  expect(view(["### Issue 1: 讲 <!-- 分隔符", "**验收判据**：x"]).hidden).toEqual([false, false]);
  expect(view(["<!--", "| a | b |", "-->", "x"]).hidden).toEqual([true, false, true, false]);
});

// The CLI cases of #401.
const dir = tempDir("issuemd-raw-html-view-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
let sequence = 0;
function ledger(): string {
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, template);
  return path;
}
function body(content: string): string {
  const path = join(dir, `body-${++sequence}.txt`);
  writeFileSync(path, content);
  return path;
}
async function created(lines: string[]) {
  const path = ledger();
  const result = await run(["new", path, "--title", "html", "--body-file", body(lines.join("\n"))]);
  return { path, result };
}
const checkJson = async (path: string) => JSON.parse((await run(["check", path, "--json"])).stdout);
const showJson = async (path: string) => JSON.parse((await run(["show", path, "1", "--json"])).stdout);

test.each(["<!-- note -->", "<!-- note\n-->"])("#453: the type-2 closing line cannot supply criteria (%s)", async (opening) => {
  const { path, result } = await created([`${opening} **验收判据**：fake`]);
  expect(result.code).toBe(0);
  expect((await showJson(path)).criteriaItems).toEqual([]);
  expect((await checkJson(path)).diagnostics.warnings.map(({ code }: { code: string }) => code)).toContain("W261");
  const preview = await run(["close", path, "1", "--criteria-from-body", "--dry-run"]);
  expect(preview.code).not.toBe(0);
});

test("#453: type-2 tail hash is not edited; a real inline comment does not block prose edits", async () => {
  const { path, result } = await created(["<!-- note --> deadbeef1", "", "text <!-- note --> cafebabe2", "", "**验收判据**：ok"]);
  expect(result.code).toBe(0);
  const preview = await run(["sync", path, "--fix-hashes", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).toContain("`cafebabe2`");
  expect(preview.stdout).not.toContain("`deadbeef1`");
});

test.each(["    ", "\t"])("#454: an independent indented code line cannot open an HTML comment (%j)", async (indent) => {
  const lines = [`${indent}<!-- example`, "visible cafebabe2", "", "**验收判据**：ok"];
  const { path, result } = await created(lines);
  expect(result.code).toBe(0);
  expect((await checkJson(path)).diagnostics.warnings.map(({ code }: { code: string }) => code)).not.toContain("W262");
  expect((await run(["sync", path, "--fix-hashes", "--dry-run"])).stdout).toContain("`cafebabe2`");
  expect((await created(["Paragraph", `${indent}<!-- example`, "visible text"])).result.code).toBe(2);
});

test("#454: fix-hashes preserves an independent code line and repairs a paragraph continuation", async () => {
  const { path, result } = await created(["**现象**：summary", "", "    deadbeef1 #2", "", "paragraph", "    cafebabe2", "", "- List", "", "    abdcef3", "", "**验收判据**：ok"]);
  expect(result.code).toBe(0);
  const preview = await run(["sync", path, "--fix-hashes", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).not.toContain("`deadbeef1`");
  expect(preview.stdout).toContain("`cafebabe2`");
  expect(preview.stdout).toContain("`abdcef3`");
});

test("#451: a list comment cannot supply criteria or authorize hash repair", async () => {
  const { path, result } = await created(["- Notes", "", "    <!-- draft", "  **验收判据**：fake deadbeef1", "  -->"]);
  expect(result.code).toBe(0);
  expect((await showJson(path)).criteriaItems).toEqual([]);
  expect((await run(["close", path, "1", "--criteria-from-body", "--dry-run"])).code).not.toBe(0);
  const repair = await run(["sync", path, "--fix-hashes", "--dry-run"]);
  expect(repair.code).toBe(0);
  expect(repair.stdout).not.toContain("`deadbeef1`");
});

test.each([
  ["> <pre>", "> deadbeef1", "> </pre>"],
  ["- <pre>", "  deadbeef1", "  </pre>"],
])("#451: raw HTML inside a container is not an editable hash target (%s)", async (open, payload, close) => {
  const { path, result } = await created([open, payload, close, "", "visible cafebabe2", "", "**验收判据**：ok"]);
  expect(result.code, result.stderr).toBe(0);
  const before = readFileSync(path, "utf8");
  const repair = await run(["sync", path, "--fix-hashes"]);
  expect(repair.code, repair.stderr).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before.replace("cafebabe2", "`cafebabe2`"));
});

test("#451: hashes in a list comment do not prevent complete repair of visible prose", async () => {
  const { path, result } = await created(["- item", "  <!-- draft", "  deadbeef1", "  -->", "", "prose <!-- c --> 😀 abcdef3", "", "**验收判据**：real"]);
  expect(result.code, result.stderr).toBe(0);
  const warnings = (await checkJson(path)).diagnostics.warnings as { code: string; message: string; column?: number }[];
  expect(warnings.filter(({ code }) => code === "W202").map(({ message, column }) => [message, column])).toEqual([
    ["Possible pinned commit hash: abcdef3", 20],
  ]);
  const before = readFileSync(path, "utf8");
  const repair = await run(["sync", path, "--fix-hashes", "--require-complete"]);
  expect(repair.code, repair.stderr).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before.replace("abcdef3", "`abcdef3`"));
});

test.each(["textarea", "script", "style"])("#451: comment syntax in a closed <%s> does not block input", async (tag) => {
  const input = [`<${tag}>`, "<!-- example", `</${tag}>`, "", "**验收判据**：real"];
  const { path, result } = await created(input);
  expect(result.code, result.stderr).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(input.join("\n"));
  expect((await checkJson(path)).diagnostics.warnings.map(({ code }: { code: string }) => code)).not.toContain("W262");
  expect((await showJson(path)).criteria).toBe("real");
});

test.each([
  ["list fence", ["- ~~~text", "  ### Issue 99: literal", "  ~~~"]],
  ["textarea", ["<textarea>", "<!-- literal", "```", "</textarea>"]],
  ["pre", ["<pre>", "```", "</pre>"]],
])("#451: a closed %s survives the body splice with both following headings", async (_kind, literal) => {
  const path = ledger();
  expect((await run(["new", path, "--title", "first", "--criteria", "ok"])).code).toBe(0);
  expect((await run(["new", path, "--title", "following", "--criteria", "ok"])).code).toBe(0);
  const before = readFileSync(path, "utf8");
  const input = body(literal.join("\n"));
  const args = ["body", path, "1", "--append", "--body-file", input];
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code, preview.stderr).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before);
  const applied = await run(args);
  expect(applied.code, applied.stderr).toBe(0);
  const after = readFileSync(path, "utf8");
  expect(after).toContain(literal.join("\n"));
  expect(after).toContain("### Issue 2: following");
  expect((await run(["show", path, "2"])).code).toBe(0);
  const checked = await checkJson(path);
  expect(checked.diagnostics.errors).toEqual([]);
  expect(checked.diagnostics.warnings.map(({ code }: { code: string }) => code)).not.toContain("W270");
  expect(checked.diagnostics.warnings.map(({ code }: { code: string }) => code)).not.toContain("W262");
  const closed = await run(["close", path, "1", "--keep-body"]);
  expect(closed.code, closed.stderr).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(literal.join("\n"));
  const reopen = await run(["reopen", path, "1", "--dry-run"]);
  expect(reopen.code, reopen.stderr).toBe(0);
});

test("#451: a delimiter inside a closed textarea cannot hide a following prose hash", async () => {
  const { path, result } = await created(["<textarea>", "```", "</textarea>", "", "visible abcdef3", "", "**验收判据**：ok"]);
  expect(result.code, result.stderr).toBe(0);
  const before = readFileSync(path, "utf8");
  const repaired = await run(["sync", path, "--fix-hashes", "--require-complete"]);
  expect(repaired.code, repaired.stderr).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before.replace("abcdef3", "`abcdef3`"));
});

test.each(["```text\nopen", "> ~~~\n> literal\n~~~", "<textarea>\n<!-- literal"])("#451: a real open top-level block cannot absorb following content (%j)", async (input) => {
  const path = ledger();
  const before = readFileSync(path, "utf8");
  const result = await run(["new", path, "--title", "open block", "--body-file", body(input)]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("unclosed");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test.each([false, true])("#451: inserted text cannot enter a previous list's raw HTML (before label: %s)", async (beforeLabel) => {
  const anchor = beforeLabel ? ["", "**Anchor**: visible"] : [];
  const { path, result } = await created(["正文", "", "- <pre>", "  existing raw text", ...anchor]);
  expect(result.code, result.stderr).toBe(0);
  const before = readFileSync(path, "utf8");
  const placement = beforeLabel ? ["--before", "Anchor"] : [];
  const args = ["body", path, "1", "--append", ...placement, "--body-file", body("  **Review**: visible")];
  for (const flags of [["--dry-run"], []]) {
    const rejected = await run([...args, ...flags]);
    expect(rejected.code).toBe(3);
    expect(rejected.stderr).toMatch(/raw HTML/i);
    expect(readFileSync(path, "utf8")).toBe(before);
  }
});

test.each(["  ~~~text\n  new evidence\n  ~~~", "  <pre>\n  nested evidence\n  </pre>"])("#451: a new literal block cannot be swallowed by an existing block (%j)", async (incoming) => {
  const { path, result } = await created(["- <textarea>", "  old payload"]);
  expect(result.code, result.stderr).toBe(0);
  const before = readFileSync(path, "utf8");
  const insert = body(incoming);
  const refused = await run(["body", path, "1", "--append", "--body-file", insert, "--dry-run"]);
  expect(refused.code, refused.stderr).toBe(3);
  expect(refused.stderr).toContain("inside raw HTML");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test.each([false, true])("#451: leaving a list fence exposes the next paragraph regardless of later indentation (%s)", async (indented) => {
  const tail = indented ? ["", "    unrelated code"] : [];
  const { path, result } = await created(["- item", "  ~~~", "  example", "", "visible abcdef3", ...tail, "", "**验收判据**：ok"]);
  expect(result.code, result.stderr).toBe(0);
  const warnings = (await checkJson(path)).diagnostics.warnings as { code: string; message: string }[];
  expect(warnings.filter(({ code }) => code === "W202").map(({ message }) => message)).toEqual(["Possible pinned commit hash: abcdef3"]);
});

test.each([
  ["tab after list marker", ["-\t~~~text", "\tdeadbeef1", "\t~~~"], false],
  ["non-1 does not interrupt a list paragraph", ["- parent paragraph", "  2. ~~~text", "     deadbeef1", "     ~~~"], true],
])("#451: real code stays literal and ordinary text stays editable (%s)", async (_kind, input, editable) => {
  const { path, result } = await created([...input, "", "visible cafebabe2", "", "**验收判据**：ok"]);
  expect(result.code, result.stderr).toBe(0);
  const preview = await run(["sync", path, "--fix-hashes", "--require-complete", "--dry-run"]);
  expect(preview.code, preview.stderr).toBe(0);
  expect(preview.stdout.includes("`deadbeef1`")).toBe(editable);
  expect(preview.stdout).toContain("`cafebabe2`");
});

test("#451: both list and quote fences protect their literal contents", async () => {
  const { path } = await created(["**验收判据**：placeholder"]);
  const input = ["- ~~~", "  **验收判据**：fake", "  ~~~", "", "> ~~~", "> deadbeef1", "> ~~~", "", "**验收判据**：real"];
  writeFileSync(path, readFileSync(path, "utf8").replace("**验收判据**：placeholder", input.join("\n")));
  expect((await showJson(path)).criteria).toBe("real");
  const repair = await run(["sync", path, "--fix-hashes", "--require-complete", "--dry-run"]);
  expect(repair.code).toBe(0);
  expect(repair.stdout).not.toContain("`deadbeef1`");
});

test("#451: a raw HTML block cannot open a list comment which swallows later criteria", async () => {
  const { path } = await created(["**验收判据**：placeholder"]);
  const input = ["<textarea>", "- <!-- example", "  </textarea>", "", "  **验收判据**：first", "  <!-- ordinary comment -->", "", "**验收判据**：second"];
  writeFileSync(path, readFileSync(path, "utf8").replace("**验收判据**：placeholder", input.join("\n")));
  expect((await showJson(path)).criteriaItems).toEqual(["first", "second"]);
});

test("#454: a thematic break leaves the following indented code noneditable", async () => {
  const { path, result } = await created(["- - -", "", "    deadbeef1", "", "**验收判据**：ok"]);
  expect(result.code).toBe(0);
  const repair = await run(["sync", path, "--fix-hashes", "--require-complete", "--dry-run"]);
  expect(repair.code).toBe(0);
  expect(repair.stdout).not.toContain("`deadbeef1`");
});

test("#451: a closed comment inside a quote leaves the next criteria readable", async () => {
  const { path, result } = await created(["> <!-- quoted", "> -->", "", "**验收判据**：works"]);
  expect(result.code).toBe(0);
  expect((await showJson(path)).criteria).toBe("works");
});

test.each([
  ["list then quote fence", ["- > ~~~text", "  > > deadbeef1", "  > ~~~"]],
  ["list then quote tab", ["- > ~~~text", "\t> deadbeef1", "\t> ~~~"]],
  ["quote-relative tab at absolute column five", ["1. > \t~~~", "   > deadbeef1", "   > \t~~~"]],
  ["quote then list fence", ["> - ~~~text", ">   deadbeef1", ">   ~~~"]],
  ["list then quote raw HTML", ["- > <pre>", "  > deadbeef1", "  > </pre>"]],
  ["list then quote comment", ["- > <!-- draft", "  > deadbeef1", "  > -->"]],
  ["mixed physical comment closed only for rendering", ["- > <!-- draft --!>", "  > deadbeef1"]],
  ["quoted indented code", [">     deadbeef1"]],
])("#451: repair protects %s and still repairs adjacent prose", async (_, literal) => {
  const { path, result } = await created([...literal, "", "visible cafebabe2", "", "**验收判据**：works"]);
  expect(result.code, result.stderr).toBe(0);
  expect((await showJson(path)).criteria).toBe("works");
  const before = readFileSync(path, "utf8");
  const fixed = await run(["sync", path, "--fix-hashes"]);
  expect(fixed.code, fixed.stderr).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before.replace("cafebabe2", "`cafebabe2`"));
});

test.each([
  ["-", "  "], ["10)", "    "], ["> -", ">   "], ["- item\n-", "  "],
])("#451: empty item %s owns the immediate fenced block", async (item, prefix) => {
  const content = [item, `${prefix}~~~text`, `${prefix}deadbeef1`, "", "visible cafebabe2", "", "**验收判据**：works"];
  const { path, result } = await created(content);
  expect(result.code, result.stderr).toBe(0);
  expect((await showJson(path)).criteria).toBe("works");
  const before = readFileSync(path, "utf8");
  expect((await run(["sync", path, "--fix-hashes", "--require-complete"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before.replace("cafebabe2", "`cafebabe2`"));
});

test.each([["-", ""], ["-", "\t"], ["-", "   "], ["-", "\t "], ["-      ", ""], ["paragraph", "-"]])("#451: %j followed by %j does not own a later fence", async (first, second) => {
  const { result } = await created([first, second, "  ~~~text", "  deadbeef1", "", "not outside the fence"]);
  expect(result.code).toBe(2);
});

test.each([
  ["the remaining tick opens code", "\\``deadbeef1`"],
  ["a single escaped tick is literal", "\\`"],
  ["a backslash inside code does not escape the closer", "``deadbeef1\\``"],
])("#203: %s without blocking repair of prose on the same line", async (_, prefix) => {
  const { path, result } = await created([`before ${prefix} and cafebabe2`, "", "**验收判据**：works"]);
  expect(result.code, result.stderr).toBe(0);
  const before = readFileSync(path, "utf8");
  expect((await run(["sync", path, "--fix-hashes", "--require-complete"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before.replace("cafebabe2", "`cafebabe2`"));
});

test("an empty sibling list item breaks the preceding inline-code paragraph", async () => {
  const { path, result } = await created(["* item \\``", "*", "  see #2 `literal`", "", "**验收判据**：works"]);
  expect(result.code, result.stderr).toBe(0);
  const next = await run(["new", path, "--title", "next", "--dry-run", "--json"]);
  expect(JSON.parse(next.stdout).id).toBe("3");
});

test.each([
  ["p <!-- \\`` --> prose <!-- second ` cafebabe2 -->"],
  ['p <i title="\\``">text</i> <!-- second', 'closing `', 'comment text cafebabe2', '-->'],
  ['text ``opened', '\\`` ` cafebabe2'],
].map((lines) => [lines] as const))("hash repair cannot cross the true literal boundary %j", async (lines) => {
  const { path, result } = await created([...lines, "", "**验收判据**：works"]);
  expect(result.code, result.stderr).toBe(0);
  const before = readFileSync(path, "utf8");
  await run(["sync", path, "--fix-hashes"]);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("prose on each side of a paired cross-line code span is repairable", async () => {
  const { path, result } = await created(["prose cafebabe2 \\``start", "more` and deadbeef1", "", "**验收判据**：works"]);
  expect(result.code, result.stderr).toBe(0);
  const before = readFileSync(path, "utf8");
  const fixed = await run(["sync", path, "--fix-hashes", "--require-complete"]);
  expect(fixed.code, fixed.stderr).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before.replace("cafebabe2", "`cafebabe2`").replace("deadbeef1", "`deadbeef1`"));
});

test("#451: a same-kind top-level HTML splice cannot adopt the inserted block", () => {
  const prefix = ["<pre>", "old"], incoming = ["<pre>", "new", "</pre>"], suffix = ["</pre>"];
  expect(appendBoundaryRefusal([...prefix, ...suffix], [...prefix, ...incoming, ...suffix], 2, 3, "1")).toMatchObject({ code: 3 });
});

test("#451: a closed pre protects literal fences but not an unclosed rendered comment", () => {
  expect(bodyEndProblem(["<pre>", "```", "</pre>"])).toBeUndefined();
  expect(bodyEndProblem(["<pre>", "<!-- still open", "</pre>"])).toBe("html");
  expect(bodyEndProblem(["<pre>", "literal"])).toBe("html");
  expect(bodyEndProblem(["> <!-- still open"])).toBe("html");
  expect(bodyEndProblem(["- > <pre>", "  > <!-- still open", "  > </pre>"])).toBe("html");
  expect(bodyEndProblem(["- > <!-- closed --> <!-- still open", "", "**验收判据**：must stay hidden"])).toBe("html");
});

test("#451: an existing mixed comment with a second opener reports the hidden appendix", async () => {
  const { path, result } = await created(["**验收判据**：placeholder"]);
  expect(result.code).toBe(0);
  const source = readFileSync(path, "utf8").replace("**验收判据**：placeholder", "- > <!-- closed --> <!-- still open\n\n**验收判据**：hidden");
  writeFileSync(path, source);
  expect((await checkJson(path)).diagnostics.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: "W266", message: expect.stringContaining("open comment") })]));
  expect((await showJson(path)).criteriaItems).toEqual([]);
});

test("#457: visible text next to inline tags is eligible for reservation and repair, attributes are not", async () => {
  const { path, result } = await created([
    "<b data-id='#3'>see #2</b> cafebabe1", "", "paragraph", "<span>", "cafebabe2", "", "**验收判据**：ok",
  ]);
  expect(result.code).toBe(0);
  const warnings = (await checkJson(path)).diagnostics.warnings as { code: string; id?: string }[];
  expect(warnings.filter(({ code }) => code === "W271").map(({ id }) => id)).toEqual(["2"]);
  const next = await run(["new", path, "--title", "next", "--dry-run", "--json"]);
  expect(JSON.parse(next.stdout).id).toBe("3");
  const preview = await run(["sync", path, "--fix-hashes", "--require-complete", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).toContain("`cafebabe1`");
  expect(preview.stdout).toContain("`cafebabe2`");
});

test("#401: a <pre>-only criteria label is not a label: W261, no criteria items, close refuses without writing", async () => {
  const { path, result } = await created(["**现象**：x", "**根因**：y", "**期望**：z", "<pre>", "**验收判据**：fake", "</pre>"]);
  expect(result.code).toBe(0);
  const report = await checkJson(path);
  expect(report.diagnostics.warnings.map(({ code }: { code: string }) => code)).toContain("W261");
  const shown = await showJson(path);
  expect(shown.criteriaItems ?? []).toEqual([]);
  const before = readFileSync(path, "utf8");
  const close = await run(["close", path, "1", "--status", "已修", "--criteria-from-body", "--dry-run"]);
  expect(close.code).not.toBe(0);
  expect(close.stdout + close.stderr).not.toContain("</pre>");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("#401: <pre>2. fake</pre> after the list is not an item and raises no W268/W281/W290", async () => {
  const { path } = await created(["**现象**：x", "", "**验收判据**：", "", "1. real", "", "<pre>", "2. fake", "</pre>"]);
  expect((await showJson(path)).criteriaItems).toEqual(["real"]);
  const codes = (await checkJson(path)).diagnostics.warnings.map(({ code }: { code: string }) => code);
  for (const code of ["W268", "W281", "W290"]) expect(codes).not.toContain(code);
});

test("#401: a list that resumes after a raw HTML block is still ambiguous (W268), and HTML is never an item", async () => {
  const { path } = await created(["**现象**：x", "", "**验收判据**：", "", "1. 甲", "<pre>", "x", "</pre>", "2. 乙"]);
  expect((await showJson(path)).criteriaItems).toEqual(["甲", "乙"]);
  expect((await checkJson(path)).diagnostics.warnings.map(({ code }: { code: string }) => code)).toContain("W268");
  const close = await run(["close", path, "1", "--status", "已修", "--criteria-from-body", "--dry-run"]);
  expect(close.code).not.toBe(0);
});

test("#401: **状态** inside <pre> is no status line (no E107)", async () => {
  const { result } = await created(["**现象**：x", "", "**验收判据**：", "", "1. ok", "", "<pre>", "**状态**：已修", "</pre>"]);
  expect(result.code).toBe(0);
});

test("#401: a heading inside raw HTML is still refused as body input, and the message names the code fence", async () => {
  const { result } = await created(["**现象**：x", "", "<pre>", "## 示例", "</pre>"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("inside a raw HTML block");
  expect(result.stderr).toContain("code fence");
});

test("an array edited in place after its fences were read gets a visibility of its current length", async () => {
  const { bodyFences, bodyVisibility } = await import("../../src/scan.js");
  const lines = ["**验收判据**：", "", "1. a", "<pre>", "x", "</pre>"];
  const fenced = bodyFences(lines);
  lines.push("", "**补充**：b");
  const seen = bodyVisibility(lines, fenced);
  expect(seen.text).toHaveLength(lines.length);
  expect(seen.html).toEqual([false, false, false, true, true, true, false, false]);
});

test("a fence delimiter inside raw HTML that leaves the body view's fence open is reported (W270), never silent", async () => {
  const path = ledger();
  const text = template.replace("## 附录", "### Issue 1: html fence\n\n<pre>\n```\n</pre>\n\n**验收判据**：\n1. real\n\n```\n\n## 附录")
    .replace(/(\| # \| 状态 \| P \| 摘要 \|\n\|[-| ]+\|\n)/, "$1| 1 | 未决 | P2 | html fence |\n");
  writeFileSync(path, text);
  const codes = (await checkJson(path)).diagnostics.warnings.map(({ code }: { code: string }) => code);
  expect(codes).toContain("W270");
});

test("the issue heading line is not a paragraph: a lone tag right after it starts a raw HTML block", () => {
  expect(view(["### Issue 1: t", "<span>", "x"]).html).toEqual([false, true, true]);
});

test.each(["other ledger:", "<!--"])("an inline tag attribute is neither a ledger source nor a comment: %s", async (attribute) => {
  const { path, result } = await created([`x <b title="${attribute}">see #2</b>`, "", "**验收判据**：ok"]);
  expect(result.code, result.stderr).toBe(0);
  const next = await run(["new", path, "--title", "next", "--dry-run", "--json"]);
  expect(JSON.parse(next.stdout).id).toBe("3");
});
