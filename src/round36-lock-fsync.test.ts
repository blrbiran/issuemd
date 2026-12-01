import { afterAll, afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";
import { __setTestHook } from "./io.js";
import { lockPath } from "./lock.js";

// Round 36 T0b: every single-file write fsyncs the ledger's directory after
// the rename, and a directory that cannot be synced never fails the write.

const dir = mkdtempSync(join(tmpdir(), "issuemd-round36-fsync-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => {
  __setTestHook(undefined);
  delete process.env.ISSUEMD_TEST_HOOKS;
});
const template = readFileSync(new URL("../TEMPLATE.md", import.meta.url), "utf8");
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
  const result = await run(["new", path, "--title", "blocked"]);
  expect(result.code).toBe(4);
  expect(result.stderr).toContain("another issuemd write is in progress");
  expect(readFileSync(path, "utf8")).toBe(before);
  rmSync(lockPath(path));
});
