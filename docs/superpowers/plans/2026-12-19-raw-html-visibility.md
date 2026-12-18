# Plan: one body view for raw HTML (#401), 2026-12-19

Spec: `docs/superpowers/specs/2026-12-19-raw-html-visibility-design.md` (revised twice after independent review). Branch `fix/line-visibility`. Baseline build for audits: `.dist-visibility-base-20261219` (main at 1e7c659).

## Commit 1 — diagnostics do not repeat their own line (done before this plan)

Messages of W268/W285/W261 (hint)/W264/W281/W266/W271/W284 no longer repeat their own line; places that embed a hint or a diagnostic add `L{line}:` themselves (close refusal, W261 write hint, "also" parts). Guard test `tests/check/diagnostic-message-location.test.ts`; legacy oracles project the old text (`legacyOwnLine`). Golden: 462 cases re-recorded after a full-text audit (old vs new build, posix + win32), every residual explained by the rules above.

## Commit 2 — the body view (D1–D4)

1. **Tests first** (`tests/body/raw-html-view.test.ts`): unit cases for `bodyVisibility` (each start condition, type 7 not interrupting a paragraph, `<pre>` inside a comment, fence inside `<pre>` is HTML, `<!--` inside `<textarea>` literal, `<!--` inside `<div>` carries out, unclosed `<pre>` to the end, inline tags are text, index-0 heading, pipe rows) and the #401 CLI cases (W261 for a `<pre>`-only label; `criteriaItems` without HTML; no W268 for `<pre>2. fake</pre>` after the list; no E107; close `--criteria-from-body` refuses; refused heading inside `<pre>` names the fence alternative). Confirm they fail for the stated reason.
2. **`src/scan.ts`**: `walkBody(lines, given?)` — the joint walk; `bodyView(lines)` caches only its fences and whether the body has a raw HTML start. `bodyFences(lines)` is the HTML-aware body fence mask; `fencedLines`/`scanFences`/`fencedAfter`/`endsInFence` stay plain (as implemented: see the spec's D1 note). `bodyVisibility(lines, fenced)` runs the walk (with `fenced` as the fence layer when it is not the body view's own); without a raw HTML start it is today's comment pass plus an all-false `html`. `commentOpenAtLineStart` from the same walk.
3. **`src/body-scope.ts`**: `fencesOf` → walk; `visibilityOf` → walk; delete `diagnosticVisibilityOf`, `computeDiagnosticVisibility`, `DiagnosticEntry`.
4. **`src/ledger-edit.ts`** (defaults `fencedLines(x, true)` → `bodyFences(x)`): `labelBlockAt` look-ahead treats the first `html` line of a run as prose (also when not preceded by a blank line); the continuation loop skips `html`; `criteriaCandidates`/`criteriaBoundaryHints` read `visibility.html`/`hidden`/`fenced` instead of the diagnostic entry (`hiddenBoundary` keeps `endsLabelBlock(lines[index])`); delete `criteriaDiagnosticView` and its parameters.
5. **Callers**: `src/ledger-check.ts` (`checkBodies` drops the diagnostic view), `src/criteria-repair.ts` (`protectedHtml` → `visibility.html`), `src/expunge-closure.ts` (`visibility.html`), `src/write/text.ts` (heading refusal message names raw HTML/comment).
6. **Ported tests**: `tests/check/lexing.test.ts` and `tests/body/body-scope.test.ts` cases that called `diagnosticVisibilityOf` read `bodyVisibility(...).html/hidden`; bare `<pre` at end of line now opens a block (intended).
7. Typecheck, targeted tests (body, check, close, criteria), then full suite, win32 simulation, golden verify → audit every changed case (old vs new, both platforms) and classify against D1–D4 → re-record per the golden procedure → growth gate.

## Wrap-up

Merge `fix/line-visibility` into `main` (fast-forward), full suite + win32 + golden + growth gate on main, `npm run build`, push (authorised for this round), check every CI job, update `docs/handoff/handoff.md`, write the tester note.
