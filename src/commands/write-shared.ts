/**
 * The input readers and argv helpers shared by more than one write-verb
 * family (body and criteria files, inline-text refusals, label arguments).
 * The pure text helpers the planners share live in write/text.ts.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 *
 * @internal
 */
import { type RunContext, InputFlag, readInputBytes } from "../cli-preview.js";
import { trimBlank } from "../cli-shared.js";
import { shellQuote, shortenNote } from "../cli-text.js";
import { labelName } from "../ledger-edit.js";
import { err, CliResult } from "../cli-result.js";
import { normaliseBody } from "../write/text.js";

export function readBodyFile(context: RunContext, spec: string, verb = "new", flag: InputFlag = "body-file"): { lines: string[] } | CliResult {
  const bytes = readInputBytes(context, flag, spec, verb);
  return Buffer.isBuffer(bytes) ? normaliseBody(bytes.toString("utf8"), verb) : bytes;
}

export function readCriteriaFile(context: RunContext, spec: string, verb: string): { lines: string[] } | CliResult {
  const bytes = readInputBytes(context, "criteria-file", spec, verb);
  if (!Buffer.isBuffer(bytes)) return bytes;
  let raw = bytes.toString("utf8");
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  if (/\r(?!\n)/.test(raw)) return err(`issuemd ${verb}: --criteria-file contains a bare CR\n`, 2);
  if (Buffer.byteLength(raw) > 64 * 1024) return err(`issuemd ${verb}: --criteria-file exceeds 64 KiB\n`, 2);
  const lines = trimBlank(raw.replaceAll("\r\n", "\n").split("\n"));
  if (lines.length === 0) return err(`issuemd ${verb}: --criteria-file is empty; write at least one criterion\n`, 2);
  if (lines.length > 300) return err(`issuemd ${verb}: --criteria-file exceeds 300 lines\n`, 2);
  return { lines };
}

export function extraArguments(verb: "body" | "new", extra: string[]): CliResult {
  const shown = extra.slice(0, 3).map((word) => shellQuote(shortenNote(word, 40))).join(" ") + (extra.length > 3 ? " …" : "");
  return err(`issuemd ${verb}: unexpected argument(s) ${shown}; ${verb} takes no inline text. ` +
    "Pass the text with --body-file PATH, or --body-file - to read stdin\n", 2);
}

export const labelArgument = (raw: string) => labelName(raw.trim().replace(/^\*+|\*+$/g, "").trim());
