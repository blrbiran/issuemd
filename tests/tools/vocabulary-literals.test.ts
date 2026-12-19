/**
 * Round 10 ratchet (spec 2026-12-19-ledger-vocabulary-design §5): format words
 * live in src/vocabulary.ts. Every other source file keeps at most the CJK
 * string literals it had when the English vocabulary landed — readers of
 * Chinese labels and synonyms, the Chinese starter statuses, adopt's report.
 * A count may go down (lower the ceiling here); a new user-facing Chinese
 * word goes into the vocabulary instead.
 */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const CEILINGS: Record<string, number> = {"write/refusals.ts":1,"write/append-edit.ts":5,"write/planners/sync-criteria-items.ts":1,"write/planners/adopt.ts":11,"write/planners/status-add.ts":1,"write/planners/body.ts":5,"write/planners/close.ts":6,"write/planners/sync.ts":4,"write/planners/criteria.ts":1,"write/local-append-effect.ts":1,"write/review-note.ts":2,"write/record-source.ts":2,"drop.ts":5,"vocabulary.ts":75,"reopen-workflow.ts":2,"compaction.ts":11,"progress-matcher.ts":4,"move-evidence.ts":4,"statuses.ts":23,"ledger-check.ts":26,"kept-body-advice.ts":1,"expunge.ts":2,"section-claims.ts":1,"archive-lost.ts":3,"ledger.ts":10,"adopt.ts":61,"criteria-lines.ts":1,"cli-commit.ts":3,"ledger-edit.ts":29,"commands/read.ts":8,"commands/close.ts":2,"ledger-search.ts":3,"closed-record.ts":1,"criteria-items-record.ts":12,"close-notes.ts":1,"cli-help.ts":23,"blank-lines.ts":1};

const root = fileURLToPath(new URL("../../src", import.meta.url));
const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : path.endsWith(".ts") ? [path] : [];
});
const CJK = /[\u3400-\u9fff\uff00-\uffef\u3000-\u303f]/u;
const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
const literals = (code: string) =>
  [...stripComments(code).matchAll(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g)].filter((match) => CJK.test(match[0])).length;

test("no source file outside the vocabulary gains a CJK string literal", () => {
  const over: string[] = [];
  for (const path of walk(root)) {
    const name = relative(root, path).replaceAll("\\", "/");
    if (name === "vocabulary.ts") continue;
    const count = literals(readFileSync(path, "utf8"));
    if (count > (CEILINGS[name] ?? 0)) over.push(`${name}: ${count} > ${CEILINGS[name] ?? 0}`);
  }
  expect(over).toEqual([]);
});
