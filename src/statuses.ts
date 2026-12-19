import { ENGLISH_STATUS_BEGIN, VOCABULARIES, ZH_VOCABULARY, type Vocabulary } from "./vocabulary.js";
/** The default status vocabulary (状态口径): word → which table it lives in. */
export const STATUS_CLASSES = {
  未决: "open",
  部分解决: "open",
  观察: "open",
  已修: "closed",
  延后: "closed",
  决定不改: "closed",
  不是缺陷: "closed",
  范围外: "closed",
  撤回: "closed",
  并入: "closed",
  未分类: "closed",
} as const satisfies Record<string, StatusClass>;

export type StatusClass = "open" | "closed";
export type StatusEntry = { readonly name: string; readonly kind: StatusClass };

export const STATUS_BEGIN = "<!-- issuemd:statuses:begin -->";
export const STATUS_END = "<!-- issuemd:statuses:end -->";

type StatusDefaults = { marker: string; open: string; fixed: string; merged: string; unclassified: string };
const legacy: StatusDefaults = { marker: STATUS_BEGIN, open: "未决", fixed: "已修", merged: "并入", unclassified: "未分类" };
const english: StatusDefaults = { marker: ENGLISH_STATUS_BEGIN, open: "Open", fixed: "Fixed", merged: "Merged", unclassified: "Unclassified" };

function vocabulary(entries: readonly StatusEntry[], defaults: StatusDefaults, shared?: ReadonlyMap<string, StatusClass>) {
  return {
    entries, defaults,
    classOf: shared ?? new Map(entries.map(({ name, kind }) => [name, kind])),
    names: entries.map(({ name }) => name),
    maxNameLength: entries.reduce((max, { name }) => Math.max(max, name.length), 0),
    open: entries.filter(({ kind }) => kind === "open").map(({ name }) => name),
    closed: entries.filter(({ kind }) => kind === "closed").map(({ name }) => name),
  };
}

export const DEFAULT_STATUSES = vocabulary(Object.entries(STATUS_CLASSES).map(([name, kind]) => ({ name, kind })), legacy);
const ENGLISH_STATUSES = vocabulary([
  ...[english.open, "Partially Resolved", "Watching"].map((name) => ({ name, kind: "open" as const })),
  ...[english.fixed, "Deferred", "Won't Fix", "Not a Bug", "Out of Scope", "Withdrawn", english.merged, english.unclassified]
    .map((name) => ({ name, kind: "closed" as const })),
], english);
const profiles = new Map([DEFAULT_STATUSES, ENGLISH_STATUSES].map((profile) => [profile.defaults.marker, profile]));

/** The starter status vocabulary of a language. */
export const starterStatuses = (lang: "zh" | "en") => (lang === "en" ? ENGLISH_STATUSES : DEFAULT_STATUSES);

/**
 * The starter vocabulary in the output language when nothing is declared
 * (round 10: adopt writes English unless the input reads as Chinese).
 */
export function withStarter<S extends StatusDeclaration>(statuses: S, lang: "zh" | "en"): S {
  if (statuses.state === "declared" || lang === "zh") return statuses;
  return { ...statuses, ...ENGLISH_STATUSES };
}

/**
 * A starter vocabulary's word (either profile, any letter case) with its own
 * spelling and class: adopt reads `fixed` in a Chinese ledger as `Fixed`, closed.
 */
export function starterWord(name: string): StatusEntry | undefined {
  const folded = name.toLowerCase();
  for (const profile of profiles.values()) {
    const entry = profile.entries.find((candidate) => candidate.name.toLowerCase() === folded);
    if (entry) return entry;
  }
  return undefined;
}

/**
 * Common status words outside both starter vocabularies, by class (first-run
 * spec 2 §3). adopt uses them only to guess the class of a word a ledger
 * already uses; the ledger keeps its own spelling. Whole words, any case:
 * `未完成` is not `完成`. Every entry is a permanent guess, so the list stays short.
 */
const COMMON_WORDS = new Map<string, StatusClass>([
  ...["已完成", "完成", "已解决", "已关闭", "关闭", "已取消", "取消", "作废", "不修", "重复",
    "done", "closed", "resolved", "completed", "complete", "cancelled", "canceled", "duplicate", "wontfix", "invalid", "rejected"]
    .map((name) => [name, "closed"] as const),
  ...["进行中", "处理中", "开发中", "待处理", "待办", "新建", "待验证",
    "todo", "doing", "pending", "blocked", "new", "in progress", "wip"]
    .map((name) => [name, "open"] as const),
]);

/** The class a common word suggests, or undefined (whole word, any letter case). */
export const commonWordClass = (name: string): StatusClass | undefined => COMMON_WORDS.get(name.toLowerCase());

/** The same declaration with `added` words appended (adopt keeps a ledger's own words, first-run spec §1). */
export function withAddedStatuses<S extends StatusDeclaration>(statuses: S, added: readonly StatusEntry[]): S {
  if (added.length === 0) return statuses;
  return { ...statuses, ...vocabulary([...statuses.entries, ...added], statuses.defaults) };
}

type SectionSpan = { line_start: number; line_end: number };

export const usesEnglishStarter = (status: Pick<StatusDeclaration, "defaults">) => status.defaults.marker === ENGLISH_STATUS_BEGIN;

export type StatusDeclaration = ReturnType<typeof vocabulary> & (
  | { state: "default"; diagnosticLine?: number; section?: SectionSpan }
  | { state: "malformed"; diagnosticLine?: number; problem: { line: number; message: string } }
  | { state: "declared"; section: SectionSpan; range: { begin: number; end: number; lastRow: number } }
);

export function statusRowLine({ name, kind }: StatusEntry): string {
  return `| ${name} | ${kind} |`;
}

export function statusBlockLines(entries = DEFAULT_STATUSES.entries, vocabulary: Vocabulary = ZH_VOCABULARY): string[] {
  return [`| ${vocabulary.statusHeader.join(" | ")} |`, "|---|---|", ...entries.map(statusRowLine)];
}

/** Commas delimit list filters. Status names must survive as literal cell text. */
export function validStatusName(name: string): boolean {
  return name !== "" && name === name.trim() && !/[,|\\`*_~<>\[\]&#\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(name);
}

/** Read one complete declaration using the ledger's already-split pipe block. */
export function readStatusDeclaration(
  lines: readonly string[],
  sections: readonly SectionSpan[],
  blocks: readonly { line: number; rows: string[][] }[],
  visible: ReadonlySet<number>,
  hidden: (line: number) => boolean,
): StatusDeclaration {
  const [section, duplicate] = sections;
  if (!section) return { ...DEFAULT_STATUSES, state: "default" };

  const markers: number[] = [];
  let firstOldBegin: number | undefined;
  for (let line = section.line_start + 1; line <= section.line_end; line++) {
    const text = lines[line - 1]!;
    if (!/^\s*<!--\s*issuemd:statuses\b/u.test(text)) continue;
    markers.push(line);
    if (profiles.has(text) && visible.has(line)) firstOldBegin ??= line;
  }
  const diagnosticLine = firstOldBegin ?? section.line_start;
  const malformed = (line: number, message: string, report = true): StatusDeclaration => ({
    ...DEFAULT_STATUSES, state: "malformed", problem: { line, message }, ...(report ? { diagnosticLine } : {}),
  });
  if (markers.length === 0) return duplicate
    ? malformed(duplicate.line_start, "duplicate ## 状态口径 section")
    : { ...DEFAULT_STATUSES, state: "default", diagnosticLine, section };
  const [begin, end] = markers;
  const profile = profiles.get(lines[begin! - 1]!);
  if (markers.length !== 2 || !profile || lines[end! - 1] !== STATUS_END ||
      markers.some((line) => !visible.has(line) || hidden(line))) {
    return malformed(begin!, "expected one visible, ordered status marker pair");
  }

  let first = begin! + 1;
  let last = end! - 1;
  while (first <= last && /^[ \t]*$/.test(lines[first - 1]!)) first++;
  while (last >= first && /^[ \t]*$/.test(lines[last - 1]!)) last--;
  const block = blocks.find(({ line }) => line === first);
  if (!block || first + block.rows.length - 1 !== last || block.rows.some((_, index) => hidden(first + index))) {
    return malformed(first, "expected one visible status table and no other content between the markers");
  }
  const [columns, separator, ...rows] = block.rows;
  // Either language's header (round 10 review B1): it is generated structure.
  if (columns?.length !== 2 || !Object.values(VOCABULARIES).some(({ statusHeader }) => columns.every((cell, index) => cell === statusHeader[index]))) {
    const [status, kind] = (profile === ENGLISH_STATUSES ? VOCABULARIES.en : ZH_VOCABULARY).statusHeader;
    return malformed(first, `expected status table columns ${status} and ${kind}`);
  }
  if (separator?.length !== 2 || !separator.every((cell) => /^:?-+:?$/.test(cell))) {
    return malformed(first + 1, "expected a two-column status table separator");
  }

  const names = new Set<string>();
  const entries: StatusEntry[] = [];
  for (const [index, cells] of rows.entries()) {
    const line = first + index + 2;
    if (cells.length !== 2) return malformed(line, "expected two cells in the status row");
    const [name, kind] = cells as [string, string];
    if (!validStatusName(name) || /(?!\t)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(lines[line - 1]!)) return malformed(line, "expected a plain status name without commas, markup or control characters");
    if (kind !== "open" && kind !== "closed") return malformed(line, `status ${JSON.stringify(name)} needs the class open or closed`);
    if (names.has(name)) return malformed(line, `duplicate status ${JSON.stringify(name)}`);
    const builtIn = profile.classOf.get(name);
    if (builtIn && builtIn !== kind) return malformed(line, `built-in status ${JSON.stringify(name)} must stay ${builtIn}`);
    names.add(name);
    entries.push({ name, kind });
  }
  const missing = profile.names.filter((name) => !names.has(name));
  if (missing.length) return malformed(first, `missing built-in statuses: ${missing.join(" / ")}`);
  if (duplicate) return malformed(duplicate.line_start, "duplicate ## 状态口径 section", false);
  // A complete declaration without extensions has the exact built-in class map;
  // share it even when the author orders the display rows differently.
  const shared = entries.length === profile.entries.length ? profile.classOf : undefined;
  return { ...vocabulary(entries, profile.defaults, shared), state: "declared", section, range: { begin: begin!, end: end!, lastRow: last } };
}

export function malformedStatusMessage(statuses: StatusDeclaration): string | undefined {
  if (statuses.state !== "malformed") return undefined;
  const { line, message } = statuses.problem;
  return `the 状态口径 declaration is invalid at L${line}: ${message}; restore a valid status table, then retry`;
}

/** Keep established errors for the built-in vocabulary. */
export function statusChoices(statuses: StatusDeclaration, kind: StatusClass | "names" = "names"): string {
  const { names } = statuses;
  const defaults = DEFAULT_STATUSES.names;
  return names.length === defaults.length && names.every((name, index) => name === defaults[index])
    ? "" : `; statuses: ${statuses[kind].join(" / ")}`;
}
