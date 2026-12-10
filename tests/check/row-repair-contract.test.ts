// Round 78: the per-line repair facts must return exactly the round-77
// per-reference skip reasons for the same span. The oracle is the frozen
// round-77 module (tests/oracles/hash-scan-r77.ts).
import { expect, test } from "bun:test";
import { hashRepairSkipReasonFromFacts, lineRepairFacts } from "../../src/hash-scan.js";
import { hashRepairSkipReason as oracle } from "../oracles/hash-scan-r77.js";

type Span = { hash: string; start: number; end: number };

const PIECES = [
  "#3", "#12", "#7a", "#999", "#0", "x#5", "#5x", "\\#4", "##6", "见 #8", "（#9）", "#5x#6",
  "`", "`code #3`", "``a ` #4``", "`unclosed #5", "``", "[link](#6)", "[ref]: #7",
  "[ref]: #7", "<a href=\"#8\">", "</a>", "<span>", "</span>", "<div", "<!--", "-->", "<!-- #5 -->",
  "deadbeef", "abc1234", "g-a4533921", "orca/g-7bc46b3e", "v1.2.3-abcdef1", "src/abc1234.ts",
  "sha256:deadbeef", "user@example.com", "<user@example.com>", "https://example.com/#3",
  "www.example.com/#4", "words", "**粗**", "|", "。", ". ", ".", "\\", "\\`", "a.b",
];

let seed = 7802;
const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 0x100000000);
const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;

function spansOf(line: string): Span[] {
  const spans: Span[] = [];
  for (const match of line.matchAll(/#[1-9]\d*[a-z]?/g)) {
    const start = match.index!;
    if (start > 0 && /[a-zA-Z0-9_#]/.test(line[start - 1]!)) continue;
    const end = start + match[0].length;
    if (/[a-zA-Z0-9_#]/.test(line[end] ?? "")) continue;
    spans.push({ hash: match[0].slice(1), start, end });
  }
  // Also ask about offsets that need not look like ids, so the line-level
  // reasons (unmatched delimiter, reference definition, unterminated tag)
  // are compared independently of the id shape.
  if (spans.length === 0) spans.push({ hash: "1", start: Math.floor(rand() * (line.length + 1)), end: 0 });
  return spans.map((span) => ({ ...span, end: span.end || span.start }));
}

function generatedLine(): string {
  const parts = Array.from({ length: 1 + Math.floor(rand() * 10) }, () => pick(PIECES));
  return parts.join(rand() < 0.5 ? " " : "");
}

test("line repair facts decide every span exactly as the round-77 module did", () => {
  let spans = 0;
  for (let n = 0; n < 6000; n++) {
    const line = generatedLine();
    const facts = lineRepairFacts(line);
    for (const span of spansOf(line)) {
      spans++;
      expect({ line, span, reason: hashRepairSkipReasonFromFacts(facts, span) })
        .toEqual({ line, span, reason: oracle(line, span) });
    }
  }
  expect(spans).toBeGreaterThan(3000);
}, 60_000);
