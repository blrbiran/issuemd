import { expect, test } from "bun:test";
import { run } from "./cli.js";
import { canonical, tempDir, writer } from "../tests/kit.js";

const dir = tempDir("issuemd-criteria-boundaries-");
const criteria = "**验收判据**\n\n1. 判据一。\n2. 判据二。";
const fixture = writer(dir);
async function ledger(body = criteria): Promise<string> {
  const path = fixture(canonical);
  // canonical row 2 already has a criterion; these fixtures set the baseline
  // body on purpose, so they opt in to dropping it once.
  expect((await run(["body", path, "2", "--body-file", fixture(body), "--drop-criteria"])).code).toBe(0);
  return path;
}
async function warning(path: string, code: string) {
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  return report.warnings.find((entry: { code: string; id: string }) => entry.code === code && entry.id === "2");
}

test.each([
  "**第二十六轮复核（2026-11-27）：仍未修。**\n\n说明\n\n```md\nSample\n```",
  "**第二十六轮复核**（2026-11-27）：仍未修。\n\n说明\n\n```md\nSample\n```",
  "普通段落。\n\n**复核（第 N 轮）：仍未修。**\n\n说明",
])("review headings leave canonical criteria intact (%j)", async (tail) => {
  const path = await ledger(`${criteria}\n\n${tail}\n`);
  expect(JSON.parse((await run(["show", path, "2", "--json"])).stdout).criteria).toBe("1. 判据一。；2. 判据二。");
  expect(await warning(path, "W268")).toBeUndefined();
  expect((await run(["close", path, "2", "--criteria-from-body", "--dry-run", "--drop-body"])).code).toBe(0);
});

test("the exact 非目标 section ends the criteria list without W268", async () => {
  const path = await ledger(`${criteria}\n\n**非目标**\n\n- Do not add a new command.`);
  expect(await warning(path, "W268")).toBeUndefined();
  expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  expect(JSON.parse((await run(["show", path, "2", "--json"])).stdout).criteria).toBe("1. 判据一。；2. 判据二。");
});

test.each([
  "**本轮追加现场（2026-11-27，同一 session 内被绊两次）**\n\n1. 甲\n2. 乙",
  "**第三十三轮复测（`754b3cf`）**\n\n1. 甲",
  "**第三十四轮重新定性（owner 裁定 + 实测，HEAD `613938a`）**\n\n1. 甲",
  "**已记录的相邻项（不要重复开）**\n\n1. 甲",
  "**诚实边界**\n\n- 不做 X。",
  "**补充实测（2026-11-26 第十八轮，teamlab 现场）**\n\n- 甲",
  "**另一半：headless 路线的 concurrency 是 N 个进程**\n\n- 甲",
])("review section headings after criteria do not raise W268 (%j)", async (tail) => {
  const path = await ledger(`${criteria}\n\n${tail}\n`);
  expect(await warning(path, "W268")).toBeUndefined();
  expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
  expect(JSON.parse((await run(["show", path, "2", "--json"])).stdout).criteria).toBe("1. 判据一。；2. 判据二。");
});

test("a non-review heading followed by a different list kind stays quiet", async () => {
  const path = await ledger(`${criteria}\n\n**风险点**\n\n- 甲\n- 乙`);
  expect(await warning(path, "W268")).toBeUndefined();
  expect((await run(["close", path, "2", "--criteria-from-body", "--drop-body"])).code).toBe(0);
});

test("append accepts literal criteria examples and chooses an unused review label", async () => {
  const path = await ledger(`**复测记录**：Earlier notes.\n\n${criteria}`);
  const incoming = "```md\n**复测记录 2**\n**验收判据**：A quote\n```\n\n<!--\n**新增判据**\n-->";
  expect((await run(["body", path, "2", "--append", "--body-file", fixture(incoming)])).code).toBe(0);
  const shown = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(shown.criteria).toBe("1. 判据一。；2. 判据二。");
  // Round 38 §8 R8: the injected label is dated, so it does not clash.
  const label = Object.keys(shown.labels).find((key) => /^复测记录（\d{4}-\d{2}-\d{2}）$/u.test(key));
  expect(shown.labels[label!]).toContain("A quote");
  expect(await warning(path, "W206")).toBeUndefined();
});

test("qualified review labels can have balanced nested parentheses", async () => {
  const path = await ledger(`${criteria}\n\n**复核**（第二轮（离线））：通过\n\n\`\`\`md\nSample\n\`\`\``);
  expect(await warning(path, "W268")).toBeUndefined();
  expect((await run(["close", path, "2", "--dry-run", "--drop-body"])).code).toBe(0);
});

test("only complete source-identical criteria repeats skip W264", async () => {
  const repeated = await ledger(`${criteria}\n\n**补充判据**\n\n1. 判据一。\n2. 判据二。`);
  expect(await warning(repeated, "W264")).toBeUndefined();
  const view = JSON.parse((await run(["show", repeated, "2", "--json"])).stdout);
  expect(view.criteriaBlocks).toHaveLength(2);
  expect((await run(["close", repeated, "2", "--dry-run", "--drop-body"])).code).toBe(0);
  for (const tail of ["1. 判据一。", "1. 判据一。；2. 判据二。", "同上，但还需离线通过。"] ) {
    const path = await ledger(`${criteria}\n\n**判据（不变）**\n\n${tail}`);
    expect(await warning(path, "W264")).toBeDefined();
    expect((await run(["close", path, "2", "--dry-run", "--drop-body"])).code).toBe(2);
  }
});
