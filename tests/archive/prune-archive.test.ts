import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { parseArchive } from "../../src/archive-file.js";
import { bodyBlocks, parseLedger } from "../../src/ledger.js";
import { canonical, tempDir, archiveWrites, pinnedDate, printedToken } from "../kit.js";
import { legacyCloseForm } from "../kit.js";
import { ARCHIVE_HEADER } from "../zh.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

// Round 36 T9 (spec §8): prune FILE ID --to-archive moves one kept body from
// 附录 into the archive file and leaves a pointer; reopen then restores exactly
// what it would have restored from 附录.

const root = tempDir("issuemd-round36-prune-");
let seq = 0;
const read = (path: string) => readFileSync(path, "utf8");
const bodyOf = (text: string, id: string) => {
  const ledger = parseLedger(text);
  const block = bodyBlocks(ledger).find((candidate) => `${candidate.id.start}${candidate.id.suffix}` === id);
  return block ? ledger.lines.slice(block.line - 1, block.end) : undefined;
};
/** #2 closed with --keep-body, its archive rewritten to the given version. */
const kept = async (version: "v3" | "v2" | "legacy", body = canonical) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, body);
  expect((await run(["close", path, "2", "--keep-body"])).code).toBe(0);
  if (version !== "v3") {
    const source = read(path);
    const archive = source.match(/^### #2 .*（已关闭，正文保留）[\s\S]*?^<!-- issuemd:kept-body:end -->$/m)![0];
    const lines = archive.split("\n");
    const count = Number(/lines:(\d+)/.exec(lines[3]!)![1]);
    const payload = lines.slice(4, 4 + count);
    const rewritten = version === "v2"
      ? [lines[0]!, "<!-- issuemd:kept-body:v2 -->", "<!-- issuemd:kept-body:start -->", ...payload, "<!-- issuemd:kept-body:end -->"]
      : [lines[0]!, ...payload];
    writeFileSync(path, source.replace(archive, rewritten.join("\n")));
  }
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const snapshot = (stderr: string) => printedToken(stderr);
const migrate = async (path: string, id = "2") => {
  const preview = await run(["prune", path, id, "--to-archive", "--dry-run"]);
  if (preview.code !== 0) return { preview, applied: preview };
  return { preview, applied: await run(["prune", path, id, "--to-archive", "--confirm", "--if-unchanged", snapshot(preview.stderr)]) };
};

for (const version of ["v3", "v2", "legacy"] as const) {
  test.skipIf(!archiveWrites)(`${version}: the migrated body reopens exactly as it would have from 附录`, async () => {
    const { dir, path, archive } = await kept(version);
    const direct = join(dir, "direct.md");
    copyFileSync(path, direct);
    expect((await run(["reopen", direct, "2"])).code).toBe(0);

    const { preview, applied } = await migrate(path);
    expect(preview.code).toBe(0);
    expect(preview.stdout).toContain("+++ b/x.archive.md");
    expect(applied.code).toBe(0);
    expect(read(path)).not.toContain("（已关闭，正文保留）");
    expect(read(path)).toContain("<!-- issuemd:archived kind=body key=2 sha256=");
    expect(parseArchive(readFileSync(archive)).frames.map(({ key }) => key)).toEqual(["2"]);

    expect((await run(["reopen", path, "2"])).code).toBe(0);
    expect(bodyOf(read(path), "2")).toEqual(bodyOf(read(direct), "2")!);
  });
}

test.skipIf(!archiveWrites)("running it again finds the frame and the pointer: (no changes)", async () => {
  const { path, archive } = await kept("v3");
  expect((await migrate(path)).applied.code).toBe(0);
  const archiveBytes = read(archive);
  const again = await run(["prune", path, "2", "--to-archive", "--dry-run"]);
  expect(again.code).toBe(0);
  expect(again.stdout).toBe("(no changes)\n");
  expect(read(archive)).toBe(archiveBytes);
});

test.skipIf(!archiveWrites)("a torn archive tail: 3, nothing written", async () => {
  const { path, archive } = await kept("v3");
  const torn = ARCHIVE_HEADER("x.md").join("\n") + "\n\n### #9 关闭正文（issuemd 外置，勿手改）\n";
  writeFileSync(archive, torn);
  const before = read(path);
  const result = await run(["prune", path, "2", "--to-archive", "--dry-run"]);
  expect(result.code).toBe(3);
  expect(read(path)).toBe(before);
  expect(read(archive)).toBe(torn);
});

test.skipIf(!archiveWrites)("plain prune on an id that only has a pointer: 2, frames are never pruned", async () => {
  const { path } = await kept("v3");
  expect((await migrate(path)).applied.code).toBe(0);
  const result = await run(["prune", path, "2", "--dry-run"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("#2's kept body is in x.archive.md; frames there are never pruned (v1)");
});

test("a stale full prune token refuses by snapshot, independently of the token format guard", async () => {
  const { path, archive } = await kept("v3");
  const args = ["prune", path, "2", ...(archiveWrites ? ["--to-archive"] : [])];
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const token = printedToken(preview.stderr);
  const changed = read(path) + "\n";
  writeFileSync(path, changed);
  const result = await run([...args, "--confirm", "--if-unchanged", token]);
  expect(result.code).toBe(4);
  expect(result.stderr).toContain("E130");
  expect(read(path)).toBe(changed);
  expect(() => readFileSync(archive)).toThrow();
});

test.skipIf(!archiveWrites)("prune --to-archive --json carries the same archive{} envelope as close", async () => {
  const { path } = await kept("v3");
  const preview = await run(["prune", path, "2", "--to-archive", "--dry-run"]);
  const applied = JSON.parse((await run(["prune", path, "2", "--to-archive", "--confirm", "--if-unchanged", snapshot(preview.stderr), "--json"])).stdout);
  expect(applied.ok).toBe(true);
  expect(applied.archive).toMatchObject({ file: "x.archive.md", kind: "body", key: "2", created: true });
});
