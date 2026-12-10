import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { COMMANDS } from "../../src/cli-help.js";

/**
 * #296: the shipped skill docs may only name verbs and flags the CLI has.
 * The command table (`COMMANDS`, the parser's own source of truth) decides;
 * a doc that teaches `issuemd foo --bar` the CLI would refuse is a bug in the
 * doc. Code spans and fenced blocks are scanned; prose is not.
 */
const SKILL = resolve(import.meta.dir, "../../skills/issuemd");
const DOCS = [
  join(SKILL, "SKILL.md"),
  ...readdirSync(join(SKILL, "references")).filter((f) => f.endsWith(".md")).map((f) => join(SKILL, "references", f)),
];

/** Options every invocation accepts, whatever the verb. */
const GLOBAL_FLAGS = new Set(["help", "version"]);

/**
 * Intentional placeholders that are not real verbs/flags. Keep this empty
 * unless a doc deliberately shows a stand-in; every entry needs a reason.
 */
const ALLOW_VERBS = new Set<string>([]);
const ALLOW_FLAGS = new Set<string>([]);

function codeSnippets(text: string): string[] {
  const out: string[] = [];
  const rest = text.replace(/^(`{3,}|~{3,})[^\n]*\n([\s\S]*?)^\1[ \t]*$/gm, (_m, _f, body: string) => {
    out.push(body.replace(/\\\n/g, " "));
    return "";
  });
  for (const m of rest.matchAll(/(`+)([^`\n]|[^`\n][^\n]*?[^`\n])\1(?!`)/g)) out.push(m[2]!);
  return out;
}

interface Use { doc: string; verb: string; flags: string[]; text: string }

function uses(): Use[] {
  const found: Use[] = [];
  for (const doc of DOCS) {
    for (const snippet of codeSnippets(readFileSync(doc, "utf8"))) {
      for (const line of snippet.split("\n")) {
        // One command per `issuemd`; a pipe, `&&` or `;` ends its flags.
        for (const m of line.matchAll(/(?<![\w./-])issuemd\s+([a-z][a-z-]*)((?:(?!\bissuemd\b)[^|;&])*)/g)) {
          const args = m[2]!.replace(/"[^"]*"|'[^']*'/g, " ");
          const flags = [...args.matchAll(/(?:^|\s|\[|\()--([a-z][a-z0-9-]*)/g)].map((f) => f[1]!);
          found.push({ doc: doc.slice(SKILL.length + 1), verb: m[1]!, flags, text: m[0].trim() });
        }
      }
    }
  }
  return found;
}

test("the scan finds the docs' commands (guards against a vacuous pass)", () => {
  const all = uses();
  expect(all.length).toBeGreaterThan(50);
  expect(new Set(all.map((u) => u.verb)).size).toBeGreaterThan(10);
});

test("every `issuemd VERB` in the skill docs is a real command", () => {
  const bad = uses().filter((u) => !Object.hasOwn(COMMANDS, u.verb) && !ALLOW_VERBS.has(u.verb));
  expect(bad.map((u) => `${u.doc}: ${u.text}`)).toEqual([]);
});

test("every --flag on an `issuemd VERB` line is an option of that verb", () => {
  const bad: string[] = [];
  for (const u of uses()) {
    if (!Object.hasOwn(COMMANDS, u.verb)) continue;
    const allowed: readonly string[] = COMMANDS[u.verb as keyof typeof COMMANDS].options;
    for (const f of u.flags) {
      if (!allowed.includes(f) && !GLOBAL_FLAGS.has(f) && !ALLOW_FLAGS.has(f)) bad.push(`${u.doc}: --${f} not an option of '${u.verb}' in: ${u.text}`);
    }
  }
  expect(bad).toEqual([]);
});
