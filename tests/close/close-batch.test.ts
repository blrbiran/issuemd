import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { __setTestHook } from "../../src/io.js";
import { run } from "../../src/cli.js";
import { archiveInventory, parseLedger } from "../../src/ledger.js";
import { canonical, tempDir, archiveWrites, skipOnWin32, WIN32, printedToken as gateOf } from "../kit.js";
import { fileURLToPath } from "node:url";
import { shellWord } from "../../src/cli-preview.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 40 §5 + §12 R2–R7, N1, N2 (dogfood #261): `close FILE ID ID…`
// closes several open ids in one atomic write.

const root = tempDir("issuemd-round40-close-batch-");
afterEach(() => {
  __setTestHook(undefined);
  delete process.env.ISSUEMD_TEST_HOOKS;
  delete process.env.ISSUEMD_TEST_DATE;
});
let seq = 0;
const fresh = (text = canonical) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const read = (path: string) => readFileSync(path, "utf8");
const archives = (dir: string) => readdirSync(dir).filter((name) => name.endsWith(".archive.md"));
const show = async (path: string, id: string) => JSON.parse((await run(["show", path, id, "--json"])).stdout);

/** #4's body gains a supplement criteria block: W264, which close refuses. */
const withW264 = canonical.replace(
  "**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n",
  "**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n\n**补充判据**：120Hz 屏幕上同样不掉帧。\n",
);
/** No `## 附录`; 正文 is the last section. */
const noAppendix = canonical.slice(0, canonical.indexOf("## 附录")).replace(/\n+$/, "\n");

test.skipIf(!archiveWrites)("three ids: one preview, one write, three frames in id order, receipt and --json", async () => {
  const f = fresh();
  const preview = await run(["close", f.path, "2", "3", "4", "--dry-run"]);
  expect(preview.code).toBe(0);
  expect(preview.stderr).toContain("next: issuemd close");
  const gate = gateOf(preview.stderr);
  expect(preview.stderr).toContain(`--if-unchanged ${gate}`);
  expect(preview.stderr).toContain("#2 body would be backed up to x.archive.md");
  expect(preview.stderr).toContain("#4 body would be backed up to x.archive.md");
  expect(archives(f.dir)).toEqual([]);

  const json = JSON.parse((await run(["close", f.path, "2", "3", "4", "--dry-run", "--json"])).stdout);
  expect(json.ok).toBe(true);
  expect(json.closed).toEqual(["2", "3", "4"]);
  expect(json.ids).toEqual(["2", "3", "4"]);
  expect(json.archive.file).toBe("x.archive.md");
  expect(json.archive.created).toBe(true);
  expect(json.archive.frames.map((frame: { key: string }) => frame.key)).toEqual(["2", "3", "4"]);
  expect(json.archive.frames.every((frame: { appended: boolean }) => frame.appended)).toBe(true);
  expect(json.nextCommand).toContain(`--if-unchanged ${gate}`);

  const applied = await run(["close", f.path, "2", "3", "4", "--if-unchanged", gate]);
  expect(applied.code).toBe(0);
  expect(applied.stderr).toMatch(/wrote .*x\.md #2, #3, #4 closed as 已修 \(snapshot [0-9a-f]{16}\)/);
  expect(applied.stderr).toContain("#3 body backed up to x.archive.md");
  expect(applied.stderr).toContain("note: created x.archive.md");
  for (const id of ["2", "3", "4"]) expect((await show(f.path, id)).table).toBe("closed");
  const archiveText = read(f.archive);
  const order = ["2", "3", "4"].map((id) => archiveText.indexOf(`key=${id} `));
  expect(order.every((at) => at >= 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  expect((await run(["check", f.path])).code).toBe(0);

  // reopen restores a body from the batch's archive.
  expect((await run(["reopen", f.path, "3"])).code).toBe(0);
  expect((await show(f.path, "3")).body.text).toContain("**根因**：写入前对行数组做了去空。");
});

test.skipIf(!archiveWrites)("a second batch succeeds and reuses identical frames", async () => {
  const f = fresh();
  const first = gateOf((await run(["close", f.path, "2", "3", "--dry-run"])).stderr);
  expect((await run(["close", f.path, "2", "3", "--if-unchanged", first])).code).toBe(0);
  expect((await run(["reopen", f.path, "2"])).code).toBe(0);
  expect((await run(["reopen", f.path, "3"])).code).toBe(0);
  const second = gateOf((await run(["close", f.path, "3", "2", "4", "--dry-run"])).stderr);
  const json = JSON.parse((await run(["close", f.path, "3", "2", "4", "--if-unchanged", second, "--json"])).stdout);
  expect(json.ok).toBe(true);
  expect(json.closed).toEqual(["3", "2", "4"]);
  expect(json.archive.frames.map((frame: { key: string; appended: boolean }) => [frame.key, frame.appended]))
    .toEqual([["3", false], ["2", false], ["4", true]]);
  expect((await run(["check", f.path])).code).toBe(0);
});

test.skipIf(!archiveWrites)("one refused id: whole batch exits with its code, lists it, writes nothing", async () => {
  const f = fresh(withW264);
  const before = sha(f.path);
  const preview = await run(["close", f.path, "2", "3", "4", "--dry-run"]);
  expect(preview.code).toBe(2);
  const lines = preview.stderr.trimEnd().split("\n");
  expect(lines[0]).toStartWith("#4: issuemd close: #4 has ambiguous criteria boundaries (W264");
  expect(lines.at(-1)).toBe("issuemd close: nothing written (1 of 3 refused)");
  expect(preview.stderr).not.toContain("next:");
  const snapshot = (await run(["list", f.path, "--json"])).stdout;
  const gate = JSON.parse(snapshot).snapshot as string;
  const applied = await run(["close", f.path, "2", "3", "4", "--if-unchanged", gate]);
  expect(applied.code).toBe(2);
  expect(applied.stderr.split("\n")[0]).toStartWith("#4: issuemd close:");
  expect(sha(f.path)).toBe(before);
  expect(existsSync(f.archive)).toBe(false);

  // With an existing archive file, its bytes do not change either.
  writeFileSync(f.path, canonical);
  expect((await run(["close", f.path, "2"])).code).toBe(0);
  expect((await run(["reopen", f.path, "2"])).code).toBe(0);
  writeFileSync(f.path, read(f.path).replace(
    "**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n",
    "**验收判据**：2000 行滚动 10 秒，平均帧率 ≥ 55。\n\n**补充判据**：120Hz 屏幕上同样不掉帧。\n",
  ));
  const [ledgerSha, archiveSha] = [sha(f.path), sha(f.archive)];
  const gate2 = JSON.parse((await run(["list", f.path, "--json"])).stdout).snapshot as string;
  const json = JSON.parse((await run(["close", f.path, "2", "3", "4", "--if-unchanged", gate2, "--json"])).stdout);
  expect(json).toMatchObject({ ok: false, code: 2, command: "close", ids: ["2", "3", "4"] });
  expect([sha(f.path), sha(f.archive)]).toEqual([ledgerSha, archiveSha]);
});

test.skipIf(!archiveWrites)("several refused ids are all listed; the exit code is the largest", async () => {
  const f = fresh(withW264);
  const before = sha(f.path);
  const result = await run(["close", f.path, "4", "1", "2", "--dry-run"]);
  expect(result.code).toBe(2);
  const lines = result.stderr.trimEnd().split("\n");
  expect(lines[0]).toStartWith("#4: issuemd close:");
  expect(result.stderr).toContain("#1: issuemd close: #1 is already closed");
  expect(lines.at(-1)).toBe("issuemd close: nothing written (2 of 3 refused)");
  expect(sha(f.path)).toBe(before);
});

test.skipIf(!archiveWrites)("usage refusals: no gate, repeated, closed or merged ids, single-id flags", async () => {
  const f = fresh();
  const before = sha(f.path);
  const noteFile = join(f.dir, "c.md");
  writeFileSync(noteFile, "一条判据\n");
  const cases: [string[], string][] = [
    [["2", "3"], "--dry-run"],
    [["2", "3", "2", "--dry-run"], "#2 is repeated"],
    [["2", "1", "--dry-run"], "#1 is already closed"],
    [["2", "8", "--dry-run"], "#8"],
    [["2", "3", "--criteria", "x", "--status", "已修", "--dry-run"], "--criteria"],
    [["2", "3", "--criteria-file", noteFile, "--status", "已修", "--dry-run"], "--criteria-file"],
    [["2", "3", "--if-plan", `v2:2026-12-03:${"0".repeat(64)}`, "--status", "已修", "--note", "x"], "--if-plan"],
    [["2", "3", "--supersedes", "2.1", "--status", "已修", "--note", "x", "--dry-run"], "--supersedes"],
    [["2", "3", "--criteria-to-archive", "--dry-run"], "--criteria-to-archive"],
    [["2", "3", "--criteria-manifest", noteFile, "--dry-run"], "--criteria-manifest"],
  ];
  for (const [args, needle] of cases) {
    const result = await run(["close", f.path, ...args]);
    expect({ args, code: result.code }).toEqual({ args, code: 2 });
    expect({ args, has: result.stderr.includes(needle) }).toEqual({ args, has: true });
    expect(result.stderr).not.toContain("next:");
  }
  expect(sha(f.path)).toBe(before);
  expect(archives(f.dir)).toEqual([]);
  // A single id still needs no gate.
  expect((await run(["close", f.path, "2"])).code).toBe(0);
});

test.skipIf(!archiveWrites)("--note-file: the preview gives S-I; changed note exits 4; one frame per id", async () => {
  const f = fresh();
  const noteFile = join(f.dir, "n.md");
  writeFileSync(noteFile, "复核：三条一起关\n");
  const preview = JSON.parse((await run(["close", f.path, "2", "3", "4", "--note-file", noteFile, "--status", "已修", "--dry-run", "--json"])).stdout);
  expect(preview.ok).toBe(true);
  expect(preview.ifUnchanged).toContain("-r1-");
  expect(preview.nextCommand).toContain(`--if-unchanged ${preview.ifUnchanged}`);
  expect(preview.plan).toBeUndefined();
  expect(preview.notes).toEqual([{ id: "2", key: "2.1" }, { id: "3", key: "3.1" }, { id: "4", key: "4.1" }]);

  writeFileSync(noteFile, "复核：改过了\n");
  const before = sha(f.path);
  const stale = await run(["close", f.path, "2", "3", "4", "--note-file", noteFile, "--status", "已修", "--if-unchanged", preview.ifUnchanged]);
  expect(stale.code).toBe(4);
  expect(sha(f.path)).toBe(before);
  expect(archives(f.dir)).toEqual([]);

  writeFileSync(noteFile, "复核：三条一起关\n");
  const applied = await run(["close", f.path, "2", "3", "4", "--note-file", noteFile, "--status", "已修", "--if-unchanged", preview.ifUnchanged]);
  expect(applied.code).toBe(0);
  for (const id of ["2", "3", "4"]) {
    const view = await show(f.path, id);
    expect(view.closeNotes.map((note: { key: string; text: string }) => [note.key, note.text])).toEqual([[`${id}.1`, "复核：三条一起关"]]);
  }
  expect((await run(["check", f.path])).code).toBe(0);
});

for (const mode of ["notes-manifest", "notes-dir"] as const) {
  test.skipIf(!archiveWrites || skipOnWin32(WIN32.manifest))(`--${mode} applies only notes for listed IDs and refuses stale input`, async () => {
    const f = fresh();
    const dir = join(f.dir, "note files");
    mkdirSync(dir);
    const first = join(dir, "2.md");
    const last = join(dir, "4.md");
    writeFileSync(first, "\uFEFFFirst note\r\nsecond line\r\n");
    writeFileSync(last, "Last note\n");
    const manifest = join(f.dir, "notes.json");
    writeFileSync(manifest, JSON.stringify({ version: 1, items: [
      { id: "4", file: "note files/4.md" }, { id: "2", file: "note files/2.md" },
    ] }));
    const source = mode === "notes-manifest" ? manifest : dir;
    const args = ["close", f.path, "2", "3", "4", `--${mode}`, source, "--status", "已修"];
    const before = sha(f.path);
    const preview = await run([...args, "--dry-run", "--json"]);
    expect(preview.code).toBe(0);
    const reviewed = JSON.parse(preview.stdout);
    expect(reviewed.notes).toEqual([{ id: "2", key: "2.1" }, { id: "4", key: "4.1" }]);
    expect(reviewed.nextCommand).toContain(`--${mode} ${shellWord(source)}`);
    expect(reviewed.nextCommand).toContain(`--if-unchanged ${reviewed.ifUnchanged}`);
    const apply = [...args, "--if-unchanged", reviewed.ifUnchanged];
    expect((await run([...args, "--if-unchanged", reviewed.snapshot])).code).toBe(4);
    // A source change and an invalid edit to a referenced note must both be stale.
    const changed = mode === "notes-dir" ? join(dir, "3.md") : manifest;
    if (mode === "notes-dir") {
      writeFileSync(changed, "New note\n");
    } else {
      appendFileSync(changed, "\n");
    }
    expect((await run(apply)).code).toBe(4);
    expect(sha(f.path)).toBe(before);
    expect(archives(f.dir)).toEqual([]);
    const updated = JSON.parse((await run([...args, "--dry-run", "--json"])).stdout);
    const updatedApply = [...args, "--if-unchanged", updated.ifUnchanged];
    writeFileSync(last, "\0 invalid");
    expect((await run(updatedApply)).code).toBe(4);
    expect(sha(f.path)).toBe(before);
    expect(archives(f.dir)).toEqual([]);
    writeFileSync(last, "Last note\n");
    expect((await run(updatedApply)).code).toBe(0);
    expect((await show(f.path, "2")).closeNotes[0].text).toBe("First note\nsecond line");
    expect((await show(f.path, "3")).closeNotes?.[0]?.text).toBe(mode === "notes-dir" ? "New note" : undefined);
    expect((await show(f.path, "4")).closeNotes[0].text).toBe("Last note");
  });
}

test("per-ID note sources require batch close and are mutually exclusive", async () => {
  const f = fresh();
  const before = sha(f.path);
  for (const flags of [
    ["2", "--notes-dir", f.dir],
    ["2", "3", "--notes-dir", f.dir, "--note", "shared note"],
    ["2", "3", "--notes-dir", f.dir, "--notes-manifest", "notes.json"],
    ["2", "3", "--notes-dir", f.dir, "--notes-dir", f.dir],
    ["2", "3", "--notes-to-archive", "--notes-manifest", "notes.json"],
  ]) {
    const result = await run(["close", f.path, ...flags, "--dry-run"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/choose one|several open IDs/);
  }
  expect(sha(f.path)).toBe(before);
  expect(archives(f.dir)).toEqual([]);
});

test.skipIf(skipOnWin32(WIN32.manifest))("per-ID note sources reject foreign IDs, duplicate IDs and symlinked notes", async () => {
  const f = fresh();
  const before = sha(f.path);
  const dir = join(f.dir, "notes");
  mkdirSync(dir);
  const manifest = join(f.dir, "notes.json");
  const manifestArgs = ["close", f.path, "2", "3", "--notes-manifest", manifest, "--dry-run"];
  const dirArgs = ["close", f.path, "2", "3", "--notes-dir", dir, "--dry-run"];
  for (const [ids, problem] of [[["4"], /#4 is not in/], [["2", "2"], /duplicate note ID #2/]] as const) {
    writeFileSync(manifest, JSON.stringify({ version: 1, items: ids.map((id) => ({ id, file: "note.md" })) }));
    const result = await run(manifestArgs);
    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(problem);
  }
  symlinkSync(f.path, join(dir, "2.md"));
  expect((await run(dirArgs)).stderr).toContain("not a regular non-symlink file");
  writeFileSync(join(dir, "4.md"), "Foreign note");
  const result = await run(dirArgs);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("#4 is not in");
  expect(sha(f.path)).toBe(before);
  expect(archives(f.dir)).toEqual([]);
});

test.skipIf(!archiveWrites || skipOnWin32(WIN32.manifest))("per-ID notes are checked under the lock before publishing the batch archive", async () => {
  const f = fresh();
  const dir = join(f.dir, "notes");
  mkdirSync(dir);
  const note = join(dir, "3.md");
  writeFileSync(note, "Third note");
  const args = ["close", f.path, "2", "3", "--notes-dir", dir];
  const before = sha(f.path);
  const noStatus = await run([...args, "--dry-run"]);
  expect(noStatus.code).toBe(2);
  expect(noStatus.stderr).toContain("#3 is open; --notes-dir");
  args.push("--status", "已修");
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => { if (stage === "ledger-locked") writeFileSync(note, "Changed under the lock"); });
  const result = await run([...args, "--if-unchanged", gateOf(preview.stderr)]);
  expect(result.code).toBe(4);
  expect(sha(f.path)).toBe(before);
  expect(archives(f.dir)).toEqual([]);
});

test.skipIf(!archiveWrites || skipOnWin32(WIN32.manifest)).each(["archive-link", "buffer-before-rename"])(
  "batch close rechecks per-ID notes after staging at %s", async (publicationStage) => {
    const f = fresh();
    if (publicationStage === "buffer-before-rename") expect((await run(["close", f.path, "4"])).code).toBe(0);
    const dir = join(f.dir, "notes");
    mkdirSync(dir);
    const note = join(dir, "3.md");
    writeFileSync(note, "Reviewed note");
    const args = ["close", f.path, "2", "3", "--status", "已修", "--notes-dir", dir];
    const preview = await run([...args, "--dry-run"]);
    expect(preview.code).toBe(0);
    const ledger = readFileSync(f.path);
    const archive = existsSync(f.archive) ? readFileSync(f.archive) : undefined;
    process.env.ISSUEMD_TEST_HOOKS = "1";
    __setTestHook((stage) => { if (stage === publicationStage) writeFileSync(note, "Unreviewed note"); });
    const applied = await run([...args, "--if-unchanged", gateOf(preview.stderr)]);
    expect(applied.code).toBe(4);
    expect(readFileSync(f.path)).toEqual(ledger);
    if (archive === undefined) expect(existsSync(f.archive)).toBe(false);
    else expect(readFileSync(f.archive)).toEqual(archive);
  },
);

test.skipIf(process.platform !== "win32")("per-ID note sources retain Windows safe-read refusal", async () => {
  const f = fresh();
  for (const flag of ["--notes-dir", "--notes-manifest"]) {
    const result = await run(["close", f.path, "2", "3", flag, f.dir, "--dry-run"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("safe nonblocking, no-follow input reads are unavailable on this platform");
  }
});

test("--note without --status names the first id and replays the whole batch", async () => {
  const f = fresh();
  const before = sha(f.path);
  const result = await run(["close", f.path, "2", "3", "4", "--note", "复核 通过", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toStartWith("issuemd close: #2 is open; --note on an open issue closes it, so name the closed status explicitly.");
  expect(result.stderr).toContain(`  to close it:            issuemd close ${shellWord(f.path)} 2 3 4 --note '复核 通过' --dry-run --status 已修\n`);
  expect(result.stderr).toContain(`issuemd narrow ${shellWord(f.path)} 2 --note '复核 通过' --dry-run`);
  expect(sha(f.path)).toBe(before);
});

test.skipIf(!archiveWrites)("fix wave: with no gate, the missing --status is named first and the replay adds --dry-run", async () => {
  const f = fresh();
  const before = sha(f.path);
  const result = await run(["close", f.path, "2", "3", "--note", "复核"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toStartWith("issuemd close: #2 is open; --note on an open issue closes it, so name the closed status explicitly.");
  expect(result.stderr).toContain(`  to close it:            issuemd close ${shellWord(f.path)} 2 3 --note '复核' --status 已修 --dry-run\n`);
  expect(sha(f.path)).toBe(before);
  // The replayed command is a valid preview.
  const replay = await run(["close", f.path, "2", "3", "--note", "复核", "--status", "已修", "--dry-run"]);
  expect(replay.code).toBe(0);
});

test("--keep-body batch keeps every body in 附录; --drop-body writes no frame", async () => {
  const kept = fresh();
  const gate = gateOf((await run(["close", kept.path, "2", "3", "4", "--keep-body", "--dry-run"])).stderr);
  const applied = await run(["close", kept.path, "2", "3", "4", "--keep-body", "--if-unchanged", gate]);
  expect(applied.code).toBe(0);
  expect(applied.stderr).toContain("W250: kept the body of #2");
  expect(applied.stderr).toContain("W250: kept the body of #4");
  expect(archiveInventory(parseLedger(read(kept.path))).archives.map(({ id }) => id).sort()).toEqual(["2", "3", "4"]);
  expect(archives(kept.dir)).toEqual([]);
  expect((await run(["check", kept.path])).code).toBe(0);

  const dropped = fresh();
  const preview = JSON.parse((await run(["close", dropped.path, "2", "3", "4", "--drop-body", "--dry-run", "--json"])).stdout);
  expect(preview.archive).toBeUndefined();
  // #308: --drop-body is destructive, so the apply takes the preview's S-I.
  const result = await run(["close", dropped.path, "2", "3", "4", "--drop-body", "--if-unchanged", preview.ifUnchanged]);
  expect(result.code).toBe(0);
  expect(archives(dropped.dir)).toEqual([]);
  for (const id of ["2", "3", "4"]) expect((await show(dropped.path, id)).table).toBe("closed");
});

/**
 * §12 R4: a batch writes exactly what closing the ids one at a time writes
 * (same date), ledger and archive file alike.
 */
async function equivalent(text: string, ids: string[], flags: string[]) {
  process.env.ISSUEMD_TEST_HOOKS = "1";
  process.env.ISSUEMD_TEST_DATE = "2026-12-03";
  const batch = fresh(text);
  const preview = await run(["close", batch.path, ...ids, ...flags, "--dry-run"]);
  const batchCode = preview.code === 0
    ? (await run(["close", batch.path, ...ids, ...flags, "--if-unchanged", gateOf(preview.stderr)])).code
    : preview.code;
  const single = fresh(text);
  let singleCode = 0;
  for (const id of ids) {
    const result = await run(["close", single.path, id, ...flags]);
    if (result.code !== 0) { singleCode = result.code; break; }
  }
  return { batch, single, batchCode, singleCode };
}

for (const [name, text, ids, flags] of [
  ["prose bodies backed up", canonical, ["2", "3", "4"], []],
  ["reverse order", canonical, ["4", "2", "3"], []],
  ["with a note, no 附录 yet", noAppendix, ["2", "3", "4"], ["--status", "已修", "--note", "复核：一起关"]],
  ["--keep-body, 正文 last", noAppendix, ["2", "3", "4"], ["--keep-body"]],
  ["--keep-body, 附录 present", canonical, ["3", "2"], ["--keep-body"]],
  ["--drop-body", canonical, ["2", "4"], ["--drop-body"]],
  ["--no-criteria", noAppendix, ["2", "3"], ["--status", "延后", "--no-criteria"]],
] as [string, string, string[], string[]][]) {
  // Without --keep-body or --drop-body a close backs the body up to the archive.
  test.skipIf(!archiveWrites && !flags.some((flag) => flag === "--keep-body" || flag === "--drop-body"))(`batch bytes equal one-at-a-time bytes: ${name}`, async () => {
    const { batch, single, batchCode, singleCode } = await equivalent(text, ids, flags);
    expect(batchCode).toBe(0);
    expect(singleCode).toBe(0);
    expect(read(batch.path)).toBe(read(single.path));
    expect(existsSync(batch.archive)).toBe(existsSync(single.archive));
    if (existsSync(single.archive)) expect(read(batch.archive)).toBe(read(single.archive));
  });
}

test.skipIf(!archiveWrites)("another id's damaged history (W273): the batch does what one-at-a-time does", async () => {
  // A hand-written note heading for #5 without its frame: W273 on #5 only.
  const damaged = canonical + "\n### 关闭复核记录 #5\n\n手写的复核。\n";
  expect(JSON.stringify(JSON.parse((await run(["check", fresh(damaged).path, "--json"])).stdout))).toContain("W273");
  // Nothing goes into 附录: both succeed with the same bytes.
  const plain = await equivalent(damaged, ["2", "3"], ["--status", "延后", "--no-criteria", "--drop-body"]);
  expect([plain.batchCode, plain.singleCode]).toEqual([0, 0]);
  expect(read(plain.batch.path)).toBe(read(plain.single.path));
  // The notes go into the records in the archive file: 附录 is untouched, so
  // both succeed with the same bytes (round 16 §2.2: the gate judges the bytes
  // written; it refused the pre-collapse form before).
  const noted = await equivalent(damaged, ["2", "3"], ["--status", "已修", "--note", "复核"]);
  expect([noted.batchCode, noted.singleCode]).toEqual([0, 0]);
  expect(read(noted.batch.path)).toBe(read(noted.single.path));
  expect(read(noted.batch.path)).toContain("\n### 关闭复核记录 #5\n\n手写的复核。\n");
});

test.skipIf(!archiveWrites)("a crash after the frames landed: re-running the batch reuses all three frames", async () => {
  const f = fresh();
  const before = sha(f.path);
  const gate = gateOf((await run(["close", f.path, "2", "3", "4", "--dry-run"])).stderr);
  const repo = fileURLToPath(new URL("../..", import.meta.url));
  const child = Bun.spawn(["bun", "run", `${repo}bin/issuemd.ts`, "close", f.path, "2", "3", "4", "--if-unchanged", gate], {
    stdout: "pipe", stderr: "pipe",
    env: { ...process.env, ISSUEMD_TEST_HOOKS: "1", ISSUEMD_TEST_FAULT: "ledger-write" },
  });
  expect(await child.exited).not.toBe(0);
  expect(sha(f.path)).toBe(before);
  expect(existsSync(f.archive)).toBe(true);
  const framed = read(f.archive);
  for (const id of ["2", "3", "4"]) expect(framed).toContain(`key=${id} `);

  const preview = JSON.parse((await run(["close", f.path, "2", "3", "4", "--dry-run", "--json"])).stdout);
  expect(preview.ok).toBe(true);
  expect(preview.archive.frames.map((frame: { appended: boolean }) => frame.appended)).toEqual([false, false, false]);
  // A killed writer leaves its lock; the stale lock is cleared the documented
  // way (the test-only age override stands in for waiting).
  process.env.ISSUEMD_TEST_HOOKS = "1";
  process.env.ISSUEMD_TEST_LOCK_AGE_MS = "999999999";
  try {
    expect((await run(["unlock", f.path, "--confirm"])).code).toBe(0);
  } finally {
    delete process.env.ISSUEMD_TEST_LOCK_AGE_MS;
    delete process.env.ISSUEMD_TEST_HOOKS;
  }
  const refused = await run(["close", f.path, "2", "3", "4", "--if-unchanged", preview.snapshot]);
  expect(refused.code).toBe(4);
  expect(sha(f.path)).toBe(before);
  expect(read(f.archive)).toBe(framed);
  const applied = JSON.parse((await run(["close", f.path, "2", "3", "4", "--if-unchanged", preview.ifUnchanged, "--json"])).stdout);
  expect({ ok: applied.ok, error: applied.error }).toEqual({ ok: true, error: undefined });
  expect(applied.archive.frames.map((frame: { appended: boolean }) => frame.appended)).toEqual([false, false, false]);
  expect(read(f.archive)).toBe(framed);
  expect((await run(["check", f.path])).code).toBe(0);
});

test("--json refusals before and after opening the ledger carry ids, never id", async () => {
  const f = fresh();
  const cases = [
    { args: ["2", "3"], code: 2 },
    { args: ["2", "3", "--status", "未决", "--dry-run"], code: 2 },
    { args: ["2", "3", "--if-unchanged", "0000000000000000"], code: 4 },
    { args: ["2", "3", "--criteria-to-archive", "--dry-run"], code: 2 },
    { args: ["2", "3", "--supersedes", "2.1", "--note", "x", "--status", "已修", "--dry-run"], code: 2 },
  ];
  for (const { args, code } of cases) {
    const json = JSON.parse((await run(["close", f.path, ...args, "--json"])).stdout);
    expect({ args, ok: json.ok, code: json.code, ids: json.ids, id: json.id })
      .toEqual({ args, ok: false, code, ids: ["2", "3"], id: undefined });
  }
});

test.skipIf(!archiveWrites)("an archive race during a batch exits 4, names every id, never offers --drop-body", async () => {
  const f = fresh();
  expect((await run(["close", f.path, "3"])).code).toBe(0);
  const before = sha(f.path);
  const gate = gateOf((await run(["close", f.path, "2", "4", "--dry-run"])).stderr);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => { if (stage === "ledger-locked") appendFileSync(f.archive, "\n"); });
  const result = await run(["close", f.path, "2", "4", "--if-unchanged", gate]);
  expect(result.code).toBe(4);
  expect(result.stderr).toContain("issuemd close: the archive file changed while closing #2, #4; nothing was deleted — retry the same command (");
  expect(result.stderr).not.toContain("--drop-body");
  expect(sha(f.path)).toBe(before);
});

test.skipIf(!archiveWrites)("a batch archive refusal (exit 2/3) lists each prose id and carries prose[] in --json", async () => {
  const f = fresh();
  // Not an archive of this ledger: the frames cannot be appended.
  writeFileSync(f.archive, "# not an issuemd archive\n");
  const before = sha(f.path);
  const result = await run(["close", f.path, "2", "4", "--dry-run"]);
  expect([2, 3]).toContain(result.code);
  expect(result.stderr).toContain("issuemd close: the bodies of #2, #4 cannot be backed up:");
  expect(result.stderr).toMatch(/ {2}#2: 3 line\(s\), \d+ bytes besides the criteria it promotes\n/);
  expect(result.stderr).toContain("Choose: --keep-body");
  const json = JSON.parse((await run(["close", f.path, "2", "4", "--dry-run", "--json"])).stdout);
  expect(json.ids).toEqual(["2", "4"]);
  expect(json.prose.map((entry: { id: string }) => entry.id)).toEqual(["2", "4"]);
  expect(json.prose[0]).toEqual({ id: "2", lines: 3, bytes: expect.any(Number), labels: expect.any(Array) });
  expect(sha(f.path)).toBe(before);
});
