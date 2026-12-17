# Repair Guidance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make kept-body and criteria guidance reliable and batch rejects actionable without changing write guarantees.

**Architecture:** Share facts used by the existing write guards and render their next-step advice in the owning workflows. Close receipts do not plan maintenance, and the actual preview remains authoritative.

**Tech Stack:** TypeScript, Bun tests, Node 20+ CLI.

**Spec:** `docs/superpowers/specs/2026-12-18-repair-guidance-design.md`.

## Global Constraints

No public API, persisted format, release, CLI syntax, or write-protocol changes. Preserve existing exit classes and byte effects. Keep tester ledgers read-only; isolate verification builds. Verify changes to default golden expectations against frozen baseline and candidate, retaining all cases and inputs.

## Review Focus

Shared and unique reservation from multiple kept bodies; cited spans are not interchangeable with prose. Companion absent vs unexamined, duplicate history, single/batch close JSON warnings, and one rejected item in an otherwise valid manifest. The following tests pin those cases.

### Task 1: Kept-body advice (#387)

**Files:** `src/ledger.ts` (prune ownership), `src/drop.ts` (reservation sources), `src/ledger-check.ts` and `src/kept-body-advice.ts` (advice), `src/write/planners/close.ts` (receipt), `tests/check/repair-guidance.test.ts`, `tests/check/w272.test.ts`.

- [ ] Add close-receipt regression for named, dependent kept body with a missing companion (report and `warnings` do not suggest `prune`); add W250/W272 fixtures where two body ranges share a reservation and where the selected range holds the only key. Assert the real preview agrees and files do not change.
- [ ] Run the two tests on baseline and record the receipt and reference divergences.
- [ ] Use a per-document prunability query shared by diagnostics and `prune`. Resolve exact and range ownership without per-kept-body whole-table scans. Build kept-by-ID, closed/open singleton and overlap data lazily for relevant entries. Share inventory and boundary checks; protect split on overlapping row members.
- [ ] Expose a reservation-source iterator and range query from `src/drop.ts` using the same `allocation` contribution and retirement gates. Aggregate source extents, ignore uncertain companion proof for a definite negative, and use it once for W250/W272. Resolve per-target companion facts already seen by check; do not add reads. Close receipt and close candidate warning display show inline retention, not a follow-up write. Keep dry-run authoritative and prune guard unchanged.
- [ ] Rerun kept body, recovery and archive tests, including named/simulated Windows and stdin. Compare frozen vs candidate on a kept-body density fixture.

### Task 2: Criteria navigation and rendered guidance (#389/#390)

**Files:** `src/ledger-edit.ts`, `src/ledger-check.ts`, `src/close-workflow.ts`, `src/write/planners/{body,criteria}.ts`, `tests/check/{closing-criteria,repair-guidance}.test.ts`, `skills/issuemd/references/{check-codes,reading,writing}.md`, `docs/spec.md`.

- [ ] Pin English W285 with repeated historical labels and a named path with an apostrophe, the real `show --body-only` read, no suggested history deletion, no incorrect Chinese canonical label, and pre-existing zero-write refusal. Check W261, body wipe and closed-criteria redirections name actual file and issue. Existing Chinese W285 tests keep the comparison/strict/zero-write assertions, update the old text contract.
- [ ] Run against baseline, then make W285 rendering share label facts and `ledgerArgument`. Preserve historical comparison/ordering, no changes to criteria parsing. Offer specific readback; describe staging a reviewed replacement with `--dry-run` and the explicit close alternative. Update only confirmed placeholder paths and notes that would steer users to bare destructive writes.
- [ ] Verify docs via real commands and repeat the reference retrieval scenario. Sync English reading, W250/W272/W285 and safe paths without changing historical pointers or opening a new command.

### Task 3: Batch validation (#392)

**Files:** `src/write/text.ts`, `src/write/planners/new-manifest.ts`, `tests/write/new-manifest.test.ts`.

- [ ] Test a valid item, then an empty or whitespace-only `file`, with single suffix in stderr and JSON, correct item index, no unsupported flag, and byte-identical ledger/no companion; removing `file` previews a skeleton. Observe failure first.
- [ ] Return validation facts from the shared body normalization; pass the body-file rendering context only at the adapter. Use the batch's outer `fail` once with its own `file` remedy. Preserve single new/body, append and replace compatibility.
- [ ] Rerun both modes' tests and typecheck.

### Task 4: Integrate and hand off

- [ ] Independent implementation review, address material findings, then build into a new isolated output. Run frozen full tests, typecheck, native-policy simulation and growth gate serially with performance probes.
- [ ] Verify golden with `--report` on candidate; replay each changed view against old and twice against candidate, audit reasons and preserve exit/file effects. Back up the two affected files, replace only reviewed expectations and metadata, and replay default without `--corpus`.
- [ ] Show scoped diff, commit with attribution; fast-forward into local `main`. Rebuild an isolated main CLI and confirm gates and read-only verification (unchanged SHA-256 on three local snapshots). Update handoff without hardcoding HEAD, commit handoff on the session branch and integrate it. Attempt the explicitly authorized push once and record actual outcome; no waiting for CI, assume no result for a new SHA. Provide issue transfer prose and a numbered executive handoff of at most ten lines.
