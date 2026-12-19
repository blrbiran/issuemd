import { finalizeCandidate, type Loaded } from "./edit-plan.js";
import { ledgerVocabulary, VOCABULARIES, ZH_VOCABULARY, type Vocabulary } from "./vocabulary.js";
import { joinDocument, sha256Hex } from "./io.js";
import { encodeRetirementProof, type RetirementLayout, type SectionFrameRef } from "./section-retirement-proof.js";

type Span = { start: number; end: number };
type Source = Pick<Loaded, "doc" | "lines">;
type RetireSelection = Span & Pick<RetirementLayout, "title" | "occurrence" | "references">;
type RetirementRefusal = { problem: string };
type LayoutEffect = ReturnType<typeof finalizeCandidate> & {
  candidate: string[];
  sourceBytes: Span;
  candidateBytes: Span;
  bytesSaved: number;
};

export const retirementSlot = ({ key, sha256 }: SectionFrameRef, vocabulary: Vocabulary = ZH_VOCABULARY) =>
  `### ${vocabulary.retiredSection} <!-- issuemd:section-retired:v1 key=${key} sha256=${sha256} -->`;
const terminatedAt = ({ doc, lines }: Source, end: number) => end < lines.length || doc.finalNewline;

function splice(source: Source, { start, end }: Span, inserted: readonly string[]): LayoutEffect | RetirementRefusal {
  const { lines, doc } = source;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= end || end > lines.length || inserted.length === 0) {
    return { problem: "section retirement requires one nonempty physical splice" };
  }
  if (lines.some((line) => line.includes("\r"))) return { problem: "reversible section retirement refuses isolated carriage returns" };
  const serialized = joinDocument(lines, doc);
  const original = Buffer.from(serialized);
  if (sha256Hex(original) !== doc.stat.sha256) return { problem: "the source ledger cannot be reproduced byte for byte" };
  const eol = doc.eol;
  const prefix = (doc.bom ? "﻿" : "") + (start ? lines.slice(0, start).join(eol) + eol : "");
  const removed = lines.slice(start, end);
  const terminator = terminatedAt(source, end) ? eol : "";
  const a = Buffer.byteLength(prefix);
  const b = a + Buffer.byteLength(removed.join(eol) + terminator);
  const replacement = Buffer.from(inserted.join(eol) + terminator);
  const candidate = [...lines.slice(0, start), ...inserted, ...lines.slice(end)];
  const finalized = finalizeCandidate(source, candidate, true);
  const landed = Buffer.from(finalized.content);
  const nextEnd = a + replacement.length;
  if (!landed.subarray(0, a).equals(original.subarray(0, a)) ||
      !landed.subarray(a, nextEnd).equals(replacement) || !landed.subarray(nextEnd).equals(original.subarray(b))) {
    return { problem: "the finalized write changed bytes outside the planned section splice" };
  }
  const inverse = Buffer.concat([landed.subarray(0, a), original.subarray(a, b), landed.subarray(nextEnd)]);
  if (!inverse.equals(original)) return { problem: "the inverse section splice does not match the original bytes" };
  return { ...finalized, candidate, sourceBytes: { start: a, end: b }, candidateBytes: { start: a, end: nextEnd }, bytesSaved: original.length - landed.length };
}

/** The caller proves structural eligibility and resolves the ordered references first. */
export function retireLayout(source: Source, { start, end, title, occurrence, references }: RetireSelection) {
  const layout: RetirementLayout = {
    level: 3, title, occurrence, eol: source.doc.eol, terminated: terminatedAt(source, end),
    lines: source.lines.slice(start, end), references,
  };
  const encoded = encodeRetirementProof(layout);
  if ("problem" in encoded) return encoded;
  const effect = splice(source, { start, end }, [retirementSlot(encoded.identity, ledgerVocabulary(source.lines))]);
  if ("problem" in effect) return effect;
  if (effect.bytesSaved <= 0) return { problem: "retiring the section does not shrink the main ledger" };
  return { ...effect, layout, ...encoded };
}

/** The caller proves the slot's exact active claim; no archive bytes move on restore. */
export function restoreLayout(source: Source, at: number, layout: RetirementLayout, identity: SectionFrameRef) {
  const end = at + 1;
  if (!Object.values(VOCABULARIES).some((vocabulary) => source.lines[at] === retirementSlot(identity, vocabulary))) return { problem: "the selected retirement slot does not match the proof" };
  if (source.doc.eol !== layout.eol || terminatedAt(source, end) !== layout.terminated) {
    return { problem: "the ledger's line endings no longer match this retirement layout" };
  }
  const encoded = encodeRetirementProof(layout);
  if ("problem" in encoded) return encoded;
  if (encoded.identity.key !== identity.key || encoded.identity.sha256 !== identity.sha256) {
    return { problem: "the selected retirement slot names a different layout identity" };
  }
  return splice(source, { start: at, end }, layout.lines);
}
