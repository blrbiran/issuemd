# Exact ID retirement implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox syntax.

**Goal** A reviewed `expunge 27b` safely archives the exact closed issue and prevents only that identity from being allocated again.

**Architecture** Keep numeric range selection intact. Use a shared exact retirement parser and lookup throughout diagnostics, allocation, export ownership and sync. Reuse the expunge publisher.

**Tech Stack** TypeScript, Bun, existing frozen and golden fixtures.

**Spec** `docs/superpowers/specs/2026-12-13-exact-id-retirement-design.md`, including the review disposition.

## Global constraints

- Preserve numeric-only bytes and known JSON behavior. Test only isolated fixtures for writes.
- Gate mixed metadata before publishing. Bind new effects to the reviewed operation. Use no new archive format.

## Review focus

Bare sibling wrongly retired, selected suffix pointer missing on disk, malformed markers silently stripped, old numeric token used with newly meaningful metadata, duplicate target claims after interruption.

### Task 1: Exact retirement through the CLI

- [ ] In `tests/archive/expunge-to.test.ts`, write a reviewed `27b` move with bare `27` and `27a` still live, and assert exact table/target bytes, marker `27b`, and that `new --id 27b` and `reopen 27b` return retired. `find --include-expunged` attributes only exact matching bytes. Run and observe that current expunge refuses the suffix.
- [ ] In `src/issue-id.ts` and `src/ledger.ts`, add a bounded retirement-only codec using `parseId`, exact canonical strings and numeric range reuse. Keep `parseIdRanges`, `formatIdRanges` and skipped metadata numeric. Integrate the exact lookup across `src/cli-shared.ts`, `src/write/planners/{issue,sync,maintenance}.ts`, `src/{ledger-check,ledger-search,expunge,expunge-to}.ts` and callers reported by `rg`. Validate serialization and preserve the bare ID/suffix distinction in allocation and W282.
- [ ] Reuse exact singleton decoding in the export writer and reader. For exact suffix retirement, verify selected sidecar pointers against valid same-owner frames and reject unusable source metadata. Exercise older token refusal and target-first idempotence. Numeric-only behavior must replay as before.
- [ ] Run `TZ=UTC bun test tests/archive/expunge*.test.ts tests/check/missing-ids.test.ts tests/read/id-parsing.test.ts` and typecheck. Independently review the diff, run full suite and golden audit, then commit. Keep #320 independent.
