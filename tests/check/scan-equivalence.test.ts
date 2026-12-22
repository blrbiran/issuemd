// Round 68 rewrote four scanners for speed (scan.ts, hash-scan.ts). Each must
// match their independent references (round 67 with round 24 escape semantics),
// run side by side on the fixtures, the real ledgers that exist on
// this machine, and generated lines dense in backticks, '<' and quotes.
import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { containerFacts, fencedLines, htmlTagSpans, inlineCodeRanges, inlineCodeSpanEnds, isEscapedMarkdownChar, multilineInlineCodeRanges, scanFences } from "../../src/scan.js";
import { htmlTagRanges } from "../../src/hash-scan.js";

type CodeSpanEnd = { line: number; end: number; start?: number };

function refInlineCodeRanges(text: string): [number, number][] {
  const ticks = [...text.matchAll(/`+/g)];
  const ranges: [number, number][] = [];
  for (let at = 0; at < ticks.length; at++) {
    const opening = ticks[at]!;
    const escapeWidth = Number(isEscapedMarkdownChar(text, opening.index!));
    const closingAt = ticks.findIndex((candidate, index) => index > at && candidate[0].length === opening[0].length - escapeWidth);
    if (closingAt < 0) continue;
    const closing = ticks[closingAt]!;
    ranges.push([opening.index! + escapeWidth, closing.index! + closing[0].length]);
    at = closingAt;
  }
  return ranges;
}

function refInlineCodeSpanEnds(lines: string[], fenced: boolean[]): Map<number, Map<number, CodeSpanEnd>> {
  const spans = new Map<number, Map<number, CodeSpanEnd>>();
  let paragraph: { line: number; start: number; length: number }[] = [];
  const flush = () => {
    for (const [at, { line, start, length }] of paragraph.entries()) {
      const escapeWidth = Number(isEscapedMarkdownChar(lines[line]!, start));
      const closing = paragraph.slice(at + 1).find((run) => run.length === length - escapeWidth);
      if (!closing) continue;
      const columns = spans.get(line) ?? new Map<number, CodeSpanEnd>();
      columns.set(start, { line: closing.line, end: closing.start + closing.length, ...(escapeWidth ? { start: start + escapeWidth } : {}) });
      spans.set(line, columns);
    }
    paragraph = [];
  };
  for (let line = 0; line < lines.length; line++) {
    const text = lines[line]!;
    const heading = /^ {0,3}#{1,6}(?:[ \t]|$)/.test(text);
    const thematicBreak = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(text);
    const listItem = /^ {0,3}(?:[-+*]|1[.)])[ \t]+/.test(text);
    if (fenced[line] || text.trim() === "" || heading || thematicBreak) {
      flush();
      continue;
    }
    if (listItem || containerFacts(lines).emptyItems?.has(line)) flush();
    for (const tick of text.matchAll(/`+/g)) paragraph.push({ line, start: tick.index!, length: tick[0].length });
  }
  flush();
  return spans;
}

function refMultilineInlineCodeRanges(lines: string[], fenced: boolean[]): Map<number, [number, number][]> {
  const candidates = refInlineCodeSpanEnds(lines, fenced);
  const ranges = new Map<number, [number, number][]>();
  const add = (line: number, start: number, end: number) => {
    const current = ranges.get(line) ?? [];
    current.push([start, end]);
    ranges.set(line, current);
  };
  let through: CodeSpanEnd | undefined;
  for (const [line, text] of lines.entries()) {
    if (!candidates.has(line) || (through && line < through.line)) continue;
    for (const tick of text.matchAll(/`+/g)) {
      const start = tick.index!;
      if (through && (line < through.line || (line === through.line && start < through.end))) continue;
      const end = candidates.get(line)!.get(start);
      if (!end || (text.includes("<") && htmlTagSpans(text, true).some((tag) => tag.start < (end.start ?? start) && (end.start ?? start) < tag.end))) continue;
      through = end;
      if (end.line === line) continue;
      add(line, end.start ?? start, text.length);
      for (let inner = line + 1; inner < end.line; inner++) add(inner, 0, lines[inner]!.length);
      add(end.line, 0, end.end);
    }
  }
  return ranges;
}

function refHtmlTagRanges(lines: string[], open?: Set<number>): Map<number, [number, number][]> {
  const ranges = new Map<number, [number, number][]>();
  let pending: { line: number; start: number; end: number }[] | undefined;
  let quote = "";
  const add = (line: number, start: number, end: number) => {
    if (end <= start) return;
    const current = ranges.get(line);
    if (current) current.push([start, end]);
    else ranges.set(line, [[start, end]]);
  };

  for (let line = 0; line < lines.length; line++) {
    const text = lines[line]!;
    let at = 0;
    if (pending) {
      for (; at < text.length; at++) {
        const char = text[at]!;
        if (quote) {
          if (char === quote) quote = "";
        } else if (char === "'" || char === '"') {
          quote = char;
        } else if (char === ">") {
          pending.push({ line, start: 0, end: at + 1 });
          for (const span of pending) add(span.line, span.start, span.end);
          pending = undefined;
          at++;
          break;
        }
      }
      if (pending) {
        pending.push({ line, start: 0, end: text.length });
        open?.add(line);
        continue;
      }
    }
    for (; at < text.length; at++) {
      if (text[at] !== "<" || !/[A-Za-z/]/.test(text[at + 1] ?? "")) continue;
      let end = at + 1;
      quote = "";
      for (; end < text.length; end++) {
        const char = text[end]!;
        if (quote) {
          if (char === quote) quote = "";
        } else if (char === "'" || char === '"') {
          quote = char;
        } else if (char === ">") {
          add(line, at, end + 1);
          at = end;
          break;
        }
      }
      if (end >= text.length) {
        pending = [{ line, start: at, end: text.length }];
        open?.add(line);
        break;
      }
    }
  }
  if (pending) for (const span of pending) add(span.line, span.start, span.end);
  return ranges;
}


const fixtureDir = new URL("../../fixtures/", import.meta.url);
const documents: { name: string; lines: string[] }[] = readdirSync(fixtureDir)
  .filter((name) => name.endsWith(".md"))
  .map((name) => ({ name, lines: readFileSync(new URL(name, fixtureDir), "utf8").split("\n") }));
for (const path of (process.env.ISSUEMD_REAL_LEDGERS ?? "").split(":").filter(Boolean)) {
  if (existsSync(path)) documents.push({ name: path, lines: readFileSync(path, "utf8").split("\n") });
}

// Deterministic generator: short lines built from the characters the scanners branch on.
function* generated(seed: number, count: number): Generator<string[]> {
  let state = seed;
  const random = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pieces = ["`", "``", "```", "\\`", "<", "<a", "<b x='>'", ">", "\"", "'", "#", "# h", "- ", "1. ", "***", "word", " ", "<!--", "-->", "", "    "];
  for (let doc = 0; doc < count; doc++) {
    const lines: string[] = [];
    const lineCount = 1 + Math.floor(random() * 12);
    for (let line = 0; line < lineCount; line++) {
      let text = "";
      const parts = Math.floor(random() * 9);
      for (let part = 0; part < parts; part++) text += pieces[Math.floor(random() * pieces.length)];
      lines.push(text);
    }
    yield lines;
  }
}
const all = () => [...documents.map(({ lines }) => lines), ...generated(68, 4000)];
const plain = <T>(value: T) => JSON.parse(JSON.stringify(value, (_, v) => v instanceof Map ? [...v.entries()].sort((a, b) => a[0] - b[0]) : v));

test("inlineCodeRanges matches the reference pairing on every line", () => {
  const mismatches: string[] = [];
  for (const lines of all()) for (const line of lines) {
    if (JSON.stringify(inlineCodeRanges(line)) !== JSON.stringify(refInlineCodeRanges(line))) mismatches.push(line);
  }
  expect(mismatches.slice(0, 5)).toEqual([]);
});

// Round 19 added HTML blocks as paragraph boundaries (tests/check/comment-lexer.test.ts);
// this proves the round-68 rewrite against round 67 with that rule off.
test("inlineCodeSpanEnds and multilineInlineCodeRanges match the reference with document and body fences", () => {
  const mismatches: string[] = [];
  for (const lines of all()) {
    for (const fenced of [scanFences(lines).fenced, fencedLines(lines, true), lines.map(() => false)]) {
      if (JSON.stringify(plain(inlineCodeSpanEnds(lines, fenced, false, undefined, false))) !== JSON.stringify(plain(refInlineCodeSpanEnds(lines, fenced)))) mismatches.push(`spanEnds ${lines.join("⏎").slice(0, 80)}`);
      if (JSON.stringify(plain(multilineInlineCodeRanges(lines, fenced, false))) !== JSON.stringify(plain(refMultilineInlineCodeRanges(lines, fenced)))) mismatches.push(`multiline ${lines.join("⏎").slice(0, 80)}`);
    }
  }
  expect(mismatches.slice(0, 5)).toEqual([]);
});

test("htmlTagRanges matches round 67, including the lines a tag stays open on", () => {
  const mismatches: string[] = [];
  for (const lines of all()) {
    const open = new Set<number>(), refOpen = new Set<number>();
    const now = plain(htmlTagRanges(lines, open)), before = plain(refHtmlTagRanges(lines, refOpen));
    if (JSON.stringify(now) !== JSON.stringify(before) || JSON.stringify([...open]) !== JSON.stringify([...refOpen])) mismatches.push(lines.join("⏎").slice(0, 80));
  }
  expect(mismatches.slice(0, 5)).toEqual([]);
});

test("the generator reaches the scanners' branches", () => {
  // Guard against a vacuous comparison: the generated corpus must contain
  // multi-line code spans, escaped openers and tags left open across lines.
  let multiline = 0, open = 0, escaped = 0;
  for (const lines of generated(68, 4000)) {
    if (refMultilineInlineCodeRanges(lines, lines.map(() => false)).size > 0) multiline++;
    const set = new Set<number>();
    refHtmlTagRanges(lines, set);
    if (set.size > 0) open++;
    if (lines.some((line) => line.includes("\\`"))) escaped++;
  }
  expect({ multiline: multiline > 100, open: open > 100, escaped: escaped > 100 }).toEqual({ multiline: true, open: true, escaped: true });
});
