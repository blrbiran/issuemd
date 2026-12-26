/**
 * `close FILE ID ID…`: every id planned in memory, each on the ledger the ones
 * before it leave.
 *
 * `oneByOne` is the rule: the single-id plan, its own gate, the whole ledger
 * parsed again. A run of ids is first tried as one edit (round 34): what each
 * becomes is the single-id code's answer on a ledger of its own lines, and one
 * proof says that together they change nothing else. A run that is not
 * provably the same is halved, down to `oneByOne`, so every refusal and line
 * number comes from there, and n ordinary ids cost a few parses, not n.
 */
import { payloadSha, type FrameInput } from "../archive-file.js";
import { oneByOneCloseForTest, singleRecordRow } from "../closed-record.js";
import { inventoryCloseNotes } from "../close-notes.js";
import { LEDGER } from "../cli-text.js";
import { err, type CliResult } from "../cli-result.js";
import { nearbyCloseAdvice, planOpenClose, type CloseFlags, type OpenCloseOptions, type OpenClosePlan, type ParsedText } from "../close-workflow.js";
import { inventoryCriteriaItemsRecords } from "../criteria-items-record.js";
import { bodyBlocksFor, bodyIdsOf } from "../document-index.js";
import { bindWriteSource, type EditSource } from "../edit-plan.js";
import { testStage } from "../io.js";
import { idText as rowId, rowHolding } from "../issue-id.js";
import { tableRange } from "../ledger-edit.js";
import { archivedPointers, archiveFramingSnapshot, archiveInventory, archivePayloadSnapshot, lostRecordLines, writableAppendix, type Diagnostic, type parseLedger } from "../ledger.js";
import { findRow, type FoundRow } from "../ledger-read.js";
import { endsInFence } from "../scan.js";
import { othersIn, ownLedger, parseLines, sameText, settledPointerBlock } from "./collapse-batch.js";

type Ledger = ReturnType<typeof parseLedger>;

type BatchStep = {
  idText: string;
  plan: Pick<OpenClosePlan, "backup" | "frame" | "keptPayload" | "keepBody" | "requiresFullToken"> & { options: Pick<OpenCloseOptions, "appendedNote" | "appendedItems" | "report"> };
  /** Closed together with others: the row is final and these are the record's frames. Undefined: 附录 still holds its attachments. */
  finished?: FrameInput[];
};
/** One id closed on a ledger of its own: its step and its closed row. */
type Alone = { step: BatchStep & { finished: FrameInput[] }; row: string };

type Gated = ParsedText & { newLines: string[]; errors: Diagnostic[]; warnings: Diagnostic[] };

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
  gate: (source: EditSource, lines: string[], options: OpenCloseOptions) => Gated | CliResult;
  /** The closed id's attachments into its record. */
  record: (lines: string[], id: string) => { lines: string[]; frames: FrameInput[] };
}) {
  const { opened, ids, file, v, noteFor, closeDate, services, find, gate, record } = input;
  const { loaded, warnings: baselineWarnings } = opened;
  const nearbyAdvice = nearbyCloseAdvice(opened.ledger);
  const steps: BatchStep[] = [];
  const refused: { idText: string; result: CliResult }[] = [];
  const mayBatch = !oneByOneCloseForTest() && !v["keep-body"] && services.snap.archive().staysInLedger() === undefined;
  // Each step starts from the previous step's gated candidate, as the next
  // single-id close would start from the file the previous one wrote.
  let current = opened;
  /** The last step's gated bytes and parse: the final commit's candidate. */
  let finalParse: ParsedText | undefined;

  const sourceOf = (lines: string[], parsed: ParsedText): Omit<EditSource, "errors" | "warnings"> => {
    const text = lines.join("\n") + (loaded.doc.finalNewline && lines.length > 0 ? "\n" : "");
    return { loaded: bindWriteSource({ ...loaded, lines, doc: { ...loaded.doc, text } }, parsed), ledger: parsed.parsed };
  };
  const accept = (gated: Gated, added: BatchStep[]) => {
    steps.push(...added);
    current = { ...sourceOf(gated.newLines, gated), errors: gated.errors, warnings: gated.warnings };
    finalParse = gated;
  };
  const planOn = ({ loaded, ledger }: Pick<EditSource, "loaded" | "ledger">, idText: string, found: FoundRow) => planOpenClose({
    ...services, batchStatus: input.batchStatus,
    file, v, idText, found, ledger, loaded, baselineWarnings, nearbyAdvice,
    note: noteFor(idText), cellCriteria: undefined, closeDate, supersedes: undefined, withPlan: false,
  });
  // Keep the accumulated effects, not every intermediate ledger and parse.
  const stepOf = (idText: string, plan: OpenClosePlan): BatchStep => {
    const { backup, frame, keptPayload, keepBody, requiresFullToken, options: { appendedNote, appendedItems, report } } = plan;
    return { idText, plan: { backup, frame, keptPayload, keepBody, ...(requiresFullToken ? { requiresFullToken } : {}), options: { appendedNote, appendedItems, report } } };
  };

  const oneByOne = (idText: string): void => {
    const refuse = (result: CliResult) => { refused.push({ idText, result }); };
    const found = find(current.ledger, idText);
    if ("code" in found) return refuse(found);
    if (found.table === "closed") {
      return refuse(err(`issuemd close: #${idText} is already closed; several ids close open issues only (a note on a closed issue: 'issuemd close ${LEDGER} ${idText} --note …')\n`, 2));
    }
    const plan = planOn(current, idText, found);
    if ("code" in plan) return refuse(plan);
    // §12 R5: this id's frames are proved on its own step by the same gate a
    // single-id close passes (padding, history, markers, new errors).
    const gated = gate(current, plan.lines, {
      ...plan.options,
      archivedMarkers: { ...plan.options.archivedMarkers, intoFrames: [...(plan.options.archivedMarkers?.intoFrames ?? []), ...(plan.frame ? [plan.frame.payload] : [])] },
    });
    if ("code" in gated) return refuse(gated);
    accept(gated, [stepOf(idText, plan)]);
  };

  /** What this id becomes, when that depends on nothing but its own row and body. */
  const closeAlone = (idText: string, holds: (id: string) => boolean): Alone | undefined => {
    const { ledger } = current;
    const row = findRow(ledger, idText);
    const blocks = bodyBlocksFor(ledger, idText);
    // A body that runs to the end of the file loses its last blank lines when its neighbour goes.
    if (!row || row.table !== "open" || !singleRecordRow(row.row) || holds(idText) || blocks.length > 1 || blocks[0]?.end === ledger.lines.length) return undefined;
    // Trailing blank lines are payload: the next heading follows the body as it does in the ledger.
    const lines = ownLedger(ledger, { open: ledger.lines[row.row.line - 1]!, body: blocks[0] ? ledger.lines.slice(blocks[0].line - 1, blocks[0].end) : [] });
    const parsed = parseLines(lines);
    const found = findRow(parsed, idText);
    // Something the body leaves open reaches its neighbours: the order of closing then matters.
    if (!found || "problem" in writableAppendix(parsed)) return undefined;
    const own = { ...loaded, lines, doc: { ...loaded.doc, text: `${lines.join("\n")}\n`, finalNewline: true } };
    const plan = planOn({ loaded: own, ledger: parsed }, idText, found);
    if ("code" in plan) return undefined;
    const recorded = record(plan.lines, idText);
    const after = parseLines(recorded.lines);
    const closed = findRow(after, idText);
    if (closed?.table !== "closed") return undefined;
    const text = after.lines[closed.row.line - 1]!;
    if (!sameText(recorded.lines, ownLedger(ledger, { closed: text }))) return undefined;
    return { step: { ...stepOf(idText, plan), finished: recorded.frames }, row: text };
  };

  /** The ids from `at` on that can be closed in one edit now. */
  const runFrom = (at: number): Alone[] => {
    if (!mayBatch || at + 1 >= ids.length || !settled(current)) return [];
    const holds = attached(current.ledger);
    let pointers: boolean | undefined;
    const run: Alone[] = [];
    for (const id of ids.slice(at)) {
      const alone = closeAlone(id, holds);
      if (!alone) break;
      // The one-by-one path puts frames and pointers into 附录 and takes them out again.
      if ((alone.step.plan.frame || alone.step.finished.length > 0) && !(pointers ??= settledPointerBlock(current.ledger))) break;
      run.push(alone);
    }
    return run;
  };

  /** Close all of `run` by one edit; false when that is not provably what one by one gives. */
  const closeTogether = (run: readonly Alone[]): boolean => {
    const { ledger, loaded } = current;
    if (!settled(current)) return false;
    const drop = Array<boolean>(ledger.lines.length).fill(false);
    for (const { step: { idText } } of run) {
      drop[findRow(ledger, idText)!.row.line - 1] = true;
      for (const { line, end } of bodyBlocksFor(ledger, idText)) drop.fill(true, line - 1, end);
    }
    const end = tableRange(ledger, "closed")!.end;
    const rows = run.map(({ row }) => row);
    const lines = loaded.lines.flatMap((line, index) => [...(drop[index] ? [] : [line]), ...(index + 1 === end ? rows : [])]);
    const gated = gate(current, lines, {
      report: "", receipt: "", previewReceipt: "", observeCheck() {}, allowLost: () => false, preserveTrailingBlanks: false,
      archivedMarkers: { ...(v["drop-body"] ? { allowDrop: true } : {}), intoFrames: run.flatMap(({ step }) => [...(step.plan.frame ? [step.plan.frame] : []), ...step.finished]).map(({ payload }) => payload) },
    });
    // What was hidden or open in a body that stays may have been closed by one that goes.
    if ("code" in gated || !settled({ ledger: gated.parsed, errors: gated.errors })) return false;
    const closing = new Set(run.map(({ step }) => step.idText));
    const added = gated.parsed.rows.closed.slice(-run.length);
    if (added.length !== run.length || !added.every((row, at) => singleRecordRow(row) && rowId(row.ids[0]!) === run[at]!.step.idText && gated.newLines[row.line - 1] === rows[at]) ||
        restOf(ledger, closing) !== restOf(gated.parsed, closing)) return false;
    testStage(`close-together:${run.length}`);
    accept(gated, run.map(({ step }) => step));
    return true;
  };
  const closeRun = (run: readonly Alone[]): void => {
    if (run.length === 1) return oneByOne(run[0]!.step.idText);
    if (closeTogether(run)) return;
    const half = run.length >> 1;
    closeRun(run.slice(0, half));
    closeRun(run.slice(half));
  };

  for (let at = 0; at < ids.length;) {
    const run = runFrom(at);
    if (run.length > 1) closeRun(run);
    else oneByOne(ids[at]!);
    at += Math.max(run.length, 1);
  }
  return { steps, refused, current, finalParse };
}

/** Whether ids can leave this ledger in one edit at all; closing one by one mends most of what stops it. */
function settled({ ledger, errors }: Pick<EditSource, "ledger" | "errors">): boolean {
  return errors.length === 0 && ledger.unreadable.length === 0 && ledger.lines.at(-1)?.trim() !== "" && !endsInFence(ledger.lines, true) &&
    !("problem" in writableAppendix(ledger)) && inventoryCloseNotes(ledger).problems.length === 0 && tableRange(ledger, "closed") !== undefined;
}

/** Whether something outside its open row and body belongs to an id: attachments in 附录, or a row it shares. */
function attached(ledger: Ledger): (id: string) => boolean {
  const { archives, hiddenArchives } = archiveInventory(ledger);
  const { notes, pointers } = inventoryCloseNotes(ledger);
  const owners = new Set([...archives, ...hiddenArchives, ...notes, ...pointers, ...inventoryCriteriaItemsRecords(ledger).records, ...archivedPointers(ledger)].map(({ id }) => id));
  for (const { key } of lostRecordLines(ledger)) owners.add(key.split(".", 1)[0]!);
  const shared = [...ledger.rows.open, ...ledger.rows.closed].filter((row) => !singleRecordRow(row));
  return (id) => owners.has(id) || rowHolding(shared, id) !== undefined;
}

/** Every row and body but those of `closing`, and everything 附录 holds: a digest of their text, in order. */
function restOf(ledger: Ledger, closing: ReadonlySet<string>): string {
  const rows = (table: "open" | "closed") => ledger.rows[table]
    .filter((row) => !(singleRecordRow(row) && closing.has(rowId(row.ids[0]!)))).map(({ line }) => ledger.lines[line - 1]!);
  const bodies = [...bodyIdsOf(ledger)].filter(([id]) => !closing.has(id)).map(([id, blocks]) => [id, blocks.map(({ line, end }) => ledger.lines.slice(line - 1, end))]);
  return payloadSha([JSON.stringify([rows("open"), rows("closed"), bodies]), archivePayloadSnapshot(ledger), archiveFramingSnapshot(ledger), othersIn(ledger, new Set())]);
}
