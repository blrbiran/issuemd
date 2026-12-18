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
 */

import { bodyView, bodyVisibility, type FenceScan, type BodyVisibility } from "./scan.js";

type Lines = readonly string[];

/** The body view's fences (`fencedLines(lines, true)`), once per array. */
export function fencesOf(lines: string[]): FenceScan {
  return bodyView(lines).scan;
}

const visibilities = new WeakMap<Lines, BodyVisibility>();

/** `bodyVisibility(lines, fenced)`, reused when `fenced` is this array's own. */
export function visibilityOf(lines: string[], fenced: boolean[]): BodyVisibility {
  if (fenced !== fencesOf(lines).fenced) return bodyVisibility(lines, fenced);
  let visibility = visibilities.get(lines);
  if (!visibility) {
    visibility = bodyVisibility(lines, fenced);
    visibilities.set(lines, visibility);
  }
  return visibility;
}
