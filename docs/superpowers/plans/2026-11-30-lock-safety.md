# Cooperative Lock Safety Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** Prevent cooperating CLI writers from deleting a live or newly acquired lock and losing a successful write.

**Architecture:** Keep exclusive-create lock acquisition but remove all automatic lock takeover. Protect report output from lock or ledger clobber by requiring exclusive creation, and surface failures to release a held lock without misreporting successful commits.

**Tech Stack:** TypeScript, Node 20, Bun and subprocess tests.

**Spec:** `docs/superpowers/specs/2026-11-30-lock-safety-design.md`

## Global Constraints

- Old and new CLI versions must not run concurrently under the guarantee; raw library writes and hard-link aliases remain outside it.
- Existing report files are not overwritten; stale lock removal is manual only after stopping every writer and explicit user consent.
- Dry-run/no-op and conflict exit codes retain their existing semantics.

## Review Focus

- Old live locks and dead-owner locks must both survive a waiting writer.
- A report destination named as another ledger's lock must never be created or overwritten.
- An existing report target must never be truncated, even if it begins `adopt: `.
- A successful ledger commit with failed unlock must clearly report both facts.
- No-op and dry-run continue without acquiring an existing lock.

### Task 1: Prevent stale lock takeover and report clobber

**Files:** Modify `src/cli.ts`, `tests/bin.test.ts`, `src/round22.test.ts`, `docs/spec.md`, `skills/issuemd/SKILL.md`; add focused tests if needed.

**Interfaces:** `lockedWrite` and `adopt --report` keep their public CLI names. Report file creation now uses exclusive creation; an existing report must be given a new path.

- [ ] Add subprocess tests for a live lock older than 30 seconds, a dead PID lock and an empty lock: a real write exits 4 within the deadline, and both ledger and lock bytes remain unchanged. Update the existing dead-lock test to the new contract. Add no-op and dry-run under a lock tests.
- [ ] Add tests for `adopt --report` targeting an existing report, another ledger beginning `adopt: `, a differently cased `.*.issuemd-lock` name and a symlink: each refuses and preserves bytes. New report paths still succeed.
- [ ] Run the focused Bun tests and confirm old code fails because it removes a stale lock and overwrites an old report.
- [ ] Remove stale/PID takeover from `lockedWrite`; use a monotonic deadline and never unlink a lock not acquired by this call. Preserve PID writing and timeout diagnostics. For report paths reject reserved lock names and atomically create only with `wx`; do not open an existing path for writing.
- [ ] Report lock cleanup failures explicitly: preserve primary failure, or retain success exit code while warning the ledger was committed and the lock may remain. Cover injected lock initialization and release failures, including adopt report failure after ledger commit.
- [ ] Run focused lock/report tests, `npm run typecheck`, and `npm test`; update `docs/spec.md` and `skills/issuemd/SKILL.md` with the new manual recovery and report path contract.
- [ ] Obtain an independent read-only review and fix verified issues with RED/GREEN tests before integration.
