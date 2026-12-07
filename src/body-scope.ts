/**
 * One array of body lines, its derived markdown facts, computed once.
 *
 * `check` analyses every body through a dozen helpers (`bodyLabels`,
 * `labelBlocksIn`, `criteriaContinuation`, `criteriaBoundaryHints`,
 * `criteriaCandidates`, `criteriaOccurrences`, …). Each used to derive its
 * own fence state, its own comment/visibility view and its own label blocks
 * from the same lines: round 60 measured ~25 fence scans per body.
 *
 * Everything here is keyed on the *array identity* of the lines (and, for the
 * range-scoped helpers, on the exact range). That is the same lifetime the
 * `WeakMap` caches in `ledger.ts` already use: a caller that slices fresh
 * lines gets its own entry, and a caller that passes its own `fenced` /
 * `visibility` arrays gets a fresh derivation rather than a stale hit.
 *
 * This module only imports `scan.ts`, so `ledger-edit.ts` can use it without
 * a cycle.
 *
 * @internal
 */

import { scanFences, bodyVisibility, type FenceScan, type BodyVisibility } from "./scan.js";
import { htmlBlockLines } from "./ledger.js";

type Lines = readonly string[];

type FenceEntry = { scan: FenceScan; visibility?: BodyVisibility };

const fences = new WeakMap<Lines, FenceEntry>();

/** `scanFences(lines, true)` with fresh list and fence state, once per array. */
export function fencesOf(lines: string[]): FenceScan {
  let entry = fences.get(lines);
  if (!entry) {
    entry = { scan: scanFences(lines, true) };
    fences.set(lines, entry);
  }
  return entry.scan;
}

/** `bodyVisibility(lines, fenced)`, reused when `fenced` is this array's own. */
export function visibilityOf(lines: string[], fenced: boolean[]): BodyVisibility {
  const entry = fences.get(lines);
  if (!entry || fenced !== entry.scan.fenced) return bodyVisibility(lines, fenced);
  return entry.visibility ??= bodyVisibility(lines, fenced);
}

type DiagnosticEntry = { rawText: boolean[]; unresolvedRawText: boolean; diagnosticFenced: boolean[]; diagnosticVisibility: BodyVisibility; html: boolean[] };
const diagnosticViews = new WeakMap<Lines, DiagnosticEntry>();

/**
 * The raw-text-aware diagnostic projection of one body (the 8-pass
 * `<pre>`/`<script>`/… mask in `ledger-edit.ts`), built once per array.
 * `checkBodies` asks for it once per body; `criteriaCandidates` and
 * `criteriaBoundaryHints` used to ask again through their own call sites.
 */
export function diagnosticVisibilityOf(lines: string[]): DiagnosticEntry {
  let view = diagnosticViews.get(lines);
  if (!view) {
    view = computeDiagnosticVisibility(lines);
    diagnosticViews.set(lines, view);
  }
  return view;
}

function computeDiagnosticVisibility(lines: string[]): DiagnosticEntry {
  const rawText = Array(lines.length).fill(false) as boolean[];
  let unresolvedRawText = false;
  for (let pass = 0; pass < 8; pass++) {
    const currentFenced = scanFences(lines, true, rawText).fenced;
    const currentLines = lines.map((line, index) => rawText[index] ? "" : line);
    const currentVisibility = bodyVisibility(currentLines, currentFenced);
    let rawTag: string | undefined;
    let changed = false;
    for (let index = 0; index < lines.length; index++) {
      if (rawText[index]) continue;
      const text = lines[index]!;
      if (!rawTag && !currentFenced[index] && !currentVisibility.hidden[index]) {
        const open = /^ {0,3}<(pre|script|style|textarea)(?=[\s/>])/iu.exec(text);
        if (open) rawTag = open[1]!.toLowerCase();
      }
      if (!rawTag) continue;
      rawText[index] = true;
      changed = true;
      if (new RegExp(`</${rawTag}\\s*>`, "iu").test(text)) rawTag = undefined;
    }
    unresolvedRawText = changed && pass === 7;
    if (!changed) break;
  }
  const diagnosticLines = lines.map((line, index) => rawText[index] ? "" : line);
  const diagnosticFenced = scanFences(diagnosticLines, true).fenced;
  const diagnosticVisibility = bodyVisibility(diagnosticLines, diagnosticFenced);
  const html = htmlBlockLines(diagnosticLines, diagnosticFenced);
  return { rawText, unresolvedRawText, diagnosticFenced, diagnosticVisibility, html };
}

type RangeEntry<T> = Map<string, { fenced: boolean[]; visibility: BodyVisibility; value: T }>;
const ranges = new WeakMap<Lines, RangeEntry<unknown>>();

/**
 * Memoize one range-scoped derivation of `lines`. The value is served only
 * when the same `fenced` and `visibility` arrays come back, so a caller with
 * a different mask never sees another caller's answer.
 */
export function rangeMemo<T>(
  lines: readonly string[],
  start: number,
  end: number,
  fenced: boolean[],
  visibility: BodyVisibility,
  compute: () => T,
): T {
  const key = `${start}:${end}`;
  let cache = ranges.get(lines) as RangeEntry<T> | undefined;
  if (!cache) {
    cache = new Map();
    ranges.set(lines, cache as RangeEntry<unknown>);
  }
  const hit = cache.get(key);
  if (hit && hit.fenced === fenced && hit.visibility === visibility) return hit.value;
  const value = compute();
  cache.set(key, { fenced, visibility, value });
  return value;
}