# Closed-issue archive catalog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give a closed issue with archived content one bounded-size source pointer without copying its real history.

**Architecture:** Canonical content-addressed owner and member identities over descriptor-scoped physical archive facts. An internal persistent binary radix directory is a candidate for bounded allocation per edit. Only turn on durable format after the archive/export/read and write consumers use the same live attachment projection and publication proof.

**Tech Stack:** TypeScript, Bun, Node 20+, existing SHA-256 frame and reviewed write infrastructure.

**Spec:** `docs/superpowers/specs/2026-12-15-closed-issue-archive-catalog-design.md` (including independent review dispositions).

## Global Constraints

- Never synthesize ownership or reserialize unchanged attachment frames. Source ledger anchor cost independent of member count.
- Fail closed for missing and ambiguous physical members. Exact IDs. Track active and historical identity separately.
- Preserve old format, command semantics and export proof bytes; no durable new grammar until Tasks 2–4 all pass.
- Work against fixtures, not tester data. Native Windows companion-write policy remains in force.

## Review Focus

- A syntactically valid old root substituted for current root is still wrong; verify independent witness.
- Opening a closed issue must not discard historical note numbers or evidence it did not restore.
- Repeating a physically duplicated header is not a unique digest match.
- A cheap persistent update does not establish cheap filesystem publication: measure both.
- A catalog root written successfully without source CAS is not permission to claim its leaves.

### Task 1: Internal bounded directory and exact witnesses

**Files:** `src/closed-issue-catalog.ts`, `tests/archive/closed-issue-catalog.test.ts`. Optionally split pure tree operations into `src/closed-issue-catalog-tree.ts` if the canonical validation seam remains one public-to-repo module. Do not register a CLI verb or durable archive frame kind at this stage.

**Interfaces:** `emptyClosedCatalog(owner: string): ClosedCatalog`; `verifyClosedCatalog(owner: string, root: string, read: (sha256: string) => { count: number; payload: string } | undefined): ClosedCatalog | {problem:string}`; `editClosedCatalog(catalog: ClosedCatalog, edits: readonly CatalogEdit[]): {root?: string; written: readonly {sha256:string; payload:string}[]} | {problem:string}`; `CatalogEdit = {add:FrameIdentity} | {remove:FrameIdentity}`; `ClosedCatalog` exposes `owner`, `root`, and `members(): readonly FrameIdentity[]`. `closedCatalogWitness(roots: readonly {id:string; sha256:string}[]): {count:number;sha256:string}|{problem:string}`.

- [ ] Write Bun tests for branch/leaf failures (unavailable, physical count 2, root SHA mismatch, owner `8` vs `8a`, same body slot with two digests, cycle/depth/slot mismatch, unrelated escaped source string). Compare deterministic root/rebuild and paths, old node bytes, note partial removal, and sorted per-ID witness with old root replaced.
- [ ] Run `bun test tests/archive/closed-issue-catalog.test.ts` to observe RED against an empty stub interface; expected failure is the first attempted note/member operation.
- [ ] Implement fixed width slot keys: 1 tag nibble (body, criteria, close-note, evidence) and 64 lower-case hex positions, padded note ordinal or exact evidence SHA; body/criteria each a singleton. Identity stores full original kind/key/SHA. Use a deterministic binary Patricia trie (strictly increasing branch bit, highest differing key bit; collapse unary after removal). Candidate canonical one-line JSON includes owner and version, `leaf` + exact member or `branch` + bit and full child SHA; same payload SHA convention as `archive-file`. Require canonical object and verified count one/hash/owner/slot/range on read. Bound nodes/depth and retain physical identity facts; unverified metadata cannot become an edit base. Expose original active member order by kind, numeric note order, stable evidence key. Use a small edit overlay, do not serialize the flat membership; emit only newly reachable nodes absent from the verified old tree. Witness uses domain-prefixed, canonical ordered exact IDs + SHA, rejects duplicate IDs even with same digest.
- [ ] Run new tests, `npm run typecheck`, and `bun test tests/archive/section-retirement-claims.test.ts tests/archive/expunge-v2-closure.test.ts`; verify all good. For 256/1,024/4,096 independent note additions prove emitted path and output bound relative to actual count, not whole-list rewrite.

### Task 2: Shared exact active ownership vs legacy diagnostic adapter

**Files:** `src/archive-edit-plans.ts`, `src/archive-check-facts.ts`, `src/ledger-check.ts`, `src/ledger-read.ts`, `src/ledger-search.ts`, a dedicated `src/closed-issue-archive-claims.ts`, `tests/archive/closed-issue-archive-claims.test.ts`.

**Interfaces:** one request `(parsed ledger, physical facts, optional exact selection) → roots, active members, authored source spans, per-owner diagnostics`; one legacy adapter from provable body/criteria/note/evidence inventory; distinct physical frame keys and line range cleanup.

- [ ] Write failing tests for preserving legacy attachment projections, identical nested evidence, duplicate physical matches, lost root with surviving witness, old root substitution, inactive historical frame suppression, ordinary `list` not opening the archive, and visibility/range rejection.
- [ ] Verify RED then implement the claims adapter first; don't overload conservative W279 folds with exact live slot eligibility. Resolve active catalog membership using Task 1 plus one descriptor; preserve each consumer's context and fallback rules. Account for unchanged row/diagnostic properties.
- [ ] Run the claim tests and legacy archive targeted suite; ensure no candidate golden file diff for old ledgers unless independently approved. Leave format write off.

### Task 3: Recoverable export and handoff of archive ownership

**Files:** `src/expunge.ts`, `src/expunge-closure.ts`, `src/expunge-proof.ts`, `src/close-workflow.ts`, `src/reopen-workflow.ts`, `src/close-notes.ts`; tests `tests/archive/closed-issue-archive-roundtrip.test.ts`.

- [ ] Write RED for v2 export without companion, old v2 routes still verifiable, root/nested payload deleted or duplicate, selective relocation, reopened exact body/criteria but retained history and `--supersedes`, optional inline keeping, CLI Windows refusal/same bytes.
- [ ] Replace per-line semantic assumptions with the claims projection while preserving source physical byte splices. Add a schema-dispatched bounded reader for catalog closure in v2 chunks; verify actual serialized candidate like existing v2. Use existing raw envelope reads; no speculative path guessing or rehashing historical claims. Restore body/criteria and transfer remaining claims without reshuffling note ids.
- [ ] Run round-trip, old export, section, and platform policy tests. Keep default-write off.

### Task 4: Activation and normal writes with durable publication

**Files:** `src/write/planners/compact.ts`, `src/write/planners/close.ts`, `src/write/executor.ts` (share final archive witness guard), `src/cli-help.ts`, write docs, tests `tests/archive/closed-issue-catalog-publication.test.ts`.

- [ ] RED: bind exact ledger/companion and candidate; fail if old CLI would silently consume unproven active layout, archive is swapped after readback, source is edited mid-commit, platform disallows archive writes, or reused physical candidate has another raw envelope under same digest. Positively test repeated reviewed migration, an activation with no eligible IDs, changed per-kind edits without additional ordinary compaction, unselected byte preservation, and corrupt kept-body refused.
- [ ] Connect one reviewed activation entry; keep old writers isolated and record observed minimum version behavior, no silent opt-in. Use existing planner, archive reuse, installation, final identity and ledger replacement order. Add regular workflow tracking for activated ledgers without hiding explicit inline options. Never claim unreachable root members. If any gate remains red, do not register persistent writer.
- [ ] Compare observed growth, archive bytes read/written, new control bytes and RSS under ordinary recent workloads and injected large archive; retest forced baseline, golden and Windows policy. Review actual CLI/real sample gaps before activation and provide exact retest commands.
