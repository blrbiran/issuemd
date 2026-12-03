import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 35 (#159, #196): delete a custom section or one body block, with the
// same safety the ledger verbs give — never managed data, never occupancy.

const dir = mkdtempSync(join(tmpdir(), "issuemd-round35-drop-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fixture = (text = canonical) => { const p = join(dir, `${++seq}.md`); writeFileSync(p, text); return p; };
const file = (text: string) => { const p = join(dir, `${++seq}-b.md`); writeFileSync(p, text); return p; };
/** A ledger with a custom H2 between 正文 and 附录. */
const withSection = (section: string) => fixture(canonical.replace("## 附录\n", `${section}\n## 附录\n`));
const snapshot = (stderr: string) => /snapshot: ([0-9a-f]{16})/.exec(stderr)![1]!;

test("section --drop previews, requires the snapshot, then deletes the whole section", async () => {
  const path = withSection("## 复核记录汇总\n\n第一轮：通过。\n\n第二轮：通过。\n");
  const before = readFileSync(path, "utf8");
  const preview = await run(["section", path, "复核记录汇总", "--drop", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toMatch(/section "复核记录汇总": L\d+–L\d+, \d+ lines, \d+ bytes/);
  expect(readFileSync(path, "utf8")).toBe(before);
  const bare = await run(["section", path, "复核记录汇总", "--drop"]);
  expect(bare.code).toBe(2);
  expect(bare.stderr).toContain("--if-unchanged");
  const applied = await run(["section", path, "复核记录汇总", "--drop", "--if-unchanged", snapshot(preview.stderr)]);
  expect(applied.code).toBe(0);
  expect(applied.stderr).toMatch(/dropped section "复核记录汇总" \(\d+ lines, \d+ bytes\)/);
  const after = readFileSync(path, "utf8");
  expect(after).not.toContain("复核记录汇总");
  expect(after).toContain("\n\n## 附录\n");
  expect(after.length).toBeLessThan(before.length);
  expect(JSON.parse((await run(["check", path, "--json"])).stdout).errors).toEqual([]);
});

test("section --drop refuses managed and core content without touching the file", async () => {
  const cases: [string, string, number][] = [
    ["## 旧记录\n\n### Issue 12: 旧条目\n\nx\n", "旧记录", 2],
    ["", "正文", 2],
    ["", "附录", 2],
    ["## 标记\n\n<!-- issuemd:limits body-bytes=1 -->\n", "标记", 3],
    ["## 链接\n\n[ref]: https://example.com\n", "链接", 3],
    ["## 占号\n\n| # | 状态 |\n|---|---|\n| 99 | 未决 |\n", "占号", 3],
  ];
  for (const [section, title, code] of cases) {
    const path = withSection(section);
    const before = readFileSync(path);
    const result = await run(["section", path, title, "--drop", "--dry-run"]);
    expect({ title, code: result.code }).toEqual({ title, code });
    expect(readFileSync(path)).toEqual(before);
  }
});

test("section --drop on a missing title exits 1; a duplicate title exits 2", async () => {
  expect((await run(["section", withSection(""), "没有这一节", "--drop", "--dry-run"])).code).toBe(1);
  expect((await run(["section", withSection("## 重复\n\na\n\n## 重复\n\nb\n"), "重复", "--drop", "--dry-run"])).code).toBe(2);
});

test("section --drop names a guide reference that will become W203", async () => {
  const ledger = fixture(canonical.replace("`issuemd list FILE`", "`## 写作约定`").replace("## 附录\n", "## 写作约定\n\n约定。\n\n## 附录\n"));
  const preview = await run(["section", ledger, "写作约定", "--drop", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("W203");
});

test("section --drop --json carries the section summary", async () => {
  const path = withSection("## 汇总\n\n一行。\n");
  const envelope = JSON.parse((await run(["section", path, "汇总", "--drop", "--dry-run", "--json"])).stdout);
  expect(envelope).toMatchObject({ ok: true, command: "section", section: { title: "汇总", lines: expect.any(Number), bytes: expect.any(Number) } });
});

test("body --drop-block removes one ordinary block and reports it", async () => {
  const path = fixture();
  const args = ["body", path, "2", "--drop-block", "**根因**", "--json"];
  const preview = JSON.parse((await run([...args, "--dry-run"])).stdout);
  const result = await run([...args, "--if-unchanged", preview.ifUnchanged]);
  expect(result.code).toBe(0);
  const envelope = JSON.parse(result.stdout);
  expect(envelope.blocks.removed).toEqual([expect.objectContaining({ label: "根因", lines: 1 })]);
  const body = (await run(["show", path, "2", "--body-only"])).stdout;
  expect(body).not.toContain("根因");
  expect(body).toContain("**现象**");
  expect(body).toContain("**验收判据**");
});

test("body --drop-block refuses criteria, unknown and duplicate labels", async () => {
  const path = fixture();
  const before = readFileSync(path);
  const criteria = await run(["body", path, "2", "--drop-block", "验收判据", "--dry-run"]);
  expect(criteria.code).toBe(2);
  expect(criteria.stderr).toContain("is criteria");
  const miss = await run(["body", path, "2", "--drop-block", "根原", "--dry-run"]);
  expect(miss.code).not.toBe(0);
  expect(miss.stderr).toContain("did you mean **根因**?");
  expect(readFileSync(path)).toEqual(before);
  const dup = fixture();
  await run(["body", dup, "2", "--body-file", file("**建议**：一\n\n**建议**：二\n\n**验收判据**：x\n"), "--drop-criteria"]);
  const duplicate = await run(["body", dup, "2", "--drop-block", "建议", "--dry-run"]);
  expect(duplicate.code).toBe(2);
  expect(duplicate.stderr).toContain("occurs 2 times");
});

test("body --drop-block refuses a block whose reference reserves an unregistered id", async () => {
  const path = fixture();
  await run(["body", path, "2", "--body-file", file("**现象**：x\n\n**备注**：见 #21\n\n**验收判据**：y\n"), "--drop-criteria"]);
  const before = readFileSync(path);
  const result = await run(["body", path, "2", "--drop-block", "备注", "--dry-run"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("#21");
  expect(readFileSync(path)).toEqual(before);
});

test("body --drop-block is exclusive with other body modes", async () => {
  expect((await run(["body", fixture(), "2", "--drop-block", "根因", "--body-file", file("x\n")])).code).toBe(2);
});

test("body --drop-block keeps adjacent label lines adjacent", async () => {
  const path = fixture();
  const args = ["body", path, "2", "--drop-block", "根因"];
  const preview = JSON.parse((await run([...args, "--dry-run", "--json"])).stdout);
  expect((await run([...args, "--if-unchanged", preview.ifUnchanged])).code).toBe(0);
  expect((await run(["show", path, "2", "--body-only"])).stdout).toBe("**现象**：侧栏固定 240px，无法拖拽。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n");
});

test("section --drop of the last section before EOF leaves the file well formed", async () => {
  const path = fixture(`${canonical.trimEnd()}\n\n## 尾节\n\n最后一段。\n`);
  const preview = await run(["section", path, "尾节", "--drop", "--dry-run"]);
  expect(preview.code).toBe(0);
  const applied = await run(["section", path, "尾节", "--drop", "--if-unchanged", snapshot(preview.stderr)]);
  expect(applied.code).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(`${canonical.trimEnd()}\n`);
});

test("body --body-file --json names added and removed blocks structurally", async () => {
  const path = fixture();
  const envelope = JSON.parse((await run(["body", path, "2", "--body-file", file("**现象**：x\n**新块**：y\n**验收判据**：重启后保持上次宽度。\n"), "--json"])).stdout);
  expect(envelope.blocks).toEqual({
    added: ["新块"],
    removed: [expect.objectContaining({ label: "根因", lines: 1 }), expect.objectContaining({ label: "期望", lines: 1 })],
  });
  const same = JSON.parse((await run(["body", path, "2", "--body-file", file("**现象**：z\n**新块**：y\n**验收判据**：重启后保持上次宽度。\n"), "--json"])).stdout);
  expect(same.blocks).toBeUndefined();
});

test("review: section --drop refuses a section whose unclosed fence or comment hides later headings", async () => {
  for (const opener of ["```\nbar\n", "<!--\nbar\n"]) {
    const path = withSection(`## 杂记\n\n${opener}`);
    const before = readFileSync(path);
    const result = await run(["section", path, "杂记", "--drop", "--dry-run"]);
    expect({ opener, code: result.code }).toEqual({ opener, code: 3 });
    expect(readFileSync(path)).toEqual(before);
  }
});

test("review: drop-block miss ends with the candidates, not a dangling suffix", async () => {
  const miss = await run(["body", fixture(), "2", "--drop-block", "根原", "--dry-run"]);
  expect(miss.stderr.trimEnd().endsWith("nothing written")).toBe(false);
  expect(miss.stderr).toContain("nothing written");
});
