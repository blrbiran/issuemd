import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writer, archiveWrites } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

const dir = tempDir("issuemd-round42-evidence-entry-");
const bin = fileURLToPath(new URL("../../bin/issuemd.ts", import.meta.url));
const anchor = "issuemd-evidence-2";
const rootCause = "**根因**：宽度写死在 CSS 变量。";

const fixture = writer(dir, (n) => `ledger ${n}.md`, () => canonical);

async function w289(path: string) {
  const result = await run(["check", path, "--json"]);
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout).diagnostics.warnings.filter(({ code }: { code: string }) => code === "W289");
}

const definitionLine = (text: string, definition: string) => text.split("\n").findIndex((line) => line.includes(definition)) + 1;
const advice = (anchor: string, path: string, id: string) =>
  `moved evidence #${anchor} has no link in the ledger; append one with: issuemd body '${path}' ${id} --append --body-file -`;
const manualAdvice = (anchor: string) =>
  `moved evidence #${anchor} has no link in the ledger; move the definition back into its issue body, or re-link it by hand`;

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
    { code: "W289", advisory: false, line, message: advice(anchor, path, "2") },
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

test.skipIf(!archiveWrites)("a moved definition whose link travels into the body frame is not lost", async () => {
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
  expect(await w289(path)).toEqual([{ code: "W289", advisory: false, line: definitionLine(text, missing), message: advice(other, path, "3") }]);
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
    { code: "W289", advisory: false, line: definitionLine(after, `<a id="${anchor}"></a>`), message: expect.stringContaining(`#${anchor} has no link`) },
  ]);
  expect((await run(["check", path, "--strict"])).code).toBe(3);
});


test.each(["prefix#issuemd-evidence-2", "#issuemd-evidence-2-extra", "#issuemd-evidence-2a", "#issuemd-evidence-2.example"])(
  "W289 requires a complete anchor mention: %s", async (mention) => {
    const path = fixture(`${canonical.trimEnd()}\n\n<a id="${anchor}"></a>\n\nSee ${mention}.\n`);
    expect(await w289(path)).toHaveLength(1);
  },
);

test.each([
  `Example \`<a id="${anchor}"></a>\`.`,
  `Example \`text\n<a id="${anchor}"></a>\ntext\`.`,
  `Example \`<a id="${anchor}"></a>\` [证据](#${anchor}).`,
  `<a id="${anchor}"></a> [证据](#${anchor})`,
  `{#${anchor}} [证据](#${anchor})`,
  `<a id="${anchor}"></a> [证据](#${anchor} "标题")`,
  `<a id="${anchor}"></a> [证据](<#${anchor}> '标题')`,
  `### 例子 \`<a id="${anchor}"></a>\``,
  `### Example <tag \`<a id="${anchor}"></a>\``,
  `<a id="${anchor}"></a> [See [details]](#${anchor})`,
])("W289 accepts code examples and same-line links: %s", async (body) => {
  const path = fixture(`${canonical.trimEnd()}\n\n${body}\n`);
  expect(await w289(path)).toEqual([]);
  expect((await run(["check", path, "--strict"])).code).toBe(0);
});

test.each([
  `Example \`first\nlast\` <a id="${anchor}"></a> \`label\``,
  `<pre>\n\` <a id="${anchor}"></a> \`\n</pre>`,
  `An <a title='\`' id="${anchor}" data-x='\`'>anchor</a>.`,
])("a visible definition outside Markdown code is checked: %s", async (body) => {
  const path = fixture(`${canonical.trimEnd()}\n\n${body}\n`);
  expect(await w289(path)).toHaveLength(1);
});

test("a different quoted id does not suppress a literal mention", async () => {
  const path = fixture(`${canonical.trimEnd()}\n\n<a id="${anchor}"></a>\n<a id="issuemd-evidence-3/#${anchor}"></a>\n`);
  expect(await w289(path)).toEqual([expect.objectContaining({ message: expect.stringContaining(`issuemd-evidence-3/#${anchor} has no link`) })]);
});

test.each([`#${anchor}`, `](#${anchor})`, `[bad](#${anchor} not-a-title)`, `![not a link](#${anchor})`])("an incomplete same-line mention does not count: %s", async (mention) => {
  const path = fixture(`${canonical.trimEnd()}\n\n<a id="${anchor}"></a> ${mention}\n`);
  expect(await w289(path)).toHaveLength(1);
});

test("an attribute-style definition is not its own reference", async () => {
  const path = fixture(`${canonical.trimEnd()}\n\n{#${anchor}}\n`);
  expect(await w289(path)).toHaveLength(1);
});

test("an anchor in an inline HTML comment is ignored", async () => {
  const path = fixture(`${canonical.trimEnd()}\n\nExample <!-- <a id="${anchor}"></a> -->\n`);
  expect(await w289(path)).toEqual([]);
});

test.skipIf(!archiveWrites)("a visible definition in a reachable body frame is checked at its pointer", async () => {
  const path = fixture(canonical.replace(rootCause, `${rootCause} <a id="${anchor}"></a>`));
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "x"])).code).toBe(0);
  const text = readFileSync(path, "utf8");
  expect(await w289(path)).toEqual([{
    code: "W289", advisory: false, line: definitionLine(text, "<!-- issuemd:archived kind=body key=2 "), message: manualAdvice(anchor),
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
