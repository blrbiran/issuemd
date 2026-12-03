import { afterAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-round42-drop-block-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
const anchor = "issuemd-evidence-1";
const link = `[移动证据](#${anchor})`;
const target = `<a id="${anchor}"></a>`;
const body = "**现象**：甲\n**根因**：乙\n**现场**：复现步骤\n**验收判据**：丙\n";
let sequence = 0;

function fixture(issueBody = body, appendix = "") {
  const path = join(dir, `ledger ${++sequence}'s.md`);
  const text = template
    .replace("## 已关闭", "| 1 | 未决 | | 示例 |\n\n## 已关闭")
    .replace("## 正文\n\n## 附录\n", `## 正文\n\n### Issue 1: 示例\n\n${issueBody}\n## 附录\n${appendix ? `\n${appendix}\n` : ""}`);
  writeFileSync(path, text);
  return path;
}

// Let the shell read back the printed command's arguments, including quoting.
function printedArgs(command: string): string[] {
  return execFileSync("/bin/sh", ["-c", `issuemd() { printf '%s\\0' "$@"; }\n${command}`], { encoding: "utf8" }).split("\0").slice(0, -1);
}

async function preview(path: string, label = "现场") {
  return run(["body", path, "1", "--drop-block", label, "--dry-run"]);
}

test("bare --drop-block refuses without touching bytes and gives a runnable preview", async () => {
  const path = fixture();
  const before = readFileSync(path);
  const r = await run(["body", path, "1", "--drop-block", "根因"]);
  expect(r.code).toBe(2);
  expect(r.stderr).toContain("--drop-block deletes a block; preview with --dry-run, then pass --if-unchanged SNAPSHOT");
  const command = r.stderr.split("\n").find((line) => line.includes("issuemd body ") && line.endsWith("--dry-run"));
  expect(command).toBeDefined();
  expect((await run(printedArgs(command!))).code).toBe(0);
  expect(readFileSync(path)).toEqual(before);
});

test("preview gives nextCommand and the apply drops only the block", async () => {
  const path = fixture();
  const before = readFileSync(path, "utf8");
  const result = await run(["body", path, "1", "--drop-block", "根因", "--dry-run", "--json"]);
  expect(result.code).toBe(0);
  const dry = JSON.parse(result.stdout);
  expect(dry.snapshot).toMatch(/^[0-9a-f]{16}$/);
  expect(dry.ifUnchanged).toBe(dry.snapshot);
  const args = printedArgs(dry.nextCommand);
  expect(args).toEqual(["body", path, "1", "--drop-block", "根因", "--if-unchanged", dry.ifUnchanged]);
  expect(readFileSync(path, "utf8")).toBe(before);
  const applied = await run(args);
  expect(applied.code).toBe(0);
  expect(applied.stderr).toContain("dropped **根因**");
  expect(readFileSync(path, "utf8")).toBe(before.replace("**根因**：乙\n", ""));
});

test("stale snapshot refuses", async () => {
  const path = fixture();
  const dry = JSON.parse((await run(["body", path, "1", "--drop-block", "根因", "--dry-run", "--json"])).stdout);
  const edited = readFileSync(path, "utf8").replace("**现象**：甲", "**现象**：甲改");
  writeFileSync(path, edited);
  expect((await run(["body", path, "1", "--drop-block", "根因", "--if-unchanged", dry.ifUnchanged])).code).toBe(4);
  expect(readFileSync(path, "utf8")).toBe(edited);
});

test("the only link to a moved-evidence anchor blocks the drop until an entry is appended", async () => {
  const path = fixture();
  expect((await run(["body", path, "1", "--move-evidence", "现场"])).code).toBe(0);
  const before = readFileSync(path);
  const r = await preview(path);
  expect(r.code).toBe(3);
  expect(r.stderr).toContain(`**现场** holds the only link to #${anchor}; append a link elsewhere first: issuemd body`);
  const command = r.stderr.split("append a link elsewhere first: ")[1]?.split("; nothing written")[0];
  expect(printedArgs(command!)).toEqual(["body", path, "1", "--append", "--body-file", "-"]);
  expect(readFileSync(path)).toEqual(before);

  const addition = join(dir, "link.md");
  writeFileSync(addition, `**入口**：${link}\n`);
  expect((await run(["body", path, "1", "--append", "--body-file", addition])).code).toBe(0);
  const dry = await preview(path);
  expect(dry.code).toBe(0);
  const applied = await run(printedArgs(dry.stderr.trimEnd().split("\n").at(-1)!.slice("next: ".length)));
  expect(applied.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(`**入口**：${link}`);
  expect(readFileSync(path, "utf8")).toContain(target);
});

test.each([
  ["a fence", `\n\n\`\`\`\n${link}\n\`\`\``],
  ["inline code", `\` ${link} \``],
  ["multiline inline code", `\`example\n${link}\nend\``],
  ["an HTML comment", `<!-- ${link} -->`],
])("a masked mention in %s does not block the drop", async (_name, text) => {
  const path = fixture(`**现场**：内容 ${text}\n\n**验收判据**：可用\n`, target);
  expect((await preview(path)).code).toBe(0);
});

test.each([
  ["an escaped link", `\\${link}`],
  ["an image", `!${link}`],
  ["an external URL", `[记录](https://example.test/#${anchor})`],
  ["an external link title", `[记录](https://example.test "${link}")`],
  ["an HTML attribute", `<span title='<a href="#${anchor}">'>x</span>`],
  ["an HTML link inside an external link title", `[记录](https://example.test '<a href="#${anchor}">example</a>')`],
])("a literal mention in %s is protected too", async (_name, text) => {
  const path = fixture(`**现场**：内容 ${text}\n\n**验收判据**：可用\n`, target);
  const result = await preview(path);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain(`holds the only link to #${anchor}`);
});

test.each([
  ["reference with definition in the same block", `见 [记录][ev]\n\n[ev]: #${anchor}`, target],
  ["HTML link with double quotes", `<a class="sample" href="#${anchor}">x</a>`, `<h3 id=${anchor}>证据</h3>`],
  ["HTML link with single quotes", `<a href='#${anchor}'>x</a>`, `<span id='${anchor}'>证据</span>`],
  ["Markdown link with an angle destination and title", `[记录](<#${anchor}> "证据")`, `### 证据 {#${anchor}}`],
  ["Markdown link with a code span as its label", `[\`记录\`](#${anchor})`, target],
  ["multiline Markdown destination and title", `[记录](\n<#${anchor}> "证据"\n)`, target],
  ["reference whose destination starts on the next line of the block", `[记录][ev]\n\n[ev]:\n  #${anchor}`, target],
  ["real link after a multiline code span", `\`example\n\` ${link} \``, target],
])("the only link is protected for %s", async (_name, text, definition) => {
  const path = fixture(`**现场**：${text}\n\n**验收判据**：可用\n`, definition);
  const result = await preview(path);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain(`holds the only link to #${anchor}`);
});

test.each([
  ["fenced", `\`\`\`\n${link}\n\`\`\``],
  ["inline code", `\`${link}\``],
  ["commented", `<!-- ${link} -->`],
  ["moved evidence payload", `### Evidence from Issue #1\n\n~~~\n${link}\n~~~`],
  ["legacy kept body", `### #2 旧记录（已关闭，正文保留）\n\n${link}`],
  ["blockquote fence", `> ~~~\n> ${link}\n> ~~~`],
  ["raw pre block", `<pre>\n${link}\n</pre>`],
])("a %s copy cannot replace the last visible link", async (_name, copy) => {
  const path = fixture(`**现场**：${link}\n\n**验收判据**：可用\n`, `${target}\n\n${copy}`);
  const result = await preview(path);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain(`holds the only link to #${anchor}`);
});

test.each([
  ["raw pre id", `#${anchor}`, `<pre id="${anchor}">evidence</pre>`],
  ["pre inside a comment", `#${anchor}`, `<!--\n<pre>\n-->\n\n${target}`],
  ["escaped bracket with inner HTML", `\\[<a href="#${anchor}">entry</a>](https://example.test)`, target],
  ["comment backticks next to a code span", `<!-- \` --> \`sample\` #${anchor} \``, target],
])("the only visible literal is protected for %s", async (_name, text, definition) => {
  const path = fixture(`**现场**：${text}\n\n**验收判据**：可用\n`, definition);
  const before = readFileSync(path);
  const result = await preview(path);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain(`holds the only link to #${anchor}`);
  expect(readFileSync(path)).toEqual(before);
});

test.each([
  ["ordinary prose", `another mention of #${anchor}`],
  ["an external image title", `![说明](https://example.test '<a href="#${anchor}">example</a>')`],
])("a retained literal in %s is enough to allow the drop", async (_name, retained) => {
  const path = fixture(`**现场**：${link}\n\n**验收判据**：可用\n`, `${target}\n\n${retained}`);
  expect((await preview(path)).code).toBe(0);
});

test("a remote reference label is not itself a literal occurrence", async () => {
  const path = fixture("**现场**：见 [记录][EVIDENCE  REF]\n\n**验收判据**：可用\n", `${target}\n\n[evidence ref]: <#${anchor}> '记录'`);
  expect((await preview(path)).code).toBe(0);
});

test("a link to an undefined anchor can be dropped", async () => {
  expect((await preview(fixture(`**现场**：${link}\n\n**验收判据**：可用\n`))).code).toBe(0);
});
