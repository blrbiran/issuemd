import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-merge-nearby-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
let sequence = 0;
function ledger(): string {
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, `${template}\n`);
  return path;
}
async function withBody(text: string): Promise<string> {
  const path = ledger();
  const body = join(dir, `body-${++sequence}.txt`);
  writeFileSync(body, text);
  expect((await run(["new", path, "--title", "merge probe", "--body-file", body])).code).toBe(0);
  return path;
}
async function state(path: string) {
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  const shown = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  return {
    codes: (checked.warnings as { code: string }[]).map(({ code }) => code),
    criteria: shown.criteria as string,
    items: (shown.criteriaItems ?? []) as string[],
    text: readFileSync(path, "utf8"),
  };
}

// W264 pointed at `sync --merge-nearby` but the command did not exist, and
// renaming the second block only creates a duplicate label (dogfood #104).
test("merging a supplement with a new item keeps both sets of criteria", async () => {
  const path = await withBody([
    "**现象**：x", "",
    "**验收判据**：", "",
    "1. 甲条。", "",
    "**补充判据**：", "",
    "2. 乙条。", "",
  ].join("\n"));
  expect((await state(path)).codes).toContain("W264");
  const merged = await run(["sync", path, "--merge-nearby"]);
  expect(merged.code).toBe(0);
  const after = await state(path);
  expect(after.codes).not.toContain("W264");
  expect(after.criteria).toContain("甲条");
  expect(after.criteria).toContain("乙条");
  expect(after.text).not.toContain("**补充判据**");
});

test("a pure pointer block is removed without changing the canonical criteria", async () => {
  const path = await withBody([
    "**现象**：x", "",
    "**验收判据**：", "",
    "1. 甲条。", "",
    "**判据（不变）**：第三轮复测，判据不变。", "",
  ].join("\n"));
  const before = await state(path);
  expect((await run(["sync", path, "--merge-nearby"])).code).toBe(0);
  const after = await state(path);
  expect(after.criteria).toBe(before.criteria);
  expect(after.text).not.toContain("判据（不变）");
});

test("multiline no-change pointers can be removed without changing criteria", async () => {
  for (const separator of ["\n", "\n\n"]) {
    const path = await withBody(`**验收判据**：\n\n1. 甲条。\n\n**判据（不变）**${separator}同上。\n\n**复核记录**：保留。\n`);
    const before = await state(path);
    const preview = await run(["sync", path, "--merge-nearby", "--dry-run"]);
    expect(readFileSync(path, "utf8")).toBe(before.text);
    expect(preview.stdout).toContain("判据（不变）");
    expect((await run(["sync", path, "--merge-nearby"])).code).toBe(0);
    const after = await state(path);
    expect(after.criteria).toBe(before.criteria);
    expect(after.text).not.toContain("判据（不变）");
    expect(after.text).toContain("**复核记录**：保留。");
  }
});

test("contradictory pointer lists name the added criterion", async () => {
  const path = await withBody("**验收判据**：\n\n1. 甲条。\n\n**判据（不变）**：\n\n- 新增离线要求。\n");
  const before = readFileSync(path, "utf8");
  const result = await run(["sync", path, "--merge-nearby"]);
  expect(result.stderr).toContain("新增离线要求");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("merge preserves source distinctions and hidden candidates", async () => {
  for (const supplement of [
    "**判据（不变）**\n\n    同上。",
    "**追加判据**（仅 Windows）：\n\n2. 乙条。",
    "**追加判据**：\n\n1. `a  b`",
    "**判据（不变）**：\n\n1. - 甲条。",
    "**追加判据**：\n<!-- 审核记录 -->\n\n**判据（不变）**\n\n同上。",
  ]) {
    const path = await withBody(`**验收判据**：\n\n1. 甲条。\n2. \`a b\`\n\n${supplement}\n`);
    const before = readFileSync(path, "utf8");
    const result = await run(["sync", path, "--merge-nearby"]);
    expect(result.stderr).toContain("skipped #1");
    expect(readFileSync(path, "utf8")).toBe(before);
  }
});

test("qualified supplements retain their conditional meaning", async () => {
  for (const qualifier of ["（仅在启用缓存时）", "(only with cache)"]) {
    const path = await withBody(`**验收判据**：\n\n1. 甲条。\n\n**补充判据${qualifier}**：\n\n2. 乙条。\n`);
    const before = readFileSync(path, "utf8");
    const result = await run(["sync", path, "--merge-nearby"]);
    expect(result.stderr).toContain("skipped #1");
    expect(result.stderr).toContain(qualifier);
    expect(readFileSync(path, "utf8")).toBe(before);
  }
});

test("duplicate list with different paragraph spacing is not deleted", async () => {
  const path = await withBody("**验收判据**：\n\n1. 甲条。\n2. 乙条。\n\n**追加判据**：\n\n1. 甲条。\n\n2. 乙条。\n");
  const before = readFileSync(path, "utf8");
  const result = await run(["sync", path, "--merge-nearby"]);
  expect(result.stderr).toContain("skipped #1");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("merge never deletes a pointer preceding the selected canonical block", async () => {
  const path = await withBody("**验收判据**：\n\n**判据（不变）**\n\n同上。\n\n**验收判据**：\n\n1. 甲条。\n");
  const before = readFileSync(path, "utf8");
  await run(["sync", path, "--merge-nearby"]);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("unsafe pointer or list source is retained in full", async () => {
  for (const supplement of [
    "**判据（不变）**：必须离线通过，判据不变。",
    "**判据（不变）**：第三轮复测必须离线通过，判据不变。",
    "**判据（不变）**：同上，但需离线。",
    "**判据（同 #2）**：同上。",
    "**追加判据**：\n\n1. 甲条。\n<!-- 审核备注 -->",
    "**追加判据**：\n\n2. 乙条。\n<!-- 审核备注 -->",
    "**追加判据**：\n\n1. 甲条。\n```\n保留证据\n```",
  ]) {
    const path = await withBody(`**验收判据**：\n\n1. 甲条。\n\n${supplement}\n`);
    const before = readFileSync(path, "utf8");
    const result = await run(["sync", path, "--merge-nearby"]);
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("skipped #1");
    expect(readFileSync(path, "utf8")).toBe(before);
  }
});

test("a supplement repeating one canonical item adds nothing twice", async () => {
  // Items keep their list markers, so equality is judged on the text after
  // the marker (implementation review #2).
  const path = await withBody([
    "**现象**：x", "",
    "**验收判据**：", "",
    "1. 甲条。", "2. 乙条。", "",
    "**追加判据**：", "",
    "1. 乙条。", "",
  ].join("\n"));
  expect((await run(["sync", path, "--merge-nearby"])).code).toBe(0);
  const after = await state(path);
  expect(after.items.filter((item) => item.includes("乙条"))).toHaveLength(1);
});

test("two supplements repeating the same item add it once", async () => {
  const path = await withBody([
    "**现象**：x", "",
    "**验收判据**：", "",
    "1. 甲条。", "",
    "**追加判据**：", "",
    "1. 乙条。", "",
    "**补充判据**：", "",
    "1. 乙条。", "",
  ].join("\n"));
  expect((await run(["sync", path, "--merge-nearby"])).code).toBe(0);
  const after = await state(path);
  expect(after.items.filter((item) => item.includes("乙条"))).toHaveLength(1);
  expect(after.text).not.toContain("**补充判据**");
});

test("a duplicate block with identical text is removed, not duplicated", async () => {
  const path = await withBody([
    "**现象**：x", "",
    "**验收判据**：", "",
    "1. 甲条。", "",
    "**追加判据**：", "",
    "1. 甲条。", "",
  ].join("\n"));
  const before = await state(path);
  expect((await run(["sync", path, "--merge-nearby"])).code).toBe(0);
  const after = await state(path);
  expect(after.criteria).toBe(before.criteria);
  expect(after.text).not.toContain("**追加判据**");
});

test("a prose-shaped supplement is skipped and named, never dropped", async () => {
  const path = await withBody([
    "**现象**：x", "",
    "**验收判据**：", "",
    "1. 甲条。", "",
    "**补充判据**：", "",
    "这里是一整段不属于列表的附加说明。", "",
    "**期望**：y", "",
  ].join("\n"));
  const before = readFileSync(path, "utf8");
  const merged = await run(["sync", path, "--merge-nearby"]);
  expect(merged.code).toBe(0);
  expect(merged.stderr).toContain("is prose, not a list");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("a prose supplement does not block a mergeable one in another issue", async () => {
  const path = await withBody([
    "**现象**：x", "",
    "**验收判据**：", "",
    "1. 甲条。", "",
    "**补充判据**：", "",
    "不是列表的一整段说明。", "",
  ].join("\n"));
  const second = join(dir, `body-${++sequence}.txt`);
  writeFileSync(second, "**现象**：y\n\n**验收判据**：\n\n1. 乙条。\n\n**追加判据**：\n\n2. 丙条。\n");
  expect((await run(["new", path, "--title", "second", "--body-file", second])).code).toBe(0);
  const merged = await run(["sync", path, "--merge-nearby"]);
  expect(merged.code).toBe(0);
  expect(merged.stderr).toContain("skipped #1");
  const text = readFileSync(path, "utf8");
  expect(text).not.toContain("**追加判据**");
  expect(text).toContain("不是列表的一整段说明");
});

test("--dry-run previews the merge and leaves the file alone", async () => {
  const path = await withBody([
    "**现象**：x", "",
    "**验收判据**：", "",
    "1. 甲条。", "",
    "**补充判据**：", "",
    "2. 乙条。", "",
  ].join("\n"));
  const before = readFileSync(path, "utf8");
  const preview = await run(["sync", path, "--merge-nearby", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stdout).toContain("补充判据");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("a ledger with only advisory W264/W250 passes --strict", async () => {
  const path = await withBody([
    "**现象**：x", "",
    "**验收判据**：", "",
    "1. 甲条。", "",
    "**补充判据**：", "",
    "2. 乙条。", "",
  ].join("\n"));
  expect((await run(["check", path, "--strict"])).code).toBe(0);
});