import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { run } from "../../src/cli.js";
import { currentPidNamespace } from "../../src/lock.js";

// Dogfood #222: a leftover lock says who held it, and `unlock` clears it only
// when it is provably stale. Since round 38 a waiting write reclaims such a
// lock itself (tests/write-lock-reclaim.test.ts).

const dir = mkdtempSync(join(tmpdir(), "issuemd-r36-lock-"));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); delete process.env.ISSUEMD_TEST_LOCK_AGE_MS; });
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
let seq = 0;
const ledger = () => { const p = join(dir, `${++seq}.md`); writeFileSync(p, template); return p; };
const lockOf = (path: string) => join(dir, `.${basename(path)}.issuemd-lock`);
const dead = 999_999;
const pidns = currentPidNamespace();
const namespaceRecord = pidns ? `pidns=${pidns}\n` : "";

test("a timeout names the holder and says the pid is gone", async () => {
  const path = ledger();
  // Young: an old one is reclaimed by the write itself since round 38 (#222).
  writeFileSync(lockOf(path), `${dead}\nhost=${hostname()}\n${namespaceRecord}started=${new Date().toISOString()}\ntoken=aa\n`);
  const result = await run(["new", path, "--title", "t"]);
  expect(result.code).toBe(4);
  expect(result.stderr).toContain(`pid ${dead} on ${hostname()}`);
  expect(result.stderr).toContain("not running on this host");
  // Round 41 A4: a young lock says when it is reclaimed instead of pointing at unlock.
  expect(result.stderr).toContain("retry in about");
  expect(existsSync(lockOf(path))).toBe(true);
});

test("unlock --dry-run lists the checks; --confirm removes a stale lock", async () => {
  const path = ledger();
  writeFileSync(lockOf(path), `${dead}\nhost=${hostname()}\nstarted=2026-01-01T00:00:00.000Z\ntoken=bb\n`);
  const dry = await run(["unlock", path, "--dry-run"]);
  expect(dry.code).toBe(0);
  expect(dry.stderr).toContain("ok   owner exited");
  expect(existsSync(lockOf(path))).toBe(true);
  expect((await run(["unlock", path, "--confirm"])).code).toBe(0);
  expect(existsSync(lockOf(path))).toBe(false);
  expect((await run(["new", path, "--title", "t"])).code).toBe(0);
});

test("unlock refuses a live pid, another host, a legacy pid-only lock, and a young lock", async () => {
  const cases = [
    `${process.pid}\nhost=${hostname()}\nstarted=2026-01-01T00:00:00.000Z\ntoken=cc\n`,
    `${dead}\nhost=some-other-host\nstarted=2026-01-01T00:00:00.000Z\ntoken=dd\n`,
    `${dead}\n`,
    `${dead}\nhost=${hostname()}\nstarted=${new Date().toISOString()}\ntoken=ee\n`,
  ];
  for (const content of cases) {
    const path = ledger();
    writeFileSync(lockOf(path), content);
    const result = await run(["unlock", path, "--confirm"]);
    expect(result.code).toBe(3);
    expect(result.stderr).toContain("not removed");
    expect(readFileSync(lockOf(path), "utf8")).toBe(content);
  }
});

test("a successful write leaves no lock and the new lock format round-trips", async () => {
  const path = ledger();
  expect((await run(["new", path, "--title", "t"])).code).toBe(0);
  expect(existsSync(lockOf(path))).toBe(false);
  expect((await run(["unlock", path, "--dry-run"])).stdout).toBe("(no changes)\n");
});

test("the test-only age override is inert without the hook switch", async () => {
  const path = ledger();
  const content = `${dead}\nhost=${hostname()}\nstarted=${new Date().toISOString()}\ntoken=ff\n`;
  writeFileSync(lockOf(path), content);
  process.env.ISSUEMD_TEST_LOCK_AGE_MS = "999999999";
  try {
    expect((await run(["unlock", path, "--confirm"])).code).toBe(3);
    process.env.ISSUEMD_TEST_HOOKS = "1";
    expect((await run(["unlock", path, "--confirm"])).code).toBe(0);
  } finally {
    delete process.env.ISSUEMD_TEST_LOCK_AGE_MS;
    delete process.env.ISSUEMD_TEST_HOOKS;
  }
});

test("unlock: a missing ledger exits 1; a lock replaced between check and removal is kept", async () => {
  expect((await run(["unlock", join(dir, "nope.md"), "--dry-run"])).code).toBe(1);
  const { readLock, removeCheckedLock } = await import("../../src/lock.js");
  const path = ledger();
  writeFileSync(lockOf(path), `${dead}\nhost=${hostname()}\nstarted=2026-01-01T00:00:00.000Z\ntoken=gg\n`);
  const checked = readLock(path);
  const fresh = `${process.pid}\nhost=${hostname()}\nstarted=${new Date().toISOString()}\ntoken=hh\n`;
  writeFileSync(lockOf(path), fresh);
  expect(removeCheckedLock(path, checked)).toBe("changed");
  expect(readFileSync(lockOf(path), "utf8")).toBe(fresh);
});
