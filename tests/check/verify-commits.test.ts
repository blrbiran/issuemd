import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { canonical, tempDir } from "../kit.js";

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
  const warnings = JSON.parse(result.stdout).warnings;
  expect(warnings.some(({ code, message }: { code: string; message: string }) => code === "W240" && message.includes("a1b2c3d"))).toBe(true);
  expect(warnings.some(({ code }: { code: string }) => code === "W263")).toBe(false);
});

