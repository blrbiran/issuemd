import { HTML_BLOCK_TAGS, matchHeading, type Heading } from "./scan.js";

/** A document-level scanner for size reporting, independent of ledger parsing. */
export function scanSizeHeadings(lines: string[]): { headings: Heading[]; unclosedAt?: number } {
  const headings: Heading[] = [];
  let fence: { char: string; len: number; margin: number; line: number } | undefined;
  let listMargin = 0;
  let block: { end: RegExp; line: number; blank: boolean } | undefined;
  const rawTags = new Set(["pre", "script", "style", "textarea"]);
  for (let index = 0; index < lines.length; index++) {
    const line = index === 0 ? lines[index]!.replace(/^﻿/u, "") : lines[index]!;
    if (block) {
      if (block.blank && /^[ \t]*$/u.test(line)) block = undefined;
      else {
        if (!block.blank && block.end.test(line)) block = undefined;
        continue;
      }
    }
    const leading = /^[ \t]*/u.exec(line)![0];
    let indent = 0;
    for (const char of leading) indent += char === "\t" ? 4 - indent % 4 : 1;
    const text = line.slice(leading.length);
    if (fence && fence.margin > indent && text) fence = undefined;
    if (!fence && text && indent < listMargin) listMargin = 0;
    const margin = fence?.margin ?? listMargin;
    const delimiter = indent >= margin && indent - margin <= 3 ? /^(`{3,}|~{3,})([\s\S]*)$/u.exec(text) : null;
    if (fence) {
      if (delimiter && delimiter[1]![0] === fence.char && delimiter[1]!.length >= fence.len && /^[ \t]*$/u.test(delimiter[2]!)) fence = undefined;
      continue;
    }
    if (delimiter && !(delimiter[1]!.startsWith("`") && delimiter[2]!.includes("`"))) {
      fence = { char: delimiter[1]![0]!, len: delimiter[1]!.length, margin, line: index + 1 };
      continue;
    }
    if (/^ {0,3}<!--/u.test(line)) {
      if (!line.includes("-->")) block = { end: /-->/u, line: index + 1, blank: false };
      continue;
    }
    const special = /^ {0,3}(<!\[CDATA\[|<\?|<![A-Z])/u.exec(line);
    if (special) {
      const end = special[1] === "<![CDATA[" ? /\]\]>/u : special[1] === "<?" ? /\?>/u : />/u;
      if (!end.test(line.slice(special[0].length))) block = { end, line: index + 1, blank: false };
      continue;
    }
    const tag = /^ {0,3}<(\/)?([a-z][a-z0-9-]*)(?=[ \t/>]|$)/iu.exec(line);
    if (tag) {
      const name = tag[2]!.toLowerCase();
      const standalone = /^ {0,3}<\/?[a-z][a-z0-9:-]*(?:[ \t]+[^<>]*)?\/?>[ \t]*$/iu.test(line);
      // `<pre/>` is no raw-text opener (CommonMark type 1 needs space, tab, `>` or EOL).
      if (rawTags.has(name) && (tag[1] || line[tag[0].length] !== "/")) {
        const end = new RegExp(`</${name}\\s*>`, "iu");
        if (!tag[1] && !end.test(line)) block = { end, line: index + 1, blank: false };
        continue;
      }
      if (HTML_BLOCK_TAGS.has(name) || standalone) {
        block = { end: /$a/u, line: index + 1, blank: true };
        continue;
      }
    }
    if (indent - listMargin <= 3) {
      const item = /^(?:[-*+]|\d{1,9}[.)])( {1,4})(?=\S)/u.exec(text);
      if (item) listMargin = indent + item[0].length;
    }
    const heading = matchHeading(line, index + 1);
    if (heading && heading.level <= 2) headings.push(heading);
  }
  const unclosedAt = fence?.line ?? (block && !block.blank ? block.line : undefined);
  return { headings, ...(unclosedAt == null ? {} : { unclosedAt }) };
}
