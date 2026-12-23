import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { criteriaProjectionChanges } from "../../src/archive-lost.js";
import { parseLedger } from "../../src/ledger.js";
import { printedToken, tempDir, archiveWrites } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Final review C1: `sync --archive-lost` must never change an open issue's
// 验收判据. The `**外移记录**` label used to end the criteria block; the lost
// line that replaces it must end it too, and a backstop refuses any rewrite
// that would still move criteria items or boundary hints.

const root = tempDir("issuemd-r41-lost-criteria-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");

async function must(args: string[]) {
  const result = await run(args);
  if (result.code !== 0) throw new Error(`${args.join(" ")} → ${result.code}\n${result.stderr}${result.stdout}`);
  return result;
}
async function applied(args: string[]) {
  const preview = await must([...args, "--dry-run"]);
  const snapshot = printedToken(preview.stderr);
  return must([...args, "--if-unchanged", snapshot]);
}
const items = async (path: string, id: string) => JSON.parse((await must(["show", path, id, "--json"])).stdout).criteriaItems;
const codes = async (path: string) => JSON.parse((await run(["check", path, "--json"])).stdout).diagnostics.warnings.map(({ code }: { code: string }) => code);

let dirs = 0;
async function fixture() {
  const dir = join(root, `d${++dirs}`);
  mkdirSync(dir);
  const path = join(dir, "ledger.md");
  writeFileSync(path, template);
  const body = join(dir, "b.md");
  writeFileSync(body, "描述\n\n**验收判据**：1. 甲；2. 乙\n");
  await must(["new", path, "--title", "t1", "--body-file", body]);
  for (const n of [1, 2]) {
    const round = join(dir, `r${n}.md`);
    writeFileSync(round, `**复测记录（2026-11-0${n}）**\n第${n}轮\n`);
    await must(["body", path, "1", "--body-file", round, "--append"]);
  }
  await applied(["body", path, "1", "--to-archive", "--keep-latest", "1"]);
  unlinkSync(join(dir, "ledger.archive.md"));
  return { dir, path };
}

test.skipIf(!archiveWrites)("the lost line that replaces an evidence pointer after 验收判据 does not join the criteria", async () => {
  const { path } = await fixture();
  const lines = readFileSync(path, "utf8").split("\n");
  const criteriaAt = lines.findIndex((line) => line.startsWith("**验收判据**"));
  expect(lines.slice(criteriaAt + 1).find((line) => line.trim() !== "")).toMatch(/^\*\*外移记录/);
  const beforeItems = await items(path, "1");
  expect(beforeItems).toEqual(["1. 甲；2. 乙"]);
  const beforeCodes = await codes(path);

  await applied(["sync", path, "--archive-lost"]);
  expect(readFileSync(path, "utf8")).toContain("> 外移内容已丢失：kind=evidence key=1 ");
  expect(await items(path, "1")).toEqual(beforeItems);
  const afterCodes = await codes(path);
  expect(afterCodes.filter((code: string) => code === "W268").length).toBe(beforeCodes.filter((code: string) => code === "W268").length);

  // The default close writes the same criteria cell it would have before.
  const close = await must(["close", path, "1", "--status", "已修", "--dry-run"]);
  expect(close.stdout.split("\n").find((line) => line.startsWith("+| 1 |"))).toBe("+| 1 | 已修 | P2 | t1 | 1. 甲；2. 乙 |");
});

test("the backstop names an open id whose criteria items or boundary hints would change", async () => {
  const dir = join(root, `d${++dirs}`);
  mkdirSync(dir);
  const path = join(dir, "ledger.md");
  writeFileSync(path, template);
  const body = join(dir, "b.md");
  writeFileSync(body, "描述\n\n**验收判据**\n1. 甲\n2. 乙\n**备注**\n3. 丙\n");
  await must(["new", path, "--title", "t1", "--body-file", body]);
  await must(["new", path, "--title", "t2", "--body-file", body]);
  const before = readFileSync(path, "utf8").replace(/\n$/, "").split("\n");
  const ledger = parseLedger(before.join("\n"));
  expect(criteriaProjectionChanges(ledger, before)).toEqual([]);
  // Dropping #2's **备注** label would pull `3. 丙` into its criteria.
  const second = before.lastIndexOf("**备注**");
  const after = before.filter((_, index) => index !== second);
  expect(criteriaProjectionChanges(ledger, after)).toEqual(["2"]);
});

test.skipIf(!archiveWrites)("the backstop also refuses when a criteria diagnostic (W281) would disappear", async () => {
  const dir = join(root, `d${++dirs}`);
  mkdirSync(dir);
  const path = join(dir, "ledger.md");
  writeFileSync(path, template);
  const body = join(dir, "b.md");
  writeFileSync(body, "描述\n\n**验收判据**\n1. 甲\n2. 乙\n");
  await must(["new", path, "--title", "t1", "--body-file", body]);
  for (const n of [1, 2]) {
    const round = join(dir, `r${n}.md`);
    writeFileSync(round, `**复测记录（2026-11-0${n}）**\n第${n}轮\n`);
    await must(["body", path, "1", "--body-file", round, "--append"]);
  }
  await applied(["body", path, "1", "--to-archive", "--keep-latest", "1"]);
  // Put `3. 丙` right after the pointer block: before the loss it reads as a
  // criteria item cut off under **外移记录** (W281).
  const lines = readFileSync(path, "utf8").split("\n");
  const marker = lines.findIndex((line) => line.startsWith("<!-- issuemd:archived kind=evidence"));
  expect(lines[marker - 1]).toMatch(/^\*\*外移记录/);
  lines.splice(marker + 1, 0, "", "3. 丙");
  writeFileSync(path, lines.join("\n"));
  unlinkSync(join(dir, "ledger.archive.md"));
  expect(await codes(path)).toContain("W281");
  const before = readFileSync(path, "utf8");
  const refused = await run(["sync", path, "--archive-lost", "--dry-run"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("#1");
  expect(refused.stderr).toContain("nothing written");
  expect(readFileSync(path, "utf8")).toBe(before);
});
