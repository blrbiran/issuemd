/**
 * Mutants for scripts/golden-mutation-check.mjs (round 73, spec §5 and §13 I11).
 *
 * Generated mutants come from the current source on every run (they are
 * never written into a static list) with only two operators:
 *
 *  - `literal-insert`: one character inserted into a string or template
 *    literal that contains a letter and is at least 4 characters long, and
 *    that sits in an `err(`/`ok(`/`push(` argument, a template or `+`
 *    concatenation, or a `return` of a message;
 *  - `exit-code`: the exit code `N` of `err(…, N)` moved by ±1.
 *
 * Comparison flips and boolean negations are deliberately absent: they
 * mostly break every test at once and say nothing about the corpus.
 *
 * The static blind-spot mutants (BLIND_SPOTS) aim at what the corpus
 * normalizes or reconstructs on replay, where it could be blind: the ledger
 * identity digest, the date source, a printed absolute path, the operation
 * digest under the token placeholder, cwd resolution of a relative path, and
 * a plan token that stops binding a field.
 */
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const ts = createRequire(import.meta.url)("typescript");

/** What a `literal-insert` mutant inserts. ASCII, inert in every literal kind. */
const INSERTED = "~";

/** Comparisons and other places a literal is a key, not a message. */
const COMPARISON = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken, ts.SyntaxKind.InKeyword, ts.SyntaxKind.InstanceOfKeyword,
]);

const calleeName = (call) => {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return `.${callee.name.text}`;
  return undefined;
};
const OUTPUT_CALLS = new Set(["err", "ok", ".push"]);

/**
 * Why a literal node qualifies for `literal-insert` ("call", "concat",
 * "return"), or undefined. Walks up within one expression: a statement or a
 * function boundary ends the search.
 */
function literalContext(node) {
  const parent = node.parent;
  if (ts.isBinaryExpression(parent) && COMPARISON.has(parent.operatorToken.kind)) return undefined;
  if (ts.isCaseClause(parent) || ts.isLiteralTypeNode(parent) || ts.isElementAccessExpression(parent)) return undefined;
  if ((ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent) || ts.isMethodDeclaration(parent)) && parent.name === node) return undefined;
  if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || ts.isExternalModuleReference(parent)) return undefined;
  if (ts.isTaggedTemplateExpression(parent)) return undefined;
  // A direct argument of some other call (`.includes("…")`, `new RegExp("…")`).
  if ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression !== node &&
    !(ts.isCallExpression(parent) && OUTPUT_CALLS.has(calleeName(parent) ?? ""))) return undefined;
  if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) return "concat";
  for (let at = node, up = parent; up; at = up, up = up.parent) {
    if (ts.isCallExpression(up) && up.expression !== at && OUTPUT_CALLS.has(calleeName(up) ?? "")) return "call";
    if (ts.isBinaryExpression(up) && up.operatorToken.kind === ts.SyntaxKind.PlusToken) return "concat";
    if (ts.isReturnStatement(up)) return "return";
    if (ts.isStatement(up) || ts.isFunctionLike(up) || ts.isSourceFile(up)) return undefined;
  }
  return undefined;
}

/**
 * The raw source units of a literal's content: an escape sequence is one
 * unit, so an insertion never splits `é` or `\n`.
 */
function unitBoundaries(raw) {
  const boundaries = [0];
  for (let at = 0; at < raw.length;) {
    if (raw[at] !== "\\") at++;
    else {
      const next = raw[at + 1];
      const escape = next === "u" && raw[at + 2] === "{" ? /^\\u\{[0-9a-fA-F]*\}/.exec(raw.slice(at))
        : next === "u" ? /^\\u[0-9a-fA-F]{4}/.exec(raw.slice(at))
          : next === "x" ? /^\\x[0-9a-fA-F]{2}/.exec(raw.slice(at))
            : next === "\r" && raw[at + 2] === "\n" ? ["\\\r\n"]
              : /^\\[0-7]/.test(raw.slice(at)) ? /^\\[0-7]{1,3}/.exec(raw.slice(at)) : null;
      at += escape ? escape[0].length : 2;
    }
    boundaries.push(Math.min(at, raw.length));
  }
  return boundaries;
}

const lineOf = (text, offset) => text.slice(0, offset).split("\n").length;

/**
 * Every generated mutation site in one source file, in source order. A
 * site is `{ operator, file, line, start, end, choices }`: the mutant
 * replaces `[start, end)` with one of `choices`.
 */
export function mutantSites(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const sites = [];
  const visit = (node) => {
    const literal = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node);
    if (literal && node.text.length >= 4 && /\p{L}/u.test(node.text)) {
      const context = literalContext(node);
      // A returned bare word ("open", "file") is a key, not a message.
      if (context && !(context === "return" && /^[\w-]+$/.test(node.text))) {
        const start = node.getStart(source) + 1;
        const end = node.getEnd() - (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) ? 2 : 1);
        const raw = text.slice(start, end);
        const choices = unitBoundaries(raw).map((at) => ({ start: start + at, end: start + at, text: INSERTED }));
        sites.push({ operator: "literal-insert", file, line: lineOf(text, start), choices });
      }
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "err" && node.arguments.length >= 2) {
      const code = node.arguments[node.arguments.length - 1];
      if (ts.isNumericLiteral(code) && /^\d+$/.test(code.text)) {
        const value = Number(code.text);
        const start = code.getStart(source);
        const choices = [value + 1, ...(value > 0 ? [value - 1] : [])].map((next) => ({ start, end: code.getEnd(), text: String(next) }));
        sites.push({ operator: "exit-code", file, line: lineOf(text, start), choices });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return sites.sort((a, b) => a.choices[0].start - b.choices[0].start);
}

/** A 32-bit PRNG (mulberry32) seeded from a string. */
function random(seed) {
  let state = createHash("sha256").update(String(seed)).digest().readUInt32LE(0);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Up to `perModule` mutants for every covered module, chosen with a PRNG
 * seeded by `seed` and the module's path (so one module's picks do not move
 * when another module changes). `sourceFiles` is `[{ file, text }]`;
 * `coveredModules` the paths (same spelling) the retirable tests reach.
 * Mutants: `{ name, operator, file, line, start, end, text }`.
 */
export function generateMutants(sourceFiles, coveredModules, perModule, seed) {
  const covered = new Set(coveredModules);
  const mutants = [];
  for (const { file, text } of [...sourceFiles].sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0)) {
    if (!covered.has(file)) continue;
    const next = random(`${seed}\0${file}`);
    const sites = mutantSites(file, text);
    for (let at = sites.length - 1; at > 0; at--) {
      const pick = Math.floor(next() * (at + 1));
      [sites[at], sites[pick]] = [sites[pick], sites[at]];
    }
    for (const site of sites.slice(0, perModule)) {
      const choice = site.choices[Math.floor(next() * site.choices.length)];
      const before = text.slice(Math.max(0, choice.start - 24), choice.start).replace(/\s+/g, " ");
      const after = text.slice(choice.end, choice.end + 24).replace(/\s+/g, " ");
      mutants.push({
        name: `${site.operator} ${file}:${site.line} …${before}[${text.slice(choice.start, choice.end)}→${choice.text}]${after}…`,
        operator: site.operator, file, line: site.line, start: choice.start, end: choice.end, text: choice.text,
      });
    }
  }
  return mutants;
}

/**
 * Pin a static mutant to the one source file that holds its first `find`
 * text (`sourceFiles` is `[{ file, text }]`). Static mutants name no file:
 * the code they aim at moves between modules while the text stays. Throws
 * when no file or more than one does (the mutant went stale).
 */
export function locateMutant(mutant, sourceFiles) {
  if (mutant.file) return mutant;
  const find = mutant.edits[0].find;
  const hits = sourceFiles.filter(({ text }) => text.includes(find)).map(({ file }) => file);
  if (hits.length !== 1) throw new Error(`${mutant.name}: ${hits.length ? `found in ${hits.join(", ")}` : "found in no source file"}: ${find}`);
  return { ...mutant, file: hits[0] };
}

/**
 * Apply a mutant to its file's text: a generated one by range, a static one
 * by `edits` (each `find` must occur exactly once). Throws when a static
 * mutant no longer matches the source (it went stale).
 */
export function applyMutant(text, mutant) {
  if (!mutant.edits) return text.slice(0, mutant.start) + mutant.text + text.slice(mutant.end);
  let result = text;
  for (const { find, replace } of mutant.edits) {
    if (result.split(find).length !== 2) throw new Error(`${mutant.name}: the find text must occur exactly once in ${mutant.file}: ${find}`);
    result = result.replace(find, () => replace);
  }
  return result;
}

/**
 * The runtime modules an lcov report says were executed: `SF:` records with
 * a line hit, under src/, not tests or declarations. Paths relative to
 * `root` with forward slashes.
 */
export function coveredModules(lcov, root) {
  const modules = new Set();
  let file;
  for (const line of lcov.split("\n")) {
    if (line.startsWith("SF:")) {
      file = line.slice(3).trim().replace(/\\/g, "/");
      const prefix = root.replace(/\\/g, "/").replace(/\/?$/, "/");
      if (file.startsWith(prefix)) file = file.slice(prefix.length);
    } else if (file && /^DA:\d+,[1-9]/.test(line)) {
      if (/^src\/.*\.ts$/.test(file) && !/\.(test|d)\.ts$/.test(file)) modules.add(file);
    } else if (line === "end_of_record") file = undefined;
  }
  return [...modules].sort();
}

/**
 * Static mutants aimed at the corpus's possible blind spots (spec §13 I11).
 * Each must be caught by the corpus (verify fails under it); one that is
 * not is reported as a corpus blind spot, never fixed by re-recording.
 */
export const BLIND_SPOTS = [
  {
    name: "blind spot: ledgerIdentityDigest output",
    edits: [{ find: '.update(`${real}\\0${parent}`, "utf8").digest("hex").slice(0, 16);', replace: '.update(`${real}\\0${parent}`, "utf8").digest("hex").slice(1, 17);' }],
  },
  {
    name: "blind spot: localDate one day late",
    edits: [{
      find: "if (pinned && /^\\d{4}-\\d{2}-\\d{2}$/.test(pinned)) return pinned;\n  const now = new Date();",
      replace: "const now = pinned && /^\\d{4}-\\d{2}-\\d{2}$/.test(pinned) ? new Date(`${pinned}T12:00:00`) : new Date();\n  now.setDate(now.getDate() + 1);",
    }],
  },
  {
    // The expunge receipt's --json target.file is absolute; print it relative to the cwd.
    name: "blind spot: expunge receipt target printed relative",
    edits: [{
      find: "target: { file: to, appendedRows:",
      replace: "target: { file: to.startsWith(process.cwd() + \"/\") ? to.slice(process.cwd().length + 1) : to.slice(to.lastIndexOf(\"/\") + 1), appendedRows:",
    }],
  },
  {
    // The operation half of a preview token, which replay normalizes to a placeholder.
    name: "blind spot: operationDigest input",
    edits: [{ find: "update(JSON.stringify([command, args, entries]))", replace: "update(JSON.stringify([command, args, entries]) + \"~\")" }],
  },
  {
    // A relative ledger path resolved against the launching shell ($PWD), not the process cwd.
    name: "blind spot: relative ledger path resolved against $PWD",
    edits: [{ find: "export function readRaw(path: string): { raw: Buffer; stat: ExpectedStat } {\n  const fd = openSync(path, \"r\");", replace: "export function readRaw(path: string): { raw: Buffer; stat: ExpectedStat } {\n  const fd = openSync(path.startsWith(\"/\") ? path : join(process.env.PWD ?? \"/\", path), \"r\");" }],
  },  {
    // A plan token that stops binding one field (final review, Minor 2). The
    // corpus normalizes every v2/v3 digest, so it is expected to be a CORPUS
    // BLIND SPOT: the closed-note candidate is also bound by the note digest,
    // so no behaviour changes, only the token's bytes. The live tests that
    // catch it compare those bytes with the base build's ("close --if-plan: a
    // closed id's note [--supersedes] applies a base-build token",
    // src/write/executor.test.ts; they skip without the base build).
    name: "blind spot: closed-note plan token drops the candidate",
    edits: [{
      find: 'noteSource: v.note != null ? "note" : "note-file", candidate: createHash("sha256").update(candidateText, "utf8").digest("hex") }, date,',
      replace: 'noteSource: v.note != null ? "note" : "note-file" }, date,',
    }],
  },
];
