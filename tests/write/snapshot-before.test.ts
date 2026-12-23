import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { snapshotOf } from "../../src/ledger-document.js";
import { round42Fixtures } from "../ledger-fixtures.js";
import { archiveWrites } from "../kit.js";

// Round 42 B4 (#268): an applied write's JSON says what it read and what it
// left. `snapshot` is the content baseline as the command leaves it.
// `snapshotBefore` (writes only) is the
// content the write read. `--dry-run` has no `snapshotBefore`; an applied
// `(no changes)` has both equal. Text receipts gain no line.

const { root, fixture } = round42Fixtures("snapshot-before");
const sha = (path: string) => snapshotOf(readFileSync(path));
let seq = 0;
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
  test.skipIf(!archiveWrites && name === "close")(`${name} applied --json carries snapshotBefore (pre-write) and snapshot (post-write)`, async () => {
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

  test.skipIf(!archiveWrites && name === "close")(`${name} --dry-run --json has no snapshotBefore`, async () => {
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

test("reopen on an open issue reports both snapshots on apply", async () => {
  const path = fixture();
  const before = readFileSync(path);
  const snapshot = sha(path);
  const result = await run(["reopen", path, "2", "--json"]);
  expect(result.code, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ dryRun: false, noChanges: true, snapshot, snapshotBefore: snapshot });
  expect(readFileSync(path)).toEqual(before);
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
