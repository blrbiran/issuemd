import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, pinnedDate, tempDir, writer } from "../kit.js";

pinnedDate("2026-12-23");
const dir = tempDir("issuemd-numbered-labels-");
const make = writer(dir);
const base = "复核记录（2026-12-23）";

async function twoReviews(): Promise<string> {
  const path = make(canonical);
  for (const text of ["第一次", "第二次"]) {
    const input = join(dir, "in.md");
    writeFileSync(input, `**${base}**：${text}。\n`);
    expect((await run(["body", path, "2", "--append", "--body-file", input])).code).toBe(0);
  }
  expect(readFileSync(path, "utf8")).toContain(`**${base} 2**`);
  return path;
}

test("--occurrence past the plain name names the numbered review, wherever a label is picked (#495, #497)", async () => {
  const path = await twoReviews();
  const text = readFileSync(path, "utf8").split("\n");
  const at = (label: string) => `L${text.findIndex((line) => line.startsWith(`**${label}**`)) + 1}`;
  const sentence = `**${base}** occurs 1 time in #2 (${at(base)}); --occurrence 2 is out of range; the same day's other reviews are named **${base} 2** (${at(`${base} 2`)})`;
  const input = join(dir, "in.md");
  for (const args of [
    ["show", path, "2", "--label", base, "--occurrence", "2"],
    ["body", path, "2", "--append", "--before", base, "--occurrence", "2", "--body-file", input, "--dry-run"],
    ["body", path, "2", "--drop-block", base, "--occurrence", "2", "--dry-run"],
    ["body", path, "2", "--relabel", base, "--to", "新名", "--occurrence", "2", "--dry-run"],
    ["body", path, "2", "--move-evidence", base, "--occurrence", "2", "--dry-run"],
    ["body", path, "2", "--to-archive", "--block", base, "--occurrence", "2", "--dry-run"],
  ]) {
    const result = await run(args);
    expect({ args: args.slice(0, 5), code: result.code }).toEqual({ args: args.slice(0, 5), code: 2 });
    expect(result.stderr).toContain(sentence);
  }
  const shown = await run(["show", path, "2", "--label", `${base} 2`]);
  expect(shown.stdout).toContain("第二次");
});

test("a missed number lists the numbers there are; the exact name keeps working", async () => {
  const path = await twoReviews();
  const input = join(dir, "in.md");
  for (const args of [
    ["show", path, "2", "--label", `${base} 9`],
    ["body", path, "2", "--append", "--before", `${base} 9`, "--body-file", input, "--dry-run"],
    ["body", path, "2", "--drop-block", `${base} 9`, "--dry-run"],
  ]) {
    const result = await run(args);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain(`**${base}**`);
    expect(result.stderr).toContain(`**${base} 2**`);
    expect(result.stderr).not.toContain("other reviews");
  }
  expect((await run(["body", path, "2", "--append", "--before", base, "--body-file", input, "--dry-run"])).code).toBe(0);
});

test("a number at the end of any other label is part of its name", async () => {
  const path = make(canonical.replace("**现象**：侧栏", "**方案**：甲\n**方案 2**：乙\n**现象**：侧栏"));
  const result = await run(["body", path, "2", "--drop-block", "方案", "--occurrence", "2", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("--occurrence 2 is out of range; nothing written");
  expect(result.stderr).not.toContain("方案 2");
});
