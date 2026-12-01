import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

const dir = mkdtempSync(join(tmpdir(), "issuemd-close-idempotent-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
let sequence = 0;
function ledger(): string {
  const path = join(dir, `${++sequence}.md`);
  writeFileSync(path, `${template}\n`);
  return path;
}
async function issue(path: string) {
  const body = join(dir, `body-${++sequence}.txt`);
  writeFileSync(body, "**现象**：x\n\n**验收判据**：\n\n1. A\n");
  expect((await run(["new", path, "--title", "close probe", "--body-file", body])).code).toBe(0);
}

// A retried close is the common timeout path; `body` is idempotent, close was
// not, and whether it could be retried depended on whether --status was passed
// (dogfood #156).
test("repeating close --status --criteria is a no-op", async () => {
  const path = ledger();
  await issue(path);
  const first = await run(["close", path, "1", "--status", "已修", "--criteria", "1. NEW", "--drop-body"]);
  expect(first.code).toBe(0);
  const before = readFileSync(path, "utf8");
  const second = await run(["close", path, "1", "--status", "已修", "--criteria", "1. NEW", "--drop-body"]);
  expect(second.code).toBe(0);
  expect(second.stdout.trim()).toBe("(no changes)");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("repeating close --status with the same criteria and no --criteria is a no-op", async () => {
  const path = ledger();
  await issue(path);
  expect((await run(["close", path, "1", "--status", "已修", "--criteria", "1. NEW", "--drop-body"])).code).toBe(0);
  const before = readFileSync(path, "utf8");
  const retry = await run(["close", path, "1", "--status", "已修", "--drop-body"]);
  expect(retry.code).toBe(0);
  expect(retry.stdout.trim()).toBe("(no changes)");
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("a different status or criteria still refuses with --status", async () => {
  const path = ledger();
  await issue(path);
  expect((await run(["close", path, "1", "--status", "已修", "--criteria", "1. NEW", "--drop-body"])).code).toBe(0);
  const before = readFileSync(path, "utf8");
  const otherCriteria = await run(["close", path, "1", "--status", "已修", "--criteria", "1. OTHER", "--drop-body"]);
  expect(otherCriteria.code).toBe(2);
  expect(otherCriteria.stderr).toContain("only --criteria may update");
  const otherStatus = await run(["close", path, "1", "--status", "延后", "--drop-body"]);
  expect(otherStatus.code).toBe(2);
  expect(readFileSync(path, "utf8")).toBe(before);
});

test("close --criteria on an already closed row stays idempotent", async () => {
  const path = ledger();
  await issue(path);
  expect((await run(["close", path, "1", "--status", "已修", "--criteria", "1. NEW", "--drop-body"])).code).toBe(0);
  const before = readFileSync(path, "utf8");
  const same = await run(["close", path, "1", "--criteria", "1. NEW", "--drop-body"]);
  expect(same.code).toBe(0);
  expect(same.stdout.trim()).toBe("(no changes)");
  expect(readFileSync(path, "utf8")).toBe(before);
  const changed = await run(["close", path, "1", "--criteria", "1. CHANGED", "--drop-body"]);
  expect(changed.code).toBe(0);
  expect(changed.stderr).toContain("updated #1 criteria");
  expect(readFileSync(path, "utf8")).not.toBe(before);
});

test("--dry-run reports (no changes) for a no-op retry", async () => {
  const path = ledger();
  await issue(path);
  expect((await run(["close", path, "1", "--status", "已修", "--criteria", "1. NEW", "--drop-body"])).code).toBe(0);
  const before = readFileSync(path, "utf8");
  const retry = await run(["close", path, "1", "--status", "已修", "--criteria", "1. NEW", "--dry-run", "--drop-body"]);
  expect(retry.code).toBe(0);
  expect(retry.stdout.trim()).toBe("(no changes)");
  expect(readFileSync(path, "utf8")).toBe(before);
});
test("a no-op retry still reports the pipe escape notice", async () => {
  const path = ledger();
  await issue(path);
  expect((await run(["close", path, "1", "--status", "已修", "--criteria", "a|b", "--drop-body"])).code).toBe(0);
  const retry = await run(["close", path, "1", "--status", "已修", "--criteria", "a|b", "--drop-body"]);
  expect(retry.code).toBe(0);
  expect(retry.stdout.trim()).toBe("(no changes)");
  expect(retry.stderr).toContain("W205");
});
