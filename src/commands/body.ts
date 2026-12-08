/**
 * `body`: append, replace, relabel, drop a block, manifests, and the evidence/close-note archive moves.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 *
 * @internal
 */
import { createHash } from "node:crypto";
import { retryPreview } from "../cli-token.js";
import { writeBlockReason, commitWithArchive, createdNote, manifestRetryReason, openLedger } from "../cli-commit.js";
import { commitEditPlan, executeWrite } from "../write/executor.js";
import { blockReport, duplicateLabelNotice, PREAMBLE_BLOCK, removedTextNotice, unclosedFenceBefore } from "../write/planners/body/blocks.js";
import { planBodyDropBlock } from "../write/planners/body/drop-block.js";
import { planBodyFromArchive, type FromArchiveInput } from "../write/planners/body/from-archive.js";
import { planBodyMoveEvidence } from "../write/planners/body/move-evidence.js";
import { planBodyRelabel, type RelabelInput } from "../write/planners/body/relabel.js";
import { planBodyReplace } from "../write/planners/body/replace.js";
import { type RunContext, checkPreviewInputs, snapshotNote } from "../cli-preview.js";
import { replayCommand } from "../cli-preview.js";
import { archiveNameHint, parseOccurrence, trimBlank, unusableLedger, Values } from "../cli-shared.js";
import { basename } from "node:path";
import { reconcileStamps, stampCountsLine, StampCounts } from "../round-stamps.js";
import { decodeDocument, joinDocument, Document } from "../io.js";
import { archiveNameOf } from "../archive-file.js";
import { captureManifest, ledgerIdentity, parsePlanToken, planTokenFor } from "../body-manifest.js";
import { shellQuote } from "../cli-text.js";
import { evidenceBatch, orderLine, planAllOpenEvidence, planEvidenceCandidate, unorderedPair } from "../evidence-workflow.js";
import { conservationProblem, isPointerLabel, planEvidenceMove, REVIEW_HEAD_WITHOUT_ORDER, EvidencePlan, EvidenceSelect } from "../compaction.js";
import { archivePayloadSnapshot, archiveFramingSnapshot, bodyBlocks, parseLedger, Diagnostic } from "../ledger.js";
import { checkParsedLedger } from "../ledger-check.js";
import { isCriteriaLabel, insertBlock, labelName, removeLines } from "../ledger-edit.js";
import { findRow, spanText } from "../ledger-read.js";
import { unifiedDiff } from "../write.js";
import { snapshotOf } from "../ledger-document.js";
import { bindWriteSource, terminate } from "../edit-plan.js";
import { COMMANDS } from "../cli-help.js";
import { receiptIds } from "../cli-format.js";
import { err, missingIssue, CliResult } from "../cli-result.js";
import { ARCHIVED_REMOVE, lostArchiveMarkers, markerLossRefusal, orphanWarning, unexcusedMarkers, LostMarker } from "../marker-guard.js";
import { reuseSnapshot } from "../archive-edit-plans.js";
import { localDate } from "../local-date.js";
import { validateEvidenceMove } from "./body-advice.js";
import { readBodyFile, normaliseBody, planBound, extraArguments, labelArgument, withStampCounts, criteriaLoss, criteriaChangedLine, shownItems, criteriaLossLine, criteriaLossDiagnostic, givenPlan, planDate } from "./write-shared.js";

export function cmdBodyArchive(context: RunContext, rest: string[], v: Values): CliResult {
  const toArchive = !!v["to-archive"];
  const fromArchive = !!v["from-archive"];
  if (toArchive && fromArchive) return err("issuemd body: --to-archive and --from-archive are mutually exclusive\n", 2);
  if (!toArchive && !fromArchive) return err("issuemd body: --all-open, --keep-latest, --keep and --block apply to --to-archive\n", 2);
  const mode = toArchive ? "--to-archive" : "--from-archive";
  const mixed = ([
    ["body-file", v["body-file"] != null], ["append", !!v.append], ["before", v.before != null],
    ["move-evidence", v["move-evidence"] != null], ["drop-block", v["drop-block"] != null],
    ["from-manifest", v["from-manifest"] != null], ["drop-criteria", !!v["drop-criteria"]], ["allow-archived-drop", !!v["allow-archived-drop"]],
    ["if-plan", v["if-plan"] != null],
  ] as const).filter(([, given]) => given).map(([name]) => `--${name}`);
  if (mixed.length > 0) return err(`issuemd body: ${mode} is its own mode; do not combine it with ${mixed.join(", ")}\n`, 2);
  if (fromArchive) {
    const guard = { kind: "preview-required" as const, message: () => previewRequired("--from-archive") };
    return executeWrite(context, rest[0] ?? "", !!v["dry-run"], { guard }, planBodyFromArchive, fromArchiveInput(rest, v));
  }
  if (!v["dry-run"] && v["if-unchanged"] == null) {
    return err(previewRequired(mode), 2);
  }
  const file = rest[0];
  if (file == null) return err(`usage: ${COMMANDS.body.usage}\n`, 2);
  const occurrence = parseOccurrence(v, "body");
  if (typeof occurrence === "object") return occurrence;

  const keep = (v.keep ?? []).map(labelArgument);
  const block = (v.block ?? []).map(labelArgument);
  const allOpen = !!v["all-open"];
  if (allOpen) {
    if (rest.length !== 1) return err("issuemd body: --all-open takes no ID; it runs --keep-latest on every open issue\n", 2);
    if (v["keep-latest"] == null) return err("issuemd body: --all-open needs --keep-latest N\n", 2);
    if (block.length > 0 || occurrence != null) return err("issuemd body: --block and --occurrence name blocks of one issue; they do not combine with --all-open\n", 2);
  } else {
    if (rest.length !== 2) return err(`usage: ${COMMANDS.body.usage}\n`, 2);
    if ((v["keep-latest"] != null) === (block.length > 0)) {
      return err("issuemd body: --to-archive needs exactly one of --keep-latest N or --block LABEL (repeatable)\n", 2);
    }
  }
  if (keep.length > 0 && v["keep-latest"] == null) return err("issuemd body: --keep applies to --keep-latest\n", 2);
  if (occurrence != null && block.length !== 1) return err("issuemd body: --occurrence applies to a single --block\n", 2);
  let select: EvidenceSelect;
  if (v["keep-latest"] != null) {
    if (!/^\d{1,6}$/.test(v["keep-latest"])) return err(`issuemd body: --keep-latest expects a whole number, got '${v["keep-latest"]}'\n`, 2);
    select = { keepLatest: Number(v["keep-latest"]), keep };
  } else {
    select = { block, ...(occurrence != null ? { occurrence } : {}) };
  }
  return bodyToArchive(context, file, allOpen ? undefined : rest[1]!, select, v);
}

const previewRequired = (mode: string) => `issuemd body: ${mode} needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n`;

/** `--from-archive`'s argv after the guard, in today's order. */
function fromArchiveInput(rest: string[], v: Values): FromArchiveInput | CliResult {
  if (rest[0] == null) return err(`usage: ${COMMANDS.body.usage}\n`, 2);
  const occurrence = parseOccurrence(v, "body");
  if (typeof occurrence === "object") return occurrence;
  if (v["all-open"] || v["keep-latest"] != null || v.keep != null || v.block != null || occurrence != null) {
    return err("issuemd body: --from-archive restores every evidence pointer block of one issue; it takes no --all-open, --keep-latest, --keep, --block or --occurrence\n", 2);
  }
  if (rest.length !== 2) return err(`usage: ${COMMANDS.body.usage}\n`, 2);
  return { idText: rest[1]! };
}

export function reviewHeadsNote(plans: EvidencePlan[], file: string): string {
  return plans.flatMap((plan) => {
    const labels = plan.skipped.filter(({ reason }) => reason === REVIEW_HEAD_WITHOUT_ORDER).map(({ label }) => label);
    const count = labels.length;
    if (count === 0) return [];
    const repeated = new Set(labels).size < count ? " (add --occurrence N for a label that appears more than once)" : "";
    const heads = count === 1 ? "1 review head carries" : `${count} review heads carry`;
    return [`#${plan.id} note: ${heads} no stamp, date or round number, so --keep-latest cannot rank ${count === 1 ? "it" : "them"} and ` +
      `${count === 1 ? "it stays" : "they stay"} in place; move one by name: issuemd body ${shellQuote(file)} ${plan.id} --to-archive --block LABEL${repeated}\n`];
  }).join("");
}

export function bodyToArchive(context: RunContext, file: string, idText: string | undefined, select: EvidenceSelect, v: Values): CliResult {
  const verb = "issuemd body --to-archive";
  const dry = !!v["dry-run"];
  const opened = openLedger(context, file, v["if-unchanged"]);
  if ("code" in opened) return opened;
  const { loaded, ledger, errors } = opened;
  const plans: EvidencePlan[] = [];
  const notes: string[] = [];
  if (idText !== undefined) {
    const found = findRow(ledger, idText);
    if (!found) return missingIssue("body", idText);
    if (found.table === "closed") {
      return err(`${verb}: #${idText} is closed; old rounds move out of open bodies only (a closed body is already in ${archiveNameHint(file)} or 附录)\n`, 2);
    }
    const planned = planEvidenceMove(ledger, idText, select);
    if ("error" in planned) return err(`${planned.error}\n`, planned.code);
    if (planned.unordered) {
      const refused = err(`${verb}: #${idText}: order: ${orderLine(planned)} — ${unorderedPair(planned)}; ` +
        `--keep-latest cannot pick the newest. Name the blocks to move instead: issuemd body ${file} ${idText} --to-archive --block LABEL (repeatable)\n`, 3);
      return { ...refused, meta: { id: idText, dryRun: dry, snapshot: loaded.snapshot, warnings: [], order: planned.order!, orderReason: planned.orderReason! } };
    }
    plans.push(planned);
  } else {
    const { keepLatest, keep } = select as { keepLatest: number; keep: string[] };
    const all = planAllOpenEvidence(ledger, file, keepLatest, keep);
    if ("error" in all) return err(`${all.error}; nothing written\n`, all.code);
    plans.push(...all.plans);
    notes.push(...all.notes);
  }

  const snapshot = reuseSnapshot(loaded.path, ledger);
  const evidence = planEvidenceCandidate(ledger, loaded.lines, plans, notes, localDate(), snapshot);
  if ("error" in evidence) return err(`${verb}: ${evidence.error}; nothing written\n`, evidence.code);
  const { frames, report, candidate, restored, items } = evidence;
  const batch = idText === undefined ? evidenceBatch(items) : undefined;
  const batchLine = batch?.line;
  const extra = { items, ...(batch ? { batch: batch.totals } : {}) };
  if (frames.length === 0) {
    const meta = { dryRun: dry, snapshot: loaded.snapshot, ...(dry ? {} : { snapshotBefore: loaded.snapshot }), report, warnings: [], extra, batchLine };
    return { code: 0, stdout: "(no changes)\n", stderr: (report ?? "") + reviewHeadsNote(plans, file) + (dry ? snapshotNote(context, loaded) : ""), meta };
  }

  const reservations = validateEvidenceMove(file, loaded, ledger, evidence);
  if ("code" in reservations) return reservations;

  const archiveName = archiveNameOf(loaded.path) ?? "the archive file";
  const ids = receiptIds(plans.filter((plan) => plan.runs.length > 0).map((plan) => `#${plan.id}`), !!v.json);
  const { result, archive: written, preview: planned } = commitWithArchive(context, file, loaded, errors, candidate, dry, frames, {
    ...(snapshot ? { reuseSnapshot: snapshot.prepared } : {}),
    report: (report ?? "") + reservations.warning,
    receipt: `${ids}: ${frames.length} evidence run(s) moved to ${archiveName}`,
    archiveRefusal: (reason) => ({ stderr: `issuemd body: ${reason}; nothing written\n` }),
    beforePublish: (lockedLines, finalLines) => {
      const problem = conservationProblem(lockedLines, finalLines, restored);
      return problem ? `conservation check failed: ${problem}` : undefined;
    },
    archiveSummary: true,
  });
  if (result.code !== 0 || !result.meta) return result;
  const archive = written
    ? { file: written.name, created: written.created, durable: written.durable, frames: written.frames }
    : planned ? { file: planned.name, created: planned.created, frames: planned.frames } : undefined;
  const created = createdNote(written);
  return {
    ...result,
    stderr: result.stderr + created,
    meta: { ...result.meta, ...(batchLine ? { batchLine } : {}), extra: { ...result.meta.extra, ...extra, ...(archive ? { archive } : {}) } },
  };
}

export function cmdBody(context: RunContext, rest: string[], v: Values): CliResult {
  if (v["to-archive"] || v["from-archive"] || v["all-open"] || v["keep-latest"] != null || v.keep != null || v.block != null) {
    return cmdBodyArchive(context, rest, v);
  }
  if (v["from-manifest"] != null) return cmdBodyFromManifest(context, rest, v);
  if (v.relabel != null || v.to != null) return bodyRelabel(context, rest, v);
  if (rest.length > 2) return extraArguments("body", rest.slice(2));
  const file = rest[0];
  const idText = rest[1];
  const moving = v["move-evidence"] != null;
  const occurrence = parseOccurrence(v, "body");
  if (typeof occurrence === "object") return occurrence;
  if (occurrence != null && v.before == null && v["drop-block"] == null && !moving) {
    return err("issuemd body: --occurrence needs --before, --drop-block or --move-evidence\n", 2);
  }
  if (v["drop-block"] != null) {
    if (moving || v["body-file"] != null || v.append || v.before != null || v["drop-criteria"] || v["allow-archived-drop"]) {
      return err("issuemd body: --drop-block is its own mode; do not combine it with --body-file, --append, --move-evidence, --drop-criteria or --allow-archived-drop\n", 2);
    }
    if (file == null || idText == null || rest.length !== 2) return err(`usage: ${COMMANDS.body.usage}\n`, 2);
    const guard = {
      kind: "preview-required" as const,
      message: () => "issuemd body: --drop-block deletes a block; preview with --dry-run, then pass --if-unchanged SNAPSHOT\n" +
        `${replayCommand(context.argv, new Set(), "--dry-run")}\n`,
    };
    return executeWrite(context, file, !!v["dry-run"], { guard }, planBodyDropBlock, { idText, block: v["drop-block"], occurrence });
  }
  // `body FILE ID --append` lacks only its input: name it, as `criteria`
  // and `narrow` do, instead of the five-form usage (#255).
  if (file != null && idText != null && rest.length === 2 && !moving && v.append && v["body-file"] == null) {
    return err("issuemd body: pass --body-file PATH (stdin: --body-file -)\n", 2);
  }
  if (file == null || idText == null || rest.length !== 2 ||
      (moving ? (v.append || v["body-file"] != null) : v["body-file"] == null)) {
    return err(`usage: ${COMMANDS.body.usage}\n`, 2);
  }
  if (v.before != null && !v.append) return err("issuemd body: --before applies to --append\n", 2);
  if (v["drop-criteria"] && (v.append || moving)) {
    return err("issuemd body: --drop-criteria only applies to a body replacement (--body-file without --append)\n", 2);
  }
  if (v["allow-archived-drop"] && (v.append || moving)) {
    return err("issuemd body: --allow-archived-drop only applies to a body replacement (--body-file without --append)\n", 2);
  }
  const inputRefusal = checkPreviewInputs(context, file, "body", v, "body-file");
  if (inputRefusal) return inputRefusal;
  const none = { guard: { kind: "none" as const } };
  if (moving) {
    // Same label spelling rules as show --label / --before: `**根因**`, `根因：`
    // and `根因` name one label (dogfood #194).
    const requested = labelName(v["move-evidence"]!.trim().replace(/^\*+|\*+$/g, "").trim());
    return executeWrite(context, file, !!v["dry-run"], none, planBodyMoveEvidence, { idText, requested, occurrence });
  }
  const read = readBodyFile(context, v["body-file"]!, "body");
  if ("code" in read) return read;
  return executeWrite(context, file, !!v["dry-run"], none, planBodyReplace, {
    idText, append: !!v.append, before: v.before, occurrence, lines: read.lines,
    dropCriteria: !!v["drop-criteria"], allowArchivedDrop: !!v["allow-archived-drop"],
  });
}

export function bodyRelabel(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  const idText = rest[1];
  if (v.relabel == null || v.to == null) return err("issuemd body: --relabel OLD and --to NEW go together\n", 2);
  if (file == null || idText == null || rest.length !== 2) return err(`usage: ${COMMANDS.body.usage}\n`, 2);
  if (v["body-file"] != null || v.append || v.before != null || v["move-evidence"] != null || v["drop-block"] != null ||
      v["drop-criteria"] || v["allow-archived-drop"]) {
    return err("issuemd body --relabel: it is its own mode; do not combine it with --body-file, --append, --before, --move-evidence, --drop-block, --drop-criteria or --allow-archived-drop\n", 2);
  }
  const guard = { kind: "preview-required" as const, message: () => "issuemd body --relabel: needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n" };
  return executeWrite(context, file, !!v["dry-run"], { guard }, planBodyRelabel, relabelInput(idText, v.relabel, v.to, v));
}

/** `--relabel`'s argv after the guard, in today's order. */
function relabelInput(idText: string, relabel: string, to: string, v: Values): RelabelInput | CliResult {
  const occurrence = parseOccurrence(v, "body");
  if (typeof occurrence === "object") return occurrence;
  const wanted = labelArgument(relabel);
  const next = to.trim();
  if (wanted === "") return err("issuemd body --relabel: OLD is empty\n", 2);
  if (next === "" || next.includes("**") || /[\r\n]/.test(to)) {
    return err("issuemd body --relabel: --to NEW must be a single line of text, not empty and without '**'\n", 2);
  }
  if (labelName(next) !== next) {
    return err(`issuemd body --relabel: --to '${next}' ends with a colon; give the name only, the line keeps its own colon\n`, 2);
  }
  return { idText, wanted, next, occurrence };
}

export function cmdBodyFromManifest(context: RunContext, rest: string[], v: Values): CliResult {
  const file = rest[0];
  const manifest = v["from-manifest"]!;
  if (file == null || rest.length !== 1) {
    return err(`usage: ${COMMANDS.body.usage}\n`, 2);
  }
  if (v["body-file"] != null || v.append || v.before != null || v["move-evidence"] != null || v["drop-criteria"] || v["allow-archived-drop"]) {
    return err("issuemd body --from-manifest: use the manifest alone (no ID, --body-file, --append, --before, --move-evidence, --drop-criteria, --allow-archived-drop); " +
      "opt in per item with \"dropCriteria\": true or \"allowRemove\": [labels, \"(archived)\"]\n", 2);
  }
  // The plan token binds the ledger bytes, path and every input, which is
  // stronger than a snapshot; accepting --if-unchanged and ignoring it would
  // promise a guard that is not there (dogfood #218).
  if (v["if-unchanged"] != null) {
    return err("issuemd body --from-manifest: --if-unchanged does not apply here; the --if-plan token from --dry-run already binds the reviewed ledger\n", 2);
  }
  const dry = !!v["dry-run"];
  const plan = v["if-plan"];
  if (dry === (plan != null)) {
    return err("issuemd body --from-manifest: choose exactly one of --dry-run or --if-plan TOKEN\n", 2);
  }
  if (plan != null && !parsePlanToken(plan)) {
    return err("issuemd body --from-manifest: --if-plan expects a token from the preview (v2:DATE:HASH, or v1:HASH)\n", 2);
  }
  let captured;
  try {
    captured = captureManifest(manifest, file);
  } catch (error) {
    const message = `issuemd body --from-manifest: ${(error as Error).message}\n`;
    const reason = manifestRetryReason(error);
    return reason ? retryPreview(context, message, reason) : err(message, 2);
  }
  const blocked = writeBlockReason(captured.ledger.bytes);
  // writeBlockReason only treats a bare CR as a line-ending problem when close
  // notes are present; the manifest path refuses it unconditionally.
  if (blocked === "utf8" || blocked === "eol" || captured.ledger.bytes.toString("latin1").includes("\r") && !captured.ledger.bytes.toString("latin1").includes("\r\n")) {
    return err("issuemd body --from-manifest: the ledger is not clean UTF-8 with one line-ending style; normalise it first\n", 2);
  }
  const doc: Document = { ...decodeDocument(captured.ledger.bytes), stat: captured.ledger.stat };
  const lines = doc.text === "" ? [] : (doc.finalNewline ? doc.text.slice(0, -1) : doc.text).split("\n");
  const source = joinDocument(lines, doc);
  const ledger = parseLedger(source);
  const unusable = unusableLedger(ledger);
  if (unusable) return unusable;
  const { errors, warnings: checked } = checkParsedLedger(ledger, file);
  const loaded = bindWriteSource({ doc, lines, path: captured.ledger.path, links: 1, snapshot: snapshotOf(source) }, { content: source, parsed: ledger });

  // Resolve each manifest item to one open, uniquely-owned body block.
  const blocks = bodyBlocks(ledger);
  type Target = { id: string; incoming: string[]; block: (typeof blocks)[number]; dropCriteria: boolean; allowRemove: string[] };
  const targets: Target[] = [];
  const itemStamps = new Map<string, StampCounts>();
  const unchangedViews: Record<string, unknown>[] = [];
  for (const item of captured.items) {
    const ownerRows = [
      ...ledger.rows.open.map((row) => ({ table: "open" as const, row })),
      ...ledger.rows.closed.map((row) => ({ table: "closed" as const, row })),
    ].filter(({ row }) => row.ids.some((span) => spanText(span) === item.id));
    const unreadable = ledger.unreadable.filter((row) => (row.ids ?? []).some((span) => spanText(span) === item.id));
    const owners = ownerRows.length + unreadable.length;
    if (owners !== 1) return err(`issuemd body --from-manifest: #${item.id} has ${owners} owners; each id must appear exactly once\n`, 2);
    if (unreadable.length > 0 || ownerRows[0]!.table !== "open") {
      return err(`issuemd body --from-manifest: #${item.id} is not an open issue\n`, 2);
    }
    const owned = blocks.filter((block) => spanText(block.id) === item.id);
    if (owned.length !== 1) return err(`issuemd body --from-manifest: #${item.id} has ${owned.length} body blocks; expected exactly one\n`, 2);
    // Same rule as one `body` write (dogfood #228): a block an unclosed fence
    // runs on from ends at EOF, and replacing it would swallow what follows.
    const openFence = unclosedFenceBefore(checked, owned[0]!.end);
    if (openFence) {
      return err(`issuemd body --from-manifest: an unclosed code fence opens at ${openFence}; #${item.id}'s body cannot be located safely; ` +
        "close the fence first; nothing written\n", 3);
    }
    const normalised = normaliseBody(item.bytes.toString("utf8"), "body --from-manifest", `#${item.id}: item file '${basename(item.path)}'`);
    if ("code" in normalised) return normalised;
    // Identical bodies are a no-op; skipping them keeps the original spacing
    // instead of re-normalising it through insertBlock.
    const current = trimBlank(lines.slice(owned[0]!.line, owned[0]!.end));
    // Stamps first (round 38 §8 R7): every check below, and the --if-plan
    // digest of the candidate, sees the reconciled lines.
    const reconciled = reconcileStamps(current, normalised.lines);
    const counts = { restored: reconciled.restored, dropped: reconciled.dropped, stripped: reconciled.stripped };
    if (stampCountsLine(counts)) itemStamps.set(item.id, counts);
    // An item the reconciled text leaves unchanged writes nothing; like a
    // single restore-only replace it still reports its stamp counts, in an
    // items[] entry marked noChanges, so the total stays the items' sum.
    // Round 41 G3: trailing blank lines alone are no change (middle lines stay byte-exact).
    const wanted = trimBlank(reconciled.lines);
    if (current.length === wanted.length && current.every((line, index) => line === wanted[index])) {
      if (itemStamps.has(item.id)) unchangedViews.push({ id: item.id, noChanges: true, stamps: counts });
      continue;
    }
    targets.push({ id: item.id, incoming: reconciled.lines, block: owned[0]!, dropCriteria: !!item.dropCriteria, allowRemove: item.allowRemove ?? [] });
  }
  const totalStamps: StampCounts = { restored: 0, dropped: 0, stripped: 0 };
  for (const counts of itemStamps.values()) {
    totalStamps.restored += counts.restored;
    totalStamps.dropped += counts.dropped;
    totalStamps.stripped += counts.stripped;
  }
  // Overlapping payloads would make the reverse-order splice ambiguous.
  const spans = targets.map((target) => [target.block.line, target.block.end] as const).sort((a, b) => a[0] - b[0]);
  for (let index = 1; index < spans.length; index++) {
    if (spans[index]![0] <= spans[index - 1]![1]) {
      return err("issuemd body --from-manifest: two selected bodies overlap; split the row first\n", 2);
    }
  }

  // Build the candidate by replacing each block's content in reverse order.
  let candidate = [...lines];
  const criteriaReports: string[] = [];
  const blockReports: string[] = [];
  const batchWarnings: Diagnostic[] = [];
  const itemViews: Record<string, unknown>[] = [];
  const refusals: string[] = [];
  for (const target of [...targets].sort((a, b) => b.block.line - a.block.line)) {
    const { block, incoming } = target;
    const heading = candidate[block.line - 1]!;
    const beforeBody = candidate.slice(block.line, block.end);
    // The same criteria rule as one `body --body-file` (dogfood #217): a wipe
    // needs the item's own "dropCriteria": true; a partial loss is named.
    const loss = criteriaLoss([heading, "", ...beforeBody], [heading, "", ...incoming]);
    if (loss.lost.length > 0 && loss.before.length > 0 && loss.after.length === 0 && !target.dropCriteria) {
      refusals.push(`#${target.id} would remove all ${loss.before.length} criteria items for #${target.id}: ${shownItems(loss.lost)}; ` +
        "keep them, or set \"dropCriteria\": true on that item");
    }
    if (loss.before.length !== loss.after.length) criteriaReports.push(`#${target.id} criteria: ${loss.before.length} → ${loss.after.length}`);
    if (loss.lost.length > 0) {
      if (loss.after.length > 0) criteriaReports.push(criteriaLossLine(target.id, loss).trimEnd());
      batchWarnings.push(criteriaLossDiagnostic(target.id, block.line, loss, loss.after.length === 0, "\"dropCriteria\": true"));
    }
    const reworded = criteriaChangedLine(target.id, loss).trimEnd();
    if (reworded) criteriaReports.push(reworded);
    // A batch can drop the newest review round with no structural error
    // (dogfood #215); every removed or emptied non-empty block must be named
    // in the item's "allowRemove". Criteria blocks follow the criteria rule.
    // Shrinks and removals are W280 records as in a single `body --body-file`
    // (round 38): one comparison, reported, never gated beyond allowRemove.
    const blocksReport = blockReport(target.id, block.line, [heading, "", ...beforeBody], [heading, "", ...incoming]);
    const removed = blocksReport.lost;
    batchWarnings.push(...blocksReport.warnings);
    // A pointer block's removal is governed by the marker rule below:
    // "(archived)" covers both the marker and its **外移记录** label.
    const archivedOk = target.allowRemove.includes(ARCHIVED_REMOVE);
    const unlisted = removed.filter(({ label }) => !isCriteriaLabel(label) && !target.allowRemove.includes(label) &&
      !(archivedOk && isPointerLabel(label)));
    if (unlisted.length > 0) {
      refusals.push(`#${target.id} would remove non-empty block(s) ${unlisted.map(({ label, emptied }) => label === PREAMBLE_BLOCK ? PREAMBLE_BLOCK : `**${label}**${emptied ? " (emptied)" : ""}`).join(", ")}; ` +
        `list them in that item's "allowRemove" to delete them on purpose`);
    }
    const duplicate = duplicateLabelNotice(target.id, [heading, "", ...incoming], block.line - 1);
    if (duplicate) blockReports.push(duplicate.trimEnd());
    // Name the item on every block line: a batch report mixes several ids.
    const delta = blocksReport.delta.trimEnd();
    if (delta) blockReports.push(delta.split("\n").map((line) => `#${target.id} ${line}`).join("\n"));
    const emptied = removedTextNotice(target.id, removed).trimEnd();
    if (emptied) blockReports.push(emptied);
    if (blocksReport.shrinkNotice) blockReports.push(blocksReport.shrinkNotice.trimEnd());
    itemViews.unshift({
      id: target.id,
      bytes: Buffer.byteLength(incoming.join("\n"), "utf8"),
      blocks: { added: blocksReport.added, removed, ...(blocksReport.renamed.length > 0 ? { renamed: blocksReport.renamed } : {}) },
      criteria: { from: loss.before.length, to: loss.after.length, removed: loss.lost, ...(loss.changed.length > 0 ? { changed: loss.changed } : {}) },
      ...(itemStamps.has(target.id) ? { stamps: itemStamps.get(target.id) } : {}),
    });
    // Same splice as a single `body --body-file`, so a batch and the
    // equivalent serial writes leave identical bytes (separator blank line
    // before the next heading included).
    candidate = insertBlock(removeLines(candidate, block.line, block.end - block.line + 1), block.line, [heading, "", ...incoming]);
  }
  const candidateContent = joinDocument(candidate, doc);
  const candidateDoc = parseLedger(candidateContent);
  // The marker guard (spec §15.6), per item: a dropped evidence pointer needs
  // that item's allowRemove: ["(archived)"]. Checked here as well as in the
  // gate because --dry-run never reaches the gate.
  const archivedAllowed = (marker: LostMarker) => targets.some((target) => target.allowRemove.includes(ARCHIVED_REMOVE) &&
    marker.line > target.block.line && marker.line <= target.block.end);
  const lostMarkers = lostArchiveMarkers(ledger, candidateDoc);
  const unexcused = unexcusedMarkers(lostMarkers, archivedAllowed);
  if (unexcused.length > 0) {
    const refusal = markerLossRefusal(file, unexcused, undefined, ledger);
    return { ...refusal, stderr: refusal.stderr.replace(/^issuemd:/, "issuemd body --from-manifest:") };
  }
  const orphaned = orphanWarning(lostMarkers, 'allowRemove: ["(archived)"]');
  if (orphaned) blockReports.push(orphaned.trimEnd());
  if (refusals.length > 0) {
    return err(`issuemd body --from-manifest: nothing written:\n${refusals.map((line) => `  ${line}`).join("\n")}\n`, 2);
  }

  // Proof 1: everything outside the selected bodies is byte-identical. Remove
  // the selected blocks from both sides and compare what is left.
  const strip = (source: string[], selected: (typeof targets)[number]["block"][]) => {
    const sorted = [...selected].sort((a, b) => b.line - a.line);
    let out = [...source];
    for (const block of sorted) out = [...out.slice(0, block.line - 1), ...out.slice(block.end)];
    return out;
  };
  const oldSelected = targets.map((target) => target.block);
  const newBlocks = bodyBlocks(candidateDoc);
  const newSelected = targets.map((target) => {
    const found = newBlocks.find((block) => spanText(block.id) === target.id);
    if (!found) return undefined;
    return found;
  });
  if (newSelected.some((block) => block == null)) {
    return err("issuemd body --from-manifest: a selected body vanished from the candidate; nothing written\n", 3);
  }
  const oldRemainder = strip(lines, oldSelected);
  const newRemainder = strip(candidate, newSelected as (typeof targets)[number]["block"][]);
  if (JSON.stringify(oldRemainder) !== JSON.stringify(newRemainder)) {
    return err("issuemd body --from-manifest: the batch would change bytes outside the selected bodies; nothing written\n", 3);
  }
  // Proof 2: a selected body must not (re)define a link reference that already
// exists elsewhere in the ledger with a different target — an untouched
// `[x][ref]` elsewhere would then silently follow the new definition. The body
// being replaced does not carry that definition away, so comparing the whole
// document's old/new maps misses it; compare selected-body definitions against
// everything outside the selected bodies.
  const refDefs = (source: string[]) => {
    const map = new Map<string, string>();
    for (const line of source) {
      const match = /^\s{0,3}\[([^\]]+)\]:\s*(\S.*)$/.exec(line);
      if (match) map.set(match[1]!.trim().toLowerCase(), match[2]!.trim());
    }
    return map;
  };
  const outsideRefs = refDefs(oldRemainder);
  for (const target of targets) {
    for (const [name, targetUrl] of refDefs([`### Issue ${target.id}: x`, "", ...target.incoming])) {
      const existing = outsideRefs.get(name);
      if (existing != null && existing !== targetUrl) {
        return err(`issuemd body --from-manifest: #${target.id} retargets link reference [${name}] (already ${existing}); nothing written\n`, 3);
      }
    }
  }
  // Proof 3: no archive (visible, hidden or malformed) changes its framing or payload.
  if (archiveFramingSnapshot(ledger) !== archiveFramingSnapshot(candidateDoc) ||
      archivePayloadSnapshot(ledger) !== archivePayloadSnapshot(candidateDoc)) {
    return err("issuemd body --from-manifest: the batch would change a kept-body archive; nothing written\n", 3);
  }

  const token = planTokenFor({
    version: 1,
    ledger: { ...ledgerIdentity(captured.ledger.path), hash: createHash("sha256").update(captured.ledger.bytes).digest("hex") },
    manifest: { path: captured.manifestPath, parent: captured.manifestParentIdentity, hash: createHash("sha256").update(captured.manifestBytes).digest("hex") },
    items: captured.items.map((item) => ({ id: item.id, path: item.path, parent: item.parentIdentity, hash: createHash("sha256").update(item.bytes).digest("hex") })),
    candidate: createHash("sha256").update(joinDocument(terminate(candidate, doc, lines), doc), "utf8").digest("hex"),
    options: { apply: true },
  }, planDate(v), givenPlan(v));
  const report = [
    ...targets.map((target) => `#${target.id} body replaced, ${Buffer.byteLength(target.incoming.join("\n"), "utf8")} bytes`),
    ...criteriaReports,
    ...blockReports.filter(Boolean),
  ].join("\n");

  const unchangedExtra = unchangedViews.length > 0 ? { extra: { items: unchangedViews } } : {};
  if (dry) {
    if (targets.length === 0) {
      return withStampCounts({ code: 0, stdout: "(no changes)\n", stderr: "", meta: { dryRun: true, snapshot: loaded.snapshot, diff: "(no changes)", plan: token, warnings: [], ...unchangedExtra } }, totalStamps);
    }
    const diff = unifiedDiff(lines, candidate, file, doc.finalNewline, doc.eol, doc.bom ? "﻿" : "");
    return withStampCounts({
      code: 0,
      stdout: diff || "(no changes)\n",
      stderr: `${report}\nplan: ${token}\nsnapshot: ${loaded.snapshot}\n`,
      meta: { dryRun: true, snapshot: loaded.snapshot, diff: diff || "(no changes)", plan: token, report, warnings: batchWarnings, extra: { items: [...itemViews, ...unchangedViews] } },
    }, totalStamps);
  }
  // The plan binds the exact inputs; a mismatch means something changed after
  // review, so refuse with exit 4 (retryable), never write half a batch.
  if (token !== plan) {
    return retryPreview(context, `issuemd body --from-manifest: the ledger, manifest or a body changed since the preview ${planBound(file)}\n`, "plan-changed");
  }
  if (targets.length === 0) {
    return withStampCounts({ code: 0, stdout: "(no changes)\n", stderr: "", meta: { dryRun: false, snapshot: loaded.snapshot, snapshotBefore: loaded.snapshot, warnings: [], ...unchangedExtra } }, totalStamps);
  }
  const result = commitEditPlan(context, file, { source: { loaded, ledger, errors, warnings: checked }, candidate }, false, {
    candidateParse: { content: candidateContent, parsed: candidateDoc },
    receipt: `body --from-manifest (${targets.length} bodies)`, writeWarnings: batchWarnings, archivedMarkers: { allowDrop: archivedAllowed },
  });
  if (result.code !== 0) return result;
  const tagged = result.meta ? { ...result, meta: { ...result.meta, report, extra: { items: [...itemViews, ...unchangedViews] } } } : result;
  return withStampCounts({ ...tagged, stderr: result.stderr + (report ? `${report}\n` : "") }, totalStamps);
}

