# Reviewed local body appends

The two independent reviews narrowed the first version to a provable, stamped tail insertion. The following rules resolve their findings before implementation.

## User outcome

Two agents can preview tail appends to different open issues in one ledger and apply both reviews. An apply may relocate the same reviewed insertion over a newer ledger if it proves that the target and insertion still match. Offset changes in the displayed patch are expected. An apply must continue to protect the latest ledger bytes until replacement.

Example: review an append to issue 2, add a review round to issue 1, then apply the original issue 2 preview. The receipt reports the current source and result snapshots. If issue 2 was edited, renamed, closed or already received this append, review it again.

## Approaches

The existing whole-ledger review has a straightforward proof and turns unrelated writes into new review work. A serializable general operation plan would have to define relocation, read dependencies and publication for every command before it delivered this common case. Use the existing body planner to reconstruct one precisely bounded insertion and the existing executor to compare its reviewed effect and publish it. The same proof can be reused for other suitable edits once their read dependencies are understood.

## Effect and dependencies

- Eligible input is an ordinary `body --append --body-file` on an existing, unambiguous body of a singleton open issue. Scope is a strict subset of existing appends. `--before`, creating a missing body, replacement, batch writes and archive publication retain their current contracts.
- The planner supplies a proposed scope from the exact source table row, the source body bytes (heading included), the exact inserted lines and the insertion offset relative to that heading. These are the bytes `planTailAppend` and `stampWrittenRound` produce, so the generated sequence/date are part of the insertion rather than a second comparison. Bind the target ID and the source document's serialization settings.
- Only grant local scope to a blank-separated insertion of paragraphs, bold labels and simple lists with at least one actual generated `issuemd:seq` stamp. Exclude brackets (reference definitions and uses), angle brackets other than those stamps, `#` references or headings, pipes (including reference tables), fence delimiters, indented code, and Setext underlines. Exclude hidden or fenced insertion lines using the parsed candidate. Require the target and following heading (if any) at column one, so a trailing list cannot absorb an indented next heading. Syntax we cannot prove stays on exact review; it is not rejected as a write.
- Prove against the gated serialization. Removing exactly the insertion at the planner's offset must give back the current source byte for byte, including separators, BOM, line endings and the final newline. Source and candidate must each have one exact singleton open owner, no covering closed or unreadable row and one body. Its heading stays put, its extent grows by the inserted lines, and all headings remain the same after offset adjustment. Bind the relative byte seam, physical row, source body and inserted bytes. Compare the gate's unfiltered diagnostics against its baseline; a new warning or error cannot acquire a local token. A valid preview with insufficient local proof stays exact. A local apply whose planner or gate can no longer produce that change must return exit `4`; preserve input, file and I/O failure categories.
- The exact source body and insertion both participate in replay protection. A second application while the original insertion remains cannot match the reviewed effect. Restoring all bound target state, format and sequence dependencies can make the old token usable again even while unrelated changes remain. No token-consumption record is kept.
- The archive reader guards the archive actually consulted for stamp generation during this apply, not the entire archive as it was at preview. Prior unrelated archive changes are permitted if they preserve all bound facts; an active apply may not ignore a change to the archive it read.

## Apply and compatibility

- Add a versioned local effect to the opaque `--if-unchanged` token: the existing `S-I` segments plus `-r2-DATE-HASH`, where `HASH` digests the local effect and the leading snapshot stays the original preview snapshot. `-r1-DATE-HASH` remains the exact whole-ledger review. Commands without eligibility continue emitting `r1`.
- Check file identity, operation and captured input before planning, including the resolved file check in `loadWritable`. Skip only the old snapshot equality for a local token. The original snapshot stays an input to the effect digest. Reconstruct the effect from argv, the captured input stream and the fresh snapshot; the apply receipt and CAS use the actual fresh source.
- For a verified local token with no active archive witness, the executor may retry an atomic source-CAS refusal up to three total attempts. Only retry after successful lock cleanup and before any publication; re-open and revalidate from scratch. If this attempt read the archive, return the refusal instead of carrying or recapturing its witness after a race. No automatic retries on input or archive refusal, wrong file, lock loss or I/O failure.
- Avoid a persisted read baseline, a new storage format or platform-specific writes. Unverified concurrent activity that occurs outside the lock protocol remains subject to existing filesystem guarantees.

## Evidence

Cover two original previews applying in both orders, loss of scope on same-issue edits or replay, unrelated line offsets, different row ownership, changed input/operation/date, changed stamped output, unsafe syntax, and a race between verification and publication. Preserve line endings, BOM, final newline and unrelated bytes. Use a full clone of the current corpus to measure intended differences. Exact-review commands and retired evidence retain their previous expectations except for verified intentional preview-output changes. Compare end-to-end throughput and parse counts for unchanged and contested ledgers. Expand applicability only where independent review can demonstrate a closed dependency set.
