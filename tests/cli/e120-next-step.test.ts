/**
 * E120 says what to do next (first-run spec §2): an empty file is started with
 * `new`; anything else is converted with `adopt`. The message is built once,
 * in parseLedger, with the rendered ledger path.
 */
import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { run } from "../../src/cli.js";
import { ledgerArgument } from "../../src/cli-text.js";
import { tempDir } from "../kit.js";

const dir = tempDir("issuemd-e120-");
let counter = 0;
const file = (text: string) => {
  const path = join(dir, `l-${counter++}.md`);
  writeFileSync(path, text);
  return path;
};

test("an empty or whitespace-only file points at new", async () => {
  for (const text of ["", "\n\n  \n"]) {
    const path = file(text);
    const checked = await run(["check", path]);
    expect(checked.code).toBe(3);
    expect(checked.stdout).toContain(`the file is empty; issuemd new ${ledgerArgument(path)} --title "…" lays out a new ledger in it`);
    const listed = await run(["list", path]);
    expect(listed.code).toBe(3);
    expect(listed.stderr).toContain(`issuemd new ${ledgerArgument(path)} --title`);
  }
});

test("a Markdown file that is not a ledger points at adopt, in text and JSON", async () => {
  const path = file("# T\n\n## 状态总览\n\n| # | 状态 | 摘要 |\n|---|---|---|\n| 1 | 未决 | 甲 |\n");
  const checked = await run(["check", path]);
  expect(checked.stdout).toContain(`Canonical ledger sections missing: 索引, 已关闭, 正文; to convert an existing Markdown ledger, preview issuemd adopt ${ledgerArgument(path)} --dry-run`);
  const json = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(json.diagnostics.errors[0].message).toContain(`issuemd adopt ${ledgerArgument(path)} --dry-run`);
});

test("the empty-file hint is in JSON too", async () => {
  const path = file("");
  const json = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(json.diagnostics.errors[0].message).toBe(`the file is empty; issuemd new ${ledgerArgument(path)} --title "…" lays out a new ledger in it`);
});
