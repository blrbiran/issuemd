import type { AllocationCitation } from "./issue-allocation.js";
import type { IdSpan } from "./issue-id.js";

function heap<T>(less: (a: T, b: T) => boolean) {
  const items: T[] = [];
  return {
    first: () => items[0],
    add(value: T) {
      let i = items.length;
      items.push(value);
      while (i > 0) {
        const parent = Math.floor((i - 1) / 2);
        if (!less(value, items[parent]!)) break;
        items[i] = items[parent]!;
        i = parent;
      }
      items[i] = value;
    },
    remove() {
      const top = items[0];
      const last = items.pop();
      if (!items.length || last === undefined) return top;
      let i = 0;
      while (i * 2 + 1 < items.length) {
        const left = i * 2 + 1;
        const right = left + 1;
        const child = right < items.length && less(items[right]!, items[left]!) ? right : left;
        if (!less(items[child]!, last)) break;
        items[i] = items[child]!;
        i = child;
      }
      items[i] = last;
      return top;
    },
  };
}

type Range = { span: IdSpan; group: number; order: number; archived?: AllocationCitation["archived"] };

/**
 * Auto allocation queries bare IDs in ascending order. Admit each interval
 * once when reached and retire expired intervals lazily. Prefer the first
 * matching row and span in source order (including overlaps), not the longest
 * merged range: the exact span controls how far a single allocation jumps.
 */
export function allocationCitations() {
  let order = 0;
  const waiting = heap<Range>((a, b) => a.span.start < b.span.start);
  const active = heap<Range>((a, b) => a.group < b.group || a.group === b.group && a.order < b.order);
  return {
    add(rows: readonly AllocationCitation[], group: number) {
      for (const { ids, archived } of rows) for (const span of ids ?? []) {
        if (span.suffix === "") waiting.add({ span, group, order: order++, archived });
      }
    },
    at(id: number): AllocationCitation | undefined {
      for (let first = waiting.first(); first && first.span.start <= id; first = waiting.first()) {
        waiting.remove();
        if (first.span.end >= id) active.add(first);
      }
      for (let first = active.first(); first; first = active.first()) {
        if (first.span.end >= id) return { ids: [first.span], archived: first.archived };
        active.remove();
      }
    },
  };
}
