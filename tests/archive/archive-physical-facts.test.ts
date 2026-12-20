import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { realpathSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as archive from "../../src/archive-file.js";
import { __setTestHook } from "../../src/io.js";
import { canonical, pinnedDate, skipOnWin32, tempDir, writerInDirs } from "../kit.js";
import * as zhw from "../zh.js";

pinnedDate("2026-12-15");

const fixture = writerInDirs(tempDir("issuemd-archive-physical-facts-"));
const payload = ["Preserved criteria."];
const sha256 = createHash("sha256").update(payload[0]!).digest("hex");
const frame = zhw.serializeArchiveFrame({ kind: "criteria", key: "1", date: "2026-12-15", payload })
  .map((line) => line === "~~~" ? "~~~~~~" : line).join("\n") + "\n";

function source(contents: string) {
  const ledger = fixture(canonical);
  const path = ledger.replace(/x\.md$/u, "x.archive.md");
  const raw = zhw.ARCHIVE_HEADER("x.md").join("\n") + "\n\n" + contents;
  writeFileSync(path, raw);
  return { ledger, path, raw };
}

test("physical identity retains two copies while the compatibility manifest has one", () => {
  const { ledger } = source(frame + "\n" + frame);
  const result = archive.withArchivePhysicalFacts(ledger, ({ manifest, exact, prefix }) => ({
    manifestCount: manifest.frames.length,
    copies: exact("criteria", "1", sha256)?.count,
    prefixCounts: prefix("criteria", "1", sha256.slice(0, 16)).map(({ count }) => count),
  }));
  expect(result).toMatchObject({ value: { manifestCount: 1, copies: 2, prefixCounts: [2] } });
});

test("raw witness hashes separators and complete bytes as well as the payload", () => {
  const first = source(frame);
  const second = source(frame + "\n");
  for (const { ledger, raw, path } of [first, second]) {
    const result = archive.withArchivePhysicalFacts(ledger, ({ witness }) => witness, { witness: true });
    expect(result).toMatchObject({ value: {
      path: realpathSync(path), owner: "x.md", sha256: createHash("sha256").update(raw).digest("hex"),
    } });
  }
});

test.skipIf(skipOnWin32("POSIX replacement of an open archive file"))("a same-byte replacement cannot provide a planning witness", () => {
  const { ledger, raw, path } = source(frame);
  const replacement = `${path}.replacement`;
  writeFileSync(replacement, raw);
  const previous = __setTestHook((stage) => {
    if (stage === "archive-manifest-read") renameSync(replacement, path);
  });
  try {
    const result = archive.withArchivePhysicalFacts(ledger, ({ witness }) => witness, { witness: true });
    expect(result).toMatchObject({ problem: expect.stringContaining("changed") });
    expect("value" in result).toBe(false);
  } finally {
    __setTestHook(previous);
  }
});

test.skipIf(skipOnWin32("POSIX replacement of a directory symlink"))("a witness refuses when the requested archive directory changes", () => {
  const first = source(frame);
  const second = source(frame);
  const aliases = tempDir("issuemd-archive-directory-alias-");
  const alias = join(aliases, "current");
  const replacement = join(aliases, "replacement");
  symlinkSync(dirname(first.ledger), alias, "dir");
  symlinkSync(dirname(second.ledger), replacement, "dir");
  const previous = __setTestHook((stage) => {
    if (stage === "archive-manifest-read") renameSync(replacement, alias);
  });
  try {
    const result = archive.withArchivePhysicalFacts(join(alias, "x.md"), ({ witness }) => witness, { witness: true });
    expect(result).toMatchObject({ problem: expect.stringContaining("changed") });
  } finally {
    __setTestHook(previous);
  }
});

test("physical inventory loads the selected frame envelope verbatim", () => {
  const { ledger } = source(frame);
  const result = archive.withArchivePhysicalFacts(ledger, ({ exact, loadEnvelope }) => {
    const physical = exact("criteria", "1", sha256);
    return physical && loadEnvelope(physical.meta).toString("utf8");
  });
  expect(result).toMatchObject({ value: frame });
});
