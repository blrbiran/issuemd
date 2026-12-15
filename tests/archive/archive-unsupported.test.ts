import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { built } from "../built.js";
import { archiveWrites, canonical, tempDir } from "../kit.js";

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

test("default close previews and automatically keeps the actual body inline when archive writes are unsupported", () => {
  const { path, archive } = fresh();
  const args = ["close", path, "2", "--criteria-from-body"];
  const preview = windows([...args, "--dry-run", "--json"]);
  expect(preview.status).toBe(0);
  const view = JSON.parse(preview.stdout);
  expect(view.report).toContain("this platform cannot write the companion archive");
  expect(readFileSync(path, "utf8")).toBe(canonical);
  expect(windows([...args, "--if-unchanged", view.ifUnchanged]).status).toBe(0);
  expect(windows(args).status).toBe(0);
  expect(existsSync(archive)).toBe(false);
  expect(windows(["reopen", path, "2"]).status).toBe(0);
  expect(windows(["show", path, "2", "--body-only"]).stdout).toContain("**现象**：侧栏固定 240px，无法拖拽。");
});

test.skipIf(!archiveWrites)("a close preview cannot switch its backup policy during apply", () => {
  const { path, archive } = fresh();
  const args = ["close", path, "2", "--json"];
  const inline = JSON.parse(windows([...args, "--dry-run"]).stdout);
  const external = JSON.parse(cli([...args, "--dry-run"]).stdout);
  expect(inline.ok).toBe(true);
  expect(external.ok).toBe(true);
  expect(cli([...args, "--if-unchanged", inline.ifUnchanged]).status).toBe(4);
  expect(windows([...args, "--if-unchanged", external.ifUnchanged]).status).toBe(4);
  expect(windows([...args, "--if-unchanged", external.snapshot]).status).toBe(4);
  expect(cli([...args, "--if-unchanged", inline.snapshot]).status).toBe(4);
  expect(readFileSync(path, "utf8")).toBe(canonical);
  expect(existsSync(archive)).toBe(false);
});

test.skipIf(!archiveWrites)("editing an already closed row does not bind a backup policy it does not use", () => {
  const { path } = fresh();
  const args = ["close", path, "1", "--criteria", "已复核", "--json"];
  const preview = cli([...args, "--dry-run"]);
  expect(preview.status).toBe(0);
  expect(windows([...args, "--if-unchanged", JSON.parse(preview.stdout).ifUnchanged]).status).toBe(0);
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
