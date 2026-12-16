import { createHash } from "node:crypto";
import { explicitReviewRoundKey } from "../compaction.js";
import { bodyContentEnd } from "../cli-shared.js";
import type { ParsedIfUnchanged } from "../cli-token.js";
import { diagnosticsBeyond } from "../diagnostic-key.js";
import { bodyBlocksFor } from "../document-index.js";
import type { EditSource } from "../edit-plan.js";
import { parseId, spanCovers, type IdSpan } from "../issue-id.js";
import { archivedPointers, archiveMasks, inPlaceMarkers, lostRecordLines, lostRecordOwner, type Diagnostic } from "../ledger.js";
import { bodyLabels, labelName, padBlock } from "../ledger-edit.js";
import { isCanonicalCriteriaLabel } from "../body-vocabulary.js";
import { isCalendarDate } from "../body-manifest.js";
import { maxStampSeq, stampLine, stripSeqStamp, visibleStamp } from "../round-stamps.js";
import { reviewBoundaryVisibility } from "./review-note.js";

/** The planner proposes the lines after this 1-based source line. Not proof. */
export type TailAppendScope = { id: string; at: number; lines: readonly string[]; site?: "review-note"; exactOnly?: true };
type Ledger = EditSource["ledger"];
type Final = { content: string; parsed: Ledger; warnings: Diagnostic[] };

function owner(ledger: Ledger, id: string) {
  const wanted = parseId(id);
  if (!wanted) return undefined;
  const owns = (row: { ids?: readonly IdSpan[] }) => row.ids?.some((span) => spanCovers(span, wanted));
  let row: (typeof ledger.rows.open)[number] | undefined;
  for (const open of ledger.rows.open) {
    if (!owns(open)) continue;
    if (row || open.ids.length !== 1 || open.ids[0]!.start !== open.ids[0]!.end) return undefined;
    row = open;
  }
  if (!row || ledger.statuses.classOf.get(row.status) !== "open" || ledger.rows.closed.some(owns) || ledger.unreadable.some(owns)) return undefined;
  const bodies = bodyBlocksFor(ledger, id);
  const body = bodies[0];
  return bodies.length === 1 && body?.title === row.summary ? { row, body } : undefined;
}

// Deliberately a small subset, not another Markdown parser. In particular,
// reference syntax and citation tables can affect unrelated regions without
// adding a check warning. The one allowed comment is a generated round stamp.
function visibleInsertion(ledger: Ledger, at: number, lines: readonly string[]): boolean {
  let stamped = false;
  const { fenced, rawHtml, comments } = archiveMasks(ledger.lines);
  for (const [i, line] of lines.entries()) {
    if (line.trim() === "") continue;
    const index = at + i;
    if (!ledger.visible.has(index + 1) || fenced[index] || rawHtml[index] || comments[index]) return false;
    const stamp = visibleStamp(line);
    stamped ||= stamp !== undefined;
    const prose = stamp ? stripSeqStamp(line) : line;
    if (/[\[\]<>#|`\\\t]/u.test(prose) || /^ {0,3}(?:~{3,}|[-=]+\s*$)|^ {4}/u.test(prose)) return false;
  }
  return stamped;
}

type RebasedEffect = { bytes: number; effect: string; seq: number };
type TwoSiteEffect = { prefixLines: number; tailLines: number; effect: string; seq: number };
export type LocalAppendEffect = { exact?: string; rebased?: RebasedEffect; twoSite?: TwoSiteEffect };
type Review = NonNullable<ParsedIfUnchanged["reviewedEffect"]>;

function explicitHead(line: string) {
  const stamp = visibleStamp(line);
  if (!stamp || !isCalendarDate(stamp.date)) return;
  const stripped = stripSeqStamp(line);
  const match = /^\*\*([^*]+)\*\*(?:[:：]|$)/u.exec(stripped);
  if (!match || stampLine(stripped, stamp) !== line) return;
  const label = labelName(match[1]!);
  const round = explicitReviewRoundKey(label);
  if (round === undefined) return;
  return { label, round, stamp, stripped, hasText: !!stripped.slice(match[0].length).trim() };
}

function detachedHistory(ledger: Ledger, id: string) {
  return ledger.sections.some(({ title }) => title === `Evidence from Issue #${id}`) ||
    archivedPointers(ledger).some((marker) => marker.kind === "body" && marker.id === id) ||
    inPlaceMarkers(ledger).some((marker) => marker.kind === "evidence" && !marker.inKeptBody && marker.id === id) ||
    lostRecordLines(ledger).some((loss) => (loss.kind === "body" || loss.kind === "evidence") && lostRecordOwner(loss) === id);
}

type RoundHead = NonNullable<ReturnType<typeof explicitHead>>;

/** Validate one shared label/round namespace and a continuous set of commits,
 * regardless of how the eligible rounds are physically arranged. */
function followingSequence(baseline: string[], heads: readonly RoundHead[], pending: RoundHead): number | undefined {
  const labels = new Set<string>();
  const rounds = new Set<string>();
  for (const { label } of bodyLabels(baseline, 1, baseline.length)) {
    labels.add(label);
    const round = explicitReviewRoundKey(label);
    if (round !== undefined) rounds.add(round);
  }
  const base = maxStampSeq(baseline);
  const seen = new Set<number>();
  for (const { label, round, stamp } of heads) {
    if (labels.has(label) || rounds.has(round) || seen.has(stamp.seq) || stamp.seq <= base || stamp.seq > base + heads.length) return;
    labels.add(label);
    rounds.add(round);
    seen.add(stamp.seq);
  }
  const next = base + heads.length + 1;
  if (!labels.has(pending.label) && !rounds.has(pending.round) && pending.stamp.seq === next) return next;
}

/** The original reviewed tail preimage and prefix offset remain stable. */
function rebasableEffect(ledger: Ledger, id: string, heading: number, body: string[], afterSeam: string[], inserted: readonly string[],
  row: string, format: unknown, eol: string, baselineBytes?: number): RebasedEffect | undefined {
  const start = inserted.findIndex((line) => line.trim() !== "");
  if (start !== 1 || inserted[0] !== "" || !inserted.at(-1)?.trim()) return;
  const pending = explicitHead(inserted[start]!);
  if (!pending || inserted.slice(start + 1).some((line) => /^\s*\*\*/u.test(line) || visibleStamp(line))) return;

  let prefixCount = body.length;
  if (baselineBytes !== undefined) {
    let bytes = 0;
    const end = body.findIndex((line, index) => {
      bytes += Buffer.byteLength(line) + (index === 0 ? 0 : eol.length);
      return bytes >= baselineBytes;
    });
    if (end < 0 || bytes !== baselineBytes || !body[end]?.trim()) return;
    prefixCount = end + 1;
  }
  const prefix = body.slice(0, prefixCount);
  const suffix = body.slice(prefixCount);
  if (suffix.length > 0 && (suffix[0] !== "" || !explicitHead(suffix[1] ?? ""))) return;
  const heads = projectRun(ledger, heading - 1 + prefixCount, suffix, prefix.at(-1), afterSeam[0], true);
  if (!heads || followingSequence(prefix, heads, pending) == null) return;
  const prefixText = prefix.join(eol);
  const bytes = Buffer.byteLength(prefixText);
  const sha = createHash("sha256").update(prefixText, "utf8").digest("hex");
  const fixedInsertion = inserted.map((line, index) => index === start ? pending.stripped : line);
  return { bytes, seq: pending.stamp.seq, effect: JSON.stringify([id, row, format, sha, afterSeam, fixedInsertion, pending.stamp.date]) };
}

function criteriaReviewEffect(ledger: Ledger, id: string, heading: number, beforeSite: string[], afterSite: string[],
  inserted: readonly string[], row: string, format: unknown, eol: string, baselineBytes?: number): RebasedEffect | undefined {
  const criteria = afterSite[0]!;
  const note = inserted.slice(inserted[0] === "" ? 1 : 0, -1);
  const pending = explicitHead(note[0] ?? "");
  if (!pending || !note.at(-1)?.trim() || note.slice(1).some((line) => /^\s*\*\*/u.test(line) || visibleStamp(line))) return;
  const actualInsert = padBlock(note, beforeSite.at(-1), criteria);
  if (actualInsert.length !== inserted.length || actualInsert.some((line, index) => line !== inserted[index])) return;

  let bytes = 0;
  let count = 0;
  for (const line of beforeSite) {
    bytes += Buffer.byteLength(line) + eol.length;
    count++;
    if (baselineBytes !== undefined && bytes >= baselineBytes) break;
  }
  if (baselineBytes !== undefined && baselineBytes !== bytes) return;
  const prefix = beforeSite.slice(0, count);
  const run = beforeSite.slice(count);
  const heads = projectRun(ledger, heading - 1 + count, run, prefix.at(-1)!, criteria);
  if (!heads || followingSequence([...prefix, ...afterSite], heads, pending) == null) return;
  const sha = createHash("sha256").update(prefix.join(eol), "utf8").digest("hex");
  return { bytes, seq: pending.stamp.seq,
    effect: JSON.stringify(["narrow:before-criteria", id, row, format, sha, afterSite, [pending.stripped, ...note.slice(1)], pending.stamp.date]) };
}

/** A run must be the concatenation of complete, correctly padded insertions
 * at one seam. The order of two physical runs is not their commit order. */
function projectRun(ledger: Ledger, at: number, run: string[], left: string | undefined, right: string | undefined, allowEmptyHead = false): RoundHead[] | undefined {
  const heads: { index: number; head: RoundHead }[] = [];
  if (!run.length) return [];
  if (!visibleInsertion(ledger, at, run)) return;
  for (const [index, line] of run.entries()) {
    if (!/^\s*\*\*/u.test(line) && !visibleStamp(line)) continue;
    const head = explicitHead(line);
    if (!head || head.stamp.seq <= (heads.at(-1)?.head.stamp.seq ?? 0)) return;
    heads.push({ index, head });
  }
  let verified = 0;
  for (const [index, { index: from, head }] of heads.entries()) {
    const block = run.slice(from, heads[index + 1]?.index);
    // A body append can land a label alone; narrow requires actual note text.
    if (!allowEmptyHead && !head.hasText && !block.slice(1).some((line) => line.trim())) return;
    const padded = padBlock(block, left, right);
    if (padded.some((line, part) => line !== run[verified + part])) return;
    verified += padded.length;
    left = padded.at(-1);
  }
  if (verified === run.length) return heads.map(({ head }) => head);
}

function twoSiteEffect(ledger: Ledger, id: string, body: { line: number; end: number }, original: string[],
  criteria: number, tail: number, at: number, inserted: readonly string[], site: TailAppendScope["site"],
  row: string, format: unknown, reviewed: Extract<Review, { version: "r4" }> | undefined): TwoSiteEffect | undefined {
  const start = body.line - 1;
  // If a tail insertion would create a right separator, that separator on
  // rebase is indistinguishable from an original blank. Do not certify it.
  const afterTail = ledger.lines[start + tail];
  if (criteria <= 0 || criteria >= tail || (afterTail != null && afterTail.trim() !== "") ||
      at !== start + (site ? criteria : tail)) return;
  const prefixLines = reviewed?.prefixLines ?? criteria;
  const tailLines = reviewed?.tailLines ?? tail - criteria;
  const fixedTail = criteria + tailLines;
  if (prefixLines > criteria || fixedTail > tail || !original[fixedTail - 1]?.trim()) return;

  const fixedPrefix = original.slice(0, prefixLines);
  const fixedCriteria = original.slice(criteria, fixedTail);
  const edge = original.slice(tail);
  const projected = [...fixedPrefix, ...fixedCriteria, ...edge];
  if (reviewed && reviewBoundaryVisibility(projected, 0, projected.length, prefixLines) !== "visible") return;
  const first = projectRun(ledger, start + prefixLines, original.slice(prefixLines, criteria), fixedPrefix.at(-1), fixedCriteria[0]);
  const last = projectRun(ledger, start + fixedTail, original.slice(fixedTail, tail), fixedCriteria.at(-1), afterTail, true);
  if (!first || !last) return;
  const left = inserted[0] === "" ? 1 : 0;
  const draft = inserted.slice(left, inserted.at(-1) === "" ? -1 : undefined);
  const pending = explicitHead(draft[0] ?? "");
  if (!pending || draft.slice(1).some((line) => /^\s*\*\*/u.test(line) || visibleStamp(line))) return;
  const match = padBlock(draft, ledger.lines[at - 1], ledger.lines[at]);
  if (match.length !== inserted.length || match.some((line, index) => line !== inserted[index])) return;

  const seq = followingSequence(projected, [...first, ...last], pending);
  if (seq == null) return;
  return { prefixLines, tailLines, seq,
    effect: JSON.stringify([site ? "before-criteria" : "tail", id, row, format, projected, [pending.stripped, ...draft.slice(1)], pending.stamp.date]) };
}

/** Prove a single insertion against the finished, serialized ledger. */
export function localAppendEffect(source: EditSource, final: Final, { id, at, lines, site, exactOnly }: TailAppendScope, reviewed?: ParsedIfUnchanged["reviewedEffect"]): LocalAppendEffect | undefined {
  const { loaded, ledger, warnings } = source;
  const oldText = loaded.serialized?.content;
  if (oldText == null || !lines.length || !visibleInsertion(final.parsed, at, lines)) return undefined;
  const before = owner(ledger, id);
  const after = owner(final.parsed, id);
  if (!before || !after || at < before.body.line || at > before.body.end ||
      before.row.line !== after.row.line || before.body.line !== after.body.line || after.body.end !== before.body.end + lines.length) return undefined;
  // A following indented heading could become part of the inserted list,
  // despite retaining its heading identity in the ledger's structural scan.
  const nextHeading = loaded.lines[before.body.end];
  const tailSeamSafe = nextHeading === undefined || /^#{1,6}(?:[ \t]|$)/u.test(nextHeading);
  if (!/^### /u.test(loaded.lines[before.body.line - 1]!) || (!site && !tailSeamSafe)) return undefined;
  const { doc } = loaded;
  const advance = (line: number) => line > at ? line + lines.length : line;
  if (ledger.sections.length !== final.parsed.sections.length || ledger.sections.some((section, index) => {
    const next = final.parsed.sections[index]!;
    return next.line_start !== advance(section.line_start) || next.level !== section.level || next.title !== section.title;
  })) return undefined;
  if (diagnosticsBeyond(final.warnings, warnings).length > 0) return undefined;

  // The seam is just before the separator after line `at`. For ordinary
  // interior appends that separator is untouched; at EOF it may be absent.
  let end = doc.bom ? 1 : 0;
  let heading = end;
  for (let i = 0; i < at; i++) {
    if (i === before.body.line - 1) heading = end;
    end += loaded.lines[i]!.length + (i + 1 < at ? doc.eol.length : 0);
  }
  const insertion = doc.eol + lines.join(doc.eol);
  if (final.content.length !== oldText.length + insertion.length ||
      !final.content.startsWith(oldText.slice(0, end)) || !final.content.startsWith(insertion, end) ||
      !final.content.endsWith(oldText.slice(end))) return undefined;
  const row = loaded.lines[before.row.line - 1]!;
  const bodyLines = loaded.lines.slice(before.body.line - 1, before.body.end);
  const format = [doc.bom, doc.eol, doc.finalNewline];
  let hasDetachedHistory: boolean | undefined;
  const detached = () => hasDetachedHistory ??= detachedHistory(ledger, id);
  const canRebase = !exactOnly && !final.warnings.some((warning) => warning.code === "W201" && warning.id === id);
  const paired = canRebase && tailSeamSafe && (!reviewed || reviewed.version === "r4") &&
    explicitHead(lines[lines[0] === "" ? 1 : 0] ?? "") != null;
  const criteria = site || paired ? [...bodyLabels(bodyLines, 1, bodyLines.length)].filter(({ label }) => isCanonicalCriteriaLabel(label)) : [];
  const criterion = criteria.length === 1 ? criteria[0]!.line - 1 : undefined;
  const criterionLine = criterion == null ? undefined : before.body.line + criterion;
  const visibleCriteria = criterion != null && criterionLine != null && bodyLines[criterion]?.startsWith("**") &&
    ledger.visible.has(criterionLine) && final.parsed.visible.has(advance(criterionLine)) &&
    reviewBoundaryVisibility(loaded.lines, before.body.line - 1, before.body.end, criterionLine - 1) === "visible" &&
    reviewBoundaryVisibility(final.parsed.lines, after.body.line - 1, after.body.end, advance(criterionLine) - 1) === "visible";
  if (paired && visibleCriteria && !detached()) {
    const tail = bodyContentEnd(loaded.lines, before.body.line, before.body.end) - before.body.line + 1;
    const twoSite = twoSiteEffect(ledger, id, before.body, bodyLines, criterion, tail, at, lines, site, row, format,
      reviewed?.version === "r4" ? reviewed : undefined);
    if (twoSite) return { twoSite };
  }
  if (reviewed?.version === "r4") return;
  const single = canRebase && (!reviewed || reviewed.version === "r3");
  const left = loaded.lines.slice(before.body.line - 1, at);
  const right = loaded.lines.slice(at, before.body.end);
  const oldBytes = reviewed?.version === "r3" ? reviewed.prefixBytes : undefined;
  const exact = JSON.stringify([id, ...format, row, bodyLines.join(doc.eol), Buffer.byteLength(oldText.slice(heading, end)), insertion]);
  const tail = () => single && tailSeamSafe && !detached() ? rebasableEffect(ledger, id, before.body.line, left, right, lines, row, format, doc.eol, oldBytes) : undefined;
  if (site === "review-note") {
    if (detached()) return;
    if (criteria.length === 0) {
      if (!tailSeamSafe || right.some((line) => line.trim() !== "")) return;
      const rebased = tail();
      return { exact: JSON.stringify(["narrow:tail", exact]),
        ...(rebased ? { rebased: { ...rebased, effect: JSON.stringify(["narrow:tail", rebased.effect]) } } : {}) };
    }
    if (!visibleCriteria || criterionLine !== at + 1) return;
    const rebased = single ? criteriaReviewEffect(ledger, id, before.body.line, left, right, lines, row, format, doc.eol, oldBytes) : undefined;
    return { exact: JSON.stringify(["narrow:before-criteria", exact]), ...(rebased ? { rebased } : {}) };
  }
  const rebased = tail();
  return { exact, ...(rebased ? { rebased } : {}) };
}
