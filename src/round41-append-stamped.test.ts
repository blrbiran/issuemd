import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 41 B1 + E2 (#262): an appended round that the tool stamped is a
// separate round, not cut criteria, so a label line whose rest ends like a
// sentence (`**现场**：补充。`) followed by a bullet list no longer reads as
// "a later list may contain criteria". Hand-written (unstamped) sentence-shaped
// colon labels keep W268 and the close refusal (criteria-list-boundary design).

const dir = mkdtempSync(join(tmpdir(), "issuemd-round41-stamped-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
const issue2 = "**现象**：侧栏固定 240px，无法拖拽。\n**根因**：宽度写死在 CSS 变量。\n**期望**：可拖拽并记忆。\n**验收判据**：重启后保持上次宽度。\n";
const criteria = "**验收判据**：\n\n1. 甲。\n2. 乙。\n";
let sequence = 0;
function ledger(body: string): string {
  if (!canonical.includes(issue2)) throw new Error("fixture changed");
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, canonical.replace(issue2, body));
  return path;
}
function input(text: string): string {
  const path = join(dir, `in-${++sequence}.md`);
  writeFileSync(path, text + "\n");
  return path;
}
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const codesOf = async (path: string) =>
  (JSON.parse((await run(["check", path, "--json"])).stdout).warnings as { code: string; id?: string }[])
    .filter(({ id }) => id === "2").map(({ code }) => code);
const showJson = async (path: string) => JSON.parse((await run(["show", path, "2", "--json"])).stdout);

for (const label of ["现场", "r78 补记", "第 78 轮"]) {
  test(`B1: a stamped **${label}**：补充。 round with a bullet list appends cleanly`, async () => {
    const path = ledger(criteria);
    const appended = await run(["body", path, "2", "--append", "--body-file", input(`**${label}**：补充。\n\n- x\n- y`)]);
    expect(appended.code).toBe(0);
    const text = readFileSync(path, "utf8");
    // The label line carries the round stamp: that is what makes it a round.
    expect(text).toMatch(new RegExp(`\\*\\*${label}\\*\\*：补充。 <!-- issuemd:seq \\d+ \\d{4}-\\d{2}-\\d{2} -->`));
    expect((await showJson(path)).criteriaItems).toEqual(["甲。", "乙。"]);
    expect(await codesOf(path)).not.toContain("W268");
  });
}

for (const list of ["- 丙。", "1. 丙。"]) {
  test(`E2: a hand-written unstamped **结论**：数据已失真。 then ${list} keeps W268 and the close refusal`, async () => {
    const path = ledger(`${criteria}\n**结论**：数据已失真。\n\n${list}\n`);
    expect(await codesOf(path)).toContain("W268");
    const before = sha(path);
    const closed = await run(["close", path, "2", "--status", "已修", "--criteria-from-body", "--dry-run"]);
    expect(closed.code).toBe(2);
    expect(sha(path)).toBe(before);
  });
}

test("E2: appending **结论**：数据已失真。 then a continued number is still refused", async () => {
  const path = ledger(criteria);
  const before = sha(path);
  const appended = await run(["body", path, "2", "--append", "--body-file", input("**结论**：数据已失真。\n\n3. 丙。")]);
  expect(appended.code).toBe(2);
  expect(sha(path)).toBe(before);
});

test("B1: a refused append that opens with a non-sentence label is told to use a review label", async () => {
  const path = ledger(criteria);
  const appended = await run(["body", path, "2", "--append", "--body-file", input("**现场**\n\n3. 丙。")]);
  expect(appended.code).toBe(2);
  expect(appended.stderr).not.toContain("or any '**名称**：…'");
  expect(appended.stderr).toContain("start the text with a review label ('**复核记录（YYYY-MM-DD）**：…')");
  expect(appended.stderr).toContain("--before 验收判据");
});
