import { inlineCodeRanges, isEscapedMarkdownChar } from "./scan.js";

/**
 * Whether the 1-based UTF-16 `column` of `line` falls inside an HTML comment
 * span of that line: `<!-- … -->`, an unclosed `<!--` running to the end, or
 * text before a `-->` that closes a comment opened on an earlier line.
 * Comment openers inside inline code or escaped are not comments.
 */
export function inCommentSpan(line: string, column: number): boolean {
  const at = column - 1;
  const code = inlineCodeRanges(line);
  const inCode = (index: number) => code.some(([start, end]) => start <= index && index < end);
  let cursor = 0;
  const firstClose = line.indexOf("-->");
  const firstOpen = line.indexOf("<!--");
  if (firstClose >= 0 && (firstOpen < 0 || firstClose < firstOpen) && at < firstClose + 3) return true;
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
