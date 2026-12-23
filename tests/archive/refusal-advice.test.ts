import { expect, test } from "bun:test";
import { chmodSync, readFileSync } from "node:fs";
import { archiveAccessRefusal } from "../../src/archive-file.js";
import { run } from "../../src/cli.js";
import { archiveWrites, canonical, skipOnWin32, tempDir, WIN32, writer } from "../kit.js";

const fixture = writer(tempDir("issuemd-archive-advice-"));

test.skipIf(!archiveWrites || process.getuid?.() === 0 || skipOnWin32(WIN32.posixModes))("archive permission failure gives close alternatives only when closing", async () => {
  const anchor = "**验收判据**：重启后保持上次宽度。\n";
  const path = fixture(canonical.replace(anchor, `${anchor}\n**复核记录（2026-12-01）**：older\n\n**复核记录（2026-12-02）**：recent\n`));
  const add = fixture("**现象**：x\n\n**验收判据**：x\n");
  const filed = await run(["new", path, "--title", "seed-archive", "--body-file", add]);
  expect(filed.code).toBe(0);
  expect((await run(["close", path, filed.stdout.trim(), "--criteria-from-body"])).code).toBe(0);
  const archive = path.replace(/\.md$/, ".archive.md");
  const bytes = readFileSync(archive);
  const source = readFileSync(path);
  chmodSync(archive, 0o444);
  try {
    for (const argv of [["compact", path, "--bodies", "keep-latest=1"], ["body", path, "2", "--to-archive", "--keep-latest", "1"]]) {
      const result = await run([...argv, "--dry-run"]);
      expect(result.code).toBe(2);
      expect(result.stderr.match(/nothing written/g)?.length).toBe(1);
      expect(result.stderr).not.toMatch(/--keep-body|--drop-body/);
    }
    const check = await run(["check", path, "--json"]);
    // #491: this process's permissions are not the ledger's state; only the writes above report them.
    expect(JSON.parse(check.stdout).compaction.blocked).toBeUndefined();
    const close = await run(["close", path, "2", "--criteria-from-body", "--dry-run"]);
    expect(close.code).toBe(2);
    expect(close.stderr).toContain("Choose: --keep-body");
    expect(readFileSync(archive)).toEqual(bytes);
    expect(readFileSync(path)).toEqual(source);
  } finally {
    chmodSync(archive, 0o644);
  }
});

test("EPERM cannot establish that an archive is read-only", () => {
  const uncertain = archiveAccessRefusal("ledger.archive.md", 0o644, "EPERM");
  expect(uncertain).toMatchObject({ code: 2 });
  expect(uncertain.refusal).toContain("this process was denied the write probe");
  expect(uncertain.refusal).not.toContain("read-only");
  const confirmed = archiveAccessRefusal("ledger.archive.md", 0o444, "EACCES");
  expect(confirmed.refusal).toContain("read-only");
});
