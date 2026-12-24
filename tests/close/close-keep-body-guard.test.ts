import { afterEach, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { payloadSha } from "../../src/archive-file.js";
import { __setTestHook } from "../../src/io.js";
import { parseLedger } from "../../src/ledger.js";
import { setArchivedPointer } from "../../src/ledger-edit.js";
import { canonical, tempDir, archiveWrites, printedToken } from "../kit.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 36 branch review: one regression test per finding.

const root = tempDir("issuemd-round36-review-");
afterEach(() => {
  __setTestHook(undefined);
  delete process.env.ISSUEMD_TEST_HOOKS;
});
let seq = 0;
const fresh = (text = canonical) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const read = (path: string) => readFileSync(path, "utf8");

test.skipIf(!archiveWrites)("1: an archive race (exit 4) says nothing was deleted and does not offer --drop-body", async () => {
  const { path, archive } = fresh();
  expect((await run(["close", path, "3"])).code).toBe(0);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => { if (stage === "ledger-locked") appendFileSync(archive, "\n"); });
  const result = await run(["close", path, "2"]);
  expect(result.code).toBe(4);
  expect(result.stderr).toContain("the archive file changed while closing; nothing was deleted — retry the same command");
  expect(result.stderr).not.toContain("--drop-body");
  expect(read(path)).toContain("### Issue 2:");
});

test.skipIf(!archiveWrites)("2: a companion that is not this ledger's is named; reopen does not offer --skeleton", async () => {
  const { dir, path, archive } = fresh();
  expect((await run(["close", path, "2"])).code).toBe(0);
  const ledger = join(dir, "y.md");
  const moved = join(dir, "y.archive.md");
  renameSync(path, ledger);
  renameSync(archive, moved);
  // `y` and `y.md` share one companion name; it is y's.
  writeFileSync(join(dir, "y"), canonical);
  writeFileSync(moved, read(moved).replace("ledger=x.md", "ledger=y"));
  const hint = "'y.archive.md' records ledger 'y', which is beside it and uses the same archive name; rename one of the two ledgers";

  const close = await run(["close", ledger, "3"]);
  expect(close.code).toBe(3);
  expect(close.stderr).toContain(hint);
  const reopen = await run(["reopen", ledger, "2"]);
  expect(reopen.code).toBe(3);
  expect(reopen.stderr).toContain(hint);
  expect(reopen.stderr).not.toContain("--skeleton");
  const before = read(ledger);
  expect((await run(["reopen", ledger, "2", "--skeleton"])).code).not.toBe(0);
  expect(read(ledger)).toBe(before);

  // Without the other ledger, the content is enough.
  renameSync(join(dir, "y"), join(dir, "other.md"));
  expect((await run(["close", ledger, "3"])).code).toBe(0);
  expect((await run(["reopen", ledger, "2"])).code).toBe(0);
  expect(read(ledger)).toContain("**现象**：侧栏固定 240px");
});

test.skipIf(!archiveWrites)("3: close --criteria-from-body on a closed id is a no-op only when the id has a pointer", async () => {
  const { path } = fresh();
  const plain = await run(["close", path, "1", "--criteria-from-body"]);
  expect(plain.code).toBe(2);
  expect(plain.stderr).toContain("#1 is already closed");
  expect((await run(["close", path, "2", "--criteria-from-body"])).code).toBe(0);
  const resumed = await run(["close", path, "2", "--criteria-from-body"]);
  expect({ code: resumed.code, stdout: resumed.stdout }).toEqual({ code: 0, stdout: "(no changes)\n" });
});

test.skipIf(!archiveWrites)("4: pointers that do not resolve in an older archive file refuse the close with both exits", async () => {
  const { path, archive } = fresh();
  expect((await run(["close", path, "2"])).code).toBe(0);
  const older = read(archive);
  expect((await run(["close", path, "3"])).code).toBe(0);
  writeFileSync(archive, older); // e.g. an old checkout of the archive file only
  const result = await run(["close", path, "4"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("#3");
  expect(result.stderr).toContain("--keep-body");
  expect(result.stderr).toContain("--drop-body");
  expect(read(archive)).toBe(older);
});

test.skipIf(!archiveWrites)("6: prune --to-archive names the archive file and says when it created it", async () => {
  const { path } = fresh();
  expect((await run(["close", path, "2", "--keep-body"])).code).toBe(0);
  const preview = await run(["prune", path, "2", "--to-archive", "--dry-run"]);
  expect(preview.stderr).toContain("x.archive.md");
  const snapshot = printedToken(preview.stderr);
  const applied = await run(["prune", path, "2", "--to-archive", "--confirm", "--if-unchanged", snapshot]);
  expect(applied.code).toBe(0);
  expect(applied.stderr).toMatch(/wrote .* #2 kept body moved to x\.archive\.md/);
  expect(applied.stderr).toContain("note: created x.archive.md — commit it together with the ledger");
});

test.skipIf(!archiveWrites)("7: a ledger write that fails after the frame landed says so and keeps exit 2", async () => {
  const { path, archive } = fresh();
  const before = read(path);
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => {
    if (stage === "ledger-write") throw Object.assign(new Error("injected: no space left on device"), { code: "ENOSPC" });
  });
  const result = await run(["close", path, "2"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("backup frame written to x.archive.md (a retry reuses an identical frame); the ledger was not changed:");
  expect(result.stderr).toContain("no space left on device");
  expect(result.stderr).not.toContain("nothing written");
  expect(read(path)).toBe(before);
  expect(existsSync(archive)).toBe(true);
});

test.skipIf(!archiveWrites)("8: W278 on an open id points at the frame and says to compare before removing it", async () => {
  const { path } = fresh();
  expect((await run(["close", path, "2"])).code).toBe(0);
  const sha16 = /key=2 sha256=([0-9a-f]{16})/.exec(read(path))![1]!;
  const lines = parseLedger(read(path)).lines;
  writeFileSync(path, setArchivedPointer(lines, parseLedger(read(path)), "3", sha16).join("\n") + "\n");
  const json = JSON.parse((await run(["check", path, "--json"])).stdout);
  const w278 = json.diagnostics.warnings.find(({ code, id }: { code: string; id: string }) => code === "W278" && id === "3");
  expect(w278.message).toContain(`frame sha256 ${sha16} in x.archive.md`);
  expect(w278.message).toContain("compare it with the open body");
  expect(w278.message).not.toMatch(/remove the stale pointer$/);
});

test.skipIf(!archiveWrites)("9: close --dry-run --json predicts archive{} without durable", async () => {
  const { path, archive } = fresh();
  const json = JSON.parse((await run(["close", path, "2", "--dry-run", "--json"])).stdout);
  const payload = ["", "**现象**：侧栏固定 240px，无法拖拽。", "**根因**：宽度写死在 CSS 变量。", "**期望**：可拖拽并记忆。", "**验收判据**：重启后保持上次宽度。", ""];
  expect(json.archive).toEqual({
    file: "x.archive.md", kind: "body", key: "2", sha256: payloadSha(payload), lines: 6,
    bytes: Buffer.byteLength(payload.join("\n")), appended: true, created: true,
  });
  expect(existsSync(archive)).toBe(false);
});
