/**
 * The `--json` documents of the read commands, as `query()` returns them
 * (round 74, spec §4.1). These types describe the CLI's output; they are not a
 * second contract. Only the documented fields are spelled out, and every
 * object passes other fields through (`[key: string]: unknown`).
 * tests/api-types-contract.test.ts checks each required key and its type
 * against the real output of the five commands.
 */

/** One diagnostic in `diagnostics.errors` / `diagnostics.warnings`. */
export interface DiagnosticJson {
  /** `E…` for errors, `W…` for warnings. */
  code: string;
  line: number;
  message: string;
  id?: string;
  expected?: string;
  actual?: string;
  [key: string]: unknown;
}

/** A warning and its policy under strict validation. */
export interface WarningJson extends DiagnosticJson {
  advisory: boolean;
  /** The archive or export file that is missing or cannot be verified. */
  file?: string;
  /** Every issue one shared cause affects; such a diagnostic has no `id`. */
  ids?: string[];
}

/** Every diagnostic of the ledger: the read commands print warnings too in JSON. */
export interface DiagnosticsJson {
  errors: DiagnosticJson[];
  warnings: WarningJson[];
}

/** Rows and issues per table, status and priority. */
export interface CountsData {
  open: number;
  /** Closed issues, including rows `expunge` moved into the archive file. */
  closed: number;
  /** How many of `closed` have a row that could not be read (missing or damaged archive file); they are in no bucket below. */
  closedUnreadable?: number;
  byStatus: Record<string, number>;
  byPriority: { open: Record<string, number>; closed: Record<string, number> };
  [key: string]: unknown;
}

/** A table row that only cites ids (W225); the ids are spelled as in the table. */
export interface CitedRowJson {
  line: number;
  reason: string;
  ids: string[];
}

/** One `list` entry: a table row (`--all` adds its `table`). */
export interface ListedIssueJson {
  /** The id cell as written: `7`, `20, 24, 29`, `7–20`. */
  id: string;
  ids: string[];
  /** How many issues the row stands for. */
  count: number;
  status: string;
  priority: string;
  summary: string;
  /** Closed rows: the criteria cell. */
  criteria?: string;
  table?: "open" | "closed";
  /** Set when the row itself is in this archive file. */
  archiveFile?: string;
  [key: string]: unknown;
}

/** `issuemd list FILE --json` (exit 1 with an empty `issues` when nothing matches). */
export interface ListJson {
  file: string;
  /** The ledger's 16-hex content snapshot. */
  snapshot: string;
  table: "open" | "closed" | "all";
  rowCount: number;
  issueCount: number;
  issues: ListedIssueJson[];
  unreadableRows?: { line: number; reason: string; ids?: string[] }[];
  citedRows?: CitedRowJson[];
  diagnostics: DiagnosticsJson;
  [key: string]: unknown;
}

/** A close note of the issue (`id` names its owner). */
export interface CloseNoteJson {
  id: string;
  key: string;
  date: string;
  text: string;
  /** Physical inline note or legacy appendix pointer. */
  line?: number;
  /** Physical closed row carrying the record pointer, when `line` is absent. */
  recordPointerLine?: number;
  archived: boolean;
  [key: string]: unknown;
}

/** `issuemd show FILE ID --json`. */
export interface ShowJson {
  id: string;
  table: "open" | "closed";
  status: string;
  priority: string;
  summary: string;
  /** Set when the row itself is in this archive file; `line` and `end` are then lines there. */
  archiveFile?: string;
  /** The table row's line, and its last line. */
  line: number;
  end: number;
  criteria?: string;
  criteriaSource?: "table" | "body";
  criteriaItems?: string[];
  /**
   * The body block shown for this id; `id` names the issue it belongs to.
   * `line`/`end` are ledger lines; a body read from the archive file has none
   * (`source: "archive-file"`, with its frame's place instead).
   */
  body?: { line?: number; end?: number; text: string; content: string; id: string; [key: string]: unknown };
  labels?: Record<string, string>;
  labelBlocks?: Record<string, string[]>;
  closeNotes: CloseNoteJson[];
  closeNotesComplete: boolean;
  snapshot: string;
  diagnostics: DiagnosticsJson;
  [key: string]: unknown;
}

/** `issuemd counts FILE --json`. */
export interface CountsJson {
  file: string;
  snapshot: string;
  counts: CountsData;
  citedRows?: CitedRowJson[];
  diagnostics: DiagnosticsJson;
  [key: string]: unknown;
}

/** `issuemd check FILE --json` (exit 3 when `ok` is false; still a complete report). */
export interface CheckJson {
  file: string;
  /** False when there is an error, or a strict warning under `--strict`. */
  ok: boolean;
  counts: CountsData;
  limits: { bodyBytes: number; bodyLines: number; source: string; [key: string]: unknown };
  size: { bytes: number; lines: number; bodyLines: number; [key: string]: unknown };
  snapshot: string;
  compaction: { keepLatest: number; candidates: unknown[]; bytes: number; [key: string]: unknown };
  /** The result under strict validation regardless of the caller's flags. Only warnings appear in failures. */
  strict: { ok: boolean; failures: { code: string; line: number; id?: string; file?: string; ids?: string[] }[] };
  diagnostics: DiagnosticsJson;
  [key: string]: unknown;
}

/** One `find` hit. */
export interface FindMatchJson {
  /** null only for a moved section in the archive file, which belongs to no issue. */
  id: string | null;
  /** `expunged`: a retired id whose row issuemd does not hold. */
  table?: "open" | "closed" | "expunged";
  line: number;
  where: string;
  text: string;
  /** Where the first match starts on `line`, and every match. */
  column: number;
  columns: number[];
  /** Archive-file hits: the file that holds `line`. */
  file?: string;
  [key: string]: unknown;
}

/** `issuemd find FILE PATTERN --json`. */
export interface FindJson {
  file: string;
  snapshot: string;
  diagnostics: DiagnosticsJson;
  /** What was searched; `complete` is false when something could not be read. */
  scope: { complete: boolean; [key: string]: unknown };
  matches: FindMatchJson[];
  [key: string]: unknown;
}

/** The document each query command returns. */
export interface QueryData {
  list: ListJson;
  show: ShowJson;
  counts: CountsJson;
  check: CheckJson;
  find: FindJson;
}

/** What a read command prints on stdout instead of its document when it fails. */
export interface FailureJson {
  ok: false;
  code: number;
  command: string;
  /** The error text (stderr, without the final newline). */
  error: string;
  [key: string]: unknown;
}
