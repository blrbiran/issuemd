/**
 * Round 11 §7 (#428, D4, review I7): `new` on an empty or missing file picks
 * the starter's language once every input is read — the criteria file and
 * manifest items too; a starter status word decides first.
 */
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { inputLanguage } from "../../src/start-ledger.js";
import { skipOnWin32, tempDir, WIN32 } from "../kit.js";

const starterOf = (path: string) => (readFileSync(path, "utf8").includes("## 怎么用") ? "zh" : "en");

test("a starter status decides; else any Han character in a title, status or criteria", () => {
  expect(inputLanguage([{ title: "English title", status: "未决" }])).toBe("zh");
  expect(inputLanguage([{ title: "中文标题", status: "Open" }])).toBe("en");
  expect(inputLanguage([{ title: "English", criteria: ["first", "中文判据"] }])).toBe("zh");
  expect(inputLanguage([{ title: "English", criteria: "plain" }])).toBe("en");
  expect(inputLanguage([{ title: "One" }, { title: "二" }])).toBe("zh");
});

test("--criteria-file and --criteria with the same text start the same ledger (#428)", async () => {
  const dir = tempDir("issuemd-new-language-");
  const file = join(dir, "zh.txt");
  writeFileSync(file, "中文判据\n");
  const fromFile = join(dir, "file.md");
  const inline = join(dir, "inline.md");
  const created = await run(["new", fromFile, "--title", "English title", "--criteria-file", file, "--create"]);
  expect(created.code, created.stderr).toBe(0);
  expect(created.stderr).toContain("the Chinese starter");
  expect((await run(["new", inline, "--title", "English title", "--criteria", "中文判据", "--create"])).code).toBe(0);
  expect(starterOf(fromFile)).toBe("zh");
  expect(readFileSync(fromFile, "utf8")).toBe(readFileSync(inline, "utf8"));
  const english = join(dir, "english.md");
  writeFileSync(file, "plain\n");
  expect((await run(["new", english, "--title", "English title", "--criteria-file", file, "--create"])).code).toBe(0);
  expect(starterOf(english)).toBe("en");
});

test("an English title with a Chinese starter status starts a Chinese ledger (review I7)", async () => {
  const dir = tempDir("issuemd-new-language-");
  const path = join(dir, "l.md");
  const created = await run(["new", path, "--title", "English title", "--status", "部分解决", "--create"]);
  expect(created.code, created.stderr).toBe(0);
  expect(starterOf(path)).toBe("zh");
});

test.skipIf(skipOnWin32(WIN32.manifest))("manifest items decide the starter's language too (D4)", async () => {
  const dir = tempDir("issuemd-new-language-");
  const path = join(dir, "l.md");
  writeFileSync(path, "");
  writeFileSync(join(dir, "m.json"), JSON.stringify({ version: 1, items: [{ title: "One" }, { title: "二", criteria: "能登录" }] }));
  const preview = await run(["new", path, "--from-manifest", join(dir, "m.json"), "--dry-run", "--json"]);
  expect(preview.code, preview.stderr).toBe(0);
  const applied = await run(["new", path, "--from-manifest", join(dir, "m.json"), "--if-plan", JSON.parse(preview.stdout).plan]);
  expect(applied.code, applied.stderr).toBe(0);
  expect(starterOf(path)).toBe("zh");
});
