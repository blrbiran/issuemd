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

/** Each mutation changes observable CLI behavior in one family of commands. Located by text. */
export const RESIDENT = [
  { name: "diagnostic order", edits: [{ find: "const compare = (a: Diagnostic, b: Diagnostic) => a.line - b.line || a.code.localeCompare(b.code);", replace: "const compare = (a: Diagnostic, b: Diagnostic) => b.line - a.line || a.code.localeCompare(b.code);" }] },
  { name: "W290 read note", edits: [{ find: "has possible criteria at L${line} outside", replace: "has maybe criteria at L${line} outside" }] },
  { name: "cell escaping", edits: [{ find: "slashes.length % 2 === 1 ? `${slashes}|` : `${slashes}\\\\|`", replace: "slashes.length % 2 === 0 ? `${slashes}|` : `${slashes}\\\\|`" }] },
  // Round 10: the table section is found by role; the mutant swaps the closed role.
  { name: "closed table title on write", edits: [{ find: "const role = kind === \"open\" ? \"index\" : \"closed\";", replace: "const role = kind === \"open\" ? \"index\" : \"body\";" }] },
  { name: "show miss text", edits: [{ find: "noMatch(`(no such issue: ${id})\\n`)", replace: "noMatch(`(no such issue ${id})\\n`)" }] },
  // Round 72 final review: the manifest path (body --from-manifest) had no mutation.
  { name: "manifest: not an open issue", edits: [{ find: "is not an open issue\\n`, 2);", replace: "is not an open issue\\n`, 3);" }] },
  { name: "manifest: unknown key", edits: [{ find: "throw new ManifestError(`${where}: unknown key '${unknown}' ${keys}`);", replace: "throw new ManifestError(`${where}: unknown key \"${unknown}\" ${keys}`);" }] },
];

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
    edits: [{ find: 'const fd = openSync(path, "r");\n  let raw: Buffer;', replace: 'const fd = openSync(path.startsWith("/") ? path : join(process.env.PWD ?? "/", path), "r");\n  let raw: Buffer;' }],
  }, {
    // A plan token that stops binding one field (final review, Minor 2). The
    // corpus normalizes every v2/v3 digest, so it is expected to be a CORPUS
    // BLIND SPOT: the closed-note candidate is also bound by the note digest,
    // so no behaviour changes, only the token's bytes. src/plan-token-pin.test.ts
    // pins those bytes and catches it (as do the base-build token tests in
    // src/write/executor.test.ts, which skip without the base build).
    name: "blind spot: closed-note plan token drops the candidate",
    edits: [{
      find: 'noteSource: v.note != null ? "note" : "note-file", candidate: createHash("sha256").update(candidateText, "utf8").digest("hex") }, date,',
      // Keep `candidateText` read: the tree builds with noUnusedLocals, and a
      // mutant that stops building would abort the batch instead of being
      // judged (round 75).
      replace: 'noteSource: v.note != null ? "note" : "note-file", candidate: candidateText.slice(0, 8) }, date,',
    }],
  },
];

/**
 * Static mutants aimed at the round-73 retired tests that no generated
 * mutant reached (36 of 115 at --per-module 2, seed 73; round 74, spec §7.2).
 * Each changes one behaviour such a test asserted, so the check can show the
 * corpus catches it without the test. Judged like RESIDENT (against the
 * retirable tests' own cases); the comment names the tests it aims at.
 */
export const RETIRED_REACH = [
  // round22 "body --append warns when it pushes an issue over the limits"
  { name: "reach: W201 over-limit warning not printed", edits: [{ find: "stderr: result.stderr + `W201: #${id} ${message}\\n`,", replace: "stderr: result.stderr + (message ? \"\" : \"W201\\n\")," }] },
  // round22 "body, close, reopen, new, split and limits all report"
  { name: "reach: body append receipt wording", edits: [{ find: "`#${idText} body appended, ${bytes} bytes`", replace: "`#${idText} body append, ${bytes} bytes`" }] },
  // round35-batch "check --json exposes the reference ceiling W271 uses"
  { name: "reach: check --json reference ceiling", edits: [{ find: "return { ceiling: referenceCeiling(ledger), tableMax:", replace: "return { ceiling: referenceCeiling(ledger) + 1, tableMax:" }] },
  // round35-batch1 "#171 W271's 'register the id' works"
  { name: "reach: new --id registers note wording", edits: [{ find: "registersNote = `note: registers #${idText} referenced at L", replace: "registersNote = `note: register #${idText} referenced at L" }] },
  // round35-batch1 "body --from-manifest leaves the same bytes as the equivalent single body writes"
  { name: "reach: manifest splice adds a blank line", edits: [{ find: "candidate = insertBlock(removeLines(candidate, block.line, block.end - block.line + 1), block.line, [heading, \"\", ...incoming]);", replace: "candidate = insertBlock(removeLines(candidate, block.line, block.end - block.line + 1), block.line, [heading, \"\", \"\", ...incoming]);" }] },
  // round35-batch1 "#201 the duplicate-label refusal uses file line numbers"
  { name: "reach: duplicate-label refusal line numbers", edits: [{ find: "const existingLedgerLines = old.get(label)?.map((line) => line + offset);", replace: "const existingLedgerLines = old.get(label)?.map((line) => line + offset + 1);" }] },
  // round36-small "#209 manifest body errors carry one prefix … inner issue headings are refused"
  { name: "reach: inner issue heading input line", edits: [{ find: "contains an issue heading at input L${inner + 1}", replace: "contains an issue heading at input L${inner}" }] },
  // round37-marker-guard "body --from-manifest: refused without \"(archived)\", allowed with it"
  { name: "reach: manifest (archived) token", edits: [{ find: "export const ARCHIVED_REMOVE = \"(archived)\";", replace: "export const ARCHIVED_REMOVE = \"(archive)\";" }] },
  // round39-input-snapshot "narrow --note-file and --criteria-file: changed input is E132"
  { name: "reach: E132 names the inputs in reverse order", edits: [{ find: "const read = orderedInputs(context).map(({ flag, spec }) => ({ flag, path: spec }));", replace: "const read = orderedInputs(context).reverse().map(({ flag, spec }) => ({ flag, path: spec }));" }] },
  // round39-input-snapshot "swapping input flags between preview and apply still applies"
  { name: "reach: operation digest follows the flag order", edits: [{ find: "    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)\n    .map(([flag, value]) => [flag, FILE_INPUTS.has(flag) ? true : value]);", replace: "    .map(([flag, value]) => [flag, FILE_INPUTS.has(flag) ? true : value]);" }] },
  // round39-next-command "compact --dry-run applies with --if-plan"
  { name: "reach: next command joins --if-plan with =", edits: [{ find: "const gate = apply.kind === \"if-plan\" ? [\"--if-plan\", apply.token]", replace: "const gate = apply.kind === \"if-plan\" ? [`--if-plan=${apply.token}`]" }] },
  // round39-paren-label "paren label without colon anchors --label and --before"
  { name: "reach: colon-less paren label not a label", edits: [{ find: "if (bare && /^[ \\t]*$/.test(after)) return", replace: "if (bare && /^[ \\t]+$/.test(after)) return" }] },
  // round39-paren-label "W261 receipt and check name the same line and the unreadable line"
  { name: "reach: unreadable criteria label wording", edits: [{ find: "' is not read as a label; write ${labelLine(", replace: "' is not read as label; write ${labelLine(" }] },
  // round39-paren-label "an unreadable-looking line inside another criteria block is not named"
  { name: "reach: unreadable line inside another criteria block named", edits: [{ find: "(isCriteriaLabel(block.label) && line > block.line && line < block.line + block.lines.length))) continue;", replace: "false)) continue;" }] },
  // round40-expunge "a second expunge appends rows only, under the same header"
  { name: "reach: expunge appends right under the header", edits: [{ find: "while (tableEnd + 1 < lines.length && lines[tableEnd + 1]!.trimStart().startsWith(\"|\")) tableEnd++;", replace: "while (false) tableEnd++;" }] },
  // round40-missing-ids "an id a close note reserves is not W282"
  { name: "reach: W282 ignores close-note reservations", edits: [{ find: "for (const id of inventoryCloseNotes(parsed).reservedIds) mark(Number.parseInt(id, 10));", replace: "" }] },
  // round40-refusal-copy "a stamped sentence-form round with a list appends without W268"
  { name: "reach: a round stamp no longer stops the criteria scan", edits: [{ find: "if (visibleStamp(lines[index]!)) break;", replace: "if (visibleStamp(lines[index]!) && index < 0) break;" }] },
  // round40-refusal-copy "append dry-run prints the W281 note like the real write"
  { name: "reach: W281 read note code", edits: [{ find: "under another label (W281); that item is not criteria", replace: "under another label (W 281); that item is not criteria" }] },
  // round40-supersedes "--supersedes writes a new frame with the attribute; the old frame stays"
  { name: "reach: show's superseded-by mark", edits: [{ find: "`, superseded by ${supersededBy}`", replace: "`, overridden by ${supersededBy}`" }] },
  // round40-supersedes "--supersedes always writes, even with the same text as the latest note"
  { name: "reach: --supersedes with the latest note's text is a duplicate", edits: [{ find: "(supersedes == null || latest.supersedes === supersedes)) {", replace: "(supersedes == null || latest.supersedes == null || latest.supersedes === supersedes)) {" }] },
  // round40-supersedes "a hand-edited dangling, cross-id, later or twice-superseded marker is W273"
  { name: "reach: W273 missing-target wording", edits: [{ find: "else if (!keys.has(target)) at(\"which does not exist\");", replace: "else if (!keys.has(target)) at(\"which is missing\");" }] },
  // round40-supersedes "fix wave: show never presents an invalid relation (W273) as a link"
  { name: "reach: an invalid supersedes relation still shown", edits: [{ find: "    const at = (message: string) => {\n      note.supersedesInvalid = true;\n", replace: "    const at = (message: string) => {\n" }] },
  // round40-supersedes "fix wave: --note-file works with --supersedes"
  { name: "reach: multi-line superseding note loses the attribute", edits: [{ find: "${supersedes == null ? \"\" : ` supersedes=${supersedes}`}", replace: "${supersedes == null || lines.length > 1 ? \"\" : ` supersedes=${supersedes}`}" }] },
  // round41-append-review-label "three same-day review appends become the label, 2 and 3, each stamped"
  { name: "reach: relabel note wording", edits: [{ find: "`note: renamed **${relabeled.from}** to **${relabeled.to}**", replace: "`note: relabeled **${relabeled.from}** to **${relabeled.to}**" }] },
  // round41-preview-verbs "compact / body --append / expunge preview receipt"
  { name: "reach: preview receipt prefix", edits: [{ find: 'receipt: receipt ? `preview: ${diff ===', replace: 'receipt: receipt ? `previewing: ${diff ===' }] },
  // round41-tails "manifest: an item differing … only by trailing blank lines is (no changes)"
  { name: "reach: manifest compares trailing blank lines", edits: [{ find: "const wanted = trimBlank(reconciled.lines);", replace: "const wanted = reconciled.lines;" }] },
  // round41-tails "manifest: changing one word in the middle is still replaced"
  { name: "reach: manifest replaced receipt wording", edits: [{ find: "`#${target.id} body replaced, ${Buffer.byteLength(", replace: "`#${target.id} body rewritten, ${Buffer.byteLength(" }] },
  // round42-batch-summary "batch preview and apply report matching totals before the final next line"
  { name: "reach: batch summary wording", edits: [{ find: "kept ${kept} ids unchanged; skipped ${totals.skipped}", replace: "kept ${kept} id(s) unchanged; skipped ${totals.skipped}" }] },
  // round42-expunge-merge "a suffixed merge target is a different id: #98a is not covered by #98"
  { name: "reach: merge target coverage ignores the suffix", edits: [
    { find: "const holders = new IdSet([...ledger.rows.open, ...ledger.rows.closed].flatMap(({ ids }) => ids));", replace: 'const holders = new IdSet([...ledger.rows.open, ...ledger.rows.closed].flatMap(({ ids }) => ids.map((span) => ({ ...span, suffix: "" }))));' },
    { find: "const kept = new IdSet(remaining.flatMap(({ ids }) => ids));", replace: 'const kept = new IdSet(remaining.flatMap(({ ids }) => ids.map((span) => ({ ...span, suffix: "" }))));' },
    { find: "holders.has(target) && !kept.has(target)", replace: 'holders.has({ ...target, suffix: "" }) && !kept.has({ ...target, suffix: "" })' },
  ] },
  // round42-expunge-merge "a remaining range row still covers the target: no refusal"
  { name: "reach: a remaining range row does not hold a merge target", edits: [{ find: "const remainingClosed = ledger.rows.closed.filter((row) => !removedLines.has(row.line));", replace: "const remainingClosed = ledger.rows.closed.filter((row) => !removedLines.has(row.line) && row.ids.every((span) => span.start === span.end));" }] },
  // round42-token-identity: four "another file" refusals
  { name: "reach: wrong-file refusal wording", edits: [{ find: "E132 this preview was made for another file (${file})", replace: "E132 this preview was made for another ledger (${file})" }] },
];
