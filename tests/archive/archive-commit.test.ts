import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { __commitWithArchiveForTest } from "../commit-seam.js";
import { inputDigest } from "../../src/cli-token.js";
import { parseArchive, payloadSha, type FrameInput } from "../../src/archive-file.js";
import { __setTestHook } from "../../src/io.js";
import { lockPath } from "../../src/lock.js";
import { setArchivedPointer } from "../../src/ledger-edit.js";
import { parseLedger } from "../../src/ledger.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../zh.js";

// Round 36 T3: commitWithArchive — the ledger gate, then archive and ledger
// under one lock, the archive first (spec §4). No verb uses it yet.

const root = tempDir("issuemd-archive-commit-");
afterEach(() => {
  __setTestHook(undefined);
  delete process.env.ISSUEMD_TEST_HOOKS;
});
let seq = 0;
const setup = (archive?: string) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const ledger = join(dir, "x.md");
  writeFileSync(ledger, canonical);
  const archivePath = join(dir, "x.archive.md");
  if (archive !== undefined) writeFileSync(archivePath, archive);
  return { ledger, archivePath };
};
const frame: FrameInput = { kind: "body", key: "2", date: "2026-12-01", payload: ["", "**现象**：侧栏固定 240px，无法拖拽。"] };
const sha16 = payloadSha(frame.payload).slice(0, 16);
/** Candidate: add #2's pointer to 附录 (a stand-in for a real close). */
const build = (ledger: ReturnType<typeof parseLedger>, lines: string[]) => ({
  candidate: setArchivedPointer(lines, ledger, "2", sha16),
  frames: [frame],
});

test.skipIf(!archiveWrites)("writes the archive frame, then the ledger, and releases the lock", async () => {
  const { ledger, archivePath } = setup();
  const { result, archive } = await __commitWithArchiveForTest(ledger, build, false);
  expect(result.code).toBe(0);
  expect(archive).toMatchObject({ name: "x.archive.md", created: true, appended: true, durable: true });
  expect(readFileSync(ledger, "utf8")).toContain(`sha256=${sha16} -->`);
  const parsed = parseArchive(readFileSync(archivePath));
  expect(parsed.ledger).toBe("x.md");
  expect(parsed.frames.map(({ key }) => key)).toEqual(["2"]);
  expect(existsSync(lockPath(ledger))).toBe(false);
});

test.skipIf(!archiveWrites)("--dry-run prints the ledger diff and the archive tail diff, and writes nothing", async () => {
  const { ledger, archivePath } = setup();
  const { result } = await __commitWithArchiveForTest(ledger, build, true);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain(`+<!-- issuemd:archived kind=body key=2 sha256=${sha16} -->`);
  expect(result.stdout).toContain("--- /dev/null\n+++ b/x.archive.md\n@@ -0,0 +1,");
  expect(result.stdout).toContain("+<!-- issuemd:archive:end -->");
  expect(result.stderr).toContain("archive: x.archive.md absent");
  expect(readFileSync(ledger, "utf8")).toBe(canonical);
  expect(existsSync(archivePath)).toBe(false);
});

test.skipIf(!archiveWrites)("an existing frame is reused; a ledger already in the target state is (no changes)", async () => {
  const existing = [ARCHIVE_HEADER("x.md"), serializeArchiveFrame(frame)].map((block) => block.join("\n")).join("\n\n") + "\n";
  const { ledger, archivePath } = setup(existing);
  const first = await __commitWithArchiveForTest(ledger, build, false);
  expect(first.result.code).toBe(0);
  expect(first.archive).toMatchObject({ appended: false, created: false });
  expect(readFileSync(archivePath, "utf8")).toBe(existing);
  const again = await __commitWithArchiveForTest(ledger, build, false);
  expect(again.result.code).toBe(0);
  expect(again.result.stdout).toBe("(no changes)\n");
});

test.skipIf(!archiveWrites)("a ledger changed before the lock re-read: 4, and the archive is not created", async () => {
  const { ledger, archivePath } = setup();
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => {
    if (stage === "ledger-locked") writeFileSync(ledger, canonical + "\n<!-- edited -->\n");
  });
  const { result } = await __commitWithArchiveForTest(ledger, build, false);
  expect(result.code).toBe(4);
  expect(existsSync(archivePath)).toBe(false);
  expect(existsSync(lockPath(ledger))).toBe(false);
});

test.skipIf(!archiveWrites)("a ledger replaced after the frame landed: 4, saying only an identical frame will be reused", async () => {
  const { ledger, archivePath } = setup();
  process.env.ISSUEMD_TEST_HOOKS = "1";
  __setTestHook((stage) => {
    if (stage === "verified") writeFileSync(ledger, canonical + "\n<!-- edited -->\n");
  });
  const { result } = await __commitWithArchiveForTest(ledger, build, false);
  expect(result.code).toBe(4);
  expect(result.stderr).toContain("x.archive.md");
  expect(result.stderr).toContain("retry reuses an identical frame");
  expect(parseArchive(readFileSync(archivePath)).frames).toHaveLength(1);
});

test.skipIf(!archiveWrites)("an archive refusal is returned with its exit code and nothing is written", async () => {
  const { ledger, archivePath } = setup("not an archive\n");
  const { result } = await __commitWithArchiveForTest(ledger, build, false);
  expect(result.code).toBe(3);
  expect(result.stderr).toContain("x.archive.md");
  expect(readFileSync(ledger, "utf8")).toBe(canonical);
  expect(readFileSync(archivePath, "utf8")).toBe("not an archive\n");
});

test.skipIf(!archiveWrites)("starts a fresh run: input reads from an earlier command do not leak into its snapshot (round 39 sweep)", async () => {
  const { run } = await import("../../src/cli.js");
  const earlier = setup();
  const bodyFile = join(root, `b-${++seq}.md`);
  writeFileSync(bodyFile, "**现象**：x\n\n**验收判据**：y\n");
  // A preview that read --body-file records its input for that run: the token's
  // second half is that digest, not the empty-input one.
  const preview = await run(["body", earlier.ledger, "2", "--body-file", bodyFile, "--dry-run"]);
  const token = /--if-unchanged ([0-9a-f]{16}-[0-9a-f]{48})/.exec(preview.stderr)![1]!;
  expect(token.slice(33, 49)).not.toBe(inputDigest([]));
  const { ledger } = setup();
  const { result } = await __commitWithArchiveForTest(ledger, build, true);
  expect(result.code).toBe(0);
  // The test entry starts a fresh run: its token's second half is the empty input digest.
  const next = /--if-unchanged ([0-9a-f]{16}-[0-9a-f]{48})/.exec(result.stderr)![1]!;
  expect(next.slice(33, 49)).toBe(inputDigest([]));
});

test.skipIf(!archiveWrites)("a ledger changed during the lock's re-read: exit 4, ledger-changed, nothing written", async () => {
  // `readRaw` throws io's E130 when another writer swaps the file between its
  // two fstats. It must be the retryable race (§B1), never a writeFailure exit 2.
  const { ledger, archivePath } = setup();
  process.env.ISSUEMD_TEST_HOOKS = "1";
  let reads = 0;
  __setTestHook((stage) => {
    if (stage !== "read-raw") return;
    reads++;
    if (reads === 2) throw new Error("E130 file changed while being read");
  });
  const { result } = await __commitWithArchiveForTest(ledger, build, false);
  expect(result.code).toBe(4);
  expect(result.stderr.split("\n")[0]).toBe(`issuemd: cannot write '${ledger}': E130 file changed while being read`);
  expect(result.meta?.retry).toMatchObject({ reason: "ledger-changed" });
  expect(existsSync(archivePath)).toBe(false);
  expect(readFileSync(ledger, "utf8")).toBe(canonical);
});
