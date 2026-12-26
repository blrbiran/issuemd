/**
 * The one pass over the command line. Node's tokenizer runs without its strict
 * mode, so every token is in hand when a rule is checked: what is wrong with
 * the arguments, and what to say about it, is decided here from the same
 * tokens the values come from.
 */
import { parseArgs } from "node:util";
import { shellWord } from "./cli-preview.js";
import { COMMANDS } from "./cli-help.js";
import { isFindPattern, nearestMatch, OPTIONS, type Values } from "./cli-shared.js";
import { ledgerArgument, pathArgument, shellQuote } from "./cli-text.js";

const parse = (args: string[]) => parseArgs({ args, options: OPTIONS, allowPositionals: true, strict: false, tokens: true });
type Token = ReturnType<typeof parse>["tokens"][number];

/** Node hands `--` to an option that lacks its value; here it always ends the options. */
function tokenize(args: string[]): ReturnType<typeof parse> {
  const read = parse(args);
  const taken = read.tokens.find((token) => token.kind === "option" && token.value === "--" && !token.inlineValue);
  if (!taken) return read;
  const end = taken.index + 1;
  const head = parse(args.slice(0, end));
  const rest = args.slice(end + 1);
  return {
    values: head.values, positionals: [...head.positionals, ...rest],
    tokens: [...head.tokens, { kind: "option-terminator", index: end }, ...rest.map((value, at) => ({ kind: "positional" as const, index: end + 1 + at, value }))],
  };
}
type Option = Extract<Token, { kind: "option" }>;
type Command = keyof typeof COMMANDS;

/** `list` reads these repeated as one comma list (#200): `--status a --status b` is the union. */
const LIST_UNIONS = ["status", "priority"] as const;

export type CommandLine = {
  values: Values;
  positionals: string[];
  options: readonly Option[];
  /** Why the arguments cannot be used, as the whole stderr text; `repeated` when each one alone could. */
  problem?: { message: string; repeated?: true };
};

export function parseCommandLine(argv: string[]): CommandLine {
  const { values: raw, positionals, tokens } = tokenize(argv);
  const options = tokens.filter((token): token is Option => token.kind === "option");
  const values = raw as Values;
  const message = optionProblem(argv, tokens, options, positionals);
  if (message !== undefined) return { values, positionals, options, problem: { message } };
  if (positionals[0] === "list") {
    for (const name of LIST_UNIONS) {
      const given = options.filter((option) => option.name === name);
      if (given.length > 1) values[name] = given.map(({ value }) => value).join(",");
    }
  }
  const repeated = repeatedOption(options, positionals[0]);
  return { values, positionals, options, ...(repeated ? { problem: { message: repeated, repeated: true } } : {}) };
}

const where = (command: string | undefined) => command == null ? "issuemd" : `issuemd ${command}`;
const spec = (name: string): { type: string; multiple?: boolean } | undefined =>
  Object.hasOwn(OPTIONS, name) ? OPTIONS[name as keyof typeof OPTIONS] : undefined;
/** An unattached word that is an option, so the option before it has no value. `-1` and `-x text` are values. */
const readsAsOption = (word: string) => word.startsWith("--") || word === "-h";

/** The first option that cannot be used as written. */
function optionProblem(argv: string[], tokens: readonly Token[], options: readonly Option[], positionals: readonly string[]): string | undefined {
  for (const option of options) {
    const known = spec(option.name);
    if (!known) return unknownOption(argv, tokens, options, option, positionals);
    if (known.type === "boolean") {
      if (option.value !== undefined) return `${where(positionals[0])}: ${option.rawName} takes no value\n`;
      continue;
    }
    if (option.value !== undefined && (option.inlineValue || !readsAsOption(option.value))) continue;
    const command = positionals[0];
    if (command != null && Object.hasOwn(COMMANDS, command) && !(COMMANDS[command as Command].options as readonly string[]).includes(option.name)) {
      return unsupportedOption(argv, tokens, options, command as Command, [option.name]);
    }
    const next = option.value === undefined ? ""
      : `; '${option.value}' after it reads as an option. To use it as the value, write ${option.rawName}=${shellQuote(option.value)}`;
    return `${where(command)}: ${option.rawName} needs a value${next}\n`;
  }
  return undefined;
}

/** #403: a single-value option given twice must not silently keep the last value. The same value twice is harmless. */
function repeatedOption(options: readonly Option[], command: string | undefined): string | undefined {
  const seen = new Map<string, string>();
  for (const { name, value } of options) {
    const known = spec(name)!;
    if (known.multiple || (command === "list" && (LIST_UNIONS as readonly string[]).includes(name))) continue;
    const before = seen.get(name);
    if (before === undefined) seen.set(name, value ?? "");
    else if (known.type === "boolean") return `${where(command)}: --${name} is given more than once; pass it once\n`;
    else if (before !== value) return `${where(command)}: --${name} is given more than once with different values ('${before}', '${value}'); pass it once\n`;
  }
  return undefined;
}

/** `find` takes a pattern: a word that starts with '-' may be one, not a misspelled option. */
function findPatternHint(argv: string[], tokens: readonly Token[], options: readonly Option[], bad: readonly Option[], reported: string, allowed: readonly string[]) {
  const words = tokens.filter((token) => token.kind === "positional");
  if (words.length !== 2 || words[0]!.value !== "find" || !words[1]!.value || tokens.some((token) => token.kind === "option-terminator")) return;
  const [verb, file] = words;
  const indices = [...new Set(bad.map(({ index }) => index))];
  if (options.some(({ index, name }) => !indices.includes(index) && !allowed.includes(name))) return;
  const rest = argv.filter((_, index) => index !== verb!.index && index !== file!.index && !indices.includes(index));
  const prefix = ["issuemd", "find", ...rest.map(shellWord), (file!.value === "-" ? "-" : pathArgument(file!.value)), "--"].join(" ");
  if (indices.length > 1) {
    return `issuemd: Unknown option '${reported}'.\n` +
      `To search for a pattern starting with '-', put it after FILE and '--': ${prefix} 'PATTERN'\n` +
      "Try 'issuemd --help'.\n";
  }
  if (indices.length !== 1 || bad.some(({ value, inlineValue }) => value !== undefined && !inlineValue)) return;
  const pattern = argv[indices[0]!];
  if (!isFindPattern(pattern)) return;
  return `issuemd: Unknown option '${pattern}'.\n` +
    "To search for a pattern starting with '-', put it after FILE and '--':\n" +
    `  ${prefix} ${shellQuote(pattern)}\n` +
    `If '${pattern}' was meant as an option, run 'issuemd find --help'.\n` +
    "Try 'issuemd --help'.\n";
}

/** Options issuemd has, but not for this command. */
export function unsupportedOptions(argv: string[], command: Command, names: readonly string[]): string {
  const { tokens } = tokenize(argv);
  return unsupportedOption(argv, tokens, tokens.filter((token): token is Option => token.kind === "option"), command, names);
}

function unsupportedOption(argv: string[], tokens: readonly Token[], options: readonly Option[], command: Command, names: readonly string[]): string {
  const allowed: readonly string[] = COMMANDS[command].options;
  if (command === "find" && names.length === 1) {
    const bad = options.filter(({ name }) => !allowed.includes(name));
    const pattern = bad.length === 1 ? findPatternHint(argv, tokens, options, bad, bad[0]!.rawName, allowed) : undefined;
    if (pattern) return pattern;
  }
  return `issuemd ${command}: ${names.map((name) => `--${name}`).join(", ")} ${names.length > 1 ? "are" : "is"} ` +
    `not supported by '${command}'\nusage: ${COMMANDS[command].usage}\n`;
}

const INLINE_BODY = new Set(["body", "body-text", "text", "content"]);

/** An option issuemd does not have. */
function unknownOption(argv: string[], tokens: readonly Token[], options: readonly Option[], first: Option, positionals: readonly string[]): string {
  const [command, file, id] = positionals;
  // The input hint for the verbs that take a body from a file only (#197, #226).
  if ((command === "body" || command === "new") && first.rawName.startsWith("--") && INLINE_BODY.has(first.name)) {
    return `issuemd ${command}: there is no ${first.rawName} option; body text comes from a file or stdin with --body-file PATH|-, e.g.\n` +
      `  printf '%s\\n' 'text' | issuemd ${command} ${ledgerArgument(file ?? "-")} ${command === "body" ? `${id ?? "ID"} --append` : "--title T"} --body-file -\n`;
  }
  const generic = `issuemd: Unknown option '${first.rawName}'. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- "${first.rawName}"\nTry 'issuemd --help'.\n`;
  if (command == null || !Object.hasOwn(COMMANDS, command)) return generic;
  const allowed: readonly string[] = COMMANDS[command as Command].options;
  const bad = options.filter(({ name }) => !spec(name));
  let fallback: string | undefined;
  if (command === "find") {
    const pattern = findPatternHint(argv, tokens, options, bad, first.rawName, allowed);
    if (pattern) return pattern;
    if (positionals.length >= 3) fallback = `issuemd find: Unknown option '${first.rawName}'. Try 'issuemd find --help'.\n`;
  }
  // A single dash or a space means text was read as options (a title that
  // starts with '-'): there "put it after '--'" is the fix.
  if (!first.rawName.startsWith("--") || /\s/u.test(first.rawName)) return fallback ?? generic;
  const problem = `issuemd ${command}: Unknown option '${first.rawName}'.`;
  const match = bad.length === 1 ? nearestMatch(first.name, allowed) : undefined;
  if (!match) return fallback ?? `${problem} Try 'issuemd ${command} --help'.\nusage: ${COMMANDS[command as Command].usage}\n`;
  const valueHint = first.inlineValue && spec(match)?.type === "boolean" ? " It takes no value." : "";
  return `${problem} did you mean '--${match}'?${valueHint} Try 'issuemd ${command} --help'.\n`;
}
