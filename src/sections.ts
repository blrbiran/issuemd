/**
 * Turn a flat list of headings into a section tree with line ranges and
 * parent links.
 *
 * Each Section covers its heading line through the line before the next
 * heading at the same-or-higher level (or the end of the file if none).
 * That's the "whole subtree" range — it includes the section's body *and*
 * its descendants. `--body-only` rendering is derived at render time.
 */

import { scan, type Heading } from "./scan.js";
import type { SectionRole } from "./vocabulary.js";

/** Physical lines are 1-based with an exclusive end. */
export type LineSpan = { start: number; end: number };
export const sectionSpan = (section: Section): LineSpan => ({ start: section.line_start, end: section.line_end + 1 });

/** Index of the first entry whose sorted coordinate reaches `target`. */
export function lowerBound<T>(entries: readonly T[], target: number, coordinate: (entry: T) => number): number {
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const mid = low + Math.floor((high - low) / 2);
    if (coordinate(entries[mid]!) < target) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** Physical text lines, preserving a bare CR and omitting the EOF sentinel. */
export function ledgerLines(src: string): string[] {
  const lines = src.replace(/^﻿/u, "").split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** Scan the original text. A parser may supply its line count and visible-line collector. */
export function scanSections(src: string, totalLines?: number, outsideFence?: (line: number) => void): Section[] {
  return buildSections(scan(src, outsideFence), totalLines ?? countLines(src));
}

export type Section = {
  level: number;
  title: string;
  /** 1-indexed line of the heading itself. */
  line_start: number;
  /** 1-indexed inclusive end of the subtree. */
  line_end: number;
  /** Nearest enclosing section, or null for top-level. */
  parent: Section | null;
  /**
   * The ledger section this H2 is in the ledger's declared language (round
   * 10). Set by the ledger parser only; generic Markdown sections have none.
   */
  role?: SectionRole;
};

/**
 * Build the section tree in a single pass. Preserves document order.
 *
 * Runs in O(n): every section is pushed once and popped once, and we set
 * its `line_end` at pop time. Sections still on the stack when we run out
 * of headings keep their provisional `line_end = totalLines`.
 */
export function buildSections(headings: Heading[], totalLines: number): Section[] {
  const out: Section[] = [];
  /** Ancestors whose subtree is still open. */
  const stack: Section[] = [];

  for (const h of headings) {
    // Every section on the stack with the same-or-shallower level closes at
    // h.line - 1 (the line before the new heading).
    while (stack.length > 0 && stack[stack.length - 1]!.level >= h.level) {
      const closing = stack.pop()!;
      closing.line_end = h.line - 1;
    }
    const parent = stack.length > 0 ? stack[stack.length - 1]! : null;

    const sec: Section = {
      level: h.level,
      title: h.title,
      line_start: h.line,
      // Provisional: if nothing closes this section we leave it at totalLines.
      line_end: totalLines,
      parent,
    };
    out.push(sec);
    stack.push(sec);
  }

  return out;
}


/**
 * Count lines in a source string. Empty string is 0; otherwise every line
 * (including the last one, whether or not it ends with a newline) is 1.
 * A trailing newline does NOT add a phantom line.
 */
export function countLines(src: string): number {
  if (src.length === 0) return 0;
  let n = 1;
  for (let i = 0; i < src.length; i++) {
    if (src.charCodeAt(i) === 10) n++;
  }
  // If the source ends with a newline, the line-count should equal the
  // number of newlines (not newlines + 1) since the final "line" is empty.
  if (src.charCodeAt(src.length - 1) === 10) n--;
  return n;
}
