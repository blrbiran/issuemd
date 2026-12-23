import { parseArgs } from "node:util";
import { COMMANDS } from "./cli-help.js";
import { isFindPattern, nearestMatch, OPTIONS } from "./cli-shared.js";
import { shellWord } from "./cli-preview.js";
import { pathArgument, shellQuote } from "./cli-text.js";

const tokensFor = (args: string[]) => parseArgs({ args, options: OPTIONS, allowPositionals: true, strict: false, tokens: true }).tokens;
type Token = ReturnType<typeof tokensFor>[number];
type Option = Extract<Token, { kind: "option" }>;
const isOption = (token: Token): token is Option => token.kind === "option";

/** Distinguish a literal pattern from a misspelled option using parsed operands. */
function findPatternHint(argv: string[], tokens: readonly Token[], bad: readonly Option[], reported: string, allowed: readonly string[]) {
  const words = tokens.filter((token) => token.kind === "positional");
  if (words.length !== 2 || words[0]!.value !== "find" || !words[1]!.value || tokens.some((token) => token.kind === "option-terminator")) return;
  const [verb, file] = words;
  const indices = [...new Set(bad.map(({ index }) => index))];
  const retained = tokens.filter(isOption).filter(({ index }) => !indices.includes(index));
  if (retained.some(({ name }) => !allowed.includes(name))) return;
  const options = argv.filter((_, index) => index !== verb!.index && index !== file!.index && !indices.includes(index));
  const prefix = ["issuemd", "find", ...options.map(shellWord), (file!.value === "-" ? "-" : pathArgument(file!.value)), "--"].join(" ");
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

type Command = keyof typeof COMMANDS;

export function unsupportedOptionAdvice(argv: string[], command: Command, names: readonly string[], parsed?: readonly Token[]): string {
  const allowed: readonly string[] = COMMANDS[command].options;
  if (command === "find" && names.length === 1) {
    const tokens = parsed ?? tokensFor(argv);
    const bad = tokens.filter(isOption).filter(({ name }) => !allowed.includes(name));
    const pattern = bad.length === 1 ? findPatternHint(argv, tokens, bad, bad[0]!.rawName, allowed) : undefined;
    if (pattern) return pattern;
  }
  return `issuemd ${command}: ${names.map((name) => `--${name}`).join(", ")} ${names.length > 1 ? "are" : "is"} ` +
    `not supported by '${command}'\nusage: ${COMMANDS[command].usage}\n`;
}

export function parseErrorAdvice(argv: string[], rawArgv: string[], error: Error): string | undefined {
  const code = (error as NodeJS.ErrnoException).code;
  const missing = code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE" ? /^Option '([^\s']+) <value>' argument missing$/u.exec(error.message)?.[1] : undefined;
  if (code !== "ERR_PARSE_ARGS_UNKNOWN_OPTION" && !missing) return;
  // Filter merging precedes strict parsing. If it consumed a raw delimiter,
  // normalized tokens beyond that delimiter cannot justify option advice.
  const boundary = rawArgv.indexOf("--");
  if (boundary >= 0) {
    const normalized = argv.indexOf("--");
    if (normalized < 0 || rawArgv.slice(boundary).some((word, at) => argv[normalized + at] !== word)) return;
  }
  const tokens = tokensFor(argv);
  const word = tokens.find((token) => token.kind === "positional")?.value;
  if (word == null || !Object.hasOwn(COMMANDS, word)) return;
  const command = word as Command;
  const allowed: readonly string[] = COMMANDS[command].options;
  const options = tokens.filter(isOption);
  if (missing) {
    const option = options.find(({ rawName, value }) => rawName === missing && value === undefined);
    if (option && !allowed.includes(option.name)) return unsupportedOptionAdvice(argv, command, [option.name], tokens);
    return;
  }
  const bad = options.filter(({ name }) => !Object.hasOwn(OPTIONS, name));
  let findFallback: string | undefined;
  if (command === "find") {
    const reported = /Unknown option '(.+?)'/.exec(error.message)?.[1];
    if (reported) {
      const pattern = findPatternHint(argv, tokens, bad, reported, allowed);
      if (pattern) return pattern;
      if (tokens.filter((token) => token.kind === "positional").length >= 3) {
        findFallback = `issuemd find: Unknown option '${reported}'. Try 'issuemd find --help'.\n`;
      }
    }
  }
  const [option] = bad;
  // A single dash or a space means text was read as options (a title that
  // starts with '-'): there the parser's own "put it after '--'" is the fix.
  if (!option?.rawName.startsWith("--") || /\s/u.test(option.rawName)) return findFallback;
  const problem = `issuemd ${command}: Unknown option '${option.rawName}'.`;
  const match = bad.length === 1 ? nearestMatch(option.name, allowed) : undefined;
  if (!match) return findFallback ?? `${problem} Try 'issuemd ${command} --help'.\nusage: ${COMMANDS[command].usage}\n`;
  const valueHint = option.inlineValue && OPTIONS[match as keyof typeof OPTIONS]?.type === "boolean" ? " It takes no value." : "";
  return `${problem} did you mean '--${match}'?${valueHint} Try 'issuemd ${command} --help'.\n`;
}
