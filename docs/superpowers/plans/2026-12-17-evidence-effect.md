# Evidence Move Effect Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Review the same effect on all three evidence move routes regardless of batch size or unrelated changes.

**Architecture:** `compact-intent.ts` owns canonical evidence token representation and verification. `evidence-workflow.ts` owns the evidence-specific effect and uses the same selected companion for lookup and frame preparation. Mode adapters retain legacy or mixed-path semantics and supply the existing executor with the current attempt's witness.

**Tech Stack:** TypeScript, Node 20+, Bun test, curated golden replay.

**Spec:** `docs/superpowers/specs/2026-12-17-evidence-effect-design.md`

## Global Constraints

Keep ledger and companion formats, Windows behavior, legacy exact write guarantees, and shared publication order. No general v4 plan or new durable data. No tester-ledger writes. Use an isolated build, not global `dist`.

## Review Focus

- A matching frame with a different date appears after absence was observed, or in a file previously containing no evidence. Task 2 injects both.
- An initially unselected owner gains movable material; Task 2 requires the old token to refuse.
- A legacy v3 token issued by the previous packaged build remains exact; Task 2 exercises old preview → new apply.
- A short prefix resolves to two full digests, or one physical duplicate. Task 1 distinguishes resolution and effect proof.
- A path with an apostrophe or whitespace appears in W264. Task 3 executes the rendered command.

## Task 1: Evidence codec and lookup

- [ ] Add codec tests in `tests/compact/compact-intent-contract.test.ts`: fixed core digest, bounded optional details, distinguish malformed encoding/expiry and size-invariant effect comparisons.
- [ ] Add indexed-resolution coverage for missing, distinct collision, duplicate identity and exact digest. Use the existing frame identity rules rather than creating a persistent index.
- [ ] Run those tests to establish RED. Extend `src/compact-intent.ts` with a separate evidence `e1:<date>:<payload>:<checksum>` token, `decodeEvidenceIntent`, `boundedEvidenceIntent`, and a common check of `evidenceIntentDigest(items)`. Payload commits to the full canonical digest and carries the preview snapshot plus optional legacy-shaped details. Retain v1/v2/v3 decode for their existing consumers. Teach golden normalization/replay the evidence prefix and preview rebinding.
- [ ] In `src/compaction.ts`, supply a shared prefix lookup to `evidenceSwaps` from `src/evidence-workflow.ts`, keeping legacy read semantics. Reuse a prefix projection for the proof; do not infer physical uniqueness from a logical result.
- [ ] Verify codec/lookup suites and `npm run typecheck`.

## Task 2: Bind current companion and wire the three routes

- [ ] In `tests/compact/compact-plan.test.ts` add body and compact cases for unrelated companion writes after preview (existing and absent), 1,000 rounds, locator or date changes, shadowed or duplicate reused frames and late arrival, and original-token retry after publication-before-source. Preserve mixed v3 and exact S-I tests. The successfully applied candidate passes strict; pre-publication refusal preserves both files.
- [ ] Run against the frozen build for RED. Use `src/write/archive-reads.ts` and `src/write/snapshot.ts` to obtain a complete selection witness for e1 (including missing/other-kind archive; propagate framing or I/O refusals). `src/write/planners/body.ts` and `src/write/planners/compact.ts` consume the witness and call the same effect verifier. `src/commands/body.ts` and `src/commands/close.ts` recognize e1, keep legacy token scope, and keep pure evidence wire changes out of mixed modes. Supply snapshot-backed checking to the existing executor; do not evade source or archive CAS. Compare an actual completed effect, not `[]` on planner failure. Preserve printed exact alternate for body and existing r*/v1/v2/v3 compatibility where the proof still matches.
- [ ] Verify targeted suites, frozen/full, typecheck, Windows policy simulation, growth comparison and audited golden. Re-record only intentional change; keep inputs, retired coverage and file effects, documenting any allowed exceptions. Commit the scoped change after review.

## Task 3: Executable W264 advice

- [ ] Add text/JSON `check` regression in `tests/check/criteria-prose-repair.test.ts` using a spaced filename, plus stdin fallback; assert the emitted relabel preview runs and does not write.
- [ ] Observe RED. In `src/commands/read.ts` and the checker boundary use the existing `proseSupplementAdvice` with the actual CLI path for a file and the placeholder for stdin. Share one diagnostics path for text and JSON; keep the library's generic response.
- [ ] Verify the focused test, all regression gates, commit and update handoff. Integrate and check CI by the exact pushed SHA.
