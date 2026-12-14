# Self-contained expunge exports Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every newly retired ID's export durable before source retirement, self-contained for its reachable evidence, and verifiable by exact ID across check/find/expunge/repair.

**Architecture:** First close the numeric-ID publication race in the existing before-ledger target path. Then add one indexed streaming export reader and one v2 per-ID authoritative route marker containing both the required proof version and digest. Reuse existing frame ownership, target publication and source CAS machinery; keep v1 files readable as explicitly unverified history.

**Tech Stack:** TypeScript, Node filesystem primitives, Bun test, existing archive frame grammar and write executor.

**Spec:** `docs/superpowers/specs/2026-12-14-recoverable-expunge-design.md` (independently reviewed).

## Global Constraints

- Never edit the tester ledger or physically remove source archive frames.
- A v2 claim with missing required fields is damaged; it never degrades to v1/W287 advisory.
- Old v1 routes remain readable and safely appendable only under their old constraints; old tools are ineligible writers after v2 route markers appear.
- Preserve exact ID semantics, interval-based retirement handling and no-follow target reads.
- Do not claim cross-file atomicity; recheck the target immediately before source rename and document the remaining filesystem race.
- Target discovery, check and find are bounded and stream payloads; historical numeric spans are never expanded into per-ID maps.

## Review Focus

- Numeric and suffix targets must receive identical final publication checks; test both at the last pre-rename hook in Task 1.
- A proof record is one v2 authoritative route marker; deleting its digest cannot become legacy-unverified; test in Task 3.
- A target may contain v1 legacy IDs and new v2 IDs together; test each record independently in Tasks 3–5.
- Duplicate/stale target copies must not become current search hits; test route relocation and find in Task 5.
- Read-budget exhaustion must preserve already-proven errors and report unverified remaining IDs; test bounded scans in Task 4.

---

### Task 1: Move target verification to the final source-rename guard

**Files:**
- Modify: `src/write/planners/maintenance.ts`
- Modify: `src/write/target-dependency.ts`
- Modify: `src/write/executor.ts`
- Modify: `src/cli-commit.ts`
- Modify: `src/io.ts`
- Test: `tests/archive/expunge-to.test.ts`
- Test: `tests/archive/expunge-target-binding.test.ts`

**Interfaces:**
- Add a final pre-rename dependency callback to `writeAtomically`; it runs after source identity/hash and lock ownership checks, immediately before the source rename.
- `targetPublicationGuards` separates early read-set verification from final target inode/content verification.

- [ ] Add RED tests for numeric-only #1/#5 batches where the target is removed or replaced by a same-byte/new-inode file at `expunge-target-verified` and at the last pre-source-rename stage. Assert source rows remain and existing target bytes are not overwritten.
- [ ] Run `bun test tests/archive/expunge-to.test.ts tests/archive/expunge-target-binding.test.ts` and confirm the numeric/final-stage cases fail.
- [ ] Enable `durableDependency` for every selected exact ID, not only suffix IDs.
- [ ] Add the final callback after source CAS and lock checks; retain early dependency checks and preserve target receipts when durability is unsupported.
- [ ] Run the focused tests on the host and Windows policy simulation. Record intentional frozen/golden effects.
- [ ] Commit this safety stage.

### Task 2: Build one per-ID export evidence model

**Files:**
- Modify: `src/expunge-evidence.ts`
- Modify: `src/expunge.ts`
- Modify: `src/archive-file.ts`
- Test: `tests/archive/expunge-evidence.test.ts`
- Test: `tests/archive/retirement-safety.test.ts`

**Interfaces:**
- Add an export attachment model indexed by exact owner ID; each item carries original row bytes, inline chunks, ordered reachable frame identities and encoded payloads.
- Frame closure uses existing `FrameIdentity` and archive scanners; it rejects duplicate/ambiguous ownership and missing transitive dependencies before target publication.

- [ ] Add failing fixtures for archived criteria, body, close-note and evidence frames, nested kept-body evidence, sibling owners and duplicate frames.
- [ ] Extend the existing expunge ownership proof to return a bounded per-owner closure without materializing unrelated frames.
- [ ] Embed only the validated reachable frame payloads in that owner's existing attachment section. Keep source archive frames unchanged.
- [ ] Assert complete reads/searches with the source companion absent and zero writes when any dependency is missing or ambiguous.
- [ ] Run expunge evidence/retirement focused tests.
- [ ] Commit this stage.

### Task 3: Add v2 per-ID route and content proof

**Files:**
- Modify: `src/expunge-to.ts`
- Modify: `src/expunge-destination.ts`
- Modify: `src/expunge.ts`
- Modify: `src/write/planners/maintenance.ts`
- Modify: `src/ledger.ts`
- Test: `tests/archive/expunge-to.test.ts`
- Test: `tests/archive/expunge-target-binding.test.ts`

**Interfaces:**
- New authoritative marker: `<!-- issuemd:expunged-to:v2 id=ID owner="BASENAME" path="RELATIVE" sha256=HEX64 -->`.
- Digest input is domain-separated and length-framed: proof version, owner, exact ID, canonical relative path, exact closed header, exact exported row bytes, and ordered owner chunks including frame kind/key/full SHA/payload bytes.
- Old `<!-- issuemd:expunged-to: … -->` remains v1; v2 marker with missing/invalid digest is damaged.

- [ ] Add failing tests for v2 marker round-trip, missing digest, wrong owner/path, altered row/cell, ID swap, missing/extra row, reordered or changed attachment, mixed v1/v2 target, duplicate active route and relocation of one ID while other routes stay unchanged.
- [ ] Implement a canonical length-framed digest and per-ID route inventory; keep legacy parsing separate and explicit.
- [ ] Make a v2 route marker the single authority for path + proof version + digest. A malformed v2 marker returns damaged, not v1 fallback.
- [ ] Update only selected exact IDs' current routes in the source candidate and verify the candidate is byte-conserving for all other retirement records.
- [ ] Run expunge target tests and check the test oracle diffs; no legacy record is silently upgraded.
- [ ] Commit this format stage.

### Task 4: Share a bounded streaming export verifier

**Files:**
- Modify: `src/expunge-to.ts`
- Modify: `src/ledger-check.ts`
- Modify: `src/ledger-search.ts`
- Modify: `src/expunge-repair.ts`
- Test: `tests/archive/expunge-to.test.ts`
- Test: `tests/archive/expunge-repair.test.ts`
- Test: `tests/archive/expunge-search.test.ts`

**Interfaces:**
- One exported verifier returns per-target owner state, per-ID row completeness, proof state (`legacy-unverified | verified | missing | damaged | not-checked`), and bounded scan coverage.
- `check`, `find`, `expunge` preparation and `repair-export` consume the same indexed row/attachment model where read budgets overlap.

- [ ] Add failing tests for legacy ownerless tables, v1 missing targets, v2 missing proof/digest, missing target, duplicate route, budget exhaustion, and `find --include-expunged` withholding v2 hits until verification completes.
- [ ] Implement a single no-follow streamed scan per target; count physical frame identities before de-duplication, hash fields incrementally and materialize only required rows/hits.
- [ ] Report legacy W287 advisory unchanged. For v2: proof/owner/missing/duplicate errors fail `--strict`; `not-checked` is a non-advisory warning and fails strict. Preserve verified diagnostics even if a later scan bound is reached.
- [ ] Make `find` ignore unregistered stale copies and stage v2 results until the target's proof state is known.
- [ ] Keep `repair-export` limited to its existing historical repair contract; it cannot recompute or bless a contradictory v2 digest.
- [ ] Run all expunge check/find/repair tests and the Windows policy simulation.
- [ ] Commit this verifier stage.

### Task 5: Documentation, review and full verification

**Files:**
- Modify: `skills/issuemd/SKILL.md`
- Modify: `skills/issuemd/references/writing.md`
- Modify: `skills/issuemd/references/compaction.md`
- Modify: `src/commands/maintenance.ts` (help/receipts if needed)
- Test: `tests/tools/skill-consistency.test.ts`
- Test: `tests/oracles` only by adding reviewed effects; never delete cases or retirements.

- [ ] Document v1 legacy/unverified state, v2 required fields, owner mismatch, `--strict`, find coverage and “commit export with ledger”.
- [ ] Run typecheck, focused tests, full frozen suite, golden verification, build, Windows policy simulation and growth gates at commit boundaries.
- [ ] Review intentional corpus/output changes with per-case evidence; preserve all fixtures and retirements.
- [ ] Commit docs and verification updates.
