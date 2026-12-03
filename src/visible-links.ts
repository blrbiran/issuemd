import { bodyVisibility, isEscapedMarkdownChar, paragraphInlineCodeRanges, proseLiteralLines } from "./scan.js";

type LineRange = { from: number; to: number };
type AnchorLink = { anchor: string; line: number };
type AnchorDefinition = { anchor: string; from: number; to: number };

// Keep code inside a link label, but prevent it from being parsed as syntax.
const CODE = "\u0000";
const BREAK = "\u0001";
const attribute = /\s+([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const gap = String.raw`[ \t]*(?:\n[ \t]*)?`;
const separator = String.raw`(?:[ \t]+|[ \t]*\n[ \t]*)`;
const bare = String.raw`(?:\\.|[^<>\s()\\\0\x01]|\((?:\\.|[^<>\s()\\\0\x01])*\))+`;
const destination = (name: string) => String.raw`(?:<(?<${name}Angle>[^<>\s\0\x01]*)>|(?<${name}>${bare}))`;
const title = String.raw`(?:"(?:\\.|[^"\\\x01])*"|'(?:\\.|[^'\\\x01])*'|\((?:\\.|[^()\\\x01])*\))`;
const labelPart = String.raw`(?:\\.|[^\[\]\\\x01])`;
const label = String.raw`(?:${labelPart}|\[${labelPart}*\])*`;
const refLabel = String.raw`[^\]\n\0\x01]`;
const definition = String.raw`^ {0,3}\[(?<key>${refLabel}+)\]:${gap}${destination("refUrl")}(?:${separator}${title})?[ \t]*(?=\n|$)`;
const markdown = String.raw`(?<image>!)?\[(?<label>${label})\](?:\(${gap}(?:${destination("url")}(?:${separator}${title})?${gap})?\)|\[(?<ref>${refLabel}*)\])`;
const html = String.raw`<(?<tag>[A-Za-z][\w:-]*)(?=[\s/>])(?:[^<>"'\0\x01]|"[^"\x01]*"|'[^'\x01]*')*>`;
const explicit = String.raw`\{#(?<id>[A-Za-z][\w:.-]*)\}`;
// Match from left to right. A Markdown link or definition consumes its own
// title before any tag inside that title can count; an HTML opening tag
// likewise consumes its attributes before matching anything inside them.
const token = new RegExp([definition, markdown, html, explicit].join("|"), "gm");

function visibleText(lines: string[]): string[] {
  const literal = proseLiteralLines(lines);
  // The body scanner treats pipe rows as opaque. Here their contents are
  // searchable, including comments and links in table cells.
  const source = lines.map((line) => line.replace(/^( {0,3})\|/, "$1￼"));
  const { text, hidden } = bodyVisibility(source, literal);
  const prose = text.map((line, index) => literal[index] || (hidden[index] && line === source[index]) ? "" : line);
  const spans = paragraphInlineCodeRanges(prose, literal);
  return prose.map((line, index) => {
    if (line.trim() === "") return BREAK;
    const ranges = spans.get(index);
    if (!ranges) return line;
    const chars = line.split("");
    for (const [from, to] of ranges) chars.fill(CODE, from, to);
    return chars.join("");
  });
}

const referenceKey = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();
const fragment = (url: string | undefined) => url?.startsWith("#") && url.length > 1 ? url.slice(1) : undefined;

function scanAnchors(lines: string[]): { links: AnchorLink[]; definitions: AnchorDefinition[] } {
  const source = visibleText(lines).join("\n");
  const links: AnchorLink[] = [];
  const definitions: AnchorDefinition[] = [];
  const refs = new Map<string, string | undefined>();
  const pending: { key: string; line: number }[] = [];
  let line = 0;
  let nextLine = source.indexOf("\n");
  const lineAt = (offset: number) => {
    while (nextLine !== -1 && nextLine < offset) {
      line++;
      nextLine = source.indexOf("\n", nextLine + 1);
    }
    return line;
  };
  for (const match of source.matchAll(token)) {
    const at = match.index!;
    if (isEscapedMarkdownChar(source, at)) continue;
    const from = lineAt(at);
    const { key, refUrlAngle, refUrl, image, label, ref, urlAngle, url, tag, id } = match.groups!;
    if (key !== undefined) {
      const name = referenceKey(key);
      if (!refs.has(name)) refs.set(name, fragment(refUrlAngle ?? refUrl));
    } else if (label !== undefined) {
      if (image) continue;
      if (ref !== undefined) pending.push({ key: referenceKey(ref || label), line: from });
      const anchor = fragment(urlAngle ?? url);
      if (anchor) links.push({ anchor, line: from });
    } else if (tag !== undefined) {
      const attrs = new Map<string, string | undefined>();
      for (const entry of match[0].slice(tag.length + 1, -1).matchAll(attribute)) {
        const name = entry[1]!.toLowerCase();
        if (!attrs.has(name)) attrs.set(name, entry[2] ?? entry[3] ?? entry[4]);
      }
      const anchorId = attrs.get("id");
      if (anchorId) definitions.push({ anchor: anchorId, from, to: lineAt(at + match[0].length - 1) + 1 });
      const href = fragment(attrs.get("href"));
      if (tag.toLowerCase() === "a" && href) links.push({ anchor: href, line: from });
    } else if (id !== undefined) {
      definitions.push({ anchor: id, from, to: from + 1 });
    }
  }
  for (const { key, line } of pending) {
    const anchor = refs.get(key);
    if (anchor) links.push({ anchor, line });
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
