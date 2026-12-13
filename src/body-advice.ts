// W201 uses the same archive planning as writes, without loading write verbs.
import { writeBlockReason, adviceGate, archivePointersAfterPublishing } from "./cli-commit.js";
import { reliedPointers } from "./archive-edit-plans.js";
import { ledgerFilePath } from "./cli-shared.js";
import { statSync } from "node:fs";
import { decodeDocument, joinDocument, sha256Hex } from "./io.js";
import { SiblingScan, archiveWritesSupported, probeArchive } from "./archive-file.js";
import { freedIdsWithArchiveFacts, movesFreeNothing } from "./drop.js";
import { archiveForReservations, readArchiveReservationFacts } from "./archive-reservations.js";
import { shellQuote } from "./cli-text.js";
import { planEvidenceCandidate, EvidenceCandidate } from "./evidence-workflow.js";
import { conservationProblem, planEvidenceMove } from "./compaction.js";
import { effectiveLimits, parseLedger, Diagnostic } from "./ledger.js";
import { bodyOverage, measureBody, type AdviceBaseline } from "./ledger-check.js";
import { bodyBlocksFor } from "./document-index.js";
import { archiveReservationFactsOf } from "./ledger-search.js";
import { Loaded } from "./edit-plan.js";
import { err } from "./cli-result.js";
import { localDate } from "./local-date.js";

function materializedReservations(file: string, statuses: ReturnType<typeof parseLedger>["statuses"]["classOf"]) {
  const { archive, warning } = archiveForReservations(file);
  return { facts: archiveReservationFactsOf(archive?.frames ?? [], (frame) => frame.payload, statuses), warning };
}

export function moveReservations(file: string, statuses: ReturnType<typeof parseLedger>["statuses"]["classOf"]): ReturnType<typeof materializedReservations> {
  const facts = readArchiveReservationFacts(file, statuses);
  return facts ? { facts, warning: "" } : materializedReservations(file, statuses);
}

/** `reservations` reads the archive's reservation facts, after the conservation proof (`moveReservations`, or a snapshot's reader). */
export function validateEvidenceMove(
  loaded: Pick<Loaded, "doc" | "lines">, ledger: ReturnType<typeof parseLedger>, evidence: EvidenceCandidate,
  reservations: () => ReturnType<typeof moveReservations>,
) {
  const { candidate, restored, frames } = evidence;
  const early = conservationProblem(loaded.lines, candidate, restored);
  if (early) return err(`issuemd body --to-archive: refusing to write; conservation check failed: ${early}; nothing written\n`, 3);
  const { facts, warning } = reservations();
  const content = joinDocument(candidate, loaded.doc);
  const after = parseLedger(content);
  const appended = archiveReservationFactsOf(frames, (frame) => frame.payload, ledger.statuses.classOf);
  const freed = freedIdsWithArchiveFacts(ledger, after, facts, appended);
  if (freed) return err(`issuemd body --to-archive: moving these rounds out would free ids they reserve by reference (${freed}); nothing written\n`, 3);
  // The gate re-parses the same candidate text on the W201 path; hand it this
  // parse. gateCandidate keeps its own eq-check (candidateParse.content ===
  // content), so if terminate() changes the bytes it still re-parses.
  return { warning, parsedCandidate: { content, parsed: after } };
}

export type ArchiveAdviceSource = {
  loaded: Pick<Loaded, "doc" | "lines" | "path" | "normalized">;
  errors: Diagnostic[];
};

export function checkBodyAdvice(file: string, ledger: ReturnType<typeof parseLedger>, raw: Buffer, siblings?: SiblingScan) {
  const byteBudget = 3 * 1024 * 1024;
  let remaining = Math.min(3, Math.floor(byteBudget / Math.max(1, raw.length)));
  let source: ArchiveAdviceSource | undefined;
  return (id: string, baseline: AdviceBaseline): string => {
    if (remaining <= 0) return trimmedBodyAdvice(file, id);
    remaining--;
    return archiveBodyAdvice(file, id, ledger, () => {
      if (source) return source;
      if (writeBlockReason(raw)) return;
      const path = ledgerFilePath(file);
      const stat = statSync(path);
      if (!stat.isFile()) return;
      const doc = { ...decodeDocument(raw), stat: { ...stat, sha256: sha256Hex(raw) } };
      // Round 61: the report is final, so its errors are the same ones the
      // old path recomputed; reuse them and let the gate reuse the parsed
      // source instead of parsing it a second time.
      const loaded = { doc, path, lines: ledger.lines, normalized: { content: doc.text, parsed: ledger } };
      source = { loaded, errors: baseline.errors };
      return source;
    }, siblings) ?? trimmedBodyAdvice(file, id);
  };
}

export function archiveBodyAdvice(
  file: string, id: string, ledger: ReturnType<typeof parseLedger>,
  loadSource: () => ArchiveAdviceSource | undefined, siblings?: SiblingScan,
): string | undefined {
  if (!archiveWritesSupported()) return;
  try {
    // Rank this body's rounds and find its runs before building or checking a replacement ledger.
    const plan = planEvidenceMove(ledger, id, { keepLatest: 1, keep: [] });
    if ("error" in plan || plan.runs.length === 0) return;
    const source = loadSource();
    if (!source) return;
    const { loaded, errors } = source;
    // Probe a potentially blocked archive before building the candidate.

    // The probe's pointers are the relied-on pointers its frames do not
    // publish, and every frame of this move is keyed plan.id. So pointers of
    // other ids stay whatever the frames are; the probe refuses for a subset
    // only if it refuses for the whole set (more pointers only add missing or
    // dangling ones), so probing those first is exact. With no pointer of
    // this id, they are the whole set and the probe is not repeated.
    const relied = reliedPointers(ledger);
    const others = relied.filter((pointer) => pointer.id !== plan.id);
    if (probeArchive(loaded.path, { pointers: others, siblings })) return;
    const evidence = planEvidenceCandidate(ledger, loaded.lines, [plan], [], localDate());
    if ("error" in evidence) return;
    const { candidate, frames, restored } = evidence;
    if (others.length < relied.length && probeArchive(loaded.path, { pointers: archivePointersAfterPublishing(ledger, frames), siblings })) return;
    // Standalone runs can prove reserved IDs survive without a full parse.
    // The write path always runs validateEvidenceMove for its warning.
    let parsedCandidate: { content: string; parsed: ReturnType<typeof parseLedger> } | undefined;
    if (movesFreeNothing(ledger, plan.runs.map((run) => ({ ...run, key: plan.id })))) {
      if (conservationProblem(loaded.lines, candidate, restored)) return;
    } else {
      const validated = validateEvidenceMove(loaded, ledger, evidence, () => moveReservations(file, ledger.statuses.classOf));
      if ("code" in validated) return;
      parsedCandidate = validated.parsedCandidate;
    }
    // Keep the error-only gate, then measure just this issue in its gated parse.
    const gated = adviceGate(file, loaded, errors, candidate, frames, parsedCandidate);
    if ("code" in gated || conservationProblem(loaded.lines, gated.newLines, restored)) return;
    const [before] = bodyBlocksFor(ledger, id);
    const [after, another] = bodyBlocksFor(gated.parsed, id);
    if (!before || !after || another) return;
    const original = measureBody(ledger.lines, before.line, before.end);
    const archived = measureBody(gated.parsed.lines, after.line, after.end);
    const limit = effectiveLimits(ledger);
    const prior = bodyOverage(original, limit);
    const over = bodyOverage(archived, limit);
    if (over.bodyBytes > prior.bodyBytes || over.bodyLines > prior.bodyLines ||
        (over.bodyBytes === prior.bodyBytes && over.bodyLines === prior.bodyLines)) return;
    const stillOver = [over.bodyBytes && `${over.bodyBytes} bytes`, over.bodyLines && `${over.bodyLines} line(s)`].filter(Boolean).join(", ");
    const netBytes = signed(archived.bodyBytes - original.bodyBytes);
    const netLines = archived.bodyLines - original.bodyLines;
    const lineUnit = Math.abs(netLines) === 1 ? "line" : "lines";
    const latest = plan.kept.find(({ reason, roundKey }) => reason === "latest 1" && roundKey != null);
    const grouped = latest && plan.rounds?.find(({ key }) => key === latest.roundKey);
    const note = grouped ? `the newest round spans ${grouped.appends} appends and stays whole; ` : "";
    return `archive net body change: ${netBytes} UTF-8 bytes, ${signed(netLines)} ${lineUnit}; ${note}` +
      `move older rounds out with: issuemd body ${bodyFileArgument(file)} ${id} --to-archive --keep-latest 1 --dry-run` +
      (stillOver ? `; still over after archiving: ${stillOver}; ${trimmedBodyAdvice(file, id)}` : "");
  } catch {
    // An advisory must not turn a read or a successful write into a refusal.
    return undefined;
  }
}

const signed = (delta: number) => delta > 0 ? `+${delta}` : String(delta);
const bodyFileArgument = (file: string) => shellQuote(file.startsWith("-") ? `./${file}` : file);

export function trimmedBodyAdvice(file: string, id: string): string {
  return `save the original evidence, then review a trimmed copy with: issuemd body ${bodyFileArgument(file)} ${id} --body-file REVIEWED.md --dry-run`;
}
