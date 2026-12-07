# Round 62 — LedgerFacts and read-command module: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the parse-derived projections one owner (`LedgerFacts`), move the seven read commands and their 13 remaining helpers out of `cli.ts` into `commands/read.ts`, and cut `check`'s last write-side dependency by injecting the W201 advice probe.

**Architecture:** `LedgerFacts` is a namespace over the existing per-projection `WeakMap`s with a test-only counter; each domain module keeps its public function as a thin wrapper so no caller changes. `commands/read.ts` holds the read verbs, `cli-shared.ts` gains the 13 read/write helpers, and `cli.ts` keeps dispatch plus the write verbs (S63 moves those). `cmdCheck` receives its advice function through `CheckInput`, so the read module never imports the write gate.

**Tech Stack:** TypeScript (Node 20+, no runtime deps), Bun test runner, `tsc --noEmit` typecheck.

**Spec:** `docs/superpowers/specs/2026-12-07-issuemd-286-round62-ledgerfacts-and-read-commands-design.md`

## Global Constraints

- Every CLI output must stay byte-identical: stdout, stderr, exit code, `--json` fields, diagnostic order, `nextCommand`, preview tokens.
- `cli.d.ts` stays byte-identical to `.superpowers/sdd/round60-baseline/build/src/cli.d.ts` (gate in `tests/layering.test.ts`).
- The package-root declaration closure (`src/index.d.ts`) must not change: every new module and symbol is `@internal` unless exported through `cli.ts` already.
- Never change ledger/archive/template formats, locks, fsync, or the archive-publish-before-ledger-replace order.
- Three real ledgers stay read-only: `check --json` byte-identical, SHA unchanged, no `.idx` written beside them. Read them from `/Users/biran/code/skills/orca/issuemd_dogfooding/issue-20261124.md` and `docs/handoff/handoff.md`.
- No new runtime dependencies, daemons or databases.
- Every extracted module is a leaf by the `tests/layering.test.ts` rule: no import of `cli.ts`, no file writes (except the existing `archive-index.ts` allowlist).
- Commit after each task. Do not `git push` until the whole round is verified (owner pre-authorized one push at the end).

## Review Focus

- A ledger the read commands open must produce identical bytes after the move — the 3,100-test suite plus `parity` 254 cases plus the three real ledgers.
- A read command must not pull `adopt.ts`, `expunge.ts`, `compact-workflow.ts`, `archive-edit-plans.ts`, `close-workflow.ts` or `reopen-workflow.ts` into its static import graph (new gate).
- `check`'s W201 advice text must be appended with the same `; ` separator and in the same body order; `tests/check-archive-probe.test.ts` opens/fullReads counts must not move.
- `check` with an archive that refuses writes (missing/foreign/hard-linked) must print the same compaction line and the same exit code.
- `LedgerFacts` must not answer differently from the function it replaces for a fresh line array (a slice gets its own entry, not a stale hit).
- `--version`/`--help` must not get slower; the new dynamic import must not change their output.

---

**执行状态（2026-12-07）：** Tasks 1–6 已实现并逐笔提交；偏差见 spec 的「实际结果」：
`LedgerFacts` 落地为注册表 + 计数器（不是物理搬迁缓存，避免运行时环）；`RunContext` 未搬；
`limits` 留在 `cli.ts`（它是双性动词）；S64 的写路径按需加载未达成，退回说明见 handoff。
Task 7 的验证已跑完：typecheck、3,115 tests、parity 254、declarations 15、growth-gate、真实台账逐字核对。

## File structure

| File | Responsibility |
|---|---|
| `src/ledger-facts.ts` (new) | Namespace over the 12 migratable projection caches + `stats()` counter; `@internal` |
| `src/ledger-facts.test.ts` (new) | Proves each projection returns the same value as its direct call and that a fresh array is a fresh entry |
| `src/commands/read.ts` (new) | The seven read verbs + read helpers (`loadFile`, the index-source readers, `compactionReport`, `checkBodyAdvice` becomes a parameter at the call site) — imports only `cli-shared`, domain and render modules |
| `src/commands/read-contract.test.ts` (new) | Static import-graph gate: read module never reaches a write module; no `cli.ts`; no file writes |
| `src/cli-shared.ts` (modify) | Gains the 13 read/write helpers plus `RunContext`, `Loaded`-free helpers that both sides use |
| `src/cli.ts` (modify) | Keeps dispatch, write verbs, commit engine, archive publishing; re-exports public symbols unchanged |
| `src/ledger-read-use-cases.ts` (modify) | `CheckInput` gains an optional `bodySizeAdvice` factory so `cmdCheck` injects it |
| `src/{blank-lines,body-scope,document-index,ledger,ledger-search,close-notes}.ts` (modify) | Each cache moves behind `ledgerFacts()`; the public function stays a thin wrapper |
| `tests/layering.test.ts` (modify) | Learns `commands/read.ts` and `ledger-facts.ts`; read-module import gate; lower the `cli.ts` ceiling |

---

### Task 1: `LedgerFacts` namespace and its gate

**Files:**
- Create: `src/ledger-facts.ts`
- Create: `src/ledger-facts.test.ts`
- Modify: `src/blank-lines.ts:44`, `src/body-scope.ts:29-49`, `src/document-index.ts:33,105`, `src/ledger.ts:797,982,1077,1763`, `src/ledger-search.ts:253,390`, `src/close-notes.ts:144`

**Interfaces:**
- Produces: `ledgerFacts(): LedgerFacts` from `src/ledger-facts.ts`; `LedgerFacts` has one method per projection, each with the same signature as the existing module-level function it wraps (`blankRuns(lines)`, `fences(lines)`, `visibility(lines, fenced)`, `diagnosticView(lines)`, `rowIndex(rows)`, `bodyMap(sections)`, `archiveMasks(lines)`, `archiveInventory(ledger)`, `bodyBlockList(sections)`, `inPlace(lines)`, `proseScan(lines)`, `framePseudo(lines)`, `closeNoteInventory(lines)`, plus `stats(): Record<string, number>` and `resetStats(): void`).
- Consumes: the existing private `WeakMap`s and compute functions from those six modules. To avoid an import cycle, the compute functions are re-exported `@internal` from their modules under a `__compute` prefix (e.g. `blank-lines.ts` exports `__computeBlankRuns`), and `ledger-facts.ts` imports only those.

- [ ] **Step 1: Write the failing test**

```ts
// src/ledger-facts.test.ts
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ledgerFacts } from "./ledger-facts.js";
import { parseLedger } from "./ledger.js";

const source = readFileSync(new URL("../fixtures/canonical-clean.md", import.meta.url), "utf8");

test("each projection answers the same value as the module it replaces", () => {
  const facts = ledgerFacts();
  const ledger = parseLedger(source);
  expect(facts.bodyBlockList(ledger.sections)).toEqual(
    (await import("./ledger.js")).bodyBlocks(ledger),
  );
  expect(facts.archiveInventory(ledger)).toEqual((await import("./ledger.js")).archiveInventory(ledger));
});

test("a fresh line array gets its own entry, not a stale hit", () => {
  const facts = ledgerFacts();
  const lines = ["**验收判据**", "", "1. keep"];
  const first = facts.fences(lines);
  const copy = [...lines];
  const second = facts.fences(copy);
  expect(first).not.toBe(second);
});

test("stats count one execution per projection for one ledger snapshot", () => {
  const facts = ledgerFacts();
  facts.resetStats();
  const ledger = parseLedger(source);
  facts.bodyBlockList(ledger.sections);
  facts.bodyBlockList(ledger.sections);
  facts.archiveInventory(ledger);
  facts.archiveInventory(ledger);
  expect(facts.stats()).toEqual({ bodyBlockList: 1, archiveInventory: 1 });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd /Users/biran/code/skills/orca/issuemd && bun test src/ledger-facts.test.ts`
Expected: FAIL — `Cannot find module './ledger-facts.js'`.

- [ ] **Step 3: Implement `src/ledger-facts.ts`**

Move each `const x = new WeakMap<...>()` out of its module into `ledger-facts.ts` (same key type, same compute function), and make the module's exported function delegate:

```ts
// ledger-facts.ts (shape)
/** @internal */
export type LedgerFacts = { /* one method per projection */ };
/** @internal */
export function ledgerFacts(): LedgerFacts { /* module singleton, lazily built */ }
```

In each domain module, replace the `WeakMap` and the cached body of the exported function with `return ledgerFacts().<projection>(...)`, and export the compute function as `__compute<Name>` (`@internal`). Keep every existing export name and signature; `stripInternal` removes the `__compute` exports from `declarations`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd /Users/biran/code/skills/orca/issuemd && bun test src/ledger-facts.test.ts && npm run typecheck`
Expected: PASS, typecheck clean.

- [ ] **Step 5: Run the whole suite and commit**

Run: `cd /Users/biran/code/skills/orca/issuemd && TZ=UTC npm test`
Expected: 3,100+ pass / 0 fail (exact count grows by the new file).

```bash
git add src/ledger-facts.ts src/ledger-facts.test.ts src/blank-lines.ts src/body-scope.ts src/document-index.ts src/ledger.ts src/ledger-search.ts src/close-notes.ts
git commit -m "refactor(issuemd): one owner for the parse-derived projection caches"
```

---

### Task 2: Inject the W201 advice so `cmdCheck` drops the write gate

**Files:**
- Modify: `src/ledger-read-use-cases.ts` (`CheckInput`, `inspectLedger`)
- Modify: `src/cli.ts:796-928` (`cmdCheck` stops importing `checkBodyAdvice`/`writeBlockReason`)
- Test: `src/ledger-read-use-cases.test.ts`

**Interfaces:**
- Produces: `CheckInput` gains `bodySizeAdvice?: (ledger: Ledger, raw: Buffer, siblings?: SiblingScan) => (id: string, baseline: AdviceBaseline) => string`. `inspectLedger` uses it in place of its current `bodySizeAdviceWithBaseline` parameter (same call site and order).
- Consumes: `checkBodyAdvice` from `cli.ts`, passed at the `cmdCheck` call site.

- [ ] **Step 1: Write the failing test**

In `src/ledger-read-use-cases.test.ts`, add a test that `inspectLedger` calls an injected advice factory exactly once per W201 id and uses its returned text verbatim:

```ts
test("inspectLedger uses the injected advice factory instead of the write path", () => {
  // Build a document with one oversized body and no archive.
  const calls: string[] = [];
  const inspection = inspectLedger(document, "-", {
    ...baseInput,
    bodySizeAdvice: () => (id: string) => { calls.push(id); return "ADVICE"; },
  });
  expect(calls).toEqual(["2"]);
  expect(inspection.report.warnings.some((w) => w.code === "W201" && w.message.endsWith("ADVICE"))).toBe(true);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd /Users/biran/code/skills/orca/issuemd && bun test src/ledger-read-use-cases.test.ts`
Expected: FAIL — `bodySizeAdvice` is not a known property.

- [ ] **Step 3: Implement**

Rename the `CheckInput` field to `bodySizeAdvice` (keep the closure shape `(ledger, raw, siblings) => (id, baseline) => string`), pass it through `inspectLedger` unchanged, and in `cmdCheck` pass `bodySizeAdvice: (ledger, raw, siblings) => checkBodyAdvice(file, ledger, raw, siblings)`. Update the one other caller if any (grep `bodySizeAdviceWithBaseline` in `src`).

- [ ] **Step 4: Run tests**

Run: `cd /Users/biran/code/skills/orca/issuemd && bun test src/ledger-read-use-cases.test.ts && bun test src/check-archive-probe.test.ts && npm run typecheck`
Expected: PASS; the archive probe counts are unchanged.

- [ ] **Step 5: Commit**

```bash
git add src/ledger-read-use-cases.ts src/ledger-read-use-cases.test.ts src/cli.ts
git commit -m "refactor(issuemd): pass the W201 advice into inspectLedger instead of reaching for the write gate"
```

---

### Task 3: Move the shared helpers into `cli-shared.ts`

**Files:**
- Modify: `src/cli-shared.ts` (append 13 helpers + `RunContext`)
- Modify: `src/cli.ts` (delete the moved bodies, import from `cli-shared.ts`)
- Test: `src/cli-shared.test.ts` (new)

**Interfaces:**
- Produces from `cli-shared.ts`: `ledgerFilePath`, `archiveReadThrew`, `archiveForCheck`, `bodyContentEnd`, `editDistance`, `expungedRefusal`, `isExpunged`, `labelKey`, `loadFile`, `parseOccurrence`, `renameCopyHint`, `statusCategory`, `suggestLabel`, and `type RunContext` — the exact bodies currently in `cli.ts`, unchanged.
- Consumes: `cli-result.ts`, `ledger-document.ts`, `cli-text.ts`, plus the domain modules those bodies already import.

- [ ] **Step 1: Write the failing test**

```ts
// src/cli-shared.test.ts
import { expect, test } from "bun:test";
import { labelKey, parseOccurrence, statusCategory, suggestLabel, bodyContentEnd } from "./cli-shared.js";

test("the moved helpers keep their behaviour", () => {
  expect(labelKey("**验收  判据**")).toBe(labelKey("验收判据"));
  expect(statusCategory("未决")).toBe("open");
  expect(statusCategory("已修")).toBe("closed");
  expect(statusCategory("???")).toBeUndefined();
  expect(suggestLabel("验收判据", ["验收条件"])).toBe("验收条件");
  expect(bodyContentEnd(["### Issue 1: x", "", "body", "", "### Issue 2: y"], 1, 5)).toBe(3);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd /Users/biran/code/skills/orca/issuemd && bun test src/cli-shared.test.ts`
Expected: FAIL — no such exports.

- [ ] **Step 3: Move the bodies verbatim**

Cut each function from `cli.ts` and paste into `cli-shared.ts` with the `export` keyword added. In `cli.ts`, import them from `./cli-shared.js`. Do not change a single line of their bodies. `RunContext` moves as a `export type RunContext = {...}` (its fields reference `InputRead`, `ParsedIfUnchanged`, `ApplyMode`; import those — move `InputRead` if it is only used by `RunContext` and the read/write helpers).

- [ ] **Step 4: Run tests and typecheck**

Run: `cd /Users/biran/code/skills/orca/issuemd && bun test src/cli-shared.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Run the whole suite, then commit**

Run: `cd /Users/biran/code/skills/orca/issuemd && TZ=UTC npm test`

```bash
git add src/cli-shared.ts src/cli-shared.test.ts src/cli.ts
git commit -m "refactor(issuemd): share the read/write CLI helpers from one leaf module"
```

---

### Task 4: Create `src/commands/read.ts` and wire dispatch

**Files:**
- Create: `src/commands/read.ts`
- Modify: `src/cli.ts` (dispatch table, imports, `cli.ts` ceiling)
- Modify: `tests/layering.test.ts` (learn the module, lower the ceiling)

**Interfaces:**
- Produces from `commands/read.ts`: `readCommands` — a `Partial<Record<Command, (rest: string[], values: Values, context?: RunContext) => BinResult>>`-shaped table with `check`, `find`, `list`, `show`, `counts`, `read`, `limits`; plus the `BinResult`/`Values` types re-exported `@internal`.
- Consumes: Task 3's shared helpers, `cli-help.ts`, domain and render modules, and the existing `loadFile`.

- [ ] **Step 1: Write the failing test**

```ts
// tests/read-commands.test.ts
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { built } from "./built.ts";

function importsOf(file: string): string[] {
  return [...readFileSync(file, "utf8").matchAll(/from "([^"]+)"/g)].map((m) => m[1]!);
}

test("the read command module never reaches the write workflows", () => {
  const text = readFileSync(built("src/commands/read.js"), "utf8");
  for (const name of ["/cli.js", "adopt.js", "expunge.js", "compact-workflow.js", "archive-edit-plans.js", "close-workflow.js", "reopen-workflow.js"]) {
    expect({ name, reached: text.includes(name) }).toEqual({ name, reached: false });
  }
});

test("every read verb is dispatched from the read module", async () => {
  const { readCommands } = await import("../.dist-test/src/commands/read.js");
  for (const verb of ["check", "find", "list", "show", "counts", "read", "limits"]) {
    expect({ verb, present: typeof readCommands[verb] === "function" }).toEqual({ verb, present: true });
  }
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd /Users/biran/code/skills/orca/issuemd && node scripts/build.mjs --out .dist-test && bun test tests/read-commands.test.ts`
Expected: FAIL — file not found.

- [ ] **Step 3: Move the seven verbs**

Cut `cmdCheck` … `cmdLimitForId` and their read-only helpers (`archiveMetaOf`, `archiveWriteBlocked`, `checkBodyAdvice`, `compactWithBody`, `compactionReport`, `indexedBodyReader`, `indexedReadSource`, `noteSourceFor`, `readArchivedSection`, `sentenceAnchorNote`) from `cli.ts` into `commands/read.ts`, adding `export` (or keeping them private to the module). `cmdCheck` keeps its injected advice closure, which it now builds from `checkBodyAdvice` defined in the same module. `cmdLimits` stays: it is a dual read/write verb that calls `commitWithBaseline`; move it in S63. In `cli.ts`, import `readCommands` and dispatch:

```ts
const read = readCommands[head as Command] as ((rest: string[], v: Values, context?: RunContext) => BinResult) | undefined;
if (read) return read(positionals.slice(1), values, context);
```

- [ ] **Step 4: Update the layering gate and run it**

In `tests/layering.test.ts`: add `"commands/read.ts"` and `"ledger-facts.ts"` to `LEAF_MODULES` (with the write-allowlist exemption they do not need), add `commands/read.ts`'s exports to the `expected` map, lower `CEILING` to the new measured `cli.ts` line count.

Run: `cd /Users/biran/code/skills/orca/issuemd && node scripts/build.mjs --out .dist-test && bun test tests/read-commands.test.ts && bun test tests/layering.test.ts`
Expected: PASS.

- [ ] **Step 5: Run the whole suite, compare parity, commit**

Run: `cd /Users/biran/code/skills/orca/issuemd && TZ=UTC npm test && node scripts/refactor-probe.mjs .superpowers/sdd/round60-baseline/build .dist-test parity`

```bash
git add src/commands/read.ts src/cli.ts tests/layering.test.ts tests/read-commands.test.ts
git commit -m "refactor(issuemd): move the read verbs into commands/read.ts"
```

---

### Task 5: Lazy-load the read module for `--version` and `--help`

**Files:**
- Modify: `src/cli.ts` (`runCommand` becomes `async`)
- Test: `tests/read-commands.test.ts` (add a startup test)

**Interfaces:**
- Produces: no public change; `run`/`runForBin` keep `Promise<…>` signatures.
- Consumes: `await import("./commands/read.js")` on the read path.

- [ ] **Step 1: Write the failing test**

```ts
test("--version does not load the read command module", async () => {
  // The module registry is process-wide; use a child process and a stage probe
  // that records module loads through the existing test hook.
  const result = spawnSync(process.execPath, [built("bin/issuemd.js"), "--version"], {
    encoding: "utf8",
    env: { ...process.env, ISSUEMD_TEST_HOOKS: "1", ISSUEMD_TEST_TRACE_IMPORTS: "1" },
  });
  expect(result.status).toBe(0);
  expect(result.stderr).not.toContain("commands/read");
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd /Users/biran/code/skills/orca/issuemd && node scripts/build.mjs --out .dist-test && bun test tests/read-commands.test.ts`
Expected: FAIL — `commands/read` is loaded.

- [ ] **Step 3: Implement**

Make `runCommand` `async`; in the `head == null` and `values.help` branches return before importing; elsewhere `const { readCommands } = await import("./commands/read.js")`. `run`/`runForBin` already return promises. Add the `ISSUEMD_TEST_TRACE_IMPORTS` hook: when set, `commands/read.ts` writes `"commands/read"` to stderr at module top (guarded by the env var so normal output never changes).

- [ ] **Step 4: Measure and run tests**

Run: `cd /Users/biran/code/skills/orca/issuemd && for i in 1 2 3 4 5; do /usr/bin/time -p node .dist-test/bin/issuemd.js --version 2>&1 | grep real; done`
Expected: ≤ 60 ms median (baseline ~70 ms). Then `bun test tests/read-commands.test.ts`.

- [ ] **Step 5: Commit**

```bash
git add src/cli.ts src/commands/read.ts tests/read-commands.test.ts
git commit -m "perf(issuemd): load the read command module only when a read verb runs"
```

---

### Task 6: Delete the unused value exports

**Files:**
- Modify: `src/ledger-search.ts`, `src/archive-file.ts`, `src/expunge-to.ts`, `src/ledger-edit.ts`, `src/archive-index.ts`, `src/scan.ts`

**Interfaces:** none (deletions only).

- [ ] **Step 1: Re-verify each candidate is unused**

Run: `cd /Users/biran/code/skills/orca/issuemd && grep -rn "findLedgerTextOf\|archiveBytesAfter\|expungeRecords\|ascendingRows\|indexNameFor" src tests bin scripts | grep -v "\.js\.map"`
Expected: each name appears exactly once (its own definition).

- [ ] **Step 2: Delete each definition and its lone reference**

Remove `export` + body for each; if `criteriaSupplementHint`'s two internal uses remain, keep it but drop only the `export` keyword.

- [ ] **Step 3: Run typecheck and the suite**

Run: `cd /Users/biran/code/skills/orca/issuemd && npm run typecheck && TZ=UTC npm test`
Expected: PASS (declaration closure unchanged: these were never exported from `index.ts`).

- [ ] **Step 4: Commit**

```bash
git add src/ledger-search.ts src/archive-file.ts src/expunge-to.ts src/ledger-edit.ts src/archive-index.ts src/scan.ts
git commit -m "refactor(issuemd): drop value exports nothing references"
```

---

### Task 7: Verification, real-ledger diffs and the handoff

**Files:**
- Modify: `docs/handoff/handoff.md`
- Test: run the existing gates

- [ ] **Step 1: Full gates**

```bash
cd /Users/biran/code/skills/orca/issuemd
npm run typecheck
TZ=UTC npm test
node scripts/refactor-probe.mjs .superpowers/sdd/round60-baseline/build .dist-test parity
node scripts/refactor-probe.mjs .superpowers/sdd/round60-baseline/build .dist-test declarations
node scripts/growth-gate.mjs .dist-test --rounds 5
```

Expected: typecheck clean; 3,100+ pass / 0 fail; parity 254/254; declarations 15/15; growth gate PASS.

- [ ] **Step 2: Real ledgers, byte diff and SHA**

```bash
for f in /Users/biran/code/skills/orca/issuemd_dogfooding/issue-20261124.md docs/handoff/handoff.md; do
  sha_before=$(shasum -a 256 "$f")
  node dist/bin/issuemd.js check "$f" --json > /tmp/new-$(basename "$f").json
  node .superpowers/sdd/round60-baseline/build/bin/issuemd.js check "$f" --json > /tmp/old-$(basename "$f").json
  diff -q /tmp/old-$(basename "$f").json /tmp/new-$(basename "$f").json
  [ "$(shasum -a 256 "$f")" = "$sha_before" ] && echo "SHA unchanged: $f"
  ls "$f".idx 2>/dev/null && echo "UNEXPECTED .idx"
done
```

Expected: no diff output, SHA unchanged, no `.idx`.

- [ ] **Step 3: Update the handoff**

Add a `## 第六十二轮（2026-12-07）` section: what moved, the new gates, measured `--version`, `cli.ts` line count, and what remains for S63–S66. Do not write a commit hash.

- [ ] **Step 4: Commit and merge**

```bash
git add docs/handoff/handoff.md
git commit -m "docs(issuemd): record round 62 in the handoff"
```