import { afterAll, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 41 Task 14 (F3a-F3c, F4; G6-G9): list --all section headers, W250
// closed-row line, W278 copy hint naming both header lines, stamp docs.

const root = mkdtempSync(join(tmpdir(), "issuemd-round41-copy-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
const reference = (name: string) => readFileSync(new URL(`../skills/issuemd/references/${name}`, import.meta.url), "utf8");
let seq = 0;
const fresh = () => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, canonical);
  return path;
};

test("G6: list --all prints ## 索引 before open rows and ## 已关闭 before closed rows", async () => {
  const path = fresh();
  const open = (await run(["list", path])).stdout;
  const closed = (await run(["list", path, "--closed"])).stdout;
  const all = await run(["list", path, "--all"]);
  expect(all.code).toBe(0);
  expect(all.stdout).toBe(`## 索引\n${open}\n## 已关闭\n${closed}`);
  const lines = all.stdout.split("\n");
  expect(lines[0]).toBe("## 索引");
  expect(lines.indexOf("## 已关闭")).toBeGreaterThan(0);
});

test("G6: an empty closed table prints no 已关闭 header; non-all and --json are unchanged", async () => {
  const path = fresh();
  const text = readFileSync(path, "utf8").split("\n");
  writeFileSync(path, text.filter((line) => !/^\| (1|5|6|7–20) \|/.test(line)).join("\n"));
  expect((await run(["list", path, "--closed"])).code).toBe(1);
  const all = await run(["list", path, "--all"]);
  expect(all.code).toBe(0);
  expect(all.stdout.startsWith("## 索引\n")).toBe(true);
  expect(all.stdout).not.toContain("## 已关闭");
  const plain = await run(["list", path]);
  expect(plain.stdout).not.toContain("## 索引");
  const json = (await run(["list", path, "--all", "--json"])).stdout;
  expect(json).not.toContain("## 索引");
});

test("G7: W250 on a closed singleton names (closed row L<n>)", async () => {
  const path = fresh();
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "ok", "--keep-body"])).code).toBe(0);
  const lines = readFileSync(path, "utf8").split("\n");
  const row = lines.findIndex((line) => /^\| 2 \|/.test(line)) + 1;
  expect(row).toBeGreaterThan(0);
  const check = await run(["check", path]);
  expect(check.stdout).toContain(`(closed row L${row})`);
});

test("G8: W278 copy hint names both header lines; W277 rename wording keeps line 2", async () => {
  const path = fresh();
  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  const copy = join(path, "..", "y.md");
  copyFileSync(path, copy);
  const checked = await run(["check", copy]);
  expect(checked.stdout).toContain("edit its first two lines to `# y.md 归档` and `<!-- issuemd:archive-file:v1 ledger=y.md -->`");
  // W277 rename scenario keeps its line-2 wording.
  const renamed = join(path, "..", "z.md");
  copyFileSync(path, renamed);
  copyFileSync(join(path, "..", "x.archive.md"), join(path, "..", "z.archive.md"));
  const rename = await run(["check", renamed]);
  expect(rename.stdout).toContain("edit its line 2 to `ledger=z.md`");
});

test("G9: writing.md says stop-family first labels do not stamp; 决定 is not a stop word", () => {
  const writing = reference("writing.md");
  const paragraph = writing.split("\n").find((line) => line.includes("stop family"));
  expect(paragraph).toBeDefined();
  expect(paragraph).toContain("结论");
  expect(paragraph).toContain("决定");
  expect(paragraph).toContain("stamp");
});
