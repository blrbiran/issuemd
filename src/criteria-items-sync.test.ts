import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Upgrading legacy closed rows: a cell with list markers can be recorded
// explicitly with `sync --criteria-items`, which asks the operator to confirm
// the split once instead of leaving every later read to guess.

const dir = mkdtempSync(join(tmpdir(), "issuemd-criteria-items-sync-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
function fixture(text: string): string {
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, text);
  return path;
}

async function legacyClosed(cell: string): Promise<string> {
  const path = fixture(canonical);
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", cell])).code).toBe(0);
  expect(readFileSync(path, "utf8")).not.toContain("criteria-items:v1");
  return path;
}

test("sync --criteria-items records a splitable legacy cell", async () => {
  const path = await legacyClosed("1. 甲；2. 乙；3. 丙");
  const preview = await run(["sync", path, "--criteria-items", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("#2");
  const result = await run(["sync", path, "--criteria-items"]);
  expect(result.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("criteria-items:v1 id=2");
  const view = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(view.criteriaItems).toEqual(["甲", "乙", "丙"]);
  // A second run is a no-op.
  expect((await run(["sync", path, "--criteria-items"])).stdout).toContain("(no changes)");
});

test("sync --criteria-items skips cells it cannot prove and names them", async () => {
  const path = await legacyClosed("单一判据；含分号");
  const result = await run(["sync", path, "--criteria-items"]);
  expect(result.code).toBe(0);
  expect(readFileSync(path, "utf8")).not.toContain("criteria-items:v1");
  expect(result.stdout).toContain("(no changes)");
  expect(result.stderr).toContain("#2");
  expect(result.stderr).toContain("cannot prove");
});

test("sync --criteria-items leaves recorded rows alone", async () => {
  const path = fixture(canonical);
  const body = fixture("**验收判据**\n\n1. 甲\n2. 乙\n");
  expect((await run(["body", path, "2", "--body-file", body])).code).toBe(0);
  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  const before = readFileSync(path, "utf8");
  const result = await run(["sync", path, "--criteria-items"]);
  expect(result.code).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("check warns about a splitable closed cell without a record", async () => {
  const path = await legacyClosed("1. 甲；2. 乙");
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  const warning = report.warnings.find(({ code }: { code: string }) => code === "W274");
  // One summary warning per ledger, naming the affected ids.
  expect(warning?.message).toContain("#2");
  expect(report.warnings.filter(({ code }: { code: string }) => code === "W274")).toHaveLength(1);
  // Advisory: --strict still passes on this warning alone.
  expect((await run(["check", path, "--strict"])).code).toBe(0);
});

test("check is quiet once the cell has a record", async () => {
  const path = await legacyClosed("1. 甲；2. 乙");
  expect((await run(["sync", path, "--criteria-items"])).code).toBe(0);
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(report.warnings.filter(({ code }: { code: string }) => code === "W274")).toHaveLength(0);
});

test("a stale record (cell corrected later) is reported, not trusted", async () => {
  const path = await legacyClosed("1. 甲；2. 乙");
  expect((await run(["sync", path, "--criteria-items"])).code).toBe(0);
  expect((await run(["close", path, "2", "--criteria", "1. 甲"])).code).toBe(0);
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  const warning = report.warnings.find(({ code }: { code: string }) => code === "W274");
  expect(warning?.message).toContain("stale");
  const view = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(view.criteriaItems).toEqual(["甲"]);
});

test("a malformed record blocks writes and is reported as an error", async () => {
  const path = await legacyClosed("1. 甲；2. 乙");
  const broken = `${readFileSync(path, "utf8").trimEnd()}\n\n### 关闭判据记录 #2（2026-11-30）\n<!-- issuemd:criteria-items:v1 id=2 cell=0123456789abcdef lines=9 -->\n~~~\n甲\n~~~\n<!-- issuemd:criteria-items:end -->\n`;
  writeFileSync(path, broken);
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(report.errors.some(({ code }: { code: string }) => code === "E131")).toBe(true);
});