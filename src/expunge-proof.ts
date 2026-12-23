import { createHash, type Hash } from "node:crypto";
import { fstatSync, lstatSync } from "node:fs";
import { ArchiveFileLines, ArchiveLineLimit } from "./archive-file-lines.js";
import { readEmbeddedArchiveFrame, validFrameKey, type ArchiveWitness, type FrameIdentity } from "./archive-file.js";
import { hasMovedSuffix } from "./criteria-items-record.js";
import { exportClosure } from "./expunge-closure.js";
import type { ExportProofRoute } from "./expunge-routes.js";
import { exportAttachmentOwner, exportedRowIds } from "./expunge-to.js";
import { sameSnapshot, withRegularFileNoFollow } from "./io.js";
import { exactKey, frameIssueId } from "./issue-id.js";
import { mappingFor, splitCells } from "./ledger.js";

export const MAX_EXPORT_BYTES = 64 * 1024 * 1024;
const MAX_LINE_BYTES = 1024 * 1024;
const MAX_CLOSURE_WORK = 8 * 1024 * 1024;
const MAX_ROWS = 100_000;
export const MAX_EXPORT_CLAIMS = 100_000;
const MAX_HITS = 100_000;
const TABLE_LINE = /^ {0,3}\|/u;
export const WRONG_ROUTE_OWNER = "v2 route names a different ledger owner";
export const EMBEDDED_FRAME_INFO = "issuemd-archive-frame-v2";
export type ExportChunkProof = { kind: "inline" | "frame"; lines: readonly string[] };
export type ExportProofState = "verified" | "legacy-unverified" | "missing" | "damaged" | "not-checked";
export type ExportProofResult = { id: string; state: ExportProofState; reason?: string };
export type VerifiedExportHit = { id: string; line: number; text: string; frame?: FrameIdentity };
export type VerifiedExportBundle = { id: string; header: readonly [string, string]; row: string; chunks: ExportChunkProof[] };
type ExportRead = { proofs: ExportProofResult[]; hits: VerifiedExportHit[]; rows?: number; exists: boolean; budget?: string; bundles?: VerifiedExportBundle[]; bundleWork?: number; witness?: ArchiveWitness };

type Claims = {
  owner: string;
  routes: readonly ExportProofRoute[];
  aliases?: readonly string[];
  legacy?: ReadonlySet<string>;
  match?: (line: string) => boolean | "budget";
  bundleIds?: ReadonlySet<string>;
  bundleBudget?: number;
  byteBudget?: number;
  witness?: true;
};
const count = (n: number) => { const bytes = Buffer.allocUnsafe(8); bytes.writeBigUInt64BE(BigInt(n)); return bytes; };
const field = (hash: Hash, value: string | Buffer) => {
  const bytes = typeof value === "string" ? Buffer.from(value) : value;
  hash.update(count(bytes.length)).update(bytes);
};

function chunkProof(kind: ExportChunkProof["kind"]) {
  const hash = createHash("sha256").update("issuemd:export:chunk:v2\0");
  let first = true;
  let size = 0;
  return {
    line(text: string) {
      if (!first) { hash.update("\n"); size++; }
      first = false;
      hash.update(text); size += Buffer.byteLength(text);
    },
    finish: () => ({ kind, size, digest: hash.digest() }),
  };
}

function routeDigest(owner: string, path: string, id: string, header: readonly [string, string], row: string) {
  const hash = createHash("sha256").update("issuemd:export:route:v2\0");
  for (const value of [owner, path, id, ...header, row]) field(hash, value);
  let chunks = 0;
  return {
    add({ kind, size, digest }: ReturnType<ReturnType<typeof chunkProof>["finish"]>) {
      field(hash, kind); field(hash, count(size)); field(hash, digest); chunks++;
    },
    finish() { field(hash, count(chunks)); return hash.digest("hex"); },
  };
}

export function routeProof(owner: string, path: string, id: string, header: readonly [string, string], row: string, chunks: readonly ExportChunkProof[]): string {
  const proof = routeDigest(owner, path, id, header, row);
  for (const { kind, lines } of chunks) {
    const chunk = chunkProof(kind);
    for (const line of lines) chunk.line(line);
    proof.add(chunk.finish());
  }
  return proof.finish();
}

class DamagedExport extends Error {}
class ExportBudget extends Error {}
const damaged = (reason: string): never => { throw new DamagedExport(reason); };
const status = (claims: Claims, state: ExportProofState, reason: string, exists = true): ExportRead => {
  // What a whole-file result proves wins; a known wrong owner outlives only an unfinished read.
  const proofs = claims.routes.map(({ id, owner }): ExportProofResult => state === "not-checked" && owner !== claims.owner
    ? { id, state: "damaged", reason: WRONG_ROUTE_OWNER } : { id, state, reason });
  for (const id of claims.legacy ?? []) proofs.push({ id, state, reason });
  return { exists, proofs, hits: [] };
};

/** One stable, bounded scan. Hits stay staged until the entire grammar and required proofs resolve. */
function scanVerifiedExport(cursor: ArchiveFileLines, claims: Claims): ExportRead {
  const requested = new Map(claims.routes.map((route) => [route.id, route]));
  const digests = new Map<string, ReturnType<typeof routeDigest>>();
  const movedCriteria = new Set<string>();
  const closureProblems = new Map<string, string>();
  const seen = new Set<string>();
  const bundles = new Map<string, VerifiedExportBundle>();
  let bundleWork = 0;
  const chargeBundle = (line: string) => {
    bundleWork += Buffer.byteLength(line) + 16;
    if (bundleWork > (claims.bundleBudget ?? MAX_EXPORT_BYTES)) throw new ExportBudget("selected export content exceeds the relocation work budget");
  };
  const hits: VerifiedExportHit[] = [];
  let line = 0;
  const next = () => {
    const item = cursor.next();
    if (item === undefined) return;
    line++;
    if (/[\r\x00]/u.test(item.text)) damaged(`invalid export encoding at L${line}`);
    return item;
  };
  const capture = (id: string, text: string) => {
    const match = claims.match?.(text);
    if (match === "budget") throw new ExportBudget("search result budget exhausted");
    if (!match) return;
    if (hits.length === MAX_HITS) throw new ExportBudget("search hit budget exhausted");
    hits.push({ id, line, text });
  };
  if (next()?.text !== `# Expunged rows from ${claims.owner}`) return damaged("export owner does not match the ledger");
  if (next()?.text !== "") return damaged("missing export table separator");
  const header = [next()?.text ?? "", next()?.text ?? ""] as const;
  const headerCells = TABLE_LINE.test(header[0]) ? splitCells(header[0]) : [];
  const columns = mappingFor(headerCells, headerCells.length);
  const separator = TABLE_LINE.test(header[1]) ? splitCells(header[1]) : [];
  if (!columns || columns.guess || columns.status === undefined ||
      separator.length !== headerCells.length || !separator.every((cell) => /^:?-+:?$/.test(cell))) return damaged("invalid generated table header");
  let item = next();
  const columnsCount = separator.length;
  const sharedDigestBytes = Buffer.byteLength(header[0]) + Buffer.byteLength(header[1]) + 6 * 8;
  let digestWork = MAX_EXPORT_BYTES;
  while (item && TABLE_LINE.test(item.text)) {
    const cells = splitCells(item.text);
    const id = exportedRowIds(cells[columns.id]);
    if (typeof id !== "string" || cells.length !== columnsCount || seen.has(id)) return damaged(`invalid or duplicate export row at L${line}`);
    if (seen.size === MAX_ROWS) throw new ExportBudget("export row budget exhausted");
    seen.add(id);
    const route = requested.get(id);
    if (route) {
      digestWork -= sharedDigestBytes + Buffer.byteLength(route.owner) + Buffer.byteLength(route.path) + Buffer.byteLength(id) + Buffer.byteLength(item.text);
      if (digestWork < 0) throw new ExportBudget("export digest work budget exhausted");
      if (claims.bundleIds?.has(id)) {
        chargeBundle(item.text);
        bundles.set(id, { id, header, row: item.text, chunks: [] });
      }
      digests.set(id, routeDigest(route.owner, route.path, id, header, item.text));
      if (columns.criteria !== undefined && hasMovedSuffix(cells[columns.criteria] ?? "")) movedCriteria.add(id);
    }
    if (route || claims.legacy?.has(id)) capture(id, item.text);
    item = next();
  }
  if (item !== undefined && item.text !== "") return damaged(`invalid export table boundary at L${line}`);
  const attachments = new Set<string>();
  const embedded = new Set<string>();
  while (item !== undefined) {
    if (item.text === "") { item = next(); continue; }
    const id = exportAttachmentOwner(item.text);
    if (!id || !seen.has(id) || attachments.has(id) || next()?.text !== "") return damaged(`unexpected or duplicate attachment at L${line}`);
    attachments.add(id);
    const digest = digests.get(id);
    const closure = digest ? exportClosure(id, movedCriteria.has(id)) : undefined;
    const wanted = digest !== undefined || claims.legacy?.has(id);
    item = next();
    let chunks = 0;
    let hasFrame = false;
    while (item !== undefined) {
      const fence = /^(`{3,})(issuemd-archive-frame-v2)?$/u.exec(item.text);
      if (!fence) break;
      const closing = fence[1]!;
      const isFrame = fence[2] === EMBEDDED_FRAME_INFO;
      if (hasFrame && !isFrame) return damaged(`inline chunk follows an embedded frame for #${id}`);
      hasFrame ||= isFrame;
      const proof = digest ? chunkProof(isFrame ? "frame" : "inline") : undefined;
      const layout: string[] = [];
      const bundle = bundles.get(id);
      const captured: string[] | undefined = bundle ? [] : undefined;
      let work = 0;
      let envelopeLine = 0;
      let inBodyFrame = false;
      let closed = false;
      const consume = () => {
        const item = next();
        if (item === undefined) return;
        if (item.text === closing) { closed = true; return; }
        if (item.text.includes(closing)) return damaged(`unexpected attachment fence at L${line}`);
        proof?.line(item.text);
        if (captured) { chargeBundle(item.text); captured.push(item.text); }
        if (isFrame && ++envelopeLine === 2) inBodyFrame = item.text.startsWith("<!-- issuemd:archive:v1 kind=body ");
        if (closure && (!isFrame || (inBodyFrame && envelopeLine > 3))) {
          work += Buffer.byteLength(item.text) + 16;
          if (work > MAX_CLOSURE_WORK) throw new ExportBudget("export closure work budget exhausted");
          layout.push(item.text);
        }
        if (wanted) capture(id, item.text);
        return item;
      };
      if (isFrame) {
        const from = hits.length;
        const begin = consume();
        if (!begin) return damaged("empty embedded archive frame");
        const frame = readEmbeddedArchiveFrame({ get offset() { return cursor.offset; }, next: consume }, begin, line);
        if ("problem" in frame) return damaged(frame.problem);
        if (!validFrameKey(frame.kind, frame.key)) return damaged(`invalid embedded frame key for #${id}`);
        const owner = frameIssueId(frame.kind, frame.key);
        const key = `${frame.kind}\0${frame.key}\0${frame.sha256}`;
        if (!owner || exactKey(owner) !== id || embedded.has(key)) return damaged(`unowned or duplicate embedded frame for #${id}`);
        embedded.add(key);
        closure?.frame(frame);
        if (inBodyFrame) closure?.text(layout.slice(0, -2), true);
        for (let at = from; at < hits.length; at++) hits[at]!.frame = frame;
        if (next()?.text !== closing) return damaged("unclosed embedded archive frame");
      } else {
        if (!consume()) return damaged("empty export attachment");
        while (consume()) { /* hash each line */ }
        if (!closed) return damaged("unclosed export attachment");
        closure?.text(layout, false);
      }
      if (proof) digest!.add(proof.finish());
      if (bundle && captured) bundle.chunks.push({ kind: isFrame ? "frame" : "inline", lines: captured });
      chunks++;
      item = next();
      if (item !== undefined && item.text !== "") return damaged(`missing attachment separator at L${line}`);
      while (item?.text === "") item = next();
    }
    if (chunks === 0) return damaged(`missing export attachment for #${id}`);
    const problem = closure?.problem();
    if (problem) closureProblems.set(id, problem);
  }
  const encoding = cursor.encodingFacts();
  if (encoding.encoding !== "ok" || !encoding.finalNewline) return damaged("export is not complete LF UTF-8");
  const proofs = claims.routes.map(({ id, owner, sha256 }): ExportProofResult => {
    if (owner !== claims.owner) return { id, state: "damaged", reason: WRONG_ROUTE_OWNER };
    const proof = digests.get(id);
    if (!proof) return { id, state: "damaged", reason: "recorded row is missing" };
    if (proof.finish() !== sha256) return { id, state: "damaged", reason: "export content digest does not match" };
    const incomplete = closureProblems.get(id) ?? (movedCriteria.has(id) && !attachments.has(id) ? "moved criteria has no export attachment" : undefined);
    return incomplete ? { id, state: "damaged", reason: incomplete } : { id, state: "verified" };
  });
  for (const id of claims.legacy ?? []) proofs.push(seen.has(id) ? { id, state: "legacy-unverified" } : { id, state: "damaged", reason: "recorded row is missing" });
  const proven = new Set(proofs.filter(({ state }) => state === "verified" || state === "legacy-unverified").map(({ id }) => id));
  const verified = new Set(proofs.filter(({ state }) => state === "verified").map(({ id }) => id));
  return { exists: true, proofs, hits: hits.filter(({ id }) => proven.has(id)), rows: seen.size,
    ...(claims.bundleIds ? { bundles: [...bundles.values()].filter(({ id }) => verified.has(id)), bundleWork } : {}) };
}

export function proofRoutesByPath(routes: Iterable<ExportProofRoute>, key: (path: string) => string = (path) => path): Map<string, ExportProofRoute[]> {
  const paths = new Map<string, ExportProofRoute[]>();
  for (const route of routes) {
    const path = key(route.path);
    const group = paths.get(path);
    if (group) group.push(route);
    else paths.set(path, [route]);
  }
  return paths;
}

function scanExportBytes(source: number | ((start: number, length: number) => Buffer), size: number, claims: Claims, observe?: (chunk: Buffer) => void): ExportRead {
  if (size > Math.min(MAX_EXPORT_BYTES, claims.byteBudget ?? MAX_EXPORT_BYTES)) throw new ExportBudget("export byte budget exhausted");
  return scanVerifiedExport(new ArchiveFileLines(source, size, MAX_LINE_BYTES, observe), claims);
}

function readBoundedExport(claims: Claims, read: () => ExportRead): ExportRead {
  if (claims.routes.length + (claims.legacy?.size ?? 0) > MAX_EXPORT_CLAIMS) {
    // No target inspection or per-ID results when the combined inventory is over budget.
    return { exists: false, proofs: [], hits: [], budget: "export claim budget exhausted" };
  }
  try {
    return read();
  } catch (error) {
    if (error instanceof ArchiveLineLimit || error instanceof ExportBudget) return status(claims, "not-checked", error.message);
    if (error instanceof DamagedExport) return status(claims, "damaged", error.message);
    return status(claims, "damaged", "export is not a stable readable regular file");
  }
}

export function inspectSerializedExport(raw: Buffer, claims: Claims): ExportRead {
  return readBoundedExport(claims, () => scanExportBytes((start, length) => raw.subarray(start, start + length), raw.length, claims));
}

export function inspectVerifiedExport(path: string, claims: Claims): ExportRead {
  return readBoundedExport(claims, () => {
    const changed = () => status(claims, "not-checked", "export entry changed while reading");
    const missing = () => status(claims, "missing", "export file is missing", false);
    let opened = false;
    try {
      return withRegularFileNoFollow(path, (fd, stat) => {
        opened = true;
        const observed = claims.witness ? fstatSync(fd, { bigint: true }) : undefined;
        const digest = observed && createHash("sha256");
        const read = scanExportBytes(fd, stat.size, claims, digest ? (bytes) => digest.update(bytes) : undefined);
        const paths = new Set([path, ...(claims.aliases ?? [])]);
        if (![...paths].every((entry) => {
          if (!observed) return sameSnapshot(stat, lstatSync(entry));
          const current = lstatSync(entry, { bigint: true });
          return current.isFile() && current.dev === observed.dev && current.ino === observed.ino &&
            current.size === observed.size && current.ctimeNs === observed.ctimeNs && current.mtimeNs === observed.mtimeNs;
        })) return changed();
        if (observed && digest) return { ...read, witness: { path, owner: claims.owner, stat: observed, sha256: digest.digest("hex") } };
        return read;
      }) ?? missing();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") return opened ? changed() : missing();
      if ((error as Error).message === "E130 file changed while being read") return changed();
      throw error;
    }
  });
}
