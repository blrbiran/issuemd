import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../../src/archive-file.js";
import { built } from "../built.js";
import { canonical, tempDir, archiveWrites } from "../kit.js";

const directory = tempDir("issuemd-check-advice-");

// The older round is what exceeds the body limits; it can actually be moved.
const oldRound = Array.from({ length: 1600 }, (_, i) => `old item ${i} ${"x".repeat(92)}`).join("\n");
const ledger = canonical.replace("\n### Issue 3:",
  `**复测记录（2026-11-01）** <!-- issuemd:seq 1 2026-12-05 -->\n${oldRound}\n\n` +
  "**复测记录（2026-11-02）** <!-- issuemd:seq 2 2026-12-05 -->\nRecent record.\n\n### Issue 3:");
const frame = serializeArchiveFrame({ kind: "body", key: "1000", date: "2026-12-05", payload: ["older closed issue"] });
const archive = [...ARCHIVE_HEADER("ledger.md"), "", ...frame, ""].join("\n");
const hook = join(directory, "archive-reads.cjs");
writeFileSync(join(directory, "ledger.md"), ledger);
writeFileSync(join(directory, "ledger.archive.md"), archive);
// Count the filesystem work without replacing it. The reservation proof still
// reads independently; the append-applicability probes must be metadata-only.
writeFileSync(hook, `const fs = require("node:fs");
let opens = 0, fullReads = 0;
const archiveDescriptors = new Set();
const open = fs.openSync, read = fs.readFileSync, close = fs.closeSync;
fs.openSync = function(path, ...args) {
  const fd = open.call(this, path, ...args);
  if (typeof path === "string" && path.endsWith(".archive.md")) {
    opens++;
    archiveDescriptors.add(fd);
  }
  return fd;
};
fs.readFileSync = function(path, ...args) {
  if (archiveDescriptors.has(path)) fullReads++;
  return read.call(this, path, ...args);
};
fs.closeSync = function(fd) { archiveDescriptors.delete(fd); return close.call(this, fd); };
require("node:module").syncBuiltinESMExports();
process.on("exit", () => process.stderr.write(JSON.stringify({opens, fullReads}) + "\\n"));
`);

function checkWithCounts(name: string) {
  return spawnSync(process.execPath,
    ["--require", hook, built("bin/issuemd.js"), "check", name],
    { cwd: directory, encoding: "utf8" });
}

// Round 69 (S69-3): the moved round stands alone, so movesFreeNothing proves
// the move frees no reserved id and the advice no longer reads the archive's
// reservations (4 opens -> 3). The append-applicability probes stay
// metadata-only: no full read either way.
test.skipIf(!archiveWrites)("check coalesces compaction and size probes; a standalone move needs no reservation read", () => {
  const result = checkWithCounts("ledger.md");
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("; move older rounds out with: issuemd body 'ledger.md' 2");
  expect(result.stdout).toContain("\ncompaction: 1 issue(s)");
  expect(result.stdout).toContain("\nsize: open bodies hold ");
  expect(JSON.parse(result.stderr)).toEqual({ opens: 3, fullReads: 0 });
  expect(readFileSync(join(directory, "ledger.md"), "utf8")).toBe(ledger);
  expect(readFileSync(join(directory, "ledger.archive.md"), "utf8")).toBe(archive);
});

test.skipIf(!archiveWrites)("check coalesces compaction and size probes but independently verifies W201 advice", () => {
  // The round-68 contract, now on a move the standalone proof cannot cover:
  // a link definition inside the moved round can change how the text around
  // it reads, so movesFreeNothing declines and the reservations are verified
  // independently by a full comparison.
  const linked = ledger.replace("old item 0 ", "[ref]: https://example.com/old\nold item 0 ");
  writeFileSync(join(directory, "linked.md"), linked);
  writeFileSync(join(directory, "linked.archive.md"), archive.replaceAll("ledger.md", "linked.md"));
  const result = checkWithCounts("linked.md");
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("; move older rounds out with: issuemd body 'linked.md' 2");
  expect(result.stdout).toContain("\ncompaction: 1 issue(s)");
  expect(result.stdout).toContain("\nsize: open bodies hold ");
  expect(readFileSync(join(directory, "linked.archive.md"), "utf8")).toBe(archive.replaceAll("ledger.md", "linked.md"));
  // The same counts as before round 69: the advice and the compaction report
  // each run the full comparison (the report's reads the archive in full).
  expect(JSON.parse(result.stderr)).toEqual({ opens: 5, fullReads: 1 });
  expect(readFileSync(join(directory, "linked.md"), "utf8")).toBe(linked);
});
