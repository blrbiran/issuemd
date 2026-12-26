// A companion must be committed when the ledger is (round 34): `check` says so
// once, as a note (never a warning; exit code and --strict are unchanged).
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { tempDir } from "../kit.js";

const starter = readFileSync(new URL("../../TEMPLATE.md", import.meta.url), "utf8");
const root = tempDir("issuemd-companion-tracked-");
const git = (cwd: string, ...args: string[]) => spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" } });

function repository(name: string) {
  const repo = join(root, name);
  mkdirSync(repo, { recursive: true });
  expect(git(repo, "init", "-q").status).toBe(0);
  const file = join(repo, "ledger.md");
  writeFileSync(file, starter);
  return { repo, file };
}

test("no companion: check never runs git for it", async () => {
  const dir = join(root, "plain");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "ledger.md");
  writeFileSync(file, starter);
  const result = await run(["check", file, "--json"]);
  expect(JSON.parse(result.stdout).notes ?? []).toEqual([]);
});

const companion = "# ledger.md archive\n<!-- issuemd:archive-file:v1 ledger=ledger.md -->\n";
const companionNotes = async (file: string) => {
  const result = await run(["check", file, "--strict", "--json"]);
  expect(result.code).toBe(0);
  return ((JSON.parse(result.stdout).notes ?? []) as string[]).filter((note) => note.startsWith("ledger.archive.md is not in git"));
};
function repoWithCompanion(name: string, ...tracked: string[]) {
  const { repo, file } = repository(name);
  writeFileSync(join(repo, "ledger.archive.md"), companion);
  for (const path of tracked) expect(git(repo, "add", path).status).toBe(0);
  return { repo, file };
}

test("check notes a companion git does not know while the ledger is tracked, until it is added", async () => {
  const { repo, file } = repoWithCompanion("companion", "ledger.md");
  const notes = await companionNotes(file);
  expect(notes).toHaveLength(1);
  expect(notes[0]).toContain("git --literal-pathspecs add -- ");
  expect((await run(["check", file])).stdout).toContain("note: ledger.archive.md is not in git");
  expect(git(repo, "add", "ledger.archive.md").status).toBe(0);
  expect(await companionNotes(file)).toEqual([]);
});

test("no companion note when the ledger itself is untracked, the companion is ignored, or there is no repository", async () => {
  expect(await companionNotes(repoWithCompanion("both-new").file)).toEqual([]);
  const ignored = repoWithCompanion("ignored", "ledger.md");
  writeFileSync(join(ignored.repo, ".gitignore"), "*.archive.md\n");
  expect(await companionNotes(ignored.file)).toEqual([]);
  const dir = join(root, "no-repo");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "ledger.md"), starter);
  writeFileSync(join(dir, "ledger.archive.md"), companion);
  expect(await companionNotes(join(dir, "ledger.md"))).toEqual([]);
});
