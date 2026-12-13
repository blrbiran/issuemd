import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { run } from "../../src/cli.js";
import { __setTestHook } from "../../src/io.js";
import { setPidNamespaceReaderForTest } from "../../src/lock.js";
import { archiveWrites, withoutLockPoll } from "../kit.js";

// Round 38 #222: a write that waits on a provably stale lock (same host, pid
// gone, at least 60 s old, bytes unchanged) reclaims it and proceeds. Locks
// from another host, pid-only locks, young locks and live holders still make
// the write exit 4.

const dir = mkdtempSync(join(tmpdir(), "issuemd-r38-reclaim-"));
// These locks record no pid namespace; pin "neither side has one" so the
// round 38 reclaim path is what runs on Linux too (round 39 §6).
beforeAll(() => { setPidNamespaceReaderForTest(() => undefined); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); __setTestHook(undefined); delete process.env.ISSUEMD_TEST_HOOKS; setPidNamespaceReaderForTest(undefined); });
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
let seq = 0;
const ledger = () => { const p = join(dir, `${++seq}.md`); writeFileSync(p, template); return p; };
const lockOf = (path: string) => join(dir, `.${basename(path)}.issuemd-lock`);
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

test("a young stale lock still exits 4 and says when it will be reclaimed", async () => {
  const path = ledger();
  const content = `${dead}\nhost=${hostname()}\nstarted=${new Date().toISOString()}\ntoken=bb\n`;
  writeFileSync(lockOf(path), content);
  const result = await withoutLockPoll(() => run(["new", path, "--title", "t"]));
  expect(result.code).toBe(4);
  expect(result.stderr).toContain("not running on this host");
  expect(result.stderr).toContain("retry in about");
  expect(result.stderr).not.toContain("reclaimed;");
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
    const result = await withoutLockPoll(() => run(["new", path, "--title", "t"]));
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
    expect((await withoutLockPoll(() => run(["new", path, "--title", "t"]))).code).toBe(4);
    process.env.ISSUEMD_TEST_HOOKS = "1";
    const result = await run(["new", path, "--title", "t"]);
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("reclaimed a stale lock");
  } finally {
    delete process.env.ISSUEMD_TEST_LOCK_AGE_MS;
    delete process.env.ISSUEMD_TEST_HOOKS;
  }
}, 10_000);

const staleLock = (token: string) => `${dead}\nhost=${hostname()}\nstarted=2026-01-01T00:00:00.000Z\ntoken=${token}\n`;
const withHook = async <T>(hook: (stage: string) => void, body: () => Promise<T>): Promise<T> => {
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook(hook);
  try {
    return await body();
  } finally {
    __setTestHook(undefined);
    delete process.env.ISSUEMD_TEST_HOOKS;
  }
};

test("a reclaim in progress (fresh sentinel held by a live process) blocks auto-reclaim", async () => {
  const path = ledger();
  const content = staleLock("ff");
  writeFileSync(lockOf(path), content);
  const sentinel = `${lockOf(path)}.reclaim`;
  writeFileSync(sentinel, `${process.pid}\nhost=${hostname()}\nstarted=${new Date().toISOString()}\ntoken=s1\n`);
  const result = await withoutLockPoll(() => run(["new", path, "--title", "t"]));
  expect(result.code).toBe(4);
  expect(result.stderr).not.toContain("reclaimed");
  expect(readFileSync(lockOf(path), "utf8")).toBe(content);
  expect(existsSync(sentinel)).toBe(true);
}, 10_000);

test("a sentinel left by a dead reclaimer is cleared once old, then the stale lock is reclaimed", async () => {
  const path = ledger();
  writeFileSync(lockOf(path), staleLock("gg"));
  const sentinel = `${lockOf(path)}.reclaim`;
  writeFileSync(sentinel, `${dead}\nhost=${hostname()}\nstarted=2026-01-01T00:00:00.000Z\ntoken=s2\n`);
  const old = new Date(Date.now() - 120_000);
  utimesSync(sentinel, old, old);
  const result = await run(["new", path, "--title", "t"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("reclaimed a stale lock");
  expect(existsSync(sentinel)).toBe(false);
  expect(existsSync(lockOf(path))).toBe(false);
});

test("a rename error while reclaiming means not reclaimed: the write waits and exits 4, no crash", async () => {
  const path = ledger();
  const content = staleLock("hh");
  writeFileSync(lockOf(path), content);
  const result = await withHook((stage) => {
    if (stage === "reclaim-rename") throw Object.assign(new Error("simulated EBUSY"), { code: "EBUSY" });
  }, () => withoutLockPoll(() => run(["new", path, "--title", "t"])));
  expect(result.code).toBe(4);
  expect(result.stderr).not.toContain("reclaimed");
  expect(readFileSync(lockOf(path), "utf8")).toBe(content);
  expect(existsSync(`${lockOf(path)}.reclaim`)).toBe(false);
  expect(readdirSync(dir).filter((name) => name.startsWith(".issuemd-unlock-"))).toEqual([]);
}, 10_000);

test("a writer whose lock token is gone before the commit rename writes nothing and exits 4", async () => {
  const path = ledger();
  const before = readFileSync(path, "utf8");
  const intruder = `${process.pid}\nhost=${hostname()}\nstarted=${new Date().toISOString()}\ntoken=intruder\n`;
  const result = await withHook((stage) => {
    if (stage === "commit-check") writeFileSync(lockOf(path), intruder);
  }, () => run(["new", path, "--title", "lost"]));
  expect(result.code).toBe(4);
  expect(result.stderr).toContain("lost its lock");
  expect(readFileSync(path, "utf8")).toBe(before);
  // Someone else's lock is never removed by the loser.
  expect(readFileSync(lockOf(path), "utf8")).toBe(intruder);
  rmSync(lockOf(path));
});

const closeLedger = async () => {
  const path = ledger();
  const body = join(dir, "close-body.md");
  writeFileSync(body, "**现象**：prose to back up\n\n**验收判据**：\n- y\n");
  expect((await run(["new", path, "--title", "c", "--body-file", body])).code).toBe(0);
  return path;
};
const archiveOf = (path: string) => path.replace(/\.md$/, ".archive.md");

test.skipIf(!archiveWrites)("a close whose lock token is gone at the ledger rename (archive frame already landed) leaves the ledger unchanged", async () => {
  const path = await closeLedger();
  const before = readFileSync(path, "utf8");
  const intruder = `${process.pid}\nhost=${hostname()}\nstarted=${new Date().toISOString()}\ntoken=intruder2\n`;
  let ledgerWrite = false;
  const result = await withHook((stage) => {
    // Only the check inside writeAtomically, after the frame was published.
    if (stage === "ledger-write") ledgerWrite = true;
    if (stage === "commit-check" && ledgerWrite) writeFileSync(lockOf(path), intruder);
  }, () => run(["close", path, "1"]));
  expect(result.code).toBe(4);
  expect(result.stderr).toContain(`the write lost its lock on '${path}'`);
  expect(result.stderr).toContain("the ledger was not changed; the backup frame was written to");
  expect(result.stderr).toContain("(a retry reuses an identical frame)");
  expect(readFileSync(path, "utf8")).toBe(before);
  expect(existsSync(archiveOf(path))).toBe(true);
  expect(readFileSync(lockOf(path), "utf8")).toBe(intruder);
  rmSync(lockOf(path));
});

test.skipIf(!archiveWrites)("a close whose lock token is gone right before the archive rename writes nothing at all", async () => {
  const path = await closeLedger();
  const before = readFileSync(path, "utf8");
  const intruder = `${process.pid}\nhost=${hostname()}\nstarted=${new Date().toISOString()}\ntoken=intruder3\n`;
  let checks = 0;
  const result = await withHook((stage) => {
    // The first check is before publishFrames; the second is publishFrames' own.
    if (stage === "commit-check" && ++checks === 2) writeFileSync(lockOf(path), intruder);
  }, () => run(["close", path, "1"]));
  expect(result.code).toBe(4);
  expect(result.stderr).toContain(`the write lost its lock on '${path}'`);
  expect(result.stderr).toContain("nothing written");
  expect(readFileSync(path, "utf8")).toBe(before);
  expect(existsSync(archiveOf(path))).toBe(false);
  expect(readFileSync(lockOf(path), "utf8")).toBe(intruder);
  rmSync(lockOf(path));
});

// Round 38 review: a sentinel with no readable owner (killed between create
// and write) clears once 10 s old; one that cannot be cleared is named, with
// its holder and age, in both the writer's exit 4 and unlock's busy refusal.
const oldSentinel = (path: string, content: string) => {
  const sentinel = `${lockOf(path)}.reclaim`;
  writeFileSync(sentinel, content);
  const old = new Date(Date.now() - 120_000);
  utimesSync(sentinel, old, old);
  return sentinel;
};

test("an empty or garbled sentinel at least 10 s old is cleared and the stale lock reclaimed", async () => {
  for (const garbage of ["", "\u0000\u0000garbled\n", `${dead}\n`]) {
    const path = ledger();
    writeFileSync(lockOf(path), staleLock("ii"));
    const sentinel = oldSentinel(path, garbage);
    const result = await run(["new", path, "--title", "t"]);
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("reclaimed a stale lock");
    expect(existsSync(sentinel)).toBe(false);
  }
}, 20_000);

test("a young empty sentinel is kept, and the writer's exit 4 names it and its age", async () => {
  const path = ledger();
  writeFileSync(lockOf(path), staleLock("jj"));
  const sentinel = `${lockOf(path)}.reclaim`;
  writeFileSync(sentinel, "");
  const result = await withoutLockPoll(() => run(["new", path, "--title", "t"]));
  expect(result.code).toBe(4);
  expect(result.stderr).toContain(`reclaim sentinel '${sentinel}'`);
  expect(result.stderr).toMatch(/no readable owner, \d+ s old/);
  expect(result.stderr).toContain("cleared automatically once 10 s old");
  expect(existsSync(sentinel)).toBe(true);
}, 10_000);

test("a sentinel from another host is never cleared; writer and unlock name it with the manual-removal hint", async () => {
  const path = ledger();
  const lock = staleLock("kk");
  writeFileSync(lockOf(path), lock);
  const content = `${dead}\nhost=some-other-host\nstarted=2026-01-01T00:00:00.000Z\ntoken=s3\n`;
  const sentinel = oldSentinel(path, content);
  const written = await withoutLockPoll(() => run(["new", path, "--title", "t"]));
  expect(written.code).toBe(4);
  expect(written.stderr).toContain(`reclaim sentinel '${sentinel}' (pid ${dead} on some-other-host, `);
  expect(written.stderr).toContain(`remove '${sentinel}' by hand`);
  const unlocked = await run(["unlock", path, "--confirm"]);
  expect(unlocked.code).toBe(4);
  expect(unlocked.stderr).toContain("another process is removing this lock right now");
  expect(unlocked.stderr).toContain(`reclaim sentinel '${sentinel}' (pid ${dead} on some-other-host, `);
  expect(unlocked.stderr).toContain(`remove '${sentinel}' by hand`);
  expect(readFileSync(sentinel, "utf8")).toBe(content);
  expect(readFileSync(lockOf(path), "utf8")).toBe(lock);
}, 10_000);

test("a sentinel whose pid is alive on this host (possibly reused) is named with wait-or-remove advice", async () => {
  const path = ledger();
  writeFileSync(lockOf(path), staleLock("ll"));
  const sentinel = oldSentinel(path, `${process.pid}\nhost=${hostname()}\nstarted=2026-01-01T00:00:00.000Z\ntoken=s4\n`);
  const unlocked = await run(["unlock", path, "--confirm"]);
  expect(unlocked.code).toBe(4);
  expect(unlocked.stderr).toContain(`reclaim sentinel '${sentinel}' (pid ${process.pid} on ${hostname()}, `);
  expect(unlocked.stderr).toContain("still running");
  expect(unlocked.stderr).toContain(`remove '${sentinel}' by hand`);
  rmSync(sentinel);
}, 10_000);

test("a stale-sentinel clearer that finds someone else's bytes aside and cannot link them back leaves that copy", async () => {
  const path = ledger();
  writeFileSync(lockOf(path), staleLock("mm"));
  const sentinel = oldSentinel(path, `${dead}\nhost=${hostname()}\nstarted=2026-01-01T00:00:00.000Z\ntoken=s5\n`);
  const theirs = `${process.pid}\nhost=${hostname()}\nstarted=${new Date().toISOString()}\ntoken=theirs\n`;
  const third = `${process.pid}\nhost=${hostname()}\nstarted=${new Date().toISOString()}\ntoken=third\n`;
  let renames = 0;
  await withHook((stage) => {
    // Only the first sentinel clear is interfered with.
    if (stage === "reclaim-rename" && renames === 0) writeFileSync(sentinel, theirs);
    if (stage === "reclaim-renamed" && renames++ === 0) writeFileSync(sentinel, third);
  }, () => withoutLockPoll(() => run(["new", path, "--title", "t"])));
  const asides = readdirSync(dir).filter((name) => name.startsWith(".issuemd-unlock-"));
  expect(asides.map((name) => readFileSync(join(dir, name), "utf8"))).toEqual([theirs]);
  expect(readFileSync(sentinel, "utf8")).toBe(third);
  for (const name of asides) rmSync(join(dir, name));
  rmSync(sentinel);
  rmSync(lockOf(path), { force: true });
}, 10_000);
