import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir } from "../kit.js";

const directory = tempDir("issuemd-open-criteria-");
const original = "**验收判据**\n\n1. Old criterion\n2. Another criterion";
let next = 0;
async function fixture(body: string) {
  const file = join(directory, `${++next}.md`);
  const input = `${file}.body`;
  writeFileSync(file, canonical);
  writeFileSync(input, body);
  // canonical row 2 already has a criterion; the fixture replaces it on purpose.
  expect((await run(["body", file, "2", "--body-file", input, "--drop-criteria"])).code).toBe(0);
  return file;
}

test("criteria replaces the owned list and preserves all surrounding ledger bytes", async () => {
  const file = await fixture(`**现象**：Evidence\n\n${original}\n\n**复核记录**：Keep me`);
  const before = readFileSync(file, "utf8");
  const value = String.raw`Literal \| pipe and  spacing`;
  const args = ["criteria", file, "2", "--criteria", value];
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(readFileSync(file, "utf8")).toBe(before);
  const snapshot = /snapshot: ([\da-f]{16})/.exec(preview.stderr)?.[1];
  expect(snapshot).toBeDefined();
  expect((await run([...args, "--if-unchanged", snapshot!])).code).toBe(0);
  expect(readFileSync(file, "utf8")).toBe(before.replace(original, `**验收判据**：${value}`));
  expect((await run([...args, "--if-unchanged", snapshot!])).code).toBe(4);
  expect((await run(args)).stdout).toContain("(no changes)");
});

test.each(["", "  ", "A\nB", "<!-- hidden -->", "A <!-- unclosed"])("criteria refuses unsafe input (%j)", async (value) => {
  const file = await fixture(original);
  const before = readFileSync(file, "utf8");
  const result = await run(["criteria", file, "2", "--criteria", value]);
  expect(result.code).toBe(2);
  expect(readFileSync(file, "utf8")).toBe(before);
});
