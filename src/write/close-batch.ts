/** `close FILE ID ID…`: every id planned in memory, each on the ledger the ones before it leave. */
import { LEDGER } from "../cli-text.js";
import { err, type CliResult } from "../cli-result.js";
import { nearbyCloseAdvice, planOpenClose, type CloseFlags, type OpenCloseOptions, type OpenClosePlan, type ParsedText } from "../close-workflow.js";
import { bindWriteSource, type EditSource } from "../edit-plan.js";
import type { Diagnostic, parseLedger } from "../ledger.js";
import type { FoundRow } from "../ledger-read.js";

type Ledger = ReturnType<typeof parseLedger>;

type BatchStep = { idText: string; plan: Pick<OpenClosePlan, "backup" | "frame" | "keptPayload" | "keepBody" | "requiresFullToken"> & { options: Pick<OpenCloseOptions, "appendedNote" | "appendedItems" | "report"> } };

/** Plan each close on the previous step's validated bytes. Keep only its effects. */
export function planCloseBatchSteps(input: {
  opened: EditSource;
  ids: string[];
  file: string;
  v: CloseFlags;
  noteFor: (id: string) => { lines: string[]; digest: string } | undefined;
  closeDate: string;
  batchStatus: string;
  services: Pick<Parameters<typeof planOpenClose>[0], "snap" | "stalePlan">;
  find: (ledger: Ledger, id: string) => FoundRow | CliResult;
  gate: (source: EditSource, lines: string[], options: OpenCloseOptions) => (ParsedText & {
    newLines: string[]; errors: Diagnostic[]; warnings: Diagnostic[];
  }) | CliResult;
}) {
  const { opened, ids, file, v, noteFor, closeDate, services, find, gate } = input;
  const { loaded, warnings: baselineWarnings } = opened;
  const nearbyAdvice = nearbyCloseAdvice(opened.ledger);
  const steps: BatchStep[] = [];
  const refused: { idText: string; result: CliResult }[] = [];
  // Each step starts from the previous step's gated candidate, as the next
  // single-id close would start from the file the previous one wrote.
  let current = opened;
  /** The last step's gated bytes and parse: the final commit's candidate. */
  let finalParse: ParsedText | undefined;
  for (const idText of ids) {
    const refuse = (result: CliResult) => { refused.push({ idText, result }); };
    const found = find(current.ledger, idText);
    if ("code" in found) { refuse(found); continue; }
    if (found.table === "closed") {
      refuse(err(`issuemd close: #${idText} is already closed; several ids close open issues only (a note on a closed issue: 'issuemd close ${LEDGER} ${idText} --note …')\n`, 2));
      continue;
    }
    const plan = planOpenClose({ ...services, batchStatus: input.batchStatus,
      file, v, idText, found, ledger: current.ledger, loaded: current.loaded, baselineWarnings, nearbyAdvice,
      note: noteFor(idText), cellCriteria: undefined, closeDate, supersedes: undefined, withPlan: false,
    });
    if ("code" in plan) { refuse(plan); continue; }
    // §12 R5: this id's frames are proved on its own step by the same gate a
    // single-id close passes (padding, history, markers, new errors).
    const gated = gate(current, plan.lines, {
      ...plan.options,
      archivedMarkers: { ...plan.options.archivedMarkers, intoFrames: [...(plan.options.archivedMarkers?.intoFrames ?? []), ...(plan.frame ? [plan.frame.payload] : [])] },
    });
    if ("code" in gated) { refuse(gated); continue; }
    // Keep the accumulated effects, not every intermediate ledger and parse.
    const { backup, frame, keptPayload, keepBody, requiresFullToken, options: { appendedNote, appendedItems, report } } = plan;
    steps.push({ idText, plan: { backup, frame, keptPayload, keepBody, ...(requiresFullToken ? { requiresFullToken } : {}), options: { appendedNote, appendedItems, report } } });
    const text = gated.newLines.join("\n") + (loaded.doc.finalNewline && gated.newLines.length > 0 ? "\n" : "");
    const next = bindWriteSource({ ...loaded, lines: gated.newLines, doc: { ...loaded.doc, text } }, gated);
    current = { loaded: next, ledger: gated.parsed, errors: gated.errors, warnings: gated.warnings };
    finalParse = gated;
  }
  return { steps, refused, current, finalParse };
}
