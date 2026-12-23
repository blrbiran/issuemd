/**
 * Round 22: W201 limits from the ledger preamble, W201 measurement and
 * appendix scope, write receipts, errno diagnostics, unique-appendix rules
 * and auto-created appendix cleanup.
 */

import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { spawnSync } from "node:child_process";

import { run } from "../../src/cli.js";
import { built } from "../built.js";
import { tempDir, pinnedDate, skipOnWin32, WIN32 } from "../kit.js";
import { fileURLToPath } from "node:url";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

// Round 73: a pinned date lets the golden corpus replay these tests faithfully.
pinnedDate("2026-12-08");

const dir = tempDir("issuemd-round22-");
const fixture = fileURLToPath(new URL("../../fixtures/canonical-clean.md", import.meta.url));
let counter = 0;

/** Copy the canonical fixture, optionally inserting a preamble and a tail. */
function ledgerFrom(base: string, preamble = "", tail = ""): string {
  const src = readFileSync(base, "utf8");
  const at = src.search(/^## /m);
  const text = preamble ? `${src.slice(0, at)}${preamble}\n${src.slice(at)}` : src;
  const path = join(dir, `round22-${counter++}.md`);
  writeFileSync(path, text + tail);
  return path;
}

/** n lines of Chinese prose, comfortably over the default byte limit at ~400. */
const text = (path: string) => readFileSync(path, "utf8");

describe("W267: ledger limits marker", () => {

});
describe("limits verb", () => {

});

describe("W201 scope", () => {

});

describe("check size metrics", () => {

  test("json is valid for stdin", () => {
    const src = readFileSync(fixture, "utf8");
    const result = spawnSync("node", [built("bin/issuemd.js"), "check", "-", "--json"], { input: src, encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).size.lines).toBeGreaterThan(0);
  });
});

describe("write-time W201 hint", () => {

});

describe("write receipts", () => {

  test("the receipt snapshot chains into --if-unchanged", async () => {
    const path = ledgerFrom(fixture, "");
    const first = await run(["status", path, "2", "观察"]);
    const snapshot = /snapshot ([0-9a-f]{16})/.exec(first.stderr)![1];
    const second = await run(["priority", path, "2", "P3", "--if-unchanged", snapshot]);
    expect(second.code).toBe(0);
    expect(second.stderr).toContain("#2 priority P1 → P3");
  });

});

describe("write diagnostics", () => {

  test("a real read-only file still reports read-only with the chmod hint", async () => {
    const path = ledgerFrom(fixture, "");
    chmodSync(path, 0o444);
    try {
      const result = await run(["priority", path, "2", "P3"]);
      expect(result.code).toBe(2);
      // Round 74: Windows (under bun) refuses a read-only file at the rename,
      // as EPERM, rather than up front as read-only; nothing is written either way.
      if (process.platform === "win32") {
        expect(result.stderr).toContain("EPERM");
        expect(readdirSync(dirname(path)).filter((name) => /^\.issuemd-.*\.tmp$/.test(name))).toEqual([]);
      } else {
        expect(result.stderr).toContain("read-only");
        expect(result.stderr).toContain("chmod");
      }
    } finally {
      chmodSync(path, 0o644);
    }
  });

});


for (const variant of ["lf", "crlf-bom", "no-final-newline"]) {
  test(`reopen reclaims an empty generated appendix (${variant})`, async () => {
    const path = ledgerFrom(fixture);
    let before = text(path).replace(/\n## 附录[\s\S]*$/, "\n");
    if (variant === "crlf-bom") before = "\uFEFF" + before.replaceAll("\n", "\r\n");
    if (variant === "no-final-newline") before = before.trimEnd();
    writeFileSync(path, before);
    for (const id of ["2", "4"]) {
      expect((await run(["close", path, id, "--keep-body"])).code).toBe(0);
      expect(text(path)).toContain("<!-- issuemd:appendix:auto -->");
      expect((await run(["reopen", path, id, "--status", id === "4" ? "观察" : "未决"])).code).toBe(0);
      expect(text(path)).toBe(before);
    }
  });
}




test.skipIf(skipOnWin32(WIN32.posixModes))("a permission error creating the write lock names the directory and errno", async () => {
  const folder = join(dir, "readable-directory");
  mkdirSync(folder);
  const path = join(folder, "ledger.md");
  writeFileSync(path, readFileSync(fixture));
  chmodSync(folder, 0o555);
  try {
    const result = await run(["priority", path, "2", "P3"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("EACCES");
    expect(result.stderr).toContain("directory");
    expect(result.stderr).not.toContain("chmod u+w");
  } finally {
    chmodSync(folder, 0o755);
  }
});



test("adopt still identifies the committed snapshot if writing its report fails", async () => {
  const path = ledgerFrom(fixture);
  writeFileSync(path, text(path).replace("## 索引", "## 待处理"));
  const result = await run(["adopt", path, "--report", join(dir, "missing-dir", "report.txt")]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("cannot write --report");
  const checked = JSON.parse((await run(["check", path, "--json"])).stdout);
  expect(checked.diagnostics.errors).toEqual([]);
  expect(result.stderr).toContain(`wrote ${path} adopted ledger (snapshot ${checked.snapshot})`);
});
