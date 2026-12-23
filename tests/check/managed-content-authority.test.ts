import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writerInDirs } from "../kit.js";

const fixture = writerInDirs(tempDir("issuemd-content-authority-"), "ledger.md", canonical);
const guideBegin = "<!-- issuemd:guide:begin -->";
const guideEnd = "<!-- issuemd:guide:end -->";
const guideExample = `${guideBegin}\n| old | old |\n${guideEnd}`;
const hidden = (example: string) => `<div>\n${example}\n</div>\n\n`;
const codes = async (path: string) => {
  const { stdout } = await run(["check", path, "--json"]);
  return JSON.parse(stdout).diagnostics as { errors: { code: string; line: number }[]; warnings: { code: string }[] };
};

test.each([["<!--", "-->"], ["<div>", "</div>"]])("#467: apparent issue rows in a literal block do not make an index table (%s)", async (start, end) => {
  const sample = `${start}\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 99 | 未决 | P2 | quoted row |\n${end}\n\n`;
  const text = canonical.replace("## 已关闭", `${sample}## 已关闭`);
  const path = fixture(text);
  expect((await codes(path)).errors).toEqual([]);
  expect((await run(["show", path, "99", "--json"])).code).toBe(1);
  const legacyTaken = await run(["new", path, "--id", "99", "--title", "real", "--dry-run"]);
  expect(legacyTaken.code).toBe(2);
  expect(legacyTaken.stderr).toContain("reserved");
  const next = await run(["new", path, "--title", "next real", "--dry-run", "--json"]);
  expect(JSON.parse(next.stdout).id).toBe("100");
  const legacy = fixture(text.replace("## 索引", "## 待处理").replace("|---|---|---|---|\n| 99", "| 99"));
  const adopted = await run(["adopt", legacy]);
  expect(adopted.code).toBe(0);
  const landed = readFileSync(legacy, "utf8");
  expect(landed).not.toContain("### Issue 99");
  expect(landed).toContain(sample.replace("|---|---|---|---|\n", "").trimEnd());
  const notes = fixture(`${canonical}\n## Notes\n\n${sample.replace("|---|---|---|---|\n", "")}`);
  expect((await codes(notes)).errors.map(({ code }) => code)).not.toContain("E122");
  expect((await run(["sync", notes, "--fix-tables", "--dry-run"])).stdout).toContain("(no changes)");
});

test("#462 diagnostics and adopt share visible status labels", async () => {
  const hiddenStatus = "<pre>\n**状态**：示例\n</pre>";
  const hiddenComment = "<!--\n**状态**：注释示例\n-->";
  const source = canonical.replace("**根因**：宽度写死在 CSS 变量。", `**状态：**已修\n\n${hiddenStatus}\n\n${hiddenComment}\n\n**根因**：宽度写死在 CSS 变量。`);
  const path = fixture(source);
  const reported = (await codes(path)).errors.filter(({ code }) => code === "E107");
  expect(reported.map(({ line }) => source.split("\n")[line - 1])).toEqual(["**状态：**已修"]);
  const result = await run(["adopt", path]);
  expect(result.code, result.stderr).toBe(0);
  const after = readFileSync(path, "utf8");
  expect(after).not.toContain("**状态：**已修");
  expect(after).toContain(hiddenStatus);
  expect(after).toContain(hiddenComment);
});

test("#469 refuses to sync the only guide when its begin/end are raw HTML", async () => {
  const path = fixture(canonical.replace(`${guideBegin}\n`, `<div>\n${guideBegin}\n`).replace(guideEnd, `${guideEnd}\n</div>`));
  const before = readFileSync(path, "utf8");
  expect((await codes(path)).errors.map(({ code }) => code)).toContain("E112");
  expect((await run(["sync", path, "--guide", "--dry-run"])).code).toBe(3);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("#469 an extra hidden pair cannot invalidate a genuine guide or status declaration", async () => {
  const example = hidden(`${guideExample}\n\`## Missing\``);
  const text = canonical.replace("## 状态口径", `${example}## 状态口径`)
    .replace("## 索引", `${hidden("<!-- issuemd:statuses:begin english -->\n<!-- issuemd:statuses:end -->")}## 索引`);
  const path = fixture(text);
  const diagnostics = await codes(path);
  expect(diagnostics.errors).toEqual([]);
  expect(diagnostics.warnings.map(({ code }) => code)).not.toContain("W203");
  const preview = await run(["sync", path, "--guide", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).not.toContain("-| old | old |");
  expect(preview.stdout).not.toContain("+| Status | Class |");
});

test("#469 W203 names visible code references, not backticks in attributes or literal blocks", async () => {
  const cases = [
    '<b title="`## Attribute`">``## Outside``</b>', "",
    "\\`## Escaped\\`", "", "``prefix `## Nested` suffix``", "",
    "> <!-- draft", "> `## QuoteComment`", "> -->", "",
    "- ~~~", "  `## ListFence`", "  ~~~", "",
    "`## HiddenTarget`", "",
  ];
  const source = canonical.replace(guideEnd, `| Reference | \`## Inside\` |\n${guideEnd}\n\n${cases.join("\n")}`) +
    "\n<pre>\n## HiddenTarget\n</pre>\n";
  const path = fixture(source);
  const result = JSON.parse((await run(["check", path, "--json"])).stdout);
  const refs = result.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W203");
  expect(refs.map(({ message }: { message: string }) => message)).toEqual([
    expect.stringContaining("## Inside. this row is inside"),
    expect.stringContaining("## Outside. this line is outside"),
  ]);
  expect(result.diagnostics.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: "W292" })]));
  expect(readFileSync(path, "utf8")).toBe(source);
});

test("#469 an active guide pair does not authorize deletion of a literal example within it", async () => {
  const text = canonical.replace(guideEnd, `${hidden("| example | example |")}${guideEnd}`);
  const path = fixture(text);
  expect((await run(["sync", path, "--guide", "--dry-run"])).code).toBe(3);
  expect(readFileSync(path, "utf8")).toBe(text);
});

test("#469 legacy adopt keeps hidden guide markers and their payload, even alongside a real pair", async () => {
  const text = canonical.replace("## 索引", "## 待处理")
    .replace("## 状态口径", `${hidden(guideExample)}## 状态口径`);
  const path = fixture(text);
  const adopted = await run(["adopt", path]);
  expect(adopted.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(hidden(guideExample).trimEnd());
});

test("a second live guide is never eligible for refresh", async () => {
  const path = fixture(canonical.replace("## 状态口径", `## 怎么用\n\n${guideExample}\n\n## 状态口径`));
  expect((await run(["sync", path, "--guide", "--dry-run"])).code).toBe(3);
});

test.each(["    <!-- example -->", "prose <!-- example --> text", "ordinary prose"])("guide refresh refuses non-table user content: %s", async (line) => {
  const path = fixture(canonical.replace(guideEnd, `\n${line}\n\n${guideEnd}`));
  expect((await run(["sync", path, "--guide", "--dry-run"])).code).toBe(3);
});

test("legacy adopt does not demote literal headings in a body", async () => {
  const literal = "<pre>\n#### Hidden source heading\n</pre>";
  const path = fixture(canonical.replace("## 索引", "## 待处理").replace("**验收判据**：重启后保持上次宽度。", `${literal}\n\n**验收判据**：重启后保持上次宽度。`));
  const before = readFileSync(path, "utf8");
  const result = await run(["adopt", path]);
  expect(result.code).toBe(3);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("#467 a hidden legacy table reserves a suffix without forcing adoption or creating an issue", async () => {
  const sample = "<!--\n| # | 状态 | P | 摘要 |\n|---|---|---|---|\n| 99a | 未决 | P2 | preserved example |\n-->\n\n";
  const path = fixture(canonical.replace("## 已关闭", `## 待处理\n\n${sample}## 已关闭`));
  expect((await codes(path)).errors).toEqual([]);
  expect((await run(["show", path, "99a", "--json"])).code).toBe(1);
  const allocation = await run(["new", path, "--id", "99a", "--title", "new", "--dry-run"]);
  expect(allocation.code).toBe(2);
  expect(allocation.stderr).toContain("reserved");
  const next = await run(["new", path, "--title", "automatic", "--dry-run", "--json"]);
  expect(JSON.parse(next.stdout).id).toBe("100");
});

test.each([false, true])("#451: a newly recognized literal fence does not release a historical table ID (with heading: %s)", async (withHeading) => {
  const literal = `- ~~~text\n${withHeading ? "  ## 索引\n" : ""}  | # | 状态 | P | 摘要 |\n  |---|---|---|---|\n  | 99 | 未决 | P2 | historical |\n  ~~~\n\n`;
  const source = canonical.replace("## 已关闭", `${literal}## 已关闭`);
  const path = fixture(source);
  expect((await codes(path)).errors).toEqual([]);
  const next = await run(["new", path, "--title", "automatic", "--dry-run", "--json"]);
  expect(next.code, next.stderr).toBe(0);
  expect(JSON.parse(next.stdout).id).toBe("100");
  const reused = await run(["new", path, "--title", "explicit", "--id", "99", "--dry-run"]);
  expect(reused.code).toBe(2);
  expect(reused.stderr).toContain("reserved");
  expect(readFileSync(path, "utf8")).toBe(source);
});

test("#451: a textarea inserted in another body cannot release a historical free-form ID", async () => {
  const historical = "- ~~~text\n  | # | Description |\n  |---|---|\n  | 21 | historical |\n  ~~~\n\n";
  const source = canonical.replace("### Issue 4:", `${historical}### Issue 4:`);
  const path = fixture(source);
  const draft = fixture("<textarea>\n```\n</textarea>\n");
  const claim = () => run(["new", path, "--id", "21", "--title", "explicit", "--dry-run"]);
  expect((await claim()).code).toBe(2);
  const appended = await run(["body", path, "2", "--append", "--body-file", draft]);
  expect(appended.code, appended.stderr).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(historical);
  expect((await claim()).code).toBe(2);
  const next = await run(["new", path, "--title", "automatic", "--dry-run", "--json"]);
  expect(JSON.parse(next.stdout).id).toBe("22");
});

test("#451: newly recognized quoted HTML does not release old prose reservations", async () => {
  const literal = "> <pre>\n> See #21\n> </pre>\n\n";
  const path = fixture(canonical.replace("### Issue 4:", `${literal}### Issue 4:`));
  const next = await run(["new", path, "--title", "automatic", "--dry-run", "--json"]);
  expect(next.code, next.stderr).toBe(0);
  expect(JSON.parse(next.stdout).id).toBe("22");
});

test("#451: a corrected pre fence cannot erase a reference in the old body scope", async () => {
  const source = canonical.replace("### Issue 3:", "<pre>\n```\n## Notes\n</pre>\n\n```\n### Issue 3:")
    .replace("### Issue 4:", "See #21.\n\n```\n\n### Issue 4:");
  const path = fixture(source);
  const { warnings } = await codes(path);
  expect(warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: "W271", id: "21" })]));
  expect(readFileSync(path, "utf8")).toBe(source);
});

test("#451: legacy explicitly local reference wins when a new scope forgets its source", async () => {
  const excerpt = ["参见本台账", "<pre>", "```", "### Issue 31: example", "</pre>", "```", "```text", "```", "参见 #50。"].join("\n");
  const source = canonical.replace("### Issue 3:", `${excerpt}\n\n### Issue 3:`);
  const file = fixture(source);
  const explicit = await run(["new", file, "--id", "50", "--title", "Claim deliberately", "--dry-run"]);
  expect(explicit.stderr).toContain("registers #50 referenced");
});

test("hidden duplicate status headings do not make the live vocabulary unusable", async () => {
  const example = hidden("## 状态口径\n<!-- issuemd:statuses:begin english -->\n<!-- issuemd:statuses:end -->");
  const path = fixture(canonical.replace("## 索引", `${example}## 索引`));
  expect((await run(["new", path, "--title", "next", "--dry-run"])).code).toBe(0);
});
