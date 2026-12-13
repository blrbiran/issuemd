import { afterAll, afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readlinkSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { run } from "../../src/cli.js";
import { withoutLockPoll } from "../kit.js";
import { currentPidNamespace, lockContent, setPidNamespaceReaderForTest } from "../../src/lock.js";

// Round 39 §6: a lock records the writer's pid namespace (`pidns=`, Linux
// only). A waiting writer reclaims a stale lock only when the lock's pid
// namespace is its own, or when neither side can read one (non-Linux):
// containers sharing a hostname but not a pid namespace see a live holder as
// dead. `unlock` lists the namespace as its own check.

const dir = mkdtempSync(join(tmpdir(), "issuemd-r39-pidns-"));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
afterEach(() => { setPidNamespaceReaderForTest(undefined); });
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
let seq = 0;
const ledger = () => { const p = join(dir, `${++seq}.md`); writeFileSync(p, template); return p; };
const lockOf = (path: string) => join(dir, `.${basename(path)}.issuemd-lock`);
const dead = 999_999;
const stale = (token: string, pidns?: string) =>
  `${dead}\nhost=${hostname()}\n${pidns ? `pidns=${pidns}\n` : ""}started=2026-01-01T00:00:00.000Z\ntoken=${token}\n`;
const ours = "pid:[4026531836]";
const theirs = "pid:[4026532999]";

test("lockContent records pidns when the namespace is readable, and keeps the bare pid first", () => {
  setPidNamespaceReaderForTest(() => ours);
  const content = lockContent();
  expect(content.split("\n")[0]).toBe(String(process.pid));
  expect(content).toContain(`\npidns=${ours}\n`);
  setPidNamespaceReaderForTest(() => undefined);
  expect(lockContent()).not.toContain("pidns=");
});

test("currentPidNamespace reads /proc/self/ns/pid on Linux and is undefined elsewhere", () => {
  if (process.platform === "linux") expect(currentPidNamespace()).toBe(readlinkSync("/proc/self/ns/pid"));
  else expect(currentPidNamespace()).toBeUndefined();
});

test("(a) a stale lock from the same pid namespace is reclaimed", async () => {
  setPidNamespaceReaderForTest(() => ours);
  const path = ledger();
  writeFileSync(lockOf(path), stale("a1", ours));
  const result = await run(["new", path, "--title", "same ns"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain(`note: reclaimed a stale lock left by pid ${dead}`);
  expect(existsSync(lockOf(path))).toBe(false);
});

test("(b) a stale lock from another pid namespace is not reclaimed: exit 4 naming the pid namespace", async () => {
  setPidNamespaceReaderForTest(() => ours);
  const path = ledger();
  const content = stale("b1", theirs);
  writeFileSync(lockOf(path), content);
  const result = await withoutLockPoll(() => run(["new", path, "--title", "t"]));
  expect(result.code).toBe(4);
  expect(result.stderr).not.toContain("reclaimed");
  expect(result.stderr).toContain("pid namespace");
  expect(result.stderr).not.toContain("not running on this host");
  expect(readFileSync(lockOf(path), "utf8")).toBe(content);
  const unlock = await run(["unlock", path, "--confirm"]);
  expect(unlock.code).toBe(3);
  expect(unlock.stderr).toContain("FAIL pid namespace");
  expect(readFileSync(lockOf(path), "utf8")).toBe(content);
}, 10_000);

test("(b') a lock with a pid namespace is not reclaimed by a process that cannot read its own", async () => {
  setPidNamespaceReaderForTest(() => undefined);
  const path = ledger();
  const content = stale("b2", theirs);
  writeFileSync(lockOf(path), content);
  const result = await withoutLockPoll(() => run(["new", path, "--title", "t"]));
  expect(result.code).toBe(4);
  expect(result.stderr).not.toContain("reclaimed");
  expect(result.stderr).toContain("pid namespace");
  expect(readFileSync(lockOf(path), "utf8")).toBe(content);
}, 10_000);

test("(c) a lock without pidns is not reclaimed when this process has one; unlock still clears it", async () => {
  setPidNamespaceReaderForTest(() => ours);
  const path = ledger();
  const content = stale("c1");
  writeFileSync(lockOf(path), content);
  const result = await withoutLockPoll(() => run(["new", path, "--title", "t"]));
  expect(result.code).toBe(4);
  expect(result.stderr).not.toContain("reclaimed");
  expect(result.stderr).toContain("pid namespace");
  expect(result.stderr).toContain("issuemd unlock");
  expect(readFileSync(lockOf(path), "utf8")).toBe(content);
  const preview = await run(["unlock", path, "--dry-run", "--json"]);
  const checks = JSON.parse(preview.stdout).checks as { name: string; ok: boolean; detail: string }[];
  const ns = checks.find((check) => check.name === "pid namespace");
  expect(ns?.ok).toBe(true);
  expect(ns?.detail).toContain("no pid namespace recorded");
  const unlock = await run(["unlock", path, "--confirm"]);
  expect(unlock.code).toBe(0);
  expect(existsSync(lockOf(path))).toBe(false);
}, 10_000);

test("(d) neither side records a pid namespace: reclaimed as in round 38", async () => {
  setPidNamespaceReaderForTest(() => undefined);
  const path = ledger();
  writeFileSync(lockOf(path), stale("d1"));
  const result = await run(["new", path, "--title", "no ns"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("reclaimed a stale lock");
});

test("unlock lists the pid namespace check and passes it for a matching lock", async () => {
  setPidNamespaceReaderForTest(() => ours);
  const path = ledger();
  writeFileSync(lockOf(path), stale("e1", ours));
  const preview = await run(["unlock", path, "--dry-run"]);
  expect(preview.stdout + preview.stderr).toContain(`ok   pid namespace: lock ${ours}, this process ${ours}`);
});

// Round 39 Task 13 sweep: the reclaim sentinel follows the same pid
// namespace rule as the lock: a dead pid in another namespace (or none
// recorded while this process has one) proves nothing here.
const oldSentinel = (path: string, pidns?: string) => {
  const sentinel = `${lockOf(path)}.reclaim`;
  writeFileSync(sentinel, `${dead}\nhost=${hostname()}\n${pidns ? `pidns=${pidns}\n` : ""}started=2026-01-01T00:00:00.000Z\ntoken=s\n`);
  const old = new Date(Date.now() - 120_000);
  utimesSync(sentinel, old, old);
  return sentinel;
};

test("an old sentinel from the same pid namespace with a dead pid is cleared, then the lock reclaimed", async () => {
  setPidNamespaceReaderForTest(() => ours);
  const path = ledger();
  writeFileSync(lockOf(path), stale("f1", ours));
  const sentinel = oldSentinel(path, ours);
  const result = await run(["new", path, "--title", "t"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("reclaimed a stale lock");
  expect(existsSync(sentinel)).toBe(false);
});

for (const [name, pidns] of [["another pid namespace", theirs], ["no pid namespace recorded", undefined]] as const) {
  test(`an old sentinel with ${name} is not cleared; the exit 4 says why`, async () => {
    setPidNamespaceReaderForTest(() => ours);
    const path = ledger();
    writeFileSync(lockOf(path), stale("g1", ours));
    const sentinel = oldSentinel(path, pidns);
    const before = readFileSync(sentinel, "utf8");
    const result = await withoutLockPoll(() => run(["new", path, "--title", "t"]));
    expect(result.code).toBe(4);
    expect(result.stderr).not.toContain("reclaimed");
    expect(result.stderr).toContain(`reclaim sentinel '${sentinel}'`);
    expect(result.stderr).toContain("pid namespace");
    expect(result.stderr).toContain("remove");
    expect(readFileSync(sentinel, "utf8")).toBe(before);
  }, 10_000);
}
