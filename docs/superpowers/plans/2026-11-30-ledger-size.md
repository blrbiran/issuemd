# Ledger Section Size Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** Add accurate raw-byte H2 size distribution to `check --json` without writing ledgers or changing existing fields.

**Architecture:** Read the source buffer once, use a separate bounded single-pass visible heading scanner, then calculate raw byte intervals from physical line starts. Preserve the existing parser, warnings and decoded-byte compatibility fields.

**Tech Stack:** TypeScript, Node 20 Buffer and filesystem, Bun tests.

**Spec:** `docs/superpowers/specs/2026-11-30-ledger-size-design.md`

## Global Constraints

- External ledgers are read-only. Existing output fields, snapshots, check exit codes and text output stay unchanged.
- Raw-byte partitions sum exactly to the input Buffer length, including malformed UTF-8.

## Review Focus

- BOM on a first-line H2 belongs to preamble, not the H2.
- Raw HTML and code fence delimiters nested inside each other are literal.
- An unclosed block must not fabricate certainty about its containing H2.
- An H1 after H2 separates `unsectionedBytes` from `unattributedBytes`.
- CRLF and no final LF cannot acquire or lose bytes.

### Task 1: Scan visible section headings and report byte distribution

**Files:** Modify `src/scan.ts`, `src/ledger-read.ts`, `src/cli.ts`, `src/round22.test.ts`, `docs/spec.md`, `skills/issuemd/SKILL.md`; create `src/section-size.test.ts`.

**Interfaces:** `loadFile` returns `{src: string, raw: Buffer}`; `ledgerSize(ledger, src, raw)` retains prior fields and adds `rawBytes`, `preambleBytes`, `unsectionedBytes`, `unattributedBytes`, `sectionsComplete`, `sections`. A new `scanSizeHeadings(lines)` returns visible H1/H2 and any unclosed block opener.

- [ ] Add tests for BOM+`## 中文\r\n` yielding raw=14, preamble=3, first section=11; raw `FF 0A` yielding raw=2, prior bytes=4, preamble=2; empty input; CRLF/no trailing newline; repeated H2; mid-file H1 and complete EOF. Assert exact ranges and partitions, not only totals.
- [ ] Add scanner fixtures for code fence, comments, ordinary and raw-text HTML, HTML with literal fences, fenced HTML, list-indented/outdented fences, inline comment and custom HTML. Assert the exact visible titles and `sectionsComplete`.
- [ ] Add unclosed block tests: `## A\n# B\n<!--\n## C\n` yields A=5, unsectioned=4, unattributed=10; unclosed blocks in preamble and H2 retain the specified byte partitions. Compare file and stdin JSON for identical buffers, including on exit 3.
- [ ] Run `bun test src/section-size.test.ts` and confirm absent fields and scanner behavior fail before implementation.
- [ ] Implement the document-level scanner with mutually exclusive fence, comment, raw HTML and ordinary HTML states, list indentation handling, and bounded EOF handling per spec; do not alter existing `scan()`.
- [ ] Compute the byte offsets and partitions, surface the additive JSON fields from the one captured buffer, and update the exact field assertion in `src/round22.test.ts`.
- [ ] Run targeted tests, `npm run typecheck`, and `npm test`; compare three real ledgers read-only and confirm their SHA-256 values are unchanged. Update documentation and obtain independent implementation review.
