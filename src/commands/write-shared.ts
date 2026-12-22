/**
 * The input readers and argv helpers shared by more than one write-verb
 * family (body and criteria files, inline-text refusals, label arguments).
 * The pure text helpers the planners share live in write/text.ts.
 * Loaded on demand by cli.ts (round 68: one module per verb family).
 */
import { type RunContext, InputFlag, readInputBytes } from "../cli-preview.js";
import { shellQuote, shortenNote } from "../cli-text.js";
import { labelName, trimBlank } from "../ledger-edit.js";
import { err, CliResult } from "../cli-result.js";
import { normaliseBody, normaliseBodyInput } from "../write/text.js";
import { inputText, invalidInputText } from "../input-text.js";
import { parsePlanToken } from "../body-manifest.js";

export function readBodyFile(context: RunContext, spec: string, verb: "body" | "narrow", flag: InputFlag = "body-file") {
  const bytes = readInputBytes(context, flag, spec, verb);
  if (!Buffer.isBuffer(bytes)) return bytes;
  // The message names the option the caller used (#396).
  if (verb === "body") return normaliseBodyInput(bytes, verb);
  const text = inputText(bytes);
  return text === undefined ? err(`issuemd ${verb}: ${invalidInputText(`--${flag}`)}\n`, 2) : normaliseBody(text, verb, `--${flag}`);
}

export function readCriteriaFile(context: RunContext, spec: string, verb: string): { lines: string[] } | CliResult {
  const bytes = readInputBytes(context, "criteria-file", spec, verb);
  if (!Buffer.isBuffer(bytes)) return bytes;
  let raw = inputText(bytes);
  if (raw === undefined) return err(`issuemd ${verb}: ${invalidInputText("--criteria-file")}\n`, 2);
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

/** The plan-token verbs refuse `--if-unchanged`: their token already binds what it would (dogfood #218). */
export const ifUnchangedNotHere = (verb: string, binds: string) =>
  err(`${verb}: --if-unchanged does not apply here; the --if-plan token from --dry-run ${binds}\n`, 2);

/** A manifest verb's input, or the refusal of a `--if-plan` that is not a preview token. */
export const manifestInput = (verb: string, plan: string | undefined, manifest: string): { manifest: string } | CliResult => plan != null && !parsePlanToken(plan)
  ? err(`${verb}: --if-plan expects a token from the preview (v2:DATE:HASH, or v1:HASH)\n`, 2)
  : { manifest };

export const labelArgument = (raw: string) => labelName(raw.trim().replace(/^\*+|\*+$/g, "").trim());
