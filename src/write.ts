/**
 * `--dry-run` rendering.
 *
 * Originally lilmd's line-level mutation helpers (attribution in
 * THIRD_PARTY_NOTICES.md); the generic Markdown verbs were removed with the
 * ledger-only surface (ADR 0006), leaving only this diff renderer. The
 * single-hunk prefix/suffix scan it started from was replaced: every ledger
 * write except `status` touches two or three distant regions (索引, 已关闭,
 * 正文, 附录), and one hunk spanning all of them printed thousands of
 * unchanged lines as -/+ pairs (dogfood #26).
 */

type Op = { kind: " " | "-" | "+"; text: string };
export type PreviewInsertion = { before: number; count: number };
const CONTEXT = 3;

/** Reuse an insertion plan only if it describes the entire finalized diff. */
function insertionScript(old: string[], next: string[], inserts: readonly PreviewInsertion[]): { start: number; ops: Op[] } | undefined {
  if (inserts.length === 0) return undefined;
  const start = Math.max(0, inserts[0]!.before - CONTEXT);
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  const matchThrough = (end: number) => {
    while (i < end) {
      if (old[i] !== next[j++]) return false;
      if (i >= start) ops.push({ kind: " ", text: old[i]! });
      i++;
    }
    return true;
  };
  for (const { before, count } of inserts) {
    if (!Number.isInteger(before) || !Number.isInteger(count) || before < i || before > old.length || count <= 0 ||
        !matchThrough(before) || j + count > next.length) return undefined;
    for (let end = j + count; j < end; j++) ops.push({ kind: "+", text: next[j]! });
  }
  return matchThrough(old.length) && j === next.length ? { start, ops } : undefined;
}

/** Myers over the changed middle, with only the common lines a hunk can use. */
function editScript(old: string[], next: string[]): { start: number; ops: Op[] } {
  let head = 0;
  while (head < old.length && head < next.length && old[head] === next[head]) head++;
  if (head === old.length && head === next.length) return { start: 0, ops: [] };
  let tail = 0;
  while (
    tail < old.length - head && tail < next.length - head &&
    old[old.length - 1 - tail] === next[next.length - 1 - tail]
  ) tail++;
  const start = Math.max(0, head - CONTEXT);
  const before = old.slice(start, head).map((text): Op => ({ kind: " ", text }));
  const end = old.length - tail;
  const after = old.slice(end, end + CONTEXT).map((text): Op => ({ kind: " ", text }));
  const a = old.slice(head, end);
  const b = next.slice(head, next.length - tail);

  const n = a.length;
  const m = b.length;
  const max = n + m;
  // Each step keeps only its own window of V (k in -d..d), so memory is
  // O(D²) rather than O(D·(N+M)); past MAX_D edits the middle falls back to
  // one block of deletions and insertions (still correct, just coarse).
  const MAX_D = 2000;
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = false;
  for (let d = 0; d <= Math.min(max, MAX_D) && !found; d++) {
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)
        ? v[offset + k + 1]!
        : v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }
  if (!found) {
    return { start, ops: [
      ...before,
      ...a.map((text): Op => ({ kind: "-", text })),
      ...b.map((text): Op => ({ kind: "+", text })),
      ...after,
    ] };
  }

  // Walk the trace backwards to recover the script. trace[d] holds V for
  // k in -(d+1)..(d+1), stored at index k + d + 1.
  const middle: Op[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0 && (x > 0 || y > 0); d--) {
    const vd = trace[d]!;
    const at = (k: number) => vd[k + d + 1]!;
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const prevK = down ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      middle.push({ kind: " ", text: a[--x]! });
      y--;
    }
    if (d === 0) break;
    if (down) middle.push({ kind: "+", text: b[--y]! });
    else middle.push({ kind: "-", text: a[--x]! });
  }
  while (x > 0 && y > 0) {
    middle.push({ kind: " ", text: a[--x]! });
    y--;
  }
  middle.reverse();

  return { start, ops: [...before, ...middle, ...after] };
}

/**
 * A unified diff of two versions of a file, one hunk per changed region
 * with three lines of context (regions closer than that are merged, as in
 * `diff -u`). Returns "" when the versions are identical.
 */
export function unifiedDiff(
  old: string[],
  next: string[],
  path: string,
  /** False when the file has no final newline (both sides: writes keep it). */
  finalNewline = true,
  /** The file's line ending; CRLF content lines carry their `\r`. */
  eol: "\n" | "\r\n" = "\n",
  /** The file's BOM (U+FEFF) when it has one: it belongs to the first line. */
  bom = "",
  insertions?: readonly PreviewInsertion[],
): string {
  const { start: omitted, ops } = (insertions && insertionScript(old, next, insertions)) ?? editScript(old, next);
  if (ops.length === 0) return "";

  // Absolute line numbers (0-based), including the omitted common prefix.
  const oldAt: number[] = [];
  const newAt: number[] = [];
  let o = omitted;
  let nn = omitted;
  for (const op of ops) {
    oldAt.push(o);
    newAt.push(nn);
    if (op.kind !== "+") o++;
    if (op.kind !== "-") nn++;
  }

  // Group changed ops into hunks: [first, last] op indices incl. context.
  const hunks: [number, number][] = [];
  for (let i = 0; i < ops.length; i++) {
    if (ops[i]!.kind === " ") continue;
    let j = i;
    while (j + 1 < ops.length && ops[j + 1]!.kind !== " ") j++;
    const start = Math.max(0, i - CONTEXT);
    const end = Math.min(ops.length - 1, j + CONTEXT);
    const last = hunks.at(-1);
    if (last && start <= last[1] + 1) last[1] = end;
    else hunks.push([start, end]);
    i = j;
  }

  // Absolute paths already start with `/`; a naive `a/` prefix would print
  // a confusing `a//tmp/...`.
  const label = (side: string) => (path.startsWith("/") ? `${side}${path}` : `${side}/${path}`);
  const out = [`--- ${label("a")}`, `+++ ${label("b")}`];
  for (const [start, end] of hunks) {
    const slice = ops.slice(start, end + 1);
    const oldCount = slice.filter((op) => op.kind !== "+").length;
    const newCount = slice.filter((op) => op.kind !== "-").length;
    // `diff -u` convention: an empty side names the line *before* the hunk.
    const oldStart = oldCount === 0 ? oldAt[start]! : oldAt[start]! + 1;
    const newStart = newCount === 0 ? newAt[start]! : newAt[start]! + 1;
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    const NO_EOL = "\\ No newline at end of file";
    // One item per output line; `bare` marks the line that has no newline.
    type Item = { kind: "-" | "+" | " "; text: string; bare: boolean };
    const items: Item[] = [];
    slice.forEach((op, at) => {
      const k = start + at;
      const oldLast = !finalNewline && op.kind !== "+" && oldAt[k] === old.length - 1;
      const newLast = !finalNewline && op.kind !== "-" && newAt[k] === next.length - 1;
      // The BOM is not part of the parsed lines but is part of the first
      // line's bytes; without it `patch(1)` cannot find the context line in
      // a BOM file (round 14 black-box finding).
      const oldText = bom !== "" && oldAt[k] === 0 ? bom + op.text : op.text;
      const newText = bom !== "" && newAt[k] === 0 ? bom + op.text : op.text;
      // A context line that is last on only one side differs in its newline;
      // one that is first on only one side differs in its BOM. Either way it
      // is spelled as a removal plus an addition so `patch` can reproduce
      // both byte strings (round 14 review: a BOM-only first line moving).
      if (op.kind === " " && (oldLast !== newLast || oldText !== newText)) {
        items.push({ kind: "-", text: oldText, bare: oldLast }, { kind: "+", text: newText, bare: newLast });
      } else {
        items.push({ kind: op.kind, text: op.kind === "-" ? oldText : newText, bare: oldLast || newLast });
      }
    });
    // patch(1) accepts the no-newline marker only at the end of a side, so
    // within a run of changes all removals come before all additions.
    const ordered: Item[] = [];
    for (let i = 0; i < items.length;) {
      if (items[i]!.kind === " ") {
        ordered.push(items[i++]!);
        continue;
      }
      let j = i;
      while (j < items.length && items[j]!.kind !== " ") j++;
      // A loop, not `push(...run)`: a run can hold millions of lines, more
      // than a call's argument limit (RangeError on a ~20 MB compact).
      for (let at = i; at < j; at++) if (items[at]!.kind === "-") ordered.push(items[at]!);
      for (let at = i; at < j; at++) if (items[at]!.kind === "+") ordered.push(items[at]!);
      i = j;
    }
    // CRLF files: keep the `\r` so the diff applies to the real bytes.
    const cr = eol === "\r\n" ? "\r" : "";
    for (const item of ordered) {
      out.push(`${item.kind}${item.text}${item.bare ? "" : cr}`);
      if (item.bare) out.push(NO_EOL);
    }
  }
  return out.join("\n") + "\n";
}
