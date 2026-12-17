import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { run } from "../../src/cli.js";
import { shellQuote } from "../../src/cli-text.js";
import { archiveWrites, tempDir, writerInDirs } from "../kit.js";
import { built } from "../built.js";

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
  const closed = await json("close", file, id, "--keep-body");
  const finding = (await json("check", file)).diagnostics.warnings.find((w: any) => w.code === "W250");
  const commands = [closed.report, finding.message].map((text: string) => /issuemd prune .* --to-archive --dry-run/u.exec(text)?.[0]);
  expect(commands[0]).toBe(commands[1]);
  const command = commands[1];
  expect(command).toBe(`issuemd prune ${shellQuote(file)} ${id} --to-archive --dry-run`);
  const archive = file.replace(/\.md$/, ".archive.md");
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
