import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./cli.js";

// #242: every preview prints one command that applies exactly that preview.
// `--json` carries it as `nextCommand`; the text preview ends with it.

const root = mkdtempSync(join(tmpdir(), "issuemd-next-command-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const canonical = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");
let sequence = 0;
/** Each ledger in its own directory: closes and compact write a sibling archive file. */
function fixture(text: string, name = "x.md"): string {
  const dir = join(root, `${++sequence}`);
  mkdirSync(dir);
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
}

/** Split a command line made of bare words and single-quoted words ('…'\''…'). */
function shellSplit(line: string): string[] {
  const words: string[] = [];
  let word: string | undefined;
  for (let index = 0; index < line.length; index++) {
    const char = line[index]!;
    if (char === " ") {
      if (word != null) words.push(word);
      word = undefined;
    } else if (char === "'") {
      const end = line.indexOf("'", index + 1);
      expect(end).toBeGreaterThan(index);
      word = (word ?? "") + line.slice(index + 1, end);
      index = end;
    } else if (char === "\\") {
      word = (word ?? "") + line[++index];
    } else {
      word = (word ?? "") + char;
    }
  }
  if (word != null) words.push(word);
  return words;
}

/** Preview with --dry-run (text and --json), then run the printed command. */
async function previewThenApply(argv: string[], expected: RegExp): Promise<string> {
  const path = argv[1]!;
  const text = await run([...argv, "--dry-run"]);
  expect(text.code).toBe(0);
  const json = JSON.parse((await run([...argv, "--dry-run", "--json"])).stdout);
  expect(json.ok).toBe(true);
  const next: string = json.nextCommand;
  expect(next).toMatch(/^issuemd /);
  expect(next).toMatch(expected);
  expect(next).not.toContain("--dry-run");
  expect(next).not.toContain("--json");
  // The text preview's last line is rendered from the same command.
  const lines = text.stderr.trimEnd().split("\n");
  expect(lines.at(-1)).toBe(`next: ${next}`);
  const before = readFileSync(path, "utf8");
  const [program, ...args] = shellSplit(next);
  expect(program).toBe("issuemd");
  const applied = await run(args);
  expect(applied.code).toBe(0);
  expect(readFileSync(path, "utf8")).not.toBe(before);
  return next;
}

test("prune --dry-run applies with --confirm --if-unchanged S", async () => {
  const path = fixture(canonical);
  expect((await run(["close", path, "2", "--status", "已修", "--criteria-from-body", "--keep-body"])).code).toBe(0);
  await previewThenApply(["prune", path, "2"], / --confirm --if-unchanged [0-9a-f]{16}$/);
});

test("close --note --dry-run applies with --if-plan", async () => {
  const path = fixture(canonical);
  const next = await previewThenApply(["close", path, "2", "--status", "已修", "--criteria-from-body", "--note", "复核：重启后宽度保持"],
    / --if-plan v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64}$/);
  expect(next).not.toContain("--if-unchanged");
});

test("close --note on a closed row applies with --if-plan", async () => {
  const path = fixture(canonical);
  expect((await run(["close", path, "2", "--status", "已修", "--criteria-from-body"])).code).toBe(0);
  await previewThenApply(["close", path, "2", "--note", "补充复核"], / --if-plan v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64}$/);
});

test("body --body-file --dry-run applies with --if-unchanged S-I", async () => {
  const path = fixture(canonical);
  const body = fixture("**现象**：甲。\n\n**验收判据**：乙。\n", "b.md");
  await previewThenApply(["body", path, "2", "--body-file", body], / --if-unchanged [0-9a-f]{16}-[0-9a-f]{16}$/);
});

test("sync --criteria-items --dry-run applies with --confirm --if-unchanged S", async () => {
  const path = fixture(canonical);
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "1. 甲；2. 乙", "--drop-body"])).code).toBe(0);
  await previewThenApply(["sync", path, "--criteria-items"], / --confirm --if-unchanged [0-9a-f]{16}$/);
});

test("compact --dry-run applies with --if-plan", async () => {
  const rounds = [
    "",
    "**第一轮复核（2026-11-01）**：仍可复现。",
    "",
    "**第二轮复核（2026-11-10）**：仍可复现，换了浏览器。",
  ];
  const criteria = "**验收判据**：重启后保持上次宽度。\n";
  const path = fixture(canonical.replace(criteria, criteria + rounds.join("\n") + "\n"));
  await previewThenApply(["compact", path, "--bodies", "keep-latest=1"], / --if-plan v2:\d{4}-\d{2}-\d{2}:[0-9a-f]{64}$/);
});

test("a path that needs quoting survives the round trip", async () => {
  const path = fixture(canonical, "it's a ledger.md");
  const next = await previewThenApply(["rename", path, "2", "新 标题"], / --if-unchanged [0-9a-f]{16}$/);
  expect(next).toContain("'新 标题'");
});

async function cliWithStdin(args: string[], input: string) {
  const child = Bun.spawn(["bun", "run", "bin/issuemd.ts", ...args], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  child.stdin.write(input);
  child.stdin.end();
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { code, stdout, stderr };
}

test("--body-file -: the command applies when the same bytes are piped again", async () => {
  const path = fixture(canonical);
  const body = "**现象**：甲。\n\n**验收判据**：乙。\n";
  const json = JSON.parse((await cliWithStdin(["body", path, "2", "--body-file", "-", "--dry-run", "--json"], body)).stdout);
  expect(json.nextCommand).toMatch(/ --body-file - --if-unchanged [0-9a-f]{16}-[0-9a-f]{16}$/);
  const before = readFileSync(path, "utf8");
  const applied = await cliWithStdin(shellSplit(json.nextCommand).slice(1), body);
  expect(applied.code).toBe(0);
  expect(readFileSync(path, "utf8")).not.toBe(before);
});
