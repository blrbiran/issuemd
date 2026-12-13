# Reviewed local body appends

Draft revised after the independent review of 2026-12-13. The scope and proof rules below need a second review before the implementation plan.

## User outcome

Two agents can preview tail appends to different open issues in one ledger and apply both reviews. An apply may relocate the same reviewed insertion over a newer ledger if it proves that the target and insertion still match. Offset changes in the displayed patch are expected. An apply must continue to protect the latest ledger bytes until replacement.

Example: review an append to issue 2, add a review round to issue 1, then apply the original issue 2 preview. The receipt reports the current source and result snapshots. If issue 2 was edited, renamed, closed or already received this append, review it again.

## Approaches

The existing whole-ledger review has a straightforward proof and turns unrelated writes into new review work. A serializable general operation plan would have to define relocation, read dependencies and publication for every command before it delivered this common case. Use the existing body planner to reconstruct one precisely bounded insertion and the existing executor to compare its reviewed effect and publish it. The same proof can be reused for other suitable edits once their read dependencies are understood.

## Effect and dependencies

- Eligible input is an ordinary `body --append --body-file` on an existing, unambiguous body of a singleton open issue. Scope is a strict subset of existing appends. `--before`, creating a missing body, replacement, batch writes and archive publication retain their current contracts.
- The planner supplies a proposed scope from the exact source table row, the source body bytes (heading included), the exact inserted lines and the insertion offset relative to that heading. These are the bytes `planTailAppend` and `stampWrittenRound` produce, so the generated sequence/date are part of the insertion rather than a second comparison. Bind the target ID and the source document's serialization settings.
- An effect is local only when the inserted Markdown cannot change how another part of the file reads. The conservative rule: refuse a local token when the inserted lines contain a link reference definition, an HTML comment other than the generated `<!-- issuemd:seq … -->` stamp, an ATX/setext heading line, or a raw HTML block opener. Those inserts keep the exact review at preview.
- Require the final candidate to be the current source with exactly the stated insertion: the same unique row, the same heading and body bytes, the same insertion offset, and inserted lines equal to the reviewed ones. The executor recomputes the effect from the current plan and compares its digest with the token; any difference is exit 4. Keep the existing full validator, criteria preservation, marker checks and history checks. Gate failures, uncertain ownership, warning-producing writes and scope-proof failures fall back to the exact review at preview, and applying a local token to any such effect refuses with exit 4.
- Replay protection is stateless: the bound insertion contains the generated `issuemd:seq` number, which is derived from the target issue's ledger and archive history. After the append lands, replanning yields the next sequence, so the digest differs and a second apply exits 4. Restoring the ledger bytes to exactly the reviewed source (undoing the append, or a byte-identical rollback) makes the reviewed insertion valid again: that boundary is the same as for a restored whole-file snapshot and is documented, not detected.
- Keep the existing reviewed archive read guard for stamp generation. Replanning must produce the same exact stamp as the preview. Archive changes racing the active apply still fail existing stable read, publication and identity checks. An unrelated prior archive append that leaves the stamp and verified insertion identical need not invalidate the preview when a later round narrows the guard to the target id's frames; this draft keeps the whole-archive guard.

## Apply and compatibility

- Add a versioned local effect to the opaque `--if-unchanged` token: the existing `S-I` segments plus `-r2-DATE-HASH`, where `HASH` digests the local effect and the leading snapshot stays the original preview snapshot. `-r1-DATE-HASH` remains the exact whole-ledger review. Commands without eligibility continue emitting `r1`.
- Open a fresh current snapshot and verify the non-content token segments (file identity, operation, inputs) before planning, as `commitLedgerOnly` already does. A local apply does not compare the token's leading snapshot with the current bytes; that snapshot is display and digest input only. An apply reconstructs the effect solely from its argv, bound inputs and current snapshot.
- On cooperating ledger changes after planning, reuse the executor's bounded pre-publication retry only for the ledger source CAS, only when the plan declares it and no publication happened. Re-open and revalidate the entire local effect on each attempt. Input and archive drift, wrong file, lock loss and I/O failures retain their recovery rules. Limit attempts so a contended ledger cannot cause a retry loop. Continue verifying the exact current ledger bytes and archive witness before replacement.
- Avoid a persisted read baseline, a new storage format or platform-specific writes. Unverified concurrent activity that occurs outside the lock protocol remains subject to existing filesystem guarantees.

## Evidence

Cover two original previews applying in both orders, loss of scope on same-issue edits or replay, unrelated line offsets, different row ownership, changed input/operation/date, changed stamped output, unsafe syntax, and a race between verification and publication. Preserve line endings, BOM, final newline and unrelated bytes. Use a full clone of the current corpus to measure intended differences. Exact-review commands and retired evidence retain their previous expectations except for verified intentional preview-output changes. Compare end-to-end throughput and parse counts for unchanged and contested ledgers. Expand applicability only where independent review can demonstrate a closed dependency set.
