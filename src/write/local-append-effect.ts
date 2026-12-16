import { createHash } from "node:crypto";
import { explicitReviewRoundKey } from "../compaction.js";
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
export type LocalAppendEffect = { exact?: string; rebased?: RebasedEffect };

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

/** Both sites admit only complete, generated, distinct and contiguous rounds. */
function proveRounds(baseline: string[], lines: readonly string[], pending: NonNullable<ReturnType<typeof explicitHead>>) {
  const labels = new Set<string>();
  const rounds = new Set<string>();
  for (const { label } of bodyLabels(baseline, 1, baseline.length)) {
    labels.add(label);
    const round = explicitReviewRoundKey(label);
    if (round !== undefined) rounds.add(round);
  }
  let seq = maxStampSeq(baseline);
  const heads: { at: number; hasText: boolean }[] = [];
  for (const [index, line] of lines.entries()) {
    if (!/^\s*\*\*/u.test(line) && !visibleStamp(line)) continue;
    const head = explicitHead(line);
    if (!head || (index !== 0 && lines[index - 1] !== "") || head.stamp.seq !== seq + 1 || labels.has(head.label) || rounds.has(head.round)) return;
    seq = head.stamp.seq;
    labels.add(head.label);
    rounds.add(head.round);
    heads.push({ at: index, hasText: head.hasText });
  }
  if (labels.has(pending.label) || rounds.has(pending.round) || pending.stamp.seq !== seq + 1) return;
  return heads;
}

/** The original reviewed tail preimage and prefix offset remain stable. */
function rebasableEffect(ledger: Ledger, id: string, heading: number, body: string[], afterSeam: string[], inserted: readonly string[],
  row: string, format: unknown, eol: string, baselineBytes?: number): RebasedEffect | undefined {
  const start = inserted.findIndex((line) => line.trim() !== "");
  if (start !== 1 || inserted[0] !== "" || !inserted.at(-1)?.trim()) return;
  const pending = explicitHead(inserted[start]!);
  if (!pending || inserted.slice(start + 1).some((line) => /^\s*\*\*/u.test(line) || visibleStamp(line))) return;
  if (detachedHistory(ledger, id)) return;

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
  if (suffix.length > 0 && (suffix[0] !== "" || !explicitHead(suffix[1] ?? "") ||
      !visibleInsertion(ledger, heading - 1 + prefixCount, suffix))) return;
  if (!proveRounds(prefix, suffix, pending)) return;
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
  if (run.length && !visibleInsertion(ledger, heading - 1 + count, run)) return;
  const heads = proveRounds([...prefix, ...afterSite], run, pending);
  if (!heads || (run.length > 0 && heads.length === 0)) return;
  // Reconstruct the possible insertion history using the same lexical padding
  // as the writer; do not strip pre-existing blank lines or accept stray text.
  let offset = 0;
  let left = prefix.at(-1);
  for (const [index, head] of heads.entries()) {
    const block = run.slice(head.at, heads[index + 1]?.at);
    if (!head.hasText && !block.slice(1).some((line) => line.trim())) return;
    const padded = padBlock(block, left, criteria);
    if (padded.some((line, part) => run[offset + part] !== line)) return;
    offset += padded.length;
    left = padded.at(-1);
  }
  if (offset !== run.length) return;
  const sha = createHash("sha256").update(prefix.join(eol), "utf8").digest("hex");
  return { bytes, seq: pending.stamp.seq,
    effect: JSON.stringify(["narrow:before-criteria", id, row, format, sha, afterSite, [pending.stripped, ...note.slice(1)], pending.stamp.date]) };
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
  const canRebase = !exactOnly && (!reviewed || reviewed.version === "r3") && !final.warnings.some((warning) => warning.code === "W201" && warning.id === id);
  const left = loaded.lines.slice(before.body.line - 1, at);
  const right = loaded.lines.slice(at, before.body.end);
  const oldBytes = reviewed?.version === "r3" ? reviewed.prefixBytes : undefined;
  const exact = JSON.stringify([id, ...format, row, bodyLines.join(doc.eol), Buffer.byteLength(oldText.slice(heading, end)), insertion]);
  const tail = () => tailSeamSafe ? rebasableEffect(ledger, id, before.body.line, left, right, lines, row, format, doc.eol, oldBytes) : undefined;
  if (site === "review-note") {
    if (detachedHistory(ledger, id)) return;
    const criteria = [...bodyLabels(bodyLines, 1, bodyLines.length)].filter(({ label }) => isCanonicalCriteriaLabel(label));
    if (criteria.length === 0) {
      if (!tailSeamSafe || right.some((line) => line.trim() !== "")) return;
      const rebased = canRebase ? tail() : undefined;
      return { exact: JSON.stringify(["narrow:tail", exact]),
        ...(rebased ? { rebased: { ...rebased, effect: JSON.stringify(["narrow:tail", rebased.effect]) } } : {}) };
    }
    if (criteria.length !== 1 || criteria[0]!.line + before.body.line - 1 !== at + 1 || !right[0]?.startsWith("**") ||
      !ledger.visible.has(at + 1) || !final.parsed.visible.has(at + lines.length + 1)) return;
    const rebased = canRebase ? criteriaReviewEffect(ledger, id, before.body.line, left, right, lines, row, format, doc.eol, oldBytes) : undefined;
    return { exact: JSON.stringify(["narrow:before-criteria", exact]), ...(rebased ? { rebased } : {}) };
  }
  const rebased = canRebase ? tail() : undefined;
  return { exact, ...(rebased ? { rebased } : {}) };
}
