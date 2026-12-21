# Source Blocks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Protect fenced code and HTML bytes in mixed containers and accept proven safe `<pre>` body seams.

**Architecture:** Use ordered container traversal for positive original-source literal facts. Consumers reuse those facts but the structural and historical projections keep their own authority rules. Keep the work on the existing `fix/…` branch after the numbering slice.

**Tech Stack:** TypeScript, Node 22+, Bun tests, local CommonMark comparison, no runtime dependency.

**Spec:** `docs/superpowers/specs/2026-12-22-round23-source-blocks-design.md`, including independent review constraints.

## Global Constraints

Preserve user bytes, rendering comment semantics, title recovery, W240, hidden numbering and existing original offsets. No parser dependency, migration or scope expansion to complete CommonMark. Use the frozen build `.dist-round23-base`. Don't edit the tester's ledger.

## Review Focus

1. A literal extra `>` cannot close or open a block. 2. A partly consumed tab can keep a list or leave nested indentation. 3. A blank line and missing quote prefix must not carry raw HTML into outer prose. 4. A corrected literal fence may expose or hide a former ID record. 5. An old top-level block of the same type can absorb an apparently independent incoming block.

### Task 1: Ordered container boundaries and their consumers

**Files:** `src/scan.ts`, `src/markdown-blocks.ts`, `src/write/append-edit.ts`, `tests/body/raw-html-view.test.ts`, `tests/body/body-manifest-cli.test.ts`.

- [ ] Add failing CLI cases: `- > ~~~` or `- > <pre>` with `deadbeef1`, plus `cafebabe2` outside, so hash preview edits only `cafebabe2`; both orders, tab continuation, literal extra `>`, container exit into real top-level block; `show.criteria === "real"` with a fake criterion in a mixed comment. Top-level same-kind splice returns exit 3 and both source provenances stay untouched; batch second-item rejection writes nothing.
- [ ] Run `TZ=UTC bun test tests/body/raw-html-view.test.ts tests/body/body-manifest-cli.test.ts` and confirm the baseline fails for the reported boundary reasons.
- [ ] Keep `containerFacts(lines: string[]): ContainerFacts` as the cache boundary. Inside, match prior ordered list/quote frames using original offsets with display columns, then admit new ones only outside a literal; compare the opener depth on continuation. Populate the shared line sets and opener map, including top-level terminator-based HTML and existing fence origins for splice comparison. Avoid deep stack scanning over short empty lines. Follow the documented physical-versus-rendered comment boundary rather than adding a new comment lexer.
- [ ] Verify the focused body tests and scanner work tests (`tests/check/scan-work.test.ts`); add a count or bounded input regression for the hot path if it regresses.

### Task 2: `<pre>`, legacy preservation and integration

**Files:** `src/scan.ts`, `src/markdown-blocks.ts`, existing historical projections in `src/ledger.ts`, `src/ledger-search.ts` as required, `tests/check/managed-content-authority.test.ts`, body tests above, `docs/spec.md`, `CHANGELOG.md`.

- [ ] Add closed `<pre>` + standalone backticks contrasts: new and append accept, exact bytes remain, following real issue and appendix readable; genuinely unclosed `<pre>` and an open rendering comment remain refused. Test old table/explicit prose number and hidden preamble facts beside the corrected boundary, plus W240 scope.
- [ ] Observe the expected source failures. Distinguish closed HTML fence masking from RCDATA recognition; track delimiters before committing them as literal only for a proved closed block. Preserve the round-22 historical heading/range evidence on changed ownership; gate compatibility work on relevant changed facts and verify on frozen inputs. Retain legacy W240 and L1 separately.
- [ ] Run typecheck, focused tests (`tests/body`, `tests/check`, `tests/write/new-manifest.test.ts`) and review the entire change. Update the public spec and change log. Keep edits independent from the tester file.
- [ ] Verify golden both policies, audit intended changes with `golden.mjs audit`, re-record only expectations+meta, compare three real ledgers read/preview, and run paired growth and container measurements. After gated local merge run build + full native and win32-policy tests and golden at Node 22; push once under current authorization and check each job if allowed.
