import { absentNote, companionCode } from "./absent-companion.js";
import { indexStableArchive, withArchivePhysicalFacts, type ArchiveRead, type Frame } from "./archive-file.js";
import type { Diagnostic } from "./ledger.js";
import { ledgerFilePath } from "./ledger-target.js";
import { testStage } from "./io.js";

export type IssueArchive = { read(): ArchiveRead | undefined; observed(): ArchiveRead | undefined };

/** Run a pure view on the original ledger. Only the first dependency opens a
 * descriptor; that same descriptor serves all subsequently selected frames. */
export function withIssueArchive<T>(file: string, ledgerBytes: Buffer, view: (archive: IssueArchive) => T): T {
  const fixed = (state?: ArchiveRead): IssueArchive => ({ read: () => state, observed: () => state });
  if (file === "-") return view(fixed());
  const needed = {};
  try {
    return view({ read: () => { throw needed; }, observed: () => undefined });
  } catch (error) {
    if (error !== needed) throw error;
  }
  let path: string;
  try { path = ledgerFilePath(file); }
  catch (error) { return view(fixed({ problem: `cannot read the archive file: ${(error as Error).message}` })); }
  const loadFailed = Symbol();
  let payloadError: unknown;
  const response = withArchivePhysicalFacts(path, ({ manifest, loadPayload }) => {
    // This is the complete verified manifest, not a subset. Its compatibility
    // frame objects only read their payload when a selector consumes one.
    const frames = manifest.frames.map((meta): Frame => {
      let payload: string[] | undefined;
      return {
        kind: meta.kind, key: meta.key, sha256: meta.sha256, date: meta.date, line: meta.line, end: meta.end, heading: meta.heading,
        get payload() {
          if (!payload) {
            testStage("issue-archive-payload");
            try { payload = loadPayload(meta); }
            catch (error) { payloadError = error; throw loadFailed; }
          }
          return payload;
        },
      };
    });
    // The scanner catches descriptor/IO failures. Preserve exceptions from
    // the view itself so a programming error cannot impersonate a bad file.
    try {
      return { result: view(fixed({ name: manifest.name, parsed: indexStableArchive({ ...manifest, frames }), bytes: manifest.bytes })) };
    } catch (error) {
      if (error === loadFailed) throw payloadError;
      return { error };
    }
  }, { ledgerBytes });
  if ("value" in response) {
    if ("result" in response.value) return response.value.result as T;
    throw response.value.error;
  }
  const { manifest, ...failure } = response;
  return view(fixed({ ...failure, ...(manifest ? { parsed: { ...manifest, frames: [] } } : {}) }));
}

export type IssueArchiveProblem = { id?: string; line: number; problem: string; code?: "W273" };

/** Diagnostics for observed failures of the selected content only. */
export function issueArchiveWarnings(archive: ArchiveRead | undefined, problems: readonly IssueArchiveProblem[]): Diagnostic[] {
  if (!problems.length) return [];
  const firstLine = (items: readonly IssueArchiveProblem[]) => items.reduce((first, { line }) => Math.min(first, line), Infinity);
  const anchor = firstLine(problems);
  const file = archive?.name;
  const warnings: Diagnostic[] = [];
  const absent = archive?.missing && archive.problem && file ? problems.filter(({ problem }) => problem.includes(archive.problem!)) : [];
  if (absent.length && file) {
    const ids = [...new Set(absent.flatMap(({ id }) => id === undefined ? [] : [id]))];
    warnings.push({ code: companionCode(archive), line: firstLine(absent), file, ...(ids.length ? { ids } : {}), message: absentNote(file) });
  }
  const absentSet = new Set(absent);
  const parsed = archive?.parsed;
  if (parsed) {
    const damaged = parsed.problems.find(({ kind }) => kind !== "unknown-kind");
    if (damaged || parsed.tornTail !== undefined || parsed.encoding === "invalid-utf8" || archive.problem) {
      const problem = archive.problem ?? (damaged ? `L${damaged.line}: ${damaged.message}` : parsed.tornTail !== undefined
        ? `L${parsed.tornTail}: the tail is not a complete frame` : "not valid UTF-8");
      warnings.push({ code: "W277", line: anchor, ...(file ? { file } : {}), message: `${file ?? "the archive file"}: ${problem}` });
    }
  }
  const seen = new Set<string>();
  for (const entry of problems) {
    if (absentSet.has(entry)) continue;
    const { id, line, problem, code = "W278" } = entry;
    const key = `${code}\0${id}\0${line}\0${problem}`;
    if (seen.has(key)) continue;
    seen.add(key);
    warnings.push({ code, line, ...(id ? { id } : {}), ...(file && code === "W278" ? { file } : {}), message: problem });
  }
  return warnings;
}
