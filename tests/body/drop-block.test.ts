import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ledgerIdentityDigest } from "../../src/body-manifest.js";
import { run } from "../../src/cli.js";
import { inputDigest } from "../../src/cli-token.js";
import { tempDir, skipOnWin32, WIN32 } from "../kit.js";

const dir = tempDir("issuemd-round42-drop-block-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
const body = "**现象**：甲\n**根因**：乙\n**现场**：复现步骤\n**验收判据**：丙\n";
let sequence = 0;

function fixture() {
  const path = join(dir, `ledger ${++sequence}'s.md`);
  const text = template
    .replace("## 已关闭", "| 1 | 未决 | | 示例 |\n\n## 已关闭")
    .replace("## 正文\n\n## 附录\n", `## 正文\n\n### Issue 1: 示例\n\n${body}\n## 附录\n`);
  writeFileSync(path, text);
  return path;
}

// Let the shell read back the printed command's arguments, including quoting.
function printedArgs(command: string): string[] {
  return execFileSync("/bin/sh", ["-c", `issuemd() { printf '%s\\0' "$@"; }\n${command}`], { encoding: "utf8" }).split("\0").slice(0, -1);
}

test.skipIf(skipOnWin32(WIN32.binSh))("bare --drop-block refuses without touching bytes and gives a runnable preview", async () => {
  const path = fixture();
  const before = readFileSync(path);
  const r = await run(["body", path, "1", "--drop-block", "根因"]);
  expect(r.code).toBe(2);
  expect(r.stderr).toContain("--drop-block deletes a block; preview with --dry-run, then pass --if-unchanged SNAPSHOT");
  const command = r.stderr.split("\n").find((line) => line.includes("issuemd body ") && line.endsWith("--dry-run"));
  expect(command).toBeDefined();
  expect((await run(printedArgs(command!))).code).toBe(0);
  expect(readFileSync(path)).toEqual(before);
});

test.skipIf(skipOnWin32(WIN32.binSh))("preview gives nextCommand and the apply drops only the block", async () => {
  const path = fixture();
  const before = readFileSync(path, "utf8");
  const result = await run(["body", path, "1", "--drop-block", "根因", "--dry-run", "--json"]);
  expect(result.code).toBe(0);
  const dry = JSON.parse(result.stdout);
  expect(dry.snapshot).toMatch(/^[0-9a-f]{16}$/);
  expect(dry.ifUnchanged.slice(0, 49)).toBe(`${dry.snapshot}-${ledgerIdentityDigest(path)}${inputDigest([])}`);
  const args = printedArgs(dry.nextCommand);
  expect(args).toEqual(["body", path, "1", "--drop-block", "根因", "--if-unchanged", dry.ifUnchanged]);
  expect(readFileSync(path, "utf8")).toBe(before);
  const applied = await run(args);
  expect(applied.code).toBe(0);
  expect(applied.stderr).toContain("dropped **根因**");
  expect(readFileSync(path, "utf8")).toBe(before.replace("**根因**：乙\n", ""));
});

test("stale snapshot refuses", async () => {
  const path = fixture();
  const dry = JSON.parse((await run(["body", path, "1", "--drop-block", "根因", "--dry-run", "--json"])).stdout);
  const edited = readFileSync(path, "utf8").replace("**现象**：甲", "**现象**：甲改");
  writeFileSync(path, edited);
  expect((await run(["body", path, "1", "--drop-block", "根因", "--if-unchanged", dry.ifUnchanged])).code).toBe(4);
  expect(readFileSync(path, "utf8")).toBe(edited);
});

test("a show snapshot does not gate a block delete", async () => {
  const path = fixture();
  const shown = await run(["show", path, "1", "--json"]);
  expect(shown.code).toBe(0);
  const { snapshot } = JSON.parse(shown.stdout);
  expect(snapshot).toMatch(/^[0-9a-f]{16}$/);
  const before = readFileSync(path, "utf8");
  const result = await run(["body", path, "1", "--drop-block", "根因", "--if-unchanged", snapshot]);
  expect(result.code).toBe(4);
  expect(readFileSync(path, "utf8")).toBe(before);
});
