/**
 * Token shapes of the golden corpus tools (round 73), in one place: the
 * harvester (tests/golden/harvest.ts), the replay worker
 * (scripts/golden-replay.mjs) and the case ids (scripts/golden-lib.mjs) all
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
  e1: new RegExp(`^(e1:${DATE}:[A-Za-z0-9_-]+:)${HEX64}$`),
  // S, then the rest of the token (possibly cut short or malformed: the id masks it whole).
  unchanged: /^([0-9a-f]{16,})-(.+)$/,
};

// Unanchored, inside output text. A token never borders another hex digit or
// base64url character, so a longer hash is never cut into a token.
const V2_TEXT = new RegExp(`(?<![A-Za-z0-9_-])(v2:${DATE}:)${HEX64}(?![0-9a-f])`, "g");
const V3_TEXT = new RegExp(`(?<![A-Za-z0-9_-])(v3:${DATE}:[A-Za-z0-9_-]+:)${HEX64}(?![0-9a-f])`, "g");
const E1_TEXT = new RegExp(`(?<![A-Za-z0-9_-])(e1:${DATE}:[A-Za-z0-9_-]+:)${HEX64}(?![0-9a-f])`, "g");
// The identity segment is already <ID:n> when the case knows the ledger
// (both normalizers replace identity digests first).
const SI_TEXT = new RegExp(`(?<![0-9a-f])(${HEX16}-(?:<ID:\\d+>|${HEX16})${HEX16})(${HEX16})(?![0-9a-f])`, "g");
const REVIEWED_LEDGER_TEXT = new RegExp(`(${HEX16}-(?:<ID:\\d+>|${HEX16})${HEX16}${HEX16}-r[1-4]-${DATE}-)${HEX64}(?![0-9a-f])`, "g");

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
  let out = text.replace(V2_TEXT, "$1<PLAN2>").replace(V3_TEXT, "$1<PLAN3>").replace(E1_TEXT, "$1<PLAN-E1>").replace(REVIEWED_LEDGER_TEXT, "$1<EFFECT>");
  if (operationHasPath(argv)) out = out.replace(SI_TEXT, "$1<OPDIG>");
  return maskVersion(out, argv);
}

/**
 * Round 74 (spec §10 I7): the one CLI byte allowed to change is the version
 * `issuemd --version` prints (0.1.0 → 0.2.0). Only that line is masked, in
 * any call that passes `--version`; src/api.test.ts pins the number to
 * package.json.
 */
export function maskVersion(text, argv = []) {
  // The flag prints its line wherever it sits (`--title x --version`); the
  // line itself is the anchor, so any other output is left alone.
  if (!argv.includes("--version")) return text;
  return text.replace(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?= \(build: )/, "<VERSION>")
    .replace(/^(<VERSION> \(build: [^\r\n]+\) \(source: )(?:unknown|[0-9a-f]{40}(?:[0-9a-f]{24})? (?:clean|dirty))(?=\)\n?$)/, "$1<SOURCE>");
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

/** `files` with its keys in code-unit order, as observed views sort them. */
export function sortKeys(files) {
  const out = {};
  for (const key of Object.keys(files).sort()) out[key] = files[key];
  return out;
}

/**
 * A masked view's files (maskFileKeys) in the order of every other view
 * (code units), so two masked views compare whatever order their names had.
 */
export const maskedFiles = (files, mask = maskRandom) => sortKeys(maskFileKeys(files, mask));

// Round 73 §4.4 / §13 I1: session replay rebinds a preview's apply token.
const SHAPE_OF = [
  ["v1", TOKEN_SHAPES.v1],
  ["v2", TOKEN_SHAPES.v2],
  ["v3", TOKEN_SHAPES.v3],
  ["e1", TOKEN_SHAPES.e1],
  // S-I whole: a bare S (content only) is never rebound.
  ["si", new RegExp(`^${HEX16}-[0-9a-f]{48}(?:-r[12]-${DATE}-${HEX64}|-r3-${DATE}-${HEX64}-[1-9]\\d{0,11}|-r4-${DATE}-${HEX64}-[1-9]\\d{0,11}-[1-9]\\d{0,11})?$`)],
];

/** The shape of a rebindable apply token, or undefined (a bare S, a malformed or cut token). */
export function tokenKind(value) {
  return SHAPE_OF.find(([, shape]) => shape.test(value))?.[0];
}

const TOKEN_PREFIXES = {
  "--if-plan": ["--if-plan ", "--if-plan=", "plan: ", '"plan":"'],
  "--if-unchanged": ["--if-unchanged ", "--if-unchanged=", '"ifUnchanged":"'],
};

/**
 * The apply token a preview printed for `flag` (the value after the flag in
 * a next command, a `plan:` line, or the JSON `plan`/`ifUnchanged` field) of
 * the same shape as `original`: undefined unless exactly one distinct value
 * appears in `texts` (raw outputs, before any normalization).
 */
export function extractToken(texts, flag, original) {
  const kind = tokenKind(original);
  const prefixes = TOKEN_PREFIXES[flag];
  if (!kind || !prefixes) return undefined;
  const found = new Set();
  const successor = new Set();
  for (const text of texts) {
    if (typeof text !== "string") continue;
    for (const prefix of prefixes) {
      for (let at = text.indexOf(prefix); at >= 0; at = text.indexOf(prefix, at + 1)) {
        const value = /^[A-Za-z0-9:_-]+/.exec(text.slice(at + prefix.length))?.[0];
        if (!value) continue;
        const shape = tokenKind(value);
        if (shape === kind) found.add(value);
        else if (flag === "--if-plan" && shape === "e1" && (kind === "v2" || kind === "v3")) successor.add(value);
      }
    }
  }
  const selected = found.size ? found : successor;
  return selected.size === 1 ? [...selected][0] : undefined;
}

/**
 * The apply token of `argv`: `{ flag, index, value, prefix }` for its only
 * `--if-plan`/`--if-unchanged` (`index` is where the value sits, `prefix` is
 * `--flag=` for the joined form), or undefined (none, or more than one).
 */
export function applyToken(argv) {
  const found = [];
  argv.forEach((token, index) => {
    for (const flag of ["--if-plan", "--if-unchanged"]) {
      if (token === flag && index + 1 < argv.length) found.push({ flag, index: index + 1, value: argv[index + 1], prefix: "" });
      else if (token.startsWith(`${flag}=`)) found.push({ flag, index, value: token.slice(flag.length + 1), prefix: `${flag}=` });
    }
  });
  return found.length === 1 ? found[0] : undefined;
}
