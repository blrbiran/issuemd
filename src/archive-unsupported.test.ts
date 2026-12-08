import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { built } from "../tests/built.js";
import { archiveWrites, canonical, tempDir } from "../tests/kit.js";

// Round 70: what a platform without archive writes (Windows, spec §12) does.
// Every case runs the CLI with ISSUEMD_TEST_PLATFORM=win32, so these contracts
// hold on every OS; the tests gated on `archiveWrites` elsewhere are the ones
// whose contract needs an archive write and so cannot run there.

const root = tempDir("issuemd-archive-unsupported-");
let seq = 0;
const fresh = (text = canonical) => {
  const dir = join(root, `${++seq}`);
  mkdirSync(dir);
  const path = join(dir, "x.md");
  writeFileSync(path, text);
  return { path, archive: join(dir, "x.archive.md") };
};
const cli = (args: string[], platform?: "win32") => spawnSync(process.execPath, [built("bin/issuemd.js"), ...args], {
  encoding: "utf8",
  env: { ...process.env, ISSUEMD_TEST_PLATFORM: platform ?? "" },
});
const windows = (args: string[]) => cli(args, "win32");
const NOT_SUPPORTED = "archive file writes are not supported on this platform";
const ROUNDS = "**验收判据**：重启后保持上次宽度。\n\n**第一轮复核（2026-11-01）**：仍可复现。\n\n**第二轮复核（2026-11-02）**：已修复。\n";
const withRounds = canonical.replace("**验收判据**：重启后保持上次宽度。\n", ROUNDS);

test("a close that would back the body up refuses, names both ways out, and writes nothing", () => {
  const { path, archive } = fresh();
  for (const args of [["close", path, "2"], ["close", path, "2", "--dry-run"]]) {
    const result = windows(args);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(`it cannot be backed up: ${NOT_SUPPORTED}`);
    expect(result.stderr).toContain("--keep-body");
    expect(result.stderr).toContain("--drop-body");
  }
  expect(readFileSync(path, "utf8")).toBe(canonical);
  expect(existsSync(archive)).toBe(false);
});

test("--keep-body and --drop-body still close without an archive file", () => {
  for (const flag of ["--keep-body", "--drop-body"]) {
    const { path, archive } = fresh();
    const result = windows(["close", path, "2", flag]);
    expect(result.status).toBe(0);
    expect(readFileSync(path, "utf8")).toContain("| 2 | 已修 |");
    expect(existsSync(archive)).toBe(false);
  }
});

test("body --to-archive refuses with the platform reason and writes nothing", () => {
  const { path, archive } = fresh(withRounds);
  const result = windows(["body", path, "2", "--to-archive", "--keep-latest", "1", "--dry-run"]);
  expect(result.status).toBe(2);
  expect(result.stderr).toContain(NOT_SUPPORTED);
  expect(readFileSync(path, "utf8")).toBe(withRounds);
  expect(existsSync(archive)).toBe(false);
});

test("compact refuses with the platform reason and writes nothing", () => {
  const { path, archive } = fresh(withRounds);
  const result = windows(["compact", path, "--bodies", "keep-latest=1", "--dry-run"]);
  expect(result.status).toBe(2);
  expect(result.stderr).toContain(NOT_SUPPORTED);
  expect(readFileSync(path, "utf8")).toBe(withRounds);
  expect(existsSync(archive)).toBe(false);
});

test("check never advises an archive move it could not make", () => {
  const big = canonical.replace("**验收判据**：重启后保持上次宽度。\n",
    ROUNDS + Array.from({ length: 400 }, (_, i) => `第 ${i} 行复核记录 ${"x".repeat(60)}`).join("\n") + "\n");
  const { path } = fresh(big);
  const here = cli(["check", path]);
  const there = windows(["check", path]);
  expect(there.stdout).toContain("W201");
  expect(there.stdout).not.toContain("--to-archive");
  expect(there.stdout).toContain("--body-file REVIEWED.md --dry-run");
  // Same diagnostics otherwise: only the advice differs.
  expect(there.status).toBe(here.status);
});

test.skipIf(!archiveWrites)("an archive written elsewhere stays readable", () => {
  const { path } = fresh();
  expect(cli(["close", path, "2"]).status).toBe(0); // written where archive writes work
  const shown = windows(["show", path, "2", "--archived"]);
  expect(shown.status).toBe(0);
  expect(shown.stdout).toContain("**现象**：侧栏固定 240px，无法拖拽。");
  expect(windows(["check", path]).status).toBe(0);
  const reopened = windows(["reopen", path, "2", "--dry-run"]);
  expect(reopened.status).toBe(0);
});
