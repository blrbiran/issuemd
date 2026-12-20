/**
 * A live archive marker names a frame (dogfood #402). Body input is text, so
 * a write may move or keep a marker but never make up one: every evidence or
 * section marker identity the candidate has and the source did not must name
 * a frame this write appends, or one the archive file already holds (reopen,
 * body --from-archive and section restores bring their markers back with the
 * frames they point at). Checked only when a new marker line appears, so a
 * write that adds none reads nothing more.
 */
import { findFrame, payloadSha, type FrameInput } from "../archive-file.js";
import { appendixRefusal, err, type CliResult } from "../cli-result.js";
import { appendixWriteRefusal, inPlaceMarkers, parseLedger } from "../ledger.js";
import type { WriteSnapshot } from "./snapshot.js";

const MARKER = /<!-- issuemd:archived kind=(?:evidence|section) /u;

export function unprovenMarkers(snap: WriteSnapshot, candidate: readonly string[], frames: readonly FrameInput[] | undefined): CliResult | undefined {
  // Cheap first: a marker line the source does not have (as a multiset of lines).
  const before = new Map<string, number>();
  for (const line of snap.source.loaded.lines) if (MARKER.test(line)) before.set(line, (before.get(line) ?? 0) + 1);
  const identity = ({ kind, id, sha16 }: { kind: string; id: string; sha16: string }) => `${kind}\0${id}\0${sha16}`;
  const appended = new Set((frames ?? []).map(({ kind, key, payload }) => `${kind}\0${key}\0${payloadSha(payload).slice(0, 16)}`));
  // A new marker line whose frame this write appends needs no parse to prove.
  let unexplained = false;
  for (const line of candidate) {
    if (!MARKER.test(line)) continue;
    const left = before.get(line) ?? 0;
    if (left > 0) { before.set(line, left - 1); continue; }
    const named = /kind=(evidence|section) key=(\S+) sha256=([0-9a-f]{16})/u.exec(line);
    if (named && appended.has(identity({ kind: named[1]!, id: named[2]!, sha16: named[3]! }))) continue;
    unexplained = true;
    break;
  }
  if (!unexplained) return undefined;
  const known = new Set(inPlaceMarkers(snap.source.ledger).map(identity));
  const fresh = inPlaceMarkers(parseLedger(candidate.join("\n"))).filter((marker) => !known.has(identity(marker)));
  if (fresh.length === 0) return undefined;
  const archive = snap.archive().archiveForCheck(false);
  const unproven = fresh.filter((marker) => {
    if (appended.has(identity(marker))) return false;
    if (!archive?.parsed || archive.problem) return true;
    return !("frame" in findFrame(archive.parsed, marker.kind, marker.id, marker.sha16));
  });
  if (unproven.length === 0) return undefined;
  const list = unproven.slice(0, 5).map(({ kind, id, sha16, line }) => `  L${line}: ${kind} marker for ${id} sha256 ${sha16}`).join("\n");
  return err(`issuemd: refusing to write; the change adds ${unproven.length} archive marker(s) that name no frame:\n${list}\n` +
    "an archive marker is created by the verb that moves the text (body --to-archive, --move-evidence, section --to-archive); " +
    "to quote one as an example, put it in a code fence\n", 3);
}

/** Round 14 §2.2: a write that would change an ambiguous appendix, refused with the gate's sentence (exit 3). */
export function appendixWriteGuard(verb: string, snap: WriteSnapshot, candidate: readonly string[]): CliResult | undefined {
  const problem = appendixWriteRefusal(snap.source.ledger, candidate);
  return problem === undefined ? undefined : appendixRefusal(verb, problem);
}
