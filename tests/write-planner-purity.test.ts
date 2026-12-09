import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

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
const src = new URL("../src/", import.meta.url).pathname;
const plannerDir = join(src, "write", "planners");
// Task 10a: reopen-workflow.ts reads the archive only through thunks the reopen planner passes.
// Task 10b: close-workflow.ts (planOpenClose, planCloseBatchSteps) reads only through its services.
// Task 10c: criteria-source.ts (planCriteriaMove) reads the archive only through the thunk the planner passes;
// compaction.ts (planCloseNoteArchive, closeNoteMoveProblem) and drop.ts (freedIds) do no IO.
// Task 10d: compact-workflow.ts (planCompactCandidate) reads the archive only through the compact planner's snapshot.
// Task 13: archive-edit-plans.ts (planCriteriaBatch, planSectionCandidate, compactConservation) once reuseSnapshot
// moved into write/snapshot.ts; write/text.ts, the planners' shared text helpers (moved from commands/write-shared.ts).
const EXTRA: string[] = ["reopen-workflow.ts", "close-workflow.ts", "criteria-source.ts", "compaction.ts", "drop.ts", "compact-workflow.ts",
  "archive-edit-plans.ts", "write/text.ts", "write/refusals.ts", "write/noop.ts",
  // Final review: evidence-workflow.ts (planAllOpenEvidence) reads the archive only through the reader its caller passes.
  "evidence-workflow.ts"];
/**
 * Exact problems one EXTRA module may keep. evidence-workflow.ts's
 * `testStage("plan-evidence-candidate")` is a test observation seam (it acts
 * only under ISSUEMD_TEST_HOOKS; round69-advice.test.ts counts candidates
 * with it) and reads no ledger, archive or input bytes, like the stage
 * checkParsedLedger names, which I7 allows transitively.
 */
const ALLOWED: Record<string, string[]> = { "evidence-workflow.ts": ["imports testStage from ./io.js"] };

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return walk(path);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [path] : [];
  });
}

const FORBIDDEN_MODULES = /^(?:node:)?(?:fs(?:\/promises)?|process|child_process)$|(?:^|\/)(?:io|lock|archive-file|archive-index)\.js$/;
/** The pure exports of a forbidden module a planner may import by value (I7 forbids only the IO). */
const PURE_EXPORTS: [RegExp, Set<string>][] = [
  [/(?:^|\/)archive-file\.js$/, new Set(["serializeArchiveFrame", "payloadSha", "archiveNameOf", "findFrame", "sectionFrameTitle", "archiveHolders", "archiveCopyFix", "framesAfterAppend"])],
  [/(?:^|\/)io\.js$/, new Set(["joinDocument"])],
];
/**
 * IO functions a planner reaches only through its snapshot: those spec §13 I7
 * names, plus every IO function the snapshot wraps (the I7 list is not
 * exhaustive; Task 8 review). Matched as free identifiers, so the snapshot's
 * own methods (`snap.archive().nextStampSeq(…)`) stay allowed.
 */
const FORBIDDEN_CALLS = [
  // spec §13 I7
  "archiveForCheck", "readArchiveOrProblem", "onceArchive", "archiveForReservations", "readArchiveReservationFacts",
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
const freeIdentifier = (name: string) => new RegExp(`(?<![.\\w$])${name}(?![\\w$])`, "g");
/** `{ reuseSnapshot: x }` names an option, not the function: a key after `{` or `,` followed by `:`. */
const isObjectKey = (text: string, at: number, name: string) =>
  /[{,]\s*$/.test(text.slice(Math.max(0, at - 200), at)) && /^\s*:/.test(text.slice(at + name.length));
const FORBIDDEN_TEXT: [RegExp, string][] = [
  [/\bprocess\s*(?:\?\.|\.|\[)/, "process"],
  [/\bnew\s+Date\b/, "new Date"],
  [/\bDate\s*\(/, "Date()"],
  [/\bDate\s*\.\s*now\b/, "Date.now"],
  [/\brequire\s*\(/, "require()"],
  // Round 73 fix wave: no planner needs them; each reaches the host (locale,
  // reflection, the global object, and through it process) past the rules above.
  // (Not freeIdentifier's global regex: `test` on it would keep lastIndex between files.)
  ...["Intl", "Reflect", "globalThis"].map((name): [RegExp, string] => [new RegExp(freeIdentifier(name).source), name]),
];

const STATIC_IMPORT = /(?:^|[;\n}])\s*(import|export)\s+(type\s+)?([^;'"]*?)\s*from\s*(["'])([^"']+)\4/g;
const SIDE_EFFECT_IMPORT = /(?:^|[;\n])\s*import\s*(["'])([^"']+)\1/g;
const DYNAMIC_IMPORT = /\bimport\s*\(\s*(["'`])([^"'`]+)\1/g;

/** Every way the text breaks the rule, one line each. */
export function purityProblems(text: string): string[] {
  const problems: string[] = [];
  for (const match of text.matchAll(STATIC_IMPORT)) {
    const [, , typeOnly, bindings, , spec] = match as unknown as [string, string, string | undefined, string, string, string];
    if (typeOnly || !FORBIDDEN_MODULES.test(spec)) continue;
    const pure = PURE_EXPORTS.find(([module]) => module.test(spec))?.[1];
    if (pure) {
      const named = /^\{([\s\S]*)\}$/.exec(bindings.trim());
      if (named) {
        const values = named[1]!.split(",").map((part) => part.trim()).filter(Boolean)
          .filter((part) => !/^type\s/.test(part)).map((part) => part.split(/\s+as\s+/)[0]!.trim());
        const impure = values.filter((name) => !pure.has(name));
        if (impure.length > 0) problems.push(`imports ${impure.join(", ")} from ${spec}`);
        continue;
      }
    }
    problems.push(`imports ${spec}`);
  }
  for (const match of text.matchAll(SIDE_EFFECT_IMPORT)) if (FORBIDDEN_MODULES.test(match[2]!)) problems.push(`imports ${match[2]}`);
  for (const match of text.matchAll(DYNAMIC_IMPORT)) if (FORBIDDEN_MODULES.test(match[2]!)) problems.push(`imports ${match[2]}`);
  for (const name of FORBIDDEN_CALLS) {
    if ([...text.matchAll(freeIdentifier(name))].some((match) => !isObjectKey(text, match.index!, name))) problems.push(`names ${name}`);
  }
  for (const [pattern, what] of FORBIDDEN_TEXT) if (pattern.test(text)) problems.push(`uses ${what}`);
  return problems;
}

test("the write planners exist", () => {
  expect(walk(plannerDir).map((path) => relative(src, path)).sort()).toEqual(expect.arrayContaining([
    "write/planners/body.ts", "write/planners/issue.ts", "write/planners/criteria.ts", "write/planners/close.ts",
    "write/planners/compact.ts", "write/planners/sync.ts", "write/planners/maintenance.ts", "write/planners/adopt.ts",
  ]));
});

test("write planners do no IO of their own", () => {
  const files = [...walk(plannerDir), ...EXTRA.map((name) => join(src, name))];
  const problems = files.flatMap((path) => purityProblems(readFileSync(path, "utf8"))
    .filter((problem) => !ALLOWED[relative(src, path)]?.includes(problem)).map((problem) => `${relative(src, path)} ${problem}`));
  expect(problems).toEqual([]);
});

test("the purity scan catches what it forbids", () => {
  const caught = (text: string) => purityProblems(text).length > 0;
  // Modules, in every import form and both quote styles.
  for (const spec of ["node:fs", "fs", "fs/promises", "node:fs/promises", "node:process", "process", "node:child_process", "../../io.js", "../../lock.js", "../../archive-index.js"]) {
    expect(caught(`import { x } from "${spec}";`), spec).toBe(true);
    expect(caught(`import { x } from '${spec}';`), spec).toBe(true);
    expect(caught(`import * as x from "${spec}";`), spec).toBe(true);
    expect(caught(`import x from "${spec}";`), spec).toBe(true);
    expect(caught(`import "${spec}";`), spec).toBe(true);
    expect(caught(`const x = await import('${spec}');`), spec).toBe(true);
    expect(caught(`export { x } from "${spec}";`), spec).toBe(true);
    expect(caught(`import type { X } from "${spec}";`), spec).toBe(false);
  }
  expect(caught(`import {\n  readFileSync,\n} from "node:fs";`)).toBe(true);
  expect(caught(`const fs = require("node:fs");`)).toBe(true);
  expect(caught(`const fs = require('fs');`)).toBe(true);
  // archive-file.js: types and the pure allowlist only.
  expect(caught(`import { payloadSha, serializeArchiveFrame, archiveNameOf } from "../../archive-file.js";`)).toBe(false);
  expect(caught(`import { payloadSha, type ParsedArchive } from "../../archive-file.js";`)).toBe(false);
  expect(caught(`import type { ParsedArchive } from '../../archive-file.js';`)).toBe(false);
  expect(caught(`import { payloadSha, readArchiveFor } from "../../archive-file.js";`)).toBe(true);
  expect(caught(`import { readArchiveFor as pure } from '../../archive-file.js';`)).toBe(true);
  expect(caught(`import * as archive from "../../archive-file.js";`)).toBe(true);
  // io.js: joinDocument only.
  expect(caught(`import { joinDocument } from "../../io.js";`)).toBe(false);
  expect(caught(`import { joinDocument, readRaw } from "../../io.js";`)).toBe(true);
  expect(caught(`import { testStage } from '../../io.js';`)).toBe(true);
  // An option key that shares a forbidden name is not a call.
  expect(caught(`const o = { reuseSnapshot: snapshot.prepared };`)).toBe(false);
  expect(caught(`const o = { a, reuseSnapshot: x };`)).toBe(false);
  expect(caught(`const o = { reuseSnapshot: reuseSnapshot(path, ledger) };`)).toBe(true);
  expect(caught(`const o = x ? reuseSnapshot : y;`)).toBe(true);
  // Modules that only share a name prefix are not forbidden.
  expect(caught(`import { x } from "../../archive-index-config.js";`)).toBe(false);
  expect(caught(`import { x } from "../../edit-plan.js";`)).toBe(false);
  expect(caught(`import { x } from "../../fs-helpers.js";`)).toBe(false);
  // The IO functions, wherever they are imported from, as free identifiers
  // only: a snapshot method of the same name is the sanctioned path.
  for (const name of FORBIDDEN_CALLS) {
    expect(caught(`import { ${name} } from "../../anything.js";`), name).toBe(true);
    expect(caught(`import { ${name} as pure } from "../../anything.js";`), name).toBe(true);
    expect(caught(`const y = ${name}(file);`), name).toBe(true);
    expect(caught(`const y = [${name}][0];`), name).toBe(true);
    expect(caught(`const y = snap.archive().${name}(ledger);`), name).toBe(false);
    expect(caught(`const y = snap?.${name}(ledger);`), name).toBe(false);
    expect(caught(`const y = $${name};`), name).toBe(false);
  }
  expect(caught(`const y = ledgerIdentityDigestish;`)).toBe(false);
  expect(caught(`const y = snap.identity();`)).toBe(false);
  // The environment, the process and the clock.
  expect(caught(`process.env.X`)).toBe(true);
  expect(caught(`process["env"].X`)).toBe(true);
  expect(caught(`process['env']`)).toBe(true);
  expect(caught(`process?.env`)).toBe(true);
  expect(caught(`process.cwd()`)).toBe(true);
  expect(caught(`new Date()`)).toBe(true);
  expect(caught(`new Date`)).toBe(true);
  expect(caught(`const d = Date();`)).toBe(true);
  expect(caught(`Date.now()`)).toBe(true);
  expect(caught(`const d = snap.dates().today;`)).toBe(false);
  expect(caught(`const { processed } = x; const toDate = 1;`)).toBe(false);
  // The host's locale, reflection and global object, as free identifiers only.
  expect(caught(`new Intl.DateTimeFormat().format(x)`)).toBe(true);
  expect(caught(`Reflect.get(x, "y")`)).toBe(true);
  expect(caught(`globalThis["process"]`)).toBe(true);
  expect(caught(`const y = snap.Intl; const myReflect = 1; const globalThisy = 2;`)).toBe(false);
});
