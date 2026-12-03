import { afterAll, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run, snapshotOf } from "./cli.js";

// Round 42 B4 (#268): an applied write's JSON says what it read and what it
// left. `snapshot` keeps its meaning (the file as the command leaves it, the
// value for the next --if-unchanged); `snapshotBefore` (writes only) is the
// content the write read. `--dry-run` has no `snapshotBefore`; an applied
// `(no changes)` has both equal. Text receipts gain no line.

const root = mkdtempSync(join(tmpdir(), "issuemd-snapshot-before-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
function fixture(text = canonical): string {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return path;
}
const sha = (path: string) => snapshotOf(readFileSync(path));
const bodyFile = () => {
  const dir = join(root, `body-${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "b.md");
  writeFileSync(path, "**复测**：仍然复现。\n");
  return path;
};

const cases: { name: string; argv: (path: string) => string[] }[] = [
  { name: "body --append", argv: (path) => ["body", path, "2", "--append", "--body-file", bodyFile()] },
  { name: "close", argv: (path) => ["close", path, "2", "--status", "已修", "--criteria", "1. 甲；2. 乙"] },
  { name: "status", argv: (path) => ["status", path, "2", "观察"] },
  { name: "rename", argv: (path) => ["rename", path, "2", "新标题"] },
  {
    name: "expunge",
    argv: (path) => ["expunge", path, "5", "--to", join(path, "..", "expunged.md")],
  },
];

for (const { name, argv } of cases) {
  test(`${name} applied --json carries snapshotBefore (pre-write) and snapshot (post-write)`, async () => {
    const path = fixture();
    const args = argv(path);
    let extra: string[] = [];
    if (name === "expunge") {
      const preview = JSON.parse((await run([...args, "--dry-run", "--json"])).stdout);
      extra = ["--if-unchanged", preview.ifUnchanged];
    }
    const before = sha(path);
    const result = await run([...args, ...extra, "--json"]);
    expect(result.code, result.stderr).toBe(0);
    const json = JSON.parse(result.stdout);
    expect(json.ok).toBe(true);
    expect(json.dryRun).toBe(false);
    expect(json.snapshotBefore).toBe(before);
    expect(json.snapshot).toBe(sha(path));
    expect(json.snapshot).not.toBe(json.snapshotBefore);
  });

  test(`${name} --dry-run --json has no snapshotBefore`, async () => {
    const path = fixture();
    const json = JSON.parse((await run([...argv(path), "--dry-run", "--json"])).stdout);
    expect(json.ok).toBe(true);
    expect(json.dryRun).toBe(true);
    expect(json).not.toHaveProperty("snapshotBefore");
    expect(json.snapshot).toMatch(/^[0-9a-f]{16}$/);
  });
}

test("an applied (no changes) write carries both snapshots, equal", async () => {
  const path = fixture();
  const before = sha(path);
  const json = JSON.parse((await run(["rename", path, "2", "侧栏宽度不可调", "--json"])).stdout);
  expect(json.ok).toBe(true);
  expect(json.noChanges).toBe(true);
  expect(json.snapshotBefore).toBe(before);
  expect(json.snapshot).toBe(before);
});

test("an already-canonical adopt with no changes carries both snapshots, equal", async () => {
  const path = fixture();
  // Adopt the fixture once, then adopt again: the second is a no-op write.
  expect((await run(["adopt", path])).code).toBe(0);
  const before = sha(path);
  const json = JSON.parse((await run(["adopt", path, "--json"])).stdout);
  expect(json.ok).toBe(true);
  expect(json.stdout.startsWith("(no changes)")).toBe(true);
  expect(json.snapshotBefore).toBe(before);
  expect(json.snapshot).toBe(before);
  expect(json.receipt).toBe("adopted ledger");
});

test("a text receipt keeps its bytes: no snapshotBefore line", async () => {
  const path = fixture();
  const result = await run(["status", path, "2", "观察"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toBe(`wrote ${path} #2 status 未决 → 观察 (snapshot ${sha(path)})\n`);
  expect(result.stderr).not.toContain("snapshotBefore");
});

test("--help explains snapshot and snapshotBefore and points at the S-I apply token", async () => {
  const help = (await run(["--help"])).stdout;
  const line = help.split("\n").find((entry) => entry.trimStart().startsWith("--if-unchanged"));
  expect(line).toBeDefined();
  expect(help).toContain("snapshotBefore");
  expect(help).toContain("what the write read");
  expect(help).toContain("as the command leaves it");
});

test("the token the preview gives applies on the same file and exits 4 on a copy", async () => {
  const path = fixture();
  const copy = join(path, "..", "copy.md");
  copyFileSync(path, copy);
  const preview = JSON.parse((await run(["status", path, "2", "观察", "--dry-run", "--json"])).stdout);
  expect(preview.ifUnchanged).toMatch(/^[0-9a-f]{16}-[0-9a-f]{32}$/);
  const refused = await run(["status", copy, "2", "观察", "--if-unchanged", preview.ifUnchanged, "--json"]);
  expect(refused.code).toBe(4);
  expect((await run(["status", path, "2", "观察", "--if-unchanged", preview.ifUnchanged])).code).toBe(0);
});

// Round 42 B4 (#268): the sync refusals used to print a bare `S`, which a copy
// of the ledger elsewhere accepts. They now print the preview's `S-I`.
test.each([
  ["sync --criteria-items", (path: string) => ["sync", path, "--criteria-items"]],
  ["sync --criteria-items --drop-record", (path: string) => ["sync", path, "--criteria-items", "--drop-record", "2"]],
] as const)("%s --confirm without a token names the runnable S-I, and that token applies", async (_name, argvFor) => {
  const path = fixture();
  // A closed cell with a provable split is what --criteria-items records.
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "1. 甲；2. 乙", "--drop-body"])).code).toBe(0);
  const preview = JSON.parse((await run(["sync", path, "--criteria-items", "--json"])).stdout);
  if (_name.endsWith("--drop-record")) {
    // Apply the record first; --drop-record needs one to drop.
    expect((await run(["sync", path, "--criteria-items", "--confirm", "--if-unchanged", preview.ifUnchanged])).code).toBe(0);
  }
  const refused = await run([...argvFor(path), "--confirm"]);
  expect(refused.code).toBe(2);
  const token = /--if-unchanged ([0-9a-f]{16}-[0-9a-f]{32})/.exec(refused.stderr)?.[1];
  expect(token).toBeDefined();
  expect((await run([...argvFor(path), "--confirm", "--if-unchanged", token!])).code).toBe(0);
});