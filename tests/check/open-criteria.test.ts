import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { printedToken, canonical, tempDir } from "../kit.js";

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

test("a reviewed body replacement can empty criteria and keep a writable heading", async () => {
  const file = await fixture(`**现象**：Evidence\n\n${original}`);
  const input = `${file}.replacement`;
  writeFileSync(input, "**现象**：Revised evidence\n");
  const args = ["body", file, "2", "--body-file", input, "--drop-criteria"];
  const before = readFileSync(file);
  const preview = await run([...args, "--dry-run", "--json"]);
  expect(preview.code).toBe(0);
  expect(readFileSync(file)).toEqual(before);
  const planned = JSON.parse(preview.stdout);
  expect(planned.warnings.filter(({ code }: { code: string }) => code === "W276")).toHaveLength(1);
  expect(planned.warnings.some(({ code }: { code: string }) => code === "W280")).toBe(false);
  const applied = await run([...args, "--if-unchanged", planned.ifUnchanged]);
  expect(applied.code).toBe(0);
  const body = await run(["show", file, "2", "--body-only"]);
  expect(body.stdout).toBe("**现象**：Revised evidence\n\n**验收判据**\n");
  expect(applied.stderr).not.toContain("removed non-empty block(s)");
  expect((await run(["criteria", file, "2", "--criteria", "A new criterion"])).code).toBe(0);
  expect((await run(["show", file, "2", "--body-only"])).stdout).toContain("**验收判据**：A new criterion");
});

test("criteria replaces the owned list and preserves all surrounding ledger bytes", async () => {
  const file = await fixture(`**现象**：Evidence\n\n${original}\n\n**复核记录**：Keep me`);
  const before = readFileSync(file, "utf8");
  const value = String.raw`Literal \| pipe and  spacing`;
  const args = ["criteria", file, "2", "--criteria", value];
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(readFileSync(file, "utf8")).toBe(before);
  const snapshot = printedToken(preview.stderr);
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
