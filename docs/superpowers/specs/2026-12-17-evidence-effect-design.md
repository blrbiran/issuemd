# Reviewing evidence moves

Single-issue `body --to-archive`, `body --all-open --to-archive`, and `compact --bodies` should accept an unchanged reviewed move after unrelated ledger or companion writes. The same rule should hold for large batches. The ledger, companion, and published pointers retain their current formats.

## Options

Dropping the whole-companion digest from `body` alone leaves the batch-size fallback and duplicated selection checks. A general serialized write plan changes unrelated commands and still needs to verify whether a new round changed the selection. Share the evidence effect, its proof and token lifecycle across the three routes. Reuse the existing commit executor and frame publisher.

## Design

Normalize the command's selector and options, capture the ledger identity, and bind the preview date. From the current selected scope, including initially empty owners for all-open selectors, derive the ordered evidence effects. Commit to exact selected payload identities, relative source seams and pointer edits, and the proof-relevant frame identities and physical dates/layout. The owner, physical uniqueness policy, current archive integrity and conservation of ledger text and reserved IDs are checked by the existing planners and publisher on every attempt. Logical equivalence may accept a newly present identical frame only where the current frame and pointer proofs establish equivalence. Frames that change the selected split, identity, placement or output date require re-preview.

Use a separately versioned fixed-length digest of the canonical ordered effects, with optional bounded per-item evidence for diagnostic details. An oversized batch uses the same digest and comparison even when the detail is omitted. A mismatch without detail returns a structured retry, with no assertion about which item changed. Existing v3/v2/S-I inputs retain their previous proof or request a fresh preview where the old guarantee cannot be preserved. Preserve the exact same-day S-I alternative for existing body callers. For mixed compact modes, preserve the existing policy for the other parts, including the exact fallback of mixed zero-retention. Start with pure `compact --bodies` for the new wire form, plus both body routes, when mixed effects have different selection semantics.

A preview token binds the reviewed operation. The current attempt's archive witness binds the bytes used for preparation, publication, readback, and final source CAS. Reuse the selected archive snapshot and common indexed resolution where possible. Preserve publication safeguards, exact matching under the lock, and post-publication recovery. Before any visible publication, a bounded retry may use the same token after a provable race. After publication begins, do not silently retry a changed source or companion. Preserve direct user input semantics and Windows's existing write policy.

The batch proof should index frames once per candidate. Preserve distinct full digest matches for a short pointer prefix and keep physical duplicate diagnostics in their established layer. Resolve pointers in document order and verify restoration through the same rules used by readback. Do not use the index as evidence of physical uniqueness or validity.

## Independent review disposition

Use the same validated `ReuseSnapshot` for the new routes, including a positive observation of absence or an archive containing no evidence; do not turn a selection read failure into absence. Carry that witness to publication. Revalidate the installed companion before the final source CAS. A related frame that is reused or whose pointer layout is edited has to resolve to a unique reviewed identity and date, with ambiguity/duplicate handling distinct from ordinary legacy read behavior. Bind the relevant semantic frame envelope (date and rendered heading), not unrelated file offsets or alternative fence spelling. Use a shared index keyed by kind/key/short digest with distinct full-identity buckets and preserve document order.

Do not broaden auto-retry based on exit code. Existing proved pre-publication ledger races may retry; archive drift inside an attempt may require a fresh attempt, including when the companion was absent. After a visible archive write, never auto-retry. Same-token explicit retry is supported when the published matching frame still produces exactly the reviewed effect. The existing directory durability warning policy remains unchanged. An already applied plan is stale; a fresh no-op has no apply command. Recheck the normal v3 today/yesterday date rule on digest-intent attempts. Source and marker order and actual pointer layout are bound; absolute ledger/companion line numbers are not. Read or selection failures are not reported as an empty set of moves.

W264 text and JSON `check` use one path-aware projection for the prose advice, with a placeholder when reading stdin. The test executes the command produced by `check` on its own fixture.

## Acceptance

- Compare the three evidence routes after an unrelated ledger edit and an unrelated archive write, with and without a companion at preview. When the selected effects stay equal, apply and pass strict verification. When a review changes, a previously empty owner gains movable content, a relevant frame changes, or a pointer cannot be proven, refuse and retain the source. Preserve zero-write rejection before publication.
- Verify the same result with batches beyond the old 16 KiB cutoff. Keep compact mixed cases and existing exact tokens guarded. Check stale selector, date and input/target mismatches, byte restoration and interruption/retry.
- Verify distinct matching, missing and ambiguous frame outcomes, marker order, and duplicate compatibility using the shared indexed resolution. Compare lookup scaling on a representative multi-owner workload. Assess end-to-end CPU, RSS and archive I/O independently of lookup timing. Preserve runtime and golden behavior outside the reviewed changes.
- Treat W264 as a separate change. Render the actual shell-quoted path for the CLI's explanatory prose repair suggestion. Preserve the library's path-independent diagnostic model and the relabel semantics. Test the printed command with a path containing spaces.
