import { ENGLISH_STATUS_BEGIN, LEGACY_LANG, LEXICON, MARKED_LANG, VOCABULARIES, type Vocabulary } from "./vocabulary.js";
const LEGACY_WORDS = VOCABULARIES[LEGACY_LANG];
const MARKED_WORDS = VOCABULARIES[MARKED_LANG];
/** The default status vocabulary (the zh starter's 状态口径): word → which table it lives in. */
export const STATUS_CLASSES: Readonly<Record<string, StatusClass>> = Object.fromEntries(LEGACY_WORDS.starterStatuses);

export type StatusClass = "open" | "closed";
export type StatusEntry = { readonly name: string; readonly kind: StatusClass };

export const STATUS_BEGIN = "<!-- issuemd:statuses:begin -->";
export const STATUS_END = "<!-- issuemd:statuses:end -->";

type StatusDefaults = { marker: string; open: string; fixed: string; merged: string; unclassified: string };
const legacy: StatusDefaults = { marker: STATUS_BEGIN, ...LEGACY_WORDS.statusDefaults };
const english: StatusDefaults = { marker: ENGLISH_STATUS_BEGIN, ...MARKED_WORDS.statusDefaults };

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

const starterEntries = (words: Vocabulary): StatusEntry[] => words.starterStatuses.map(([name, kind]) => ({ name, kind }));
export const DEFAULT_STATUSES = vocabulary(starterEntries(LEGACY_WORDS), legacy);
const ENGLISH_STATUSES = vocabulary(starterEntries(MARKED_WORDS), english);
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
const COMMON_WORDS = new Map<string, StatusClass>(
  (["closed", "open"] as const).flatMap((kind) => LEXICON.commonStatusWords[kind].map((name) => [name, kind] as const)),
);

/**
 * Round 11 §6 (D2): what a closed row's cell holds — acceptance criteria
 * after a fixed close, and on a misplaced open row (E112's reopen, #424);
 * any other closed status's cell is its closing reason. The one rule close's
 * skeleton, reopen's skeleton/restore/promotion and close's override note use.
 */
export function closedCellIsCriteria(statuses: Pick<StatusDeclaration, "defaults" | "classOf">, status: string): boolean {
  return status === statuses.defaults.fixed || statuses.classOf.get(status) === "open";
}

/** The class a common word suggests, or undefined (whole word, any letter case). */
export const commonWordClass = (name: string): StatusClass | undefined => COMMON_WORDS.get(name.toLowerCase());

/** The same declaration with `added` words appended (adopt keeps a ledger's own words, first-run spec §1). */
export function withAddedStatuses<S extends StatusDeclaration>(statuses: S, added: readonly StatusEntry[]): S {
  if (added.length === 0) return statuses;
  return { ...statuses, ...vocabulary([...statuses.entries, ...added], statuses.defaults) };
}

type SectionSpan = { line_start: number; line_end: number; title: string };

export const usesEnglishStarter = (status: Pick<StatusDeclaration, "defaults">) => status.defaults.marker === ENGLISH_STATUS_BEGIN;

export type StatusDeclaration = ReturnType<typeof vocabulary> & (
  | { state: "default"; diagnosticLine?: number; section?: SectionSpan }
  | { state: "malformed"; diagnosticLine?: number; problem: { line: number; message: string } }
  | { state: "declared"; section: SectionSpan; range: { begin: number; end: number; lastRow: number } }
);

export function statusRowLine({ name, kind }: StatusEntry): string {
  return `| ${name} | ${kind} |`;
}

export function statusBlockLines(entries: readonly StatusEntry[], vocabulary: Vocabulary): string[] {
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
  ownsMarker: (line: number) => boolean,
  hidden: (line: number) => boolean,
): StatusDeclaration {
  const [section, duplicate] = sections;
  if (!section) return { ...DEFAULT_STATUSES, state: "default" };

  const markers: number[] = [];
  let firstHidden: number | undefined;
  let firstOldBegin: number | undefined;
  for (let line = section.line_start + 1; line <= section.line_end; line++) {
    const text = lines[line - 1]!;
    if (!/^\s*<!--\s*issuemd:statuses\b/u.test(text)) continue;
    if (!ownsMarker(line)) { firstHidden ??= line; continue; }
    markers.push(line);
    if (profiles.has(text)) firstOldBegin ??= line;
  }
  const diagnosticLine = firstOldBegin ?? section.line_start;
  const malformed = (line: number, message: string, report = true): StatusDeclaration => ({
    ...DEFAULT_STATUSES, state: "malformed", problem: { line, message }, ...(report ? { diagnosticLine } : {}),
  });
  if (markers.length === 0) {
    if (firstHidden !== undefined) return malformed(firstHidden, "expected one visible, ordered status marker pair");
    return duplicate ? malformed(duplicate.line_start, `duplicate ## ${duplicate.title} section`)
      : { ...DEFAULT_STATUSES, state: "default", diagnosticLine, section };
  }
  const [begin, end] = markers;
  const profile = profiles.get(lines[begin! - 1]!);
  if (markers.length !== 2 || !profile || lines[end! - 1] !== STATUS_END) {
    return malformed(Math.min(begin!, firstHidden ?? begin!), "expected one visible, ordered status marker pair");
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
    const [status, kind] = (profile === ENGLISH_STATUSES ? MARKED_WORDS : LEGACY_WORDS).statusHeader;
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
  if (duplicate) return malformed(duplicate.line_start, `duplicate ## ${duplicate.title} section`, false);
  // A complete declaration without extensions has the exact built-in class map;
  // share it even when the author orders the display rows differently.
  const shared = entries.length === profile.entries.length ? profile.classOf : undefined;
  return { ...vocabulary(entries, profile.defaults, shared), state: "declared", section, range: { begin: begin!, end: end!, lastRow: last } };
}

export function malformedStatusMessage(statuses: StatusDeclaration): string | undefined {
  if (statuses.state !== "malformed") return undefined;
  const { line, message } = statuses.problem;
  return `the status declaration is invalid at L${line}: ${message}; restore a valid status table, then retry`;
}

/** Keep established errors for the built-in vocabulary. */
export function statusChoices(statuses: StatusDeclaration, kind: StatusClass | "names" = "names"): string {
  const { names } = statuses;
  const defaults = DEFAULT_STATUSES.names;
  return names.length === defaults.length && names.every((name, index) => name === defaults[index])
    ? "" : `; statuses: ${statuses[kind].join(" / ")}`;
}
