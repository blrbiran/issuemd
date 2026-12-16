import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { canonical, pinnedDate, tempDir, writerInDirs } from "../kit.js";

pinnedDate("2026-12-15");
const fixture = writerInDirs(tempDir("issuemd-same-issue-append-"));
const label = (round: number, name: string) => `复核记录（第${round}轮 2026-12-14 ${name}）`;
function input(file: string, name: string, content: string) {
  const body = `${file}.${name}.md`;
  writeFileSync(body, content + "\n");
  return ["body", file, "2", "--append", "--body-file", body];
}
async function preview(args: string[]) {
  const result = await run([...args, "--dry-run", "--json"]);
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout).ifUnchanged as string;
}
const apply = (args: string[], token: string) => run([...args, "--if-unchanged", token, "--json"]);

for (const [first, second] of [["A", "B"], ["B", "A"]] as const) {
  test(`same issue can apply two independent reviewed rounds in order ${first}, ${second}`, async () => {
    const file = fixture(canonical);
    const text = { A: `**${label(7, "A")}**：Evidence A.`, B: `**${label(8, "B")}**：Evidence B.` };
    const args = { A: input(file, "A", text.A), B: input(file, "B", text.B) };
    const a = await preview(args[first]);
    const b = await preview(args[second]);
    expect(a).toContain("-r4-");
    expect(b).toContain("-r4-");
    expect((await apply(args[first], a)).code).toBe(0);
    const result = await apply(args[second], b);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).roundSeq).toBe(2);
    const expected = canonical.replace("\n\n### Issue 3:", `\n\n${text[first]} <!-- issuemd:seq 1 2026-12-15 -->\n\n${text[second]} <!-- issuemd:seq 2 2026-12-15 -->\n\n### Issue 3:`);
    expect(readFileSync(file, "utf8")).toBe(expected);
    expect((await apply(args[second], b)).code).toBe(4);
    expect(readFileSync(file, "utf8")).toBe(expected);
  });
}

test("different labels for the same explicit round conflict", async () => {
  const file = fixture(canonical);
  const a = input(file, "first", `**${label(7, "A")}**：Evidence A.`);
  const b = input(file, "second", `**${label(7, "B")}**：Evidence B.`);
  const [ta, tb] = [await preview(a), await preview(b)];
  expect((await apply(a, ta)).code).toBe(0);
  const saved = readFileSync(file);
  expect((await apply(b, tb)).code).toBe(4);
  expect(readFileSync(file)).toEqual(saved);
});

test("an indented bold review head cannot get a relocatable same-issue token", async () => {
  const file = fixture(canonical);
  const one = input(file, "one", `**${label(7, "A")}**：Evidence A.\n\n- one list item`);
  const two = input(file, "two", `  **${label(8, "B")}**：Evidence B.`);
  expect(await preview(one)).toContain("-r4-");
  expect(await preview(two)).not.toMatch(/-r[34]-/);
});

test("a relocatable append binds the exact baseline and refuses a non-append edit without changing any more bytes", async () => {
  const file = fixture(canonical);
  const args = input(file, "round", `**${label(7, "A")}**：Evidence A.`);
  const token = await preview(args);
  expect(token).toContain("-r4-");
  const changed = canonical.replace("无法拖拽。", "实测不同。");
  writeFileSync(file, changed);
  expect((await apply(args, token)).code).toBe(4);
  expect(readFileSync(file, "utf8")).toBe(changed);
});

test("r3 falls back to r2 when a detached sequence source exists", async () => {
  const text = canonical.trimEnd() + "\n\n### Evidence from Issue #2\n\n~~~\nPrior review.\n~~~\n";
  const file = fixture(text);
  const args = input(file, "detached", `**${label(7, "A")}**：Evidence A.`);
  expect(await preview(args)).toContain("-r2-");
});

test("a relocatable append refuses a newly present stamp on a hard-break line the writer cannot generate", async () => {
  const file = fixture(canonical);
  const args = input(file, "pending", `**${label(8, "B")}**：Evidence B.`);
  const token = await preview(args);
  expect(token).toContain("-r4-");
  const changed = canonical.replace("\n\n### Issue 3:", `\n\n**${label(7, "A")}**：Hard break.   <!-- issuemd:seq 1 2026-12-15 -->\n\n### Issue 3:`);
  writeFileSync(file, changed);
  expect((await apply(args, token)).code).toBe(4);
  expect(readFileSync(file, "utf8")).toBe(changed);
});

for (const name of ["复核记录（第7轮 第8轮 2026-12-14）", "第9轮部署（2026-12-14）"]) {
  test(`r3 does not treat ${name} as one explicit review round`, async () => {
    const file = fixture(canonical);
    const args = input(file, "ambiguous", `**${name}**：Evidence.`);
    expect(await preview(args)).not.toMatch(/-r[34]-/);
  });
}

test("r3 falls back when the insertion would create the following separator", async () => {
  const file = fixture(canonical.replace("\n\n### Issue 3:", "\n### Issue 3:"));
  const args = input(file, "unpadded", `**${label(8, "B")}**：Evidence B.`);
  expect(await preview(args)).toContain("-r2-");
});

test("a relocatable append refuses when combining independently valid inputs would exceed the body limit", async () => {
  const file = fixture(canonical);
  expect((await run(["limits", file, "--body-lines", "25"])).code).toBe(0);
  const payload = (round: number, name: string) => `**${label(round, name)}**：Test.\n\n${Array.from({ length: 12 }, (_, index) => `Evidence line ${index + 1}.`).join("\n")}`;
  const a = input(file, "a", payload(7, "A"));
  const b = input(file, "b", payload(8, "B"));
  const [ta, tb] = [await preview(a), await preview(b)];
  expect(ta).toContain("-r4-");
  expect(tb).toContain("-r4-");
  expect((await apply(a, ta)).code).toBe(0);
  const after = readFileSync(file);
  expect((await apply(b, tb)).code).toBe(4);
  expect(readFileSync(file)).toEqual(after);
});
