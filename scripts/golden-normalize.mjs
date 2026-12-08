/**
 * Token shapes of the golden corpus tools (round 73), in one place: the
 * harvester (tests/golden/harvest.ts), the replay worker
 * (scripts/golden-worker.mjs) and the case ids (scripts/golden-lib.mjs) all
 * read apply tokens with these patterns. No imports: the harvester loads this
 * file inside the test process.
 *
 * Formats (src/body-manifest.ts planToken/manifestPlanToken,
 * src/compact-intent.ts encodeCompactIntent, src/cli-preview.ts
 * ifUnchangedToken):
 *   v1:<sha256>                         plan digest, same-day only
 *   v2:<date>:<sha256>                  plan digest of the date and the plan
 *   v3:<date>:<base64url>:<sha256>      compact intent and its checksum
 *   S-I = <S 16 hex>-<identity 16><inputs 16><operation 16>
 */

const DATE = String.raw`\d{4}-\d{2}-\d{2}`;
const HEX64 = "[0-9a-f]{64}";
const HEX16 = "[0-9a-f]{16}";

/** Anchored token shapes (an argument value is one whole token). */
export const TOKEN_SHAPES = {
  v1: new RegExp(`^v1:${HEX64}$`),
  v2: new RegExp(`^(v2:${DATE}:)${HEX64}$`),
  v3: new RegExp(`^(v3:${DATE}:[A-Za-z0-9_-]+:)${HEX64}$`),
  // S, then the rest of the token (possibly cut short or malformed: the id masks it whole).
  unchanged: /^([0-9a-f]{16,})-(.+)$/,
};

// Unanchored, inside output text. A token never borders another hex digit or
// base64url character, so a longer hash is never cut into a token.
const V2_TEXT = new RegExp(`(?<![A-Za-z0-9_-])(v2:${DATE}:)${HEX64}(?![0-9a-f])`, "g");
const V3_TEXT = new RegExp(`(?<![A-Za-z0-9_-])(v3:${DATE}:[A-Za-z0-9_-]+:)${HEX64}(?![0-9a-f])`, "g");
// The identity segment is already <ID:n> when the case knows the ledger
// (both normalizers replace identity digests first).
const SI_TEXT = new RegExp(`(?<![0-9a-f])(${HEX16}-(?:<ID:\\d+>|${HEX16})${HEX16})(${HEX16})(?![0-9a-f])`, "g");

/**
 * Whether a call's operation digest (S-I's fourth segment) hashes a path:
 * src/preview-operation.ts hashes every option but the presentation flags and
 * the three file inputs (which become `true`), so the path values left are
 * expunge's canonical `--to` (src/cli.ts) and the manifest paths. Their bytes
 * name the replay's temporary directory.
 */
export function operationHasPath(argv) {
  const has = (flag) => argv.some((token) => token === flag || token.startsWith(`${flag}=`));
  const verb = argv.find((token) => !token.startsWith("-"));
  return (verb === "expunge" && has("--to")) || has("--from-manifest") || has("--criteria-manifest");
}

/**
 * Rewrite the segments of apply tokens that hash the ledger's identity (its
 * real path and its directory's dev/ino), which no two replays share:
 *  - the digest of a v2 plan token        → v2:<date>:<PLAN2>
 *  - the checksum of a v3 compact intent  → v3:<date>:<payload>:<PLAN3>
 *  - S-I's operation segment, only when `argv`'s operation hashes a path
 *    (operationHasPath)                    → S-<ID:n><inputs><OPDIG>
 * The date, the v3 payload, S, the inputs digest, v1 tokens (printed only
 * for a v1 apply, and never bound to a directory) and a bare S stay. The
 * token values are not checked byte for byte; applying them is (the tests
 * that apply a preview's token).
 */
export function normalizeIdentityTokens(text, argv = []) {
  let out = text.replace(V2_TEXT, "$1<PLAN2>").replace(V3_TEXT, "$1<PLAN3>");
  if (operationHasPath(argv)) out = out.replace(SI_TEXT, "$1<OPDIG>");
  return out;
}

// Names a test makes random: `${Date.now()}-${Math.random()…}`, or a trailing
// base-36 `Math.random()` segment (at least one letter past f and one digit).
export const RANDOM_TIME = /\d{13}-[0-9a-z]{6,13}(?=\.\w+\b)/g;
export const RANDOM_TAIL = /-(?=[0-9a-z]*[g-z])(?=[0-9a-z]*\d)[0-9a-z]{8,13}(?=\.\w+\b)/g;

/** Random names masked (a volatile case's inputs and outputs). */
export const maskRandom = (text) => text.replace(RANDOM_TIME, "<TIME>-<RANDOM>").replace(RANDOM_TAIL, "-<RANDOM>");

/**
 * `files` (name → digest) with masked names (`mask`, by default maskRandom).
 * Names come in the order of the unmasked names (localeCompare: the order
 * the case ids of round 73 were first computed in). Two names that mask alike
 * never overwrite each other: they are told apart by their digests, in sorted
 * order (`name`, `name#2`, …), which does not depend on the random names.
 */
export function maskFileKeys(files, mask = maskRandom) {
  const groups = new Map();
  for (const [name, value] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    const key = mask(name);
    groups.set(key, [...(groups.get(key) ?? []), value]);
  }
  const out = {};
  for (const [name, values] of groups) {
    values.sort((x, y) => x < y ? -1 : x > y ? 1 : 0).forEach((value, index) => {
      let key = index === 0 ? name : `${name}#${index + 1}`;
      for (let n = index + 2; key in out; n++) key = `${name}#${n}`;
      out[key] = value;
    });
  }
  return out;
}
