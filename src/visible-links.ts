import { bodyVisibility, fencedLines, inlineCodeRanges, isEscapedMarkdownChar, multilineInlineCodeRanges } from "./scan.js";

type LineRange = { from: number; to: number };
type AnchorLink = { anchor: string; line: number };
type AnchorDefinition = { anchor: string; from: number; to: number };

// Blank out the syntax of code spans without removing their text from an enclosing link label.
const CODE = "\u0000";
const htmlTag = /<([A-Za-z][\w:-]*)(?=[\s/>])(?:[^<>"'\0]|"[^"]*"|'[^']*')*>/g;
const attribute = /\s+([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const destination = String.raw`(?:<([^<>\s\0]*)>|([^<>\s()\0]+))`;
const title = String.raw`(?:"(?:\\.|[^"\0])*"|'(?:\\.|[^'\0])*'|\((?:\\.|[^)\0])*\))`;
const referenceDefinition = /^ {0,3}\[([^\]\n]+)\]:[ \t]*(.*)$/;
const fragmentDefinition = new RegExp(`^${destination}(?:[ \\t]+${title})?[ \\t]*$`);
const label = String.raw`(?:\\.|[^\[\]\\\n]|\[(?:\\.|[^\[\]\\\n])*\])*`;
const markdownLink = new RegExp(String.raw`(!?)\[(${label})\](?:\([ \t]*${destination}(?:[ \t]+${title})?[ \t]*\)|\[([^\]\n]*)\])`, "g");

function visibleText(lines: string[]): string[] {
  const fenced = fencedLines(lines, true);
  // The body scanner treats pipe rows as opaque. Here their contents are
  // searchable, including comments and links in table cells.
  const source = lines.map((line) => line.replace(/^( {0,3})\|/, "$1￼"));
  const { text, hidden } = bodyVisibility(source, fenced);
  const prose = text.map((line, index) => fenced[index] || (hidden[index] && line === source[index]) ? "" : line);
  const crossLine = multilineInlineCodeRanges(prose, fenced);
  return prose.map((line, index) => {
    const ranges = [...inlineCodeRanges(line), ...(crossLine.get(index) ?? [])];
    if (ranges.length === 0) return line;
    const chars = line.split("");
    for (const [from, to] of ranges) chars.fill(CODE, from, to);
    return chars.join("");
  });
}

const referenceKey = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();
const fragment = (url: string | undefined) => url?.startsWith("#") && url.length > 1 ? url.slice(1) : undefined;

function scanAnchors(lines: string[]): { links: AnchorLink[]; definitions: AnchorDefinition[] } {
  const text = visibleText(lines);
  const links: AnchorLink[] = [];
  const definitions: AnchorDefinition[] = [];
  const refs = new Map<string, string | undefined>();
  for (const line of text) {
    const def = referenceDefinition.exec(line);
    if (!def || def[1]!.includes(CODE)) continue;
    const key = referenceKey(def[1]!);
    if (!refs.has(key)) {
      const target = fragmentDefinition.exec(def[2]!);
      refs.set(key, fragment(target?.[1] ?? target?.[2]));
    }
  }

  // HTML tags may span lines. Remove tag syntax before scanning Markdown so
  // strings quoted inside an attribute cannot count as links or anchors.
  const source = text.join("\n");
  let line = 0;
  let nextLine = source.indexOf("\n");
  const lineAt = (offset: number) => {
    while (nextLine !== -1 && nextLine < offset) {
      line++;
      nextLine = source.indexOf("\n", nextLine + 1);
    }
    return line;
  };
  const markdown = source.replace(htmlTag, (tag: string, name: string, at: number) => {
    if (isEscapedMarkdownChar(source, at)) return tag;
    const from = lineAt(at);
    const to = lineAt(at + tag.length - 1) + 1;
    const attrs = new Map<string, string | undefined>();
    for (const match of tag.slice(name.length + 1, -1).matchAll(attribute)) {
      const key = match[1]!.toLowerCase();
      if (!attrs.has(key)) attrs.set(key, match[2] ?? match[3] ?? match[4]);
    }
    const id = attrs.get("id");
    if (id) definitions.push({ anchor: id, from, to });
    const anchor = fragment(attrs.get("href"));
    if (name.toLowerCase() === "a" && anchor) links.push({ anchor, line: from });
    return tag.replace(/[^\n]/g, CODE);
  });
  for (const [line, text] of markdown.split("\n").entries()) {
    if (referenceDefinition.test(text)) continue;
    for (const match of text.matchAll(markdownLink)) {
      if (match[1] || isEscapedMarkdownChar(text, match.index!)) continue;
      const anchor = match[5] === undefined
        ? fragment(match[3] ?? match[4])
        : refs.get(referenceKey(match[5] || match[2]!));
      if (anchor) links.push({ anchor, line });
    }
    for (const match of text.matchAll(/\{#([A-Za-z][\w:.-]*)\}/g)) {
      if (!isEscapedMarkdownChar(text, match.index!)) definitions.push({ anchor: match[1]!, from: line, to: line + 1 });
    }
  }
  links.sort((left, right) => left.line - right.line);
  return { links, definitions };
}

const scans = new WeakMap<string[], ReturnType<typeof scanAnchors>>();
function anchors(lines: string[]) {
  const cached = scans.get(lines);
  if (cached) return cached;
  const scan = scanAnchors(lines);
  scans.set(lines, scan);
  return scan;
}

/** Active fragment links starting in the 0-based half-open line range. */
export function visibleAnchorLinks(lines: string[], from: number, to: number): AnchorLink[] {
  return anchors(lines).links.filter(({ line }) => line >= from && line < to);
}

/** Whether an explicit anchor has a definition that the range leaves intact. */
export function anchorDefinedOutside(lines: string[], anchor: string, except: LineRange): boolean {
  return anchors(lines).definitions.some((definition) =>
    definition.anchor === anchor && (definition.to <= except.from || definition.from >= except.to));
}
