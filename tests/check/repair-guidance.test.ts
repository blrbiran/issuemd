import { expect, test } from "bun:test";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { ARCHIVE_HEADER } from "../../src/archive-file.js";
import { basename, dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { run } from "../../src/cli.js";
import { shellQuote } from "../../src/cli-text.js";
import { archiveWrites, tempDir, writerInDirs } from "../kit.js";
import { built } from "../built.js";
import { legacyCloseForm } from "../kit.js";

// These tests exercise the legacy appendix form that unmigrated ledgers keep (#385).
legacyCloseForm();

const starter = readFileSync(new URL("../../TEMPLATE.md", import.meta.url), "utf8");
const fixture = writerInDirs(tempDir("issuemd-repair-guidance-"), "owner's ledger.md", starter);
async function json(...argv: string[]) {
  const runResult = await run([...argv, "--json"]);
  return { rc: runResult.code, ...JSON.parse(runResult.stdout) };
}
async function fileIssue(file: string, name: string, content: string) {
  const body = join(dirname(file), `${name}.md`);
  writeFileSync(body, content);
  const made = await json("new", file, "--title", name, "--body-file", body);
  expect(made.rc).toBe(0);
  return made.id as string;
}

test.skipIf(!archiveWrites)("W250 recommends an executable preservation preview for a kept body with archive dependencies", async () => {
  const file = fixture();
  const id = await fileIssue(file, "with-evidence", "**Acceptance criteria**: done\n\n**Proof**: hold this\n");
  const move = ["body", file, id, "--to-archive", "--block", "Proof"];
  const reviewed = await json(...move, "--dry-run");
  expect((await json(...move, "--if-plan", reviewed.plan)).rc).toBe(0);
  const archive = file.replace(/\.md$/, ".archive.md");
  const absent = join(dirname(file), "held.md");
  renameSync(archive, absent);
  const unclosed = readFileSync(file);
  const preview = await json("close", file, id, "--keep-body", "--dry-run");
  expect(preview.rc).toBe(0);
  expect(preview.report).not.toContain("issuemd prune");
  expect(preview.warnings.find((warning: any) => warning.code === "W250").message).not.toContain("issuemd prune");
  expect(readFileSync(file)).toEqual(unclosed);
  renameSync(absent, archive);
  const closed = await json("close", file, id, "--keep-body");
  const finding = (await json("check", file)).diagnostics.warnings.find((w: any) => w.code === "W250");
  expect(closed.report).toContain("in 附录");
  expect(closed.report).not.toContain("issuemd prune");
  expect(closed.warnings?.filter((warning: any) => warning.code === "W250" || warning.code === "W272").map((warning: any) => warning.message).join("\n") ?? "").not.toContain("issuemd prune");
  const command = /issuemd prune .* --to-archive --dry-run/u.exec(finding.message)?.[0];
  expect(command).toBe(`issuemd prune ${shellQuote(file)} ${id} --to-archive --dry-run`);
  const before = [readFileSync(file), readFileSync(archive)];
  expect(await json("prune", file, id, "--dry-run")).toMatchObject({ rc: 2, error: expect.stringContaining(command!) });
  const actual = spawnSync("/bin/sh", ["-c", command!.replace(/^issuemd /, `node ${shellQuote(built("bin/issuemd.js"))} `)], { encoding: "utf8" });
  expect(actual.status).toBe(0);
  expect([readFileSync(file), readFileSync(archive)]).toEqual(before);
  const windows = spawnSync(process.execPath, [built("bin/issuemd.js"), "check", file, "--json"], { encoding: "utf8", env: { ...process.env, ISSUEMD_TEST_PLATFORM: "win32" } });
  const noArchive = JSON.parse(windows.stdout).warnings.find((w: any) => w.code === "W250");
  expect(noArchive.message).toContain("cannot write archive files");
  expect(noArchive.message).not.toContain("--to-archive --dry-run");
});

test.skipIf(!archiveWrites)("kept bodies never offer a move through a known missing or incomplete companion, and intake refuses it", async () => {
  const file = fixture();
  const id = await fileIssue(file, "reserved", "**Acceptance criteria**: done\n\n**Proof**: 见本台账 #2。\n");
  const move = ["body", file, id, "--to-archive", "--block", "Proof"];
  const preview = await json(...move, "--dry-run");
  expect((await json(...move, "--if-plan", preview.plan)).rc).toBe(0);
  expect((await json("close", file, id, "--keep-body")).rc).toBe(0);
  const original = readFileSync(file);
  const archive = file.replace(/\.md$/, ".archive.md");
  const manifest = join(dirname(file), "intake.json");
  writeFileSync(manifest, JSON.stringify({ version: 1, items: [{ title: "next issue" }] }));
  const intake = ["new", file, "--from-manifest", manifest, "--dry-run"];
  expect(await json(...intake)).toMatchObject({ rc: 0, ids: ["3"] });
  renameSync(archive, join(dirname(file), "held.md"));
  for (const missing of [true, false]) {
    if (!missing) writeFileSync(archive, ARCHIVE_HEADER(basename(file)).join("\n") + "\n");
    const checked = await json("check", file);
    expect(checked.diagnostics.warnings.some((w: any) => w.code === "W278")).toBe(true);
    const kept = checked.diagnostics.warnings.find((w: any) => w.code === "W250");
    expect(kept.message).toContain("companion problem");
    expect(kept.message).not.toContain("--to-archive --dry-run");
    expect(await json(...intake)).toMatchObject({ rc: 3, error: expect.stringContaining("companion") });
    expect(readFileSync(file)).toEqual(original);
  }
});

test("criteria diagnostics and reviewed alias repair use the same canonical spelling", async () => {
  const file = fixture();
  const alias = await fileIssue(file, "alias", "**验收标准**\n\n1. actual criterion\n");
  const continuation = await fileIssue(file, "continuation", "**Acceptance criteria**:\n\n1. first\n\n**Review**:\n\n2. second\n");
  const omission = await fileIssue(file, "omission", "**Acceptance criteria**:\n\n- first\n\nExplanation.\n\n1. another list\n");
  const opposite = await fileIssue(file, "opposite", "**验收判据**：\n\n1. first\n\n**Review**:\n\n2. second\n");
  const repeated = await fileIssue(file, "repeated", "**Acceptance criteria**:\n\n1. first\n\n**Acceptance criteria**:\n\n1. second\n");
  const { diagnostics } = await json("check", file);
  for (const [id, code, label] of [[alias, "W261", "Acceptance criteria"], [continuation, "W281", "Acceptance criteria"],
    [omission, "W290", "Acceptance criteria"], [opposite, "W281", "验收判据"]]) {
    const message = diagnostics.warnings.find((w: any) => w.id === id && w.code === code).message;
    expect(message).toContain(label!);
    if (label === "Acceptance criteria") expect(message).not.toContain("验收判据");
  }
  const refused = await json("close", file, alias, "--dry-run");
  expect(refused.error).toContain("rename **验收标准** to **Acceptance criteria**");
  const sync = ["sync", file, "--criteria-labels", "--ids", alias];
  const preview = await json(...sync, "--dry-run");
  expect(preview.rc).toBe(0);
  expect(preview.diff).toContain("+**Acceptance criteria**");
  expect((await json(...sync, "--if-unchanged", preview.ifUnchanged)).rc).toBe(0);
  expect((await json("show", file, alias)).criteriaItems).toEqual(["actual criterion"]);
  const merge = await json("sync", file, "--merge-nearby", "--ids", repeated, "--dry-run");
  expect(merge.report).toContain("merged **Acceptance criteria**");
  const replacement = join(dirname(file), "replacement.md");
  writeFileSync(replacement, "Only the issue description.\n");
  const wipe = await json("body", file, alias, "--body-file", replacement, "--drop-criteria", "--dry-run");
  expect(wipe.rc).toBe(0);
  expect(wipe.diff).toMatch(/^\+\*\*Acceptance criteria\*\*$/m);
  expect(wipe.diff).not.toContain("+**验收判据**");
});

test("W285 describes the actual canonical label and reads both historical blocks without deleting them", async () => {
  const file = fixture();
  const id = await fileIssue(file, "historical-mismatch", "**Acceptance criteria**: current\n\n**关闭时判据**：earlier\n\n**关闭时判据**：last\n");
  const empty = await fileIssue(file, "empty-criteria", "Description only.\n");
  const before = readFileSync(file);
  const { diagnostics } = await json("check", file);
  const finding = diagnostics.warnings.find((item: any) => item.code === "W285");
  const refused = await json("close", file, id, "--dry-run");
  expect(refused.rc).toBe(2);
  for (const message of [finding.message, refused.error]) {
    expect(message).toContain("**关闭时判据** differs from **Acceptance criteria**");
    expect(message).not.toContain("验收判据");
    expect(message).not.toContain("--drop-block");
    const command = /issuemd show .* --body-only/u.exec(message)?.[0];
    expect(command).toBe(`issuemd show ${shellQuote(file)} ${id} --body-only`);
    if (process.platform !== "win32") {
      const actual = spawnSync("/bin/sh", ["-c", command!.replace(/^issuemd /u, `node ${shellQuote(built("bin/issuemd.js"))} `)], { encoding: "utf8" });
      expect(actual.status).toBe(0);
      expect(actual.stdout).toContain("**关闭时判据**：earlier\n\n**关闭时判据**：last");
    }
  }
  const skeleton = diagnostics.warnings.find((item: any) => item.code === "W261" && item.id === empty);
  expect(skeleton.message).toContain(`issuemd criteria ${shellQuote(file)} ${empty} --criteria-file PATH --dry-run`);
  expect(readFileSync(file)).toEqual(before);
});

test("W285 does not mistake an empty mixed-language block for current criteria", async () => {
  const clean = fixture();
  const id = await fileIssue(clean, "mixed", "**Acceptance criteria**: current\n\n**关闭时判据**：historical\n");
  const file = fixture(readFileSync(clean, "utf8").replace("**Acceptance criteria**: current", "**验收判据**：\n\n**Acceptance criteria**: current"));
  const before = readFileSync(file);
  const checked = await json("check", file);
  const warning = checked.diagnostics.warnings.find((item: any) => item.code === "W285");
  expect(warning.message).toContain("differs from the current criteria");
  expect(warning.message).toContain("reconcile");
  expect(warning.message).not.toContain("issuemd criteria");
  const refused = await json("close", file, id, "--dry-run");
  expect(refused.rc).toBe(2);
  expect(refused.error).toContain("mixed acceptance-criteria labels");
  expect(readFileSync(file)).toEqual(before);
});
