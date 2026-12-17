import {
  bodyLabels, bodyVisibility, criteriaBoundaryHints, criteriaCandidates, criteriaContinuation, criteriaDiagnosticView,
  criteriaOccurrencesFromLabelBlocks, isProseCriteriaSupplement, labelBlocksIn, mergeNearbyCriteria,
  relabelLine, type CriteriaOccurrence, type LabelBlock, type NearbyMerge,
} from "./ledger-edit.js";
import type { parseLedger } from "./ledger.js";
import { bodyBlocksFor } from "./document-index.js";
import { IdSet, idText, parseId } from "./issue-id.js";
import { shellQuote } from "./cli-text.js";
import { diagnosticVisibilityOf, fencesOf, visibilityOf } from "./body-scope.js";

function protectedHtml(body: string[]): (line: number) => boolean {
  const { html, rawText, unresolvedRawText } = diagnosticVisibilityOf(body);
  return (line) => unresolvedRawText || !!html[line - 1] || !!rawText[line - 1];
}

function boundaries(body: string[], offset: number, fenced: boolean[], visibility: ReturnType<typeof bodyVisibility>, blocks: LabelBlock[]) {
  const diagnostic = criteriaDiagnosticView(body);
  return criteriaContinuation(body, offset, fenced, visibility, blocks)?.line ??
    criteriaBoundaryHints(body, offset, fenced, visibility, blocks, diagnostic)[0]?.line ??
    criteriaCandidates(body, offset, fenced, visibility, diagnostic, blocks)[0]?.firstItemLine;
}

/** A requested repair must fix the issue, not just perform a nonempty edit. */
export function planScopedNearbyMerge(body: string[], offset: number, existing?: LabelBlock[]):
  { edit?: NearbyMerge; candidate?: string[] } | { line?: number; error: string } {
  const beforeFence = fencesOf(body).fenced;
  const beforeVisibility = visibilityOf(body, beforeFence);
  const blocks = existing ?? labelBlocksIn(body, 1, body.length, beforeFence, beforeVisibility);
  const boundary = boundaries(body, offset, beforeFence, beforeVisibility, blocks);
  if (boundary != null) return { line: boundary, error: `L${boundary}: an existing criteria boundary needs review before merging` };
  const plan = mergeNearbyCriteria(body, offset, blocks, true);
  if ("error" in plan) return plan;
  const { edit, applied } = plan;
  if (!edit || !applied || (!edit.canonical && !edit.removals.length)) {
    const remaining = criteriaSupplements(criteriaOccurrencesFromLabelBlocks(blocks, offset))[0];
    return remaining ? { line: remaining.line, error: `L${remaining.line}: no proven merge for **${remaining.label}**` } : {};
  }
  const isHtml = protectedHtml(body);
  const html = (edit.canonical ? [...edit.removals, edit.canonical] : edit.removals).find(({ line, count }) => {
    for (let at = line; at < line + count; at++) if (isHtml(at)) return true;
    return false;
  });
  if (html) return { line: offset + html.line, error: `L${offset + html.line}: a merge would edit text inside an HTML block` };
  const { body: candidate, blocks: after } = applied;
  if (edit.canonical && protectedHtml(candidate)(edit.canonical.line)) {
    return { error: "merging would put the canonical label inside an HTML block" };
  }
  const fenced = fencesOf(candidate).fenced;
  const visibility = visibilityOf(candidate, fenced);
  if (boundaries(candidate, offset, fenced, visibility, after) != null) {
    return { error: "merging would introduce an uncertain criteria boundary; review the body instead" };
  }
  const remaining = criteriaOccurrencesFromLabelBlocks(after, offset).find(({ kind, alreadyCovered }) => kind === "supplement" && !alreadyCovered);
  if (remaining) return { error: `merging would leave **${remaining.label}** outside the canonical criteria; review the body instead` };
  return { edit, candidate };
}

/** Reuse the exact ownership proof for selected writes and repair advice. */
export function criteriaRepairOwners(ledger: ReturnType<typeof parseLedger>): (id: string) => boolean {
  const counts = new Map<string, number>();
  const shared = [];
  for (const { ids } of ledger.rows.open) {
    if (ids.length !== 1 || ids[0]!.start !== ids[0]!.end) {
      for (const span of ids) shared.push(span);
      continue;
    }
    const id = idText(ids[0]!);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const others = new IdSet([...shared, ...ledger.rows.closed.flatMap(({ ids }) => ids), ...ledger.unreadable.flatMap(({ ids }) => ids ?? [])]);
  return (id) => counts.get(id) === 1 && bodyBlocksFor(ledger, id).length === 1 && !others.has(parseId(id)!);
}

/** The prose relabel may change one label, never its payload or diagnostic boundaries. */
export function preservesProseRelabel(before: string[], after: string[], original: LabelBlock[], line: number, next: string): boolean {
  if (protectedHtml(before)(line) || protectedHtml(after)(line)) return false;
  const fenced = fencesOf(after).fenced;
  const actual = labelBlocksIn(after, 1, after.length, fenced, visibilityOf(after, fenced));
  const wantedBlocks = original.map((block) => relabelBlock(block, block.line === line ? next : block.label));
  const actualBlocks = actual.map((block) => relabelBlock(block, block.label));
  const facts = (body: string[], blocks: LabelBlock[]) => {
    const fence = fencesOf(body).fenced;
    const visibility = visibilityOf(body, fence);
    const diagnostic = criteriaDiagnosticView(body);
    return [criteriaContinuation(body, 0, fence, visibility, blocks),
      criteriaBoundaryHints(body, 0, fence, visibility, blocks, diagnostic),
      criteriaCandidates(body, 0, fence, visibility, diagnostic, blocks)];
  };
  return JSON.stringify(wantedBlocks) === JSON.stringify(actualBlocks) && JSON.stringify(facts(before, original)) === JSON.stringify(facts(after, actual));
}

function relabelBlock({ line, inline, lines }: LabelBlock, label: string) {
  return { label, line, inline, payload: lines.slice(1) };
}

export type CriteriaRepair = { kind: "merge" } | { kind: "relabel"; label: string; next: string; occurrence?: number } | { kind: "review"; why: string };

export const criteriaSupplements = (occurrences: readonly CriteriaOccurrence[]) =>
  occurrences.filter(({ kind, alreadyCovered }) => kind === "supplement" && !alreadyCovered);

/** At most one verified repair action per body. It may still require the author's interpretation. */
export function nearbyCriteriaRepair(body: string[], offset: number, allowed: boolean, blocks = labelBlocksIn(body),
  uncovered = criteriaSupplements(criteriaOccurrencesFromLabelBlocks(blocks, offset))): CriteriaRepair {
  if (!allowed) return { kind: "review", why: "repair needs one open row and one body" };
  const prose = uncovered.find((item) => isProseCriteriaSupplement(item) && !/[（(]/u.test(item.label));
  if (prose) {
    const visible = [...bodyLabels(body, 1, body.length)];
    const used = new Set(visible.map(({ label }) => label));
    let next = "Explanation";
    for (let n = 2; used.has(next); n++) next = `Explanation ${n}`;
    const line = prose.line - offset;
    const matches = visible.filter(({ label }) => label === prose.label);
    const index = matches.findIndex((entry) => entry.line === line);
    const changed = relabelLine(body[line - 1]!, prose.label, next);
    if (index >= 0 && changed != null) {
      const after = body.slice();
      after[line - 1] = changed;
      const expected = visible.map((entry) => entry.line === line ? { label: next, line } : entry);
      if (JSON.stringify([...bodyLabels(after, 1, after.length)]) === JSON.stringify(expected) &&
          preservesProseRelabel(body, after, blocks, line, next)) {
        return { kind: "relabel", label: prose.label, next, ...(matches.length > 1 ? { occurrence: index + 1 } : {}) };
      }
    }
    return { kind: "review", why: "relabeling the prose would change a body or criteria boundary" };
  }
  const merged = planScopedNearbyMerge(body, offset, blocks);
  if ("error" in merged) return { kind: "review", why: merged.error };
  if (merged.candidate) return { kind: "merge" };
  return { kind: "review", why: "no lossless mechanical repair was found" };
}

export function formatNearbyCriteriaRepair(repair: CriteriaRepair, file: string, id: string): string {
  const path = file === "-" ? "FILE" : shellQuote(file.startsWith("-") ? `./${file}` : file);
  if (repair.kind === "merge") return `Preview the scoped merge: issuemd sync ${path} --merge-nearby --ids ${id} --dry-run (preview only).`;
  if (repair.kind === "relabel") {
    const occurrence = repair.occurrence === undefined ? "" : ` --occurrence ${repair.occurrence}`;
    const from = `--relabel${repair.label.startsWith("-") ? "=" : " "}${shellQuote(repair.label)}`;
    return `If **${repair.label}** is explanatory prose, preview: issuemd body ${path} ${id} ${from} --to ${shellQuote(repair.next)}${occurrence} --dry-run (preview only). If it is criteria, write the intended items under the canonical criteria label.`;
  }
  return `Review the criteria by hand (${repair.why}); preserve the original body text.`;
}
