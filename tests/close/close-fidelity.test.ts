import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { bodyBlocks, parseLedger } from "../../src/ledger.js";
import { idText } from "../../src/issue-id.js";
import { archiveWrites, canonical, tempDir, writerInDirs } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

const fixture = writerInDirs(tempDir("issuemd-close-fidelity-"));
const heading = "### Issue 2: 侧栏宽度不可调";
const source = (body: string) => canonical.replace(/(?<=### Issue 2: 侧栏宽度不可调\n\n)[\s\S]*?(?=\n### Issue 3:)/u, body);
function bodyOf(file: string) {
  const ledger = parseLedger(readFileSync(file, "utf8"));
  const block = bodyBlocks(ledger).find((body) => idText(body.id) === "2")!;
  return ledger.lines.slice(block.line - 1, block.end);
}

for (const body of [
  "**验收判据**\n\n1. 核对命令。\n   ```sh\n   printf 'a  b\\n'\n   ```\n2. 核对退出码。\n",
  "**验收判据**\n\n1. 保留 `a  b`。\n2. 核对退出码。\n",
]) {
  test(`plain close retains the exact criteria payload (${body.includes("```sh") ? "nested fence" : "inline whitespace"})`, async () => {
    const original = source(body);
    const file = fixture(original);
    const before = bodyOf(file);
    expect(before).toContain(heading);
    expect((await run(["check", file, "--strict"])).code).toBe(0);
    const args = ["close", file, "2", "--criteria-from-body", "--json"];
    const preview = await run([...args, "--dry-run"]);
    expect(preview.code).toBe(0);
    expect(readFileSync(file, "utf8")).toBe(original);
    expect(existsSync(file.replace(/\.md$/u, ".archive.md"))).toBe(false);
    expect((await run([...args, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged])).code).toBe(0);
    expect((await run(["check", file, "--strict"])).code).toBe(0);
    expect((await run(["reopen", file, "2"])).code).toBe(0);
    expect(bodyOf(file)).toEqual(before);
  });
}

test("default reopen does not rewrite an author comment in a historical criteria placeholder", async () => {
  const file = fixture(source("**验收判据**：核对原文。\n\n**关闭时判据**： <!-- 历史占位 -->\n"));
  const before = bodyOf(file);
  expect((await run(["close", file, "2", "--criteria-from-body"])).code).toBe(0);
  expect((await run(["reopen", file, "2"])).code).toBe(0);
  expect(bodyOf(file)).toEqual(before);
});

test("a recoverable inline criterion does not add a body backup", async () => {
  const file = fixture(source("**验收判据**：可原样重建。\n"));
  const result = await run(["close", file, "2", "--criteria-from-body", "--json"]);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout).archive).toBeUndefined();
  expect(readFileSync(file, "utf8")).not.toContain("（已关闭，正文保留）");
  expect(existsSync(file.replace(/\.md$/u, ".archive.md"))).toBe(false);
});

const codeOnly = source("**验收判据**\n\n1. 保留 `a  b`。\n2. 核对退出码。\n");

test("a batch uses the same lossless close policy as a single close", async () => {
  const file = fixture(codeOnly.replaceAll("\n", "\r\n"));
  const before = bodyOf(file);
  const args = ["close", file, "2", "3", "--criteria-from-body", "--json"];
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const result = await run([...args, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
  if (result.code !== 0) throw new Error(result.stderr);
  expect((await run(["reopen", file, "2"])).code).toBe(0);
  expect(bodyOf(file)).toEqual(before);
  expect(readFileSync(file, "utf8").replaceAll("\r\n", "")).not.toContain("\n");
});

test.skipIf(!archiveWrites)("a failed external backup cannot switch to inline storage or deletion", async () => {
  const file = fixture(codeOnly);
  const archive = file.replace(/\.md$/u, ".archive.md");
  const foreign = "# An unrelated file\n\nKeep this.\n";
  writeFileSync(archive, foreign);
  const result = await run(["close", file, "2", "--criteria-from-body"]);
  expect(result.code).not.toBe(0);
  expect(readFileSync(file, "utf8")).toBe(codeOnly);
  expect(readFileSync(archive, "utf8")).toBe(foreign);
});
