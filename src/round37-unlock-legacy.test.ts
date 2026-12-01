import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 37 B3 (#222): a pid-only lock from an older build can be removed with
// an explicit `unlock --confirm --legacy`, only when its pid is not running on
// this host, its mtime is at least 10 minutes old, and its bytes are unchanged.

const dir = mkdtempSync(join(tmpdir(), "issuemd-r37-unlock-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
let seq = 0;
const dead = 999_999;
function legacyLock(content = `${dead}\n`, ageSeconds = 3600): { path: string; lock: string } {
  const path = join(dir, `${++seq}.md`);
  writeFileSync(path, template);
  const lock = join(dir, `.${seq}.md.issuemd-lock`);
  writeFileSync(lock, content);
  const when = (Date.now() - ageSeconds * 1000) / 1000;
  utimesSync(lock, when, when);
  return { path, lock };
}

test("B3 without --legacy, a pid-only lock refusal names --legacy, its conditions and the shared-disk risk", async () => {
  const { path, lock } = legacyLock();
  const result = await run(["unlock", path, "--confirm"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("--legacy");
  expect(result.stderr).toContain("10 min");
  expect(result.stderr).toContain("no host");
  expect(result.stderr).toMatch(/another machine/);
  expect(existsSync(lock)).toBe(true);
});

test("B3 --dry-run --legacy shows the checks and keeps the lock; --confirm --legacy removes it", async () => {
  const { path, lock } = legacyLock();
  const dry = await run(["unlock", path, "--dry-run", "--legacy"]);
  expect(dry.code).toBe(0);
  expect(dry.stderr).toContain("ok   pid-only lock");
  expect(dry.stderr).toContain(`ok   owner exited: pid ${dead} is not running on this host`);
  expect(dry.stderr).toContain("ok   old enough");
  expect(existsSync(lock)).toBe(true);
  const removed = await run(["unlock", path, "--confirm", "--legacy"]);
  expect(removed.code).toBe(0);
  expect(existsSync(lock)).toBe(false);
  expect((await run(["new", path, "--title", "t"])).code).toBe(0);
});

test("B3 --legacy refuses a live pid or a young lock with exit 3", async () => {
  for (const [content, age] of [[`${process.pid}\n`, 3600], [`${dead}\n`, 60]] as const) {
    const { path, lock } = legacyLock(content, age);
    const result = await run(["unlock", path, "--confirm", "--legacy"]);
    expect(result.code).toBe(3);
    expect(readFileSync(lock, "utf8")).toBe(content);
  }
});

test("B3 --legacy does not apply to a lock that records a host", async () => {
  const { path, lock } = legacyLock(`${dead}\nhost=${hostname()}\nstarted=2026-01-01T00:00:00.000Z\ntoken=aa\n`);
  const result = await run(["unlock", path, "--confirm", "--legacy"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("--legacy only applies to a pid-only lock");
  expect(existsSync(lock)).toBe(true);
});

test("B3 --legacy: lock bytes that change between check and removal exit 4 and keep the new lock", async () => {
  const { path, lock } = legacyLock();
  const { __setTestHook } = await import("./io.js");
  const previous = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => { if (stage === "unlock-checked") writeFileSync(lock, "424242\n"); });
  try {
    const result = await run(["unlock", path, "--confirm", "--legacy"]);
    expect(result.code).toBe(4);
    expect(readFileSync(lock, "utf8")).toBe("424242\n");
  } finally {
    __setTestHook(undefined);
    if (previous === undefined) delete process.env.ISSUEMD_TEST_HOOKS; else process.env.ISSUEMD_TEST_HOOKS = previous;
  }
});

test("B3 --json --dry-run --legacy carries the checks", async () => {
  const { path } = legacyLock();
  const result = await run(["unlock", path, "--dry-run", "--legacy", "--json"]);
  expect(result.code).toBe(0);
  const envelope = JSON.parse(result.stdout);
  expect(envelope.checks.map((c: { name: string }) => c.name)).toEqual(["regular file", "pid-only lock", "owner exited", "old enough"]);
  expect(envelope.legacy).toBe(true);
});
