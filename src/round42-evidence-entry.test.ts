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
  expect(await w289(path)).toEqual([{ code: "W289", line: definitionLine(text, definition), id: "2", message: manualAdvice(anchor) }]);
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

test.each([
  ["under its evidence heading", "### Evidence from Issue #2"],
  ["under a different evidence heading", "### Evidence from Issue #3"],
  ["after an unrelated Setext heading", "### Evidence from Issue #2\n\n其他\n----"],
  ["after an unrelated ATX heading", "### Evidence from Issue #2\n\n### 其他"],
])("an appendix anchor names its issue %s", async (_position, heading) => {
  const definition = `<a id="${anchor}"></a>`;
  const text = `${canonical.trimEnd()}\n\n${heading}\n\n${definition}\n`;
  const path = fixture(text);
  expect(await w289(path)).toEqual([
    { code: "W289", line: definitionLine(text, definition), message: advice(anchor, path, "2") },
  ]);
});

test("list-fenced headings cannot truncate the appendix for W289", async () => {
  const example = "- 示例\n\n    ~~~\n  ## 附录\n  ## 其他\n    ~~~";
  const definition = `<a id="${anchor}"></a>`;
  const text = `${canonical.trimEnd()}\n\n${example}\n\n${definition}\n`;
  const path = fixture(text);
  expect(await w289(path)).toEqual([
    { code: "W289", line: definitionLine(text, definition), message: advice(anchor, path, "2") },
  ]);
});

test("a list-fenced appendix heading does not make a body definition eligible for a command", async () => {
  const example = "- 示例\n\n    ~~~\n  ## 附录\n    ~~~";
  const definition = `<a id="${anchor}"></a>`;
  const text = canonical.replace("\n## 附录", `\n${example}\n\n${definition}\n\n## 附录`);
  expect(await w289(fixture(text))).toEqual([
    { code: "W289", line: definitionLine(text, definition), message: manualAdvice(anchor) },
  ]);
});

test.each(["issuemd-evidence-custom", "issuemd-evidence-2-2", "issuemd-evidence-02"])(
  "an appendix anchor without an exact open issue ID gets manual advice: %s", async (name) => {
    const definition = `<a id="${name}"></a>`;
    const text = `${canonical.trimEnd()}\n\n### Evidence from Issue #2\n\n${definition}\n`;
    const [warning] = await w289(fixture(text));
    expect(warning).toMatchObject({ code: "W289", line: definitionLine(text, definition), message: manualAdvice(name) });
  },
);

test.each(["2", "999"])("an appendix anchor for non-writable issue #%s gives manual advice", async (id) => {
  const name = `issuemd-evidence-${id}`;
  const definition = `<a id="${name}"></a>`;
  const ledger = canonical.replace("| 2 | 未决 | P1 | 侧栏宽度不可调 |\n", "")
    .replace("| 5 | 决定不改", "| 2 | 已修 | P1 | 侧栏宽度不可调 | 重启后保持上次宽度。 |\n| 5 | 决定不改")
    .replace(/### Issue 2:[\s\S]*?(?=### Issue 3:)/, "");
  const text = `${ledger.trimEnd()}\n\n### Evidence from Issue #${id}\n\n${definition}\n`;
  const path = fixture(text);
  expect(await w289(path)).toEqual([
    { code: "W289", line: definitionLine(text, definition), message: manualAdvice(name) },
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
    { code: "W289", line: definitionLine(text, definition), message: manualAdvice(anchor) },
  ]);
});

test.each(["issuemd-evidence-custom", "issuemd-evidence-a:b"])("an anchor can have a custom name: %s", async (name) => {
  for (const definition of [`<a id="${name}"></a>`, `<a id='${name}'></a>`, `<a id=${name}></a>`, `{#${name}}`]) {
    const text = canonical.replace(rootCause, `${rootCause} ${definition}`);
    const path = fixture(text);
    expect(await w289(path)).toEqual([
      { code: "W289", line: definitionLine(text, definition), id: "2", message: manualAdvice(name) },
    ]);
  }
});

test.each(['"', "'"])("a quoted id keeps its NBSP and the rest of its value: %s", async (quote) => {
  const name = `${anchor} tail`;
  const definition = `<a id=${quote}${name}${quote}></a>`;
  const text = canonical.replace(rootCause, `${rootCause} ${definition}`);
  const path = fixture(text);
  expect(await w289(path)).toEqual([
    { code: "W289", line: definitionLine(text, definition), id: "2", message: manualAdvice(name) },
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
    { code: "W289", line, message: advice(anchor, path, "2") },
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

test("a definition inside an example fence is not a definition", async () => {
  const path = fixture(`${canonical.trimEnd()}\n\n~~~html\n<a id="${anchor}"></a>\n~~~\n`);
  expect(await w289(path)).toEqual([]);
  expect((await run(["check", path, "--strict"])).code).toBe(0);
});

test("a moved definition whose link travels into the body frame is not lost", async () => {
  const path = fixture();
  expect((await run(["body", path, "2", "--move-evidence", "根因"])).code).toBe(0);
  // The default close backs the body up into its archive frame; the link rides
  // into the frozen payload while the anchor stays in 附录.
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "x"])).code).toBe(0);
  expect(await w289(path)).toEqual([]);
  expect((await run(["check", path, "--strict"])).code).toBe(0);
});

test("a genuinely lost entry still fires W289 and fails --strict", async () => {
  const path = fixture();
  expect((await run(["body", path, "2", "--move-evidence", "根因"])).code).toBe(0);
  const args = ["body", path, "2", "--drop-block", "根因"];
  const preview = await run([...args, "--dry-run", "--json"]);
  expect((await run([...args, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged])).code).toBe(0);
  expect(await w289(path)).toHaveLength(1);
  expect((await run(["check", path, "--strict"])).code).toBe(3);
});

test("only the unmentioned anchor is reported when another anchor keeps its link", async () => {
  const other = "issuemd-evidence-3";
  const missing = `<a id="${other}"></a>`;
  const text = canonical.replace(rootCause, `${rootCause} [证据](#${anchor})`).trimEnd() +
    `\n\n<a id="${anchor}"></a>\n${missing}\n`;
  const path = fixture(text);
  expect(await w289(path)).toEqual([{ code: "W289", line: definitionLine(text, missing), message: advice(other, path, "3") }]);
});

test("deleting the first of two moved blocks reports the first anchor only", async () => {
  const path = fixture();
  expect((await run(["body", path, "2", "--move-evidence", "根因"])).code).toBe(0);
  expect((await run(["body", path, "2", "--move-evidence", "期望"])).code).toBe(0);
  const text = readFileSync(path, "utf8");
  // The second anchor's name begins with the first's: `…-2-2` must not count
  // as a link to `…-2`.
  expect(text).toContain(`[移动证据](#${anchor})`);
  expect(text).toContain(`[移动证据](#${anchor}-2)`);
  expect(await w289(path)).toEqual([]);
  const args = ["body", path, "2", "--drop-block", "根因"];
  const preview = await run([...args, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  expect((await run([...args, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged])).code).toBe(0);
  const after = readFileSync(path, "utf8");
  expect(after).not.toContain(`[移动证据](#${anchor})`);
  expect(after).toContain(`[移动证据](#${anchor}-2)`);
  expect(await w289(path)).toEqual([
    { code: "W289", line: definitionLine(after, `<a id="${anchor}"></a>`), message: expect.stringContaining(`#${anchor} has no link`) },
  ]);
  expect((await run(["check", path, "--strict"])).code).toBe(3);
});


test.each(["prefix#issuemd-evidence-2", "#issuemd-evidence-2-extra", "#issuemd-evidence-2a", "#issuemd-evidence-2.example"])(
  "W289 requires a complete anchor mention: %s", async (mention) => {
    const path = fixture(`${canonical.trimEnd()}\n\n<a id="${anchor}"></a>\n\nSee ${mention}.\n`);
    expect(await w289(path)).toHaveLength(1);
  },
);

test("an anchor in an inline HTML comment is ignored", async () => {
  const path = fixture(`${canonical.trimEnd()}\n\nExample <!-- <a id="${anchor}"></a> -->\n`);
  expect(await w289(path)).toEqual([]);
});

test("a visible definition in a reachable body frame is checked at its pointer", async () => {
  const path = fixture(canonical.replace(rootCause, `${rootCause} <a id="${anchor}"></a>`));
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "x"])).code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(await w289(path)).toEqual([{
    code: "W289", line: definitionLine(text, "<!-- issuemd:archived kind=body key=2 "), message: manualAdvice(anchor),
  }]);
});


test.each(["", "<div>Example</div>\n", "<pre>\n"])("HTML does not mask an evidence definition: %j", async (prefix) => {
  const definition = `<a id="${anchor}">Source</a>`;
  const suffix = prefix === "<pre>\n" ? "</pre>\n" : "";
  const path = fixture(`${canonical.trimEnd()}\n\n${prefix}${definition}\n${suffix}`);
  expect(await w289(path)).toHaveLength(1);
  expect((await run(["check", path, "--strict"])).code).toBe(3);
});

test.each(["", "/", ".", '"', "'", "(", " ", "#"])("a bare fragment after %j is a full mention", async (before) => {
  const path = fixture(`${canonical.trimEnd()}\n\n<a id="${anchor}"></a>\n\n${before}#${anchor}\n`);
  expect(await w289(path)).toEqual([]);
});

test.each([
  ["ledger.md", false], ["other.md", true], ["./ledger.md", true], ["sub/ledger.md", true], ["/ledger.md", true],
] as const)("a filename fragment from %s must be a bare same-file link", async (target, warns) => {
  const path = join(dir, "ledger.md");
  writeFileSync(path, `${canonical.trimEnd()}\n\n<a id="${anchor}"></a>\n\n[证据](${target}#${anchor})\n`);
  expect(await w289(path)).toHaveLength(warns ? 1 : 0);
  expect((await run(["check", path, "--strict"])).code).toBe(warns ? 3 : 0);
});
