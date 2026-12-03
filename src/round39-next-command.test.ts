import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  // Flags go before a `--`, where they are still options.
  const end = argv.includes("--") ? argv.indexOf("--") : argv.length;
  const withFlags = (...flags: string[]) => [...argv.slice(0, end), ...flags, ...argv.slice(end)];
  const text = await run(withFlags("--dry-run"));
  expect(text.code).toBe(0);
  const json = JSON.parse((await run(withFlags("--dry-run", "--json"))).stdout);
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

test("prune --dry-run applies with --confirm --if-unchanged S-I", async () => {
  const path = fixture(canonical);
  expect((await run(["close", path, "2", "--status", "已修", "--criteria-from-body", "--keep-body"])).code).toBe(0);
  await previewThenApply(["prune", path, "2"], / --confirm --if-unchanged [0-9a-f]{16}-[0-9a-f]{32}$/);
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
  await previewThenApply(["body", path, "2", "--body-file", body], / --if-unchanged [0-9a-f]{16}-[0-9a-f]{32}$/);
});

test("sync --criteria-items --dry-run applies with --confirm --if-unchanged S-I", async () => {
  const path = fixture(canonical);
  expect((await run(["close", path, "2", "--status", "已修", "--criteria", "1. 甲；2. 乙", "--drop-body"])).code).toBe(0);
  await previewThenApply(["sync", path, "--criteria-items"], / --confirm --if-unchanged [0-9a-f]{16}-[0-9a-f]{32}$/);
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
  await previewThenApply(["compact", path, "--bodies", "keep-latest=1"], / --if-plan v3:\d{4}-\d{2}-\d{2}:[A-Za-z0-9_-]+:[0-9a-f]{64}$/);
});

test("a path that needs quoting survives the round trip", async () => {
  const path = fixture(canonical, "it's a ledger.md");
  const next = await previewThenApply(["rename", path, "2", "新 标题"], / --if-unchanged [0-9a-f]{16}-[0-9a-f]{32}$/);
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
  expect(json.nextCommand).toMatch(/ --body-file - --if-unchanged [0-9a-f]{16}-[0-9a-f]{32}$/);
  const before = readFileSync(path, "utf8");
  const applied = await cliWithStdin(shellSplit(json.nextCommand).slice(1), body);
  expect(applied.code).toBe(0);
  expect(readFileSync(path, "utf8")).not.toBe(before);
});

test("a preview with `--` gets the gate before `--`", async () => {
  const path = fixture(canonical);
  const next = await previewThenApply(["rename", path, "2", "--", "-新标题"], / --if-unchanged [0-9a-f]{16}-[0-9a-f]{32} -- '-新标题'$/);
  expect(next).toContain(" -- ");
  expect(JSON.parse((await run(["show", path, "2", "--json"])).stdout).summary).toBe("-新标题");
});

test("--body-file=- also gets the stdin note", async () => {
  const path = fixture(canonical);
  const dry = await cliWithStdin(["body", path, "2", "--body-file=-", "--dry-run"], "**现象**：甲。\n\n**验收判据**：乙。\n");
  expect(dry.code).toBe(0);
  const lines = dry.stderr.trimEnd().split("\n");
  expect(lines.at(-2)).toBe("note: the command reads stdin again; pipe the same bytes");
  expect(lines.at(-1)).toMatch(/^next: issuemd body .* --body-file=- --if-unchanged [0-9a-f]{16}-[0-9a-f]{32}$/);
});

test("a no-change preview prints its full token and omits the next command", async () => {
  const path = fixture(canonical);
  const text = await run(["reopen", path, "2", "--dry-run"]);
  expect(text.code).toBe(0);
  expect(text.stdout).toBe("(no changes)\n");
  expect(text.stderr).not.toContain("next: ");
  const json = JSON.parse((await run(["reopen", path, "2", "--dry-run", "--json"])).stdout);
  expect(json.dryRun).toBe(true);
  expect(json.nextCommand).toBeUndefined();
  expect(json.ifUnchanged).toMatch(/^[0-9a-f]{16}-[0-9a-f]{32}$/);
  expect(text.stderr).toContain(`snapshot: ${json.ifUnchanged} (no changes to apply)\n`);
});

/** A shim `issuemd` on PATH, so a real shell can run the printed command. */
const shimDir = join(root, "bin");
mkdirSync(shimDir);
const repo = new URL("..", import.meta.url).pathname;
writeFileSync(join(shimDir, "issuemd"), `#!/bin/sh\nexec bun run '${repo}bin/issuemd.ts' "$@"\n`);
chmodSync(join(shimDir, "issuemd"), 0o755);
const shells = ["/bin/sh", Bun.which("zsh"), Bun.which("bash")].filter((shell): shell is string => shell != null);

for (const shell of shells) {
  test(`the printed command round-trips through ${shell}`, async () => {
    for (const title of ["=ls", "~ *?[x] {a,b} !$ #h 'q' $HOME `id`", "a=b", "-x"]) {
      const path = fixture(canonical, "~it's =a ledger.md");
      const json = JSON.parse((await run(["rename", path, "2", "--dry-run", "--json", "--", title])).stdout);
      const child = Bun.spawn([shell, "-c", json.nextCommand], {
        stdout: "pipe", stderr: "pipe", env: { ...process.env, PATH: `${shimDir}:${process.env.PATH}` },
      });
      const [stderr, code] = await Promise.all([new Response(child.stderr).text(), child.exited]);
      expect({ title, code, stderr: code === 0 ? "" : stderr }).toEqual({ title, code: 0, stderr: "" });
      expect(JSON.parse((await run(["show", path, "2", "--json"])).stdout).summary).toBe(title);
    }
  });
}
