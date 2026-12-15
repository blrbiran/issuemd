/** The canonical layout record of a retired appendix H3. No filesystem operations. */
import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { archiveMasks, parseArchivedMarker, POINTER_LABEL_LINE } from "./ledger.js";
import { inlineCodeRangesInDocument, matchHeading } from "./scan.js";

export type SectionFrameRef = { key: string; sha256: string };
export type RetirementLayout = {
  level: 3;
  title: string;
  occurrence: number;
  eol: "\n" | "\r\n";
  terminated: boolean;
  lines: readonly string[];
  references: readonly SectionFrameRef[];
};

export const SECTION_RETIREMENT_PROOF_PREFIX = '{"issuemd:section-retirement":';
export const MAX_RETIREMENT_PROOF_BYTES = 64 * 1024;
const MAX_LINES = 512;
const MAX_REFERENCES = 128;
const KEY = /^s-[a-f0-9]{12}$/u;
const SHA = /^[a-f0-9]{64}$/u;
const scalarLine = (value: unknown): value is string => typeof value === "string" && !/[\r\n\uD800-\uDFFF]/u.test(value);
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

function identityOf(line: string | Buffer): SectionFrameRef {
  const sha256 = createHash("sha256").update(line).digest("hex");
  const key = `s-${createHash("sha256").update(`issuemd:section-retirement\0${sha256}`).digest("hex").slice(0, 12)}`;
  return { key, sha256 };
}

function layoutProblem(layout: RetirementLayout): string | undefined {
  if (!object(layout) || layout.level !== 3 || !scalarLine(layout.title) || !Number.isSafeInteger(layout.occurrence) || layout.occurrence < 1 ||
      (layout.eol !== "\n" && layout.eol !== "\r\n") || typeof layout.terminated !== "boolean" ||
      !Array.isArray(layout.lines) || layout.lines.length > MAX_LINES || !Array.isArray(layout.references) ||
      layout.references.length < 1 || layout.references.length > MAX_REFERENCES) return "invalid or oversized retirement layout";
  let bytes = 0;
  for (const line of layout.lines) {
    if (!scalarLine(line)) return "retirement layout requires UTF-8 scalar lines";
    bytes += Buffer.byteLength(line);
    if (bytes > MAX_RETIREMENT_PROOF_BYTES) return "retirement proof exceeds the byte budget";
  }
  if (!layout.terminated && layout.lines.at(-1) === "") return "an unterminated layout cannot end in an empty physical line";
  const heading = matchHeading(layout.lines[0] ?? "", 1);
  if (heading?.level !== 3 || heading.title !== layout.title) return "retirement layout heading does not match its title";
  const refs = new Set<string>();
  const first = layout.references[0]?.key;
  for (const ref of layout.references) {
    if (!object(ref) || typeof ref.key !== "string" || !KEY.test(ref.key) || ref.key !== first || typeof ref.sha256 !== "string" || !SHA.test(ref.sha256)) {
      return "invalid section frame identity in retirement layout";
    }
    const prefix = ref.sha256.slice(0, 16);
    if (refs.has(prefix)) return "repeated or ambiguous section frame identity in retirement layout";
    refs.add(prefix);
  }
  const { fenced, comments, rawHtml } = archiveMasks(layout.lines);
  const hidden = fenced.map((value, index) => value || comments[index]! || rawHtml[index]!);
  const code = inlineCodeRangesInDocument(layout.lines, hidden);
  let at = 0;
  let label = false;
  let shared = false;
  for (let index = 1; index < layout.lines.length; index++) {
    const line = layout.lines[index]!;
    if (hidden[index] || code.get(index)?.[0]?.[0] === 0) return "retirement layout contains a masked label or pointer";
    if (/^[ \t]*$/u.test(line)) {
      if (label) return "missing section pointer after its label";
      shared = false;
      continue;
    }
    if (POINTER_LABEL_LINE.test(line)) {
      if (label) return "missing section pointer after its label";
      label = true;
      shared = false;
      continue;
    }
    const parsed = parseArchivedMarker(line);
    const ref = layout.references[at++];
    if ((!shared && !label) || !ref || parsed?.kind !== "section" || parsed.id !== ref.key || !ref.sha256.startsWith(parsed.sha16)) {
      return "retirement layout does not match the ordered section pointers";
    }
    label = false;
    shared = true;
  }
  if (label || at !== layout.references.length) return "retirement layout is missing a section pointer";
  return undefined;
}

function canonicalProofLine(layout: RetirementLayout): { line: string } | { problem: string } {
  const problem = layoutProblem(layout);
  if (problem) return { problem };
  const { level, title, occurrence, eol, terminated, lines, references } = layout;
  const line = JSON.stringify({ "issuemd:section-retirement": 1, level, title, occurrence, eol, terminated, lines,
    references: references.map(({ key, sha256 }) => ({ key, sha256 })) });
  if (Buffer.byteLength(line) > MAX_RETIREMENT_PROOF_BYTES) return { problem: "retirement proof exceeds the byte budget" };
  return { line };
}

export function encodeRetirementProof(layout: RetirementLayout): { line: string; identity: SectionFrameRef } | { problem: string } {
  const encoded = canonicalProofLine(layout);
  if ("problem" in encoded) return encoded;
  return { ...encoded, identity: identityOf(encoded.line) };
}

export function isRetirementControl(frame: { kind: string; key: string; sha256?: string }, payload: readonly string[]): boolean {
  const line = payload[0];
  return frame.kind === "section" && frame.sha256 !== undefined && payload.length === 1 && line?.startsWith(SECTION_RETIREMENT_PROOF_PREFIX) === true &&
    !("problem" in decodeRetirementProof(Buffer.from(line), { key: frame.key, sha256: frame.sha256 }));
}

export function decodeRetirementProof(bytes: Buffer, identity: SectionFrameRef): RetirementLayout | { problem: string } {
  if (bytes.length > MAX_RETIREMENT_PROOF_BYTES || !isUtf8(bytes)) return { problem: "invalid or oversized retirement proof bytes" };
  const actual = identityOf(bytes);
  if (actual.key !== identity.key || actual.sha256 !== identity.sha256) return { problem: "retirement proof identity does not match" };
  const text = bytes.toString("utf8");
  if (!text.startsWith(SECTION_RETIREMENT_PROOF_PREFIX)) return { problem: "missing canonical retirement proof prefix" };
  let parsed: unknown;
  try { parsed = JSON.parse(text); }
  catch { return { problem: "invalid retirement proof JSON" }; }
  if (!object(parsed) || parsed["issuemd:section-retirement"] !== 1) return { problem: "unsupported retirement proof version" };
  const { level, title, occurrence, eol, terminated, lines, references } = parsed as unknown as RetirementLayout;
  const layout = { level, title, occurrence, eol, terminated, lines, references };
  const encoded = canonicalProofLine(layout);
  if ("problem" in encoded) return encoded;
  return encoded.line === text ? layout : { problem: "retirement proof is not canonically encoded" };
}
