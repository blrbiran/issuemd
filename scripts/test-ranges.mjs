// Static ranges of test()/it()/describe() statements in a bun test file
// (round 72): shared by scripts/golden.mjs (which test a harvested call came
// from) and scripts/golden-retire.mjs (what a test's body is).
import { readFileSync } from "node:fs";

/** Index just past the statement that starts at `from` (brackets balanced, no further `(` or `.`). */
export function statementEnd(text, from) {
  let depth = 0;
  let quote = null;
  for (let index = from; index < text.length; index++) {
    const char = text[index];
    if (quote) {
      if (char === "\\") index++;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "/" && text[index + 1] === "/") { index = text.indexOf("\n", index); if (index < 0) return -1; continue; }
    if (char === "/" && text[index + 1] === "*") { index = text.indexOf("*/", index) + 1; continue; }
    if (char === '"' || char === "'" || char === "`") { quote = char; continue; }
    if (char === "(" || char === "[" || char === "{") depth++;
    else if (char === ")" || char === "]" || char === "}") {
      depth--;
      if (depth === 0 && !/^\s*[(.]/.test(text.slice(index + 1, index + 200))) return index;
    }
  }
  return -1;
}

function rangesOf(text, keyword) {
  const lineStarts = [0];
  for (let index = text.indexOf("\n"); index >= 0; index = text.indexOf("\n", index + 1)) lineStarts.push(index + 1);
  const lineAt = (offset) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const ranges = [];
  for (const match of text.matchAll(new RegExp(`^[ \\t]*(?:${keyword})\\b(?:\\.\\w+(?:\\([^]*?\\))?)*[ \\t]*\\(`, "gm"))) {
    const ended = statementEnd(text, match.index);
    if (ended < 0) continue;
    const head = text.slice(match.index, Math.min(ended, match.index + 4000));
    const name = /\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/.exec(head.slice(head.indexOf("(", head.search(/\)\s*\(/) >= 0 && /\.each\b/.test(head) ? head.search(/\)\s*\(/) + 1 : 0)))?.[2] ?? "";
    ranges.push({ start: lineAt(match.index), end: lineAt(ended), name, offset: match.index, endOffset: ended + 1, head: head.slice(0, head.indexOf("(") + 1) });
  }
  return ranges;
}

const cache = new Map();
/** Test statements in `file`: { start, end, name, offset, endOffset, head }. */
export function testRanges(file) {
  if (!cache.has(file)) {
    let text = "";
    try {
      text = readFileSync(file, "utf8");
    } catch {
      // A missing file has no tests.
    }
    cache.set(file, { tests: rangesOf(text, "test|it"), describes: rangesOf(text, "describe") });
  }
  return cache.get(file).tests;
}

/** describe() blocks in `file`, same shape. */
export function describeRanges(file) {
  testRanges(file);
  return cache.get(file).describes;
}
