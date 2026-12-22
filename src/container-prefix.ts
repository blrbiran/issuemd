/** Source cursor for Markdown container prefixes. A tab can be partly consumed by a quote or list. */
class PrefixCursor {
  private at = 0;
  private column = 0;
  private tab = 0;
  private thematicTail?: { from: number; third: number; marker: string | undefined };
  constructor(private readonly line: string) {}

  private space(max: number): number {
    let count = 0;
    while (count < max) {
      if (this.tab === 0) {
        const char = this.line[this.at];
        if (char !== " " && char !== "\t") break;
        this.at++;
        this.tab = char === " " ? 1 : 4 - this.column % 4;
      }
      const take = Math.min(this.tab, max - count);
      this.tab -= take;
      count += take;
      this.column += take;
    }
    return count;
  }

  blank(): boolean { return this.at === this.line.length; }

  onlySpace(): boolean {
    if (this.blank()) return true;
    paddingToEnd.lastIndex = this.at;
    return paddingToEnd.test(this.line);
  }

  listIndent(width: number): boolean {
    const { at, column, tab } = this;
    if (this.space(width) === width) return true;
    if (!this.blank()) {
      this.at = at;
      this.column = column;
      this.tab = tab;
    }
    return false;
  }

  quote(): boolean {
    const { at, column, tab } = this;
    this.space(3);
    if (!this.tab && this.line[this.at] === ">") {
      this.at++;
      this.column++;
      this.space(1);
      return true;
    }
    this.at = at;
    this.column = column;
    this.tab = tab;
    return false;
  }

  list(paragraph: boolean): { width: number; empty?: true } | undefined {
    const { at, column, tab } = this;
    const indent = this.space(3);
    item.lastIndex = this.at;
    const marker = !this.tab ? item.exec(this.line)?.[0] : undefined;
    if (marker && (!paragraph || !/^\d/.test(marker) || /^1[.)]$/.test(marker)) &&
        !(marker.length === 1 && marker !== "+" && this.thematic(marker))) {
      this.at += marker.length;
      this.column += marker.length;
      const afterMarkerAt = this.at;
      const afterMarkerCol = this.column;
      const padding = this.space(5);
      if (this.onlySpace()) {
        if (!paragraph) {
          this.at = this.line.length;
          this.tab = 0;
          return { width: indent + marker.length + 1, empty: true };
        }
      } else if (padding) {
        if (padding <= 4) return { width: indent + marker.length + padding };
        this.at = afterMarkerAt;
        this.column = afterMarkerCol;
        this.tab = 0;
        this.space(1);
        return { width: indent + marker.length + 1 };
      }
    }
    this.at = at;
    this.column = column;
    this.tab = tab;
    return undefined;
  }

  private thematic(marker: string): boolean {
    // A thematic break consumes the rest of the line. Determine its possible
    // suffix once, even if the line opens many nested list items.
    if (!this.thematicTail) {
      let from = this.line.length - 1, third = -1, count = 0;
      let actual: string | undefined;
      for (; from >= 0; from--) {
        const char = this.line[from]!;
        if (char === " " || char === "\t") continue;
        actual ??= char;
        if (char !== actual) break;
        if (++count === 3) third = from;
      }
      this.thematicTail = { from, third, marker: actual };
    }
    const tail = this.thematicTail;
    return tail.marker === marker && this.at > tail.from && this.at <= tail.third;
  }

  text(): string {
    // Leave subsequent literal characters at their original offset. Expand
    // only the prefix needed to decide indentation at the absolute tab stop.
    const indent = this.space(4);
    return " ".repeat(indent + this.tab) + this.line.slice(this.at);
  }
}

const item = /(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)/y;
const paddingToEnd = /[ \t]*$/y;

/** Cheap prefilter; only OrderedContainers decides whether the item opens. */
export const emptyItemCandidate = (line: string): boolean =>
  /^[ \t]*(?:[-*+>]|\d{1,9}[.)])/.test(line) && /(?:^|[ \t>])(?:[-*+]|\d{1,9}[.)])[ \t]*$/.test(line);

/** The actual order matters: list > quote is not quote > list. */
export class OrderedContainers {
  private readonly stack: (number | "quote")[] = [];
  private readonly quotes: number[] = [];
  private pendingEmpty?: number;

  read(line: string, paragraph: boolean, literalDepth: number | undefined) {
    const cursor = new PrefixCursor(line);
    let depth = 0;
    let quoted = 0;
    const pending = this.pendingEmpty;
    this.pendingEmpty = undefined;
    // Blank input ends an item that has not received its first block. It
    // can still leave its enclosing list/quote containers open.
    const blankDepth = () => Math.min(this.quotes[quoted] ?? this.stack.length, pending ?? this.stack.length);
    for (; depth < this.stack.length; depth++) {
      // At EOF (including a short blank) jump the entire list suffix. Only
      // a missing quote can end such a continuation.
      if (cursor.blank()) { depth = blankDepth(); break; }
      const frame = this.stack[depth]!;
      if (frame === "quote") {
        if (!cursor.quote()) break;
        quoted++;
      } else {
        // Mismatch must leave the cursor at the previous container's start.
        if (!cursor.listIndent(frame)) {
          if (cursor.blank()) { depth = blankDepth(); break; }
          return this.open(cursor, depth, quoted, false);
        }
      }
    }
    if (pending !== undefined && cursor.onlySpace()) depth = Math.min(depth, pending);
    if (literalDepth !== undefined && depth >= literalDepth) {
      return { text: cursor.text(), depth, continued: true, opened: false, emptyItem: false };
    }
    return this.open(cursor, depth, quoted, paragraph && depth === this.stack.length);
  }

  private open(cursor: PrefixCursor, depth: number, quoted: number, paragraph: boolean) {
    let opened = false;
    this.stack.length = depth;
    this.quotes.length = quoted;
    while (!cursor.blank()) {
      if (cursor.quote()) {
        this.quotes.push(this.stack.length);
        this.stack.push("quote");
      } else {
        const item = cursor.list(paragraph && !opened);
        if (item === undefined) break;
        if (item.empty) this.pendingEmpty = this.stack.length;
        this.stack.push(item.width);
      }
      opened = true;
    }
    return { text: cursor.text(), depth: this.stack.length, continued: false, opened, emptyItem: this.pendingEmpty !== undefined };
  }
}
