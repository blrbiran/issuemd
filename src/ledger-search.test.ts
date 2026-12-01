import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const directory = mkdtempSync(join(tmpdir(), "issuemd-find-"));
const created: string[] = [];
afterAll(() => {
  for (const file of created) unlinkSync(file);
  rmdirSync(directory);
});
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
function temporary(text: string): string {
  const file = join(directory, `${++sequence}.md`);
  writeFileSync(file, text);
  created.push(file);
  return file;
}
async function bodyFile(body: string): Promise<string> {
  const file = temporary(canonical.replace(/^\| (?:5|6|7–20) \|.*\n/gm, ""));
  expect((await run(["body", file, "2", "--body-file", temporary(body)])).code).toBe(0);
  return file;
}

test("prose references reserve exact missing issue IDs during new", async () => {
  // `#5a` is within the bare-reference ceiling (max 4 → 5); `#7a` would be
  // above it and is treated as a historical/foreign reference (dogfood #150).
  const file = await bodyFile("**验收判据**：可用。\n\n参见#5，另见 #5a。\n");
  const before = readFileSync(file, "utf8");
  const checked = JSON.parse((await run(["check", file, "--json"])).stdout);
  expect(checked.warnings.filter(({ code }: { code: string }) => code === "W271").map(({ id }: { id: string }) => id)).toEqual(["5", "5a"]);
  // Round 35 (#171): an explicit --id registers a prose-reserved number and
  // names the reference; default allocation still steps over #5.
  const registered = await run(["new", file, "--title", "新问题", "--id", "5a", "--dry-run"]);
  expect(registered.code).toBe(0);
  expect(registered.stderr).toMatch(/registers #5a referenced at L\d+/);
  expect(readFileSync(file, "utf8")).toBe(before);
  const inserted = await run(["new", file, "--title", "新问题"]);
  expect(inserted.code).toBe(0);
  expect(inserted.stdout.trim()).toBe("6");
});

// Round 35 (#171): a body mentioning the number it is filed under is treated
// the same with and without --id (default allocation always accepted it).
test("a new body citing the number it is filed under is accepted with --id", async () => {
  const file = await bodyFile("**验收判据**：可用。\n");
  const body = temporary("**现象**：历史条目 #5。\n\n**验收判据**：可用。\n");
  expect((await run(["new", file, "--title", "新问题", "--id", "5", "--body-file", body, "--dry-run"])).code).toBe(0);
  expect((await run(["new", file, "--title", "新问题", "--id", "5", "--body-file", body])).code).toBe(0);
});

test("a comment beside a citation and a code example above it do not hide the citation", async () => {
  const file = await bodyFile("**验收判据**：可用。\n\n`literal ](`\n\nSee #5 <!-- note -->\n");
  const inserted = await run(["new", file, "--title", "新问题"]);
  expect(inserted.code).toBe(0);
  expect(inserted.stdout.trim()).toBe("6");
});

test("find skips an archive covered by two overlapping spans of the same row", async () => {
  const file = temporary(`${canonical.trimEnd().replace("| 7–20 |", "| 7–20, 9 |")}\n\n### #9 无记录（已关闭，正文保留）\n\nambiguous archived evidence\n`);
  const found = JSON.parse((await run(["find", file, "ambiguous archived evidence", "--json"])).stdout);
  expect(found.diagnostics.errors).toContainEqual(expect.objectContaining({ code: "E103" }));
  expect(found.matches).toEqual([]);
});

test("a malformed archive cannot reserve IDs from an uncertain payload boundary", async () => {
  const file = await bodyFile("**验收判据**：可用。\n");
  const source = readFileSync(file, "utf8");
  const malformed = temporary(`${source.trimEnd()}\n\n### #1 登录页闪烁（已关闭，正文保留）\n<!-- issuemd:kept-body:v3 -->\n<!-- issuemd:kept-body:start -->\n<!-- issuemd:kept-body:lines:3 -->\n### Nested heading\nSee #5.\nThird record.\n\n<!-- issuemd:kept-body:end -->\n`);
  const report = JSON.parse((await run(["check", malformed, "--json"])).stdout);
  expect(report.warnings).toContainEqual(expect.objectContaining({ code: "W269" }));
  expect(report.warnings).not.toContainEqual(expect.objectContaining({ code: "W271", id: "5" }));
});

test("literal # tokens do not reserve numbers", async () => {
  const file = await bodyFile([
    "**验收判据**：可用。", "", "`#5` and \\#5 and https://example.test/#5 and [link](#5)", "", "<!-- #5 -->", "",
    "```md", "#5", "```", "", "<pre>", "#5", "</pre>", "",
  ].join("\n"));
  const result = await run(["new", file, "--title", "新问题"]);
  expect(result.code).toBe(0);
  expect(result.stdout.trim()).toBe("5");
});

test("find records every non-overlapping match using source code point columns", async () => {
  const file = await bodyFile("**验收判据**：可用。\n\n\tÁ🧪X aa aa\n\naaaa\n");
  const found = JSON.parse((await run(["find", file, "aa", "--json"])).stdout);
  expect(found.matches.filter((match: {text:string}) => match.text === "\tÁ🧪X aa aa")).toEqual([
    expect.objectContaining({where: "body", column: 7, columns: [7, 10]}),
  ]);
  expect(found.matches.filter((match: {text:string}) => match.text === "aaaa")).toEqual([
    expect.objectContaining({where: "body", column: 1, columns: [1, 3]}),
  ]);
  const plain = await run(["find", file, "aa"]);
  const positioned = await run(["find", file, "aa", "--positions"]);
  expect(positioned.code).toBe(0);
  expect(positioned.stdout).toContain("\tC7,10\t");
  expect(plain.stdout).not.toContain("\tC7,10\t");
});

test("find maps decoded summary and closed criteria matches to source cells", async () => {
  const line = "  | 5 | 延后 | P1 | A\\|B | A\\|B";
  const file = temporary(canonical.replace(/^\| 5 \|.*$/m, line));
  const pipe = JSON.parse((await run(["find", file, "|", "--json"])).stdout);
  const matches = pipe.matches.filter((match: {id:string}) => match.id === "5");
  expect(matches.map((match: {where:string; columns:number[]}) => [match.where, match.columns])).toEqual([
    ["summary", [21]], ["criteria", [28]],
  ]);
  const word = JSON.parse((await run(["find", file, "A|B", "--json"])).stdout);
  expect(word.matches.filter((match: {id:string}) => match.id === "5").map((match: {columns:number[]}) => match.columns)).toEqual([[19], [26]]);
});

test("find maps escaped pipes with odd and even backslash runs", async () => {
  const odd = " | 5 | 延后 | P1 | A" + "\\".repeat(3) + "|B | 原因 |";
  const file = temporary(canonical.replace(/^\| 5 \|.*$/m, odd));
  const pipe = JSON.parse((await run(["find", file, "|", "--json"])).stdout);
  expect(pipe.matches.filter((hit: {id:string;where:string}) => hit.id === "5" && hit.where === "summary")).toEqual([
    expect.objectContaining({text: "A\\\\|B", column: 22, columns: [22]}),
  ]);
  const slashPipe = JSON.parse((await run(["find", file, "\\\\|B", "--json"])).stdout);
  expect(slashPipe.matches.filter((hit: {id:string;where:string}) => hit.id === "5" && hit.where === "summary")).toEqual([
    expect.objectContaining({column: 19, columns: [19]}),
  ]);
  const even = temporary(canonical.replace(/^\| 5 \|.*$/m, " | 5 | 延后 | P1 | A" + "\\".repeat(2) + "|B | 原因 |"));
  const malformed = JSON.parse((await run(["find", even, "原因", "--json"])).stdout);
  expect(malformed.diagnostics.errors.length).toBeGreaterThan(0);
  expect(malformed.matches.filter((hit: {id:string}) => hit.id === "5")).toEqual([]);
});

test("find classifies a line as a reference even when an earlier match is ordinary text", async () => {
  const file = await bodyFile("**验收判据**：可用。\n\nLiteral # before reference #5.\n");
  const found = JSON.parse((await run(["find", file, "#", "--json"])).stdout);
  expect(found.matches).toContainEqual(expect.objectContaining({ where: "reference", id: "2" }));
});

test("closed batch read finds an archive owned by a non-first ID", async () => {
  const file = temporary(`${canonical.trimEnd().replace("| 7–20 |", "| 7–20, 21 |")}\n\n### #21 无记录（已关闭，正文保留）\n\nHistorical evidence\n`);
  const listed = JSON.parse((await run(["list", file, "--closed", "--json", "--with-body", "--fields", "all"])).stdout);
  const row = listed.issues.find(({ id }: { id: string }) => id === "7–20, 21");
  expect(row.body.id).toBe("21");
  expect(row.body.text).toBe("\nHistorical evidence\n");
  expect(row.body.content).toBe("Historical evidence");
  expect(row.body.content + "\n").toBe((await run(["show", file, "21", "--body-only"])).stdout);
});

test("find returns source owners and source order across summaries, bodies and archives", async () => {
  const file = await bodyFile("**现象**：侧栏宽度不可调，在重启时。\n\n**验收判据**：可用。\n\n关联 #1。\n");
  const original = readFileSync(file, "utf8");
  const appended = `${original.trimEnd()}\n\n### #1 登录页闪烁（已关闭，正文保留）\n\n侧栏宽度不可调，历史复测。\n`;
  const search = temporary(appended);
  const found = await run(["find", search, "侧栏宽度不可调", "--json"]);
  expect(found.code).toBe(0);
  const payload = JSON.parse(found.stdout);
  expect(payload.matches.map(({ id, where }: { id: string; where: string }) => [id, where])).toEqual([["2", "summary"], ["2", "body"], ["1", "archive"]]);
  expect(payload.matches.map(({ line }: { line: number }) => line)).toEqual(payload.matches.map(({ line }: { line: number }) => line).sort((a: number, b: number) => a - b));
  const ref = JSON.parse((await run(["find", search, "#1", "--json"])).stdout);
  expect(ref.matches).toContainEqual(expect.objectContaining({ id: "2", table: "open", where: "reference" }));
  const empty = await run(["find", search, "never found", "--json"]);
  expect(empty.code).toBe(0);
  expect(JSON.parse(empty.stdout)).toEqual(expect.objectContaining({ file: search, snapshot: expect.any(String), diagnostics: expect.any(Object), matches: [] }));
  expect(readFileSync(search, "utf8")).toBe(appended);
});
