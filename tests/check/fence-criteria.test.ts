import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, tempDir } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 38 batch 1: #124 criterion 4, a fence after the criteria list.

const dir = tempDir("issuemd-r38-fence-criteria-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
let seq = 0;
const write = (name: string, text: string) => { const p = join(dir, name); writeFileSync(p, text); return p; };
async function ledgerWith(body: string): Promise<string> {
  const path = write(`${++seq}.md`, template);
  const bodyFile = write(`b-${++seq}.md`, body);
  expect((await run(["new", path, "--title", "t1", "--body-file", bodyFile])).code).toBe(0);
  return path;
}

// #124 criterion 4: a fence right after the criteria list.
const listBody = "**现象**\n\nx\n\n**验收判据**\n\n1. 甲。\n2. 乙。\n";
const fence = "```text\n  code line  \n```";
const fenceBody = `${listBody}\n${fence}\n`;

test("#124 a fence after the criteria list is reported as W268", async () => {
  const path = await ledgerWith(fenceBody);
  const checked = await run(["check", path]);
  expect(checked.stdout + checked.stderr).toContain("W268");
});

test.each([[], ["--criteria-from-body"]])("#124 close refuses the fence-after-list shape and writes nothing (%j)", async (...flags: string[]) => {
  const path = await ledgerWith(fenceBody);
  const before = readFileSync(path, "utf8");
  const closed = await run(["close", path, "1", ...flags]);
  expect(closed.code).toBe(2);
  expect(closed.stderr).toContain("W268");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test.each(["show", "list"])("#124 open %s projects the list before a detached fence", async (command) => {
  const path = await ledgerWith(fenceBody);
  const result = await run(command === "show"
    ? ["show", path, "1", "--json"]
    : ["list", path, "--json", "--with-body", "--fields", "all"]);
  expect(result.code).toBe(0);
  const parsed = JSON.parse(result.stdout);
  const view = command === "show" ? parsed : parsed.issues[0];
  expect(view.criteria).toBe("1. 甲。；2. 乙。");
  expect(view.criteriaItems).toEqual(["甲。", "乙。"]);
  expect(view.criteriaBlocks[0].lines.join("\n")).toContain(fence);
  expect(view.labelBlocks.验收判据.join("\n")).toContain(fence);
});

test("#124 projects a detached tilde fence after a label revealed by a multiline inline comment", async () => {
  const body = "text <!-- comment\n--> **验收判据**：前言。\n\n1. 甲。\n2. 乙。\n\n~~~text\ncode line\n~~~\n";
  const path = await ledgerWith(body);
  const shown = await run(["show", path, "1", "--json"]);
  expect(shown.code).toBe(0);
  const view = JSON.parse(shown.stdout);
  expect(view.criteria).toBe("前言。；1. 甲。；2. 乙。");
  expect(view.criteriaItems).toEqual(["前言。", "甲。", "乙。"]);
  expect(view.body.content).toBe(body.trimEnd());
});

test.each([false, true])("#124 kept close promotes the list and retains fenced bytes (explicit body criteria: %s)", async (explicit) => {
  const path = await ledgerWith(fenceBody);
  const closed = await run(["close", path, "1", "--keep-body", ...(explicit ? ["--criteria-from-body"] : [])]);
  expect(closed.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain(fence);
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(view.criteria).toBe("1. 甲。；2. 乙。");
  expect(view.criteriaItems).toEqual(["甲。", "乙。"]);
  expect(view.body.content).toBe(fenceBody.trimEnd());
  expect((await run(["check", path])).stdout).not.toContain("W274");
});

test("#124 reopening an exact projected kept close leaves the original criteria and fence together", async () => {
  const path = await ledgerWith(fenceBody);
  expect((await run(["close", path, "1", "--keep-body"])).code).toBe(0);
  expect((await run(["reopen", path, "1"])).code).toBe(0);
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(view.body.content).toBe(fenceBody.trimEnd());
  expect(view.criteriaItems).toEqual(["甲。", "乙。"]);
  const replacement = write(`b-${++seq}.md`, listBody);
  const preview = await run(["body", path, "1", "--body-file", replacement, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  expect(JSON.parse(preview.stdout).warnings).toContainEqual(expect.objectContaining({ code: "W276", removed: ["code line"] }));
});

test("#124 a matching cell without its projected record still follows legacy reopen", async () => {
  const path = await ledgerWith(fenceBody);
  const criteria = "1. 甲。；2. 乙。";
  expect((await run(["close", path, "1", "--status", "已修", "--criteria", criteria, "--keep-body"])).code).toBe(0);
  const closed = readFileSync(path, "utf8");
  expect(closed).toContain("criteria-items:v2 id=1");
  writeFileSync(path, closed.replace(/^### 关闭判据记录 #1[^\n]*\n[\s\S]*?^<!-- issuemd:criteria-items:end -->\n/m, ""));
  expect((await run(["reopen", path, "1"])).code).toBe(0);
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(view.body.content).toContain(`**关闭时判据**：${criteria}`);
  expect(view.body.content).toContain(fence);
});

test("#124 an explicitly supplied legacy cell keeps the old closed items", async () => {
  const path = await ledgerWith(fenceBody);
  const criteria = "1. 甲。；2. 乙。；code line";
  expect((await run(["close", path, "1", "--status", "已修", "--criteria", criteria, "--keep-body"])).code).toBe(0);
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(view.criteria).toBe(criteria);
  expect(view.criteriaItems).toEqual(["甲。", "乙。", "code line"]);
  expect(view.criteriaJoined).toBeUndefined();
  const listed = JSON.parse((await run(["list", path, "--closed", "--json", "--with-body", "--fields", "all"])).stdout);
  expect(listed.issues[0]).toMatchObject({ criteria, criteriaItems: ["甲。", "乙。", "code line"] });
});

test("#124 kept close refuses when the same cell would read back legacy fence items", async () => {
  // The legacy cell omits its own label inside a fence, but the items read it.
  const path = await ledgerWith(`${listBody}\n\`\`\`\n**验收判据**\n\`\`\`\n`);
  const before = readFileSync(path, "utf8");
  const closed = await run(["close", path, "1", "--keep-body"]);
  expect(closed.code).toBe(2);
  expect(closed.stderr).toContain("W268");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("#124 body replacement preview still reports the removed fence content", async () => {
  const path = await ledgerWith(fenceBody);
  const replacement = write(`b-${++seq}.md`, listBody);
  const result = await run(["body", path, "1", "--body-file", replacement, "--dry-run", "--json"]);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).warnings).toContainEqual(expect.objectContaining({ code: "W276", removed: ["code line"] }));
  expect(readFileSync(path, "utf8")).toContain(fence);
});

test("#124 a fence inside an item or between items still counts", async () => {
  for (const [body, expected, cell] of [
    ["**验收判据**\n\n1. 运行\n\n   - 嵌套项\n\n     ```\n     cmd\n     ```\n", ["运行", "嵌套项 cmd"], "1. 运行；嵌套项；cmd"],
    ["**验收判据**\n\n1. 运行以下命令\n\n```text\nx\n```\n\n2. 第二项\n", ["运行以下命令 x", "第二项"], "1. 运行以下命令；x；2. 第二项"],
  ] as const) {
    const path = await ledgerWith(`**现象**\n\nx\n\n${body}`);
    const checked = await run(["check", path]);
    expect(checked.stdout).not.toContain("W268");
    const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
    expect(view.criteriaItems).toEqual([...expected]);
    const closed = await run(["close", path, "1", "--keep-body"]);
    expect(closed.code).toBe(0);
    const closedView = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
    expect(closedView.criteria).toBe(cell);
    expect(closedView.criteriaItems).toEqual([...expected]);
  }
});

test("#124 the current projection respects the existing cross-label continuation exemption", async () => {
  const path = await ledgerWith(`**验收判据**\n\n- A\n\n${fence}\n\n**非目标**\n\n- B\n`);
  const checked = await run(["check", path]);
  expect(checked.stdout).not.toContain("W268");
  const shown = await run(["show", path, "1", "--json"]);
  expect(JSON.parse(shown.stdout).criteriaItems).toEqual(["A", "code line"]);
  const closed = await run(["close", path, "1", ...(archiveWrites ? [] : ["--keep-body"])]);
  expect(closed.code).toBe(0);
  const view = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(view.criteria).toBe("A；code line");
  expect(view.criteriaItems).toEqual(["A", "code line"]);
});

test("round 38 review: the W268 note for a fence after the list names the fence, not a bold line", async () => {
  const path = await ledgerWith(fenceBody);
  const shown = await run(["show", path, "1"]);
  expect(shown.stderr).toContain("(W268)");
  expect(shown.stderr).toContain("review whether the fenced text belongs in the criteria");
  expect(shown.stderr).not.toContain("are not criteria");
  expect(shown.stderr).not.toContain("bold line");
});
