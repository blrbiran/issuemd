export type IdSpan = { start: number; end: number; suffix: string };
export const SPLIT_ID_LIMIT = 1000;

/** `span` (a row cell's id or range) covers the single id `id`. */
export function spanCovers(span: IdSpan, id: IdSpan): boolean {
  return span.suffix === id.suffix && span.start <= id.start && id.start <= span.end;
}

/** The first of `rows` whose id cell covers the id text `id`, if any. */
export function rowHolding<R extends { ids: readonly IdSpan[] }>(rows: readonly R[], id: string): R | undefined {
  const wanted = parseId(id);
  return wanted === undefined ? undefined : rows.find((row) => row.ids.some((span) => spanCovers(span, wanted)));
}

export type ExactId = { base: number; suffix: string };

export function parseExactId(value: string): ExactId | undefined {
  const match = /^(\d+)([a-z]?)$/.exec(value);
  if (!match) return undefined;
  const base = Number(match[1]);
  if (!Number.isSafeInteger(base) || base < 1) return undefined;
  return { base, suffix: match[2] };
}

export const exactKey = ({ base, suffix }: ExactId): string => `${base}${suffix}`;
export const singletonSpan = ({ base, suffix }: ExactId): IdSpan => ({ start: base, end: base, suffix });

export function parseId(value: string): IdSpan | undefined {
  const id = parseExactId(value);
  return id && singletonSpan(id);
}

/** The canonical owner of an issue frame, including a close-note key's issue prefix. */
export function frameIssueId(kind: string, key: string): ExactId | undefined {
  if (kind === "body" || kind === "criteria" || kind === "evidence" || kind === "record" || kind === "row") return parseExactId(key);
  if (kind !== "close-note") return undefined;
  const match = /^([^.]+)\.([1-9]\d*)$/.exec(key);
  return match && Number.isSafeInteger(Number(match[2])) ? parseExactId(match[1]!) : undefined;
}

export function parseIds(cell: string): IdSpan[] | undefined {
  const spans: IdSpan[] = [];
  for (const part of cell.split(/[,，、/]/)) {
    const token = part.trim();
    const range = /^(\d+)\s*[–~-]\s*(\d+)$/.exec(token);
    if (range) {
      const first = parseId(range[1]);
      const last = parseId(range[2]);
      if (!first || !last || first.start > last.start) return undefined;
      spans.push({ start: first.start, end: last.start, suffix: "" });
    } else {
      const id = parseId(token);
      if (!id) return undefined;
      spans.push(id);
    }
  }
  return spans;
}

export const idText = (id: IdSpan): string => `${id.start}${id.suffix}`;
export const compareIds = (a: IdSpan, b: IdSpan): number =>
  a.start - b.start || (a.suffix < b.suffix ? -1 : a.suffix > b.suffix ? 1 : 0);

/** A compact set of IDs with sorted disjoint intervals per suffix. */
export class IdSet {
  private readonly groups = new Map<string, IdSpan[]>();
  readonly count: bigint;

  constructor(spans: readonly IdSpan[]) {
    for (const span of [...spans].sort(compareIds)) {
      const group = this.groups.get(span.suffix) ?? [];
      const last = group.at(-1);
      if (last && span.start <= last.end + 1) {
        last.end = Math.max(last.end, span.end);
      } else {
        group.push({ ...span });
      }
      this.groups.set(span.suffix, group);
    }
    let count = 0n;
    for (const group of this.groups.values()) {
      for (const span of group) count += BigInt(span.end - span.start + 1);
    }
    this.count = count;
  }

  private overlapStart(group: readonly IdSpan[], start: number): number {
    let low = 0;
    let high = group.length;
    while (low < high) {
      const mid = low + Math.floor((high - low) / 2);
      if (group[mid].end < start) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  firstOverlap(span: IdSpan): number | undefined {
    const group = this.groups.get(span.suffix);
    if (!group) return undefined;
    const match = group[this.overlapStart(group, span.start)];
    return match && match.start <= span.end ? Math.max(match.start, span.start) : undefined;
  }

  *overlaps(span: IdSpan): Iterable<IdSpan> {
    const group = this.groups.get(span.suffix);
    if (!group) return;
    for (let at = this.overlapStart(group, span.start); at < group.length; at++) {
      const match = group[at]!;
      if (match.start > span.end) break;
      yield { start: Math.max(match.start, span.start), end: Math.min(match.end, span.end), suffix: span.suffix };
    }
  }

  has(id: IdSpan): boolean {
    return this.firstOverlap(id) !== undefined;
  }
}
