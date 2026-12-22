/**
 * `close` (single, batch, criteria-to-archive), `compact` and `section`: the archive-publishing closes.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 */
import { retryPreview } from "../cli-token.js";
import { dryRunOrIfPlan, executeWrite, previewRequired, UNGUARDED } from "../write/executor.js";
import { cmdSectionRetirement } from "./section-retirement.js";
import type { ApplyPolicy } from "../write/types.js";
import {
  criteriaManifestTokenOf, planClose, planCloseBatch, planCloseCriteriaManifest, planCloseCriteriaToArchive, planCloseNotesToArchive, planSection, type CloseBatchInput,
} from "../write/planners/close.js";
import { planCompact, type CompactInput } from "../write/planners/compact.js";
import { bindOperationAlternative, type RunContext, checkPreviewInputs, reviewedInputsRefusal } from "../cli-preview.js";
import { archiveReadSet, parseOccurrence, Values } from "../cli-shared.js";
import { parsePlanToken } from "../body-manifest.js";
import { closeBatchNoteInput, closeNoteInput, type BatchNoteInput } from "../close-note-input.js";
import { decodeCompactIntent, decodeEvidenceIntent, intentDateCurrent } from "../compact-intent.js";
import { EVIDENCE_SELECTION_VERSION } from "../compaction.js";
import { COMMANDS } from "../cli-help.js";
import { badIdText, err, CliResult } from "../cli-result.js";
import { localDate } from "../local-date.js";
import { operationDigest } from "../preview-operation.js";
import { archiveWritesSupported } from "../archive-file.js";
import { findRow } from "../ledger-read.js";
import { ifUnchangedNotHere, labelArgument, manifestInput, readCriteriaFile } from "./write-shared.js";
import { needsFullToken, needsPreview, planBound } from "../write/text.js";
import { LEDGER } from "../cli-text.js";
import { planClosedRecords } from "../write/planners/closed-records.js";
import { parseIdRanges } from "../ledger.js";

function closeBatch(context: RunContext, rest: string[], v: Values): CliResult {
  const input = closeBatchInput(context, rest, v);
  const policy: ApplyPolicy = { ...UNGUARDED, reviewedDate: true, ...("code" in input || !input.readSet ? {} : { readSet: input.readSet }) };
  return executeWrite(context, rest[0]!, !!v["dry-run"], policy, planCloseBatch, input);
}

/** The batch's argv and inputs, in today's order (all before the ledger is opened). */
function closeBatchInput(context: RunContext, rest: string[], v: Values): (CloseBatchInput & BatchNoteInput) | CliResult {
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
  const ungated = !v["dry-run"] && v["if-unchanged"] == null;
  // Per-ID inputs join the read set before the executor compares the token.
  const inputRefusal = v["notes-manifest"] != null || v["notes-dir"] != null
    ? reviewedInputsRefusal(context, !!v["dry-run"])
    : checkPreviewInputs(context, file, "close", v, "note-file");
  if (inputRefusal) return inputRefusal;
  const notes = closeBatchNoteInput(context, v, ids);
  return "code" in notes ? notes : { ids, v, ...notes, ungated };
}

export function cmdClose(context: RunContext, rest: string[], v: Values): CliResult {
  const result = closeCommand(context, rest, v);
  // Several ids (round 40 §12 R6): the envelope names them all in `ids`, on
  // every refusal too, never the first one as `id`.
  if (rest.length <= 2) return result;
  const { id: _single, ...meta } = result.meta ?? { dryRun: !!v["dry-run"], snapshot: "", warnings: [] };
  return { ...result, meta: { ...meta, ids: rest.slice(1) } };
}

function closeCommand(context: RunContext, rest: string[], v: Values): CliResult {
  if (v["notes-dir"] != null || v["notes-manifest"] != null) {
    const sources = [v.note, v["note-file"], ...(v["notes-dir"] ?? []), ...(v["notes-manifest"] ?? [])];
    if (sources.filter((source) => source != null).length > 1) {
      return err("issuemd close: choose one of --note, --note-file, --notes-manifest, --notes-dir\n", 2);
    }
    if (rest.length <= 2 || v["criteria-to-archive"] || v["criteria-manifest"] != null || v["notes-to-archive"] || v.supersedes?.length) {
      return err("issuemd close: --notes-manifest and --notes-dir apply only when closing several open IDs\n", 2);
    }
  }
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
      return err(`issuemd close: --supersedes takes a close note key (ID.N, for example ${rest[1] ?? "14"}.1); 'issuemd show ${LEDGER} ${rest[1] ?? "ID"}' lists them\n`, 2);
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
  if (!v["keep-body"] && !v["drop-body"] && !archiveWritesSupported()) {
    const ids = rest.slice(1);
    bindOperationAlternative(context, operationDigest("close", ids, { ...v, bodyStorage: "inline-if-needed" }),
      (ledger) => ids.some((id) => findRow(ledger, id)?.table === "open"));
  }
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
  // Round 73: planned by write/planners/close.ts through the executor,
  // which compares the --if-plan token and wraps a 2/3 refusal as 4.
  const policy: ApplyPolicy = {
    ...UNGUARDED, reviewedDate: true,
    planToken: v["if-plan"] != null ? { given: v["if-plan"] } : {},
    wrapIfPlanFailure: { lead: "issuemd close: --if-plan no longer matches a safe candidate\n", already: / --if-plan no longer matches/ },
  };
  return executeWrite(context, file, !!v["dry-run"], policy, planClose, {
    idText, v, note, cellCriteria, criteriaFileLines: criteriaFile && criteriaFile.lines.length !== 1 ? criteriaFile.lines.length : undefined,
    supersedes,
  });
}

function closeCriteriaArchive(context: RunContext, rest: string[], v: Values): CliResult {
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
    if (v["if-unchanged"] != null) return ifUnchangedNotHere(verb, "binds the ledger and the manifest");
    // Round 73: planned by write/planners/close.ts. The executor
    // opens the ledger with the manifest, computes, compares and prints the
    // plan token, and puts it on every result.
    const plan = v["if-plan"];
    const input = manifestInput(verb, plan, manifest);
    return executeWrite(context, file, dry, {
      guard: dryRunOrIfPlan(verb),
      sourceGate: false,
      open: { manifest, verb, kind: "criteria" },
      planToken: {
        compute: (snap, candidate) => criteriaManifestTokenOf(snap, manifest, plan, candidate),
        ...(plan != null ? { given: plan } : {}),
        stale: `${verb}: the ledger or the manifest changed since the preview ${planBound()}\n`,
        gatesApply: true,
      },
    }, planCloseCriteriaManifest, input);
  }
  if (file == null || rest.length !== 2) return err(`usage: ${COMMANDS.close.usage}\n`, 2);
  if (v["if-plan"] != null) return err(`${verb}: one id is gated by --if-unchanged SNAPSHOT; --if-plan applies to --criteria-manifest\n`, 2);
  // Round 73: planned by write/planners/close.ts through the executor.
  if (v.summary === "none") context.operation = operationDigest("close", rest.slice(1), { ...v, summaryMode: "marker-only" });
  const summary = v.summary == null || v.summary === "auto" ? null : v.summary === "none" ? false : v.summary;
  return executeWrite(context, file, dry, { ...previewRequired(needsPreview(`${verb}:`), needsFullToken(verb, "move")), readSet: () => archiveReadSet(file) }, planCloseCriteriaToArchive, { idText: rest[1]!, summary });
}

function closeNotesToArchive(context: RunContext, rest: string[], v: Values): CliResult {
  const verb = "issuemd close --notes-to-archive";
  const mixed = ([
    "status", "criteria", "criteria-file", "criteria-from-body", "no-criteria", "keep-body", "drop-body", "note", "note-file",
    "supersedes", "criteria-to-archive", "summary", "criteria-manifest", "if-plan",
  ] as const).filter((name) => v[name] != null && v[name] !== false).map((name) => `--${name}`);
  if (mixed.length > 0) return err(`${verb} is its own mode; do not combine it with ${mixed.join(", ")}\n`, 2);
  if (rest.length > 2) return err(`${verb} takes one ID; for every id use: issuemd compact ${LEDGER} --close-notes keep-latest=N\n`, 2);
  const file = rest[0];
  const idArg = rest[1];
  if (file == null || idArg == null) return err(`usage: ${COMMANDS.close.usage}\n`, 2);
  const keepLatest = closeNotesKeepLatest(v["keep-latest"], `${verb}: needs --keep-latest N`);
  if (typeof keepLatest !== "number") return keepLatest;
  // Round 73: planned by write/planners/close.ts through the executor;
  // a bad id ranks after the preview guard, as before.
  const input = badIdText("close", idArg) ?? { idText: idArg, keepLatest, json: !!v.json };
  return executeWrite(context, file, !!v["dry-run"], previewRequired(needsPreview(verb), needsFullToken(verb, "move")), planCloseNotesToArchive, input);
}

function closeNotesKeepLatest(value: string | undefined, missing: string): number | CliResult {
  if (value == null) return err(`${missing} (N ≥ 0; 0 for closed rows only): the newest N close notes of each id stay in the appendix; there is no default\n`, 2);
  if (!/^\d{1,6}$/.test(value)) return err(`issuemd: --keep-latest expects a whole number, got '${value}'\n`, 2);
  return Number(value);
}

export function cmdSection(context: RunContext, rest: string[], v: Values): CliResult {
  if (v.retire || v["restore-retired"]) return cmdSectionRetirement(context, rest, v);
  if (v["if-plan"] !== undefined) return err("issuemd section: --if-plan applies to --retire or --restore-retired\n", 2);
  const [file, title] = rest;
  const modes = (["drop", "to-archive", "from-archive"] as const).filter((mode) => !!v[mode]);
  if (modes.length > 1) return err(`issuemd section: ${modes.map((mode) => `--${mode}`).join(", ")} are mutually exclusive\n`, 2);
  if (file == null || title == null || rest.length !== 2 || modes.length === 0) return err(`usage: ${COMMANDS.section.usage}\n`, 2);
  const mode = modes[0]!;
  const message = mode === "drop"
    ? "issuemd section: --drop deletes a section; preview with --dry-run, then pass --if-unchanged SNAPSHOT\n"
    : needsPreview(`issuemd section: --${mode}`);
  const occurrence = parseOccurrence(v, "section");
  // The archive modes report a bad --occurrence before the ledger opens; --drop after (today's order).
  const input = mode !== "drop" && typeof occurrence === "object" ? occurrence : { mode, title, occurrence };
  if (mode === "to-archive") context.operation = operationDigest("section", rest.slice(1), { ...v, pointerLayout: "2" });
  return executeWrite(context, file, !!v["dry-run"],
    {
      ...previewRequired(message, mode === "from-archive" ? undefined : needsFullToken("issuemd section", mode === "drop" ? "delete" : "move")),
      ...(mode === "to-archive" ? { readSet: () => archiveReadSet(file) } : {}),
    }, planSection, input);
}

export function cmdCompact(context: RunContext, rest: string[], v: Values): CliResult {
  const verb = "issuemd compact";
  const file = rest[0];
  if (file == null || rest.length !== 1) return err(`usage: ${COMMANDS.compact.usage}\n`, 2);
  if (v["if-unchanged"] != null) return ifUnchangedNotHere(verb, "binds the ledger, the options and the manifest");
  // The planner verifies the reviewed move; the executor handles publication.
  const plan = v["if-plan"];
  if (v["closed-records"]) {
    if (plan != null && !parsePlanToken(plan)) return err(`${verb} --closed-records: --if-plan expects a v2 or v1 token from the preview\n`, 2);
    if (v.bodies != null || v.keep?.length || v.section?.length || v["criteria-manifest"] != null || v["close-notes"] != null) {
      return err(`${verb}: --closed-records runs on its own; drop --bodies, --keep, --section, --criteria-manifest and --close-notes\n`, 2);
    }
    const listed = v.ids ? parseIdRanges(v.ids.join(",")) : undefined;
    if (v.ids && !listed) return err(`${verb} --closed-records: --ids needs a bounded comma list of ids or ranges, e.g. 1-10,15\n`, 2);
    return executeWrite(context, file, !!v["dry-run"], {
      guard: dryRunOrIfPlan(verb), sourceGate: false,
      planToken: { ...(plan != null ? { given: plan } : {}), gatesApply: true },
    }, planClosedRecords, { given: plan, ids: listed ? new Set(listed.map(String)) : undefined, json: !!v.json });
  }
  if (v.ids != null) return err(`${verb}: --ids applies to --closed-records\n`, 2);
  const manifest = v["criteria-manifest"];
  const zero = /^keep-latest=0{1,6}$/u.test(v["close-notes"] ?? "");
  const mixedZero = zero && (v.bodies != null || !!v.section?.length || manifest != null);
  return executeWrite(context, file, !!v["dry-run"], {
    guard: dryRunOrIfPlan(verb),
    sourceGate: false,
    ...(zero && plan != null ? { stalePlanning: `${verb}: the reviewed zero-retention plan can no longer be applied; re-run --dry-run\n` } : {}),
    ...(mixedZero ? { readSet: () => archiveReadSet(file) } : {}),
    ...(manifest != null ? { open: { manifest, verb, kind: "compact" as const } } : {}),
    planToken: { ...(plan != null ? { given: plan } : {}), gatesApply: true },
  }, planCompact, { thunk: () => compactInput(context, v) });
}

/** compact's argv, checked after the guard and before the ledger opens, in the old order. */
function compactInput(context: RunContext, v: Values): CompactInput | CliResult {
  const verb = "issuemd compact";
  const plan = v["if-plan"];
  const intent = plan?.startsWith("v3:") ? decodeCompactIntent(plan) : undefined;
  const review = plan?.startsWith("e1:") ? decodeEvidenceIntent(plan) : undefined;
  if (plan != null && !intent && !review && !parsePlanToken(plan)) return err(`${verb}: --if-plan expects an e1, v3, v2 or v1 token from the preview\n`, 2);
  const dated = review ?? intent;
  if (dated && !intentDateCurrent(dated.date, localDate())) return retryPreview(context, `${verb}: the preview date is outside the accepted window; re-run --dry-run\n`, "plan-changed");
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
  const manifest = v["criteria-manifest"];
  // The plan binds what the run does, not how it was spelled. `closeNotes`
  // joins only when given, so a token from before round 40 still matches.
  // `selection` versions the logical-round choice (#332): tokens issued before
  // it must be re-previewed, in every compact token version.
  const options = { bodies: keepLatest ?? null, keep: [...keep].sort(), sections, criteriaManifest: manifest != null,
    ...(noteKeep !== undefined ? { closeNotes: noteKeep } : {}), ...(keepLatest !== undefined ? { selection: EVIDENCE_SELECTION_VERSION, evidenceProof: 1 } : {}) };
  return { given: plan, intent, review, sections, keepLatest, keep, noteKeep, manifest, options, json: !!v.json };
}
