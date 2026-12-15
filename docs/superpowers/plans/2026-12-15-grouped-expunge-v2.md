# Grouped expunge v2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish one self-contained, verifiable backup of each newly exported exact ID and permit reviewed relocation without affecting unselected history.

**Architecture:** Keep retirement, route/proof inventory, and content traversal distinct. A v2 route module owns compact source records and a proof-required subset. A single incremental export reader owns all v2 proof states; the current write executor owns publication and dependency guards.

**Tech Stack:** TypeScript, Node file IO/crypto, Bun test, existing ledger/frame parsers.

**Spec:** `docs/superpowers/specs/2026-12-15-expunge-v2-routes.md` (independent review required before implementation; dispositions in the spec).

## Global Constraints

- No real fixture writes, source archive reclamation, or downgrade of v2 contradictions to v1. Existing v1 compatibility and POSIX/Windows publication rules stay in force. Full verification before integration and push.
- Groups: at most 32 items and 8 KiB per UTF-8 line. Exact IDs, portable canonical relative route paths and full lowercase SHA-256. The old source retirement marker remains the allocation authority; v2 required subset is the independent expected proof membership.
- Verification budgets: at most 64 MiB target bytes, 1 MiB physical line or guarded frame-header line, and 100,000 selected IDs. Never announce verification at a prefix. Size budget limits also apply to generated recipients; check remaining memory growth separately from byte work. Target parsing pass and write durability/validation passes are distinct.
- Do not retire existing tests. Audit intentional persistent formats and frozen/golden diffs by exact case and platform.

## Review Focus

- A missing or hidden group with a surviving proof-required bit must fail strict without opening a target (Task 1).
- Reject a late duplicate, oversized line, mixed v1/v2 corruption of a requested v2 ID and never release provisional v2 hits (Task 2).
- A selected body's malformed nested marker and an unselected huge payload must not turn into either an incomplete backup or an eager allocation (Task 3).
- A partially published recipient that already includes another active proof must preserve that proof when source CAS refuses (Task 4).
- Relocating one suffix from a mixed route must preserve sibling routes; physical alias or destination drift is zero source writes (Task 5).

---

### Task 1: Source route inventory and structural gate

**Files:** add `src/expunge-routes.ts` and `tests/archive/expunge-v2-routes.test.ts`; integrate `src/expunge-to.ts`, `src/ledger-check.ts`, and `src/cli-shared.ts` as needed. No writer emits v2 in this task.

**Interfaces:** `type ExportProofRoute = { id: string; owner: string; path: string; sha256: string; line: number }`; `encodeExportProofGroup(owner, path, proofs: readonly {id: string; sha256: string}[]): string | undefined`; `inventoryExpungeTo` continues exposing legacy `records`, adds `proofRoutes: ReadonlyMap<string, ExportProofRoute>` and `proofErrors: {line:number; id?:string; message:string}[]`. Share preamble visibility and physical membership proof across callers. `setExportProofRoutes` changes only the selected deltas and exact proof-required subset, using the common safe insertion point. Per-ID receipt lookups do not use an ambiguous proof or legacy fallback for required IDs.

- [ ] Add CLI fixture tests: `check --strict --json` reports an error for a missing/hidden/downgraded group with a surviving required subset; numeric `8` and suffix `8b` do not alias; duplicate v1+v2 route/uncanonical group/competing live row fails; exact `show` only names valid v2 routes. Positive v2 source syntax with no target base must be incomplete rather than a parse error; defer content proof to Task 2.
- [ ] `TZ=UTC bun test tests/archive/expunge-v2-routes.test.ts`; confirm expected structural acceptance failures.
- [ ] Implement bounded group/required parsing and exact membership/route conflict checks. Report `E134` for malformed/damaged v2 route inventory; wire existing write usability gate (including allocation) and per-ID route display without adding export IO to writes.
- [ ] Run focused route/legacy tests and typecheck; commit source-inventory slice after independent code review.

### Task 2: Canonical digest and bounded export traversal

**Files:** add `src/expunge-proof.ts` and `tests/archive/expunge-v2-verification.test.ts`; adapt `src/expunge-to.ts`, `src/archive-file-lines.ts`, `src/ledger-check.ts` and `src/ledger-search.ts`.

**Interfaces:** `type ExportProofState = "verified" | "legacy-unverified" | "missing" | "damaged" | "not-checked"`; `routeProof(owner, path, id, header: readonly [string,string], row, chunks: readonly {kind: "inline" | "frame"; lines: readonly string[]}[]): string`; implement a chunk SHA builder and route SHA builder using the same digest primitive as the writer. `inspectVerifiedExport` consumes a bounded cursor plus requested routes; returns proof states and optional verified hit batches. File adapters use no-follow and detect unstable reads; a buffer adapter verifies serialized candidates. Stable EOF and physical duplicate checks apply before releasing hits. Add `E134` for damaged/missing proofs, `W291` non-advisory for incomplete reads.

- [ ] Write independent digest vectors and named malformed fixtures; `check --strict` fails for same-size row changes, missing or duplicate rows/frames and no-path stdin; `find --include-expunged` omits unverified matches even when hits precede the damage. Test an unrelated legacy ID and exact limit boundaries.
- [ ] Run `TZ=UTC bun test tests/archive/expunge-v2-verification.test.ts`; observe missing verification or incorrect statuses.
- [ ] Reuse current generated row grammar and give the cursor a line limit before concatenating an oversized line. Implement one incremental v2 scan and selected row/ordered chunk proof; validate frame payload with existing serialization/scan functions. Wire v2 check/find and leave v1 routes explicitly distinguishable.
- [ ] Re-run focused tests, typecheck, archive legacy and Windows-simulation coverage. Commit the verification slice only if read semantics and compatibility gates pass.

### Task 3a: Share one descriptor-scoped physical frame inventory

**Files:** `src/archive-file.ts`, `src/archive-file-lines.ts`, `tests/archive/archive-physical-facts.test.ts`.

**Interfaces:** `withArchivePhysicalFacts<T>(ledgerPath, consume, options?)` builds on `withArchiveManifestOffsets`. The callback receives the verified manifest, `exact(kind, key, sha256)` with physical match count, `prefix(kind, key, sha16)` with missing/ambiguous/unique metadata, `loadPayload(meta)` and `loadEnvelope(meta)` scoped to that descriptor. The optional write witness carries real archive path, owner, filesystem identity and raw SHA-256. The read retains the existing missing/foreign/problem outcome and the old manifest's de-duplicated projection. Return metadata and path witnesses freely; descriptor access ends with the callback.

- [ ] Pin `physicalIdentityRetainsMultiplicity`, `rawWitnessIncludesWhitespaceOutsideFrames`, `descriptorReplacementRefusesWitness`, and `selectedEnvelopeMatchesOriginalBytes`. Use two actual copies for physical multiplicity and one irregular but supported envelope for byte comparison. Assert that the full digest of a complete observed stream is independent of per-frame digests and that the original manifest compatibility list still de-duplicates.
- [ ] Run `TZ=UTC bun test tests/archive/archive-physical-facts.test.ts` and verify the new interface or behavior is absent.
- [ ] Reuse the physical observer and index frame metadata before the scan de-duplicates. Use raw chunks observed in increasing file order for the optional digest. Recheck the descriptor and the file entry for the writer, including a same-byte rename, and use existing payload/envelope verification on selected reads. Preserve simple manifest and orphan readers' behavior until they adopt the new inventory.
- [ ] Rerun the new tests, `tests/archive/archive-reader.test.ts`, `tests/archive/expunge-v2-closure.test.ts` and `npm run typecheck`. Show the diff and review before committing the shared capability.

### Task 3b: Prove selected archive closure without materializing unrelated payloads

**Files:** `src/expunge.ts`, `src/expunge-evidence.ts`, `src/archive-file.ts`, `src/write/snapshot.ts`, and `tests/archive/expunge-v2-closure.test.ts`.

**Interfaces:** `planExpunge(..., true)` first returns `frameProofs: ReadonlyMap<string, readonly FrameIdentity[]>`, an ordered list of exact owner dependencies. `readSelectedArchiveEnvelopes` verifies physical multiplicity and returns the original lines per requested identity, subject to byte/line budgets. Combine the pointer/anchor/reservation facts and envelope byte reads in one descriptor-scoped write snapshot before enabling the writer; the intermediate plan still uses the prior buffered read adapter. The producer builds typed inline/frame chunks from the same verified closure. Do not introduce a second lookup protocol.

- [ ] Fixture archived criteria, close-note and kept/archived body with nested evidence; prove missing/ambiguous pointers, same-identity physical duplicates, visible malformed markers, explicit loss records and foreign owner refuse. Include marker-looking fenced example that must not become a dependency and one large unrelated payload.
- [ ] Run `TZ=UTC bun test tests/archive/expunge-v2-closure.test.ts` RED; verify failures reflect absent closure or false acceptance.
- [ ] Make existing pointer and anchor ownership proof return deterministic owned frames. Feed all required reference, anchor and reservation folds using Task 3a; reuse `archiveReservationFactsOf` and the existing allocation comparison with a facts projection. Keep at most the current unselected frame payload. Exercise a real archived body with owned evidence, multi-frame unrelated references, and an unrelated wide valid frame. Assert one planning archive scan, separately counting publication revalidation.
- [ ] Wire the Task 3a witness into the write snapshot and executor read set. For this operation validate the source and independent inputs first, complete the archive portion of the reviewed gate before committing, and revalidate the same archive at the existing publication boundaries. Assert same-byte entry replacement, non-frame whitespace changes and mid-scan drift each leave the source unchanged. Preserve existing dependency capture for other operations.
- [ ] Run closure and retirement safety suites and typecheck; commit only the independently verified proof engine.

### Task 4: Publish the self-contained v2 export

**Files:** `src/write/planners/maintenance.ts`, `src/expunge.ts`, `src/expunge-repair.ts`, `src/commands/maintenance.ts`, `tests/archive/expunge-v2-publication.test.ts`, help and references.

**Interfaces:** target preparation receives typed chunks from Task 3 and generates frame fences using the v2 info string. Source route digest derives from actual target bytes via the Task 2 reader. The write plan checks every referenced v2 proof at the recipient and binds candidate publication to the existing read set. Do not publish anything if strict cannot read the generated proof set. Legacy repair cannot update a v2-selected owner and must preserve v2 proofs at a mixed target.

- [ ] TDD log: fresh export contains criteria and evidence readable with the source companion absent; mixed target retains old routes/verified recipient bytes; corrupted recipient fails before publication; interrupted publish identical retry is idempotent; same bytes/new inode and directory displacement preserve the rows. Cover v2 output with short rows and multiple groups.
- [ ] Run focused publication tests RED, implement default v2 for every new `expunge --to`, re-run GREEN and whole expunge/repair suite. Expose strict states and concise restore instructions. Add `E134`/`W291` docs if not already delivered.
- [ ] Audit every intentional persistent-format effect in frozen/golden gate, keep unchanged inputs/retirements; test no-export overhead and coupled target growth. Commit together with audit evidence before adding relocation.

### Task 5: Reviewed owner and path relocation

**Files:** maintenance command parsing/help/planner, destination/write snapshot adapters, `tests/archive/expunge-v2-relocation.test.ts` and skill references.

- [ ] TDD exact subset relocation within same owner and after copy/rename to a new owner; refuse v1-only, target aliases, incomplete source proof, unreviewed changes or drift. Source CAS and recipient race cases preserve original current routes. Cold check/find after success reads the new route and never reports the old copy as current; unselected IDs detectable at old route.
- [ ] Implement relocation using the Task 2 verifier, typed route update and target-first CAS/guard from Task 4. The review token binds old and new identities/proof bytes. Reuse verified output on re-preview after interruption. Add no new physical cleanup.
- [ ] Update user guidance, upgrade requirements and machine recovery. Run targeted tests, frozen full (`TZ=UTC ISSUEMD_REQUIRE_BASE=1 npm test`), typecheck, golden, Windows policy and growth gates; independent branch review; commit after finishing audit. Record actual release state and remaining work in handoff.
