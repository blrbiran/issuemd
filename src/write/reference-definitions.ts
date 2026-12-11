import { bodyVisibility, fencedLines } from "../ledger-edit.js";
import { htmlBlockLines } from "../ledger.js";

function visibleText(lines: string[]): string[] {
  const inner = lines.map(stripContainers);
  const fences = fencedLines(inner, true);
  const html = htmlBlockLines(inner, fences);
  const { hidden, text } = bodyVisibility(inner, fences);
  return text.map((line, at) => fences[at] || html[at] || hidden[at] ? "" : line);
}

function stripContainers(line: string): string {
  let rest = line;
  for (;;) {
    const prefix = /^ {0,3}(?:>[ \t]?|(?:[-+*]|\d{1,9}[.)])[ \t]+)/.exec(rest);
    if (!prefix) return rest;
    rest = rest.slice(prefix[0].length);
  }
}

/** Visible definitions including a destination on the next line; first definition wins. */
export function* referenceDefinitions(lines: string[]): Iterable<{ name: string; target: string; line: number }> {
  if (!lines.some((line) => line.includes("]:"))) return;
  const text = visibleText(lines);
  for (let at = 0; at < text.length; at++) {
    const match = /^ {0,3}\[([^\]]+)\]:[ \t]*(.*)$/.exec(text[at]!);
    if (!match) continue;
    const continuation = /^ {0,3}((?:<[^<>]+>|[^\s[\]<>]+)(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?)[ \t]*$/.exec(text[at + 1] ?? "")?.[1];
    const target = match[2]!.trim() || (continuation && !/^#+$/.test(continuation) ? continuation.trim() : "");
    if (target) yield { name: referenceName(match[1]!), target, line: at + 1 };
  }
}

const referenceName = (name: string): string => name.trim().replace(/\s+/gu, " ").toLowerCase();

/** The untouched part may contain full, collapsed or shortcut references. */
export function referenceLabelsIn(lines: string[]): Set<string> {
  const labels = new Set<string>();
  for (const line of visibleText(lines)) {
    if (/^ {0,3}\[[^\]]+\]:/.test(line)) continue;
    for (const match of line.matchAll(/\[([^\[\]]+)\]/g)) labels.add(referenceName(match[1]!));
  }
  return labels;
}

export function firstReferenceDefinitions(lines: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const { name, target } of referenceDefinitions(lines)) if (!out.has(name)) out.set(name, target);
  return out;
}
