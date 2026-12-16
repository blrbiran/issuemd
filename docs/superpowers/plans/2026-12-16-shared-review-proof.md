# Shared review proof Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Avoid re-review of unchanged notes after unrelated issue edits; permit distinct explicit reviews at the two supported insertion sites to merge safely.

**Architecture:** Planners propose one splice; one final-candidate proof validates exact or bounded relocatable effects. Use the existing commit guard, date, stamp allocation and CAS; no extra durable artifacts or global plan DTO.

**Tech Stack:** TypeScript, Node.js 20+, Bun tests and frozen CLI replay.

**Spec:** [Shared review proof](../specs/2026-12-16-shared-review-proof-design.md).

## Global Constraints

Do not edit tester files; use private fixtures. No `--if-plan v4`, production closed-catalog write, new runtime dependencies, new persistent ledger format, or weaker r1/r2/r3 admission. Plan tasks are sequential; only date binding is independently spec-gated.

## Review Focus

- Automatically generated or suffixed note label: exact effect only, never relocatable (§1).
- No criteria before a following indented issue heading: equivalent tail safeguard (§1).
- A later stamp before an earlier stamp in physical order: each site's linear replay and union continuity (§2).
- Empty separator vs generated right padding, including CRLF and final newline: retain exact old blank bytes or decline r4 (§2).
- Date-spanning applications that previously reused frames and normal commands that never write a date: separate date contract (§3).

### Task 1: Exact ordinary `narrow` proof

**Files:** `src/write/review-note.ts`, `src/write/local-append-effect.ts`, `tests/write/reviewed-narrow-round.test.ts`.

**Interfaces:** Extend `TailAppendScope` with `exactOnly?: true`; `reviewSplice` carries it when there is no unchanged author label. Return `LocalAppendEffect.exact` from the narrow path only after the shared byte proof. For narrow without criteria require `tailSeamSafe`; with exactly one criteria require a unique visible canonical boundary. Keep detached narrow work r1; old body r2/r3 preimages unchanged.

- [ ] Add a CLI regression: ordinary `narrow … 2 --note 'CLI retest passed'` yields `-r2-`, after changing issue #3 state with `status` the original apply returns 0; #2 note and all #3 bytes are as expected. Same-target change and replay return 4 and leave current bytes unchanged.
- [ ] Add exact-only fallback/guard tests: no criteria plus indented following heading uses r1; plain/auto-suffixed text cannot acquire a rebased proof; copied stamps stay r1. Run `bun test tests/write/reviewed-narrow-round.test.ts` and observe the new expectations fail.
- [ ] Implement the interface above. Compute narrow r2 preimage as existing exact projection with a narrow domain/position tag and full rendered insertion. Existing r3 is preferred when its proof succeeds; a supplied r2 is never re-signed as r3. Retain current full-token gate.
- [ ] Run the narrow and body reviewed suites, typecheck, and review the diff. Commit the reviewed stage separately if green.

### Task 2: Two verified insertion runs

**Files:** `src/cli-token.ts`, `src/write/local-append-effect.ts`, `src/write/reviewed-ledger.ts`, `src/write/executor.ts`, `scripts/golden-normalize.mjs`, `tests/write/reviewed-{narrow-round,same-issue-append}.test.ts`, `skills/issuemd/references/concurrency.md`.

**Interfaces:** New transient `ReviewedEffect` variant `{ version: "r4"; date: string; hash: string; prefixLines: number; tailLines: number }` with fixed bounded two-count token. `LocalAppendEffect.twoSite?: {prefixLines: number; tailLines: number; effect: string; seq: number}`. Keep r3 issuing on non-overlapping single-position geometry; on apply legacy r3 still selects exactly its old hash. `isLocalReview` includes r4; `roundSeq` uses the actual selected proof.

- [ ] Add CLI tests with cross-site author rounds in both orders; expected `roundSeq` 1 then 2 regardless of physical order, original criterion and adjacent bytes unchanged, both placements retained, old token replay gives 4. Add three-round interleaving and split new token corruption, source or criterion modification, stray text, sequence gap, duplicate round, and W201 assertions with zero writes. Add no-right-separator refusal to sign r4, BOM/CRLF and EOF fixtures. Run `bun test tests/write/reviewed-narrow-round.test.ts tests/write/reviewed-same-issue-append.test.ts` to observe RED.
- [ ] Implement strict parse/hash and local gate. Hash both counts and canonical effect with S-I prefix; normalize exact identities in golden tooling. The new branch cannot accept legacy tokens via fallback or vice versa.
- [ ] Add dual projection in `localAppendEffect`: reconstruct the exact original from the counted prefix, from canonical through counted fixed tail, and the original trailing shape. From the actual anchors derive both removable runs; match each `padBlock` byte-for-byte, compare the union of distinct sequenced rounds to the range immediately after original max, and bind both seams and the pending site's author payload and date. Use existing visibility, round-head identity, detached guards, budget, and candidate insert validation; no extra parse. Test fallback coverage stays for old r3 valid geometry not eligible for r4.
- [ ] Update tests that assert token spelling on newly admitted shapes, without weakening behavioral checks. Run focused and frozen tests, `npm run typecheck`, exact Linux/Windows policy, and candidate golden replay; audit intentional differences only. Run `node scripts/growth-gate.mjs BUILD --baseline .dist-close-handoff` after other suites. Commit verified stage.

### Task 3: Scoped date replay and integration

- [ ] Trace existing v2 dated close plans and all paths that create frame or record dates. Write a separate spec (review independently before planning/implementation) choosing already-supported exact date projection without adding a second persisted format. Required regressions: single and batch across midnight, explicit v2 note, reuse rather than redating pre-existing frame, same-day output, no-date and direct close, unsupported platform inline. Do not claim completion if only the close-date drift repro is documented.
- [ ] Compare the candidate against the previous reviewed corpus path; preserve record identities, captured files and retirement metadata. Install a reviewed golden file only through a permitted backed-up replacement; a candidate pass is not a default pass. Never bypass a write denial. Run the real default golden before treating main, linked CLI, or remote CI as release-ready.
- [ ] Record #385 published-prefix measurements, verified permission/real-pair prerequisites and no production migration. Update `docs/handoff/handoff.md` after final gates; leave any blocked action explicitly pending. Change no tester status.
