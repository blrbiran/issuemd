import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 38 #222: a write that waits on a provably stale lock (same host, pid
// gone, at least 60 s old, bytes unchanged) reclaims it and proceeds. Locks
// from another host, pid-only locks, young locks and live holders still make
// the write exit 4.

const dir = mkdtempSync(join(tmpdir(), "issuemd-r38-reclaim-"));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
let seq = 0;
const ledger = () => { const p = join(dir, `${++seq}.md`); writeFileSync(p, template); return p; };
const lockOf = (path: string) => join(dir, `.${path.split("/").at(-1)}.issuemd-lock`);
const dead = 999_999;

test("a stale lock older than the threshold with a dead pid is reclaimed and the write succeeds", async () => {
  const path = ledger();
  writeFileSync(lockOf(path), `${dead}\nhost=${hostname()}\nstarted=2026-01-01T00:00:00.000Z\ntoken=aa\n`);
  const result = await run(["new", path, "--title", "reclaimed"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain(`note: reclaimed a stale lock left by pid ${dead} on ${hostname()} (started 2026-01-01T00:00:00.000Z)`);
  expect(result.stderr.match(/reclaimed a stale lock/g)?.length).toBe(1);
  expect(existsSync(lockOf(path))).toBe(false);
  expect(readFileSync(path, "utf8")).toContain("reclaimed");
});

test("a young stale lock still exits 4 with the unlock hint", async () => {
  const path = ledger();
  const content = `${dead}\nhost=${hostname()}\nstarted=${new Date().toISOString()}\ntoken=bb\n`;
  writeFileSync(lockOf(path), content);
  const result = await run(["new", path, "--title", "t"]);
  expect(result.code).toBe(4);
  expect(result.stderr).toContain("not running on this host");
  expect(result.stderr).toContain("issuemd unlock");
  expect(result.stderr).not.toContain("reclaimed");
  expect(readFileSync(lockOf(path), "utf8")).toBe(content);
});

test("a lock from another host, a pid-only lock and a live holder are never reclaimed", async () => {
  const cases = [
    `${dead}\nhost=some-other-host\nstarted=2026-01-01T00:00:00.000Z\ntoken=cc\n`,
    `${dead}\n`,
    `${process.pid}\nhost=${hostname()}\nstarted=2026-01-01T00:00:00.000Z\ntoken=dd\n`,
  ];
  for (const content of cases) {
    const path = ledger();
    writeFileSync(lockOf(path), content);
    const result = await run(["new", path, "--title", "t"]);
    expect(result.code).toBe(4);
    expect(result.stderr).not.toContain("reclaimed");
    expect(readFileSync(lockOf(path), "utf8")).toBe(content);
  }
}, 20_000);

test("the test-only age override makes a fresh dead lock reclaimable only with the hook switch", async () => {
  const path = ledger();
  writeFileSync(lockOf(path), `${dead}\nhost=${hostname()}\nstarted=${new Date().toISOString()}\ntoken=ee\n`);
  process.env.ISSUEMD_TEST_LOCK_AGE_MS = "120000";
  try {
    expect((await run(["new", path, "--title", "t"])).code).toBe(4);
    process.env.ISSUEMD_TEST_HOOKS = "1";
    const result = await run(["new", path, "--title", "t"]);
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("reclaimed a stale lock");
  } finally {
    delete process.env.ISSUEMD_TEST_LOCK_AGE_MS;
    delete process.env.ISSUEMD_TEST_HOOKS;
  }
}, 10_000);
