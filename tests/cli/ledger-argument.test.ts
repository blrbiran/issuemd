// One rule renders the ledger argument in every suggested command (dogfood
// #389 family, 2026-12-18): messages name the ledger with the LEDGER
// placeholder and run() replaces it with the caller's own path, quoted the
// way `next:` replays already quote it. Parse-level code stays path-free.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../../src/cli.js";
import { LEDGER, ledgerArgument, renderLedgerArgumentChunks } from "../../src/cli-text.js";
import { tempDir, writerInDirs } from "../kit.js";
import { built } from "../built.js";

const starter = readFileSync(new URL("../../TEMPLATE.md", import.meta.url), "utf8");
const root = fileURLToPath(new URL("../../src/", import.meta.url));
// A quote, an apostrophe and a space need quoting; Windows file names cannot hold `"`.
const fixture = writerInDirs(tempDir("issuemd-ledger-argument-"), process.platform === "win32" ? "owner's ledger.md" : "owner's \"ledger\".md", starter);

async function file(name: string, body: string, ledger = fixture()) {
  const input = join(dirname(ledger), `${name}.md`);
  writeFileSync(input, body);
  const made = await run(["new", ledger, "--title", name, "--body-file", input]);
  expect(made.code).toBe(0);
  return { ledger, id: made.stdout.trim(), input };
}

const SENTINEL = /[\uE000\uE001]/u;

test("ledgerArgument: one quoting rule for suggested commands", () => {
  expect(ledgerArgument("plain.md")).toBe("plain.md");
  expect(ledgerArgument("dir/a b.md")).toBe("'dir/a b.md'");
  expect(ledgerArgument("-dash.md")).toBe("./-dash.md");
  expect(ledgerArgument("-")).toBe("FILE");
  expect(ledgerArgument("bad\u0007name.md")).toBe("FILE");
  expect(ledgerArgument("it's.md")).toBe("'it'\\''s.md'");
});

test("source guard: runtime messages never spell a literal FILE in a suggested command", () => {
  // Persisted ledger text (pointer labels, the guide) is path-free on purpose
  // and the help text documents the grammar; everything else uses LEDGER.
  const allowed = new Set(["cli-help.ts", "api-types.ts", "compaction.ts:pointer", "close-notes.ts:label", "ledger-edit.ts:guide", "cli.ts:nofile", "adopt.ts:report"]);
  const offenders: string[] = [];
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : name.endsWith(".ts") && !name.endsWith(".test.ts") ? [path] : [];
  });
  for (const path of walk(root)) {
    const name = relative(root, path);
    if (allowed.has(name)) continue;
    readFileSync(path, "utf8").split("\n").forEach((line, index) => {
      if (/^\s*(\/\/|\*|\/\*)/u.test(line)) return;
      // Any spelling of a command before FILE (#395): issuemd VERB, a template
      // verb (${verb}), or a bare verb in prose ('show FILE ID', use read FILE).
      if (!/(?:issuemd [a-z-]+|\$\{[^}]+\}|\b(?:show|read|body|new|close|check|sync|criteria|prune|split|expunge|adopt))(?: --?[a-z-]+)* FILE\b/u.test(line)) return;
      if (name === "compaction.ts" && /已外移到归档文件/u.test(line) && allowed.has("compaction.ts:pointer")) return;
      if (name === "close-notes.ts" && /已外移到归档文件/u.test(line) && allowed.has("close-notes.ts:label")) return;
      if (name === "ledger-edit.ts" && /^\s*"\| /u.test(line) && allowed.has("ledger-edit.ts:guide")) return;
      if (name === "cli.ts" && /Try 'issuemd list FILE'/u.test(line) && allowed.has("cli.ts:nofile")) return;
      // adopt's decisions are also written to --report files: persisted, so path-free.
      if (name === "adopt.ts" && allowed.has("adopt.ts:report")) return;
      offenders.push(`${name}:${index + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  expect(offenders).toEqual([]);
});

test("a shared-row refusal names the caller's ledger, quoted", async () => {
  const { ledger, id } = await file("first", "**Acceptance criteria**: one\n");
  const second = await file("second", "**Acceptance criteria**: two\n", ledger);
  // Move #2 onto #1's row: one row, two ids.
  const text = readFileSync(second.ledger, "utf8");
  const merged = text.replace(/^\| 1 \| Open \| P2 \| first \|\n\| 2 \| Open \| P2 \| second \|$/mu, "| 1, 2 | Open | P2 | first |");
  expect(merged).not.toBe(text);
  writeFileSync(second.ledger, merged);
  const refused = await run(["priority", second.ledger, id, "P1"]);
  expect(refused.code).toBe(2);
  expect(refused.stderr).toContain(`issuemd split ${ledgerArgument(second.ledger)} ${id}`);
  expect(refused.stderr).not.toMatch(SENTINEL);
});

test("JSON output renders the argument inside the JSON string and stays parseable", async () => {
  const { ledger } = await file("blank", "**Acceptance criteria**: one\n");
  writeFileSync(ledger, readFileSync(ledger, "utf8").replace(/## 附录\n/u, "## 附录\n\nnote\n\n\n\n\nmore\n"));
  const text = await run(["check", ledger]);
  const blank = text.stdout.split("\n").find((line) => line.includes("--blank-lines"));
  expect(blank).toContain(`issuemd sync ${ledgerArgument(ledger)} --blank-lines --dry-run`);
  const json = await run(["check", ledger, "--json"]);
  expect(json.stdout).not.toMatch(SENTINEL);
  const parsed = JSON.parse(json.stdout);
  const message = parsed.diagnostics.warnings.find((w: { message: string }) => w.message.includes("--blank-lines")).message;
  expect(message).toContain(`issuemd sync ${ledgerArgument(ledger)} --blank-lines --dry-run`);
});

test("stdin keeps the FILE placeholder", async () => {
  const { ledger } = await file("stdin", "**Acceptance criteria**: one\n");
  writeFileSync(ledger, readFileSync(ledger, "utf8").replace(/## 附录\n/u, "## 附录\n\nnote\n\n\n\n\nmore\n"));
  const piped = Bun.spawnSync(["node", built("bin/issuemd.js"), "check", "-"], { stdin: readFileSync(ledger) });
  const out = piped.stdout.toString();
  expect(out).toContain("issuemd sync FILE --blank-lines --dry-run");
  expect(out).not.toMatch(SENTINEL);
});

test("LEDGER never escapes run(): it is a private-use placeholder", () => {
  expect(LEDGER).toMatch(SENTINEL);
});

test("English ledgers: append refusals name the actual criteria label and path", async () => {
  const { ledger, id } = await file("append", "**Problem**: p\n\n**Acceptance criteria**:\n\n1. one\n2. two\n");
  const input = join(dirname(ledger), "append-input.md");
  writeFileSync(input, "**补充：字段本身没问题。**\n\n- 证据一\n");
  const obscure = await run(["body", ledger, id, "--append", "--body-file", input, "--dry-run"]);
  expect(obscure.code).toBe(2);
  expect(obscure.stderr).toContain("--before 'Acceptance criteria'");
  expect(obscure.stderr).not.toContain("验收判据");
  writeFileSync(input, "**Acceptance criteria**: more\n");
  const criteria = await run(["body", ledger, id, "--append", "--body-file", input, "--dry-run"]);
  expect(criteria.code).toBe(2);
  expect(criteria.stderr).toContain(`issuemd criteria ${ledgerArgument(ledger)} ${id} --criteria-file -`);
  expect(criteria.stderr).not.toMatch(SENTINEL);
});

test("W261 without a nearby candidate names the path once and says the list rule once", async () => {
  const { ledger, id } = await file("bare", "**Problem**: nothing to verify yet\n");
  const checked = await run(["check", ledger]);
  const line = checked.stdout.split("\n").find((text) => text.includes(`#${id}: Open issue has no`))!;
  expect(line).toContain(`issuemd criteria ${ledgerArgument(ledger)} ${id} --criteria-file PATH --dry-run`);
  expect(line.split("Markdown list").length - 1).toBe(1);
});

test("streamed output renders a LEDGER split across chunk boundaries", () => {
  const text = `a issuemd split ${LEDGER} 1 b ${LEDGER}`;
  for (let cut = 0; cut <= text.length; cut++) {
    for (let second = cut; second <= text.length; second++) {
      const out = [...renderLedgerArgumentChunks([text.slice(0, cut), text.slice(cut, second), text.slice(second)], "x y.md", false)].join("");
      expect(out).toBe("a issuemd split 'x y.md' 1 b 'x y.md'");
    }
  }
});

test("find --json streams diagnostics with the ledger argument rendered (W275)", async () => {
  const { ledger, id } = await file("dup", "**Problem**: one\n\n**Problem**: two\n\n**Acceptance criteria**: x\n");
  const found = Bun.spawnSync(["node", built("bin/issuemd.js"), "find", ledger, "one", "--json"]);
  const out = found.stdout.toString();
  expect(out).not.toMatch(SENTINEL);
  expect(out).toContain(`issuemd body ${JSON.stringify(ledgerArgument(ledger)).slice(1, -1)} ${id} --relabel`);
});
