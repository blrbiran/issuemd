# Explicit dependency edges Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make exact explicit dependency edges readable on the same ledger snapshot and usable by external SVG rendering.

**Architecture:** A visible, versioned preamble block is the only source. One parser/index/validator supports read projections, a pure write planner and source/candidate guards. No graph-rendering dependency in the CLI.

**Tech Stack:** TypeScript, Node 20+, Bun tests, example Node script and optional Graphviz.

**Spec:** `docs/superpowers/specs/2026-12-15-explicit-dependency-edges-design.md` (revised after independent review).

## Global Constraints

- `depends-on` only; canonical exact ID, no inference, no scanned wide range expansion, no duplicate reverse data.
- Retired endpoint stays explicit, distinguish missing and ambiguous. No changes to v2 export contents or layout.
- Single write pipeline; complete reviewed token when supplied, and no writes on invalid input.
- New relation flags only extend explicitly requested JSON. No new package exports or runtime dependencies.

## Review Focus

- A fake fenced block in replaced prose does not become relations or prevent moving it.
- An ordinary edit cannot delete a whole root block without introducing a malformed marker.
- Deleted edges must remain removable even when another cycle remains, and exact comparisons ignore physical line shifts.
- Wide ranges, live suffix and retired bare numbers do not collapse into the same node or expand beyond current limits.
- Filtered nodes or malicious JSON text cannot disappear silently or inject DOT controls/commands.

### Task 1: Inventory, validation and write

**Files:** create `src/issue-relations.ts`, `src/write/planners/relations.ts`, and `tests/write/relations.test.ts`; integrate `src/ledger-check.ts`, `src/cli-commit.ts`, `src/cli.ts`, `src/cli-shared.ts`, `src/cli-help.ts`, `src/write/types.ts` if needed.

**Interfaces:** `inventoryRelations(ledger: Ledger): { edges: readonly RelationEdge[]; range?: { start:number;end:number }; problems: readonly RelationProblem[] }`, `relationView(ledger: Ledger, exactExtras?: readonly string[]): RelationView`, `planRelate: Planner<{from:string;to:string;remove:boolean}>`. The view exposes edge identity and exact endpoint resolution, with structural and semantic problems separately. `relate` changes managed block only.

- [ ] RED for add/apply/delete, no-op, exact suffix, two closed/active owners, retired and missing endpoints, two independent cycles (remove one without hiding the other), syntactically malformed block handling, full S-I and wrong operation rejection, A→B→C rejecting C→A, and post-placement `close` or `compact` preserving bytes. Test ordinary candidate losing entire block at the shared gate; test fenced examples do not count.
- [ ] Run `bun test tests/write/relations.test.ts`, expect new CLI and diagnostic assertions to fail on baseline.
- [ ] Implement marker parsing in a visible preamble slot, exact endpoint interval lookup using sorted requested IDs and a row coverage sweep, and iterative sparse cycle detection. Implement canonical write splice with strict selected operation. Check ordinary writes preserve the managed block independently of diagnostics; only relation planner may request the exact mutation. If repairs allow existing problems, compare by stable from/to evidence, not positions. New diagnostic E135 for relation damage; inspect existing taxonomy before adding help and reference documentation.
- [ ] Run the relation and write contract tests and typecheck; preserve zero changes to unrelated rows by byte equality.

### Task 2: Same-snapshot JSON and external renderer

**Files:** `src/commands/read.ts`, `src/cli-help.ts`, `src/cli-shared.ts`, `examples/dependency-graph.mjs`, `tests/read/relations-view.test.ts`, `tests/cli/dependency-graph.test.ts`, `skills/issuemd/references/reading.md`, `docs/spec.md`.

**Interfaces:** `list … --json --relations` optional `relations` and `relationNodes` subordinate fields; example reads that JSON from stdin and writes DOT to stdout. Missing, retired and ambiguous endpoints explicitly tagged; snapshot is reused from the same source.

- [ ] RED for compression preserving sparse edges across a million-member range, optional expanded case, related and unrelated filters, closed/retired/dangling identities, absent graph, exact fields, invalid combos, deterministic output and quoting CJK, newline, quote, angle, backslash.
- [ ] Run the view and graph tests; confirm RED from missing flag/script, without new persisted test data outside temporary fixtures.
- [ ] Add optional same-snapshot projection using the existing row read; do not recompute a separate list or force expansion. Validate and render through a tiny external DOT encoder with generated stable internal IDs, literal escaping for all quoted attributes, controlled title lengths and snapshot provenance. Add reproducible command examples and error reference. Use Graphviz smoke only if installed; DOT test is mandatory.
- [ ] Run both focused test files, forced Linux-policy suite, golden with audited help-only adjustments, and growth gate comparison. Record actual graph smoke availability and commit only checked scope.
