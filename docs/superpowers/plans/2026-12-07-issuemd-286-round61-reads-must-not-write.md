# Round 61 — Reads Must Not Write: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `show`/`list --with-body` read an indexed archive instead of the whole 100 MB file when any archived close note exists, stop `check` from running the write gate to produce one W201 advice string, and remove the second copy of the per-body criteria diagnostic view.

**Architecture:** An index-backed `CheckFrameSource` (`IndexedCheckSource`) serves read-view diagnostics with a per-frame verified read and a sound short-circuit for W279 claims; any doubt throws `IndexFallback` and the whole diagnostic reruns on the existing materialized path. W201 advice is deferred until the check report is final and the gate reuses the report's baseline. `criteriaDiagnosticView` delegates to the single `body-scope` implementation.

**Tech Stack:** TypeScript (Node 20+), zero runtime deps, Bun test runner, JSON sidecar.

**Spec:** `docs/superpowers/specs/2026-12-07-issuemd-286-round61-reads-must-not-write-design.md`

**Implementation status (2026-12-07):** Tasks 1–5 implemented and committed. Deviations recorded in the spec: the index stores only `heading` (no per-frame claims; the W279 short-circuit uses ledger-side claims and falls back when any non-body frame is unnamed); the close-note display path was added to Task 3 (the review found `viewIssue`/`withBody` still materialized the archive); Task 5 dropped the `roundBlocks` memo and the `testStage` hoist (no benefit / breaks runtime test hooks) and added a column-0 guard to the fence-slice reuse. Task 6 is the verification/merge/handoff step.

## Global Constraints

- Every output must stay byte-identical: stdout, stderr, exit codes, `--json` fields, diagnostic order, `nextCommand`, preview tokens.
- `npm run typecheck` and `TZ=UTC npm test` must pass; run `node scripts/refactor-probe.mjs .superpowers/sdd/round60-baseline/build <candidate> parity` and `... declarations`; all new modules are `@internal` unless a declaration probe requires otherwise.
- The three real ledgers are read-only: `check --json` byte-identical before/after and their SHA unchanged; no `.idx` may appear beside them.
- Never change ledger, archive or template formats; never let an index answer differently than a verified scan — an index may only cause a fallback.
- Commit after each task; no `git push` until the whole round is done and verified (owner pre-authorized one push at the end).

## Review Focus

- An archived close-note pointer in an otherwise healthy 100 MB archive must read only the index and the pointed frames — the exact case that today reads 100 MB.
- Any stale/corrupt/forged index (identity, header line, payload hash, heading, claims) must fall back and produce the old bytes, never a different answer.
- W201 advice text must be appended with the same `; ` separator and in the same body order as today.
- Read views must not lose W279/W288-related warnings that today come from the materialized archive.
- A ledger whose archive genuinely has an unnamed frame must still take the full-scan path (W279 semantics unchanged).

---

### Task 1: Archive index records a section frame's heading

**Files:**
- Modify: `src/archive-index.ts` (`ArchiveIndexFrame`, `validIndex`)
- Modify: `src/archive-index-bridge.ts` (`indexFrames`)
- Modify: `src/archive-file.ts:1281-1292` (`scanPublishedBytes` projection)
- Test: `src/archive-index.test.ts`

**Interfaces:**
- Produces: `ArchiveIndexFrame.heading?: string`; `indexFrames` copies it for `kind === "section"` only.
- Consumes: `FrameMeta.heading` (already present for section frames).

- [ ] **Step 1: Write the failing test**

In `src/archive-index.test.ts`, extend `makeArchive` so a payload entry may carry `heading?: string` (put it in the frame object as `heading`, and write the heading line from it), then add:

```ts
test("a section frame's heading round-trips through the index", () => {
  const { path, source } = makeArchive("heading.archive.md", [
    { kind: "section", key: "s-0123456789ab", heading: "## 旧章节", lines: ["正文"] },
  ]);
  expect(writeArchiveIndex(path, source)).toBe(true);
  expect(readArchiveIndex(path)?.frames[0]?.heading).toBe("## 旧章节");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/archive-index.test.ts -t "heading round-trips"`
Expected: FAIL — `heading` undefined (or type error in `IndexSource["frames"]`).

- [ ] **Step 3: Implement**

- `ArchiveIndexFrame` gains `heading?: string`.
- `validIndex`: if `frame.heading !== undefined`, require `typeof frame.heading === "string"`.
- `indexFrames`: add `...(frame.kind === "section" && "heading" in frame && typeof frame.heading === "string" ? { heading: frame.heading } : {})`.
- `scanPublishedBytes` projection: `({ heading, kind, key, sha256, line, end, payloadStart, payloadEnd }) => ({ kind, key, sha256, line, end, payloadStart, payloadEnd, ...(kind === "section" && heading !== undefined ? { heading } : {}) })`.

- [ ] **Step 4: Run tests**

Run: `bun test src/archive-index.test.ts src/archive-index-cli.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/archive-index.ts src/archive-index-bridge.ts src/archive-file.ts src/archive-index.test.ts
git commit -m "feat(issuemd): record section frame headings in <archive>.idx"
```

---

### Task 2: `IndexedCheckSource` — a CheckFrameSource over `<archive>.idx`

**Files:**
- Create: `src/archive-index-source.ts`
- Create: `src/archive-index-source.test.ts`
- Modify: `tests/layering.test.ts` (add module to `LEAF_MODULES` if it imports no `cli.js` and writes nothing)

**Interfaces:**
- Produces:
  ```ts
  /** @internal */ export class IndexFallback extends Error {}
  /** @internal */ export function indexedCheckSource(archivePath: string): CheckFrameSource | undefined;
  ```
- Consumes: `readArchiveIndex`, `indexMatches`, `readIndexedFrame`; `ledgerClaims` from `archive-check-facts.ts`; `FrameHeader`, `CheckFrameSource`.
- Contract: `load` and `claims` throw `IndexFallback` whenever the index cannot prove the answer; callers rerun on the verified scan.

- [ ] **Step 1: Write the failing tests**

Create `src/archive-index-source.test.ts`. Reuse the archive-writing helper style from `src/archive-index.test.ts` (write a two-frame archive plus index via `writeArchiveIndex`). Tests:

```ts
test("loads one frame through the index and rejects a changed payload", ...)
// write archive, write index, build source, expect source.load(frame).toEqual(payload);
// then overwrite the payload bytes with the same length and expect source.load(frame) to throw IndexFallback.

test("claims returns ledger claims when every non-body frame is named", ...)
// ledger with an archived evidence pointer marker line; frame kind=evidence key=1 sha256=...;
// source.claims({ lines }) returns a set containing "evidence\0" + key + "\0" + sha16.

test("claims throws when an unnamed non-body frame exists", ...)
// archive with an extra evidence frame not referenced by the ledger → expect(() => source.claims(ledger)).toThrow(IndexFallback).

test("a stale index or a damaged archive yields no source", ...)
// rewrite the archive bytes (or delete the index) → indexedCheckSource(...) === undefined.
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test src/archive-index-source.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/archive-index-source.ts`**

```ts
/**
 * `<archive>.idx` presented as a CheckFrameSource for read-view diagnostics.
 * Every payload is re-verified before use; any doubt throws IndexFallback so
 * the caller reruns the diagnostic on the verified full scan.
 * @internal
 */
export class IndexFallback extends Error {}
export function indexedCheckSource(archivePath: string): CheckFrameSource | undefined
```

- Return `undefined` unless `readArchiveIndex` succeeds, `indexMatches` is true, `problems.length === 0`, and `tornTail === undefined`.
- `frames`: map index rows to `{ kind, key, sha256, line, end, ...(kind === "section" && heading !== undefined ? { heading } : {}) }`; build `byIdentity = Map<`${kind}\0${key}\0${sha256}`, row>`.
- `load(frame)`: look up the row by identity; `readIndexedFrame(archivePath, row)`; return `payload` or throw `new IndexFallback("frame changed")`.
- `claims(ledger)`: `const named = ledgerClaims(ledger, [], frames.some((f) => f.kind === "close-note"))`; for every frame with `kind !== "body"`, if `!named.has(`${kind}\0${key}\0${sha256.slice(0, 16)}`)` throw `IndexFallback`; otherwise return `named`. (Payload claims could only change a non-body frame's claimed status or a body frame's candidate status, and body-frame status never produces read-view output.)
- `indexedCheckSource(archivePath, expectedLedgerName)`: if `index.header.ledger !== undefined && index.header.ledger !== expectedLedgerName`, return `undefined` (ownership must be checked the same way the materialized read does, and a mismatch is safer to hand to the full scan).
- `name: index.archive.name`, `bytes: index.archive.size`, `ledgerName: index.header.ledger`, `encoding: index.header.encoding`, `finalNewline: index.header.finalNewline`, `problems: index.problems`, `tornTail`, `duplicates`.

- [ ] **Step 4: Run tests**

Run: `bun test src/archive-index-source.test.ts tests/layering.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/archive-index-source.ts src/archive-index-source.test.ts tests/layering.test.ts
git commit -m "feat(issuemd): serve verified frame reads from <archive>.idx"
```

---

### Task 3: Read-view diagnostics use the indexed source with a verified fallback

**Files:**
- Modify: `src/ledger-read-use-cases.ts`
- Modify: `src/cli.ts` (`cmdShow`, `cmdList`, `issueReadDiagnostics` call sites)
- Test: `src/archive-index-cli.test.ts` (integration)

**Interfaces:**
- Consumes: `indexedCheckSource`, `IndexFallback`.
- Produces: `issueReadDiagnostics(document, file, readArchive?, selection?, scanBody?, readSource?)` — the sixth parameter is `() => CheckFrameSource | undefined`.

- [ ] **Step 1: Write the failing integration test**

In `src/archive-index-cli.test.ts` add a test with the `--require` counting-hook pattern from `tests/check-archive-probe.test.ts`:

```ts
test("show with an archived close note reads only the index and pointed frames", async () => {
  // Build: close #2 with --note and --status, add a second note with
  // --supersedes, then apply `close #2 --notes-to-archive --keep-latest 1`
  // (the publish path writes the index). Append ~5 MB of padding body frames
  // so a full read is unmistakable. Run `show #2 --json` in a child with a
  // hook that counts archive readSync bytes and readFileSync calls.
  // Assert: output equals the run with the index deleted, and archive bytes
  // read < 64 KB (index + the body and note frames), while the no-index run
  // reads > 5 MB.
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/archive-index-cli.test.ts -t "archived close note"`
Expected: FAIL — the indexed run reads the whole archive today (close-note pointer triggers `readArchiveForCheck`).

- [ ] **Step 3: Implement**

- In `ledger-read-use-cases.ts`: split `closeNoteArchiveForDiagnostics` into `needsArchivedNoteDiagnostics(document, selection)`; `issueReadDiagnostics` becomes:

```ts
export function issueReadDiagnostics(document, file, readArchive?, selection?, scanBody?, readSource?) {
  if (!needsArchivedNoteDiagnostics(document, selection)) {
    return checkLedgerWithIndex(document.parsed(), file, {}, scanBody);
  }
  if (readSource) {
    try {
      const source = readSource();
      if (source) return checkLedgerWithIndex(document.parsed(), file, { archiveSource: source }, scanBody);
    } catch (error) {
      if (!(error instanceof IndexFallback)) throw error;
    }
  }
  const archive = readArchive?.() ?? { problem: "the ledger was read from stdin, so its archive file cannot be located" };
  return checkLedgerWithIndex(document.parsed(), file, { archive }, scanBody);
}
```

Keep the existing stdin/`selection` behavior exact: `needsArchivedNoteDiagnostics` must contain the same early returns (`no close-note marker line` → false; `selection` not found → false; no pointer in scope → false).

- In `cli.ts`, add `indexedDiagnosticSource(file, lines)` beside `indexedBodyReader` with the same guards (`file === "-"`, `archiveIndexEnabled`, `archiveNameOf`); pass it to `issueReadDiagnostics` from `cmdShow` and from `cmdList` when `bodyIndex` exists.

- [ ] **Step 4: Run tests**

Run: `bun test src/archive-index-cli.test.ts src/ledger-read-use-cases.test.ts src/round37-archive-views.test.ts src/round40-close-note-archive.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ledger-read-use-cases.ts src/cli.ts src/archive-index-cli.test.ts
git commit -m "perf(issuemd): read archived close-note diagnostics through the index"
```

---

### Task 4: W201 advice is resolved after the check, with the report as baseline

**Files:**
- Modify: `src/ledger-check.ts` (`Options.bodySizeAdvice`, `checkBodies`, `checkBodySize`, `checkLedgerWithIndex`)
- Modify: `src/cli.ts` (`checkBodyAdvice`, `archiveBodyAdvice` call to `gateArchiveCandidate`)
- Test: `src/round22.test.ts` / `tests/check-archive-probe.test.ts` (existing advice assertions must stay green)

**Interfaces:**
- Consumes/Produces: `bodySizeAdvice?: (id: string, baseline: { errors: Diagnostic[]; warnings: Diagnostic[] }) => string | undefined`.
- `checkBodies` returns `{ id: string; warning: Diagnostic }[]` (pending advice).

- [ ] **Step 1: Write the failing test**

Add to `src/round22.test.ts` (or a new `src/w201-advice.test.ts`):

```ts
test("W201 advice is identical whether or not an archive is present", async () => {
  // canonical ledger with one oversized issue whose move is valid; run check
  // (with and without an archive file) and assert the W201 message equals the
  // frozen string containing "; move older rounds out with: issuemd body …".
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/w201-advice.test.ts`
Expected: FAIL only if the new signature is required; otherwise this is a characterization test that must stay green through the refactor. Freeze the exact string before changing code.

- [ ] **Step 3: Implement**

- `checkBodySize(..., advice?: () => string | undefined)` becomes `checkBodySize(..., pending?: { id: string; warning: Diagnostic }[])`; when over limit, push the warning without the suffix and, if `pending` is given, push `{ id, warning }`.
- `checkBodies` passes a local `pending` array and returns it.
- `checkLedgerWithIndex`: `const pendingAdvice = checkBodies(...)`; after `checkArchiveFile` and before sorting, when `options.bodySizeAdvice` exists:
  ```ts
  for (const { id, warning } of pendingAdvice) {
    const text = options.bodySizeAdvice(id, { errors, warnings });
    if (text) warning.message += `; ${text}`;
  }
  ```
- `cli.ts checkBodyAdvice` returns `(id, baseline) => …`; `loadSource` uses `baseline.errors` instead of `checkParsedLedger(ledger, file).errors`; pass `baselineWarnings: { parsed: ledger, warnings: baseline.warnings }` and `normalized: { content: doc.text, parsed: ledger }` into `gateArchiveCandidate`.
- `ledger-read-use-cases.ts` types flow unchanged (`CheckOptions["bodySizeAdvice"]`).

- [ ] **Step 4: Run tests**

Run: `bun test src/round22.test.ts src/round35-batch1.test.ts src/move-evidence.test.ts tests/check-archive-probe.test.ts src/round42-budget.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ledger-check.ts src/cli.ts src/w201-advice.test.ts
git commit -m "perf(issuemd): resolve W201 advice after the check without re-running the gate's source"
```

---

### Task 5: One per-body criteria diagnostic view; safe fence-slice reuse

**Files:**
- Modify: `src/ledger-edit.ts` (`criteriaDiagnosticView`, `criteriaDiagnosticVisibility`, `labelBlockAt`)
- Modify: `src/body-scope.ts` (export the diagnostic view type; remove unused `rangeMemo`)
- Test: `src/body-scope.test.ts`, `src/round41-*` (criteria warnings), `tests/growth.test.ts`

**Interfaces:**
- Consumes: `diagnosticVisibilityOf(lines)` from `body-scope`.
- Produces: `criteriaDiagnosticView(lines)` unchanged externally.

- [ ] **Step 1: Write the failing test**

In `src/body-scope.test.ts`:

```ts
test("the criteria diagnostic view is the body-scope projection", () => {
  const lines = ["**验收判据**", "1. 甲", "<pre>", "**现象**：x", "</pre>"];
  const view = criteriaDiagnosticView(lines)();
  expect(view).toEqual(diagnosticVisibilityOf(lines));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/body-scope.test.ts -t "criteria diagnostic view"`
Expected: FAIL — `diagnosticVisibilityOf` is still private/unused or the views are separate objects.

- [ ] **Step 3: Implement**

- `body-scope.ts`: export `type DiagnosticView = DiagnosticEntry` (or infer) and keep `diagnosticVisibilityOf`; delete `rangeMemo` and its WeakMap if the module-external grep stays empty.
- `ledger-edit.ts`: `criteriaDiagnosticView(lines) { return () => diagnosticVisibilityOf(lines); }`; delete `criteriaDiagnosticVisibility`; replace its two direct call sites with `diagnosticVisibilityOf(lines)`.
- `labelBlockAt`: replace `const ownFenced = fencedLines(own, true);` with a guarded slice:
  ```ts
  const ownFenced = /^[^\s]/.test(visibility.text[line - 1]!)
    ? fenced.slice(line - 1, stop - 1)
    : fencedLines(own, true);
  ```
  (Only a column-0 label line proves the body scan's `listMargin` is 0 at the block start; anything indented keeps the old scan.)
- Add a differential test: a body with a block at column 0 and a list item above it; assert the block text/label blocks are byte-identical before/after (golden value).

- [ ] **Step 4: Run tests**

Run: `bun test src/body-scope.test.ts src/ledger-edit.test.ts src/round41-*.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ledger-edit.ts src/body-scope.ts src/body-scope.test.ts
git commit -m "refactor(issuemd): one per-body criteria diagnostic projection"
```

---

### Task 6: Verify, measure, merge, push, hand off

**Files:**
- Modify: `docs/handoff/handoff.md`
- No code changes.

- [ ] **Step 1: Full verification**

```bash
npm run typecheck
TZ=UTC npm test
node scripts/refactor-probe.mjs .superpowers/sdd/round60-baseline/build dist parity
node scripts/refactor-probe.mjs .superpowers/sdd/round60-baseline/build dist declarations
```

Expected: typecheck clean; test suite green (record the round-17 CPU-benchmark noise separately if it flakes under load); parity all equal; declarations 15/15.

- [ ] **Step 2: Real ledgers**

```bash
for f in /tmp/recheck/issue-20261023.md /tmp/recheck/issue-20261119.md /tmp/recheck/issue-20261124.md; do
  sha_before=$(shasum -a 256 "$f")
  node dist/bin/issuemd.js check --json "$f" > "/tmp/after-$(basename "$f").json"
  sha_after=$(shasum -a 256 "$f")
  [ "$sha_before" = "$sha_after" ] || echo "SHA CHANGED: $f"
done
# diff the JSON against the round-60 frozen outputs
```

Expected: byte-identical JSON, SHAs unchanged, 0 errors, 140/66/80 warnings, no `.idx` beside them.

- [ ] **Step 3: Measure and record**

- 555 KB real ledger `check --json` (3–5 alternated runs, median) — target ≤ 0.45 s (baseline 0.56–0.60 s).
- 8.8k `check --json` / `list --json` / `close <id> --dry-run` — record work-count fence scans (target < 40,000 for check if Task 5 lands).
- 100 MB archive + archived close note: `show <id> --json` logical read (target ≤ 1.5 MB) and wall (target ≤ 0.35 s), via `scripts/work-count.mjs` and `/usr/bin/time`; baseline binary from `.superpowers/sdd/round60-baseline/build` if present.

- [ ] **Step 4: Merge and push (owner pre-authorized)**

```bash
git checkout main
git merge --ff-only <branch-or-current>
git push origin main   # owner authorized exactly one push for this round
```

If the session commits directly on `main`, skip the merge; push once after all slices.

- [ ] **Step 5: Update `docs/handoff/handoff.md`**

Add the round-61 section: decisions, slices landed, measurements, open questions, what was deliberately not done, and the next-round recommendation. Do not hardcode a HEAD commit; tell the reader to run `git log`.

- [ ] **Step 6: Executive summary (chat only, not a file)**

≤10 numbered lines for the next agent: what changed, what is verified, what is still open, and the first command to run.
