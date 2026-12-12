# Dogfood Reviewed Contracts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reject unreviewed conditional writes and show users and scripts what the tool will actually do.

**Architecture:** Reuse the shared write executor and archive witness. Keep check logic, warning classification, and phase-specific text separate from storage and compatibility replay.

**Tech Stack:** TypeScript, Node, Bun tests, gzip golden corpus.

**Spec:** `docs/superpowers/specs/2026-12-12-dogfood-reviewed-contracts-design.md` (final review decisions take precedence).

## Global Constraints

- Test actual writes on isolated fixtures only; do not change the dogfood ledger.
- Keep direct unconditional writes, existing persistent formats, exit meanings and actual write receipts except for the documented empty-input rejection and diagnostic corrections.
- Keep full/real Windows gates and retire no tests. Verify baseline first. Commit only reviewed, path-scoped changes.

## Review Focus

- Full token with unchanged ledger and a replaced or newly appeared archive: refuse, no file deltas.
- Empty or whitespace body after preview: distinguish input drift from fresh invalid data; `narrow --note-file` stays optional.
- A known-unchanged criteria candidate can still use its existing bare CAS.
- `--strict` on an error-only ledger fails with zero blocking warnings; do not lose metadata in full `check` diagnostics.
- Prospective receipt must not accidentally rewrite strings from filenames, labels or status; a no-op is not a pending write.

## Task 1: Bound writes and explicit body input (#338/#308/#335)

Files: `src/write/executor.ts`, `src/write/text.ts`, `src/commands/{body,close,issue-edit,write-shared}.ts`, `src/write/planners/{criteria,issue,body}.ts`, `src/cli-{help,shared}.ts`; tests in `tests/write/reviewed-contracts.test.ts`.

- [ ] Test `bare read CAS refuses a changed replacement` across criteria/narrow/body; `direct write stays supported`; `repeated criteria with bare CAS writes nothing`; compare existing full-token input drift, approval, and byte states.
- [ ] Test `archive moves refuse bare tokens` on body, close criteria, close note, and section; verify preview's full token applies. Test `archive-only change invalidates reviewed body movement` with unchanged source and target archived bytes after refusal.
- [ ] Test `explicit empty body input is invalid` on empty, whitespace+BOM, and stdin; `new` without a body still works, `--allow-empty-body` requires `--body-file`, `narrow --note-file` remains unchanged. Pin input drift precedence. Preserve reviewed manifest semantics for explicitly authorized removals.
- [ ] Run `TZ=UTC bun test tests/write/reviewed-contracts.test.ts` and see targeted failures on the old build. Implement via `requiresFullToken`, final normalized candidate comparison when relevant, `archiveReadSet` for body selection, and an explicit body-only validation boundary taking raw bytes.
- [ ] Re-run targeted suites, including frame reuse and input snapshot; typecheck. Update help and references with actual accepted token shapes. Keep whole-corpus migration for Task 4.

## Task 2: Archive and recovery messages (#334/#339/#337/#330/#336/#312/#324/#27/#278)

Files: `src/archive-file.ts`, `src/write/{executor,append-edit,text}.ts`, `src/{close-workflow,expunge,ledger-check}.ts`, `src/commands/read.ts`, `src/write/planners/{sync,maintenance,criteria,body}.ts`; references and `tests/{read,archive,tools,compact}/`.

- [ ] Test readonly archive refuses compact/body with exactly one `nothing written`, without close flags; close suggests its own safe alternatives; inject EPERM into the probe classifier, assert classification and errno. Preserve archive refusal exit codes and missing-archive hints.
- [ ] Test open expunge refusal no longer suggests literal `--status S`; never choose a closed status on the user's behalf. Assert symlink check/output agree on persisted realpath, and help states the distinct cwd basis. Test repeated round-memo labels have a usable nonconflicting replacement suggestion, W261 names `criteria` when there are no near aliases, and docs do not teach read tokens for reviewed writes.
- [ ] Test `check` and preview report the same selected logical payload when an already published middle frame splits a run. Do not alter rank rules; document `--block LABEL --dry-run` for explicitly reviewed selectors and preserve raw run bytes. Record #27 inline literal advice rather than adding heuristics.
- [ ] Run new assertions against old paths, implement archive-layer fact / caller-layer help separation, align documentation, then re-run scoped suites.

## Task 3: Machine contracts (#333/#253)

Files: `src/{ledger-check,cli-format,cli-commit,api-types}.ts`, `src/commands/read.ts`, `src/write/executor.ts`, affected receipt producers, `api/issuemd.d.ts.snap`, `tests/{read,write,cli}/`.

- [ ] Test mixed W201/W261, advisory-only, error-only, both flags, warning mirrors/metadata, and agreement across JSON read commands. Expected `strict: {ok, failures}` and warning `advisory` on every existing JSON read projection.
- [ ] Test that preview and apply have explicitly distinct receipts for ledger, archive, and export writes. No-op previews with a receipt say no changes; `unlock` and `adopt --report` retain existing preview functionality. Pin exact real apply receipt and text preview expectations.
- [ ] Run failing tests; implement classification via the existing advisory set and phase rendering in the producers, preserving present field order/shape; build and intentionally update the declaration snapshot. Run scoped tests and typecheck.

## Task 4: Verify, migrate, integrate

Files: compatibility tests under `tests/`, `golden/corpus.json.gz`, per-ID migration evidence in `docs/superpowers/specs/`, `docs/handoff/handoff.md`.

- [ ] Build a candidate into `.dist-test`. Collect golden report against untouched expectations. For each changed ID compare to baseline, replay candidate twice on each involved platform, certify intended result change and zero write on newly refused inputs; report ID/platform/field changes and retired counts. Preserve unrelated cases and registry. Do not downgrade existing safety assertions for comparisons to frozen executors.
- [ ] Run typecheck, focused/frozen contract tests and golden verify. Review the complete diff independently, replace changed oracle assertions only when equivalent or intentionally superseded. Review staged diff before commits (Co-Authored-By trailer).
- [ ] Fast-forward locally, run full validation once and build linked CLI; add handoff without hardcoded HEAD. Push only with this round's authorization and verify CI against the pushed commit. Report remaining issues and a short numbered handoff.
