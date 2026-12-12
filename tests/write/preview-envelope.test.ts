import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { canonical, tempDir, writer, archiveWrites } from "../kit.js";

// #212/#233: a bare `sync --criteria-items` (no --dry-run, no --confirm) is a
// preview, and must look exactly like `--dry-run`: exit 0, ok:true, the same
// envelope. #253: a dry-run receipt is marked `preview: `.

const dir = tempDir("issuemd-preview-envelope-");
const fixture = writer(dir);

/** A ledger whose closed #2 has a flattened cell with provable item boundaries. */
async function flattened(): Promise<string> {
  const path = fixture(canonical);
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "1. 甲；2. 乙", "--drop-body"])).code).toBe(0);
  return path;
}

async function sameAsDryRun(argv: string[]): Promise<void> {
  const path = argv[1]!;
  const before = readFileSync(path, "utf8");
  const bare = await run(argv);
  const dry = await run([...argv, "--dry-run"]);
  expect(bare.code).toBe(0);
  expect(dry.code).toBe(0);
  expect(bare.stdout).toBe(dry.stdout);
  expect(bare.stderr).toBe(dry.stderr);
  const bareJson = JSON.parse((await run([...argv, "--json"])).stdout);
  const dryJson = JSON.parse((await run([...argv, "--dry-run", "--json"])).stdout);
  expect(bareJson.ok).toBe(true);
  expect(bareJson.dryRun).toBe(true);
  expect(Object.keys(bareJson).sort()).toEqual(Object.keys(dryJson).sort());
  expect(bareJson.snapshot).toBe(dryJson.snapshot);
  expect(bareJson).toEqual(dryJson);
  expect(readFileSync(path, "utf8")).toBe(before);
}

test("bare sync --criteria-items equals --dry-run", async () => {
  const path = await flattened();
  await sameAsDryRun(["sync", path, "--criteria-items"]);
  // The preview still applies with --confirm --if-unchanged.
  const snapshot = JSON.parse((await run(["sync", path, "--criteria-items", "--json"])).stdout).snapshot;
  expect((await run(["sync", path, "--criteria-items", "--confirm", "--if-unchanged", snapshot])).code).toBe(0);
});

test("bare sync --criteria-items --drop-record equals --dry-run", async () => {
  const path = await flattened();
  const snapshot = JSON.parse((await run(["sync", path, "--criteria-items", "--json"])).stdout).snapshot;
  expect((await run(["sync", path, "--criteria-items", "--confirm", "--if-unchanged", snapshot])).code).toBe(0);
  await sameAsDryRun(["sync", path, "--criteria-items", "--drop-record", "2"]);
});

test.skipIf(!archiveWrites)("preview receipts describe intended actions; applied receipts retain completed wording", async () => {
  const body = fixture("**复测记录**：甲。\n");
  const cases = [
    { argv: ["close", "2", "--status", "已修", "--criteria", "1. 甲；2. 乙"], planned: /#2 close as 已修/, applied: /#2 closed as 已修/ },
    { argv: ["close", "2", "--status", "已修", "--criteria", "1. 甲；2. 乙", "--drop-body"], planned: /#2 close as 已修/, applied: /#2 closed as 已修/ },
    { argv: ["rename", "2", "新标题"], planned: /rename #2/, applied: /^#2 renamed$/ },
    { argv: ["new", "--title", "新条目"], planned: /^preview: #\d+ new$/, applied: /^#\d+ new$/ },
    { argv: ["body", "2", "--append", "--body-file", body], planned: /append \d+ bytes to #2/, applied: /#2 body appended, \d+ bytes/ },
  ];
  for (const { argv: [verb, ...rest], planned, applied } of cases) {
    const path = fixture(canonical);
    const original = readFileSync(path);
    const dry = JSON.parse((await run([verb!, path, ...rest, "--dry-run", "--json"])).stdout);
    expect(dry.ok).toBe(true);
    expect(dry.receipt).toMatch(/^preview: /);
    expect(dry.receipt).toMatch(planned);
    expect(readFileSync(path)).toEqual(original);
    const real = JSON.parse((await run([verb!, path, ...rest, "--json"])).stdout);
    expect(real.ok).toBe(true);
    expect(real.receipt).toMatch(applied);
  }
});

test.skipIf(!archiveWrites)("remaining write verbs preview intent without completion wording", async () => {
  const tail = "\n## Extra\n\nContent to move.\n";
  const criteria = fixture("1. 新判据\n2. 新判据二\n");
  const cases = [
    { args: ["reopen", "1"], receipt: /^#1 reopen as / },
    { args: ["status", "2", "观察"], receipt: /#2 status/ },
    { args: ["priority", "2", "P0"], receipt: /#2 priority/ },
    { args: ["criteria", "2", "--criteria-file", criteria], receipt: /update acceptance criteria for #2/ },
    { args: ["narrow", "2", "--criteria-file", criteria], receipt: /narrow #2/ },
    { args: ["prune", "2"], receipt: /prune archive for #2/, kept: true },
    { args: ["section", "Extra", "--drop"], receipt: /drop section "Extra"/ },
    { args: ["split", "7"], receipt: /split #7 into / },
    { args: ["compact", "--section", "Extra"], receipt: /compact: move 1 frame/ },
    { args: ["close", "1", "--note", "Follow-up"], receipt: /#1 note 1\.1/ },
    { args: ["close", "1", "--criteria-to-archive"], receipt: /#1: move criteria to / },
  ];
  for (const { args: [command, ...flags], receipt, kept } of cases) {
    const path = fixture(canonical + tail);
    if (kept) expect((await run(["close", path, "2", "--keep-body"])).code).toBe(0);
    const before = readFileSync(path);
    const result = await run([command!, path, ...flags, "--dry-run", "--json"]);
    expect(result.code, command).toBe(0);
    const preview = JSON.parse(result.stdout);
    expect(preview.dryRun).toBe(true);
    expect(preview.receipt).toStartWith("preview: ");
    expect(preview.receipt.slice("preview: ".length)).toMatch(receipt);
    expect(readFileSync(path)).toEqual(before);
  }
});

test.each([
  { argv: ["prune", "2"], kept: true, before: /would prune #2 archive/, after: /pruned #2 archive/ },
  { argv: ["prune", "2", "--to-archive"], kept: true, frame: true, before: /would move #2 kept body/, after: /moved #2 kept body/ },
  { argv: ["rename", "2", "新标题"], kept: false, before: /would update #2 table summary/, after: /updated #2 table summary/ },
  { argv: ["close", "1", "--criteria", "新判据"], kept: false, before: /would update #1 criteria/, after: /updated #1 criteria/ },
])("$argv reports pending rather than completed changes in a preview", async ({ argv: [verb, ...args], kept, frame, before, after }) => {
  if (frame && !archiveWrites) return;
  const path = fixture(canonical);
  if (kept) expect((await run(["close", path, "2", "--keep-body"])).code).toBe(0);
  const bytes = readFileSync(path);
  const argv = [verb!, path, ...args];
  const text = await run([...argv, "--dry-run"]);
  expect(text.code).toBe(0);
  expect(text.stderr).toMatch(before);
  const result = await run([...argv, "--dry-run", "--json"]);
  const proposed = JSON.parse(result.stdout);
  expect(result.code).toBe(0);
  expect(proposed.report).toMatch(before);
  expect(proposed.report).not.toMatch(after);
  expect(readFileSync(path)).toEqual(bytes);
  const applied = await run([...argv, ...(kept ? ["--confirm"] : []), "--if-unchanged", proposed.ifUnchanged, "--json"]);
  expect(applied.code).toBe(0);
  expect(JSON.parse(applied.stdout).report).toMatch(after);
});

test("sync --criteria-items with nothing to record: a dryRun envelope with snapshot, no nextCommand", async () => {
  const path = fixture(canonical);
  await sameAsDryRun(["sync", path, "--criteria-items"]);
  const dry = JSON.parse((await run(["sync", path, "--criteria-items", "--dry-run", "--json"])).stdout);
  expect(dry.ok).toBe(true);
  expect(dry.dryRun).toBe(true);
  expect(dry.noChanges).toBe(true);
  expect(dry.snapshot).toMatch(/^[0-9a-f]{16}$/);
  expect(dry.nextCommand).toBeUndefined();
  expect((await run(["sync", path, "--criteria-items", "--dry-run"])).stderr).not.toContain("next: ");
});

test("a limits removal previews the action without claiming it already happened", async () => {
  const path = fixture(canonical);
  expect((await run(["limits", path, "--body-bytes", "10000"])).code).toBe(0);
  const argv = ["limits", path, "--clear", "--json"];
  expect(JSON.parse((await run([...argv, "--dry-run"])).stdout).receipt).toBe("preview: clear limits");
  expect(JSON.parse((await run(argv)).stdout).receipt).toBe("limits cleared");
});
