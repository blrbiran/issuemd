import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-round42-evidence-entry-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
const bin = fileURLToPath(new URL("../bin/issuemd.ts", import.meta.url));
const anchor = "issuemd-evidence-2";
const rootCause = "**根因**：宽度写死在 CSS 变量。";
let sequence = 0;

function fixture(text = canonical): string {
  const path = join(dir, `ledger ${++sequence}.md`);
  writeFileSync(path, text);
  return path;
}

async function w289(path: string) {
  const result = await run(["check", path, "--json"]);
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout).warnings.filter(({ code }: { code: string }) => code === "W289");
}

const definitionLine = (text: string, definition: string) => text.split("\n").findIndex((line) => line.includes(definition)) + 1;
const advice = (anchor: string, path: string, id: string) =>
  `moved evidence #${anchor} has no link in the ledger; append one with: issuemd body '${path}' ${id} --append --body-file -`;
const manualAdvice = (anchor: string) =>
  `moved evidence #${anchor} has no link in the ledger; move the definition back into its issue body, or re-link it by hand`;

test.each([
  `<a id="${anchor}"></a>`, `<a id='${anchor}'></a>`, `<a id=${anchor}></a>`, `证据 {#${anchor}}`,
])("a bare definition reports W289 at its line: %s", async (definition) => {
  // Even a second occurrence on the definition line does not count.
  const text = canonical.replace(rootCause, `${rootCause} ${definition} #${anchor}`);
  const path = fixture(text);
  expect(await w289(path)).toEqual([{ code: "W289", line: definitionLine(text, definition), id: "2", message: advice(anchor, path, "2") }]);
  const strict = await run(["check", path, "--strict"]);
  expect(strict.code).toBe(3);
  expect(strict.stdout).toContain("--strict fails on: W289 x1");
});

test.each([
  [`证据 {#${anchor}}`, `另一个证据 {#${anchor}}`],
  [`<a id="${anchor}"></a>`, `<a id='${anchor}'></a>`],
  [`<a id="${anchor}"></a>`, `<a id="${anchor}"></a> #${anchor}`],
  [`证据 {#${anchor}}`, `<a id="${anchor}"></a>`],
])("duplicate definitions report once at the first line: %s / %s", async (first, second) => {
  const text = canonical.replace(rootCause, `${rootCause}\n${first}\n${second}`);
  expect(await w289(fixture(text))).toEqual([
    { code: "W289", line: definitionLine(text, first), id: "2", message: expect.stringContaining(`#${anchor} has no link`) },
  ]);
});

test("a mention between duplicate definitions still suppresses W289", async () => {
  const text = canonical.replace(rootCause, `${rootCause}\n证据 {#${anchor}}\nSee #${anchor}.\n<a id="${anchor}"></a>`);
  expect(await w289(fixture(text))).toEqual([]);
});

test("the evidence heading supplies the issue ID independently of the anchor name", async () => {
  const definition = `<a id="${anchor}"></a>`;
  const withIssue7 = canonical.replace("\n\n## 已关闭", "\n| 7 | 未决 | | 证据 |\n\n## 已关闭")
    .replace("| 7–20 |", "| 8–20 |")
    .replace("\n## 附录", "\n### Issue 7: 证据\n\n**验收判据**：能打开证据。\n\n## 附录");
  const text = `${withIssue7.trimEnd()}\n\n### Evidence from Issue #7\n\n${definition}\n`;
  const path = fixture(text);
  expect(await w289(path)).toEqual([
    { code: "W289", line: definitionLine(text, definition), id: "7", message: advice(anchor, path, "7") },
  ]);
});

test("the last definition line before the next evidence heading still belongs to its section", async () => {
  const definition = `{#${anchor}}`;
  const text = `${canonical.trimEnd()}\n\n### Evidence from Issue #2\n\n${definition}\n### Evidence from Issue #3\n`;
  const path = fixture(text);
  expect(await w289(path)).toEqual([
    { code: "W289", line: definitionLine(text, definition), id: "2", message: advice(anchor, path, "2") },
  ]);
});

test.each([
  ["in an unrelated H3", `### Evidence from Issue #2\n\n### 其他\n\n{#${anchor}}`, `{#${anchor}}`],
  ["under an H4", `### Evidence from Issue #2\n\n#### 其他\n\n{#${anchor}}`, `{#${anchor}}`],
  ["on the heading line in braces", `### Evidence from Issue #2 {#${anchor}}`, `{#${anchor}}`],
  ["on the heading line in HTML", `### Evidence from Issue #2 <a id="${anchor}"></a>`, `id="${anchor}"`],
  ["above the first evidence heading", `{#${anchor}}\n\n### Evidence from Issue #2`, `{#${anchor}}`],
  ["in another appendix", `### Evidence from Issue #2\n\n## 附录\n\n{#${anchor}}`, `{#${anchor}}`],
])("an appendix definition %s gets manual repair advice", async (_position, evidence, definition) => {
  const text = `${canonical.trimEnd()}\n\n${evidence}\n`;
  expect(await w289(fixture(text))).toEqual([
    { code: "W289", line: definitionLine(text, definition), message: manualAdvice(anchor) },
  ]);
});

test.each(["1", "999"])("an appendix heading for non-writable issue #%s gives manual advice", async (id) => {
  const definition = `<a id="${anchor}"></a>`;
  const text = `${canonical.trimEnd()}\n\n### Evidence from Issue #${id}\n\n${definition}\n`;
  const path = fixture(text);
  expect(await w289(path)).toEqual([
    { code: "W289", line: definitionLine(text, definition), id, message: manualAdvice(anchor) },
  ]);
  const strict = await run(["check", path, "--strict"]);
  expect(strict.code).toBe(3);
  expect(strict.stdout).toContain("--strict fails on: W289 x1");
});

test.each([
  "| 2 | 未决 | P1 | 侧栏宽度不可调 |\n| 2 | 未决 | P1 | 侧栏宽度不可调 |",
  "| 2, 8 | 未决 | P1 | 侧栏宽度不可调 |",
])("an ambiguous or shared open row gives manual advice: %s", async (rows) => {
  const definition = `<a id="${anchor}"></a>`;
  const ledger = canonical.replace("| 2 | 未决 | P1 | 侧栏宽度不可调 |", rows);
  const text = `${ledger.trimEnd()}\n\n### Evidence from Issue #2\n\n${definition}\n`;
  const result = await run(["check", fixture(text), "--json"]);
  const warnings = JSON.parse(result.stdout).warnings.filter(({ code }: { code: string }) => code === "W289");
  expect(warnings).toEqual([
    { code: "W289", line: definitionLine(text, definition), id: "2", message: manualAdvice(anchor) },
  ]);
});

test.each(["issuemd-evidence-custom", "issuemd-evidence-a:b"])("an anchor can have a custom name: %s", async (name) => {
  for (const definition of [`<a id="${name}"></a>`, `<a id='${name}'></a>`, `<a id=${name}></a>`, `{#${name}}`]) {
    const text = canonical.replace(rootCause, `${rootCause} ${definition}`);
    const path = fixture(text);
    expect(await w289(path)).toEqual([
      { code: "W289", line: definitionLine(text, definition), id: "2", message: advice(name, path, "2") },
    ]);
  }
});

test.each(['"', "'"])("a quoted id keeps its NBSP and the rest of its value: %s", async (quote) => {
  const name = `${anchor} tail`;
  const definition = `<a id=${quote}${name}${quote}></a>`;
  const text = canonical.replace(rootCause, `${rootCause} ${definition}`);
  const path = fixture(text);
  expect(await w289(path)).toEqual([
    { code: "W289", line: definitionLine(text, definition), id: "2", message: advice(name, path, "2") },
  ]);
});

test("the W289 repair command appends a link on stdin and clears the warning", async () => {
  const definition = `<a id="${anchor}"></a>`;
  const body = canonical.replace(rootCause, `**根因**：[移动证据](#${anchor})`);
  const text = `${body.trimEnd()}\n\n### Evidence from Issue #2\n\n${definition}\n`;
  const path = fixture(text);
  expect(await w289(path)).toEqual([]);
  const args = ["body", path, "2", "--drop-block", "根因"];
  const preview = await run([...args, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  const applied = await run([...args, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
  expect(applied.code).toBe(0);
  const warnings = await w289(path);
  const line = definitionLine(readFileSync(path, "utf8"), definition);
  expect(warnings).toEqual([
    { code: "W289", line, id: "2", message: advice(anchor, path, "2") },
  ]);
  expect((await run(["check", path, "--strict"])).code).toBe(3);

  const command = warnings[0].message.split("append one with: ")[1];
  // Replay the printed command with this checkout's CLI behind the issuemd name.
  const script = `bin=$1\nissuemd() { "$0" "$bin" "$@"; }\n${command}`;
  const append = spawnSync("sh", ["-c", script, process.execPath, bin], {
    input: `**证据入口**：[移动证据](#${anchor})\n`, encoding: "utf8",
  });
  expect({ code: append.status, error: append.status === 0 ? "" : append.stderr }).toEqual({ code: 0, error: "" });
  expect(await w289(path)).toEqual([]);
  expect((await run(["check", path, "--strict"])).code).toBe(0);
});

test.each([true, false])("deleting the last link leaves the JSON receipt warning-free (dry-run: %s)", async (dryRun) => {
  const path = fixture();
  expect((await run(["body", path, "2", "--move-evidence", "根因"])).code).toBe(0);
  const args = ["body", path, "2", "--drop-block", "根因", "--json"];
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const applied = dryRun ? preview : await run([...args, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
  expect(applied.code).toBe(0);
  expect(JSON.parse(applied.stdout).warnings).toEqual([]);
  if (!dryRun) {
    expect(await w289(path)).toHaveLength(1);
    expect((await run(["check", path, "--strict"])).code).toBe(3);
  }
});

test.each([
  ["a fenced example", `~~~\n[example](#${anchor})\n~~~`],
  ["prose ending in punctuation", `See #${anchor}.`],
])("a mention only in %s suppresses W289 (raw counting)", async (_name, mention) => {
  const path = fixture(`${canonical.trimEnd()}\n\n<a id="${anchor}"></a>\n\n${mention}\n`);
  expect(await w289(path)).toEqual([]);
  expect((await run(["check", path, "--strict"])).code).toBe(0);
});

test("only the unmentioned anchor is reported when another anchor keeps its link", async () => {
  const other = "issuemd-evidence-3";
  const missing = `<a id="${other}"></a>`;
  const text = canonical.replace(rootCause, `${rootCause} [证据](#${anchor})`).trimEnd() +
    `\n\n<a id="${anchor}"></a>\n${missing}\n`;
  const path = fixture(text);
  expect(await w289(path)).toEqual([{ code: "W289", line: definitionLine(text, missing), message: manualAdvice(other) }]);
});
