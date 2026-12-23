import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writer } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Upgrading legacy closed rows: a cell with list markers can be recorded
// explicitly with `sync --criteria-items`, which asks the operator to confirm
// the split once instead of leaving every later read to guess.

const dir = tempDir("issuemd-criteria-items-sync-");
const fixture = writer(dir);

async function legacyClosed(cell: string): Promise<string> {
  const path = fixture(canonical);
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "Legacy placeholder", "--drop-body"])).code).toBe(0);
  const old = readFileSync(path, "utf8");
  expect(old).toContain("| Legacy placeholder |");
  writeFileSync(path, old.replace("| Legacy placeholder |", `| ${cell} |`));
  expect(readFileSync(path, "utf8")).not.toContain("criteria-items:v1");
  return path;
}

test("sync --criteria-items previews, then applies only with the previewed snapshot", async () => {
  const path = await legacyClosed("1. 甲；2. 乙；3. 丙");
  const before = readFileSync(path, "utf8");
  // Without --confirm it is a preview (#212/#233: exit 0, like --dry-run).
  const preview = await run(["sync", path, "--criteria-items"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("#2");
  expect(readFileSync(path, "utf8")).toBe(before);
  const snapshot = (await run(["check", path, "--json"]).then((r) => JSON.parse(r.stdout).snapshot)) as string;
  const applied = await run(["sync", path, "--criteria-items", "--confirm", "--if-unchanged", snapshot]);
  expect(applied.code).toBe(0);
  expect(readFileSync(path, "utf8")).toContain("criteria-items:v1 id=2");
  const view = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(view.criteriaItems).toEqual(["甲", "乙", "丙"]);
  // A second run is a no-op.
  expect((await run(["sync", path, "--criteria-items"])).stdout).toContain("(no changes)");
});

async function upgrade(path: string): Promise<void> {
  const snapshot = JSON.parse((await run(["check", path, "--json"])).stdout).snapshot as string;
  expect((await run(["sync", path, "--criteria-items", "--confirm", "--if-unchanged", snapshot])).code).toBe(0);
}

test("check is quiet once the cell has a record", async () => {
  const path = await legacyClosed("1. 甲；2. 乙");
  await upgrade(path);
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(report.diagnostics.warnings.filter(({ code }: { code: string }) => code === "W274")).toHaveLength(0);
});

test("a correctable stale record is replaced through the preview", async () => {
  const path = await legacyClosed("1. 甲；2. 乙");
  await upgrade(path);
  // Hand-edit the cell (not `close --criteria`, which now removes the record),
  // leaving a record whose fingerprint no longer matches.
  const text = readFileSync(path, "utf8").replace("| 1. 甲；2. 乙 |", "| 1. 甲；2. 乙；3. 丙 |");
  writeFileSync(path, text);
  const report = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(report.diagnostics.warnings.find(({ code }: { code: string }) => code === "W274")?.message).toContain("stale");
  const preview = await run(["sync", path, "--criteria-items"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("replace #2");
  const snapshot = JSON.parse((await run(["check", path, "--json"])).stdout).snapshot as string;
  expect((await run(["sync", path, "--criteria-items", "--confirm", "--if-unchanged", snapshot])).code).toBe(0);
  const view = JSON.parse((await run(["show", path, "2", "--json"])).stdout);
  expect(view.criteriaItems).toEqual(["甲", "乙", "丙"]);
});


test("bulk criteria repair preserves the stronger evidence in a kept body", async () => {
  const path = fixture(canonical);
  const body = fixture("**验收判据**：1. First；2. Second\n");
  expect((await run(["body", path, "2", "--body-file", body])).code).toBe(0);
  expect((await run(["close", path, "2", "--criteria-from-body", "--keep-body"])).code).toBe(0);
  // A small historical fixture: the exact body was kept but no item record survived.
  const text = readFileSync(path, "utf8");
  expect(text).toContain("criteria-items:v1 id=2");
  writeFileSync(path, text.replace(/^### 关闭判据记录 #2[^\n]*\n[\s\S]*?^<!-- issuemd:criteria-items:end -->\n/m, ""));
  const before = readFileSync(path);
  const preview = await run(["sync", path, "--criteria-items", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("preserved body supplies different item boundaries");
  expect(preview.stdout).not.toContain("+<!-- issuemd:criteria-items:v1");
  expect(readFileSync(path)).toEqual(before);
});
