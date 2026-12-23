/**
 * One registry of what each diagnostic means (2026-12-18, owner decision
 * Q2′; spec docs/superpowers/specs/2026-12-18-write-gate-integrity-design.md).
 * `--strict`, the write gate and the text of a write all read it:
 *
 * - `error`: the file cannot be read as a ledger. Fails `--strict` (always
 *   exit 3); a write that adds one is refused.
 * - `integrity`: managed structure is broken (a merge row without a target,
 *   an unclosed comment or fence, a duplicate 附录, a pointer or close note
 *   that misleads the next read or write). Fails `--strict`; a write that adds
 *   one is refused.
 * - `content`: the issue text is not finished or not well formed (criteria
 *   missing or mis-split, a duplicate title the caller allowed, stray 附录
 *   text). Fails `--strict`; a write may add it, and says so in text mode.
 * - `advisory`: informational; never fails `--strict`.
 * - `write-only`: reported by a write about its own change; `check` never
 *   reports it.
 */
import type { Diagnostic } from "./ledger.js";

export type DiagnosticClass = "error" | "integrity" | "content" | "advisory" | "write-only";

const WARNINGS: Readonly<Record<string, DiagnosticClass>> = {
  W201: "advisory", W202: "advisory", W203: "advisory", W205: "integrity", W206: "content",
  W210: "integrity", W211: "write-only", W212: "content", W220: "content", W221: "content", W225: "content",
  W240: "content", W250: "advisory", W251: "integrity", W252: "integrity", W253: "integrity",
  W260: "content", W261: "content", W262: "integrity", W263: "content", W264: "advisory",
  W265: "integrity", W266: "integrity", W267: "integrity", W268: "content", W269: "integrity",
  W270: "integrity", W271: "advisory", W272: "advisory", W273: "integrity", W274: "advisory",
  W275: "advisory", W276: "write-only", W277: "integrity", W278: "integrity", W279: "advisory",
  W280: "write-only", W281: "content", W282: "advisory", W283: "advisory", W284: "content",
  W285: "advisory", W286: "advisory", W287: "advisory", W288: "advisory", W289: "content",
  W290: "content", W291: "integrity", W292: "integrity", W293: "advisory",
};

/** Every warning code the code base emits (a test compares this list with src/). */
export const WARNING_CODES: readonly string[] = Object.keys(WARNINGS);

export function diagnosticClass(code: string): DiagnosticClass {
  if (code.startsWith("E")) return "error";
  const known = WARNINGS[code];
  if (!known) throw new Error(`unclassified diagnostic ${code}`);
  return known;
}

/** Does not count for `--strict`. */
export const isAdvisoryWarning = (code: string): boolean => WARNINGS[code] === "advisory";

/** The warnings `check --strict` fails on (one rule for check and adopt's report, round 12 §3.3). */
export const strictFailures = <T extends { code: string }>(warnings: readonly T[]): T[] => warnings.filter(({ code }) => !isAdvisoryWarning(code));

/**
 * A write that introduces this warning is refused. A lone hidden `## 附录`
 * (W266 without a visible one) is not: a fenced example of the format reads
 * so in a ledger that has no 附录 yet; body input that would hide the real
 * one is refused at the input instead.
 */
export const refusedWhenIntroduced = (diagnostic: Diagnostic): boolean =>
  WARNINGS[diagnostic.code] === "integrity" && !(diagnostic.code === "W266" && / is hidden inside /u.test(diagnostic.message));

/**
 * A write tells a text-mode caller about this warning it introduced. Not
 * W289 (reported by the next check, by design) nor W212 (a write introduces
 * it only under --allow-duplicate-title, which already said yes).
 */
export const shownAfterWrite = (diagnostic: Diagnostic): boolean =>
  WARNINGS[diagnostic.code] === "content" && diagnostic.code !== "W289" && diagnostic.code !== "W212";
