import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "./cli.js";
import { ARCHIVE_HEADER, archiveHeaderLedger, archiveWritesSupported, serializeArchiveFrame } from "./archive-file.js";

// Round 36 T4: an archive file passed where a ledger belongs is refused with
// exit 2 naming the ledger (spec §1); stdin has no directory and no archive;
// Windows does not get archive writes (spec §12).

const dir = mkdtempSync(join(tmpdir(), "issuemd-archive-guards-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
const archiveText = [ARCHIVE_HEADER("issue-x.md"), serializeArchiveFrame({ kind: "body", key: "2", date: "2026-12-01", payload: ["", "正文"] })]
  .map((block) => block.join("\n")).join("\n\n") + "\n";
const archivePath = join(dir, "issue-x.archive.md");
writeFileSync(archivePath, archiveText);
writeFileSync(join(dir, "issue-x.md"), canonical);

test("archiveHeaderLedger reads the owner from the first two lines only", () => {
  expect(archiveHeaderLedger(archiveText)).toBe("issue-x.md");
  expect(archiveHeaderLedger("﻿" + archiveText.replaceAll("\n", "\r\n"))).toBe("issue-x.md");
  expect(archiveHeaderLedger(canonical)).toBeUndefined();
  expect(archiveHeaderLedger(`# notes\n\n${ARCHIVE_HEADER("issue-x.md").join("\n")}\n`)).toBeUndefined();
});

for (const argv of [
  ["list", archivePath],
  ["check", archivePath],
  ["show", archivePath, "2"],
  ["close", archivePath, "2", "--criteria-from-body"],
  ["new", archivePath, "--title", "x"],
]) {
  test(`${argv[0]} on the archive file exits 2 and names the ledger`, async () => {
    const result = await run(argv);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(`'${archivePath}' is the archive file of '${join(dir, "issue-x.md")}'; pass the ledger`);
    expect(readFileSync(archivePath, "utf8")).toBe(archiveText);
  });
}

test("check - reads stdin without any archive logic", () => {
  const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));
  const script = `import { run } from ${JSON.stringify(cli)}; const r = await run(["check", "-", "--json"]); process.stdout.write(JSON.stringify(r));`;
  const asLedger = spawnSync(process.execPath, ["-e", script], { input: canonical, encoding: "utf8", cwd: dir });
  const ledgerResult = JSON.parse(asLedger.stdout);
  expect(ledgerResult.code).toBe(0);
  const json = JSON.parse(ledgerResult.stdout);
  expect(json.size.archiveFile).toBeUndefined();
  expect(ledgerResult.stdout).not.toMatch(/W27[78]/);
  // An archive on stdin has no file name to name a ledger after: no refusal
  // from the archive guard (it fails as a ledger instead).
  const asArchive = spawnSync(process.execPath, ["-e", script], { input: archiveText, encoding: "utf8", cwd: dir });
  expect(JSON.parse(asArchive.stdout).stderr).not.toContain("is the archive file of");
});

test("archive writes are supported on Linux and macOS, not on Windows", () => {
  expect(archiveWritesSupported("linux")).toBe(true);
  expect(archiveWritesSupported("darwin")).toBe(true);
  expect(archiveWritesSupported("win32")).toBe(false);
  expect(archiveWritesSupported()).toBe(process.platform !== "win32");
});
