# Reviewed Local Append Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apply two previews of independent ordinary tail appends without making either reviewer repeat their work.

**Architecture:** The body planner proposes one tail splice. The shared gate finalizes the bytes and supplies the source/candidate views to a pure local-effect proof. The executor uses the existing dated token and atomic source CAS, with the local scope encoded by `r2`.

**Tech Stack:** TypeScript, Node.js, Bun tests, existing golden replay.

**Spec:** [Reviewed local body appends](../specs/2026-12-13-reviewed-local-append-design.md)

## Global Constraints

Reuse the existing writer and lock, SHA-256 effect binding, captured inputs and archive guards. Preserve `r1` and non-tail paths; do not persist new state or change Markdown formats. Read account ledgers only; use synthetic fixtures for writes. Preview and apply use the same final parser/checker pass. Do not retire any tests.

## Review Focus

Test displaced offsets and BOM/CRLF/EOF, competing row/range ownership, reference/table/HTML fallback, consumed and restored state, and source races with and without an archive witness.

### Task 1: Bind and prove the local effect

- [x] In `tests/write/reviewed-local-append.test.ts`, preview two appends to different IDs, apply both orders, assert exact merged bytes and actual `snapshotBefore`, and assert exit 4 plus zero byte changes for an edited/closed/ambiguous or already-appended target. Add format and unsafe-insert fallback fixtures. Run `TZ=UTC bun test tests/write/reviewed-local-append.test.ts` and confirm the untouched planner cannot apply a preview on newer bytes.
- [x] Extend `src/cli-token.ts` to parse `reviewedEffect.version` (`r1`/`r2`); add an optional version to `reviewedLedgerToken`. In `src/cli-commit.ts`, bypass only the open snapshot equality for `r2`. Retain `inputsRefusal` on the resolved path.
- [x] Add `TailAppendScope { id, at, lines }` to the gated plan in `src/write/types.ts`. Populate only from the tail path in `src/write/planners/body.ts`, with a generated stamp and no caller-provided HTML. In `src/write/local-append-effect.ts`, prove singleton ownership, physical splice, visible seam, unchanged heading identities and no new raw diagnostics from the already parsed gated result. Return the delimiter-safe effect serialization or no proof.
- [x] In `src/write/reviewed-ledger.ts` and `src/write/executor.ts`, choose `r2` only for proven preview scope; compare a submitted `r2` using its original S and the verified I, date and local effect. A submitted `r1` always compares exact gated bytes. Map stale planner/gate refusals for `r2` to exit 4; preserve other failure classes. Keep exact apply results and token spelling unchanged.
- [x] Rerun the new tests plus `tests/write/reviewed-effect.test.ts`, `tests/write/input-snapshot.test.ts` and `tests/write/next-command.test.ts`; assert old and new token behavior separately.

### Task 2: Retry only an uncommitted source race

- [x] Add a deterministic hook test for a different issue changing after planning; expect a single successful append to the latest source. Add assertions for a persistent race stopping at three attempts and for an active archive witness not being reacquired after a CAS conflict. Run RED before changing the executor.
- [x] In `src/write/executor.ts` connect the successfully validated `r2` ledger-only branch to the existing retry loop. Only mark the explicit atomic source-CAS refusal with clean lock release and no archive witness. In `src/cli-commit.ts` use a test stage immediately before the atomic write to exercise the race. Retry from open and recheck the original token each time.
- [x] Run the focused write suite under ordinary and simulated Windows archive policy. Review the entire branch independently before integration.

### Task 3: Verify compatibility and handoff

- [x] In `scripts/golden-normalize.mjs`, recognize `r2` in replay and normalize only its identity-dependent digest; preserve the visible version. Verify old and new builds against the existing corpus, accept only reviewed CLI diffs and record the affected cases without losing any fixture or retired expectation. Retain existing token application coverage and add live end-to-end tests for new semantics.
- [x] Update `skills/issuemd/references/concurrency.md`: review the full token, exact vs local refusal, actual receipt and replay/restore boundary. Run `npm run typecheck`, `TZ=UTC ISSUEMD_REQUIRE_BASE=1 npm test`, `npm run golden`, `npm run build` and paired parse/latency probes. Record results and limits in the handoff.

For the platform results, query the CI of the actual pushed `main` rather than a recorded commit ID. Independent review identified the indented following heading; its regression now verifies refusal before writing. The final local validation is recorded in `docs/handoff/handoff.md`.
