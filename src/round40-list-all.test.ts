import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 40 §7 / §12 R9 (#263): list --all, closed-category --status, failure envelope.

const root = mkdtempSync(join(tmpdir(), "issuemd-round40-list-all-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const fresh = () => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, canonical);
  return path;
};
const json = async (...args: string[]) => {
  const result = await run(["list", ...args]);
  return { ...result, body: result.stdout.trim().startsWith("{") ? JSON.parse(result.stdout) : undefined };
};

test("list --all --json: both tables, one snapshot, table per issue", async () => {
  const path = fresh();
  const all = await json(path, "--all", "--json");
  expect(all.code).toBe(0);
  expect(all.body.table).toBe("all");
  const open = await json(path, "--json");
  const closed = await json(path, "--closed", "--json");
  expect(all.body.issueCount).toBe(open.body.issueCount + closed.body.issueCount);
  expect(all.body.rowCount).toBe(open.body.rowCount + closed.body.rowCount);
  expect(all.body.snapshot).toBe(open.body.snapshot);
  const tables = all.body.issues.map((issue: { table: string }) => issue.table);
  expect(tables).toEqual([...open.body.issues.map(() => "open"), ...closed.body.issues.map(() => "closed")]);
  expect(all.body.issues[tables.indexOf("closed")].criteria).toBeDefined();
});

test("list --all text: header, open section, one blank line, header, closed section", async () => {
  const path = fresh();
  const all = await run(["list", path, "--all"]);
  expect(all.code).toBe(0);
  const open = (await run(["list", path])).stdout;
  const closed = (await run(["list", path, "--closed"])).stdout;
  expect(all.stdout).toBe("## 索引\n" + open + "\n## 已关闭\n" + closed);
});

test("list --all --status 已修 only shows the matching closed rows", async () => {
  const path = fresh();
  const all = await json(path, "--all", "--status", "已修", "--json");
  expect(all.code).toBe(0);
  expect(all.body.issues.map((issue: { table: string; status: string }) => [issue.table, issue.status])).toEqual([["closed", "已修"]]);
  const text = await run(["list", path, "--all", "--status", "已修"]);
  expect(text.stdout.startsWith("\n")).toBe(false);
  expect(text.stdout).not.toContain("未决");
});

test("--all with --closed is exit 2 (error envelope under --json)", async () => {
  const path = fresh();
  const result = await json(path, "--all", "--closed", "--json");
  expect(result.code).toBe(2);
  expect(result.body).toMatchObject({ ok: false, code: 2, command: "list" });
  expect(result.body.error).toContain("--all");
  expect((await run(["list", path, "--all", "--closed"])).code).toBe(2);
});

test("a closed-category --status reads the closed table by itself", async () => {
  const path = fresh();
  const result = await json(path, "--status", "已修", "--json");
  expect(result.code).toBe(0);
  expect(result.body.table).toBe("closed");
  expect(result.body.issues.map((issue: { status: string }) => issue.status)).toEqual(["已修"]);
  expect(result.stderr).not.toContain("--closed");
  const several = await json(path, "--status", "已修,撤回", "--json");
  expect(several.code).toBe(0);
  expect(several.body.table).toBe("closed");
  expect(several.body.issues.length).toBe(2);
  // Open-category statuses still read the open table.
  expect((await json(path, "--status", "未决", "--json")).body.table).toBe("open");
});

test("open and closed statuses together need --all", async () => {
  const path = fresh();
  const result = await json(path, "--status", "未决,已修", "--json");
  expect(result.code).toBe(2);
  expect(result.body).toMatchObject({ ok: false, code: 2, command: "list" });
  expect(result.body.error).toContain("--all");
  const ok = await json(path, "--all", "--status", "未决,已修", "--json");
  expect(ok.code).toBe(0);
  expect(ok.body.issues.map((issue: { table: string }) => issue.table)).toEqual(["open", "closed"]);
});

test("an open status with --closed is a refusal (exit 2), an error envelope under --json", async () => {
  const path = fresh();
  const result = await json(path, "--status", "未决", "--closed", "--json");
  expect(result.code).toBe(2);
  expect(result.body).toMatchObject({ ok: false, code: 2, command: "list" });
  expect(result.body.error).toContain("未决");
  expect((await run(["list", path, "--status", "未决", "--closed"])).code).toBe(2);
});

test("no match stays exit 1 with the success-shaped envelope", async () => {
  const path = fresh();
  const result = await json(path, "--status", "观察", "--priority", "P0", "--json");
  expect(result.code).toBe(1);
  expect(result.body.issueCount).toBe(0);
  expect(result.body.ok).toBeUndefined();
});

test("--expand with --all expands both tables by id", async () => {
  const path = fresh();
  const result = await json(path, "--all", "--expand", "--json");
  expect(result.code).toBe(0);
  const ids = result.body.issues.map((issue: { id: string; table: string }) => `${issue.table}:${issue.id}`);
  expect(ids).toContain("open:2");
  expect(ids).toContain("closed:7");
  expect(ids).toContain("closed:20");
  expect(result.body.issues.every((issue: { count: number }) => issue.count === 1)).toBe(true);
});

test("--all --with-body behaves like --closed --with-body for closed rows", async () => {
  const path = fresh();
  const all = await json(path, "--all", "--json", "--with-body");
  const closed = await json(path, "--closed", "--json", "--with-body");
  expect(all.code).toBe(0);
  const fromAll = all.body.issues.filter((issue: { table: string }) => issue.table === "closed")
    .map(({ table: _table, ...rest }: Record<string, unknown>) => rest);
  expect(fromAll).toEqual(closed.body.issues);
});

test("any list failure with exit >= 2 under --json prints an error envelope", async () => {
  const path = fresh();
  const bad = await json(path, "--status", "没有这个状态", "--json");
  expect(bad.code).toBe(2);
  expect(bad.body).toMatchObject({ ok: false, code: 2, command: "list" });
  expect(bad.body.error).toContain("unknown status");
});

test("--all open rows equal the plain open views (with-body and expand)", async () => {
  const path = fresh();
  const strip = (issues: Record<string, unknown>[], table: string) =>
    issues.filter((issue) => issue.table === table).map(({ table: _t, ...rest }) => rest);
  const allBody = await json(path, "--all", "--json", "--with-body");
  const openBody = await json(path, "--json", "--with-body");
  expect(strip(allBody.body.issues, "open")).toEqual(openBody.body.issues);
  const allExpand = await json(path, "--all", "--expand", "--json");
  const openExpand = await json(path, "--expand", "--json");
  expect(strip(allExpand.body.issues, "open")).toEqual(openExpand.body.issues);
});

test("priority hint after an auto-selected closed table does not say drop --closed", async () => {
  const path = fresh();
  const result = await run(["list", path, "--status", "已修", "--priority", "P1"]);
  expect(result.stderr).not.toContain("drop --closed");
  expect(result.stderr).toContain("--all");
});
