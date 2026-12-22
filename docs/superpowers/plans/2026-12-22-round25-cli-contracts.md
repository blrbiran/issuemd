# Round 25 CLI Contracts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. TDD with RED → GREEN before each fix.

**Goal:** Prevent silent replacement of bytes, preserve real read provenance, and reject contradictory options.

**Architecture:** Validate bytes where they become text; keep the original document as view provenance; validate CLI alphabet and mode at argument boundaries. Avoid new formats.

**Tech Stack:** TypeScript, Node 22+, Bun, existing corpus and gates.

**Spec:** [2026-12-22-round25-cli-contracts-design.md](../specs/2026-12-22-round25-cli-contracts-design.md)

## Global Constraints

Spec scope and independent review amendments; no weakening of write gates, no new format or platform capabilities, tester-owned files stay read-only. Keep package constraints and test ceilings intact. Commits are path-scoped. Publish only the single explicitly authorized attempt after local integration and verification.

## Review Focus

- A changed preview input now contains malformed UTF-8: still prefer stale input status.
- Original CRLF/raw bytes and archive positions survive record expansion.
- Missing root vs missing member and projecting list fields.
- Values that look like flags, singleton closed selectors, and `--` delimiters.
- Index header examples inside markdown cannot disable indexing.

### Task 1: UTF-8 and read failures (#481/#478)

- [ ] Add a table-driven command test for body/criteria/narrow/close bytes and I/O, plus file/stdin and reviewed changes where applicable. Verify invalid and truncated bytes refuse with no actionable token; clean U+FFFD still works.
- [ ] Run RED on new, narrow, criteria and close I/O. Implement checks in `write/text.ts`, `commands/write-shared.ts` and remove false close encoding case in `cli-preview.ts`. Keep raw byte capture, use Node `isUtf8` at validation, existing manifest decode guards and BOM binary limits. Verify targeted input tests and commit.

### Task 2: Closed read provenance (#477/#482/#483/#484/#487/#471)

- [ ] Add real archive fixtures: read original SHA-256 snapshot after expansion, kept body and archived criteria coordinates, archived notes origin, unreadable records in three `show` formats and `list --with-body`, closed occurrence on the canonical table only.
- [ ] Run RED, then implement a source-preserving record expansion with original `LedgerDocument` read context, a projection for existing and synthesized lines, physical byte snapshot, and non-duplicated archive read as far as the existing resolver permits. Reuse fixture coverage for selectors, invalid history and structured fields. Preserve plain-list fast path and write expansion. Verify focused tests, API/architecture gates, then commit.

### Task 3: Options and safe item instructions (#472–#474/#479/#480/#475/#476)

- [ ] Test CLI usage errors at token and mode boundaries, inputs that look like flags, stale good-format token, permitted repeats, and executable append-to-criteria hint. RED should expose actual ignored/mixed flags.
- [ ] Centralize dry-run/if-unchanged and boolean duplicates before opening ledger. Add command-specific mode validation in `commands/{sync,body,body-manifest,criteria,close}.ts` in agreement with help. Fix add-item help and append refusal, leave actual batch write feature deferred. Verify tests and commit.

### Task 4: Visible archive-index config (#486)

- [ ] Test absent, visible, fenced, raw HTML and multiline comment marker controls (read and write); observe index generation and valid output. RED for hidden flags.
- [ ] Filter marker candidates in `archive-index-config.ts` through existing metadata ownership; when record view expanded, pass the physical context. Preserve environment and no-marker fast path. Verify archive index tests and commit.

### Task 5: Review and integration

- [ ] Independent code review, confirm before fixing. Build and compare golden with frozen baseline; audit all differences, install only approved expectations/meta, replay both Node floors; compare three real ledgers without modifying inputs. Verify changes, focused/full suite as required and absolute/relative growth gates.
- [ ] Fast-forward main, build and verify, update handoff. Attempt the authorized push once only; record actual result and per-job CI when available. Provide copyable plain-text feedback and a short numbered chat-only handoff.
