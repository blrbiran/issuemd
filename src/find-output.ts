import { jsonPayload } from "./cli-envelope.js";
import { constants } from "node:buffer";
import type { Diagnostic } from "./ledger.js";
import type { FindScope, SearchMatch } from "./ledger-search.js";

export type FindOutput = {
  file: string;
  snapshot: string;
  diagnostics: { errors: Diagnostic[]; warnings: Diagnostic[] };
  scope: FindScope;
  matches: SearchMatch[];
};

const matchLine = ({ id, section, table, line, where, text, columns, file }: SearchMatch, positions: boolean) =>
  `${file ? `${file}:` : ""}L${line}\t${positions ? `C${columns.join(",")}\t` : ""}${id === null ? `「${section}」` : `#${id}`}\t${table ?? "-"}\t${where}\t${text}\n`;

export function findOutputChunks(output: FindOutput, json: boolean, positions: boolean, maxLength = constants.MAX_STRING_LENGTH): Iterable<string> | undefined {
  const { matches, ...header } = output;
  const jsonHeader = json ? JSON.stringify(header, null, 2) : undefined;
  // Keep legacy failure semantics at V8's string limit: do not start writing
  // if the materialized renderer could fail. JSON escapes at most six units
  // per source unit. The other allowances cover numeric columns and layout.
  let remaining = maxLength - (jsonHeader?.length ?? 0) - 1024;
  for (const hit of matches) {
    const textUnits = hit.text.length + (hit.id?.length ?? 0) + (hit.section?.length ?? 0) +
      (hit.kind?.length ?? 0) + (hit.file?.length ?? 0);
    remaining -= textUnits * (json ? 6 : 1) + 32 * hit.columns.length + 512;
    if (remaining < 0) return undefined;
  }
  return renderChunks(output, positions, jsonHeader);
}

function* renderChunks({ matches, scope }: FindOutput, positions: boolean, jsonHeader?: string): Iterable<string> {
  if (jsonHeader !== undefined) {
    const prefix = '{\n  "matches": [';
    const suffix = "\n  ]\n}";
    yield jsonHeader.slice(0, -2) + "," + prefix.slice(1);
    for (let start = 0; start < matches.length;) {
      // Let the native serializer indent a batch at the final nesting level.
      // Limit temporary output on long matches as well as on dense fixtures.
      let end = start;
      let units = 0;
      do {
        const hit = matches[end++]!;
        units += hit.text.length + (hit.section?.length ?? 0) + (hit.id?.length ?? 0) + hit.columns.length * 16 + 256;
      } while (end < matches.length && units < 32 * 1024);
      const batch = JSON.stringify({ matches: matches.slice(start, end) }, null, 2);
      yield (start === 0 ? "" : ",") + batch.slice(prefix.length, -suffix.length);
      start = end;
    }
    yield (matches.length ? "\n  " : "") + "]\n}\n";
    return;
  }
  if (matches.length) {
    for (const match of matches) yield matchLine(match, positions);
    return;
  }
  yield `(no matches; scanned ${scope.summaries + scope.criteria} rows, ${scope.bodies} bodies, ${scope.archives} archives, ${scope.frames} note/evidence frames, ` +
    `${scope.archiveFrames} archive-file frames, skipped ${scope.archivesSkipped + scope.framesSkipped + (scope.archiveFileSkipped ? 1 : 0)}` +
    `${scope.archiveFilePartial ? "; partial archive search" : ""})\n`;
}

/** Materialized API callers still get the full stdout string. */
export function renderFindOutput(output: FindOutput, json: boolean, positions: boolean): string {
  return json ? jsonPayload(output, "pretty") : [...renderChunks(output, positions)].join("");
}
