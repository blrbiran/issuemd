/**
 * `body`: append, replace, relabel, drop a block, manifests, and the evidence/close-note archive moves.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 *
 * @internal
 */
import { executeWrite } from "../write/executor.js";
import { planBodyDropBlock } from "../write/planners/body/drop-block.js";
import { planBodyFromArchive, type FromArchiveInput } from "../write/planners/body/from-archive.js";
import { manifestPlanTokenOf, planBodyFromManifest } from "../write/planners/body/from-manifest.js";
import { planBodyMoveEvidence } from "../write/planners/body/move-evidence.js";
import { planBodyRelabel, type RelabelInput } from "../write/planners/body/relabel.js";
import { planBodyReplace } from "../write/planners/body/replace.js";
import { planBodyToArchive, type ToArchiveInput } from "../write/planners/body/to-archive.js";
import { type RunContext, checkPreviewInputs, replayCommand } from "../cli-preview.js";
import { parseOccurrence, Values } from "../cli-shared.js";
import { parsePlanToken } from "../body-manifest.js";
import type { EvidenceSelect } from "../compaction.js";
import { labelName } from "../ledger-edit.js";
import { COMMANDS } from "../cli-help.js";
import { err, CliResult } from "../cli-result.js";
import { readBodyFile, extraArguments, labelArgument } from "./write-shared.js";
import { planBound } from "../write/text.js";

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
    // The guard ranks before the usage refusal (today's order), so a missing
    // FILE reaches executeWrite as "": the usage input refusal returns before it is opened.
    return executeWrite(context, rest[0] ?? "", !!v["dry-run"], { guard }, planBodyFromArchive, fromArchiveInput(rest, v));
  }
  const guard = { kind: "preview-required" as const, message: () => previewRequired(mode) };
  // As for --from-archive: "" only reaches the guard; the usage refusal comes before the open.
  return executeWrite(context, rest[0] ?? "", !!v["dry-run"], { guard }, planBodyToArchive, toArchiveInput(rest, v));
}

/** `--to-archive`'s argv after the guard, in today's order. */
function toArchiveInput(rest: string[], v: Values): ToArchiveInput | CliResult {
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
  return { idText: allOpen ? undefined : rest[1]!, select, json: !!v.json };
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
  // The manifest is read with the ledger when the executor opens it; the
  // executor computes the plan token and compares it with --if-plan.
  const input = plan != null && !parsePlanToken(plan)
    ? err("issuemd body --from-manifest: --if-plan expects a token from the preview (v2:DATE:HASH, or v1:HASH)\n", 2)
    : { manifest };
  return executeWrite(context, file, dry, {
    guard: { kind: "dry-run-xor-if-plan", message: "issuemd body --from-manifest: choose exactly one of --dry-run or --if-plan TOKEN\n" },
    sourceGate: false,
    open: { manifest, verb: "issuemd body --from-manifest", kind: "body" },
    planToken: {
      compute: (snap, candidate) => manifestPlanTokenOf(snap, manifest, plan, candidate),
      ...(plan != null ? { given: plan } : {}),
      stale: `issuemd body --from-manifest: the ledger, manifest or a body changed since the preview ${planBound(file)}\n`,
    },
  }, planBodyFromManifest, input);
}
