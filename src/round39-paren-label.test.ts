import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 39 §4.6 + §12 item 6 (#239): a whole line `**X**（…）` with nothing
// after the closing parenthesis is a label, named and classified exactly like
// `**X**（…）：`, except inside a criteria block, where it stays content.

const dir = mkdtempSync(join(tmpdir(), "issuemd-round39-paren-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const fixtureText = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");
const canonical = fixtureText("canonical-clean.md");
const issue2 = "**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死在 CSS 变量。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n";
let sequence = 0;
/** A ledger whose #2 body is `body`, written as bytes (no write verb in between). */
function ledger(body: string): string {
  if (!canonical.includes(issue2)) throw new Error("fixture changed");
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, canonical.replace(issue2, body));
  return path;
}
type Shown = { labels: Record<string, string>; criteriaItems: string[] };
async function show(body: string): Promise<Shown> {
  const result = await run(["show", ledger(body), "2", "--json"]);
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout);
}
type Warning = { code: string; message: string; id?: string; line: number };
async function warnings(body: string): Promise<Warning[]> {
  return (JSON.parse((await run(["check", ledger(body), "--json"])).stdout).warnings as Warning[]).filter(({ id }) => id === "2");
}
const criteria = "\n**验收判据**：\n\n1. a\n";

test("paren label without colon is a label", async () => {
  const bare = await show(`**背景**：p\n\n**现场**（真实环境，r72）\n正文\n${criteria}`);
  expect(Object.keys(bare.labels)).toContain("现场（真实环境，r72）");
  expect(bare.labels["现场（真实环境，r72）"]).toBe("正文");
  expect(bare.labels["背景"]).toBe("p");
  const colon = await show(`**背景**：p\n\n**现场**（真实环境，r72）：正文\n${criteria}`);
  expect(Object.keys(bare.labels)).toEqual(Object.keys(colon.labels));
  // Half-width parentheses and nested notes take the same path.
  const half = await show(`**背景**：p\n\n**现场**(r72)\n正文\n${criteria}`);
  expect(Object.keys(half.labels)).toEqual(["背景", "现场(r72)", "验收判据"]);
});

test("paren label without colon anchors --label and --before", async () => {
  const path = ledger(`**背景**：p\n\n**现场**（真实环境，r72）\n正文\n${criteria}`);
  const label = await run(["show", path, "2", "--label", "现场（真实环境，r72）"]);
  expect(label.code).toBe(0);
  expect(label.stdout).toContain("正文");
  const note = join(dir, "note.md");
  writeFileSync(note, "**复核记录**：插在现场之前。\n");
  const before = await run(["body", path, "2", "--append", "--before", "现场（真实环境，r72）", "--body-file", note]);
  expect(before.code).toBe(0);
  expect(readFileSync(path, "utf8")).toMatch(/\*\*复核记录\*\*：插在现场之前。[^\n]*\n\n\*\*现场\*\*（真实环境，r72）\n/u);
});

test("criteria label with paren opens criteria, classified like the colon form", async () => {
  // Same function as `**验收判据**（全局）：` — a qualified criteria label, not
  // the canonical one, so `criteriaItems` and W261 match the colon form.
  const bareBody = "**验收判据**（全局）\n\n1. a\n2. b\n";
  const colonBody = "**验收判据**（全局）：\n\n1. a\n2. b\n";
  const bare = await show(bareBody);
  const colon = await show(colonBody);
  expect(bare.labels).toEqual({ "验收判据（全局）": "1. a；2. b" });
  expect(bare.labels).toEqual(colon.labels);
  expect(bare.criteriaItems).toEqual(colon.criteriaItems);
  const bareWarnings = await warnings(bareBody);
  expect(bareWarnings.map(({ code, message }) => [code, message])).toEqual(
    (await warnings(colonBody)).map(({ code, message }) => [code, message]));
  expect(bareWarnings.find(({ code }) => code === "W261")!.message).toContain("rename **验收判据（全局）** to **验收判据**");
  // It opens a criteria block: a colon-less paren line inside it is content.
  const nested = await show("**验收判据**：x\n\n**复核记录**：r\n\n**追加判据**（全局）\n\n- a\n**注**（补充）\n- b\n");
  expect(Object.keys(nested.labels)).toEqual(["验收判据", "复核记录", "追加判据（全局）"]);
  expect(nested.labels["追加判据（全局）"]).toBe("a **注**（补充）；b");
  // Inside a criteria block even a criteria-named paren line is content.
  const inside = await show("**验收判据**：x\n\n**追加判据**（全局）\n\n- a\n");
  expect(Object.keys(inside.labels)).toEqual(["验收判据"]);
});

test("inside a criteria block the paren line stays content", async () => {
  const blank = await show("**验收判据**：\n\n1. a\n\n**注**（补充）\n\n2. b\n");
  expect(Object.keys(blank.labels)).toEqual(["验收判据"]);
  expect(blank.criteriaItems).toEqual(["a", "**注**（补充）", "b"]);
  const tight = await show("**验收判据**：\n\n1. a\n**注**（补充）\n2. b\n");
  expect(Object.keys(tight.labels)).toEqual(["验收判据"]);
  expect(tight.criteriaItems).toEqual(["a **注**（补充）", "b"]);
  // A supplement criteria label is a criteria block too.
  const supplement = await show("**验收判据**：x\n\n**追加判据**：\n- y\n**注**（补充）\n- z\n");
  expect(Object.keys(supplement.labels)).toEqual(["验收判据", "追加判据"]);
  // After the criteria block has ended (blank line + prose, no list resumes),
  // the paren line is outside it and is a label again.
  const ended = await show("**验收判据**：\n\n1. a\n\n说明。\n\n**现场**（x）\n正文\n");
  expect(ended.criteriaItems).toEqual(["a"]);
  expect(Object.keys(ended.labels)).toEqual(["验收判据", "现场（x）"]);
  // A paren line under a non-criteria label is a label.
  const outside = await show("**验收判据**：\n\n1. a\n\n**复核记录**：r\n**现场**（x）\n正文\n");
  expect(Object.keys(outside.labels)).toEqual(["验收判据", "复核记录", "现场（x）"]);
  expect(outside.labels["复核记录"]).toBe("r");
});

test("label forms that were already labels or content are unchanged", async () => {
  expect((await show(`**现场**：正文${criteria}`)).labels["现场"]).toBe("正文");
  expect((await show(`**现场**\n正文\n${criteria}`)).labels["现场"]).toBe("正文");
  const nested = await show(`**复核**（第二轮（离线））：通过\n${criteria}`);
  expect(nested.labels["复核（第二轮（离线））"]).toBe("通过");
  const nestedBare = await show(`**复核**（第二轮（离线））\n通过\n${criteria}`);
  expect(nestedBare.labels["复核（第二轮（离线））"]).toBe("通过");
  // Text after the closing parenthesis keeps it a sentence of the block.
  const trailing = await show(`**背景**：p\n**现场**（x）说明\n${criteria}`);
  expect(Object.keys(trailing.labels)).toEqual(["背景", "验收判据"]);
  // Fenced examples are content.
  const fenced = await show(`**背景**：p\n\n\`\`\`md\n**现场**（真实环境）\n\`\`\`\n${criteria}`);
  expect(Object.keys(fenced.labels)).toEqual(["背景", "验收判据"]);
  expect(fenced.labels["背景"]).toContain("**现场**（真实环境）");
});

test("criteria input refuses a paren line only where it would split the block", async () => {
  // One line becomes inline text after `**验收判据**：`; unchanged from round 38.
  const path = ledger(issue2);
  const inline = await run(["criteria", path, "2", "--criteria", "**注**（补充）", "--dry-run"]);
  expect(inline.code).toBe(0);
});

test("W261 names an unreadable criteria line", async () => {
  const found = (await warnings("**背景**：p\n\n**验收判据**（全局）说明文字\n\n1. a\n")).filter(({ code }) => code === "W261");
  expect(found).toHaveLength(1);
  // Body line 4 of #2 in the fixture is ledger line 58.
  expect(found[0]!.line).toBe(58);
  expect(found[0]!.message).toContain("L58");
  expect(found[0]!.message).toContain("**验收判据**（全局）说明文字");
});

test("open criteria item counts in fixtures are not lower than round 38", async () => {
  // Counted with the round 38 build (a7f53da) on 2026-12-02.
  const baseline: Record<string, Record<string, number>> = {
    "canonical-clean.md": { "2": 1, "3": 1, "4": 1 },
    "crlf-bom.md": { "2": 1, "3": 1, "4": 1 },
    "cafe-shaped.md": { "2": 1 },
    "orca-shaped.md": { "21": 1, "22": 1 },
  };
  for (const [name, counts] of Object.entries(baseline)) {
    const path = join(dir, `fixture-${name}`);
    writeFileSync(path, fixtureText(name));
    if (name.endsWith("-shaped.md")) expect((await run(["adopt", path])).code).toBe(0);
    const listed = JSON.parse((await run(["list", path, "--json", "--with-body"])).stdout) as { issues: { id: string; criteriaItems?: string[] }[] };
    const got = Object.fromEntries(listed.issues.filter(({ criteriaItems }) => criteriaItems).map(({ id, criteriaItems }) => [id, criteriaItems!.length]));
    for (const [id, count] of Object.entries(counts)) expect(got[id]!).toBeGreaterThanOrEqual(count);
  }
});
