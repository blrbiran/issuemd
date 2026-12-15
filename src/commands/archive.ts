import { lstatSync, realpathSync, readdirSync, statSync, type Stats } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  ARCHIVE_HEADER, archiveAdoptionTarget, archiveWritesSupported, frameIdentityKey, indexFrameLookup, materializedFrameIdentities, parseArchive,
  publishAdoptedArchive, validFrameKey, type ArchiveRefusal, type Frame, type ParsedArchive,
} from "../archive-file.js";
import { reliedPointers } from "../archive-edit-plans.js";
import { manifestPlanToken, parsePlanToken } from "../body-manifest.js";
import { durabilityNote, loadWritable, lockLost, withLedgerLock, writeFailure } from "../cli-commit.js";
import { COMMANDS } from "../cli-help.js";
import { snapshotNote, type RunContext } from "../cli-preview.js";
import { err, type CliResult } from "../cli-result.js";
import type { Values } from "../cli-shared.js";
import { retryPreview } from "../cli-token.js";
import { parseMovedNotePayload } from "../close-notes.js";
import { readBytesNoFollow, sha256Hex, withRegularFileNoFollow } from "../io.js";
import { archiveMasks, hasPointerLabel, parseArchivedMarker, parseLedger } from "../ledger.js";
import { digestFile } from "../sidecar-write.js";
import { retirementArchiveState } from "../section-retirement-claims.js";
import { sectionClaimInventory } from "../section-claims.js";
import { hasRetirementSyntax } from "../section-retirement-guard.js";
import { isRetirementControl } from "../section-retirement-proof.js";
import { unsupportedCatalogWrite } from "../write/policy.js";

function sourcePath(source: string): string {
  return join(realpathSync(dirname(source)), basename(source));
}

type FileIdentity = Pick<Stats, "dev" | "ino" | "size" | "ctimeMs" | "mtimeMs">;

function identity({ dev, ino, size, ctimeMs, mtimeMs }: FileIdentity): FileIdentity {
  return { dev, ino, size, ctimeMs, mtimeMs };
}

function sameInode(expected: Pick<Stats, "dev" | "ino">, current: Pick<Stats, "dev" | "ino">): boolean {
  return expected.dev === current.dev && expected.ino === current.ino;
}

function sameFile(expected: FileIdentity, current: FileIdentity): boolean {
  return sameInode(expected, current) && expected.size === current.size &&
    expected.ctimeMs === current.ctimeMs && expected.mtimeMs === current.mtimeMs;
}

function matchesReviewed(path: string, parent: Stats, file: FileIdentity, sha: string): boolean {
  const current = withRegularFileNoFollow(path, digestFile);
  return !!current && current.sha === sha && sameFile(file, current.stat) &&
    sameFile(file, lstatSync(path)) && sameInode(parent, statSync(dirname(path)));
}

function resolvePointers(archive: ParsedArchive, pointers: ReturnType<typeof reliedPointers>) {
  const lookup = indexFrameLookup(archive);
  const verified = new Set<Frame>();
  const pending = [...pointers];
  for (let index = 0; index < pending.length; index++) {
    const { kind, id, sha16 } = pending[index]!;
    const match = lookup(kind, id, sha16);
    if (!("frame" in match)) return { problem: `${kind} ${id} sha256 ${sha16} has ${"missing" in match ? "no matching frame" : "ambiguous matching frames"}` };
    if (isRetirementControl(match.frame, match.frame.payload)) return { problem: `${kind} ${id} names a retirement layout proof, not an ordinary payload` };
    if (verified.has(match.frame)) continue;
    verified.add(match.frame);
    const { kind: frameKind, key, payload } = match.frame;
    // A closed body restores to its own open issue. Only its labelled
    // evidence pointers are live there. Appendix markers in prose are text.
    if (frameKind !== "body" || !payload.some((line) => line.startsWith("<!-- issuemd:archived kind=evidence "))) continue;
    const { fenced, rawHtml, comments } = archiveMasks(payload);
    let labelledAt = -2;
    for (const [at, line] of payload.entries()) {
      if (fenced[at] || rawHtml[at] || comments[at]) continue;
      const marker = parseArchivedMarker(line);
      if (marker?.kind !== "evidence" || marker.id !== key || !(hasPointerLabel(payload, at + 1) || labelledAt === at - 1)) continue;
      pending.push(marker);
      labelledAt = at;
    }
  }
  return { matched: verified.size };
}

export function cmdArchive(context: RunContext, args: string[], values: Values): CliResult {
  const [file] = args;
  const source = values.adopt?.[0];
  const given = values["if-plan"];
  const preview = values["dry-run"] === true;
  if (args.length !== 1 || !file || !source || values.adopt?.length !== 1 || preview === (given !== undefined) ||
      (given !== undefined && parsePlanToken(given)?.version !== 1)) {
    return err(`usage: ${COMMANDS.archive.usage}\n`, 2);
  }
  if (!archiveWritesSupported()) return err("issuemd archive: archive file writes are not supported on Windows\n", 2);
  const loaded = loadWritable(context, file);
  if ("code" in loaded) return loaded;
  const stale = (detail: string) => retryPreview(context,
    `issuemd archive: ${detail}; nothing written. Re-run --dry-run\n`, "plan-changed");
  const refused = (detail: string) => preview ? err(`issuemd archive: ${detail}\n`, 3) : stale(detail);
  let publishing = false;
  try {
    const ledgerPath = realpathSync(loaded.path);
    const ledgerStat = identity(loaded.doc.stat);
    const ledgerDir = statSync(dirname(ledgerPath));
    if (!sameFile(ledgerStat, statSync(ledgerPath))) return stale("the ledger changed while being read");
    const target = archiveAdoptionTarget(ledgerPath);
    if ("refusal" in target) return refused(target.refusal);
    const ledger = parseLedger(loaded.doc.text);
    const catalog = unsupportedCatalogWrite(ledger);
    if (catalog) return refused(catalog);
    if (ledger.errors.length) return refused(`the destination ledger has ${ledger.errors[0]!.code}: ${ledger.errors[0]!.message}`);
    const pointers = reliedPointers(ledger);
    const hasSlots = hasRetirementSyntax(ledger) && sectionClaimInventory(ledger).slots.length > 0;
    if (!pointers.length && !hasSlots) return refused("the destination ledger has no archive pointers to verify");
    const path = sourcePath(source);
    const sourceDir = statSync(dirname(path));
    const read = readBytesNoFollow(path);
    if (!read) return refused(`source archive '${path}' is missing`);
    const parsed = parseArchive(read.raw);
    const owner = parsed.ledger;
    if (!owner || basename(owner) !== owner || owner === "." || owner === ".." ||
        `${owner.endsWith(".md") ? owner.slice(0, -3) : owner}.archive.md` !== basename(path) ||
        !readdirSync(dirname(path)).includes(basename(path))) {
      return refused(`source archive '${path}' has no owner header matching its filename`);
    }
    if (parsed.encoding !== "ok" || parsed.problems.length || parsed.tornTail !== undefined || parsed.duplicates) {
      return refused(`source archive '${path}' has invalid encoding, damaged frames, or duplicate frames`);
    }
    const malformed = parsed.frames.find(({ kind, key, payload }) => !validFrameKey(kind, key) ||
      (kind === "close-note" && !parseMovedNotePayload(key, payload)));
    if (malformed) return refused(`source archive '${path}' has a malformed ${malformed.kind} frame at L${malformed.line}`);
    const verification = resolvePointers(parsed, pointers);
    if (verification.problem !== undefined) return refused(verification.problem);

    // Keep everything from the second header line's LF onward, including
    // inter-frame spacing, all unreferenced frames and the exact EOF.
    const endOfHeader = read.raw.indexOf(10, read.raw.indexOf(10) + 1);
    const data = Buffer.concat([Buffer.from(ARCHIVE_HEADER(target.ledgerName).join("\n")), read.raw.subarray(endOfHeader)]);
    if (hasSlots) {
      const rebased = parseArchive(data);
      const frames = new Map(rebased.frames.map((frame) => [frameIdentityKey(frame), frame]));
      const verified = retirementArchiveState(ledger, rebased.frames, { ...materializedFrameIdentities(rebased),
        loadPayload: (frame) => frames.get(frameIdentityKey(frame))?.payload });
      const problem = verified.problems[0]?.problem ?? verified.active.find(({ restoreProblem }) => restoreProblem)?.restoreProblem;
      if (problem || rebased.ledger !== target.ledgerName) return refused(problem ?? "rebased retirement archive has a mismatched owner");
    }
    const sourceSha = sha256Hex(read.raw);
    const plan = manifestPlanToken({
      mode: "archive-adopt", destination: target, publication: sha256Hex(data),
      ledger: { path: ledgerPath, parent: [ledgerDir.dev, ledgerDir.ino], stat: ledgerStat, sha: loaded.doc.stat.sha256 },
      source: { path, parent: [sourceDir.dev, sourceDir.ino], stat: identity(read.stat), sha: sourceSha },
    });
    const report = `Source archive ${JSON.stringify(path)} belongs to ${JSON.stringify(owner)}. ` +
      `${pointers.length} ledger pointer(s) verified against ${verification.matched} frame(s).\n` +
      `Copy ${parsed.frames.length} frame(s) to ${JSON.stringify(target.path)} with owner ${JSON.stringify(target.ledgerName)}.\n`;
    if (preview) {
      return { code: 0, stdout: report, stderr: snapshotNote(context, loaded, { kind: "if-plan", token: plan }),
        meta: { dryRun: true, snapshot: loaded.snapshot, plan } };
    }
    if (given !== plan) return stale("the reviewed ledger, source archive, or destination changed");

    publishing = true;
    const revalidate = (): ArchiveRefusal | undefined => {
      const changed = { refusal: "the reviewed ledger, source archive, or destination changed before publication", code: 4 as const };
      try {
        if (realpathSync(file) !== ledgerPath || sourcePath(source) !== path) return changed;
        if (!matchesReviewed(path, sourceDir, read.stat, sourceSha) ||
            !matchesReviewed(ledgerPath, ledgerDir, ledgerStat, loaded.doc.stat.sha256)) return changed;
        const currentTarget = archiveAdoptionTarget(ledgerPath);
        if ("refusal" in currentTarget || currentTarget.path !== target.path || currentTarget.ledgerMode !== target.ledgerMode) return changed;
      } catch {
        return changed;
      }
      return undefined;
    };
    const locked = withLedgerLock(context, ledgerPath, (ownsLock) => publishAdoptedArchive(target, data, ownsLock, revalidate));
    if ("locked" in locked) return locked.locked;
    const { value, releaseWarning } = locked;
    if ("lockLost" in value) return lockLost(context, file, "nothing written");
    if ("refusal" in value) {
      const result = value.code === 4 ? stale(value.refusal) : err(`issuemd archive: ${value.refusal}\n`, value.code);
      return { ...result, stderr: result.stderr + releaseWarning };
    }
    const receipt = `created ${JSON.stringify(target.path)} with ${parsed.frames.length} frame(s) from ${JSON.stringify(path)}\n`;
    return { code: 0, stdout: receipt, stderr: releaseWarning + (value.cleanupWarning ?? "") + durabilityNote(value),
      meta: { receipt, snapshot: loaded.snapshot } };
  } catch (error) {
    if (publishing) return writeFailure(file, error);
    return refused((error as Error).message);
  }
}
