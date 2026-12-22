# Search, Markdown and Reviewed Append Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Search honestly reports coverage, Markdown agrees on literal comment openers, and a review plus criteria additions can be written atomically.

**Architecture:** Share archive scan facts and a typed coverage result, not whole check output. Share the lexical scanner without merging current/legacy structural policies; compose the existing reviewed-write machinery with a single ordered item edit.

**Tech Stack:** TypeScript, Node 22+, Bun, native golden/growth and archive probes.

**Spec:** [Round 26 design](../specs/2026-12-22-round26-search-markdown-review-design.md), including independent review decisions.

## Global Constraints

No disk format or write-gate relaxation; read-only tester files. User permits necessary acceptance changes and scoped commits. Preserve repository setup and native Windows gates. No npm publishing or old-command retirement. Push only once, after integration and local validation, with authorization for this round.

## Review Focus

- A healthy frame may be searchable even when W278 asks for a merge; a missing root can hide text even when some member hits remain (Task 1).
- When a verified descriptor fails its final check, tentative hits and export dedup must not escape (Task 1).
- A line-start HTML block, an open real comment, or a table is not a prose continuation (Task 2).
- An ordered list at its last valid number and a later invalid item cannot leave a partial write (Task 3).
- After successful preview, edited input bytes or a different order must not apply, including with a note and optional status (Task 3).

### Task 1: Search coverage

Files: `src/commands/read.ts`, `src/archive-check-facts.ts`, `src/ledger-check.ts`, `src/ledger-search.ts`, `src/find-output.ts`, `tests/archive/find-archive-coverage.test.ts`, `tests/read/find-single-pass.test.ts`.

- [x] Test `find` on plain missing, missing live record/legacy pointer (file and stdin), missing/corrupt member with a valid body hit, torn tail, mixed record with both notes searchable, and a late read failure. Expect exit 0, correct `complete`, whole-file `archiveFileSkipped`, warning codes, matching text, and accurate visible hits.
- [x] Run `TZ=UTC bun test tests/archive/find-archive-coverage.test.ts tests/read/find-single-pass.test.ts` and confirm the incomplete-but-complete failures.
- [x] Share companion diagnostics with a search projection of `checkArchiveFile`: use scan manifest, physical identity and selected loads from the one `withArchivePhysicalFacts` scan; return completeness-relevant diagnostics separately from general repair advice. `cmdFind` finalizes staged archive hits and dedup only on scan success. Project archive `incomplete` into `findScope`; report partial reasons for hits and no hits. Update `docs/spec.md` and the reading reference.
- [x] Run archive/read/search diagnostics tests and a 100 MB search pair with read-byte instrumentation; commit scoped source, contracts and tests.

### Task 2: Cross-line comment ownership

Files: `src/scan.ts`, `src/markdown-blocks.ts`, `src/ledger.ts`, `tests/check/comment-lexer.test.ts`, `docs/spec.md`.

- [x] Test paired inline span in a paragraph followed by a visible heading/marker (`new` succeeds, `check` no W262), alongside true line-start comment, real open after closing delimiter, table-to-prose and legacy controls.
- [x] Run contextual lexer/check suites and verify RED on cross-line literal.
- [x] Reuse shared scanner facts in current structural masks and scoped comment checking. Keep scoped closing, title and table policies, legacy reservation authority and retirement-mode preparation. Validate ordinary fast paths, legacy fixtures and new behavior; commit.

### Task 3: Ordered criteria additions and review

Files: `src/commands/{criteria,criteria-item-input}.ts`, `src/ledger-edit.ts`, `src/write/{planners/criteria,review-note}.ts`, shared CLI option/preview/help, `tests/write/criteria-batch-append.test.ts`, spec/skill writing reference.

- [x] Test ordered two-item preview/apply on existing numbered or bullet list, no block, single-item compatibility, terminal ordinal, malformed item among valid items, replacement/mode conflicts, copied or changed review input and swapped additions, r1 enforcement and final note/criteria/status readback. Assert exact original criteria bytes and no partial write.
- [x] Verify RED before implementing. Normalize each item once; run the proving local splice once. Extend `narrow` with add-only item input and a strict review, bind the one final serialized candidate with r1, and verify landed note/criteria/status using the existing prepare/commit workflow. Single-item and obsolete modes retain existing rules.
- [x] Run write/CLI/skill contracts and receipt examples, document options, commit reviewed changes.

### Task 4: Selector receipt and integration

- [x] Test ordinary/archived label occurrence overflow carries byte snapshot/id/label and still exits 2; confirm RED then change `cmdShow` to use the read-backed selector failure helper. Run read contracts and commit.
- [ ] Review implementation independently and disposition verified findings. Compare against frozen baseline; audit golden changes and install only necessary expectations/meta. Compare actual available ledger copies without writing them. Run typecheck, targeted gates, then integrate to local `main` and rebuild global CLI; run full native-policy local suite, win32 simulation, Node 24 and 22 golden, and growth gates. Record results and remaining external inputs in handoff; no hard-coded HEAD.
- [ ] Inspect outbound diff and confirm remote state before one authorized push attempt. If accepted, verify actual SHA and Linux/Windows/node-min independently; scheduled/manual separate. If blocked, report without retry. Provide tester-ready plain text and handoff executive summary in chat.
