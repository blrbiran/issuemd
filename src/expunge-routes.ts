import { posix } from "node:path";
import { compareIds, exactKey, IdSet, parseExactId, parseIds, singletonSpan, type IdSpan } from "./issue-id.js";
import { expungedIds, formatRetirementIds, ID_MARKER_LIMIT, parseRetirementIds, retirementId, type RetirementId } from "./ledger.js";

export type ExportProof = { id: string; sha256: string };
export type ExportProofGroup = { owner: string; path: string; proofs: readonly ExportProof[] };
export type ExportProofRoute = ExportProof & { owner: string; path: string; line: number };
export type ExportProofError = { line: number; id?: string; message: string };

const MAX_GROUP_PROOFS = 32;
const MAX_GROUP_BYTES = 8 * 1024;
const DIGEST = /^[a-f0-9]{64}$/u;
const UNSAFE = /\p{Cc}/u;
const FIELD = /[%"<>\p{Zl}\p{Zp}]/gu;
const PREFIX = /^ {0,3}<!-- issuemd:(expunged-to:v2|expunged-proof-required:)/u;
const GROUP = /^ {0,3}<!-- issuemd:expunged-to:v2 owner="([^"<>]+)" path="([^"<>]+)" count=([1-9]\d?) proofs="([^"<>]+)" -->[ \t]*$/u;
const REQUIRED = /^ {0,3}<!-- issuemd:expunged-proof-required:v2 (\S+) -->[ \t]*$/u;

const encode = (value: string) => value.replace(FIELD, (character) => encodeURIComponent(character));
export const isExportProofLine = (line: string) => PREFIX.test(line);

const portableLeaf = (leaf: string) => leaf !== "" && !/[ .]$/u.test(leaf) && !/[:*?|]/u.test(leaf) &&
  !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(leaf);
const validOwner = (owner: string) => portableLeaf(owner) && !/[/\\]/u.test(owner) && !UNSAFE.test(owner);
const validPath = (path: string) => path.split("/").every((leaf) => leaf === ".." || portableLeaf(leaf)) && portableLeaf(path) &&
  !posix.isAbsolute(path) && !/^[a-z]:|\\/iu.test(path) && !UNSAFE.test(path) && posix.normalize(path) === path;

function canonicalProofs(proofs: readonly ExportProof[]) {
  const out: { span: IdSpan; proof: ExportProof }[] = [];
  for (const proof of proofs) {
    const id = parseExactId(proof.id);
    if (!id || exactKey(id) !== proof.id || !DIGEST.test(proof.sha256)) return undefined;
    out.push({ span: singletonSpan(id), proof });
  }
  out.sort((a, b) => compareIds(a.span, b.span));
  if (out.some((item, index) => index > 0 && item.proof.id === out[index - 1]!.proof.id)) return undefined;
  return out.map(({ proof }) => proof);
}

export function encodeExportProofGroup(owner: string, path: string, proofs: readonly ExportProof[]): string | undefined {
  if (!validOwner(owner) || !validPath(path) || proofs.length === 0 || proofs.length > MAX_GROUP_PROOFS) return undefined;
  const canonical = canonicalProofs(proofs);
  if (!canonical) return undefined;
  const line = `<!-- issuemd:expunged-to:v2 owner="${encode(owner)}" path="${encode(path)}" count=${canonical.length} proofs="${canonical.map(({ id, sha256 }) => `${id}:${sha256}`).join(",")}" -->`;
  return Buffer.byteLength(line) <= MAX_GROUP_BYTES ? line : undefined;
}

/** Read only a bounded record and reject a noncanonical alternative spelling. */
function decodeGroup(line: string): ExportProofGroup | undefined {
  if (Buffer.byteLength(line) > MAX_GROUP_BYTES) return undefined;
  const match = GROUP.exec(line);
  if (!match) return undefined;
  try {
    const owner = decodeURIComponent(match[1]!);
    const path = decodeURIComponent(match[2]!);
    const proofs = match[4]!.split(",").map((tuple) => {
      const colon = tuple.indexOf(":");
      return { id: tuple.slice(0, colon), sha256: tuple.slice(colon + 1) };
    });
    const canonical = encodeExportProofGroup(owner, path, proofs);
    return canonical === line.trim() ? { owner, path, proofs } : undefined;
  } catch { return undefined; }
}

export type ExportProofInventory = {
  proofRoutes: ReadonlyMap<string, ExportProofRoute>;
  proofErrors: ExportProofError[];
  proofGroups: readonly (ExportProofGroup & { line: number })[];
  proofRequired: ReadonlySet<RetirementId>;
  proofRequiredLine?: number;
};

type Source = Parameters<typeof expungedIds>[0] & {
  rows: { open: readonly { ids: readonly IdSpan[] }[]; closed: readonly { ids: readonly IdSpan[] }[] };
  unreadable: readonly { ids?: readonly IdSpan[] }[];
  errors: readonly { code: string }[];
};

/** Verify the ledger-side bijection before any destination is opened. */
export function inventoryExportProofs(
  ledger: Source, entries: readonly { text: string; line: number }[], legacy: ReadonlySet<RetirementId>, retirementVisible: boolean,
): ExportProofInventory {
  const proofRoutes = new Map<string, ExportProofRoute>();
  const proofErrors: ExportProofError[] = [];
  const proofGroups: (ExportProofGroup & { line: number })[] = [];
  const proofRequired = new Set<RetirementId>();
  let proofRequiredLine: number | undefined;
  if (entries.length === 0) return { proofRoutes, proofErrors, proofGroups, proofRequired };
  for (const { text, line } of entries) {
    if (/^ {0,3}<!-- issuemd:expunged-proof-required:/u.test(text)) {
      if (proofRequiredLine !== undefined) {
        proofErrors.push({ line, message: "required v2 export proof membership is duplicated" });
        continue;
      }
      proofRequiredLine = line;
      const token = Buffer.byteLength(text) <= 2 * 1024 * 1024 ? REQUIRED.exec(text)?.[1] : undefined;
      const spans = token === undefined ? undefined : parseIds(token);
      if (spans && spans.reduce((sum, { start, end }) => sum + (end - start + 1), 0) > ID_MARKER_LIMIT) {
        proofErrors.push({ line, message: "required v2 export proof membership exceeds the ID work limit" });
        continue;
      }
      const ids = !spans || token === undefined ? undefined : parseRetirementIds(token);
      if (!ids || token !== formatRetirementIds(ids)) {
        proofErrors.push({ line, message: "required v2 export proof membership is malformed" });
        continue;
      }
      for (const id of ids) proofRequired.add(id);
      continue;
    }
    const group = decodeGroup(text);
    if (group) proofGroups.push({ ...group, line });
    else proofErrors.push({ line, message: "v2 export proof group is malformed" });
  }
  const retirement = expungedIds(ledger);
  const unknownOwners = ledger.unreadable.some(({ ids }) => ids === undefined) || ledger.errors.some(({ code }) => code === "E112" || code === "E120");
  const live = new IdSet([...ledger.rows.open, ...ledger.rows.closed, ...ledger.unreadable].flatMap(({ ids }) => ids ?? []));
  const seen = new Set<string>();
  const report = (line: number, id: string, reason: string) => { proofErrors.push({ line, id, message: `#${id}: ${reason}` }); };
  for (const { owner, path, proofs, line } of proofGroups) for (const { id, sha256 } of proofs) {
    const exact = parseExactId(id)!;
    const retiredId = retirementId(exact);
    if (seen.has(id)) {
      proofRoutes.delete(id);
      report(line, id, "more than one active v2 export route");
      continue;
    }
    seen.add(id);
    if (!proofRequired.has(retiredId)) report(line, id, "v2 route has no matching required-proof record");
    else if (unknownOwners || !retirementVisible || retirement.problems.length || !retirement.ids.has(retiredId) || live.has(singletonSpan(exact))) {
      report(line, id, "v2 export route requires an unambiguous exact retired ID with no live row");
    } else if (legacy.has(retiredId)) report(line, id, "both v1 and v2 export routes are recorded");
    else proofRoutes.set(id, { id, sha256, owner, path, line });
  }
  for (const id of proofRequired) {
    if (!seen.has(String(id))) report(proofRequiredLine!, String(id), "required v2 export route is missing");
  }
  if (proofErrors.some(({ id }) => id === undefined)) proofRoutes.clear();
  return { proofGroups, proofRoutes, proofRequired, proofErrors, ...(proofRequiredLine !== undefined ? { proofRequiredLine } : {}) };
}
