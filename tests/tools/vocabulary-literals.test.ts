/**
 * Round 11 (spec 2026-12-20-ledger-language-design §1.3, review I5): every
 * Chinese word issuemd writes, names or reads back lives in src/vocabulary.ts.
 * Counted on the TypeScript AST: a string or template literal with a Han
 * character is a word, and none may appear outside the vocabulary except in
 * the help text, which quotes both spellings. A regex literal with a Han
 * character is a parser of Chinese prose (round numerals, review cues); each
 * file's count is exact, so a new one is a reviewed change here. Readers of
 * generated text build their patterns from the vocabulary (`bothSpellings`).
 */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/** Help text documents both spellings of the format (`## 状态口径`, `（全文已外移）`). */
const STRINGS: Record<string, number> = {"cli-help.ts":23,"adopt.ts":115,"archive-lost.ts":3,"cli-commit.ts":3,"close-notes.ts":1,"closed-record.ts":1,"commands/close.ts":1,"commands/read.ts":8,"compaction.ts":7,"criteria-items-record.ts":1,"drop.ts":5,"expunge.ts":2,"kept-body-advice.ts":1,"ledger-check.ts":24,"ledger-search.ts":4,"ledger.ts":1,"move-evidence.ts":4,"section-claims.ts":1,"statuses.ts":3,"write/append-edit.ts":2,"write/planners/adopt.ts":10,"write/planners/body.ts":5,"write/planners/close.ts":3,"write/planners/status-add.ts":1,"write/planners/sync-criteria-items.ts":1,"write/planners/sync.ts":2,"write/record-source.ts":2,"write/review-note.ts":2};
/** Parsers of Chinese prose, by file (exact counts). */
const REGEXES: Record<string, number> = {"adopt.ts":5,"compaction.ts":12,"ledger-edit.ts":14,"ledger-search.ts":5,"ledger.ts":1,"progress-matcher.ts":1,"write/review-note.ts":1};

const root = fileURLToPath(new URL("../../src", import.meta.url));
const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : path.endsWith(".ts") ? [path] : [];
});
const HAN = /[\u3400-\u9fff]/u;

function counts(): { strings: Record<string, number>; regexes: Record<string, number> } {
  const strings: Record<string, number> = {};
  const regexes: Record<string, number> = {};
  for (const path of walk(root)) {
    const name = relative(root, path).replaceAll("\\", "/");
    if (name === "vocabulary.ts") continue;
    const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        if (HAN.test(node.text)) strings[name] = (strings[name] ?? 0) + 1;
      } else if (ts.isTemplateExpression(node)) {
        if ([node.head.text, ...node.templateSpans.map((span) => span.literal.text)].some((text) => HAN.test(text))) strings[name] = (strings[name] ?? 0) + 1;
      } else if (node.kind === ts.SyntaxKind.RegularExpressionLiteral && HAN.test(node.getText(source))) {
        regexes[name] = (regexes[name] ?? 0) + 1;
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return { strings, regexes };
}

test("no Chinese word outside the vocabulary; Chinese prose parsers are counted exactly", () => {
  const { strings, regexes } = counts();
  const over = Object.entries(strings).filter(([name, count]) => count > (STRINGS[name] ?? 0)).map(([name, count]) => `${name}: ${count} string(s) > ${STRINGS[name] ?? 0}`);
  const drift = [...new Set([...Object.keys(regexes), ...Object.keys(REGEXES)])]
    .filter((name) => (regexes[name] ?? 0) !== (REGEXES[name] ?? 0)).map((name) => `${name}: ${regexes[name] ?? 0} regex(es) != ${REGEXES[name] ?? 0}`);
  expect([...over, ...drift]).toEqual([]);
});
