import { expect, test } from "bun:test";
import { openSync, readFileSync, statSync, writeFileSync, closeSync, writeSync } from "node:fs";
import { basename, join } from "node:path";
import { readArchiveFor } from "../../src/archive-file.js";
import { archiveBodyResolver } from "../../src/archive-body.js";
import { indexPath } from "../../src/archive-index.js";
import { indexedCheckSource } from "../../src/archive-index-source.js";
import { noteFrameSource, type CheckFrameSource } from "../../src/archive-check-facts.js";
import { run } from "../../src/cli.js";
import { ledgerDocument } from "../../src/ledger-document.js";
import { issueReadDiagnostics } from "../../src/ledger-read-use-cases.js";
import { viewIssue } from "../../src/ledger-read.js";
import { canonical, tempDir, archiveWrites, archiveIndexOn, indexSmallArchives } from "../kit.js";
import { legacyCloseForm } from "../kit.js";
import { serializeArchiveFrame } from "../zh.js";

indexSmallArchives();

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

const dir = tempDir("issuemd-index-reads-");

/**
 * A ledger with #2's body archived, an archived close note, and ~800 KB of
 * padding body frames. The index can only stay sparse if the close-note
 * display and the read diagnostics both use it.
 */
async function fixture(name: string) {
  const file = join(dir, `${name}.md`);
  const archive = join(dir, `${name}.archive.md`);
  writeFileSync(file, canonical);
  expect((await run(["close", file, "2", "--criteria-from-body", "--note", "first", "--status", "已修", "--json"])).code).toBe(0);
  const padding = Array(200).fill("x".repeat(199));
  const fd = openSync(archive, "a");
  for (let i = 0; i < 20; i++) {
    padding[0] = String(i).padStart(199, "y");
    writeSync(fd, `\n${serializeArchiveFrame({ kind: "body", key: String(1000 + i), date: "2026-12-07", payload: [...padding] }).join("\n")}\n`);
  }
  closeSync(fd);
  expect((await run(["close", file, "2", "--note", "second", "--supersedes", "2.1", "--json"])).code).toBe(0);
  const sourceBefore = readFileSync(file), archiveBefore = readFileSync(archive);
  const preview = JSON.parse((await run(["close", file, "2", "--notes-to-archive", "--keep-latest", "1", "--dry-run", "--json"])).stdout);
  expect(preview.ifUnchanged).toBeDefined();
  expect(readFileSync(file)).toEqual(sourceBefore);
  expect(readFileSync(archive)).toEqual(archiveBefore);
  if (name === "sparse") {
    const oldPolicy = process.env.ISSUEMD_TEST_PLATFORM;
    try {
      process.env.ISSUEMD_TEST_PLATFORM = "win32";
      const refused = await run(["close", file, "2", "--notes-to-archive", "--keep-latest", "1", "--dry-run"]);
      expect(refused.code).toBe(2);
      expect(refused.stderr).toContain("not supported on this platform");
      expect(readFileSync(file)).toEqual(sourceBefore);
      expect(readFileSync(archive)).toEqual(archiveBefore);
    } finally {
      if (oldPolicy === undefined) delete process.env.ISSUEMD_TEST_PLATFORM;
      else process.env.ISSUEMD_TEST_PLATFORM = oldPolicy;
    }
  }
  expect((await run(["close", file, "2", "--notes-to-archive", "--keep-latest", "1", "--if-unchanged", preview.ifUnchanged, "--json"])).code).toBe(0);
  expect(statSync(archive).size).toBeGreaterThan(500_000);
  return { file, archive };
}

/** The same result through the index source and through the buffered read. */
function both(file: string, archive: string) {
  const doc = ledgerDocument(readFileSync(file));
  const source = indexedCheckSource(archive, basename(file));
  expect(source).toBeDefined();
  let loads = 0;
  const counted: CheckFrameSource = {
    ...source!,
    load(frame) {
      loads++;
      return source!.load(frame);
    },
  };
  const sparse = issueReadDiagnostics(doc, file, () => readArchiveFor(file), "2", undefined, () => counted);
  const dense = issueReadDiagnostics(doc, file, () => readArchiveFor(file), "2");
  const sparseView = viewIssue(doc.parsed(), "2", archiveBodyResolver(doc.parsed(), () => readArchiveFor(file), undefined, () => noteFrameSource(counted)), doc.index());
  const denseView = viewIssue(doc.parsed(), "2", archiveBodyResolver(doc.parsed(), () => readArchiveFor(file)), doc.index());
  return { sparse, dense, sparseView, denseView, loads };
}

// Both tests read through the index, which ISSUEMD_ARCHIVE_INDEX=off never writes.
test.skipIf(!archiveWrites || !archiveIndexOn)("read diagnostics and the close-note view load a handful of frames, not the archive", async () => {
  const { file, archive } = await fixture("sparse");
  const { sparse, dense, sparseView, denseView, loads } = both(file, archive);
  expect(sparse.errors).toEqual(dense.errors);
  expect(sparse.warnings).toEqual(dense.warnings);
  expect(sparseView).toEqual(denseView);
  // 21 body frames are never loaded; only the pointed body and note frames are.
  expect(loads).toBeLessThan(12);
});

test.skipIf(!archiveWrites || !archiveIndexOn)("a corrupt index falls back to the buffered read with the same result", async () => {
  const { file, archive } = await fixture("corrupt");
  const before = both(file, archive);
  writeFileSync(indexPath(archive), "{ not json");
  expect(indexedCheckSource(archive, basename(file))).toBeUndefined();
  const doc = ledgerDocument(readFileSync(file));
  const after = issueReadDiagnostics(doc, file, () => readArchiveFor(file), "2");
  expect(after).toEqual(before.dense);
});
