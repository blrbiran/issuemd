import { reuseAfter, reuseReport, uniqueArchiveClaims, type ReuseSnapshot } from "./archive-edit-plans.js";
import { serializeArchiveFrame, type FrameInput, type ParsedArchive } from "./archive-file.js";
import { clip, shellQuote } from "./cli-text.js";
import {
  applyEvidencePlans, comparable, compareRoundOrder, conservationProblem, evidenceSwaps,
  planEvidenceMove, reuseEvidenceRuns, REVIEW_HEAD_WITHOUT_ORDER, roundBlocks, type EvidencePlan, type PlannedRun,
  type RoundBlock, type RoundOrder,
} from "./compaction.js";
import { freedIdList, movesFreeNothing } from "./drop.js";
import { idText, spanCovers } from "./issue-id.js";
import { bodyBlocks, inPlaceMarkers, parseLedger, structuralView } from "./ledger.js";
import { spanText } from "./ledger-read.js";
import { testStage } from "./io.js";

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

/** Spec §5.5: one id's preview lines (moves with excerpts, keeps, skips, total). */
function evidencePreview(ledger: ReturnType<typeof parseLedger>, plan: EvidencePlan): string[] {
  const { id, retainedSpans } = plan;
  const { blocks, stops, unorderedHeads } = roundBlocks(ledger, id);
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
  const location = (from: number, to: number) => to - from > 1 ? `L${from + 1}-L${to}` : `L${from + 1}`;
  const where = (label: string, reason: string, span?: { from: number; to: number }) => {
    if (span) {
      const stop = reason === "stop label";
      if (stop) usedStops.add(span.from + 1);
      else usedBlocks.add(span.from);
      const bytes = Buffer.byteLength(ledger.lines.slice(span.from, span.to).join("\n"));
      return `${stop ? `L${span.from + 1}` : location(span.from, span.to)} (${thousands(bytes)} bytes)`;
    }
    const single = reason === "stop label" ? stops : reason === REVIEW_HEAD_WITHOUT_ORDER ? unorderedHeads : undefined;
    if (single) {
      const found = single.find((candidate) => candidate.label === label && !usedStops.has(candidate.line));
      if (found) {
        usedStops.add(found.line);
        return `L${found.line}`;
      }
    }
    const found = blocks.find((candidate) => candidate.label === label && !usedBlocks.has(candidate.from));
    if (!found) return "";
    usedBlocks.add(found.from);
    return location(found.from, found.to);
  };
  for (const [index, { label, reason }] of plan.kept.entries()) out.push(`#${id} keep ${where(label, reason, retainedSpans?.[index])} **${label}** [${reason}]`);
  for (const { label, reason } of plan.skipped) out.push(`#${id} skip ${where(label, reason)} **${label}** [${reason}]`);
  const moving = plan.runs.reduce((count, run) => count + run.blocks.length, 0);
  const bytes = plan.runs.reduce((sum, run) => sum + Buffer.byteLength(run.payload.join("\n")), 0);
  if (retainedSpans) out.push(`#${id} no rounds moved: --keep protections are in addition to --keep-latest; see retained blocks above`);
  out.push(`#${id} total: move ${moving} blocks in ${plan.runs.length} runs, ${thousands(bytes)} bytes; keep ${plan.kept.length}; skip ${plan.skipped.length}`);
  return out;
}

/** Spec §5.5 `--json` item: runs with each block's full text. */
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

/** 1-based marker line of each run's pointer block in the applied candidate, with the payload it replaced. */
function pointerPositions(plans: EvidencePlan[], frames: Map<PlannedRun, FrameInput>): { pointerLine: number; payload: string[] }[] {
  let shift = 0;
  return plans.flatMap((plan) => plan.runs).sort((a, b) => a.from - b.from).map((run) => {
    const pointerLine = run.from + shift + run.pointer.length;
    shift += run.pointer.length - (run.to - run.from);
    return { pointerLine, payload: frames.get(run)!.payload };
  });
}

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
export function planAllOpenEvidence(ledger: ReturnType<typeof parseLedger>, file: string, keepLatest: number, keep: string[], pending: FrameInput[], selected: ReadonlySet<string> | undefined,
  archived: ArchivedFrames):
  { plans: EvidencePlan[]; notes: string[] } | { error: string; code: number } {
  const plans: EvidencePlan[] = [];
  const notes: string[] = [];
  const bodies = bodyBlocks(ledger);
  const bodyIds = new Set(bodies.map((body) => idText(body.id)));
  for (const row of ledger.rows.open) {
    const single = row.ids.length === 1 && row.ids[0]!.start === row.ids[0]!.end;
    if (!single) {
      if (selected) continue;
      // Only a row with rounds to move has anything to skip (parked item 3).
      const hasRounds = bodies
        .filter((body) => row.ids.some((span) => spanCovers(span, body.id)))
        .some((body) => roundBlocks(ledger, idText(body.id)).blocks.length > 0);
      if (hasRounds) notes.push(`#${row.ids.map(spanText).join(", ")} skip: the ids share open row L${row.line}; split it first (issuemd split ${shellQuote(file)} ID)`);
      continue;
    }
    const id = spanText(row.ids[0]!);
    if (selected && !selected.has(id)) continue;
    if (!bodyIds.has(id)) continue;
    // Only --keep needs the heads; without it, planEvidenceMove's own scan is enough.
    const heads = new Set(keep.length > 0 ? roundBlocks(ledger, id).blocks.map((block) => block.label) : []);
    for (const label of keep.filter((label) => !heads.has(label))) notes.push(`#${id} note: --keep **${label}** is not a round head here; ignored`);
    const planned = planEvidenceMove(ledger, id, { keepLatest, keep: keep.filter((label) => heads.has(label)) });
    if ("error" in planned) return planned;
    if (planned.unordered) {
      notes.push(`#${id} order: ${orderLine(planned)}`);
      notes.push(`#${id} skip: unordered — ${unorderedPair(planned)}; move its rounds by name: issuemd body ${file} ${id} --to-archive --block LABEL`);
      plans.push(planned);
      continue;
    }
    if (planned.roundSplit) {
      const { key, groups } = planned.roundSplit;
      notes.push(`#${id} skip: ${key} spans ${groups} non-adjacent appends and --keep-latest would move only part of it; ` +
        `keep them together (a larger N) or move blocks by name: issuemd body ${shellQuote(file)} ${id} --to-archive --block LABEL`);
      plans.push(planned);
      continue;
    }
    if (planned.runs.length > 0 || planned.skipped.length > 0 || planned.kept.some(({ reason }) => reason !== "stop label")) plans.push(planned);
  }
  for (const [index, freed] of freeingPlans(ledger, plans, pending, archived)) {
    const plan = plans[index]!;
    notes.push(`#${plan.id} skip: moving its older rounds would free ids they reserve by reference (${freed.join(", ")}); ` +
      `they stay in place (issuemd body ${shellQuote(file)} ${plan.id} --to-archive --block LABEL moves the others by name)`);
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

export type EvidenceCandidate = {
  frames: FrameInput[];
  candidate: string[];
  restored: { pointerLine: number; payload: string[] }[];
  report?: string;
  items: ReturnType<typeof evidenceItem>[];
  reused?: string[];
};

/**
 * Evidence plans applied to `lines` (shared by `body --to-archive` and
 * `compact`): one frame per run, the candidate, where each pointer block
 * lands (for the conservation proof), the preview and the `--json` items.
 */
export function planEvidenceCandidate(ledger: ReturnType<typeof parseLedger>, lines: string[], plans: EvidencePlan[], notes: string[], date: string, snapshot?: ReuseSnapshot, allowSplit = true):
  EvidenceCandidate | { error: string; code: number } {
  testStage("plan-evidence-candidate");
  const logical = plans;
  const fallbackOrRefuse = (problem: string) => allowSplit && plans !== logical
    ? planEvidenceCandidate(ledger, lines, logical, notes, date, snapshot, false)
    : { error: problem, code: 3 as const };
  if (snapshot && allowSplit) plans = reuseEvidenceRuns(ledger, plans, snapshot.frames, snapshot.claimed);
  const frameOf = new Map<PlannedRun, FrameInput>();
  for (const plan of plans) {
    for (const run of plan.runs) {
      const frame: FrameInput = { kind: "evidence", key: plan.id, date, payload: run.payload, label: run.blocks[0]!.label, blocks: run.blocks.length };
      try {
        serializeArchiveFrame(frame);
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
  const candidate = applyEvidencePlans(lines, plans);
  let restored = pointerPositions(plans, frameOf);
  const parsed = structuralView(candidate, ledger.finalNewline);
  const found = new Set(inPlaceMarkers(parsed).filter(({ kind }) => kind === "evidence").map(({ line }) => line));
  if (restored.some(({ pointerLine }) => !found.has(pointerLine))) return fallbackOrRefuse("an evidence pointer would not be readable; nothing moved");
  if (snapshot) {
    const afterFrames = reuseAfter(snapshot, frames);
    const wanted = new Set(restored.map(({ pointerLine }) => pointerLine));
    const readBack: typeof restored = [];
    for (const plan of plans) {
      if (!plan.runs.length) continue;
      const swaps = evidenceSwaps(parsed, plan.id, afterFrames, "compact");
      if ("error" in swaps) return fallbackOrRefuse(swaps.error);
      for (const swap of swaps.swaps) if (wanted.has(swap.marker + 1)) readBack.push({ pointerLine: swap.marker + 1, payload: swap.frame.payload });
    }
    if (readBack.length !== wanted.size || !uniqueArchiveClaims(parsed) || conservationProblem(lines, candidate, readBack)) {
      return fallbackOrRefuse("the proposed evidence pointers do not restore the original bytes");
    }
    restored = readBack;
  }
  return { frames, candidate, restored, report, items, ...(reused.length ? { reused } : {}) };
}
