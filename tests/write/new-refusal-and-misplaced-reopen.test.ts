/**
 * Tester issues filed during round 10 (#423, #424), by their acceptance
 * criteria.
 */
import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { printedToken, tempDir, zhStarter } from "../kit.js";

const dir = tempDir("issuemd-new-refusal-reopen-");
let counter = 0;
const fresh = () => join(dir, `l-${counter++}.md`);

test("#423: a refused new on a missing ledger names no id; preview and apply still do", async () => {
  for (const extra of [[], ["--id", "77"]]) {
    const path = fresh();
    const refused = await run(["new", path, "--title", "T", ...extra, "--json"]);
    expect(refused.code).toBe(2);
    expect(existsSync(path)).toBe(false);
    const envelope = JSON.parse(refused.stdout);
    expect(envelope.id).toBeUndefined();
    expect(envelope.nextCommand).toContain("--create");
    const preview = await run(["new", path, "--title", "T", ...extra, "--dry-run", "--json"]);
    expect(JSON.parse(preview.stdout).id).toBe(extra.length ? "77" : "1");
    const token = JSON.parse(preview.stdout).ifUnchanged as string;
    const stale = await run(["new", path, "--title", "T", ...extra, "--if-unchanged", token, "--json"]);
    expect(stale.code).toBe(2);
    expect(JSON.parse(stale.stdout).id).toBeUndefined();
    const created = await run(["new", path, "--title", "T", ...extra, "--create", "--json"]);
    expect(created.code).toBe(0);
    expect(JSON.parse(created.stdout).id).toBe(extra.length ? "77" : "1");
  }
});

test("#424: reopening a misplaced open row keeps its cell as acceptance criteria; a real closing reason stays one", async () => {
  const path = fresh();
  const closedTable = "| # | 状态 | P | 摘要 | 判据 |\n|---|---|---|---|---|\n";
  writeFileSync(path, zhStarter.replace(closedTable, `${closedTable}| 1 | 未决 | P2 | 甲 | 能登录 |\n| 2 | 决定不改 | P2 | 乙 | 产品裁决 |\n`));
  const next = JSON.parse((await run(["check", path, "--json"])).stdout).diagnostics.errors.find((e: { code: string }) => e.code === "E112").next as string;
  expect(next).toContain("reopen");
  const preview = await run(["reopen", path, "1", "--status", "未决", "--dry-run"]);
  expect((await run(["reopen", path, "1", "--status", "未决", "--if-unchanged", printedToken(preview.stdout + preview.stderr)])).code).toBe(0);
  const shown = JSON.parse((await run(["show", path, "1", "--json"])).stdout);
  expect(shown.criteriaItems).toEqual(["能登录"]);
  expect(shown.body.content).toContain("**验收判据**：能登录");
  expect((await run(["check", path, "--strict"])).code).toBe(0);
  expect((await run(["reopen", path, "2"])).code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("**关闭理由**：产品裁决");
});
