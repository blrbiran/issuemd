import { createHash } from "node:crypto";
import type { CompactIntentItem } from "./compact-intent.js";
import { reuseAfter, reuseReport, uniqueArchiveClaims, reliedPointers, type ReuseSnapshot } from "./archive-edit-plans.js";
import { absentWithCode, companionRemedy } from "./absent-companion.js";
import { archiveFrameHeading, compatibilityFrameIdentities, frameIdentityKey, materializedFrameIdentities, payloadSha, assertArchiveFrame, type FrameInput, type ParsedArchive } from "./archive-file.js";
import { clip, LEDGER } from "./cli-text.js";
import {
  applyEvidencePlans, applyPointerRuns, comparable, compareRoundOrder, conservationProblem, evidenceSwaps,
  planEvidenceMove, reuseEvidenceRuns, REVIEW_HEAD_WITHOUT_ORDER, roundBlocks, type EvidencePlan, type PlannedRun, type PointerRestoration,
  type RoundBlock, type RoundOrder,
} from "./compaction.js";
import { freedIdList, movesFreeNothing } from "./drop.js";
import { idText, spanCovers } from "./issue-id.js";
import { bodyBlocks, inPlaceMarkers, inPlacePointerLabels, parseArchivedMarker, parseLedger, POINTER_LABEL_LINE, structuralView } from "./ledger.js";
import { spanText } from "./ledger-read.js";
import { testStage } from "./io.js";
import { ledgerVocabulary } from "./vocabulary.js";

const thousands = (value: number) => value.toLocaleString("en-US");
/** Logical payload bytes, before a reusable frame splits an otherwise continuous run. */
export const evidencePayloadBytes = ({ runs }: Pick<EvidencePlan, "runs">): number =>
  runs.reduce((sum, { payload }) => sum + Buffer.byteLength(payload.join("\n")), 0);
const orderText = (order: RoundOrder) => [order.round != null ? `round ${order.round}` : undefined, order.date].filter(Boolean).join(", ");

export function unorderedPair(plan: EvidencePlan): string {
  // Only the blocks the ranking had to order (round 38 rule 4): kept
  // may-be-newer blocks and stamped rounds play no part in the failure.
  const blocks = [...(plan.unorderedBlocks ?? [])].sort((a, b) => a.from - b.from);
  const shown = (block: RoundBlock) => `**${block.label}** (L${block.line}, ${orderText(block.order) || "no date or round number"})`;
  const pairs: { forward?: string; reverse?: string; apart?: string } = {};
  for (let a = 0; a < blocks.length; a++) {
    for (let b = a + 1; b < blocks.length; b++) {
      const [x, y] = [blocks[a]!, blocks[b]!];
      if (!comparable(x.order, y.order)) pairs.apart ??= `${shown(x)} and ${shown(y)} cannot be compared`;
      else if (compareRoundOrder(x.order, y.order) < 0) pairs.forward ??= `${shown(x)} before ${shown(y)}`;
      else if (compareRoundOrder(x.order, y.order) > 0) pairs.reverse ??= `${shown(x)} before ${shown(y)}`;
    }
  }
  if (pairs.forward && pairs.reverse) return `${pairs.forward} is in document order but ${pairs.reverse} is reversed`;
  return pairs.apart ?? "its round blocks cannot be ordered";
}

/** Round 38 §4.3: the dry-run's `order:` value for a plan. */
export function orderLine(plan: EvidencePlan): string {
  switch (plan.order) {
    case "inferred-forward": return "inferred (document order)";
    case "inferred-reverse": return "inferred (reverse document order)";
    case "unordered": return `unordered (${plan.orderReason ?? "no evidence"})`;
    default: return plan.order ?? "";
  }
}

/** Consume same-name locations in source order; repeated labels do not require rescans. */
function occurrenceLocator<T extends { label: string }>(items: readonly T[], position: (item: T) => number, used: Set<number>) {
  const byName = new Map<string, { items: T[]; next: number }>();
  for (const item of items) {
    const group = byName.get(item.label);
    if (group) group.items.push(item);
    else byName.set(item.label, { items: [item], next: 0 });
  }
  return (label: string): T | undefined => {
    const group = byName.get(label);
    while (group && group.next < group.items.length) {
      const item = group.items[group.next++]!;
      const at = position(item);
      if (!used.has(at)) {
        used.add(at);
        return item;
      }
    }
    return undefined;
  };
}

/** Spec §5.5: one id's preview lines (moves with excerpts, keeps, skips, total). */
function evidencePreview(ledger: ReturnType<typeof parseLedger>, plan: EvidencePlan): string[] {
  const { id, retainedSpans } = plan;
  const { blocks, stops, unorderedHeads } = plan.partition;
  // Round 39 §4.5: with no round block, only review heads that carry no order, there is nothing "parsed".
  const orderShown = blocks.length === 0 && unorderedHeads.length > 0 ? "unordered review heads" : orderLine(plan);
  const out: string[] = plan.order ? [`#${id} order: ${orderShown}`] : [];
  // #332: a round written by several appends stays whole; name it once.
  for (const round of plan.rounds ?? []) out.push(`#${id} note: ${round.key} spans ${round.appends} appends and stays whole`);
  for (const run of plan.runs) {
    for (const block of run.blocks) {
      const text = ledger.lines.slice(block.from, block.to);
      const bytes = Buffer.byteLength(text.join("\n"));
      const order = orderText(block.order);
      out.push(`#${id} move L${block.from + 1}-L${block.to} (${text.length} lines, ${thousands(bytes)} bytes) **${block.label}**${order ? ` [${order}]` : ""}`);
      // First non-blank prose: the text after the label, else the next non-blank line.
      let at = 0;
      let excerpt = text[0]!.replace(/^\s*\*\*.*?\*\*\s*[：:]?\s*/u, "").trim();
      if (excerpt === "") {
        at = text.findIndex((line, index) => index > 0 && line.trim() !== "");
        excerpt = at > 0 ? text[at]!.trim() : "";
      }
      if (excerpt !== "") out.push(`     | ${clip(excerpt, 120)}`);
      const more = at < 0 ? 0 : text.length - at - 1;
      const tail = [
        more > 0 ? `… ${more} more lines` : "",
        block.riding.length > 0 ? `riding labels: ${block.riding.map((label) => `**${label}**`).join(", ")}` : "",
      ].filter(Boolean).join("; ");
      if (tail) out.push(`     | ${tail}`);
    }
  }
  const usedBlocks = new Set<number>();
  const usedStops = new Set<number>();
  const isStop = (reason: string) => reason === "stop label" || reason === "structural label";
  const takeStop = occurrenceLocator(stops, ({ line }) => line, usedStops);
  const takeUnordered = occurrenceLocator(unorderedHeads, ({ line }) => line, usedStops);
  const takeBlock = occurrenceLocator(blocks, ({ from }) => from, usedBlocks);
  const location = (from: number, to: number) => to - from > 1 ? `L${from + 1}-L${to}` : `L${from + 1}`;
  const where = (label: string, reason: string, span?: { from: number; to: number }) => {
    if (span) {
      const stop = isStop(reason);
      if (stop) usedStops.add(span.from + 1);
      else usedBlocks.add(span.from);
      const bytes = Buffer.byteLength(ledger.lines.slice(span.from, span.to).join("\n"));
      return `${stop ? `L${span.from + 1}` : location(span.from, span.to)} (${thousands(bytes)} bytes)`;
    }
    const single = isStop(reason) ? takeStop : reason === REVIEW_HEAD_WITHOUT_ORDER ? takeUnordered : undefined;
    const line = single?.(label)?.line;
    if (line !== undefined) return `L${line}`;
    const found = takeBlock(label);
    return found ? location(found.from, found.to) : "";
  };
  for (const [index, { label, reason }] of plan.kept.entries()) out.push(`#${id} keep ${where(label, reason, retainedSpans?.[index])} **${label}** [${reason}]`);
  for (const { label, reason } of plan.skipped) out.push(`#${id} skip ${where(label, reason)} **${label}** [${reason}]`);
  const moving = plan.runs.reduce((count, run) => count + run.blocks.length, 0);
  const bytes = plan.runs.reduce((sum, run) => sum + Buffer.byteLength(run.payload.join("\n")), 0);
  if (retainedSpans) out.push(`#${id} no rounds moved: --keep protections are in addition to --keep-latest; see retained blocks above`);
  out.push(`#${id} total: move ${moving} blocks in ${plan.runs.length} runs, ${thousands(bytes)} bytes; keep ${plan.kept.length}; skip ${plan.skipped.length}`);
  return out;
}

/** Existing labels still visible after the move, excluding newly written pointers. */
/** Newly visible evidence markers in the serialized preview, in document order. */
export function previewEvidencePointers(before: ReturnType<typeof parseLedger>, after: ReturnType<typeof parseLedger>) {
  const identity = ({ id, sha16 }: { id: string; sha16: string }) => `${id}\0${sha16}`;
  const live = (ledger: ReturnType<typeof parseLedger>) => inPlaceMarkers(ledger)
    .filter(({ inKeptBody, kind }) => kind === "evidence" && !inKeptBody);
  const known = new Set(live(before).map(identity));
  const labels = inPlacePointerLabels(after);
  return live(after).flatMap((marker) => {
    if (known.has(identity(marker))) return [];
    const { id, sha16, line } = marker;
    const label = labels.get(line);
    const match = label === undefined ? null : POINTER_LABEL_LINE.exec(after.lines[label - 1]!);
    return match ? [{ id, k: Number(match[1] ?? 1), line, key: id, sha16 }] : [];
  });
}

function retainedLabels({ partition, runs }: EvidencePlan): string[] {
  const labels: string[] = [];
  let next = 0;
  for (const [line, name] of partition.labels) {
    while (next < runs.length && runs[next]!.to <= line) next++;
    if (next === runs.length || line < runs[next]!.from) labels.push(name);
  }
  return labels;
}

/** Spec §5.5 `--json` item: runs with full text and visible side effects. */
function evidenceItem(ledger: ReturnType<typeof parseLedger>, plan: EvidencePlan) {
  return {
    id: plan.id,
    runs: plan.runs.map((run: PlannedRun) => ({
      from: run.from + 1, to: run.to, lines: run.payload.length, bytes: Buffer.byteLength(run.payload.join("\n")), sha256: run.sha256,
      blocks: run.blocks.map((block) => ({ label: block.label, order: block.order, riding: block.riding, lines: ledger.lines.slice(block.from, block.to),
        ...plan.roundMembership?.get(block) })),
    })),
    kept: plan.kept,
    skipped: plan.skipped,
    ...(plan.runs.length ? { retainedLabels: retainedLabels(plan) } : {}),
    ...(plan.order ? { order: plan.order } : {}),
    ...(plan.rounds ? { rounds: plan.rounds } : {}),
    ...(plan.orderReason ? { orderReason: plan.orderReason } : {}),
    ...(plan.unordered ? { unordered: true } : {}),
    ...(plan.roundSplit ? { roundSplit: plan.roundSplit } : {}),
    ...(plan.freed ? { skip: { reason: FREED_REASON, ids: plan.freed } } : {}),
  };
}

/** Aggregate the same items the JSON receipt exposes. */
export function evidenceBatch(items: ReturnType<typeof evidenceItem>[]) {
  const totals = { ids: [] as string[], runs: 0, bytes: 0, skipped: 0 };
  let kept = 0;
  for (const item of items) {
    if (item.runs.length > 0) {
      totals.ids.push(item.id);
      totals.runs += item.runs.length;
      for (const run of item.runs) totals.bytes += run.bytes;
    } else if (!item.unordered && !item.skip && !item.roundSplit && item.skipped.length === 0) {
      kept++;
    }
    totals.skipped += item.skipped.length + Number(!!(item.unordered || item.skip || item.roundSplit));
  }
  const ids = totals.ids.length > 0 ? totals.ids.map((id) => `#${id}`).join(", ") : "no ids";
  const line = `batch: move ${thousands(totals.bytes)} bytes in ${totals.runs} runs from ${ids}; kept ${kept} ids unchanged; skipped ${totals.skipped}\n`;
  return { totals, line };
}

/** The `--json` reason for an id skipped because its move would free reserved ids. */
export const FREED_REASON = "would free referenced ids";

/** The archive's frames, for the freed-id check. */
type ArchivedFrames = () => ParsedArchive["frames"];

/**
 * `--keep-latest N` over every open issue (shared by `body --all-open`,
 * `compact --bodies` and `check`'s compaction report): merged rows, unordered
 * ids and ids whose move would free reserved ids (round 37 §15.2) are skipped
 * and named in `notes`; an unordered or freeing id's plan stays in `plans`,
 * with no runs, for its `--json` item. The freed-id check is incremental, in
 * plan order, so the accepted runs together never free an id. `pending`:
 * frames an earlier part of the same run (compact) will publish. `archived`
 * reads the archive's frames for that check, only when it needs them (a
 * write planner passes its snapshot's reader, `check` the archive file's).
 */
export function planAllOpenEvidence(ledger: ReturnType<typeof parseLedger>, keepLatest: number, keep: string[], pending: FrameInput[],
  archived: ArchivedFrames):
  { plans: EvidencePlan[]; notes: string[] } | { error: string; code: number } {
  const plans: EvidencePlan[] = [];
  const notes: string[] = [];
  const bodies = bodyBlocks(ledger);
  const bodyIds = new Set(bodies.map((body) => idText(body.id)));
  const unmatched = new Set(keep);
  for (const row of ledger.rows.open) {
    const single = row.ids.length === 1 && row.ids[0]!.start === row.ids[0]!.end;
    if (!single) {
      // Only a row with rounds to move has anything to skip (parked item 3).
      const hasRounds = bodies
        .filter((body) => row.ids.some((span) => spanCovers(span, body.id)))
        .some((body) => roundBlocks(ledger, idText(body.id)).blocks.length > 0);
      if (hasRounds) notes.push(`#${row.ids.map(spanText).join(", ")} skip: the ids share open row L${row.line}; split it first (issuemd split ${LEDGER} ID)`);
      continue;
    }
    const id = spanText(row.ids[0]!);
    if (!bodyIds.has(id)) continue;
    const planned = planEvidenceMove(ledger, id, { keepLatest, keep }, true);
    if ("error" in planned) return planned;
    if (unmatched.size > 0) for (const label of planned.partition.labels.values()) unmatched.delete(label);
    if (planned.unordered) {
      notes.push(`#${id} order: ${orderLine(planned)}`);
      notes.push(`#${id} skip: unordered — ${unorderedPair(planned)}; move its rounds by name: issuemd body ${LEDGER} ${id} --to-archive --block LABEL`);
      plans.push(planned);
      continue;
    }
    if (planned.roundSplit) {
      const { key, groups } = planned.roundSplit;
      const span = groups > 1 ? ` spans ${groups} non-adjacent appends and` : ":";
      notes.push(`#${id} skip: ${key}${span} --keep-latest would move only part of it; ` +
        `keep them together (a larger N) or move blocks by name: issuemd body ${LEDGER} ${id} --to-archive --block LABEL`);
      plans.push(planned);
      continue;
    }
    if (planned.runs.length > 0 || planned.skipped.length > 0 || planned.kept.some(({ label, reason }) =>
      reason !== "stop label" && reason !== "structural label" || keep.includes(label))) plans.push(planned);
  }
  if (unmatched.size > 0) {
    return { error: `issuemd body --to-archive: --keep matches no visible open label: ${[...unmatched].map((label) => `**${label}**`).join(", ")}`, code: 2 };
  }
  for (const [index, freed] of freeingPlans(ledger, plans, pending, archived)) {
    const plan = plans[index]!;
    notes.push(`#${plan.id} skip: moving its older rounds would free ids they reserve by reference (${freed.join(", ")}); ` +
      `they stay in place (issuemd body ${LEDGER} ${plan.id} --to-archive --block LABEL moves the others by name)`);
    plans[index] = { ...plan, runs: [], freed };
  }
  return { plans, notes };
}

/**
 * Which plans (by index) would free reserved ids (round 37 §15.2), with the
 * ids, such that the rest together free none. The common case (nothing is
 * freed) is proved without parsing the candidate when every run stands alone
 * (movesFreeNothing, round 38 §4.4); else one whole-batch check; otherwise the plans whose moved text
 * mentions a freed id are re-checked one by one, in order, on top of the
 * others (all of them, if the others alone still free an id).
 */
function freeingPlans(ledger: ReturnType<typeof parseLedger>, plans: EvidencePlan[], pending: FrameInput[], archived: ArchivedFrames): Map<number, string[]> {
  const result = new Map<number, string[]>();
  const moving = plans.flatMap((plan, index) => plan.runs.length > 0 ? [index] : []);
  if (moving.length === 0) return result;
  // The common case, proved without parsing the candidate (§4.4 speed).
  if (movesFreeNothing(ledger, moving.flatMap((index) => plans[index]!.runs.map((run) => ({ ...run, key: plans[index]!.id }))))) return result;
  const base = { frames: [...archived(), ...pending] };
  const state = (indexes: number[]) => ({
    ledger: parseLedger(applyEvidencePlans(ledger.lines, indexes.map((index) => plans[index]!)).join("\n")),
    archive: { frames: [...base.frames, ...indexes.flatMap((index) => plans[index]!.runs.map((run) => ({ kind: "evidence", key: plans[index]!.id, payload: run.payload })))] },
  });
  const all = state(moving);
  const freedAll = freedIdList(ledger, all.ledger, base, all.archive);
  if (freedAll.length === 0) return result;
  const numbers = freedAll.map((entry) => /^#(\S+)$/.exec(entry)?.[1]);
  const mentions = (index: number) => numbers.some((number) => number === undefined ||
    plans[index]!.runs.some((run) => run.payload.some((line) => line.includes(number))));
  let suspects = moving.filter(mentions);
  let accepted = moving.filter((index) => !suspects.includes(index));
  let current = state(accepted);
  if (freedIdList(ledger, current.ledger, base, current.archive).length > 0) {
    suspects = moving;
    accepted = [];
    current = { ledger, archive: base };
  }
  for (const index of suspects) {
    const next = state([...accepted, index]);
    const freed = freedIdList(current.ledger, next.ledger, current.archive, next.archive);
    if (freed.length > 0) {
      result.set(index, freed);
      continue;
    }
    accepted.push(index);
    current = next;
  }
  return result;
}

/** A move witness is issue-relative and includes both the chosen ranges and the actual pointer edits. */
export function evidenceMoveIntent(ledger: ReturnType<typeof parseLedger>, plans: readonly EvidencePlan[], evidence: EvidenceCandidate, snapshot?: ReuseSnapshot): CompactIntentItem[] {
  if (!evidence.frames.length) return [];
  const moving = new Set(plans.filter(({ runs }) => runs.length > 0).map(({ id }) => id));
  const bodies = new Map(bodyBlocks(ledger).filter(({ id }) => moving.has(idText(id))).map((body) => [idText(body.id), body]));
  const pointers = new Map<string, CompactIntentItem["pointers"]>();
  for (const { kind, id, sha16, inKeptBody } of inPlaceMarkers(ledger)) {
    if (kind !== "evidence" || inKeptBody || !moving.has(id)) continue;
    const list = pointers.get(id) ?? [];
    list.push({ key: id, sha16 });
    pointers.set(id, list);
  }
  const layouts = new Map<string, ReturnType<typeof createHash>>();
  for (const { pointerLine, extension } of evidence.restored) {
    const marker = evidence.candidate[pointerLine - 1]!;
    const { id } = parseArchivedMarker(marker)!;
    const hash = layouts.get(id) ?? createHash("sha256");
    const start = extension?.start ?? pointerLine - 2;
    hash.update(JSON.stringify([extension?.prefix ?? [], evidence.candidate.slice(start, pointerLine)]));
    layouts.set(id, hash);
  }
  const priorFrames = new Map(snapshot?.frames.filter(({ kind }) => kind === "evidence").map((frame) => [frameIdentityKey(frame), frame]));
  for (const frame of evidence.frames) {
    const identity = { ...frame, sha256: payloadSha(frame.payload) };
    const prior = priorFrames.get(frameIdentityKey(identity));
    layouts.get(frame.key)!.update(JSON.stringify([prior?.date ?? frame.date,
      prior?.heading ?? archiveFrameHeading(frame.kind, frame.key, frame, ledgerVocabulary(ledger.lines))]));
  }
  const result: CompactIntentItem[] = [];
  for (const { id, runs } of plans) {
    if (!runs.length) continue;
    const body = bodies.get(id)!;
    const layout = layouts.get(id)!;
    for (const { from, to } of runs) {
      let left = from - 1, right = to;
      while (left > body.line - 1 && !ledger.lines[left]!.trim()) left--;
      while (right < body.end && !ledger.lines[right]!.trim()) right++;
      layout.update(JSON.stringify([from - body.line, to - body.line, ledger.lines[left], right < body.end ? ledger.lines[right] : null]));
    }
    const witness = layout.digest("hex");
    for (const [index, run] of runs.entries()) result.push({
      kind: "evidence", selector: id, labels: run.blocks.map(({ label }) => label), sha256: run.sha256,
      pointers: index === 0 ? pointers.get(id) ?? [] : [], ...(index === 0 ? { layout: witness } : {}),
    });
  }
  return result;
}

/** Bind real pointer targets and refuse to identify a reviewed envelope from duplicate physical frames. */
export function reviewedEvidenceMoveIntent(ledger: ReturnType<typeof parseLedger>, plans: readonly EvidencePlan[], evidence: EvidenceCandidate,
  snapshot: ReuseSnapshot): CompactIntentItem[] | { error: string } {
  const items = evidenceMoveIntent(ledger, plans, evidence, snapshot);
  const parsed = snapshot.prepared.current?.parsed;
  const identities = parsed && materializedFrameIdentities(parsed);
  for (const { key, kind, payload } of evidence.frames) {
    const sha = payloadSha(payload);
    const matches = identities?.prefix(kind, key, sha.slice(0, 16)) ?? [];
    if (matches.length && (matches.length !== 1 || matches[0]!.meta.sha256 !== sha || matches[0]!.count !== 1)) {
      return { error: `cannot prove a unique physical frame for #${key} ${sha.slice(0, 16)}` };
    }
  }
  const extensions = new Map<string, ReturnType<typeof createHash>>();
  for (const { extension } of evidence.restored) {
    for (const line of extension?.prefix ?? []) {
      const marker = parseArchivedMarker(line);
      if (marker?.kind !== "evidence") continue;
      const { id, sha16 } = marker;
      const matches = identities?.prefix("evidence", id, sha16) ?? [];
      if (matches.length !== 1 || matches[0]!.count !== 1 || !matches[0]!.meta.date) {
        return { error: `cannot prove the archived reference for #${id} ${sha16}` };
      }
      const { sha256, heading, date } = matches[0]!.meta;
      const hash = extensions.get(id) ?? createHash("sha256");
      hash.update(JSON.stringify([sha256, heading, date])).update("\n");
      extensions.set(id, hash);
    }
  }
  for (const item of items) {
    const hash = item.layout && extensions.get(item.selector);
    if (hash) item.layout = hash.update(item.layout!).digest("hex");
  }
  return items;
}

export type EvidenceCandidate = {
  frames: FrameInput[];
  candidate: string[];
  restored: PointerRestoration[];
  report?: string;
  items: ReturnType<typeof evidenceItem>[];
  reused?: string[];
};

/**
 * Evidence plans applied to `lines` (shared by `body --to-archive` and
 * `compact`): one frame per run, the candidate, where each pointer block
 * lands (for the conservation proof), the preview and the `--json` items.
 */
export function planEvidenceCandidate(ledger: ReturnType<typeof parseLedger>, lines: string[], plans: EvidencePlan[], notes: string[], date: string,
  snapshot?: ReuseSnapshot, before = ledger, allowSplit = true):
  EvidenceCandidate | { error: string; code: number } {
  testStage("plan-evidence-candidate");
  const logical = plans;
  const fallbackOrRefuse = (problem: string) => allowSplit && plans !== logical
    ? planEvidenceCandidate(ledger, lines, logical, notes, date, snapshot, before, false)
    : { error: problem, code: 3 as const };
  if (snapshot && allowSplit) plans = reuseEvidenceRuns(ledger, plans, snapshot.frames, snapshot.claimed);
  const frameOf = new Map<PlannedRun, FrameInput>();
  for (const plan of plans) {
    for (const run of plan.runs) {
      const frame: FrameInput = { kind: "evidence", key: plan.id, date, payload: run.payload, label: run.blocks[0]!.label, blocks: run.blocks.length };
      try {
        assertArchiveFrame(frame);
      } catch (error) {
        return fallbackOrRefuse(`#${plan.id} **${frame.label}** cannot become an archive frame: ${(error as Error).message}`);
      }
      frameOf.set(run, frame);
    }
  }
  const preview = [...plans.flatMap((plan) => plan.unordered || plan.freed ? [] : evidencePreview(ledger, plan)), ...notes];
  const frames = [...frameOf.values()];
  const items = plans.map((plan, index) => {
    const item = evidenceItem(ledger, plan);
    const selected = logical[index]!;
    if (plan === selected) return item;
    const selectedBytes = evidencePayloadBytes(selected);
    return selectedBytes === item.runs.reduce((sum, run) => sum + run.bytes, 0) ? item : { ...item, selectedBytes };
  });
  const reused = [...frameOf.keys()].filter(run => run.reused).map(run => run.sha256);
  const report = (preview.length > 0 ? preview.join("\n") + "\n" : "") + reuseReport(reused) || undefined;
  if (frames.length === 0) return { frames, candidate: lines, restored: [], report, items };
  // A prior section step may have made new pointers in this same transaction.
  // Only claims already in the original ledger need the existing companion.
  if (snapshot && snapshot.prepared.sha === "absent" && reliedPointers(before).length > 0) {
    return { error: `${absentWithCode(snapshot.prepared.name)}. ${companionRemedy({ missing: true })}`, code: 3 };
  }
  const applied = applyPointerRuns(ledger, lines, [...frameOf.keys()]);
  const { candidate } = applied;
  let { restored } = applied;
  const parsed = structuralView(candidate, ledger.finalNewline);
  const found = new Set(inPlaceMarkers(parsed).filter(({ kind }) => kind === "evidence").map(({ line }) => line));
  if (restored.some(({ pointerLine }) => !found.has(pointerLine))) return fallbackOrRefuse("an evidence pointer would not be readable; nothing moved");
  if (snapshot) {
    const afterFrames = reuseAfter(snapshot, frames, ledgerVocabulary(ledger.lines));
    const frameIndex = compatibilityFrameIdentities(afterFrames);
    const wanted = new Map(restored.map((entry) => [entry.pointerLine, entry]));
    const readBack: typeof restored = [];
    for (const plan of plans) {
      if (!plan.runs.length) continue;
      const swaps = evidenceSwaps(parsed, plan.id, afterFrames, "compact", frameIndex);
      if ("error" in swaps) return fallbackOrRefuse(swaps.error.replace(/^compact: /u, ""));
      for (const swap of swaps.swaps) {
        const prior = wanted.get(swap.marker + 1);
        if (prior) readBack.push({ ...prior, payload: swap.frame.payload });
      }
    }
    if (readBack.length !== wanted.size || !uniqueArchiveClaims(parsed) || conservationProblem(lines, candidate, readBack)) {
      return fallbackOrRefuse("the proposed evidence pointers do not restore the original bytes");
    }
    restored = readBack;
  }
  return { frames, candidate, restored, report, items, ...(reused.length ? { reused } : {}) };
}
