import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Layering ratchet for the #286 split (docs/superpowers/specs/
 * 2026-12-06-issuemd-286-document-index-and-cli-layers-design.md).
 *
 * `cli.ts` is moving out into leaf modules a slice at a time. Two properties
 * keep that honest without pinning a line count that would fail on every
 * unrelated edit:
 *
 * 1. The extracted modules never import `cli.ts` back (that would recreate
 *    the monolith through a cycle) and never perform file writes.
 * 2. `cli.ts` only shrinks. The ceiling is the size right after the current
 *    slice; a slice that moves code out must lower it in the same commit.
 */
const root = fileURLToPath(new URL("../../src/", import.meta.url));

function read(name: string): string {
  return readFileSync(join(root, name), "utf8");
}

function importsOf(text: string): string[] {
  return [...text.matchAll(/from "\.\/([a-z0-9/-]+)\.js"/g)].map((match) => match[1]!);
}

/**
 * `archive-index.ts` is the one extracted module allowed to write: its whole
 * job is `<archive>.idx`, it never touches a ledger or archive file, and only
 * the publish path calls its writer. The allowlist below pins the exact APIs
 * and the exact targets so it cannot grow into a general writer.
 */
const LEAF_MODULES = ["cli-help.ts", "cli-format.ts", "cli-result.ts", "marker-guard.ts", "document-index.ts", "cli-shared.ts", "body-scope.ts", "archive-index.ts", "archive-index-bridge.ts", "archive-index-config.ts", "archive-index-source.ts", "ledger-facts.ts"];
// `commands/read.ts` is gated by tests/read-commands.test.ts on the emitted JS:
// it lives one directory down, so `importsOf` (which only reads "./…") is blind
// to it, and the real requirement there is a resolved import graph, not a name.
const WRITE_ALLOWLIST: Record<string, RegExp> = {
  "archive-index.ts": /^(?:writeFileSync|renameSync|rmSync)$/m,
};

test("the extracted CLI modules are leaves: no import of cli.ts, no file writes", () => {
  for (const name of LEAF_MODULES) {
    const text = read(name);
    expect({ name, importsCli: importsOf(text).includes("cli") }).toEqual({ name, importsCli: false });
    const writes = /(writeFileSync|appendFileSync|createWriteStream|sidecar-write)/.test(text);
    const allowed = WRITE_ALLOWLIST[name]?.test(text) ?? false;
    expect({ name, writes: writes && !allowed }).toEqual({ name, writes: false });
  }
  // The index module must never reach the ledger/archive writers by name.
  const indexText = read("archive-index.ts");
  expect({ writesLedgerIo: /sidecar-write|writeAtomically|publishFrames/.test(indexText) }).toEqual({ writesLedgerIo: false });
});

test("the write executor and its planners import nothing from the command layer", () => {
  // Round 73 Task 13: src/write/** is below src/commands/**; the commands lend
  // what a planner needs (ApplyPolicy.peek, inputs), never the reverse.
  const walk = (dir: string): string[] => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(`${dir}/${entry.name}`) : entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [`${dir}/${entry.name}`] : []);
  const offenders = walk("write").filter((name) => /from "(?:\.\.\/)+commands\/|import\("(?:\.\.\/)+commands\//.test(read(name)));
  expect(offenders).toEqual([]);
});

test("cli.ts only shrinks (lower the ceiling in the commit that moves code out)", () => {
  // `split` leaves a trailing empty element; count real lines so the number
  // here matches `wc -l`.
  const text = read("cli.ts");
  const lines = text.endsWith("\n") ? text.split("\n").length - 1 : text.split("\n").length;
  // 8,228 after round 61; round 62 moved the option table, 15 helpers to
  // cli-shared.ts and the six read verbs to commands/read.ts; round 64 made
  // the read module load lazily. Round 67 moved the write engine to
  // cli-commit.ts, the preview helpers to cli-preview.ts and every write verb
  // to commands/write.ts: cli.ts is now dispatch, exit codes and the envelope.
  // Round 68 split commands/write.ts into one module per verb family.
  const CEILING = 400;
  expect({ lines, overCeiling: lines > CEILING }).toEqual({ lines, overCeiling: false });
});

test("no write family module grows past its ceiling", () => {
  // Round 68 ceilings: measured size + ~5%. Lower one in the commit that
  // shrinks a module; raising one needs a reason in the commit message.
  const CEILINGS: Record<string, number> = {
    // Round 73 Task 13: the planners moved to src/write/**; the ceilings follow the command modules down (measured + ~5%).
    // Task 13b: write-shared.ts gained the plan-token verbs' shared refusals (+10); the rest went down.
    // First run (2026-12-19): new sets the start-ledger context (+4); adopt parses --status-class (+15).
    "commands/body.ts": 213, "commands/close.ts": 336, "commands/maintenance.ts": 183, "commands/issue-edit.ts": 168,
    "commands/write-shared.ts": 53, "commands/criteria.ts": 163, "commands/adopt.ts": 65, "body-advice.ts": 152,
    // Ledger-argument placeholder: executor.ts gained the guard that no LEDGER reaches a file (+11), cli-commit.ts its import (+1).
    // Q2′ (2026-12-18): the executor proves new archive markers (+3), the gate refuses introduced integrity warnings (+14).
    // First run (2026-12-19): loadWritable hands an empty or missing ledger to src/start-ledger.ts (+8).
    "write/executor.ts": 600, "cli-commit.ts": 838,
    // Round 73 fix wave: the planner family modules and the snapshot (measured + ~10%).
    "write/planners/adopt.ts": 182, "write/planners/body.ts": 1271, "write/planners/close.ts": 955,
    // Round 26: ordered batch criteria additions and reviewed `narrow --add-item` add the shared append path and validation (+33).
    "write/planners/compact.ts": 196, "write/planners/criteria.ts": 270, "write/planners/issue.ts": 740,
    "write/planners/maintenance.ts": 235, "write/planners/sync.ts": 680, "write/planners/sync-criteria-items.ts": 280,
    // #406/#412 (2026-12-18): close.ts takes the caller's verb (+3); sync-criteria-items plans recorded rows on the legacy form and drops a framed items record (+40).
    // The closed-issue catalog write guard left the snapshot (-3).
    "write/snapshot.ts": 387,
  };
  const over = Object.entries(CEILINGS).flatMap(([name, ceiling]) => {
    const text = read(name);
    const lines = text.endsWith("\n") ? text.split("\n").length - 1 : text.split("\n").length;
    return lines > ceiling ? [{ name, lines, ceiling }] : [];
  });
  expect(over).toEqual([]);
});

test("cli.ts does not re-implement the extracted helpers", () => {
  const text = read("cli.ts");
  for (const name of ["formatDiagnostics", "diagnosticJson", "diagnosticsField", "citedRowsField", "framesByKind", "structureNote", "criteriaCutNote", "unreadableNote", "unreadableHolding", "receiptIds", "acceptsJson", "commandHelp"]) {
    expect({ name, local: new RegExp(`^(?:export )?(?:async )?function ${name}\\b`, "m").test(text) }).toEqual({ name, local: false });
  }
});

test("each extracted module exports the code it moved, not a re-export shell", () => {
  // Source-level on purpose: `.dist-test` is a build artifact and may be stale
  // when a single test file is run outside `npm test`.
  const expected: Record<string, string[]> = {
    "cli-help.ts": ["export const COMMANDS", "export function acceptsJson", "export function commandHelp", "export const HELP"],
    "cli-format.ts": ["export function formatDiagnostics", "export function diagnosticsField", "export function receiptIds"],
    "cli-result.ts": ["export type CliResult", "export function ok", "export function err"],
    "marker-guard.ts": ["export function lostArchiveMarkers", "export function markerLossRefusal"],
    "document-index.ts": ["export function rowCovering", "export function bodyBlocksFor"],
    "cli-envelope.ts": ["export function renderEnvelope", "export function jsonPayload"],
    "cli-shared.ts": ["export function mergeListFilters", "export const OPTIONS", "export function loadFile", "export type Values", "export function statusCategory"],
    "ledger-facts.ts": ["export const PROJECTIONS", "export function noteProjection", "export function projectionStats"],
    "cli-preview.ts": ["export type ApplyMode", "function nextCommandFor", "export type RunContext", "export function withInputSnapshot"],
    "cli-commit.ts": ["export function gateCandidate", "export function withLedgerLock"],
    "write/executor.ts": ["export function executeWrite", "function commitLedgerOnly", "function commitWithFrames"],
    "commands/close.ts": ["export function cmdClose", "export function cmdCompact", "export function cmdSection"],
    "commands/body.ts": ["export function cmdBody"],
    "commands/criteria.ts": ["export function cmdCriteria", "export function cmdNarrow"],
    "commands/issue-edit.ts": ["export function cmdNew", "export function cmdRename", "export function cmdCell", "export function cmdLimits", "export function cmdReopen", "export function cmdSplit"],
    "commands/maintenance.ts": ["export function cmdPrune", "export function cmdExpunge", "export function cmdUnlock"],
    "commands/sync.ts": ["export function cmdSync"],
    "commands/adopt.ts": ["export function cmdAdopt"],
    "body-advice.ts": ["export function checkBodyAdvice", "export function archiveBodyAdvice", "export function validateEvidenceMove"],
    "local-date.ts": ["export function localDate"],
    "body-scope.ts": ["export function fencesOf", "export function visibilityOf"],
    "archive-index.ts": ["export function writeArchiveIndex", "export function readIndexedFrame"],
    "archive-index-source.ts": ["export class IndexFallback", "export function indexedCheckSource"],
  };
  for (const [name, needles] of Object.entries(expected)) {
    const text = read(name);
    for (const needle of needles) {
      // A needle without `export` names module-private code (de-exported in
      // round 74): it must start a line, so an exported declaration of the
      // same name does not satisfy it.
      const present = needle.startsWith("export ") ? text.includes(needle)
        : new RegExp(`^${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "m").test(text);
      expect({ name, needle, present }).toEqual({ name, needle, present: true });
    }
  }
});

test("the shared fixture helper stays out of the build", () => {
  // The test kit lives in tests/kit.ts: tsconfig builds only bin/** and src/**,
  // and no runtime module may import it.
  const config = JSON.parse(readFileSync(new URL("../../tsconfig.json", import.meta.url), "utf8")) as { include: string[] };
  const runtime = readdirSync(new URL("../../src/", import.meta.url)).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"));
  expect({
    built: config.include.filter((glob) => glob.startsWith("tests")),
    importers: runtime.filter((name) => read(name).includes("tests/kit")),
  }).toEqual({ built: [], importers: [] });
});

test("only io.ts names the in-process test hook in runtime code", () => {
  // Round 74 final review: the hook setter is for tests (and the golden
  // harvest, which reads the installed hook through the value it returns);
  // src/io.ts exports no other test-only accessor, and no runtime module
  // outside io.ts may call it.
  const walk = (dir: string): string[] => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(`${dir}/${entry.name}`) : entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [`${dir}/${entry.name}`.replace(/^\.\//, "")] : []);
  expect(walk(".").filter((name) => name !== "io.ts" && /__setTestHook|__currentTestHook/.test(read(name)))).toEqual([]);
  expect(read("io.ts")).not.toContain("__currentTestHook");
});


test("all active suites are named for a contract under a tests domain", () => {
  const suites = /\.test\.[cm]?[tj]s$/;
  const src = readdirSync(root, { recursive: true }).map(String);
  const testFiles = readdirSync(new URL("../", import.meta.url), { recursive: true }).map(String);
  const names = testFiles.map((file) => file.replaceAll("\\", "/"));
  expect(src.filter((name) => suites.test(name) || /(?:^|[/\\])round\d+.*\.json$/i.test(name))).toEqual([]);
  expect(names.filter((name) => suites.test(name) && !/^[a-z-]+\/[a-z0-9]+(?:-[a-z0-9]+)*\.test\.ts$/.test(name))).toEqual([]);
  expect(names.filter((name) => !name.startsWith("oracles/") && /(?:^|\/)round\d+(?:[.-]|$)/i.test(name))).toEqual([]);
});
