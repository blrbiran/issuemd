import { bodyVisibility, paragraphInlineCodeRanges, proseLiteralLines } from "./scan.js";

type LineRange = { from: number; to: number };

// Match the four explicit definition spellings, not HTML or Markdown grammar.
const definition = /(?:^|[\s<])id\s*=\s*(?:"([^"\s]+)"|'([^'\s]+)'|([^\s"'<>`=]+))|\{#([A-Za-z][\w:.-]*)\}/gi;

function visibleLines(lines: string[]): { text: string[]; rawOpeners: Map<number, string> } {
  // Pipe-row prefixes are opaque to bodyVisibility; their contents can still
  // hold visible mentions or definitions. Keep the line numbering intact.
  const source = lines.map((line) => line.replace(/^( {0,3})\|/, "$1\uFFFC"));
  const rawOpeners = new Map<number, string>();
  const masked = proseLiteralLines(source, rawOpeners);
  const { text, hidden } = bodyVisibility(source, masked);
  const prose = text.map((line, index) => masked[index] || (hidden[index] && line === source[index]) ? "" : line);
  const spans = paragraphInlineCodeRanges(prose, masked);
  for (const [index, ranges] of spans) {
    const chars = prose[index]!.split("");
    for (const [from, to] of ranges) chars.fill("\u0000", from, to);
    prose[index] = chars.join("");
  }
  return { text: prose, rawOpeners };
}

/** Definitions are not entrances, even for the `{#id}` spelling. */
const withoutDefinitions = (line: string) => line.replace(definition, " ");

/**
 * Refuse to lose the last visible literal `#A` when A is defined outside the
 * deleted block. Plain prose can satisfy this guard; no link grammar is parsed.
 * The caller supplies the candidate lines so visibility is recomputed at the seam.
 */
export function lastAnchorMentionLost(lines: string[], except: LineRange, remaining: string[]): string | undefined {
  const { text, rawOpeners } = visibleLines(lines);
  const deleted = text.slice(except.from, except.to).map(withoutDefinitions).join("\n");
  if (!deleted.includes("#")) return undefined;

  const targets = new Set<string>();
  for (const [index, line] of text.entries()) {
    if (index >= except.from && index < except.to) continue;
    // Raw payload is not prose, but an id on its opening line still defines
    // a target (for example, <pre id="A">).
    for (const match of (rawOpeners.get(index) ?? line).matchAll(definition)) {
      const anchor = (match[1] ?? match[2] ?? match[3] ?? match[4])!;
      if (deleted.includes(`#${anchor}`)) targets.add(anchor);
    }
  }
  if (targets.size === 0) return undefined;
  const surviving = visibleLines(remaining).text.map(withoutDefinitions).join("\n");
  return [...targets].find((anchor) => !surviving.includes(`#${anchor}`));
}
