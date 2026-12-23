import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../../src/cli.js";
import { canonical, skipOnWin32, tempDir, WIN32 } from "../kit.js";

const dir = tempDir("issuemd-round18-");

test("verify-commits inside Git reports missing commits as W240, not W263", async () => {
  const repo = join(dir, "verify-git-repo");
  mkdirSync(repo);
  const initialized = spawnSync("git", ["init", repo], { encoding: "utf8" });
  expect(initialized.status).toBe(0);
  const file = join(repo, "ledger.md");
  writeFileSync(file, canonical);
  const result = await run(["check", file, "--verify-commits", "--json"]);
  expect(result.code).toBe(0);
  const warnings = JSON.parse(result.stdout).diagnostics.warnings;
  expect(warnings.some(({ code, message }: { code: string; message: string }) => code === "W240" && message.includes("a1b2c3d"))).toBe(true);
  expect(warnings.some(({ code }: { code: string }) => code === "W263")).toBe(false);
});

// Use a stand-in for Git's localized stderr, avoiding a system locale or a
// particular Git build as a test dependency. The CLI and its spawn are real.
test.skipIf(skipOnWin32(WIN32.binSh))("verify-commits distinguishes a non-repository from a Git failure in a localized environment", () => {
  const git = join(dir, "git");
  const file = join(dir, "ledger.md");
  const bin = fileURLToPath(new URL("../../bin/issuemd.ts", import.meta.url));
  writeFileSync(file, canonical);
  writeFileSync(git, `#!/bin/sh
if [ "$*" != "rev-parse --is-inside-work-tree" ]; then exit 1; fi
if [ "\${TEST_GIT_FAILURE:-}" = 1 ]; then
  printf '%s\\n' "fatal: not a git repository: '/invalid/.git'" >&2
elif [ "$LC_ALL" = C ]; then
  printf '%s\\n' 'fatal: not a git repository (or any of the parent directories): .git' >&2
else
  printf '%s\\n' '致命错误：不是 Git 仓库' >&2
fi
exit 128
`, { mode: 0o755 });
  const args = [bin, "check", file, "--verify-commits", "--json"];
  const env = { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, LC_ALL: "zh_CN.UTF-8", TEST_GIT_FAILURE: "0" };
  const nonRepo = spawnSync(process.execPath, args, { env, encoding: "utf8" });
  expect(nonRepo.status).toBe(0);
  expect(JSON.parse(nonRepo.stdout).diagnostics.warnings).toContainEqual(expect.objectContaining({ code: "W263" }));
  const failure = spawnSync(process.execPath, args, { env: { ...env, TEST_GIT_FAILURE: "1" }, encoding: "utf8" });
  expect(failure.status).toBe(2);
  expect(JSON.parse(failure.stdout)).toMatchObject({ ok: false, code: 2, error: expect.stringContaining("git rev-parse") });
});

