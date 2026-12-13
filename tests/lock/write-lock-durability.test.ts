import { afterEach, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { __setTestHook } from "../../src/io.js";
import { lockPath } from "../../src/lock.js";
import { tempDir, withoutLockPoll } from "../kit.js";

// Round 36 T0b: every single-file write fsyncs the ledger's directory after
// the rename, and a directory that cannot be synced never fails the write.

const dir = tempDir("issuemd-round36-fsync-");
afterEach(() => {
  __setTestHook(undefined);
  delete process.env.ISSUEMD_TEST_HOOKS;
});
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
let seq = 0;
const fixture = () => {
  const path = join(dir, `${++seq}.md`);
  writeFileSync(path, template);
  return path;
};

test("a write fsyncs the directory after the rename, inside the lock", async () => {
  const path = fixture();
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const stages: string[] = [];
  __setTestHook((stage) => {
    if (stage === "fsync-dir") stages.push(existsSync(lockPath(path)) ? "fsync-dir (locked)" : "fsync-dir (unlocked)");
  });
  const result = await run(["new", path, "--title", "first"]);
  expect(result.code).toBe(0);
  expect(stages).toEqual(["fsync-dir (locked)"]);
  expect(result.stderr).not.toContain("durability");
  expect(existsSync(lockPath(path))).toBe(false);
});

test("a directory fsync that is unsupported keeps exit 0 and says durability is not confirmed", async () => {
  const path = fixture();
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => {
    if (stage === "fsync-dir") throw Object.assign(new Error("injected"), { code: "EINVAL" });
  });
  const result = await run(["new", path, "--title", "first"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("note: written; durability not confirmed (directory fsync: EINVAL)");
  expect(readFileSync(path, "utf8")).toContain("first");
  expect(existsSync(lockPath(path))).toBe(false);
});

test("any other directory fsync failure after the rename is also only a note", async () => {
  const path = fixture();
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => {
    if (stage === "fsync-dir") throw Object.assign(new Error("injected"), { code: "EIO" });
  });
  const result = await run(["new", path, "--title", "first"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("durability not confirmed (directory fsync: EIO)");
});

test("a held lock still times out with exit 4 and writes nothing", async () => {
  const path = fixture();
  writeFileSync(lockPath(path), `${process.pid}\n`);
  const before = readFileSync(path, "utf8");
  // A different test scope is active but must not speed up this writer.
  let entered!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const held = new Promise<void>((resolve) => { release = resolve; });
  const overlap = withoutLockPoll(async () => { entered(); await held; });
  await started;
  const sleep = spyOn(Atomics, "wait");
  try {
    const result = await run(["new", path, "--title", "blocked"]);
    expect(result.code).toBe(4);
    expect(result.stderr).toContain("another issuemd write is in progress");
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(sleep).toHaveBeenCalled();
  } finally {
    sleep.mockRestore();
    release();
    await overlap;
    rmSync(lockPath(path));
  }
});

test("a blocked writer can skip polling without switching on the fault hooks", async () => {
  const path = fixture();
  const holder = `${process.pid}\n`;
  writeFileSync(lockPath(path), holder);
  const before = readFileSync(path, "utf8");
  const hooks = process.env.ISSUEMD_TEST_HOOKS;
  const sleep = spyOn(Atomics, "wait");
  try {
    const result = await withoutLockPoll(() => run(["new", path, "--title", "blocked"]));
    expect(result.code).toBe(4);
    expect(result.stderr).toContain("another issuemd write is in progress");
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(readFileSync(lockPath(path), "utf8")).toBe(holder);
    expect(process.env.ISSUEMD_TEST_HOOKS).toBe(hooks);
    expect(sleep).not.toHaveBeenCalled();
  } finally {
    sleep.mockRestore();
  }
});
