# Round 22 Markdown Boundaries Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Accept the supported literal Markdown that is safe to splice and protect its source from unintended edits.

**Architecture:** Project literal block ownership from the existing scanner. Use that evidence for diagnostics and insertions without handing legacy allocation or recovery to a renderer.

**Tech Stack:** TypeScript, Node 22+, Bun, existing golden replay.

**Spec:** `docs/superpowers/specs/2026-12-22-round22-markdown-boundaries-design.md`, including independent review constraints.

## Global Constraints

No runtime dependency, no tester ledger edits, no inferred release of a historical ID. Keep structural recovery and W240 independently verifiable. Separate POSIX/strategy simulation and native Windows results.

Execution was inline on the existing checkout's `fix/round22-markdown-boundaries` branch. The auto-mode gate declined the external plugin's workspace script, so the checks and rulings are recorded in this plan and the reviewed spec; no alternate invocation of the script was attempted.

## Review Focus

- The list's closing delimiter is not a new top-level opener; a delimiter after leaving the quote may be.
- A literal `<!--` in a closed textarea is not a new W262 history comment.
- An independently readable appended label can still be absorbed by an existing container.
- Quote HTML is no safer to wrap than top-level HTML; a neighboring ordinary hash remains editable.
- A valid earlier metadata marker is not the location of a later hidden malformed one.

### Task 1: Literal source and edit safety

**Files:** `src/scan.ts`, `src/markdown-blocks.ts`, `src/ledger.ts`, `src/ledger-check.ts`, `src/write/planners/sync.ts`, `tests/body/raw-html-view.test.ts`.

- [x] Add actual command assertions: quote/list raw HTML hash is unchanged, comment payload does not contribute W202, visible tail is editable, and closed textarea yields no W262. Include a genuine open comment and one hash verification control.
- [x] Observe failure using `TZ=UTC bun test tests/body/raw-html-view.test.ts`.
- [x] Extend `containerFacts` with raw HTML ownership alongside fences/comments. Use range facts for read/edit projections. Filter false W262 from the legacy scan without removing its reservations. Separate W202 eligibility from W240 collection.
- [x] Re-run that test plus `tests/check/comment-lexer.test.ts tests/check/closed-hash-tokens.test.ts`. Review and show the slice diff before committing.

### Task 2: Shared body splice boundary

**Files:** `src/scan.ts`, `src/write/text.ts`, `src/write/append-edit.ts`, `src/write/planners/{issue,body,new-manifest,append-manifest}.ts`, `src/ledger-check.ts`; `tests/body/raw-html-view.test.ts`, `tests/write/new-manifest.test.ts`, `tests/body/body-manifest-cli.test.ts` or a common CLI fixture file.

- [x] Scan a closed list fence with a literal heading, a textarea containing a delimiter, a genuine top-level fence, and a quoted fence followed by a top-level delimiter. Assert the next real issue, appendix and bytes survive preview and committed write. Test single and supported manifest paths. Add a visible input absorbed at an existing open raw HTML seam and an atomic second-item failure.
- [x] Observe failure on the direct `new` and append success/refusal assertions.
- [x] Use `containerFacts` source ownership to distinguish delimiters that belong to a known literal block. Reuse the boundary check for source fragments and actual splices. Reuse the canonical candidate for document checks, not a per-item scan of the whole ledger. Retain legacy masks for historical reservations and old `<pre>` structure behavior.
- [x] Re-run the direct command fixtures, manifest tests and scanner/performance contracts. Review and commit the slice.

### Task 3: Guide references and numbered provenance

**Files:** `src/ledger-check.ts`, `src/ledger.ts`, `src/write/planners/{issue,new-manifest}.ts`, `docs/spec.md`, `CHANGELOG.md`, `tests/check/{managed-content-authority,preamble-marker-placement}.test.ts`.

- [x] Add guide cases for visible HTML around a code span, escaped and longer code delimiters, hidden block and existing hidden target. Add #468 tests for correct source line and explicit safe recovery on a hidden malformed marker with a normal earlier marker. Verify refusals leave bytes intact.
- [x] Observe failed W203 diagnostics and unfocused marker explanation on the old behavior.
- [x] Reuse inline code ranges and actual literal masks for W203, keep structural heading existence. Carry marker ownership into the shared diagnostics, retaining W265/E133 write behavior.
- [x] Run focused tests including v2 routes and W282, update current contracts and show diff before commit.

### Task 4: Final verification and delivery

- [x] Fix the two native Windows tests without changing platform behavior; add an exit-2 zero-write assertion and run the supported paths locally.
- [x] Independent code review; fixed confirmed ownership, legacy allocation, list-prefix, candidate ordering and redundant scan findings with regressions.
- [x] Typecheck and targeted pre-merge gates. Audit golden differences against `.dist-round22-base`, preserve case/input bytes, and record the reviewed results if authorized.
- [x] Run three read-only ledger comparisons and adopt dry runs (39 reads and three previews, zero differences).
- [x] Check ordinary and 200/400/800-container growth. Both highest-tier sequential ratios exceeded 1.5 under host load; the frozen-fixture seven-pair follow-up was 1.45 at 17,600, with CPU 1,470→1,550 ms. Record both in the handoff.
- [x] Run the full local suite and the Windows strategy simulation sequentially (20 s local test timeout; no CI change). Move the old handoff round out verbatim.
- [x] Fast-forward locally to `main` and rebuild the global CLI. Verify the candidate golden replay on local Node 24 and Node 22 (9,346 each). The one authorized push attempt was denied by auto mode. No retry or alternative publication route.
- [ ] After the user pushes, verify the actual CI run's Linux, native Windows and Node 22 jobs; check scheduled and manual runs separately.
