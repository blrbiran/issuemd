/**
 * Round 12 §1 (#430 and its family): text issuemd generates into an English
 * ledger, its companion or a preview of either is spelled in English — no
 * generator falls back to the Chinese vocabulary when a caller forgets it.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, tempDir } from "../kit.js";

const HAN = /[\u3400-\u9fff]/u;
const hanLines = (text: string) => text.split("\n").filter((line) => HAN.test(line));
const files = (path: string) => [path, path.replace(/\.md$/u, ".archive.md")].filter(existsSync).map((file) => readFileSync(file, "utf8")).join("\n");

async function ok(...argv: string[]) {
  const out = await run(argv);
  expect(out.code, `${argv.join(" ")}\n${out.stderr}`).toBe(0);
  return out;
}

async function englishLedger(name: string, criteria = "Reload shows the form") {
  const dir = tempDir("issuemd-english-generated-");
  const path = join(dir, name);
  await ok("new", path, "--title", "Login page is blank", "--criteria", criteria, "--create");
  return { dir, path };
}

test("rename of a closed issue whose body stays in the Appendix keeps the English heading suffix", async () => {
  const { path } = await englishLedger("rename.md");
  await ok("close", path, "1", "--keep-body");
  await ok("rename", path, "1", "Login page stays blank");
  expect(readFileSync(path, "utf8")).toContain("### #1 Login page stays blank (closed, body kept)");
  expect(hanLines(readFileSync(path, "utf8"))).toEqual([]);
});

test.skipIf(!archiveWrites)("close --dry-run names the archive frames as they will be written (#430)", async () => {
  const { dir, path } = await englishLedger("preview.md");
  const body = join(dir, "body.md");
  writeFileSync(body, "**Symptom**: the page is blank\n\n**Acceptance criteria**: Reload shows the form\n");
  await ok("body", path, "1", "--body-file", body);
  for (const argv of [["close", path, "1", "--dry-run"], ["close", path, "1", "--dry-run", "--json"]]) {
    const preview = await ok(...argv);
    expect(hanLines(preview.stdout + preview.stderr)).toEqual([]);
  }
  const shown = (await ok("close", path, "1", "--dry-run")).stdout;
  await ok("close", path, "1");
  const written = readFileSync(path.replace(/\.md$/u, ".archive.md"), "utf8").split("\n").filter((line) => line.startsWith("### #1 "));
  expect(written.length).toBeGreaterThan(0);
  for (const heading of written) expect(shown).toContain(heading);
});

test.skipIf(!archiveWrites)("archive --adopt rewrites an English companion's header in English", async () => {
  const { dir, path } = await englishLedger("old.md");
  const body = join(dir, "body.md");
  writeFileSync(body, "**Symptom**: x\n\n**Acceptance criteria**: Reload shows the form\n");
  await ok("body", path, "1", "--body-file", body);
  await ok("close", path, "1");
  const copy = join(dir, "copy.md");
  renameSync(path, copy);
  const preview = await ok("archive", copy, "--adopt", join(dir, "old.archive.md"), "--dry-run", "--json");
  await ok("archive", copy, "--adopt", join(dir, "old.archive.md"), "--if-plan", JSON.parse(preview.stdout).plan);
  expect(hanLines(files(copy))).toEqual([]);
});

let closedRecords: string | undefined;
beforeEach(() => { closedRecords = process.env.ISSUEMD_TEST_CLOSED_RECORDS; });
afterEach(() => { if (closedRecords === undefined) delete process.env.ISSUEMD_TEST_CLOSED_RECORDS; else process.env.ISSUEMD_TEST_CLOSED_RECORDS = closedRecords; });

test.skipIf(!archiveWrites)("compact --close-notes writes its pointer label in English", async () => {
  process.env.ISSUEMD_TEST_CLOSED_RECORDS = "off";
  const { path } = await englishLedger("notes.md");
  await ok("close", path, "1");
  for (const note of ["First look", "Second look", "Third look"]) await ok("close", path, "1", "--note", note);
  const preview = await ok("compact", path, "--close-notes", "keep-latest=1", "--dry-run");
  expect(hanLines(preview.stdout + preview.stderr)).toEqual([]);
  await ok("compact", path, "--close-notes", "keep-latest=1", "--if-plan", /--if-plan (v\d:[^\s)]+)/u.exec(preview.stderr)![1]!);
  expect(hanLines(files(path))).toEqual([]);
});
