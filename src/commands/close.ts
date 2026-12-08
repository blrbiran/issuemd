/**
 * `close` (single, batch, criteria-to-archive), `compact` and `section`: the archive-publishing closes.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 *
 * @internal
 */
import { createHash } from "node:crypto";
import { retryPreview } from "../cli-token.js";
import { commitArchiveEditPlan, executeWrite } from "../write/executor.js";
import type { ApplyPolicy } from "../write/types.js";
import { planClose } from "../write/planners/close-open.js";
import { planCloseBatchWrite, type CloseBatchInput } from "../write/planners/close-batch.js";
import { planSection } from "../write/planners/section.js";
import {
  criteriaAlreadyNote, criteriaManifestTokenOf, criteriaMoveItems, criteriaMoveLines, manifestHash, planCloseCriteriaManifest, planCloseCriteriaToArchive,
  unserialisableCriteria,
} from "../write/planners/close-criteria.js";
import { closeNoteMoveLines, planCloseNotesToArchive } from "../write/planners/close-notes.js";
import { createdNote, manifestRetryReason, openLedger } from "../cli-commit.js";
import { type RunContext, readInputBytes, checkPreviewInputs, snapshotNote } from "../cli-preview.js";
import { archiveNameHint, onceArchive, parseOccurrence, statusCategory, Values } from "../cli-shared.js";
import { TextDecoder } from "node:util";
import { captureJsonManifest, capturePlanManifestBytes, compactPlanToken, criteriaManifestItems, ledgerIdentity, manifestPlanToken, parsePlanToken, CapturedJson, CriteriaManifestItem } from "../body-manifest.js";
import { compareCompactIntent, encodeCompactIntent, intentDateCurrent, MAX_COMPACT_INTENT_TOKEN, verifyCompactIntent, CompactIntentChange, DecodedCompactIntent } from "../compact-intent.js";
import { planCompactCandidate, runCompactAttempts, sectionSelector } from "../compact-workflow.js";
import { freedIds } from "../drop.js";
import { archiveForReservations } from "../archive-reservations.js";
import { shellQuote } from "../cli-text.js";
import { structuralView } from "../ledger.js";
import { COMMANDS } from "../cli-help.js";
import { receiptIds } from "../cli-format.js";
import { badIdText, err, CliResult } from "../cli-result.js";
import { shellQuoteTitle } from "../marker-guard.js";
import { localDate } from "../local-date.js";
import { readCriteriaFile, planBound, labelArgument, givenPlan, planDate } from "./write-shared.js";

export function closeNoteInput(context: RunContext, v: Values): { lines: string[]; digest: string } | CliResult | undefined {
  if (v.note != null && v["note-file"] != null) return err("issuemd close: choose --note or --note-file\n", 2);
  if (v.note == null && v["note-file"] == null) return undefined;
  let text: string;
  if (v.note != null) {
    text = v.note;
    if (/[\r\n]/.test(text) || Array.from(text).some((char) => char.codePointAt(0) === 0x2028 || char.codePointAt(0) === 0x2029)) return err("issuemd close: --note must be one line\n", 2);
  } else {
    const raw = readInputBytes(context, "note-file", v["note-file"]!, "close");
    if (!Buffer.isBuffer(raw)) return raw;
    if (raw.length > 16 * 1024 + 3) return err("issuemd close: note exceeds 16 KiB\n", 2);
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    } catch {
      return err("issuemd close: cannot read --note-file as UTF-8\n", 2);
    }
    if (/\r(?!\n)/.test(text)) return err("issuemd close: note contains a bare CR\n", 2);
    text = text.replaceAll("\r\n", "\n");
  }
  if (/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text)) return err("issuemd close: note contains a control character\n", 2);
  text = text.trim();
  const lines = text.split("\n");
  if (!text || lines.length > 300 || Buffer.byteLength(text) > 16 * 1024) return err("issuemd close: note must be nonempty and at most 300 lines / 16 KiB\n", 2);
  return { lines, digest: createHash("sha256").update(text).digest("hex") };
}

export function closeBatch(context: RunContext, rest: string[], v: Values): CliResult {
  // Round 73: planned by write/planners/close-batch.ts through the executor.
  return executeWrite(context, rest[0]!, !!v["dry-run"], { guard: { kind: "none" } }, planCloseBatchWrite, closeBatchInput(context, rest, v));
}

/** The batch's argv and inputs, in today's order (all before the ledger is opened). */
function closeBatchInput(context: RunContext, rest: string[], v: Values): CloseBatchInput | CliResult {
  const file = rest[0]!;
  const ids = rest.slice(1);
  const several = ids.join(" ");
  if (v.criteria != null || v["criteria-file"] != null) {
    const flag = v.criteria != null ? "--criteria" : "--criteria-file";
    return err(`issuemd close: ${flag} records one conclusion for one id; close ${several} with --criteria-from-body or --no-criteria, or one at a time with ${flag}\n`, 2);
  }
  if (v["if-plan"] != null) {
    return err("issuemd close: --if-plan does not apply to several ids; preview with --dry-run and apply with the --if-unchanged it prints\n", 2);
  }
  const repeated = ids.find((id, at) => ids.indexOf(id) !== at);
  if (repeated != null) return err(`issuemd close: #${repeated} is repeated in ${several}\n`, 2);
  if (v["keep-body"] && v["drop-body"]) return err("issuemd close: choose --keep-body (archive the body) or --drop-body (delete it), not both\n", 2);
  const criteriaFlags = [!!v["criteria-from-body"], !!v["no-criteria"]].filter(Boolean).length;
  if (criteriaFlags > 1) return err("issuemd close: choose one of --criteria, --criteria-file, --criteria-from-body, --no-criteria\n", 2);
  const status = v.status ?? "已修";
  if (statusCategory(status) !== "closed") return err(`issuemd close: '${status}' is not a closed status\n`, 2);
  const ungated = !v["dry-run"] && v["if-unchanged"] == null;
  const inputRefusal = checkPreviewInputs(context, file, "close", v, "note-file");
  if (inputRefusal) return inputRefusal;
  const note = closeNoteInput(context, v);
  if (note && "code" in note) return note;
  return { ids, v, note, status, ungated, ...closeIO(context) };
}

/** The IO a close planner reaches only through its input: the archive name hint (lstat) and the retryable refusal (current snapshot). */
function closeIO(context: RunContext) {
  return {
    // IO created here, in the command layer, and handed to the planner as a function: the lstat.
    archiveNameHint,
    // IO created here, in the command layer, and handed to the planner as a function: the current snapshot read.
    stale: (message: string) => retryPreview(context, message, "plan-changed"),
  };
}

export function cmdClose(context: RunContext, rest: string[], v: Values): CliResult {
  const result = closeCommand(context, rest, v);
  // Several ids (round 40 §12 R6): the envelope names them all in `ids`, on
  // every refusal too, never the first one as `id`.
  if (rest.length <= 2) return result;
  const { id: _single, ...meta } = result.meta ?? { dryRun: !!v["dry-run"], snapshot: "", warnings: [] };
  return { ...result, meta: { ...meta, ids: rest.slice(1) } };
}

export function closeCommand(context: RunContext, rest: string[], v: Values): CliResult {
  // Round 40 §5 (#249): the flag only qualifies a closed id's --criteria rewrite.
  if (v["replace-archived-criteria"] && v.criteria == null && v["criteria-file"] == null) {
    return err("issuemd close: --replace-archived-criteria qualifies --criteria or --criteria-file on a closed id; pass one of them\n", 2);
  }
  if (v["notes-to-archive"]) return closeNotesToArchive(context, rest, v);
  if (v["keep-latest"] != null) return err("issuemd close: --keep-latest applies to --notes-to-archive\n", 2);
  if ((v.supersedes?.length ?? 0) > 1) return err("issuemd close: --supersedes takes one key\n", 2);
  const supersedes = v.supersedes?.[0];
  if (supersedes != null) {
    if (v["criteria-to-archive"] || v["criteria-manifest"] != null) {
      return err("issuemd close: --supersedes marks a close note; it does not apply to --criteria-to-archive or --criteria-manifest\n", 2);
    }
    if (v.note == null && v["note-file"] == null) {
      return err("issuemd close: --supersedes needs --note or --note-file: the new note is the correction\n", 2);
    }
    if (rest.length > 2) return err("issuemd close: --supersedes applies to one id; close the others separately\n", 2);
    if (!/^[1-9]\d*[a-z]?\.[1-9]\d*$/.test(supersedes)) {
      return err(`issuemd close: --supersedes takes a close note key (ID.N, for example ${rest[1] ?? "14"}.1); 'show FILE ID' lists them\n`, 2);
    }
  }
  // Several ids (round 40 §5): every flag that names one id's content is refused.
  if (rest.length > 2) {
    for (const flag of ["criteria-to-archive", "criteria-manifest"] as const) {
      if (v[flag] === true || typeof v[flag] === "string") {
        return err(`issuemd close: --${flag} does not apply to several ids; run it for one id at a time\n`, 2);
      }
    }
  }
  if (v["criteria-to-archive"] || v["criteria-manifest"] != null) return closeCriteriaArchive(context, rest, v);
  if (v.summary != null) return err("issuemd close: --summary applies to --criteria-to-archive\n", 2);
  if (rest.length > 2) return closeBatch(context, rest, v);
  const file = rest[0];
  const idText = rest[1];
  if (file == null || idText == null || rest.length !== 2) {
    return err(`usage: ${COMMANDS.close.usage}\n`, 2);
  }
  if (v["if-plan"] != null && (v.note == null && v["note-file"] == null || !parsePlanToken(v["if-plan"]))) {
    return err("issuemd close: --if-plan requires a note and a valid token from the preview (v2:DATE:HASH, or v1:HASH)\n", 2);
  }
  if (v["if-plan"] != null && v["dry-run"]) return err("issuemd close: --if-plan cannot be combined with --dry-run\n", 2);
  if (v["keep-body"] && v["drop-body"]) return err("issuemd close: choose --keep-body (archive the body) or --drop-body (delete it), not both\n", 2);
  const inputRefusal = checkPreviewInputs(context, file, "close", v, "note-file", "criteria-file");
  if (inputRefusal) return inputRefusal;
  const note = closeNoteInput(context, v);
  if (note && "code" in note) return note;
  if (v.criteria != null && v["criteria-file"] != null) {
    return err("issuemd close: choose --criteria or --criteria-file\n", 2);
  }
  // `--criteria "$CRIT"` with CRIT unset is the usual way to pass nothing;
  // that is --no-criteria by accident, so say so instead of writing it.
  if (v.criteria != null && v.criteria.trim() === "") {
    return err("issuemd close: --criteria is empty; pass the criteria text, or --no-criteria to close without any\n", 2);
  }
  // A table cell cannot hold a newline. Folding it to spaces silently joined
  // items (`1. 甲 2. 乙 3. 丙`, dogfood #174); refuse and name the ways out.
  if (v.criteria != null && /[\r\n\u2028\u2029]/.test(v.criteria)) {
    return err(
      "issuemd close: --criteria must be one line for a table cell (a cell cannot hold a newline). " +
        "Use --criteria-from-body (default, keeps the items), --keep-body, a one-line --criteria-file, " +
        "or join the items with '；' on one line\n",
      2,
    );
  }
  // The cell write path takes exactly one line; `--criteria-file` is accepted
  // for a symmetric CLI, but a multi-line file is refused for the same reason
  // once the ledger is open, so the refusal can look at the body (round 40 §9).
  let cellCriteria: string | undefined = v.criteria ?? undefined;
  let criteriaFile: { lines: string[] } | undefined;
  if (v["criteria-file"] != null) {
    const read = readCriteriaFile(context, v["criteria-file"], "close");
    if ("code" in read) return read;
    criteriaFile = read;
    if (read.lines.length === 1) cellCriteria = read.lines[0]!;
  }
  const criteriaFlags = [cellCriteria != null || criteriaFile != null, !!v["criteria-from-body"], !!v["no-criteria"]].filter(Boolean).length;
  if (criteriaFlags > 1) {
    return err("issuemd close: choose one of --criteria, --criteria-file, --criteria-from-body, --no-criteria\n", 2);
  }
  // Round 73: planned by write/planners/close-open.ts through the executor,
  // which compares the --if-plan token and wraps a 2/3 refusal as 4.
  const policy: ApplyPolicy = {
    guard: { kind: "none" },
    planToken: v["if-plan"] != null ? { given: v["if-plan"] } : {},
    wrapIfPlanFailure: { lead: "issuemd close: --if-plan no longer matches a safe candidate\n", already: / --if-plan no longer matches/ },
  };
  return executeWrite(context, file, !!v["dry-run"], policy, planClose, {
    idText, v, note, cellCriteria, criteriaFileLines: criteriaFile && criteriaFile.lines.length !== 1 ? criteriaFile.lines.length : undefined,
    supersedes, ...closeIO(context),
  });
}

export function closeCriteriaArchive(context: RunContext, rest: string[], v: Values): CliResult {
  const manifest = v["criteria-manifest"];
  const verb = manifest != null ? "issuemd close --criteria-manifest" : "issuemd close --criteria-to-archive";
  if (manifest != null && v["criteria-to-archive"]) return err("issuemd close: --criteria-to-archive moves one id; --criteria-manifest moves a batch. Choose one\n", 2);
  const mixed = ([
    ["status", v.status != null], ["criteria", v.criteria != null], ["criteria-file", v["criteria-file"] != null],
    ["criteria-from-body", !!v["criteria-from-body"]], ["no-criteria", !!v["no-criteria"]], ["keep-body", !!v["keep-body"]],
    ["drop-body", !!v["drop-body"]], ["note", v.note != null], ["note-file", v["note-file"] != null],
  ] as const).filter(([, given]) => given).map(([name]) => `--${name}`);
  if (mixed.length > 0) return err(`${verb}: moves criteria only; do not combine it with ${mixed.join(", ")}\n`, 2);
  const file = rest[0];
  const dry = !!v["dry-run"];
  if (manifest != null) {
    if (file == null || rest.length !== 1) return err(`usage: ${COMMANDS.close.usage}\n`, 2);
    if (v.summary != null) return err(`${verb}: each item carries its own "summary"; --summary applies to --criteria-to-archive\n`, 2);
    if (v["if-unchanged"] != null) return err(`${verb}: --if-unchanged does not apply here; the --if-plan token from --dry-run binds the ledger and the manifest\n`, 2);
    // Round 73: planned by write/planners/close-criteria.ts. The executor
    // opens the ledger with the manifest, computes, compares and prints the
    // plan token, and puts it on every result.
    const plan = v["if-plan"];
    const input = plan != null && !parsePlanToken(plan)
      ? err(`${verb}: --if-plan expects a token from the preview (v2:DATE:HASH, or v1:HASH)\n`, 2)
      : { manifest };
    return executeWrite(context, file, dry, {
      guard: { kind: "dry-run-xor-if-plan", message: `${verb}: choose exactly one of --dry-run or --if-plan TOKEN\n` },
      sourceGate: false,
      open: { manifest, verb, kind: "criteria" },
      planToken: {
        compute: (snap, candidate) => criteriaManifestTokenOf(snap, manifest, plan, candidate),
        ...(plan != null ? { given: plan } : {}),
        stale: `${verb}: the ledger or the manifest changed since the preview ${planBound(file)}\n`,
        gatesApply: true,
      },
    }, planCloseCriteriaManifest, input);
  }
  if (file == null || rest.length !== 2) return err(`usage: ${COMMANDS.close.usage}\n`, 2);
  if (v["if-plan"] != null) return err(`${verb}: one id is gated by --if-unchanged SNAPSHOT; --if-plan applies to --criteria-manifest\n`, 2);
  // Round 73: planned by write/planners/close-criteria.ts through the executor.
  const message = `${verb}: needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n`;
  const summary = v.summary == null || v.summary === "auto" ? null : v.summary;
  return executeWrite(context, file, dry, { guard: { kind: "preview-required", message: () => message } }, planCloseCriteriaToArchive, { idText: rest[1]!, summary });
}

export function closeNotesToArchive(context: RunContext, rest: string[], v: Values): CliResult {
  const verb = "issuemd close --notes-to-archive";
  const mixed = ([
    "status", "criteria", "criteria-file", "criteria-from-body", "no-criteria", "keep-body", "drop-body", "note", "note-file",
    "supersedes", "criteria-to-archive", "summary", "criteria-manifest", "if-plan",
  ] as const).filter((name) => v[name] != null && v[name] !== false).map((name) => `--${name}`);
  if (mixed.length > 0) return err(`${verb} is its own mode; do not combine it with ${mixed.join(", ")}\n`, 2);
  if (rest.length > 2) return err(`${verb} takes one ID; for every id use: issuemd compact FILE --close-notes keep-latest=N\n`, 2);
  const file = rest[0];
  const idArg = rest[1];
  if (file == null || idArg == null) return err(`usage: ${COMMANDS.close.usage}\n`, 2);
  const keepLatest = closeNotesKeepLatest(v["keep-latest"], `${verb}: needs --keep-latest N`);
  if (typeof keepLatest !== "number") return keepLatest;
  // Round 73: planned by write/planners/close-notes.ts through the executor;
  // a bad id ranks after the preview guard, as before.
  const message = `${verb} needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n`;
  const input = badIdText("close", idArg) ?? { idText: idArg, keepLatest, json: !!v.json };
  return executeWrite(context, file, !!v["dry-run"], { guard: { kind: "preview-required", message: () => message } }, planCloseNotesToArchive, input);
}

export function closeNotesKeepLatest(value: string | undefined, missing: string): number | CliResult {
  if (value == null) return err(`${missing} (N ≥ 1): the newest N close notes of each id stay in 附录; there is no default\n`, 2);
  if (!/^\d{1,6}$/.test(value)) return err(`issuemd: --keep-latest expects a whole number, got '${value}'\n`, 2);
  const keepLatest = Number(value);
  if (keepLatest < 1) return err("issuemd: keep-latest 0 would move every close note; N must be at least 1, so the newest note stays in 附录\n", 2);
  return keepLatest;
}

export function cmdSection(context: RunContext, rest: string[], v: Values): CliResult {
  const [file, title] = rest;
  const modes = (["drop", "to-archive", "from-archive"] as const).filter((mode) => !!v[mode]);
  if (modes.length > 1) return err(`issuemd section: ${modes.map((mode) => `--${mode}`).join(", ")} are mutually exclusive\n`, 2);
  if (file == null || title == null || rest.length !== 2 || modes.length === 0) return err(`usage: ${COMMANDS.section.usage}\n`, 2);
  const mode = modes[0]!;
  const message = mode === "drop"
    ? "issuemd section: --drop deletes a section; preview with --dry-run, then pass --if-unchanged SNAPSHOT\n"
    : `issuemd section: --${mode} needs --dry-run to preview, then --if-unchanged SNAPSHOT (from the preview) to apply\n`;
  const occurrence = parseOccurrence(v, "section");
  // The archive modes report a bad --occurrence before the ledger opens; --drop after (today's order).
  const input = mode !== "drop" && typeof occurrence === "object" ? occurrence : { mode, title, occurrence };
  return executeWrite(context, file, !!v["dry-run"], { guard: { kind: "preview-required", message: () => message } }, planSection, input);
}

export function cmdCompact(context: RunContext, rest: string[], v: Values): CliResult {
  return runCompactAttempts(v["if-plan"], (intent) => compactAttempt(context, rest, v, intent));
}

export function changedCompactPlan(context: RunContext, changed: CompactIntentChange[]): CliResult {
  const summary = changed.slice(0, 5).map(({ id, label, why }) => `${id.startsWith("#") ? id : `#${id}`} ${label}: ${why}`).join("; ");
  const more = changed.length > 5 ? `; ${changed.length - 5} more` : "";
  return retryPreview(context, `issuemd compact: the reviewed move changed (${summary}${more}); re-run --dry-run\n`, "plan-changed", { changed });
}

export function compactAttempt(context: RunContext, rest: string[], v: Values, intent: DecodedCompactIntent | undefined): CliResult {
  const verb = "issuemd compact";
  const file = rest[0];
  if (file == null || rest.length !== 1) return err(`usage: ${COMMANDS.compact.usage}\n`, 2);
  const dry = !!v["dry-run"];
  const plan = v["if-plan"];
  if (v["if-unchanged"] != null) return err(`${verb}: --if-unchanged does not apply here; the --if-plan token from --dry-run binds the ledger, the options and the manifest\n`, 2);
  if (dry === (plan != null)) return err(`${verb}: choose exactly one of --dry-run or --if-plan TOKEN\n`, 2);
  if (plan != null && !intent && !parsePlanToken(plan)) return err(`${verb}: --if-plan expects a v3, v2 or v1 token from the preview\n`, 2);
  if (intent && !intentDateCurrent(intent.date, localDate())) return retryPreview(context, `${verb}: the preview date is outside the accepted window; re-run --dry-run\n`, "plan-changed");
  let keepLatest: number | undefined;
  if (v.bodies != null) {
    const match = /^keep-latest=(\d{1,6})$/.exec(v.bodies);
    if (!match) return err(`${verb}: --bodies expects keep-latest=N, got '${v.bodies}'\n`, 2);
    keepLatest = Number(match[1]);
    if (keepLatest < 1) return err(`${verb}: --bodies keep-latest=0 would move every round; N must be at least 1\n`, 2);
  }
  const keep = [...new Set((v.keep ?? []).map(labelArgument))];
  if (keep.length > 0 && keepLatest === undefined) return err(`${verb}: --keep applies to --bodies keep-latest=N\n`, 2);
  // Round 40 §4: older close-note frames of every id, keep-latest required.
  let noteKeep: number | undefined;
  if (v["close-notes"] != null) {
    const match = /^keep-latest=(.*)$/.exec(v["close-notes"]);
    if (!match) return err(`${verb}: --close-notes expects keep-latest=N, got '${v["close-notes"]}'\n`, 2);
    const parsed = closeNotesKeepLatest(match[1], `${verb}: --close-notes needs keep-latest=N`);
    if (typeof parsed !== "number") return parsed;
    noteKeep = parsed;
  }
  const sections = v.section ?? [];
  const manifestPath = v["criteria-manifest"];
  // The plan binds what the run does, not how it was spelled. `closeNotes`
  // joins only when given, so a token from before round 40 still matches.
  const options = { bodies: keepLatest ?? null, keep: [...keep].sort(), sections, criteriaManifest: manifestPath != null, ...(noteKeep !== undefined ? { closeNotes: noteKeep } : {}) };

  const refusals: { line: string; code: number }[] = [];
  let captured: CapturedJson | undefined;
  let items: CriteriaManifestItem[] = [];
  const digestOf = (manifest: CapturedJson["manifest"]) =>
    manifestPlanToken({ path: manifest.path, parent: manifest.parentIdentity, hash: manifestHash(manifest.bytes) });
  if (manifestPath != null) {
    try {
      captured = captureJsonManifest(manifestPath, file);
      items = criteriaManifestItems(captured.parsed);
    } catch (error) {
      const line = `--criteria-manifest: ${(error as Error).message}`;
      const reason = manifestRetryReason(error);
      if (reason) return retryPreview(context, `${verb}: nothing written:\n  ${line}\n`, reason);
      refusals.push({ line, code: 2 });
    }
  }
  const opened = openLedger(context, file);
  if ("code" in opened) return opened;
  const { loaded } = opened;
  const asLedger = (lines: string[]) => structuralView(lines, loaded.doc.finalNewline);
  const date = intent?.date ?? planDate(v);
  const binding = {
    ledger: ledgerIdentity(loaded.path),
    options: { ...options, sections: sections.map(sectionSelector) },
    manifest: captured ? digestOf(captured.manifest) : undefined,
  };
  if (intent && !verifyCompactIntent(intent, binding)) {
    return retryPreview(context, `${verb}: the file, options or manifest differ from the preview ${planBound(file)}\n`, "plan-changed");
  }
  const candidate = planCompactCandidate({
    opened, file, quotedFile: shellQuote(file), intent, date, dry, sections, keepLatest, keep, noteKeep, items,
    services: { quoteTitle: shellQuoteTitle, onceArchive, unserialisableCriteria, criteriaMoveLines,
      criteriaMoveItems, closeNoteMoveLines },
  });
  const { logical, lines, frames, report, jsonItems, unchanged, snapshot, archiveSnapshot, archiveName, prove } = candidate;
  refusals.push(...candidate.refusals);
  const already = criteriaAlreadyNote(unchanged);

  if (intent) {
    const changed = compareCompactIntent(intent.items, logical);
    if (changed.length) return changedCompactPlan(context, changed);
  }
  if (refusals.length > 0) {
    // Any structural refusal (exit 3) wins; everything else is input (exit 2).
    const code = refusals.some((refusal) => refusal.code === 3) ? 3 : 2;
    return err(`${verb}: nothing written:\n${refusals.map(({ line }) => `  ${line}`).join("\n")}\n`, code);
  }
  const legacy = compactPlanToken(loaded.snapshot, options, binding.manifest, binding.ledger, date, givenPlan(v));
  if (plan != null && !intent && plan !== legacy) {
    return retryPreview(context, `${verb}: the ledger, the options or the manifest changed since the preview ${planBound(file)}\n`, "plan-changed");
  }
  const encoded = dry ? encodeCompactIntent(date, { snapshot: loaded.snapshot, items: logical }, binding) : undefined;
  const oversized = encoded !== undefined && encoded.length > MAX_COMPACT_INTENT_TOKEN;
  const token = intent ? plan! : encoded && !oversized ? encoded : legacy;
  if (oversized) report.push("note: the reviewed intent exceeds 16 KiB; this preview uses a v2 whole-ledger token");
  if (intent && intent.snapshot !== loaded.snapshot) report.push(`applied on newer bytes (preview snapshot ${intent.snapshot} → ${loaded.snapshot})`);
  const shown = report.length > 0 ? report.join("\n") + "\n" : "";
  if (frames.length === 0) {
    const meta = { dryRun: dry, snapshot: loaded.snapshot, ...(dry ? {} : { snapshotBefore: loaded.snapshot }), report: shown || undefined, plan: token, warnings: [], extra: { items: jsonItems } };
    return { code: 0, stdout: "(no changes)\n", stderr: shown + already + (dry ? snapshotNote(context, loaded, { kind: "if-plan", token }) : ""), meta };
  }

  // Ids cited only in the moved text stay reserved by the new frames (spec §15.2).
  const reservations = snapshot ? { archive: archiveSnapshot?.parsed, warning: "" } : archiveForReservations(file);
  const archiveAfter = { frames: [...(reservations.archive?.frames ?? []), ...frames] };
  const freed = freedIds(opened.ledger, asLedger(lines), reservations.archive, archiveAfter);
  if (freed) return err(`${verb}: this compaction would free ids the moved text reserves by reference (${freed}); nothing written\n`, 3);

  const beforePublish = () => {
    const current = ledgerIdentity(file);
    if (current.real !== binding.ledger.real || current.parent !== binding.ledger.parent) {
      return { stale: `${verb}: the ledger's identity changed since planning; re-run --dry-run` };
    }
    if (manifestPath != null) {
      try {
        const again = capturePlanManifestBytes(manifestPath);
        const first = captured!.manifest;
        if (again.path !== first.path || again.parentIdentity !== first.parentIdentity ||
            (intent && (again.stat.ino !== first.stat.ino || again.stat.dev !== first.stat.dev)) || !again.bytes.equals(first.bytes)) {
          return { stale: `${verb}: the manifest changed since the preview; re-run --dry-run and retry` };
        }
      } catch (error) {
        return { stale: `${verb}: the manifest can no longer be read (${(error as Error).message}); re-run --dry-run and retry`, reason: manifestRetryReason(error) };
      }
    }
    return undefined;
  };

  // Only ids that move: criteria items, and evidence items with at least one run (skipped/unordered ids stay out).
  const ids = jsonItems.filter((item) => item.kind === "criteria" || item.kind === "close-note" || (item.kind === "evidence" && (item.runs as unknown[]).length > 0))
    .map((item) => `#${item.id}`);
  const { result, archive: written, preview } = commitArchiveEditPlan(context, file, { source: opened, candidate: lines, frames }, dry, {
    report: shown + already + reservations.warning + (dry ? `plan: ${token}\n` : ""),
    ...(snapshot ? { reuseSnapshot: snapshot.prepared } : {}),
    receipt: `compact: ${frames.length} frame(s) moved to ${archiveName}${ids.length ? ` (${receiptIds([...new Set(ids)], !!v.json)})` : ""}`,
    archiveRefusal: (reason) => ({ stderr: `${verb}: ${reason}; nothing written\n` }),
    beforeLock: prove,
    ...(intent ? { allowPrePublishReplan: true } : {}),
    beforePublish,
    // The same allowance as the three verbs: nothing is dropped.
    archivedMarkers: { allowDrop: false },
    archiveSummary: true,
    apply: { kind: "if-plan", token },
  });
  if (result.code !== 0 || !result.meta) return result;
  const archive = written
    ? { file: written.name, created: written.created, durable: written.durable, frames: written.frames }
    : preview ? { file: preview.name, created: preview.created, frames: preview.frames } : undefined;
  const created = createdNote(written);
  return {
    ...result,
    stderr: result.stderr + created,
    meta: { ...result.meta, plan: token, extra: { ...result.meta.extra, items: jsonItems, ...(archive ? { archive } : {}) } },
  };
}
