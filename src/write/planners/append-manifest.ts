import { err } from "../../cli-result.js";
import { ledgerVocabulary } from "../../vocabulary.js";
import { bodyBlocksFor } from "../../document-index.js";
import { spanText } from "../../ledger-read.js";
import { trimBlank, fencedLines, bodyVisibility } from "../../ledger-edit.js";
import { IdSet, type IdSpan } from "../../issue-id.js";
import { archiveFramingSnapshot, archivePayloadSnapshot, htmlBlockLines } from "../../ledger.js";
import type { Planner } from "../types.js";
import { planTailAppend, prepareAppend } from "../append-edit.js";
import { noChanges } from "../noop.js";
import { firstReferenceDefinitions, referenceDefinitions } from "../reference-definitions.js";
import { normaliseBody } from "../text.js";

const verb = "issuemd body --append --from-manifest";
type Insert = { at: number; added: string[]; id: string };

export const planBodyAppendManifest: Planner<{ manifest: string }> = (snap, { manifest }) => {
  const { items } = snap.input(manifest, { manifest: true });
  const { ledger, loaded, warnings } = snap.source;
  const { lines } = loaded;
  const date = () => { const { given, today } = snap.dates(); return given ?? today; };
  const owned = new Map<string, boolean>();
  const ranges: IdSpan[] = [];
  const claim = (span: IdSpan, eligible: boolean) => {
    if (span.start !== span.end) ranges.push(span);
    else {
      const id = spanText(span);
      owned.set(id, eligible && !owned.has(id));
    }
  };
  for (const row of ledger.rows.open) for (const span of row.ids) claim(span, row.ids.length === 1);
  for (const row of [...ledger.rows.closed, ...ledger.unreadable]) for (const span of row.ids ?? []) claim(span, false);
  const ranged = new IdSet(ranges);
  const fence = warnings.find(({ code }) => code === "W270");
  let sequences: ReturnType<ReturnType<typeof snap.archive>["stampSequences"]> | undefined;
  const edits: Insert[] = [];
  const summaries: { id: string; bytes: number; stampsStripped: number }[] = [];
  const report: string[] = [];
  for (const item of items) {
    const { id } = item;
    if (item.allowRemove != null || item.dropCriteria != null) return err(`${verb}: #${id}: append does not take replacement permissions\n`, 2);
    const blocks = bodyBlocksFor(ledger, id);
    if (!owned.get(id) || blocks.length !== 1 || ranged.has(blocks[0]!.id)) return err(`${verb}: #${id} must have one open singleton row and one body; nothing written\n`, 2);
    const block = blocks[0]!;
    if (fence && fence.line <= block.end) return err(`${verb}: an unclosed code fence makes #${id}'s body unsafe to locate; nothing written\n`, 3);
    const input = normaliseBody(item.bytes.toString("utf8"), "body --append --from-manifest", `#${id}: item file`);
    if ("code" in input) return input;
    const incoming = trimBlank(input.lines);
    if (incoming.length === 0) continue;
    const seam = [...incoming, "", "### next visible heading"];
    const fenced = fencedLines(seam, true);
    if (bodyVisibility(seam, fenced).hidden.at(-1) || htmlBlockLines(seam, fenced).at(-1)) {
      return err(`${verb}: #${id}: close the HTML block or comment before appending; nothing written\n`, 3);
    }
    const prepared = prepareAppend(lines.slice(block.line - 1, block.end), incoming, id, date, undefined, ledgerVocabulary(lines));
    if ("code" in prepared) return prepared;
    const edit = planTailAppend(lines, block, id, prepared, () => (sequences ??= snap.archive().stampSequences(ledger))(id), date);
    if ("code" in edit) return edit;
    edits.push({ ...edit, id });
    const bytes = Buffer.byteLength(incoming.join("\n"));
    summaries.push({ id, bytes, stampsStripped: edit.stamp.stripped });
    report.push(`#${id} body appended, ${bytes} bytes`);
    if (edit.stamp.note) report.push(`note: #${id} round not stamped: ${edit.stamp.note}`);
    if (edit.stamp.protectedHead) report.push(`note: #${id} protected label **${edit.stamp.protectedHead.label}** was not stamped`);
    if (prepared.relabeled) report.push(`note: #${id} repeated review label renamed to **${prepared.relabeled.to}**`);
  }
  if (edits.length === 0) {
    const unchanged = { preview: snap.dryRun, diff: snap.dryRun, snapshotNote: false };
    return snap.dryRun ? { done: noChanges(unchanged, snap.context, loaded) } : { change: { unchanged }, gate: {} };
  }

  // A new definition must not change an existing link target, even inside
  // another selected body. Compare all insertions against the same source.
  const references = firstReferenceDefinitions(lines);
  const candidate: string[] = [];
  let cursor = 0;
  for (const { at, added, id } of edits.sort((a, b) => a.at - b.at)) {
    if (at < cursor) return err(`${verb}: overlaps another selected body; nothing written\n`, 3);
    for (const { name, target } of referenceDefinitions(added)) {
      const previous = references.get(name);
      if (previous !== undefined && previous !== target) return err(`${verb}: #${id} conflicts with link reference [${name}]; nothing written\n`, 3);
      references.set(name, target);
    }
    for (; cursor < at; cursor++) candidate.push(lines[cursor]!);
    for (const line of added) candidate.push(line);
  }
  for (; cursor < lines.length; cursor++) candidate.push(lines[cursor]!);
  return { change: { candidate }, gate: {
    receipt: `body --append --from-manifest (${edits.length} bodies)`, report: `${report.join("\n")}\n`, extra: { items: summaries },
    validateCandidate(after) {
      if (archiveFramingSnapshot(ledger) !== archiveFramingSnapshot(after) || archivePayloadSnapshot(ledger) !== archivePayloadSnapshot(after)) {
        return err(`${verb}: the batch would change a kept-body archive; nothing written\n`, 3);
      }
      const effective = firstReferenceDefinitions(after.lines);
      for (const [name, target] of references) {
        if (effective.get(name) !== target) return err(`${verb}: the batch would change the effective link reference [${name}]; nothing written\n`, 3);
      }
      return undefined;
    },
    beforeWrite() {
      const changed = snap.recapture().changedBodyInput();
      return changed ? snap.retryPreview(`${verb}: input '${changed}' changed while applying; re-run --dry-run\n`, "inputs-changed", { snapshot: null }) : undefined;
    },
  } };
};
