import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// Round 36 T8 (spec §9): find also searches the archive file's frames, so a
// body backed up by close is still findable (#219).

const root = mkdtempSync(join(tmpdir(), "issuemd-round36-find-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let seq = 0;
const closed = async () => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, canonical);
  expect((await run(["close", path, "2"])).code).toBe(0);
  return { dir, path, archive: join(dir, "x.archive.md") };
};
const find = async (path: string, pattern: string) => JSON.parse((await run(["find", path, pattern, "--json"])).stdout);

test("a backed-up body is found in the archive file, with its line there", async () => {
  const { path, archive } = await closed();
  const result = await find(path, "侧栏固定");
  const hit = result.matches.find((match: { where: string }) => match.where === "archive-file");
  const archiveLines = readFileSync(archive, "utf8").split("\n");
  expect(hit).toMatchObject({ id: "2", kind: "body", file: "x.archive.md", where: "archive-file", column: 8 });
  expect(archiveLines[hit.line - 1]).toContain("侧栏固定");
  expect(result.scope).toMatchObject({ archiveFrames: 1, archiveFileSkipped: false, complete: true });
});

test("text output names the archive file and line", async () => {
  const { path } = await closed();
  const text = (await run(["find", path, "侧栏固定"])).stdout;
  expect(text).toMatch(/^x\.archive\.md:L\d+\t#2\tclosed\tarchive-file\t\*\*现象\*\*：侧栏固定/m);
});

test("hits in bodies and kept-body archives are unchanged and come first", async () => {
  const { path } = await closed();
  expect((await run(["close", path, "3", "--keep-body"])).code).toBe(0);
  const result = await find(path, "**现象**");
  const wheres = result.matches.map((match: { where: string }) => match.where);
  expect(wheres).toEqual(["body", "archive", "archive-file"]);
});

test("an archive file that cannot be read is skipped and makes the scope incomplete", async () => {
  const { path, archive } = await closed();
  rmSync(archive);
  mkdirSync(archive); // not a regular file
  const result = await find(path, "侧栏固定");
  expect(result.matches).toEqual([]);
  expect(result.scope).toMatchObject({ archiveFrames: 0, archiveFileSkipped: true, complete: false });
});

test("no archive file: scope counts zero frames and stays complete", async () => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, canonical);
  const result = await find(path, "侧栏固定");
  expect(result.scope).toMatchObject({ archiveFrames: 0, archiveFileSkipped: false, complete: true });
  expect(result.matches.map((match: { where: string }) => match.where)).toEqual(["body"]);
});
