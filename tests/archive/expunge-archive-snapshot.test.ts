import { expect, test } from "bun:test";
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { run } from "../../src/cli.js";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../../src/archive-file.js";
import { __setTestHook } from "../../src/io.js";
import { canonical, pinnedDate, tempDir, writerInDirs } from "../kit.js";

pinnedDate("2026-12-15");
const fixture = writerInDirs(tempDir("issuemd-expunge-archive-snapshot-"));

function source() {
  const file = fixture(canonical);
  const archive = file.replace(/x\.md$/u, "x.archive.md");
  const target = file.replace(/x\.md$/u, "retired.md");
  const unrelated = serializeArchiveFrame({ kind: "criteria", key: "5", date: "2026-12-15", payload: Array.from({ length: 128 }, () => "a".repeat(8192)) });
  writeFileSync(archive, [...ARCHIVE_HEADER("x.md"), "", ...unrelated, ""].join("\n"));
  return { file, archive, target, args: ["expunge", file, "1", "--to", target, "--json"] };
}

test("expunge previews with one archive evidence scan even with a wide unrelated frame", async () => {
  const { args } = source();
  let scans = 0;
  const hook = __setTestHook((stage) => { if (stage === "archive-manifest-read") scans++; });
  try {
    const result = await run([...args, "--dry-run"]);
    expect(result.code, result.stderr || result.stdout).toBe(0);
    expect(scans).toBe(1);
  } finally {
    __setTestHook(hook);
  }
});

test("a reviewed export refuses a same-byte replacement of its source archive", async () => {
  const { args, file, archive } = source();
  const before = readFileSync(file);
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code, preview.stderr || preview.stdout).toBe(0);
  const replacement = `${archive}.replacement`;
  writeFileSync(replacement, readFileSync(archive));
  renameSync(replacement, archive);
  const result = await run([...args, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
  expect(result.code, result.stderr || result.stdout).toBe(4);
  expect(readFileSync(file)).toEqual(before);
});

test("archive whitespace outside frames still invalidates a reviewed export", async () => {
  const { args, file, archive, target } = source();
  const before = readFileSync(file);
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  appendFileSync(archive, "\n");
  const applied = await run([...args, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
  expect(applied.code).toBe(4);
  expect(readFileSync(file)).toEqual(before);
  expect(existsSync(target)).toBe(false);
});

test("an incomplete archive cannot witness export reference conservation", async () => {
  const { args, file, archive, target } = source();
  const before = readFileSync(file);
  const incomplete = serializeArchiveFrame({ kind: "body", key: "6", date: "2026-12-15", payload: ["Historical reference"] }).slice(0, -2);
  appendFileSync(archive, "\n" + incomplete.join("\n") + "\n");
  const result = await run([...args, "--dry-run"]);
  expect(result.code, result.stderr || result.stdout).toBe(3);
  expect(readFileSync(file)).toEqual(before);
  expect(existsSync(target)).toBe(false);
});

test("archive drift at the final ledger swap leaves the source and published output intact", async () => {
  const { args, file, archive, target } = source();
  const before = readFileSync(file);
  const preview = await run([...args, "--dry-run"]);
  expect(preview.code).toBe(0);
  const replacement = `${archive}.replacement`;
  writeFileSync(replacement, readFileSync(archive));
  const hook = __setTestHook((stage) => { if (stage === "expunge-final-target-entry") renameSync(replacement, archive); });
  try {
    const applied = await run([...args, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]);
    expect(applied.code, applied.stderr || applied.stdout).toBe(4);
    expect(readFileSync(file)).toEqual(before);
    expect(existsSync(target)).toBe(true);
  } finally {
    __setTestHook(hook);
  }
});
