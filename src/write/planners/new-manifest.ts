import { allocationCitations } from "../../allocation-citations.js";
import { manifestCriteriaLines } from "../../criteria-lines.js";
import { bodyVocabulary, PARSE_FRAME } from "../../vocabulary.js";
import { reliedPointers, unmatchedArchiveClaim } from "../../archive-claims.js";
import { resolveBodyEvidence } from "../../archived-body-claims.js";
import { createHash } from "node:crypto";
import { manifestPlanToken } from "../../body-manifest.js";
import { captureArchiveWitness, readSetDigest } from "../../cli-preview.js";
import { err } from "../../cli-result.js";
import { inventoryCloseNotes } from "../../close-notes.js";
import { joinDocument } from "../../io.js";
import { nextIssueAllocation, unknownCloseNoteOwner } from "../../issue-allocation.js";
import { IdSet, idText, parseId } from "../../issue-id.js";
import { allocatedMax, bodyBlocks, effectiveLimits, expungedIds, highWaterRecords, htmlBlockLines, ID_MARKER_LIMIT, lostRecordLines, parseLedger, setIdMarker, skippedIds } from "../../ledger.js";
import { PRIORITIES, summaryKey } from "../../ledger-check.js";
import { bodyInsertAt, bodySkeleton, editOpenCriteria, bodyVisibility, fencedLines, formatRow, insertBlock, insertLines, tableRange, trimBlank } from "../../ledger-edit.js";
import { archiveReservationFactsOf, proseReferences, reservesProseAt, type ArchiveReservationFacts, type ProseReference } from "../../ledger-search.js";
import type { NewManifest } from "../../new-manifest.js";
import { reconcileStamps } from "../../round-stamps.js";
import { hasRetirementSyntax } from "../../section-retirement-guard.js";
import { malformedStatusMessage } from "../../statuses.js";
import { statusCategory } from "../../cli-shared.js";
import { normalizeNewTitle, titleProblem } from "../refusals.js";
import { retirementDependencyOf } from "../retirement-dependency.js";
import { bodyBudgetNotice, escapedTitleNotice, inspectBodyInput, measuredBodyBudget } from "../text.js";
import type { Planner, WriteSnapshot } from "../types.js";
import { writeHighWaterMark } from "./issue.js";

const verb = "issuemd new --from-manifest";
export const newManifestStale = `${verb}: the reviewed ledger, companion or input changed; re-run --dry-run\n`;

/** Use the same descriptor for the archive facts and the publication witness. */
function archiveInputs(snap: WriteSnapshot) {
  const { ledger } = snap.source;
  const place = snap.context.readSet?.()[0];
  if (!place || place.state) return err(`${verb}: cannot locate the companion to verify allocation history\n`, 3);
  const claims = reliedPointers(ledger);
  if (lostRecordLines(ledger).length) return err(`${verb}: recorded missing archive history cannot prove unused IDs; recover it first\n`, 3);
  const archive = snap.archive().physicalFacts((facts) => {
    const { manifest, witness } = facts;
    if (!witness || witness.path !== place.path || manifest.encoding !== "ok" || manifest.problems.length > 0 || manifest.tornTail !== undefined) {
      return err(`${verb}: the companion cannot establish allocation history; restore a complete matching archive\n`, 3);
    }
    const mismatched = unmatchedArchiveClaim(claims, facts);
    if (mismatched) return err(`${verb}: the companion cannot verify ${mismatched.kind} ${mismatched.id} (${mismatched.sha16}, W278); nothing written\n`, 3);
    for (const { kind, id, sha16 } of claims) {
      if (kind !== "body") continue;
      const payload = facts.loadPayload(facts.prefix(kind, id, sha16)[0]!.meta);
      const nested = resolveBodyEvidence(id, payload, (key, sha) => {
        const frames = facts.prefix("evidence", key, sha);
        return frames.length === 1 && frames[0]!.count === 1 ? frames[0]!.meta : undefined;
      }, true);
      if ("problem" in nested) return err(`${verb}: the companion cannot verify archived body evidence: ${nested.problem}\n`, 3);
    }
    const retirement = hasRetirementSyntax(ledger) ? retirementDependencyOf(ledger, facts) : undefined;
    if (retirement && "code" in retirement) return retirement;
    return { witness, retirement, facts: archiveReservationFactsOf(manifest.frames, facts.loadPayload, ledger.statuses.classOf) };
  }, { witness: true });
  if ("value" in archive) {
    if ("code" in archive.value) return archive.value;
    captureArchiveWitness(snap.context, place.path, archive.value.witness);
    return { ...archive.value, identity: `${place.path}:${archive.value.witness.stat.dev}:${archive.value.witness.stat.ino}` };
  }
  if (!archive.missing || claims.length || hasRetirementSyntax(ledger)) {
    return err(`${verb}: cannot verify companion allocation history (${archive.problem ?? "matching archive missing"}); nothing written\n`, 3);
  }
  captureArchiveWitness(snap.context, place.path);
  const facts: ArchiveReservationFacts = { cited: [], notes: [], prose: [] };
  return { facts, retirement: undefined, identity: `${place.path}:absent` };
}

/** Fast reusable lookup; for a jump beyond the frozen ceiling only explicit local mentions count. */
function firstReferences() {
  const anyLocal = new Map<string, ProseReference>();
  const explicit = new Map<string, ProseReference>();
  return {
    add(references: readonly ProseReference[]) {
      for (const ref of references) {
        if (ref.external) continue;
        if (!anyLocal.has(ref.id)) anyLocal.set(ref.id, ref);
        if (ref.local && !explicit.has(ref.id)) explicit.set(ref.id, ref);
      }
    },
    at(id: string, ceiling: number) {
      const first = anyLocal.get(id);
      return first && reservesProseAt(first, ceiling) ? first : explicit.get(id);
    },
  };
}

const referenceFacts = (refs: readonly ProseReference[]) => refs.map(({ id, local, external }) => [id, local ?? false, external ?? ""]);
const citedFacts = (rows: readonly { ids?: readonly unknown[] }[]) => rows.map(({ ids }) => ids ?? []);
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const planNewManifest: Planner<{ manifest: NewManifest }> = (snap, { manifest }) => {
  const { loaded, ledger, errors } = snap.source;
  const { statuses } = ledger;
  const statusProblem = malformedStatusMessage(statuses);
  if (statusProblem) return err(`${verb}: ${statusProblem}\n`, 3);
  if (errors.length || highWaterRecords(ledger).some(({ value }) => value == null) || expungedIds(ledger).problems.length || skippedIds(ledger).problems.length) {
    return err(`${verb}: fix the ledger's structural errors before allocating a batch\n`, 3);
  }
  for (const { captured } of manifest.inputs) if (captured.path === loaded.path ||
      (captured.stat.dev === loaded.doc.stat.dev && captured.stat.ino === loaded.doc.stat.ino)) {
    return err(`${verb}: an input aliases the ledger; nothing written\n`, 2);
  }
  const table = tableRange(ledger, "open");
  const section = ledger.sections.find(({ role }) => role === "body");
  if (!table || !section) return err(`${verb}: the open table or body section is missing\n`, 3);
  let max = allocatedMax(ledger);
  const firstId = parseId(String(max + 1));
  if (!firstId) return err(`${verb}: no supported auto ID remains\n`, 2);
  const bodyEnd = bodyInsertAt(ledger, firstId, section.line_end);
  // Single new locates the body after parsing lines joined without a final
  // delimiter. At EOF that parse consumes a trailing empty line as the
  // delimiter; keep that line outside the inserted batch as single new does.
  const bodyAt = bodyEnd === loaded.lines.length + 1 && loaded.lines.at(-1) === "" ? bodyEnd - 1 : bodyEnd;
  const citationPrefix = ledger.cited.filter(({ line }) => line < bodyAt);
  const citationSuffix = ledger.cited.filter(({ line }) => line >= bodyAt);
  const baseProse = proseReferences(ledger);
  let refAt = 0;
  while (refAt < baseProse.length && baseProse[refAt]!.line >= section.line_start && baseProse[refAt]!.line <= section.line_end) refAt++;
  const prosePrefix = baseProse.slice(0, refAt), proseSuffix = baseProse.slice(refAt);
  const notes = inventoryCloseNotes(ledger);
  const unknown = unknownCloseNoteOwner(notes);
  if (unknown) return err(`${verb}: W273 at L${unknown.line} has an unknown close note owner; repair it before allocating IDs\n`, 3);
  const archive = archiveInputs(snap);
  if ("code" in archive) return archive;
  const oldRefs = firstReferences(), ownRefs = firstReferences(), lastRefs = firstReferences();
  oldRefs.add(prosePrefix);
  lastRefs.add([...proseSuffix, ...archive.facts.prose]);
  const citations = allocationCitations();
  citations.add(citationPrefix, 0);
  citations.add(citationSuffix, 2);
  citations.add(archive.facts.cited, 3);
  const titleKeys = new Set(ledger.rows.open.map(({ summary }) => summaryKey(summary)));
  const { ids: skippedBefore, ownedIds: ownedSkips, hiddenIds: hiddenSkips } = skippedIds(ledger);
  const skip = new Set(skippedBefore);
  const note = new Set(notes.reservedIds);
  for (const { key } of archive.facts.notes) note.add(key.split(".")[0]!);
  const words = bodyVocabulary(statuses);
  const additions: { id: string; title: string; priority: string; status: string; body: string[] }[] = [];
  const bodies: string[] = [];
  const addedCites: ReturnType<typeof parseLedger>["cited"] = [];
  const addedRefs: ProseReference[] = [];
  for (const [index, item] of manifest.items.entries()) {
    const fail = (reason: string, code = 2) => err(`${verb}: item ${index + 1}: ${reason.trim()}; nothing written\n`, code);
    const title = normalizeNewTitle(item.title);
    const problem = !item.title.trim() || /[\r\n]/u.test(item.title) ? "title must be one non-blank line" : titleProblem(title);
    if (problem) return fail(problem);
    const titleKey = summaryKey(title);
    if (titleKeys.has(titleKey)) return fail(`an open issue already has this summary (${JSON.stringify(title)})`);
    const status = item.status ?? statuses.defaults.open;
    if (statusCategory(statuses, status) !== "open") return fail(`${JSON.stringify(status)} is not a declared open status`);
    const priority = item.priority ?? "P2";
    if (!PRIORITIES.includes(priority)) return fail(`${JSON.stringify(priority)} is not a priority (P0–P3 or empty)`);
    // As with a single new, jumping a citation does not advance this ceiling.
    const ceiling = max + 1;
    const allocation = nextIssueAllocation(max, {
      skipped: (n) => skip.has(n), cited: citations.at, note: (key) => note.has(key),
      prose: (key) => oldRefs.at(key, ceiling) ?? ownRefs.at(key, ceiling) ?? lastRefs.at(key, ceiling),
    });
    if (!Number.isSafeInteger(allocation.next)) return fail("no supported auto ID remains");
    max = allocation.next;
    const id = String(max);
    const parsedId = parseId(id)!;
    let body = bodySkeleton(id, title, "", words);
    if (item.criteria !== undefined) {
      const lines = manifestCriteriaLines(item.criteria);
      if ("problem" in lines) return fail(lines.problem);
      const edited = editOpenCriteria(body, lines.lines, 0, words);
      if ("error" in edited) return fail(`criteria ${edited.error}`);
      body = edited.body;
    }
    if (item.body) {
      const normalized = inspectBodyInput(item.body.captured.bytes, false, "file");
      if ("problem" in normalized) return fail(normalized.problem === "empty"
        ? `file is empty (${normalized.bytes} bytes); supply non-blank Markdown or omit this item's file for a skeleton`
        : normalized.message);
      body = [`### Issue ${id}: ${title}`, "", ...reconcileStamps([], normalized.lines).lines];
    }
    const block = trimBlank(body);
    const seam = [...block, "", "### next visible heading"];
    const fenced = fencedLines(seam, true);
    if (fenced.at(-1) || bodyVisibility(seam, fenced).hidden.at(-1) || htmlBlockLines(seam, fenced).at(-1)) {
      return fail("close the HTML block, comment or fence before adding another body", 3);
    }
    // A parsing device (PARSE_FRAME): the body read as if it sat in a ledger.
    const fragment = parseLedger([`# Batch body`, ...PARSE_FRAME.skeleton(["index", "closed", "body"]), ...block, "", ...PARSE_FRAME.skeleton(["appendix"])].join("\n"), statuses.classOf, PARSE_FRAME.lang);
    if (bodyBlocks(fragment).length !== 1) return fail("body headings make ownership ambiguous", 3);
    if (new IdSet(fragment.cited.flatMap(({ ids }) => ids ?? [])).has(parsedId)) return fail(`#${id} is reserved by a table in this item`);
    const refs = proseReferences(fragment);
    ownRefs.add(refs);
    addedRefs.push(...refs);
    citations.add(fragment.cited, 1);
    addedCites.push(...fragment.cited);
    for (const step of allocation.skipped) if (step.line !== undefined && !step.archived) skip.add(Number(step.id));
    if (skip.size > ID_MARKER_LIMIT) return fail("skipped IDs would exceed ledger capacity", 3);
    titleKeys.add(titleKey);
    additions.push({ id, title, status, priority, body: block });
    if (bodies.length) bodies.push("");
    for (const line of block) bodies.push(line);
  }

  const rows = additions.map(({ id, status, priority, title }) => formatRow([id, status, priority, title]));
  const rowAt = table.end + 1;
  let lines = insertBlock(insertLines(loaded.lines, rowAt, rows), bodyAt + (rowAt <= bodyAt ? rows.length : 0), bodies);
  const markerChanged = skip.size !== skippedBefore.size;
  if (markerChanged) lines = setIdMarker(lines, ledger, "skipped", [...skip].filter((id) => !hiddenSkips.has(id) || ownedSkips.has(id)));
  lines = writeHighWaterMark(lines, markerChanged ? parseLedger(lines.join("\n")) : ledger, max);
  const ids = additions.map(({ id }) => id);
  const candidateIdentity = createHash("sha256").update(joinDocument(lines, loaded.doc)).digest("hex");
  const identity = snap.openedIdentityKey();
  const token = manifestPlanToken({ verb, identity, ledger: loaded.doc.stat.sha256,
    input: manifest.identity, archive: archive.identity, read: readSetDigest(snap.context), candidate: candidateIdentity });
  const checkInput = (exact: boolean) => {
    const current = snap.recapture().identityKey();
    if (identity.real !== current.real || identity.parent !== current.parent) {
      return snap.retryPreview(`${verb}: the ledger path no longer names the reviewed target; re-run --dry-run\n`, "wrong-file");
    }
    const changed = manifest.recheck(exact);
    if (changed) return snap.retryPreview(`${verb}: input '${changed}' changed; re-run --dry-run\n`, "inputs-changed");
    const guard = snap.archive().capturedGuard();
    return exact ? guard.verify() : guard.recheck();
  };
  const changedWhilePlanning = checkInput(false);
  const budgets = new Map<string, NonNullable<ReturnType<typeof measuredBodyBudget>>>();
  if (changedWhilePlanning) return changedWhilePlanning;
  return {
    change: { candidate: lines },
    token: { value: token, stale: newManifestStale },
    gate: {
      receipt: `new: ${ids.length} issues`,
      report: additions.map(({ id, status, priority, title }) => `#${id} ${status}${priority ? ` ${priority}` : ""} ${title}\n`).join(""),
      ...(archive.retirement ? { retirementArchive: archive.retirement } : {}),
      beforeReplace: { verify: () => checkInput(true), recheck: () => checkInput(false) },
      observeCheck(report, candidate) {
        const additions = new Set(ids);
        const limit = effectiveLimits(candidate);
        for (const { code, id } of report.warnings) {
          if (code !== "W201" || id === undefined || !additions.has(id) || budgets.has(id)) continue;
          const value = measuredBodyBudget(candidate, id, limit);
          if (value) budgets.set(id, value);
        }
      },
      validateCandidate(candidate) {
        const own = new Map(bodyBlocks(candidate).map((block) => [idText(block.id), block]));
        const newRows = new Map(candidate.rows.open.filter(({ ids }) => ids.length === 1).map((row) => [idText(row.ids[0]!), row]));
        for (const [index, item] of additions.entries()) {
          const block = own.get(item.id), row = newRows.get(item.id);
          if (!block || !row || row.summary !== item.title || row.status !== item.status || row.priority !== item.priority ||
              !equal(trimBlank(candidate.lines.slice(block.line - 1, block.end)), item.body)) {
            return err(`${verb}: item ${index + 1}: planned row or body is not independently visible; nothing written\n`, 3);
          }
        }
        if (!equal(referenceFacts(proseReferences(candidate)), referenceFacts([...prosePrefix, ...addedRefs, ...proseSuffix])) ||
            !equal(citedFacts(candidate.cited), citedFacts([...citationPrefix, ...addedCites, ...citationSuffix]))) {
          return err(`${verb}: an insertion changed a reference or table boundary; nothing written\n`, 3);
        }
      },
    },
    finish(result) {
      if (result.code !== 0) return result;
      const notices: string[] = [];
      const itemDiagnostics = additions.flatMap(({ id, title }) => {
        const titleEscaped = title.includes("|");
        const budget = budgets.get(id);
        if (titleEscaped) notices.push(escapedTitleNotice(id));
        if (budget) notices.push((snap.dryRun ? `After applying this preview, #${id} can be edited. ` : "") + bodyBudgetNotice(id, budget));
        return titleEscaped || budget ? [{ id, ...(titleEscaped ? { titleEscaped: true } : {}), ...(budget ? { budget } : {}) }] : [];
      });
      const meta = { ...result.meta, ids };
      if (itemDiagnostics.length) meta.extra = { ...meta.extra, itemDiagnostics };
      return { ...result, meta, stderr: result.stderr + notices.join(""), ...(!snap.dryRun ? { stdout: `${ids.join("\n")}\n` } : {}) };
    },
  };
};
