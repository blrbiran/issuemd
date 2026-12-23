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

/**
 * String literals with a Han character, by file (exact counts): the help text
 * documents both spellings of the format (`## 状态口径`, `（全文已外移）`);
 * compaction.ts parses Chinese round numerals (`第十二轮`) and ledger-search.ts
 * Chinese prose cues for references to other ledgers.
 */
const STRINGS: Record<string, number> = {"cli-help.ts":18,"compaction.ts":4,"ledger-search.ts":4};
/** Parsers of Chinese prose, by file (exact counts). */
const REGEXES: Record<string, number> = {"adopt.ts":4,"compaction.ts":12,"ledger-edit.ts":14,"ledger-search.ts":5,"ledger.ts":1,"progress-matcher.ts":1,"write/review-note.ts":1};

const root = fileURLToPath(new URL("../../src", import.meta.url));
const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : path.endsWith(".ts") ? [path] : [];
});
const HAN = /[\u3400-\u9fff]/u;

/**
 * Round 12 §1: a generator takes the ledger's words. Naming one language's
 * vocabulary outside src/vocabulary.ts (`ZH_VOCABULARY`, `VOCABULARIES.en`,
 * `VOCABULARIES["zh"]`) is how text came out in the wrong language (#430);
 * code asks the ledger, or the vocabulary's named rules (`LEGACY_LANG`,
 * `MARKED_LANG`, `PARSE_FRAME`, `criteriaVocabulary`).
 */
const PINNED_LANGUAGE = new Set(["ZH_VOCABULARY", "EN_VOCABULARY"]);
function pinnedLanguage(node: ts.Node): boolean {
  if (ts.isIdentifier(node) && PINNED_LANGUAGE.has(node.text)) return true;
  const target = ts.isPropertyAccessExpression(node) ? node.expression : ts.isElementAccessExpression(node) ? node.expression : undefined;
  if (!target || !ts.isIdentifier(target) || target.text !== "VOCABULARIES") return false;
  const key = ts.isPropertyAccessExpression(node) ? node.name.text
    : ts.isStringLiteralLike((node as ts.ElementAccessExpression).argumentExpression) ? ((node as ts.ElementAccessExpression).argumentExpression as ts.StringLiteral).text : undefined;
  return key === "zh" || key === "en";
}

/**
 * Round 12 §2 (#431): the vocabulary's section titles spell a new `## `
 * heading (`sectionHeading`); a message names a section as the ledger
 * spells it (`sectionName`). Reading `sectionTitles` directly is for the
 * modules that build or compare a whole structure, counted exactly.
 */
const SECTION_TITLES: Record<string, number> = {"adopt.ts":6,"foreign-spellings.ts":2,"ledger.ts":7};
const isSectionTitles = (node: ts.Node) => (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && node.text === "sectionTitles";

function counts(): { strings: Record<string, number>; regexes: Record<string, number>; pinned: string[]; titles: Record<string, number> } {
  const strings: Record<string, number> = {};
  const regexes: Record<string, number> = {};
  const pinned: string[] = [];
  const titles: Record<string, number> = {};
  for (const path of walk(root)) {
    const name = relative(root, path).replaceAll("\\", "/");
    if (name === "vocabulary.ts") continue;
    const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
      if (isSectionTitles(node)) titles[name] = (titles[name] ?? 0) + 1;
      if (pinnedLanguage(node)) pinned.push(`${name}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${node.getText(source)}`);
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
  return { strings, regexes, pinned, titles };
}

test("no Chinese word outside the vocabulary; Chinese prose parsers are counted exactly", () => {
  const { strings, regexes } = counts();
  const over = [...new Set([...Object.keys(strings), ...Object.keys(STRINGS)])]
    .filter((name) => (strings[name] ?? 0) !== (STRINGS[name] ?? 0)).map((name) => `${name}: ${strings[name] ?? 0} string(s) != ${STRINGS[name] ?? 0}`);
  const drift = [...new Set([...Object.keys(regexes), ...Object.keys(REGEXES)])]
    .filter((name) => (regexes[name] ?? 0) !== (REGEXES[name] ?? 0)).map((name) => `${name}: ${regexes[name] ?? 0} regex(es) != ${REGEXES[name] ?? 0}`);
  expect([...over, ...drift]).toEqual([]);
});

test("no source outside the vocabulary names one language's words (round 12 §1)", () => {
  expect(counts().pinned).toEqual([]);
});

test("the pinned-language gate sees every spelling of the reference", () => {
  const sample = ts.createSourceFile("x.ts", 'f(ZH_VOCABULARY); g(VOCABULARIES.en); h(VOCABULARIES["zh"]); ok(VOCABULARIES[lang]);', ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => { if (pinnedLanguage(node)) found.push(node.getText(sample)); ts.forEachChild(node, visit); };
  visit(sample);
  expect(found).toEqual(["ZH_VOCABULARY", "VOCABULARIES.en", 'VOCABULARIES["zh"]']);
});

test("only the structure builders read the vocabulary's section titles; messages use sectionName (round 12 §2)", () => {
  const { titles } = counts();
  const drift = [...new Set([...Object.keys(titles), ...Object.keys(SECTION_TITLES)])]
    .filter((name) => (titles[name] ?? 0) !== (SECTION_TITLES[name] ?? 0)).map((name) => `${name}: ${titles[name] ?? 0} != ${SECTION_TITLES[name] ?? 0}`);
  expect(drift).toEqual([]);
  const sample = ts.createSourceFile("x.ts", 'a(words.sectionTitles.index); const { sectionTitles } = words; b(words["sectionTitles"]);', ts.ScriptTarget.Latest, true);
  let seen = 0;
  const visit = (node: ts.Node): void => { if (isSectionTitles(node)) seen++; ts.forEachChild(node, visit); };
  visit(sample);
  expect(seen).toBe(3);
});
