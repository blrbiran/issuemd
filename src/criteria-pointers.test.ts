import { expect, test } from "bun:test";
import { run } from "./cli.js";
import { canonical, tempDir, writer } from "../tests/kit.js";

const dir = tempDir("issuemd-criteria-pointers-");
const fixture = writer(dir);
async function ledger(text: string): Promise<string> {
  const path = fixture(canonical);
  // canonical row 2 already has a criterion; the fixture replaces it on purpose.
  expect((await run(["body", path, "2", "--body-file", fixture(text), "--drop-criteria"])).code).toBe(0);
  return path;
}
async function warning(path: string, code: string) {
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  return report.warnings.find((entry: { code: string; id: string }) => entry.code === code && entry.id === "2");
}

test.each([
  ["判据（不变）", "第三轮重测，判据未变。"],
  ["判据（不变）", "同上。"],
  ["验收判据（同上）", "与上文一致。"],
  ["判据（同 #2）", "就是上面那条。"],
])("a pure pointer %s / %s is already covered", async (label, text) => {
  const path = await ledger(`**验收判据**\n\n1. A\n\n**${label}**\n\n${text}\n`);
  expect(await warning(path, "W264")).toBeUndefined();
  expect((await run(["close", path, "2", "--criteria-from-body", "--dry-run", "--drop-body"])).code).toBe(0);
  const synced = await run(["sync", path, "--criteria-labels"]);
  expect(synced.code).toBe(0);
  expect(synced.stdout).toContain("(no changes)");
});

test("a source-identical supplement remains covered", async () => {
  const path = await ledger("**验收判据**\n\n1. A\n2. B\n\n**追加判据**\n\n1. A\n2. B\n");
  expect(await warning(path, "W264")).toBeUndefined();
  expect((await run(["close", path, "2", "--criteria-from-body", "--dry-run", "--drop-body"])).code).toBe(0);
});

