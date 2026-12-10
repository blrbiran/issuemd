import { afterAll, expect, spyOn, test } from "bun:test";
import { built } from "../built.js";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { __setTestHook, type TestHook } from "../../src/io.js";
import { lockPath } from "../../src/lock.js";
import { archiveWrites, skipOnWin32, WIN32, withoutLockPoll } from "../kit.js";
import { shellWord } from "../../src/cli-preview.js";

const root = fs.mkdtempSync(join(tmpdir(), "issuemd-retry-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const canonical = fs.readFileSync(new URL("../../fixtures/canonical-clean.md", import.meta.url), "utf8");
const sha16 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
const diskSnapshot = (path: string) => sha16(fs.readFileSync(path));
const firstLine = (stderr: string) => stderr.split("\n")[0];

function fixture() {
  const dir = fs.mkdtempSync(join(root, "case-"));
  const path = join(dir, "x.md");
  fs.writeFileSync(path, canonical);
  return { dir, path };
}

async function preview(args: string[]) {
  const dry = await run([...args, "--dry-run", "--json"]);
  expect(dry.code, dry.stderr).toBe(0);
  return JSON.parse(dry.stdout);
}

async function withHook<T>(hook: TestHook, command: () => Promise<T>): Promise<T> {
  const previous = process.env.ISSUEMD_TEST_HOOKS;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook(hook);
  try {
    return await command();
  } finally {
    __setTestHook(undefined);
    if (previous === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = previous;
  }
}

async function expectRetry(args: string[], reason: string, snapshot: string | null, message: string, details = {}) {
  const json = await run([...args, "--json"]);
  expect(json.code, json.stderr).toBe(4);
  expect(firstLine(json.stderr)).toBe(message);
  expect(JSON.parse(json.stdout)).toEqual({
    ok: false, code: 4, command: args[0], error: json.stderr.trimEnd(), reason, snapshot, ...details,
  });
  expect(json.stderr).not.toMatch(/^snapshot: /m);
  const text = await run(args);
  expect(text.code, text.stderr).toBe(4);
  expect(firstLine(text.stderr)).toBe(message);
  if (reason === "lock-held" || reason === "lock-lost") expect(text.stderr).not.toMatch(/^snapshot: /m);
  else expect(text.stderr.trimEnd().split("\n").at(-1)).toBe(`snapshot: ${snapshot} (current; re-run the preview)`);
}

test("E130 reports the current ledger bytes after an edit between preview and apply", async () => {
  const { path } = fixture();
  const args = ["status", path, "2", "观察"];
  const dry = await preview(args);
  const before = diskSnapshot(path);
  fs.appendFileSync(path, "\n<!-- edited -->\n");
  const snapshot = diskSnapshot(path);
  expect(snapshot).not.toBe(before);
  await expectRetry([...args, "--if-unchanged", dry.ifUnchanged], "ledger-changed", snapshot,
    `issuemd: E130 '${path}' changed since snapshot ${before} (now ${snapshot}); re-read or re-run the dry-run, review again, then retry`, { id: "2" });
  expect(diskSnapshot(path)).toBe(snapshot);
});

test("E132 reports both digests and each input read for the comparison", async () => {
  const { dir, path } = fixture();
  const body = join(dir, "body.md");
  fs.writeFileSync(body, "**现象**：甲。\n\n**验收判据**：乙。\n");
  const args = ["body", path, "2", "--body-file", body];
  const dry = await preview(args);
  const expected = dry.ifUnchanged.slice(33, 49);
  const edited = Buffer.from("**现象**：丙。\n\n**验收判据**：乙。\n");
  fs.writeFileSync(body, edited);
  const actual = sha16(Buffer.concat([Buffer.from(`--body-file\0${edited.length}\0`), edited]));
  expect(actual).not.toBe(expected);
  await expectRetry([...args, "--if-unchanged", dry.ifUnchanged], "inputs-changed", diskSnapshot(path),
    `issuemd: E132 inputs changed since the preview (--body-file ${body}) (expected ${expected}, now ${actual}); re-run with --dry-run`,
    { id: "2", inputs: { expected, actual, read: [{ flag: "--body-file", path: body }] } });
});

test("an identical copy fails the preview's file identity check", async () => {
  const { dir, path } = fixture();
  const copy = join(dir, "copy.md");
  fs.copyFileSync(path, copy);
  const dry = await preview(["status", path, "2", "观察"]);
  await expectRetry(["status", copy, "2", "观察", "--if-unchanged", dry.ifUnchanged], "wrong-file", diskSnapshot(copy),
    `issuemd: E132 this preview was made for another file (${copy}); re-run with --dry-run`, { id: "2" });
});

test("a wrong-file retry can report a FIFO without opening it", async () => {
  const { dir, path } = fixture();
  const fifo = join(dir, "fifo.md");
  expect(spawnSync("mkfifo", [fifo]).status).toBe(0);
  const dry = await preview(["new", path, "--title", "retry test"]);
  // The compiled test build, like every other spawned CLI test: `bin/issuemd.ts`
  // imports `../src/cli.js`, which only exists relative to a build directory.
  const child = spawnSync(process.execPath, [built("bin/issuemd.js"),
    "new", fifo, "--title", "retry test", "--if-unchanged", dry.ifUnchanged, "--json"],
  { encoding: "utf8", timeout: 3_000 });
  expect(child.error).toBeUndefined();
  expect(child.status).toBe(4);
  expect(JSON.parse(child.stdout)).toMatchObject({ reason: "wrong-file", snapshot: null });
});

test("a close --if-plan mismatch reports plan-changed after a ledger edit", async () => {
  const { path } = fixture();
  const args = ["close", path, "2", "--status", "已修", "--note", "reviewed", "--drop-body"];
  const dry = await preview(args);
  fs.appendFileSync(path, "\n<!-- edited -->\n");
  await expectRetry([...args, "--if-plan", dry.plan], "plan-changed", diskSnapshot(path),
    `issuemd close: --if-plan no longer matches the candidate (a plan token is bound to the file it was previewed on and to its content; re-run --dry-run on ${shellWord(path)})`, { id: "2" });
});

test.skipIf(!archiveWrites).each([false, true])("a manifest edit after the plan check reports the right reason (ledger edited: %s)", async (editLedger) => {
  const { dir, path } = fixture();
  const manifest = join(dir, "m.json");
  fs.writeFileSync(manifest, '[{"id":"5","summary":null}]');
  const args = ["close", path, "--criteria-manifest", manifest];
  const dry = await preview(args);
  let rechecking = false;
  let ledgerEdited = false;
  await withHook((stage) => {
    if (stage !== "ledger-locked") return;
    rechecking = true;
    fs.writeFileSync(manifest, '[{"id":"5","summary":"edited"}]');
  }, async () => {
    const open = fs.openSync;
    const input = fs.realpathSync(manifest);
    const stub = spyOn(fs, "openSync").mockImplementation((file, flags, mode) => {
      if (editLedger && rechecking && !ledgerEdited && file === input) {
        fs.appendFileSync(path, "\n<!-- edited after ledger recheck -->\n");
        ledgerEdited = true;
      }
      return open(file, flags, mode);
    });
    try {
      const result = await run([...args, "--if-plan", dry.plan, "--json"]);
      expect(result.code, result.stderr).toBe(4);
      expect(firstLine(result.stderr)).toBe("issuemd: issuemd close --criteria-manifest: the manifest changed since the preview; re-run --dry-run and retry; nothing written");
      expect(JSON.parse(result.stdout)).toMatchObject({ reason: editLedger ? "ledger-changed" : "plan-changed", snapshot: diskSnapshot(path) });
    } finally {
      stub.mockRestore();
    }
  });
});

test.skipIf(!archiveWrites)("a publication race with an unreadable ledger stays plan-changed", async () => {
  const { dir, path } = fixture();
  await withHook((stage) => {
    if (stage !== "archive-link") return;
    fs.unlinkSync(path);
    fs.writeFileSync(join(dir, "x.archive.md"), "an archive appeared\n");
  }, async () => {
    const result = await run(["close", path, "2", "--json"]);
    expect(result.code, result.stderr).toBe(4);
    expect(firstLine(result.stderr)).toContain("archive file changed while closing");
    expect(JSON.parse(result.stdout)).toMatchObject({ reason: "plan-changed", snapshot: null });
  });
});

// close backs #2 up to the archive; expunge writes no archive.
for (const verb of ["close", "expunge"] as const) test.skipIf(!archiveWrites && verb === "close")(`${verb} reads the lock-lost snapshot after lock cleanup`, async () => {
  const { dir, path } = fixture();
  const lock = lockPath(path);
  const args = verb === "close" ? [verb, path, "2"] : [verb, path, "5", "--to", join(dir, "moved.md")];
  if (verb === "expunge") args.push("--if-unchanged", (await preview(args)).ifUnchanged);
  const snapshot = diskSnapshot(path);
  const ledger = fs.realpathSync(path);
  const read = fs.readFileSync;
  const open = fs.openSync;
  const events: string[] = [];
  let lost = false;
  const readSpy = spyOn(fs, "readFileSync").mockImplementation(((file: fs.PathOrFileDescriptor, options?: Parameters<typeof fs.readFileSync>[1]) => {
    if (lost && file === lock) events.push("lock check");
    return read(file, options);
  }) as typeof fs.readFileSync);
  const openSpy = spyOn(fs, "openSync").mockImplementation((file, flags, mode) => {
    if (lost && file === ledger) events.push("snapshot read");
    return open(file, flags, mode);
  });
  try {
    await withHook((stage) => {
      if (stage !== "commit-check") return;
      fs.unlinkSync(lock);
      lost = true;
    }, async () => {
      const result = await run([...args, "--json"]);
      expect(result.code, result.stderr).toBe(4);
      expect(firstLine(result.stderr)).toContain("the write lost its lock");
      expect(result.stderr).not.toMatch(/^snapshot: /m);
      expect(JSON.parse(result.stdout)).toMatchObject({ reason: "lock-lost", snapshot });
      expect(events).toEqual(["lock check", "lock check", "snapshot read"]);
    });
  } finally {
    openSpy.mockRestore();
    readSpy.mockRestore();
  }
});

test("a write blocked by a foreign lock reports its holder and current snapshot", async () => {
  const { path } = fixture();
  const lock = lockPath(path);
  const pid = 999_999;
  const host = "foreign-host";
  fs.writeFileSync(lock, `${pid}\nhost=${host}\nstarted=${new Date().toISOString()}\ntoken=aa\n`);
  await withoutLockPoll(() => expectRetry(["status", path, "2", "观察"], "lock-held", diskSnapshot(path),
    `issuemd: another issuemd write is in progress (lock '${lock}'); nothing written. Retry.`,
    { id: "2", lock: { path: lock, pid, host, ageSeconds: expect.any(Number) } }));
}, 10_000);

test("losing the lock immediately before commit reports lock-lost", async () => {
  const { path } = fixture();
  const lock = lockPath(path);
  const snapshot = diskSnapshot(path);
  await withHook((stage) => { if (stage === "commit-check") fs.unlinkSync(lock); }, () =>
    expectRetry(["status", path, "2", "观察"], "lock-lost", snapshot,
      `issuemd: the write lost its lock on '${path}' (removed or replaced by another process); nothing written. Re-read and retry`, { id: "2" }));
  expect(diskSnapshot(path)).toBe(snapshot);
});

test.skipIf(!archiveWrites)("a vanished ledger during commit reports a null snapshot", async () => {
  const { path } = fixture();
  await withHook((stage) => { if (stage === "ledger-write") fs.unlinkSync(path); }, async () => {
    const result = await run(["close", path, "2", "--json"]);
    expect(result.code, result.stderr).toBe(4);
    expect(JSON.parse(result.stdout)).toMatchObject({ reason: "ledger-changed", snapshot: null });
  });
});

test.each(["busy", "changed"] as const)("unlock keeps its checks when removal is %s", async (outcome) => {
  const { path } = fixture();
  const lock = lockPath(path);
  const original = `999999\nhost=${hostname()}\nstarted=2026-01-01T00:00:00.000Z\ntoken=bb\n`;
  const message = outcome === "busy"
    ? "issuemd unlock: another process is removing this lock right now; nothing removed. Re-run --dry-run"
    : "issuemd unlock: the lock changed while it was checked; nothing removed. Re-run --dry-run";
  await withHook((stage) => {
    if (stage !== "unlock-checked") return;
    if (outcome === "busy") fs.writeFileSync(`${lock}.reclaim`, "claim in progress\n");
    else fs.writeFileSync(lock, `${original}changed=yes\n`);
  }, async () => {
    fs.writeFileSync(lock, original);
    const args = ["unlock", path, "--confirm"];
    const json = await run([...args, "--json"]);
    expect(json.code, json.stderr).toBe(4);
    expect(firstLine(json.stderr)).toBe(`lock ${lock}`);
    expect(JSON.parse(json.stdout)).toMatchObject({
      ok: false, code: 4, command: "unlock", reason: "lock-lost", snapshot: diskSnapshot(path),
      lock: { path: lock, pid: 999999 }, checks: expect.any(Array), removed: false, dryRun: false,
    });
    fs.writeFileSync(lock, original);
    const text = await run(args);
    expect(text.code, text.stderr).toBe(4);
    expect(firstLine(text.stderr)).toBe(message);
    expect(text.stderr).not.toMatch(/^snapshot: /m);
  });
});

const captureCases = (["close", "body", "compact"] as const).flatMap((verb) =>
  (["input-unstable", "ledger-changed"] as const).map((reason) => [verb, reason] as const));

test.skipIf(skipOnWin32(WIN32.manifest)).each(captureCases)("%s manifest capture reports %s", async (verb, reason) => {
  const { dir, path } = fixture();
  const manifest = join(dir, "m.json");
  const body = join(dir, "body.md");
  fs.writeFileSync(body, "**现象**：test。\n");
  fs.writeFileSync(manifest, verb === "body" ? '{"version":1,"items":[{"id":"2","file":"body.md"}]}' : '[{"id":"5","summary":null}]');
  const changed = reason === "ledger-changed" ? path : verb === "body" ? fs.realpathSync(body) : manifest;
  const { ino, dev } = fs.statSync(changed);
  const fstat = fs.fstatSync;
  let stats = 0;
  const stub = spyOn(fs, "fstatSync").mockImplementation(((fd: number, options?: fs.StatSyncOptions) => {
    const stat = fstat(fd, options as never) as fs.Stats;
    if (stat.ino === ino && stat.dev === dev && ++stats === 2) {
      fs.appendFileSync(changed, "\n");
      return fstat(fd, options as never);
    }
    return stat;
  }) as typeof fs.fstatSync);
  const args = [verb, path, verb === "body" ? "--from-manifest" : "--criteria-manifest", manifest, "--dry-run"];
  const failure = `input changed while being read: ${changed}`;
  const message = verb === "compact" ? "issuemd compact: nothing written:" : verb === "body"
    ? `issuemd body --from-manifest: ${failure}` : `issuemd close --criteria-manifest: ${failure}; nothing written`;
  try {
    const json = await run([...args, "--json"]);
    expect(json.code, json.stderr).toBe(4);
    expect(firstLine(json.stderr)).toBe(message);
    expect(json.stderr).toContain(failure);
    expect(JSON.parse(json.stdout)).toMatchObject({ reason, snapshot: diskSnapshot(path), error: json.stderr.trimEnd() });
    stats = 0;
    const text = await run(args);
    expect(text.code, text.stderr).toBe(4);
    expect(firstLine(text.stderr)).toBe(message);
    expect(text.stderr).toEndWith(`snapshot: ${diskSnapshot(path)} (current; re-run the preview)\n`);
  } finally {
    stub.mockRestore();
  }
});

for (const verb of ["close", "expunge"] as const) test.skipIf(!archiveWrites && verb === "close")(`${verb} maps io's readRaw E130 to a ledger-changed retry`, async () => {
  const { dir, path } = fixture();
  const args = verb === "close" ? [verb, path, "2"] : [verb, path, "5", "--to", join(dir, "moved.md")];
  if (verb === "expunge") args.push("--if-unchanged", (await preview(args)).ifUnchanged);
  let reads = 0;
  await withHook((stage) => {
    if (stage !== "read-raw") return;
    // The first read is openLedger's (it already surfaces exit 4); the second
    // is the lock's re-read, which writeFailure would have made exit 2.
    if (++reads === 2) throw new Error("E130 file changed while being read");
  }, async () => {
    const result = await run([...args, "--json"]);
    expect(result.code, result.stderr).toBe(4);
    expect(firstLine(result.stderr)).toBe(`issuemd: cannot write '${path}': E130 file changed while being read`);
    expect(result.stderr).toContain("Re-read and retry");
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, code: 4, reason: "ledger-changed", snapshot: diskSnapshot(path) });
    expect(fs.existsSync(lockPath(path))).toBe(false);
  });
  // Nothing was written: a rerun succeeds unchanged.
  expect(diskSnapshot(path)).toBe(sha16(Buffer.from(canonical)));
});
