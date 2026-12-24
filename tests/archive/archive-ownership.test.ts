// Round 32: the companion belongs to the ledger that names its frames. The
// header's `ledger=` is a record of that, brought up to date by the next append.
import { afterEach, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../../src/cli.js";
import { __setTestHook } from "../../src/io.js";
import { archiveWrites, canonical, pinnedDate, printedToken, tempDir } from "../kit.js";
import { ARCHIVE_HEADER } from "../zh.js";

pinnedDate("2026-12-24");
const root = tempDir("issuemd-archive-ownership-");
let sequence = 0;
const archiveOf = (file: string) => file.replace(/(?:\.md)?$/u, ".archive.md");
const read = (path: string) => readFileSync(path, "utf8");
const ok = async (...args: string[]) => {
  const result = await run(args);
  expect(result.code, `${args.join(" ")}: ${result.stderr}`).toBe(0);
  return result;
};
/** Preview, then the printed next command's token. */
const apply = async (...args: string[]) => {
  const preview = await ok(...args, "--dry-run");
  const [, flag, token] = /(--if-unchanged|--if-plan) (\S+)\n?$/u.exec(preview.stderr.trimEnd())!;
  await ok(...args, flag!, token!);
  return preview;
};
const codes = async (file: string) => {
  const { diagnostics } = JSON.parse((await run(["check", file, "--json"])).stdout);
  return [...diagnostics.errors, ...diagnostics.warnings].map(({ code }: { code: string }) => code);
};
const fresh = (name = "old.md") => {
  const dir = join(root, String(++sequence));
  mkdirSync(dir);
  const file = join(dir, name);
  writeFileSync(file, canonical);
  return file;
};
const frames = (text: string) => text.split("\n").slice(2).join("\n");

/** Three ledgers whose only claims are: a record, moved rows, and an appendix body pointer. */
const SHAPES: Record<string, () => Promise<string>> = {
  record: async () => { const file = fresh(); await ok("close", file, "2"); return file; },
  "row without a record": async () => { const file = fresh(); await apply("expunge", file, "1"); return file; },
  row: async () => {
    const file = fresh();
    await ok("close", file, "2");
    await apply("expunge", file, "2");
    return file;
  },
  pointer: async () => {
    const before = process.env.ISSUEMD_TEST_CLOSED_RECORDS;
    process.env.ISSUEMD_TEST_CLOSED_RECORDS = "0";
    try { const file = fresh(); await ok("close", file, "2"); return file; }
    finally { if (before === undefined) delete process.env.ISSUEMD_TEST_CLOSED_RECORDS; else process.env.ISSUEMD_TEST_CLOSED_RECORDS = before; }
  },
};

afterEach(() => {
  __setTestHook(undefined);
  delete process.env.ISSUEMD_TEST_HOOKS;
});

for (const [shape, make] of Object.entries(SHAPES)) {
  test.skipIf(!archiveWrites)(`renaming both files just works; the next append updates the header (${shape})`, async () => {
    const old = await make();
    const file = join(dirname(old), "new.md");
    renameSync(old, file);
    renameSync(archiveOf(old), archiveOf(file));
    const before = read(archiveOf(file));
    expect((await codes(file)).filter((code) => ["W277", "W278"].includes(code))).toEqual([]);
    expect((await ok("show", file, shape === "row without a record" ? "1" : "2")).stdout).not.toBe("");
    // Reading does not touch it, nor does a write that adds no frame.
    await ok("priority", file, "3", "P1");
    expect(read(archiveOf(file))).toBe(before);

    const preview = await ok("close", file, "3", "--dry-run");
    expect(preview.stdout).toContain("its header changes from ledger 'old.md' to 'new.md'");
    await ok("close", file, "3");
    const after = read(archiveOf(file));
    expect(after.split("\n").slice(0, 2)).toEqual([...ARCHIVE_HEADER("new.md")]);
    expect(frames(after).startsWith(frames(before))).toBe(true);
    expect((await ok("close", file, "4", "--dry-run")).stdout).not.toContain("its header changes");
    expect((await codes(file)).filter((code) => ["W277", "W278"].includes(code))).toEqual([]);
    await ok("reopen", file, shape === "row without a record" ? "1" : "2");
  });

  test.skipIf(!archiveWrites)(`renaming only the ledger: check says which file to copy, and that is all (${shape})`, async () => {
    const old = await make();
    const file = join(dirname(old), "new.md");
    renameSync(old, file);
    const lost = await run(["sync", file, "--archive-lost", "--dry-run"]);
    expect(lost.code).toBe(2);
    const checked = (await run(["check", file])).stdout;
    for (const text of [checked, lost.stderr]) {
      expect(text).toContain("'old.archive.md' beside it holds every frame the ledger names; if this ledger was copied or renamed, copy 'old.archive.md' to 'new.archive.md' (nothing in it needs editing)");
      expect(text).not.toContain("one table row");
    }
    copyFileSync(archiveOf(old), archiveOf(file));
    expect((await run(["check", file, "--strict"])).code).toBe(0);
    await ok("close", file, "3");
    expect(read(archiveOf(old)).split("\n")[1]).toContain("ledger=old.md");
  });
}

test.skipIf(!archiveWrites)("an unrelated companion is refused by reads and writes, untouched", async () => {
  const other = await SHAPES.record!();
  const file = join(dirname(other), "mine.md");
  writeFileSync(file, canonical);
  copyFileSync(archiveOf(other), archiveOf(file));
  const before = read(archiveOf(file));
  expect(await codes(file)).toContain("W277");
  const refused = await run(["close", file, "3"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("'mine.archive.md' records ledger 'old.md', and mine.md does not name a frame that proves it is its own; move it away, or if mine.md was renamed from old.md, edit its line 2 to `ledger=mine.md`");
  // A digest quoted in prose is not a live pointer: no write may follow from it.
  const sha = /sha256=([0-9a-f]{16})/u.exec(before)![1]!;
  writeFileSync(file, canonical.replace("## 附录", `## 附录\n\n参见 ${sha}。`));
  expect((await run(["close", file, "3"])).code).toBe(3);
  expect(read(archiveOf(file))).toBe(before);
});

test.skipIf(!archiveWrites)("`x` and `x.md` share a companion name; it stays with the ledger it records", async () => {
  const file = fresh("x.md");
  await ok("close", file, "2");
  const twin = join(dirname(file), "x");
  copyFileSync(file, twin);
  const before = read(archiveOf(file));
  expect((await run(["close", twin, "3"])).code).toBe(3);
  expect(await codes(twin)).toContain("W277");
  expect(read(archiveOf(file))).toBe(before);
  await ok("close", file, "3");
});

test.skipIf(!archiveWrites)("an older companion is read as far as it goes and never appended to", async () => {
  const old = await SHAPES.record!();
  const stale = read(archiveOf(old));
  await ok("close", old, "3");
  const file = join(dirname(old), "new.md");
  renameSync(old, file);
  writeFileSync(archiveOf(file), stale);
  await ok("show", file, "2");
  expect(await codes(file)).toContain("W278");
  const refused = await run(["close", file, "4"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("it may be an older copy");
  expect(read(archiveOf(file))).toBe(stale);
});

test.skipIf(!archiveWrites)("a stop between the header rewrite and the ledger write is retried cleanly", async () => {
  const old = await SHAPES.record!();
  const file = join(dirname(old), "new.md");
  renameSync(old, file);
  renameSync(archiveOf(old), archiveOf(file));
  const ledger = read(file);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => { if (stage === "ledger-write") throw new Error("stop"); });
  await run(["close", file, "3"]).catch(() => undefined);
  __setTestHook(undefined);
  expect(read(file)).toBe(ledger);
  await ok("close", file, "3");
  expect(read(archiveOf(file)).split("\n")[1]).toContain("ledger=new.md");
  expect((await run(["check", file, "--strict"])).code).toBe(0);
});

test.skipIf(!archiveWrites)("several companions fit: the user picks the original", async () => {
  const old = await SHAPES.record!();
  const file = join(dirname(old), "new.md");
  copyFileSync(archiveOf(old), join(dirname(old), "again.archive.md"));
  renameSync(old, file);
  expect((await run(["check", file])).stdout).toContain("'again.archive.md', 'old.archive.md' beside it each hold every frame the ledger names; if this ledger was copied or renamed, copy the one that belonged to it to 'new.archive.md'");
});

test.skipIf(!archiveWrites)("recording loss refuses a companion published after planning", async () => {
  const old = await SHAPES.record!();
  const file = join(dirname(old), "new.md");
  renameSync(old, file);
  const companion = read(archiveOf(old));
  renameSync(archiveOf(old), join(dirname(old), "saved.md"));
  const argv = ["sync", file, "--archive-lost"];
  const baseline = read(file);
  const preview = await ok(...argv, "--dry-run");
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => {
    if (stage === "ledger-only-before-replace") writeFileSync(archiveOf(file), companion, { flag: "wx" });
  });
  const applied = await run([...argv, "--if-unchanged", printedToken(preview.stderr), "--json"]);
  expect(applied.code).toBe(4);
  expect(JSON.parse(applied.stdout).reason).toBe("plan-changed");
  expect(read(file)).toBe(baseline);
  expect(read(archiveOf(file))).toBe(companion);
});

test.skipIf(!archiveWrites)("a replaced staging entry is neither published nor removed", async () => {
  const file = fresh();
  const preview = await ok("expunge", file, "1", "--dry-run");
  let replacement: string | undefined;
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => {
    if (stage !== "archive-link") return;
    const dir = dirname(file);
    replacement = join(dir, readdirSync(dir).find((name) => /^\.issuemd-.*\.tmp$/.test(name))!);
    renameSync(replacement, `${replacement}.original`);
    writeFileSync(replacement, "unreviewed bytes");
  });
  const [, flag, token] = /(--if-unchanged|--if-plan) (\S+)\n?$/u.exec(preview.stderr.trimEnd())!;
  expect((await run(["expunge", file, "1", flag!, token!])).code).toBe(4);
  expect(existsSync(archiveOf(file))).toBe(false);
  expect(read(replacement!)).toBe("unreviewed bytes");
});

// ---- findings of the round 32 implementation review ---------------------------

test.skipIf(!archiveWrites)("moving open rounds after a rename needs no edit either", async () => {
  const old = fresh();
  await ok("close", old, "2");
  const [file, control] = [join(dirname(old), "new.md"), fresh("new.md")];
  await ok("close", control, "2");
  renameSync(old, file);
  renameSync(archiveOf(old), archiveOf(file));
  for (const args of [["compact", "--bodies", "keep-latest=1"], ["body", "--all-open", "--to-archive", "--keep-latest", "1"]]) {
    const at = (path: string) => run([args[0]!, path, ...args.slice(1), "--dry-run"]);
    const [renamed, plain] = [await at(file), await at(control)];
    expect(renamed.stderr).not.toContain("edit its line 2");
    expect(renamed.code).toBe(plain.code);
  }
});

test.skipIf(!archiveWrites)("a directory with the old name is not a second ledger", async () => {
  const old = fresh("notes");
  await ok("close", old, "2");
  const file = `${old}.md`;
  renameSync(old, file);
  mkdirSync(old);
  expect(await codes(file)).not.toContain("W277");
  await ok("close", file, "3", "--criteria", "x", "--status", "已修");
});
