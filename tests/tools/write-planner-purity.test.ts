import { expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";
import { fileURLToPath } from "node:url";

/**
 * Round 73 (spec §6.3, §13 I7): a write planner reads only through its
 * WriteSnapshot. It may not import the file system, the process, the ledger
 * IO module, the lock or the archive readers, may not call the IO functions
 * I7 names, and may not read the environment or the clock; the executor owns
 * all of that. Transitive reads through parseLedger/checkLedger are allowed
 * (I7). Type-only imports are allowed from any module, and archive-file.js
 * and io.js may lend their pure helpers (PURE_EXPORTS). Modules a task migrates into
 * a planner's direct imports are added to EXTRA below in that task.
 */
const src = fileURLToPath(new URL("../../src/", import.meta.url));
const plannerDir = join(src, "write", "planners");
/** A path under src/, spelled with "/" on every platform (the keys below). */
const fromSrc = (path: string) => relative(src, path).split(sep).join("/");
// Task 10a: reopen-workflow.ts reads the archive only through thunks the reopen planner passes.
// Task 10b: close-workflow.ts (planOpenClose) reads only through its services.
// Task 10c: criteria-source.ts (planCriteriaMove) reads the archive only through the thunk the planner passes;
// compaction.ts (planCloseNoteArchive, closeNoteMoveProblem) and drop.ts (freedIds) do no IO.
// Task 10d: compact-workflow.ts (planCompactCandidate) reads the archive only through the compact planner's snapshot.
// Task 13: archive-edit-plans.ts (planSectionCandidate, compactConservation) once reuseSnapshot
// moved into write/snapshot.ts; write/text.ts, the planners' shared text helpers (moved from commands/write-shared.ts).
const EXTRA: string[] = ["reopen-workflow.ts", "close-workflow.ts", "criteria-source.ts", "compaction.ts", "drop.ts", "compact-workflow.ts",
  "archive-edit-plans.ts", "write/text.ts", "write/refusals.ts", "write/noop.ts",
  // Final review: evidence-workflow.ts (planAllOpenEvidence) reads the archive only through the reader its caller passes.
  "evidence-workflow.ts",
  // Round 34: the batch close driver; everything it reads comes through the planner's snapshot.
  "write/close-batch.ts"];
/**
 * Exact problems one EXTRA module may keep. evidence-workflow.ts's
 * `testStage("plan-evidence-candidate")` is a test observation seam (it acts
 * only under ISSUEMD_TEST_HOOKS; round69-advice.test.ts counts candidates
 * with it) and reads no ledger, archive or input bytes, like the stage
 * checkParsedLedger names, which I7 allows transitively.
 */
const ALLOWED: Record<string, string[]> = { "evidence-workflow.ts": ["imports testStage from ./io.js"], "write/close-batch.ts": ["imports testStage from ../io.js"] };

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return walk(path);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [path] : [];
  });
}

const FORBIDDEN_MODULES = /^(?:node:)?(?:fs(?:\/promises)?|process|child_process|module)$|(?:^|\/)(?:io|lock|archive-file|archive-index)\.js$/;
/** The pure exports of a forbidden module a planner may import by value (I7 forbids only the IO). */
const PURE_EXPORTS: [RegExp, Set<string>][] = [
  [/(?:^|\/)archive-file\.js$/, new Set(["serializeArchiveFrame", "assertArchiveFrame", "payloadSha", "archiveNameOf", "findFrame", "sectionFrameTitle", "archiveFrameHeading", "framesAfterAppend",
    "archiveAfterAppend", "compatibilityFrameIdentities", "frameIdentityKey", "materializedFrameIdentities"])],
  [/(?:^|\/)io\.js$/, new Set(["joinDocument"])],
];
/**
 * IO functions a planner reaches only through its snapshot: those spec §13 I7
 * names, plus every IO function the snapshot wraps (the I7 list is not
 * exhaustive; Task 8 review). Matched by what an identifier resolves to
 * (purityProblems), so the snapshot's own methods
 * (`snap.archive().nextStampSeq(…)`) stay allowed.
 */
const FORBIDDEN_CALLS = [
  // spec §13 I7
  "archiveForCheck", "readArchiveOrProblem", "archiveForReservations", "readArchiveReservationFacts",
  "noteHistory", "readArchivedFrame", "prepareArchive", "prepareArchiveForPublish", "ledgerIdentity",
  "ledgerIdentityDigest", "localDate",
  // wrapped by src/write/snapshot.ts, or the readers those wrappers sit on
  "openLedger", "openWriteSnapshot", "readInputBytes", "readBodyFile", "readCriteriaFile", "nextStampSeq",
  "archiveBodyAdvice", "readArchiveFor", "loadFile",
  // Task 9b: body --to-archive and --from-manifest
  "reuseSnapshot", "prepareArchiveForSelection", "moveReservations", "materializedReservations",
  "captureManifest", "captureJsonManifest",
  // Task 10d: compact's manifest recheck
  "capturePlanManifestBytes",
  // Task 11: prune's archive lookup, and the S-I token a refusal names (it resolves the ledger identity)
  "prunableArchive", "applyToken", "ifUnchangedToken",
  // Task 12: expunge's --to target and adopt's --report probe, read through snap.peek
  "prepareExpungeTarget", "publishExpungeTarget", "resolveExpungeDestination", "reportTargetProblem",
  // Final review: the retryable refusal reads the current snapshot, the archive hint lstats the ledger (both snapshot methods now)
  "retryPreview", "currentSnapshot", "archiveNameHint",
];
/** Host globals a planner may not touch (the clock, the process, require, locale, reflection, the global object). */
const GLOBALS = new Set(["process", "Date", "require", "Intl", "Reflect", "globalThis", "global", "eval", "Function"]);
const USES = ["process", "new Date", "Date()", "Date.now", "Date", "require()", "require", "Intl", "Reflect", "globalThis", "global", "eval", "Function"];

/**
 * Round 74: the scan reads the TypeScript AST with a checker, not the text,
 * so comments and strings never count. An identifier is an IO function when
 * it resolves (through imports, re-exports, namespace members and
 * destructuring) to a module-level declaration named in FORBIDDEN_CALLS, or
 * when it is free (resolves to nothing) and so named; a local binding of
 * that name (a parameter, the thunk a caller passes) is not. A global is a
 * symbol declared only in declaration files (lib, @types) or not at all.
 */
const root = join(src, "..");
const options = ts.parseJsonConfigFileContent(ts.readConfigFile(join(root, "tsconfig.json"), ts.sys.readFile).config, ts.sys, root).options;
const parsed = new Map<string, ts.SourceFile | undefined>();
/** A program over `files` plus virtual modules (path → text); parsed real files are shared between programs. */
function program(files: string[], virtual = new Map<string, string>()): ts.Program {
  const host = ts.createCompilerHost(options);
  const { getSourceFile } = host;
  host.getSourceFile = (name, language) => virtual.has(name) ? ts.createSourceFile(name, virtual.get(name)!, language, true)
    : parsed.get(name) ?? parsed.set(name, getSourceFile(name, language)).get(name);
  host.fileExists = (name) => virtual.has(name) || ts.sys.fileExists(name);
  host.readFile = (name) => virtual.get(name) ?? ts.sys.readFile(name);
  return ts.createProgram([...files, ...virtual.keys()], { ...options, noEmit: true }, host);
}

const nameOf = (node: ts.Node) => (node as { name?: ts.Node }).name;
const moduleLevel = (decl: ts.Node) => !decl.getSourceFile().isDeclarationFile &&
  ((ts.isFunctionDeclaration(decl) || ts.isClassDeclaration(decl)) && ts.isSourceFile(decl.parent) ||
    ts.isVariableDeclaration(decl) && ts.isSourceFile(decl.parent.parent.parent));
/** The FORBIDDEN_CALLS name a symbol resolves to, if any. */
function ioName(checker: ts.TypeChecker, symbol: ts.Symbol | undefined): string | undefined {
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  const decl = symbol?.declarations?.find((decl) => moduleLevel(decl));
  const name = decl && nameOf(decl)?.getText();
  return name && FORBIDDEN_CALLS.includes(name) ? name : undefined;
}
/** The members of a module object (a namespace import, an `await import(…)` value), or undefined. */
function moduleMembers(checker: ts.TypeChecker, node: ts.Expression): ts.Symbol[] | undefined {
  let symbol = checker.getSymbolAtLocation(node);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  if (symbol && symbol.flags & ts.SymbolFlags.ValueModule) return checker.getExportsOfModule(symbol);
  const type = checker.getTypeAtLocation(node).symbol;
  return type && type.flags & ts.SymbolFlags.ValueModule ? checker.getExportsOfModule(type) : undefined;
}
/** A member or key name: never free, an IO function only when it resolves to one (`shared.loadFile`). */
const memberName = (id: ts.Identifier) => {
  const parent = id.parent;
  return (ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent) || ts.isMethodDeclaration(parent) ||
      ts.isPropertySignature(parent) || ts.isMethodSignature(parent) || ts.isAccessor(parent) || ts.isEnumMember(parent)) && parent.name === id ||
    ts.isBindingElement(parent) && parent.propertyName === id || ts.isLabeledStatement(parent) || ts.isBreakOrContinueStatement(parent);
};

/** Every way a source file breaks the rule, one line each. */
export function purityProblems(file: ts.SourceFile, checker: ts.TypeChecker): string[] {
  const imports = new Set<string>();
  const names = new Set<string>();
  const uses = new Set<string>();
  const moduleProblem = (spec: string, typeOnly: boolean, named: readonly (ts.ImportSpecifier | ts.ExportSpecifier)[] | undefined, whole: boolean) => {
    if (typeOnly || !FORBIDDEN_MODULES.test(spec)) return;
    const pure = PURE_EXPORTS.find(([module]) => module.test(spec))?.[1];
    if (!pure || whole || !named) return void imports.add(`imports ${spec}`);
    const impure = named.filter((element) => !element.isTypeOnly).map((element) => (element.propertyName ?? element.name).text).filter((name) => !pure.has(name));
    if (impure.length > 0) imports.add(`imports ${impure.join(", ")} from ${spec}`);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      moduleProblem(node.moduleSpecifier.text, !!clause?.isTypeOnly, bindings && ts.isNamedImports(bindings) ? bindings.elements : undefined, !clause || !!clause.name);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      moduleProblem(node.moduleSpecifier.text, node.isTypeOnly, node.exportClause && ts.isNamedExports(node.exportClause) ? node.exportClause.elements : undefined, !node.exportClause);
    } else if (ts.isExternalModuleReference(node) && ts.isStringLiteral(node.expression)) {
      moduleProblem(node.expression.text, false, undefined, true);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      moduleProblem(node.arguments[0].text, false, undefined, true);
    }
    // `ns["loadFile"]`, `m[k]` with a literal-typed key: the member it names.
    if (ts.isElementAccessExpression(node)) {
      const key = checker.getTypeAtLocation(node.argumentExpression);
      const name = ioName(checker, key.isStringLiteral() ? checker.getTypeAtLocation(node.expression).getProperty(key.value) : undefined);
      if (name) names.add(name);
    }
    if ((ts.isImportSpecifier(node) || ts.isExportSpecifier(node)) && !node.isTypeOnly && !(ts.isImportSpecifier(node) && node.parent.parent.isTypeOnly)) {
      const imported = (node.propertyName ?? node.name).text;
      if (FORBIDDEN_CALLS.includes(imported)) names.add(imported);
    } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const key = node.propertyName ?? node.name;
      const property = ts.isIdentifier(key) ? checker.getTypeAtLocation(node.parent).getProperty(key.text) : undefined;
      const name = ioName(checker, property);
      if (name) names.add(name);
    } else if (ts.isIdentifier(node) && !ts.isPartOfTypeNode(node) && !ts.isImportSpecifier(node.parent) && !ts.isExportSpecifier(node.parent)) {
      const symbol = ts.isShorthandPropertyAssignment(node.parent) ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
      const member = memberName(node);
      const name = symbol ? ioName(checker, symbol) : !member && FORBIDDEN_CALLS.includes(node.text) ? node.text : undefined;
      if (name) names.add(name);
      // A module object used whole (`Object.values(ns)`, `f(ns)`, `ns[k]` with an open key) hands out its IO functions.
      const parent = node.parent;
      const named = (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent) && checker.getTypeAtLocation(parent.argumentExpression).isStringLiteral()) &&
        parent.expression === node;
      // Destructuring by key names members too (the binding rule resolves each); a `...rest` takes them all.
      const destructured = ts.isVariableDeclaration(parent) && parent.initializer === node && ts.isObjectBindingPattern(parent.name) &&
        parent.name.elements.every((element) => !element.dotDotDotToken);
      if (!member && !named && !destructured && !(ts.isVariableDeclaration(parent) && parent.name === node) && !ts.isNamespaceImport(parent)) {
        for (const io of moduleMembers(checker, node)?.map((symbol) => ioName(checker, symbol)) ?? []) if (io) names.add(io);
      }
      if (!member && GLOBALS.has(node.text) && (!symbol || symbol.declarations?.every((decl) => decl.getSourceFile().isDeclarationFile))) {
        // Date: its pure statics (`Date.parse`, `Date.UTC`) and `instanceof Date` stay allowed; every other use reads the clock or hands it on.
        const key = ts.isPropertyAccessExpression(parent) ? parent.name.text
          : ts.isElementAccessExpression(parent) && ts.isStringLiteralLike(parent.argumentExpression) ? parent.argumentExpression.text : undefined;
        if (node.text === "Date") {
          if (ts.isNewExpression(parent) && parent.expression === node) uses.add("new Date");
          else if (ts.isCallExpression(parent) && parent.expression === node) uses.add("Date()");
          else if ((ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && parent.expression === node) {
            if (key === undefined || key === "now") uses.add("Date.now");
          } else if (!(ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && parent.right === node)) uses.add("Date");
        } else if (node.text === "require") {
          uses.add(ts.isCallExpression(parent) && parent.expression === node ? "require()" : "require");
        } else uses.add(node.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return [...imports, ...FORBIDDEN_CALLS.filter((name) => names.has(name)).map((name) => `names ${name}`),
    ...USES.filter((what) => uses.has(what)).map((what) => `uses ${what}`)];
}
/** The problems of each text, as a module in src/write/planners/ (so `../../io.js` is the real one). */
function problemsOf(texts: string[]): string[][] {
  // Spelled the way TypeScript asks the host for files: with "/" on every platform.
  const paths = texts.map((_, at) => join(plannerDir, `__purity_probe_${at}.ts`).split(sep).join("/"));
  const probes = program([], new Map(paths.map((path, at) => [path, `${texts[at]}\nexport {};\n`])));
  return paths.map((path) => purityProblems(probes.getSourceFile(path)!, probes.getTypeChecker()));
}

test("the write planners exist", () => {
  expect(walk(plannerDir).map(fromSrc).sort()).toEqual(expect.arrayContaining([
    "write/planners/body.ts", "write/planners/issue.ts", "write/planners/criteria.ts", "write/planners/close.ts",
    "write/planners/compact.ts", "write/planners/sync.ts", "write/planners/maintenance.ts", "write/planners/adopt.ts",
  ]));
});

test("write planners do no IO of their own", () => {
  const files = [...walk(plannerDir), ...EXTRA.map((name) => join(src, name))];
  const planners = program(files);
  const problems = files.flatMap((path) => purityProblems(planners.getSourceFile(path)!, planners.getTypeChecker())
    .filter((problem) => !ALLOWED[fromSrc(path)]?.includes(problem)).map((problem) => `${fromSrc(path)} ${problem}`));
  expect(problems).toEqual([]);
});

test("the purity scan catches what it forbids", () => {
  const cases: [string, boolean][] = [];
  const want = (text: string, caught: boolean) => void cases.push([text, caught]);
  // Modules, in every import form and both quote styles.
  for (const spec of ["node:fs", "fs", "fs/promises", "node:fs/promises", "node:process", "process", "node:child_process", "../../io.js", "../../lock.js", "../../archive-index.js"]) {
    want(`import { x } from "${spec}";`, true);
    want(`import { x } from '${spec}';`, true);
    want(`import * as x from "${spec}";`, true);
    want(`import x from "${spec}";`, true);
    want(`import "${spec}";`, true);
    want(`const x = await import('${spec}');`, true);
    want(`export { x } from "${spec}";`, true);
    want(`import type { X } from "${spec}";`, false);
  }
  want(`import {\n  readFileSync,\n} from "node:fs";`, true);
  want(`const fs = require("node:fs");`, true);
  want(`const fs = require('fs');`, true);
  // archive-file.js: types and the pure allowlist only.
  want(`import { payloadSha, serializeArchiveFrame, archiveNameOf } from "../../archive-file.js";`, false);
  want(`import { payloadSha, type ParsedArchive } from "../../archive-file.js";`, false);
  want(`import type { ParsedArchive } from '../../archive-file.js';`, false);
  want(`import { payloadSha, readArchiveFor } from "../../archive-file.js";`, true);
  want(`import { readArchiveFor as pure } from '../../archive-file.js';`, true);
  want(`import * as archive from "../../archive-file.js";`, true);
  // io.js: joinDocument only.
  want(`import { joinDocument } from "../../io.js";`, false);
  want(`import { joinDocument, readRaw } from "../../io.js";`, true);
  want(`import { testStage } from '../../io.js';`, true);
  // An option key that shares a forbidden name is not a call.
  want(`const o = { reuseSnapshot: snapshot.prepared };`, false);
  want(`const o = { a, reuseSnapshot: x };`, false);
  want(`const o = { reuseSnapshot: reuseSnapshot(path, ledger) };`, true);
  want(`const o = x ? reuseSnapshot : y;`, true);
  // Modules that only share a name prefix are not forbidden.
  want(`import { x } from "../../archive-index-config.js";`, false);
  want(`import { x } from "../../edit-plan.js";`, false);
  want(`import { x } from "../../fs-helpers.js";`, false);
  // The IO functions, wherever they are imported from, as free identifiers
  // only: a snapshot method of the same name is the sanctioned path.
  for (const name of FORBIDDEN_CALLS) {
    want(`import { ${name} } from "../../anything.js";`, true);
    want(`import { ${name} as pure } from "../../anything.js";`, true);
    want(`const y = ${name}(file);`, true);
    want(`const y = [${name}][0];`, true);
    want(`const y = snap.archive().${name}(ledger);`, false);
    want(`const y = snap?.${name}(ledger);`, false);
    want(`const y = $${name};`, false);
  }
  want(`const y = ledgerIdentityDigestish;`, false);
  want(`const y = snap.identity();`, false);
  // The environment, the process and the clock.
  want(`process.env.X`, true);
  want(`process["env"].X`, true);
  want(`process['env']`, true);
  want(`process?.env`, true);
  want(`process.cwd()`, true);
  want(`new Date()`, true);
  want(`new Date`, true);
  want(`const d = Date();`, true);
  want(`Date.now()`, true);
  want(`const d = snap.dates().today;`, false);
  want(`const { processed } = x; const toDate = 1;`, false);
  // The host's locale, reflection and global object, as free identifiers only.
  want(`new Intl.DateTimeFormat().format(x)`, true);
  want(`Reflect.get(x, "y")`, true);
  want(`globalThis["process"]`, true);
  want(`const y = snap.Intl; const myReflect = 1; const globalThisy = 2;`, false);
  const found = problemsOf(cases.map(([text]) => text));
  expect(cases.filter(([, caught], at) => found[at]!.length > 0 !== caught).map(([text, caught]) => `${caught ? "missed" : "flagged"}: ${text}`)).toEqual([]);
});

test("the scan reads code: comments, strings and local bindings are not IO; aliases of an IO function are", () => {
  const [comment, property, renamed, dynamic, wrapped, thunk] = problemsOf([
    `// loadFile(x), process.env and new Date() in a comment\nexport const s = "reuseSnapshot(x) process.env Date.now() require('fs')";`,
    `import * as shared from "../../cli-shared.js";\nexport const read = (p: string) => shared.loadFile(p);`,
    `import * as shared from "../../cli-shared.js";\nconst { loadFile: read } = shared;\nexport const r = read;`,
    `export async function f() { const { loadFile: read } = await import("../../cli-shared.js"); return read; }`,
    `import { loadFile as lf } from "../../cli-shared.js";\nexport const wrap = { go: (p: string) => lf(p) };`,
    `export function plan(loadFile: (p: string) => string, localDate: string) { return loadFile(localDate); }`,
  ]);
  expect(comment).toEqual([]);
  expect(property).toEqual(["names loadFile"]);
  expect(renamed).toEqual(["names loadFile"]);
  expect(dynamic).toEqual(["names loadFile"]);
  expect(wrapped).toEqual(["names loadFile"]);
  // A parameter is a thunk the caller passes (the sanctioned way in), not the IO function.
  expect(thunk).toEqual([]);
});

test("element access, global.*, eval, createRequire and aliases of the host are caught (round 74 review)", () => {
  const cases: [string, string[]][] = [
    [`import * as shared from "../../cli-shared.js";\nexport const r = (p: string) => shared["loadFile"](p);`, ["names loadFile"]],
    [`export async function f() { const m = await import("../../cli-shared.js"); return m["loadFile"]; }`, ["names loadFile"]],
    [`export const e = global.process.env;`, ["uses global"]],
    [`export const t = global.Date.now();`, ["uses global"]],
    [`import { createRequire } from "node:module";\nexport const req = createRequire(import.meta.url);`, ["imports node:module"]],
    [`export const e = eval("process.env");`, ["uses eval"]],
    [`const D = Date;\nexport const d = new D();`, ["uses Date"]],
    [`const req = require;\nexport const fs = req("node:fs");`, ["uses require"]],
    [`export const t = Date["now"]();`, ["uses Date.now"]],
    [`import * as shared from "../../cli-shared.js";\nexport const all = Object.values(shared);`, ["names loadFile"]],
    [`import * as shared from "../../cli-shared.js";\nconst k = "loadFile" as const;\nexport const r = shared[k];`, ["names loadFile"]],
    // Still allowed: pure Date statics, instanceof, a member of an IO module that is not IO, a local named global.
    [`export const d = Date.parse("2026-01-01") + Date.UTC(2026, 0); export const isDate = (x: unknown) => x instanceof Date;`, []],
    [`import * as shared from "../../cli-shared.js";\nexport const o = shared.OPTIONS;`, []],
    [`export function f(global: { x: number }) { return global.x; }`, []],
  ];
  const found = problemsOf(cases.map(([text]) => text));
  expect(cases.map(([text], at) => [text, found[at]!.filter((problem) => !/^names (?!loadFile)/.test(problem))])).toEqual(cases);
});
