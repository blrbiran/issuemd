# Guide Diagnostics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans.

**Goal:** Explain W203 entries that remain after `sync --guide` without changing user-authored text.

**Architecture:** Collect W203 from `commit`'s final serialized candidate via `observeCheck` and append diagnostics to successful results, including no-op. Failures never receive success hints.

**Tech Stack:** TypeScript, Bun tests.

**Spec:** `docs/superpowers/specs/2026-11-30-guide-diagnostics-design.md`

## Global Constraints

- No external ledgers are written; stdout, exit codes and snapshot contracts remain unchanged.
- Report all candidate W203 occurrences, including multiple warnings on one line.

## Review Focus

- Candidate line shifts after rewriting the controlled guide.
- A rewritten-away heading can create a new W203.
- A held lock must not cause a success-looking hint.
- A real no-op still reports unresolved diagnostics.
- Clean input keeps the previous output.

### Task 1: Report unresolved guide references

**Files:** Modify `src/cli.ts`, `src/round30-small.test.ts`, `skills/issuemd/SKILL.md`.

**Interfaces:** `sync FILE --guide` keeps its existing CLI options and exit codes; stderr names residual W203 candidate lines and manual actions.

- [ ] Add tests for an outside reference with no controlled changes: preview and apply both show W203 on stderr, no-op retains inode/bytes, strict exits 3; a clean guide has no new hint.
- [ ] Add tests for a mixed inside/outside reference where rewriting shifts lines, two references on one line, a newly missing heading, and an existing lock causing exit 4 without a success hint.
- [ ] Run `bun test src/round30-small.test.ts` and observe the outside-reference test fail on the previous implementation.
- [ ] Use `commit`'s `observeCheck` to collect final W203; append a candidate-labelled report only when `commit.code === 0`, including on no-op, and preserve every warning and its line.
- [ ] Run focused tests, `npm run typecheck`, `npm test`; update SKILL and obtain an independent review of the code.
