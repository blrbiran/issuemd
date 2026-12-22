import { expect, test } from "bun:test";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { indexPath } from "../../src/archive-index.js";
import { canonical, tempDir, archiveWrites, archiveIndexOn, indexSmallArchives } from "../kit.js";

indexSmallArchives();

/**
 * Round 60: a publishing write leaves `<archive>.idx` behind, a later
 * `show <archived id>` reads one frame through it, and every stale or absent
 * index falls back to the full scan with identical output.
 */
const dir = tempDir("issuemd-index-cli-");


/** A ledger with #2's body already archived, plus enough filler to matter. */
async function archived(name: string): Promise<{ file: string; archive: string }> {
  const file = join(dir, name);
  writeFileSync(file, canonical);
  const close = await run(["close", file, "2", "--criteria-from-body", "--json"]);
  expect(close.code).toBe(0);
  const archive = join(dir, name.replace(/\.md$/, ".archive.md"));
  expect(existsSync(archive)).toBe(true);
  return { file, archive };
}

function showBody(result: { code: number; stdout: string; stderr: string }): string {
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout).body.text as string;
}

test.skipIf(!archiveWrites)("a publishing close writes an index, and show reads the same bytes through it", async () => {
  const { file, archive } = await archived("indexed.md");
  // Under ISSUEMD_ARCHIVE_INDEX=off the close leaves no index; show is unchanged.
  expect(existsSync(indexPath(archive))).toBe(archiveIndexOn);
  const sparse = await run(["show", file, "2", "--json"]);
  // Same bytes the buffered read produced when the close was made.
  expect(showBody(sparse)).toContain("侧栏固定");
  expect(sparse.stderr).toContain("body read from");
});

test.skipIf(!archiveWrites)("a stale index (archive replaced at a new inode) still answers identically", async () => {
  const { file, archive } = await archived("stale.md");
  const before = await run(["show", file, "2", "--json"]);
  // Same bytes, new inode: the index identity must reject it.
  const copy = join(dir, "stale-replacement.md");
  writeFileSync(copy, readFileSync(archive, "utf8"));
  renameSync(copy, archive);
  const after = await run(["show", file, "2", "--json"]);
  expect(after).toEqual(before);
});

test.skipIf(!archiveWrites)("a corrupted index is ignored, not trusted", async () => {
  const { file, archive } = await archived("corrupt.md");
  const before = await run(["show", file, "2", "--json"]);
  writeFileSync(indexPath(archive), "{ this is not the index");
  const after = await run(["show", file, "2", "--json"]);
  expect(after).toEqual(before);
});

test.skipIf(!archiveWrites)("a ledger marker turns the index off: no file is written, output unchanged", async () => {
  const file = join(dir, "disabled.md");
  writeFileSync(file, canonical.replace("## 状态口径", "<!-- issuemd:config archive-index=off -->\n\n## 状态口径"));
  const close = await run(["close", file, "2", "--criteria-from-body", "--json"]);
  expect(close.code).toBe(0);
  const archive = join(dir, "disabled.archive.md");
  expect(existsSync(archive)).toBe(true);
  expect(existsSync(indexPath(archive))).toBe(false);
  expect(showBody(await run(["show", file, "2", "--json"]))).toContain("侧栏固定");
});

test.skipIf(!archiveWrites || !archiveIndexOn).each([
  ["fence", "~~~md\n<!-- issuemd:config archive-index=off -->\n~~~"],
  ["HTML", "<div>\n<!-- issuemd:config archive-index=off -->\n</div>"],
  ["continued comment", "<!-- outer\n<!-- issuemd:config archive-index=off -->"],
])("archive index stays enabled for a config example inside %s", async (kind, example) => {
  const file = join(dir, `hidden-${kind}.md`);
  writeFileSync(file, canonical.replace("## 状态口径", `${example}\n\n## 状态口径`));
  expect((await run(["close", file, "2", "--criteria-from-body", "--json"])).code).toBe(0);
  expect(existsSync(indexPath(file.replace(/\.md$/u, ".archive.md")))).toBe(true);
  expect(showBody(await run(["show", file, "2", "--json"]))).toContain("侧栏固定");
});

test("a read-only check never creates the index", async () => {
  const file = join(dir, "readonly.md");
  writeFileSync(file, canonical);
  expect((await run(["check", file, "--json"])).code).toBe(0);
  expect(existsSync(indexPath(join(dir, "readonly.archive.md")))).toBe(false);
});
// Needs the index on first to show the ledger marker turning it off.
test.skipIf(!archiveWrites || !archiveIndexOn)("the index marker is honoured wherever it sits, not only in a preamble prefix", async () => {
  const file = join(dir, "late-marker.md");
  writeFileSync(file, canonical);
  // Publish once with the index on, then move the marker past any prefix a
  // partial read could have covered.
  expect((await run(["close", file, "2", "--criteria-from-body", "--json"])).code).toBe(0);
  const archive = join(dir, "late-marker.archive.md");
  expect(existsSync(indexPath(archive))).toBe(true);
  rmSync(indexPath(archive));
  const filler = Array.from({ length: 400 }, (_, i) => `<!-- filler ${i} -->`).join("\n");
  const text = readFileSync(file, "utf8");
  writeFileSync(file, filler + "\n" + text.replace("## 附录", "<!-- issuemd:config archive-index=off -->\n\n## 附录"));
  expect((await run(["reopen", file, "2", "--json"])).code).toBe(0);
  expect((await run(["close", file, "2", "--criteria-from-body", "--json"])).code).toBe(0);
  expect(existsSync(indexPath(archive))).toBe(false);
});