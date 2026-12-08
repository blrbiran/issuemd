import { afterEach, expect, test } from "bun:test";
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./cli.js";
import { ARCHIVE_HEADER, parseArchive, payloadSha, serializeArchiveFrame } from "./archive-file.js";
import { setArchivedPointer } from "./ledger-edit.js";
import { archivedPointers, parseLedger } from "./ledger.js";
import { canonical, tempDir, archiveWrites } from "../tests/kit.js";

// Round 36 T5 (spec §6): a close that would delete prose backs the body up to
// the archive file first and leaves a pointer; --keep-body / --drop-body are
// explicit choices; an unusable archive file never falls back to deleting.

const root = tempDir("issuemd-round36-close-");
afterEach(() => {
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
const read = (path: string) => readFileSync(path, "utf8");
/** #2's body after its heading: what the frame must hold. */
const payload2 = ["", "**现象**：侧栏固定 240px，无法拖拽。", "**根因**：宽度写死在 CSS 变量。", "**期望**：可拖拽并记忆。", "**验收判据**：重启后保持上次宽度。", ""];
const pointers = (path: string) => archivedPointers(parseLedger(read(path))).map(({ id, sha16 }) => [id, sha16]);

test.skipIf(!archiveWrites)("default close backs the body up, deletes it, and leaves a pointer", async () => {
  const { path, archive } = fresh();
  const result = await run(["close", path, "2"]);
  expect(result.code).toBe(0);
  const sha = payloadSha(payload2);
  expect(result.stderr).toContain(`#2 body backed up to x.archive.md (6 lines, ${Buffer.byteLength(payload2.join("\n"))} bytes, sha256 ${sha.slice(0, 8)}); reopen restores it`);
  expect(result.stderr).toContain("note: created x.archive.md — commit it together with the ledger");
  expect(read(path)).not.toContain("### Issue 2:");
  expect(pointers(path)).toEqual([["2", sha.slice(0, 16)]]);
  const parsed = parseArchive(readFileSync(archive));
  expect(parsed.ledger).toBe("x.md");
  expect(parsed.frames).toHaveLength(1);
  expect(parsed.frames[0]).toMatchObject({ kind: "body", key: "2", sha256: sha, payload: payload2 });
  expect(read(archive).startsWith(ARCHIVE_HEADER("x.md").join("\n") + "\n\n")).toBe(true);
  expect(JSON.parse((await run(["check", path, "--json"])).stdout).errors).toEqual([]);
});

test.skipIf(!archiveWrites)("--json carries archive{file, kind, key, sha256, lines, bytes, appended, created, durable}", async () => {
  const { path } = fresh();
  const json = JSON.parse((await run(["close", path, "2", "--json"])).stdout);
  expect(json.ok).toBe(true);
  expect(json.archive).toEqual({
    file: "x.archive.md", kind: "body", key: "2", sha256: payloadSha(payload2), lines: 6,
    bytes: Buffer.byteLength(payload2.join("\n")), appended: true, created: true, durable: true,
  });
});

test.skipIf(!archiveWrites)("a second close appends a frame; the first bytes stay a prefix", async () => {
  const { path, archive } = fresh();
  await run(["close", path, "2"]);
  const first = read(archive);
  const second = await run(["close", path, "3"]);
  expect(second.code).toBe(0);
  expect(second.stderr).not.toContain("note: created");
  expect(read(archive).startsWith(first)).toBe(true);
  expect(parseArchive(readFileSync(archive)).frames.map(({ key }) => key)).toEqual(["2", "3"]);
  expect(pointers(path).map(([id]) => id)).toEqual(["2", "3"]);
});

test("--keep-body and --drop-body write no archive file and no pointer", async () => {
  for (const flag of ["--keep-body", "--drop-body"]) {
    const { path, archive } = fresh();
    expect((await run(["close", path, "2", flag])).code).toBe(0);
    expect(existsSync(archive)).toBe(false);
    expect(pointers(path)).toEqual([]);
  }
});

test("a skeleton-only body is deleted without a backup", async () => {
  const { path, archive } = fresh();
  expect((await run(["new", path, "--title", "骨架"])).code).toBe(0);
  expect((await run(["criteria", path, "21", "--criteria", "能跑"])).code).toBe(0);
  const result = await run(["close", path, "21"]);
  expect(result.code).toBe(0);
  expect(existsSync(archive)).toBe(false);
  expect(pointers(path)).toEqual([]);
});

test.skipIf(!archiveWrites)("a torn archive tail: default close exits 3 with both exits, bytes unchanged; --drop-body still closes", async () => {
  const { path, archive } = fresh();
  const torn = ARCHIVE_HEADER("x.md").join("\n") + "\n\n### #9 关闭正文（issuemd 外置，勿手改）\n";
  writeFileSync(archive, torn);
  const before = read(path);
  const refused = await run(["close", path, "2"]);
  expect(refused.code).toBe(3);
  expect(refused.stderr).toContain("cannot be backed up");
  expect(refused.stderr).toContain("--keep-body");
  expect(refused.stderr).toContain("--drop-body");
  expect(read(path)).toBe(before);
  expect(read(archive)).toBe(torn);
  const json = JSON.parse((await run(["close", path, "2", "--json"])).stdout);
  expect(json.prose).toMatchObject({ lines: 3 });
  expect((await run(["close", path, "2", "--drop-body"])).code).toBe(0);
});

test.skipIf(!archiveWrites)("pointers but no archive file: 3, and no new archive file is created", async () => {
  const { path, archive } = fresh();
  await run(["close", path, "2"]);
  rmSync(archive);
  const result = await run(["close", path, "3"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("missing");
  expect(existsSync(archive)).toBe(false);
});

test.skipIf(!archiveWrites)("a hard-linked ledger: 3", async () => {
  const { dir, path } = fresh();
  linkSync(path, join(dir, "y.md"));
  const result = await run(["close", path, "2"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("hard link");
});

test.skipIf(!archiveWrites)("--dry-run prints the ledger diff and the archive summary and writes neither", async () => {
  const { path, archive } = fresh();
  const result = await run(["close", path, "2", "--dry-run"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("-### Issue 2: 侧栏宽度不可调");
  expect(result.stdout).toContain("archive x.archive.md (new file): append 1 frame(s)");
  expect(result.stdout).not.toContain("+++ b/x.archive.md");
  expect(result.stderr).toContain("#2 body would be backed up to x.archive.md");
  expect(result.stderr).toContain("reopen would restore it");
  expect(result.stderr).not.toContain("body backed up to");
  expect(read(path)).toBe(canonical);
  expect(existsSync(archive)).toBe(false);
});

test.skipIf(!archiveWrites)("--note with the default backup writes the note frame and the archive frame", async () => {
  const { path, archive } = fresh();
  const result = await run(["close", path, "2", "--status", "已修", "--note", "复核：通过"]);
  expect(result.code).toBe(0);
  expect(read(path)).toContain("### 关闭复核记录 #2");
  expect(parseArchive(readFileSync(archive)).frames).toHaveLength(1);
  // The pointer block opens 附录, above the note.
  const text = read(path);
  expect(text.indexOf("issuemd:archived kind=body key=2")).toBeGreaterThan(-1);
  expect(text.indexOf("issuemd:archived kind=body key=2")).toBeLessThan(text.indexOf("### 关闭复核记录 #2"));
});

test.skipIf(!archiveWrites)("ids the body reserved by reference are named when the body moves out", async () => {
  const text = canonical.replace("**根因**：宽度写死在 CSS 变量。", "**根因**：宽度写死在 CSS 变量，见 #21。");
  const { path } = fresh(text);
  const result = await run(["close", path, "2"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toContain("note: no longer reserved after the body moved out: #21");
});

test.skipIf(!archiveWrites)("a retried close on the closed id checks the frame: missing frame exits 3", async () => {
  const { path, archive } = fresh();
  await run(["close", path, "2"]);
  expect((await run(["close", path, "2"])).stdout).toBe("(no changes)\n");
  writeFileSync(archive, ARCHIVE_HEADER("x.md").join("\n") + "\n");
  const result = await run(["close", path, "2"]);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("x.archive.md");
});

test.skipIf(!archiveWrites)("N1: a stale pointer on the open id is removed by --drop-body and --keep-body, replaced by a default close", async () => {
  const stale = (path: string) => {
    const lines = parseLedger(read(path)).lines;
    writeFileSync(path, setArchivedPointer(lines, parseLedger(read(path)), "2", "f".repeat(16)).join("\n") + "\n");
  };
  for (const flag of ["--drop-body", "--keep-body"]) {
    const { path } = fresh();
    stale(path);
    expect((await run(["close", path, "2", flag])).code).toBe(0);
    expect(pointers(path)).toEqual([]);
  }
  const { path } = fresh();
  stale(path);
  expect((await run(["close", path, "2"])).code).toBe(0);
  expect(pointers(path)).toEqual([["2", payloadSha(payload2).slice(0, 16)]]);
});

test.skipIf(!archiveWrites)("ISSUEMD_TEST_DATE dates the frame only when ISSUEMD_TEST_HOOKS=1", async () => {
  process.env.ISSUEMD_TEST_DATE = "2030-01-02";
  const ignored = fresh();
  await run(["close", ignored.path, "2"]);
  expect(read(ignored.archive)).not.toContain("date=2030-01-02");
  process.env.ISSUEMD_TEST_HOOKS = "1";
  const used = fresh();
  await run(["close", used.path, "2"]);
  expect(read(used.archive)).toContain("date=2030-01-02");
});

test.skipIf(!archiveWrites)("an existing identical frame is reused, not duplicated", async () => {
  const { path, archive } = fresh();
  const existing = [ARCHIVE_HEADER("x.md"), serializeArchiveFrame({ kind: "body", key: "2", date: "2020-01-01", payload: payload2 })]
    .map((block) => block.join("\n")).join("\n\n") + "\n";
  writeFileSync(archive, existing);
  const json = JSON.parse((await run(["close", path, "2", "--json"])).stdout);
  expect(json.archive).toMatchObject({ appended: false, created: false });
  expect(read(archive)).toBe(existing);
});

// Task 11 review: reusing the only frame of an archive that may already be
// committed (close → commit → reopen → close) must not claim it was created
// now; the reuse note is conditional.
test.skipIf(!archiveWrites)("close → reopen → close reuses the frame and does not say 'created'", async () => {
  const { path } = fresh();
  expect((await run(["close", path, "2"])).code).toBe(0);
  expect((await run(["reopen", path, "2"])).code).toBe(0);
  const again = await run(["close", path, "2"]);
  expect(again.code).toBe(0);
  expect(again.stderr).not.toContain("note: created");
  expect(again.stderr).toContain("note: x.archive.md holds only frames this command wrote; if it is not committed yet, commit it together with the ledger");
});
