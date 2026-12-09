import { inlineCodeRanges, isEscapedMarkdownChar } from "./scan.js";

/**
 * Whether the 1-based UTF-16 `column` of `line` falls inside an HTML comment
 * span of that line: `<!-- … -->`, an unclosed `<!--` running to the end, or,
 * when `continued` (a comment opened on an earlier line is still open), text
 * before the `-->` that closes it. A stray `-->` with no open comment is text.
 * Comment openers inside inline code or escaped are not comments.
 */
export function inCommentSpan(line: string, column: number, continued = false): boolean {
  const at = column - 1;
  const code = inlineCodeRanges(line);
  const inCode = (index: number) => code.some(([start, end]) => start <= index && index < end);
  let cursor = 0;
  if (continued) {
    const close = line.indexOf("-->");
    if (close < 0 || at < close + 3) return true;
    cursor = close + 3;
  }
  for (;;) {
    const open = line.indexOf("<!--", cursor);
    if (open < 0) return false;
    if (inCode(open) || isEscapedMarkdownChar(line, open)) {
      cursor = open + 4;
      continue;
    }
    const close = line.indexOf("-->", open + 4);
    const end = close < 0 ? line.length : close + 3;
    if (at >= open && at < end) return true;
    if (close < 0) return false;
    cursor = end;
  }
}
