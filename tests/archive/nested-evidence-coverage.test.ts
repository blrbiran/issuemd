import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveIndexOn, archiveWrites, canonical, printedToken, tempDir } from "../kit.js";
import { legacyNotesMoved } from "../legacy-archive.js";
import { withArchiveManifestOffsets } from "../../src/archive-file.js";
import { indexSource } from "../../src/archive-index-bridge.js";
import { writeArchiveIndex } from "../../src/archive-index.js";

// Dogfood #498: a closed issue's archived body can name evidence frames of its
// own. Every reader of the archive must notice when one is gone, whichever way
// it read the file: `check`'s scan, `find`'s scan, or `<archive>.idx`.

const root = tempDir("issuemd-nested-evidence-");
const ok = async (args: string[]) => {
  const result = await run(args);
  expect(result.code, result.stderr).toBe(0);
  return result;
};
type Warning = { code: string; id?: string; line: number; message: string };
const w278 = (json: string): Warning[] => JSON.parse(json).diagnostics.warnings.filter(({ code }: Warning) => code === "W278");

/** #2 closed with one round moved out of its body beforehand. */
async function closedWithRound(name: string, records = true) {
  const dir = join(root, name);
  mkdirSync(dir);
  const file = join(dir, "x.md");
  writeFileSync(file, canonical);
  for (const [day, text] of [["01", "old needle"], ["02", "newer needle"]]) {
    const round = join(dir, `${day}.txt`);
    writeFileSync(round, `**复核记录（2026-12-${day}）**：${text}\n`);
    await ok(["body", file, "2", "--append", "--body-file", round]);
  }
  const args = ["body", file, "2", "--to-archive", "--keep-latest", "1"];
  await ok([...args, "--if-unchanged", printedToken((await ok([...args, "--dry-run"])).stderr)]);
  if (!records) process.env.ISSUEMD_TEST_CLOSED_RECORDS = "off";
  try { await ok(["close", file, "2", "--status", "已修", "--criteria-from-body", "--note", "n1"]); }
  finally { if (!records) delete process.env.ISSUEMD_TEST_CLOSED_RECORDS; }
  return { file, archive: join(dir, "x.archive.md") };
}
const dropEvidence = (archive: string) => {
  const text = readFileSync(archive, "utf8");
  const start = text.search(/^### [^\n]+\n<!-- issuemd:archive:v1 kind=evidence /mu);
  const end = text.indexOf("<!-- issuemd:archive:end -->\n", start) + "<!-- issuemd:archive:end -->\n".length;
  writeFileSync(archive, text.slice(0, start) + text.slice(end).replace(/^\n/u, ""));
};

test.skipIf(!archiveWrites)("find reports the lost evidence of a closed body as check does, and keeps its hits (#498)", async () => {
  const { file, archive } = await closedWithRound("find");
  for (const pattern of ["old needle", "newer needle"]) {
    const whole = JSON.parse((await ok(["find", file, pattern, "--json"])).stdout);
    expect(whole.scope.complete).toBe(true);
    expect(whole.matches).toHaveLength(1);
    expect(w278(JSON.stringify(whole))).toEqual([]);
  }
  dropEvidence(archive);
  const checked = await run(["check", file, "--strict", "--json"]);
  expect(checked.code).toBe(3);
  const expected = w278(checked.stdout);
  expect(expected).toHaveLength(1);
  expect(expected[0]!.message).toContain("archived body names an evidence frame sha256");
  for (const [pattern, hits] of [["old needle", 0], ["newer needle", 1]] as const) {
    const json = (await ok(["find", file, pattern, "--json"])).stdout;
    const view = JSON.parse(json);
    expect(w278(json)).toEqual(expected);
    expect(view.scope).toMatchObject({ complete: false, archiveFilePartial: true, archiveFileSkipped: false, archiveFrames: 3 });
    expect(view.matches).toHaveLength(hits);
    const text = await ok(["find", file, pattern]);
    expect(text.stderr).toContain("archive search incomplete (W278");
    if (hits === 0) expect(text.stdout).toContain("partial archive search");
  }
});

test.skipIf(!archiveWrites)("the older appendix pointer to such a body is covered too", async () => {
  const { file, archive } = await closedWithRound("legacy", false);
  expect(readFileSync(file, "utf8")).toContain("<!-- issuemd:archived kind=body key=2 ");
  expect(JSON.parse((await ok(["find", file, "old needle", "--json"])).stdout).scope.complete).toBe(true);
  dropEvidence(archive);
  const expected = w278((await run(["check", file, "--json"])).stdout);
  expect(expected).toHaveLength(1);
  const json = (await ok(["find", file, "old needle", "--json"])).stdout;
  expect(JSON.parse(json).scope.complete).toBe(false);
  expect(w278(json)).toEqual(expected);
});

test.skipIf(!archiveWrites || !archiveIndexOn)("a read through the index reports what the full read does", async () => {
  const { file, archive } = await closedWithRound("index", false);
  legacyNotesMoved(file, "2");
  dropEvidence(archive);
  // The index a publish would leave beside this archive.
  const { read, offsets } = withArchiveManifestOffsets(file, (manifest) => manifest);
  if (!("value" in read)) throw new Error("no manifest");
  const { dev, ino, size, mtimeMs } = statSync(archive);
  expect(writeArchiveIndex(archive, indexSource(read.value, { name: "x.archive.md", dev, ino, size, mtimeMs }, offsets))).toBe(true);
  const indexed = (await ok(["show", file, "2", "--json"])).stdout;
  process.env.ISSUEMD_ARCHIVE_INDEX = "off";
  let full: string;
  try { full = (await ok(["show", file, "2", "--json"])).stdout; }
  finally { delete process.env.ISSUEMD_ARCHIVE_INDEX; }
  expect(w278(full)).toHaveLength(1);
  expect(indexed).toBe(full);
});
