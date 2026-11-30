# Search Positions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans.

**Goal:** Expose all source column positions per find match and search closed-table criteria.

**Architecture:** Share the pipe-cell scanner with an additive source-offset mapping. Keep one result per field per line, preserve existing text mode unless `--positions` is supplied, and expose columns in JSON.

**Tech Stack:** TypeScript, Node 20, Bun tests.

**Spec:** `docs/superpowers/specs/2026-11-30-search-positions-design.md`

## Global Constraints

- Search is read-only; preserve snapshots, existing source ranges, exit codes and default text layout for existing matches.
- Columns use 1-based Unicode code point positions in decoded source lines, not UTF-16 or terminal width.

## Review Focus

- Escaped pipes and 1/2/3 preceding backslashes must map to actual source cells.
- The same text in ID/status/summary/criteria must not select the wrong cell.
- Emoji, combining characters and tabs each count as a code point.
- Multiple occurrences on one row stay in one field result.
- Closed reasons are searchable as criteria without being classified as references.

### Task 1: Source-aware literal search

**Files:** Modify `src/ledger.ts`, `src/ledger-search.ts`, `src/cli.ts`, `src/ledger-search.test.ts`, `docs/spec.md`, `skills/issuemd/SKILL.md`.

**Interfaces:** `splitCells` preserves its existing signature; a shared helper returns decoded cells with per-character source offsets. `SearchMatch` adds `column: number` and `columns: number[]`, and its `where` union adds `criteria`. `find --positions` changes text layout only when explicitly supplied.

- [ ] Write tests for `aaaa`/`aa` => columns `[1,3]`, emoji/combining/tab columns, raw source mapping of escaped pipes and odd/even backslashes, optional final pipe, duplicate text in other cells, and multiple hits in one field.
- [ ] Write tests for `summary` and closed `criteria` matching on the same row, line ordering, archive/reference line-level behavior, default text compatibility, `--positions` text, JSON, E120, malformed rows and empty patterns.
- [ ] Run `bun test src/ledger-search.test.ts` and confirm new columns/criteria tests fail before implementation.
- [ ] Extend the existing cell scanner to preserve original decoded results while producing source offsets; use a linear scan and literal non-overlapping search with safe handling of empty patterns.
- [ ] Add criteria matching and per-result columns; accept `--positions` only for `find`, preserve current default text and JSON structure apart from additive fields and new criteria hits.
- [ ] Run focused tests, `npm run typecheck` and `npm test`; document changed search scope, JSON columns and optional text flag. Obtain independent read-only review before merging.
