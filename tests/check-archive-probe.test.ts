import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ARCHIVE_HEADER, serializeArchiveFrame } from "../src/archive-file.js";
import { built } from "./built.js";

const directory = mkdtempSync(join(tmpdir(), "issuemd-check-advice-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

// The older round is what exceeds the body limits; it can actually be moved.
const oldRound = Array.from({ length: 1600 }, (_, i) => `old item ${i} ${"x".repeat(92)}`).join("\n");
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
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
  if (typeof path === "string" && path.endsWith("ledger.archive.md")) {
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

test("check coalesces compaction and size probes but independently verifies W201 advice", () => {
  const result = spawnSync(process.execPath,
    ["--require", hook, built("bin/issuemd.js"), "check", "ledger.md"],
    { cwd: directory, encoding: "utf8" });
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("; move older rounds out with: issuemd body 'ledger.md' 2");
  expect(result.stdout).toContain("\ncompaction: 1 issue(s)");
  expect(result.stdout).toContain("\nsize: open bodies hold ");
  expect(JSON.parse(result.stderr)).toEqual({ opens: 4, fullReads: 0 });
  expect(readFileSync(join(directory, "ledger.md"), "utf8")).toBe(ledger);
  expect(readFileSync(join(directory, "ledger.archive.md"), "utf8")).toBe(archive);
});
