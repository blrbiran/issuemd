import { CONTINUED_OPEN, openerSkip, scanComments } from "./scan.js";

/**
 * Whether the 1-based UTF-16 `column` of `line` falls inside an HTML comment
 * span of that line: `<!-- … -->`, an unclosed `<!--` running to the end, or,
 * when `continued` (a comment opened on an earlier line is still open), text
 * before the `-->` that closes it. A stray `-->` with no open comment is text.
 * Comment openers inside inline code or escaped are not comments.
 */
export function inCommentSpan(line: string, column: number, continued = false): boolean {
  const at = column - 1;
  let inside = false;
  const state = scanComments(line, continued, openerSkip(line), (start, end) => {
    if (start <= at && at < end) inside = true;
  });
  return inside || (state === CONTINUED_OPEN && at >= line.length);
}
