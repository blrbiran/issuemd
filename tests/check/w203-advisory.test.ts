import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { run } from "../../src/cli.js";
import { tempDir, writer } from "../kit.js";

// #160: W203 is advisory like W201/W250/W264 — deleting or renaming a section
// is a legal edit, and only a hand edit of the prose guide reference fixes it,
// so it must not keep `--strict` red forever.

const dir = tempDir("issuemd-w203-advisory-");
const template = readFileSync(new URL("../fixtures/legacy-template.md", import.meta.url), "utf8");
const fixture = writer(dir);

test("a W203 outside the controlled block warns but no longer fails --strict", async () => {
  const path = fixture(template.replace("## 怎么用\n", "## 怎么用\n\n约定：见 `## 复核记录` 一节。\n"));
  const check = await run(["check", path]);
  expect(check.stdout).toContain("W203");
  expect((await run(["check", path, "--strict"])).code).toBe(0);
});

test("a clean ledger still passes --strict", async () => {
  expect((await run(["check", fixture(template), "--strict"])).code).toBe(0);
});
