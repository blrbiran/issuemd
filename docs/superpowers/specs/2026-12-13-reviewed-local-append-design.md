# Reviewed local body appends

Draft for independent review. The scope and proof rules below need review before an implementation plan.

## User outcome

Two agents can preview tail appends to different open issues in one ledger and apply both reviews. An apply may relocate the same reviewed insertion over a newer ledger if it proves that the target and insertion still match. Offset changes in the displayed patch are expected. An apply must continue to protect the latest ledger bytes until replacement.

Example: review an append to issue 2, add a review round to issue 1, then apply the original issue 2 preview. The receipt reports the current source and result snapshots. If issue 2 was edited, renamed or closed, review it again. Reusing a consumed token cannot repeat an append.

## Approaches

The existing whole-ledger review has a straightforward proof and turns unrelated writes into new review work. A serializable general operation plan would have to define relocation, read dependencies and publication for every command before it delivered this common case. Use the existing body planner to reconstruct one precisely bounded insertion and the existing executor to compare its reviewed effect and publish it. The same proof can be reused for other suitable edits once their read dependencies are understood.

## Effect and dependencies

- Eligible input is an ordinary `body --append --body-file` on an existing, unambiguous body of a singleton open issue. Scope is a strict subset of existing appends. `--before`, creating a missing body, replacement, batch writes and archive publication retain their current contracts.
- The planner supplies a proposed scope using the exact source table row, the selected body extent and the insertion offset and lines from `planTailAppend`. Use the existing parser and owner lookup. Bind the target ID, exact row/body bytes, insertion offset relative to the body, padding and generated sequence/date. Include the source document's serialization settings. The planner's hints identify ranges. The executor proves the result after the final gate.
- Require the final candidate to be the current source with exactly the stated insertion. Prove that the candidate has the same unique owning row and body, that the latter extends only by the inserted lines, and that other heading identities/positions are equal after shifting for the insertion. Any insertion line interpreted as a heading or outside the owning body invalidates the local proof. Only compare line identities relative to the actual insertion. Use the source and candidate parses the existing gate already produced. The separator/padding is part of the reviewed insertion, even when adjacent to the end of the body.
- Allow local scope only when the inserted Markdown is provably local. A conservative eligibility check may exclude syntax that can share meaning across the file, including link references/definitions, HTML or metadata other than the generated sequence stamp, headings, and cross-issue references. Keep the existing full validator, criteria preservation, marker checks and history checks. Require the effect to have no newly introduced diagnostics and no new structural entities other than the local body content. Gate failures, uncertain ownership, warning-producing writes and scope-proof failures fall back to the exact review at preview. Applying a local token to any such effect refuses with exit 4.
- Keep the existing reviewed archive read guard for stamp generation. Replanning must produce the same exact stamp as the preview, including sequence, date and label. Archive changes racing the active apply still fail existing stable read, publication and identity checks. An unrelated prior archive append that leaves the stamp and verified insertion identical need not invalidate the preview.

## Apply and compatibility

- Add a versioned local effect to the opaque `--if-unchanged` token. Bind the ledger path/parent identity, parsed operation, external input bytes and reviewed date as today. The leading token snapshot remains the original snapshot for display and must be included in the digest. During local apply use the submitted snapshot to reconstruct the compared digest and the latest snapshot for the actual CAS and receipt. Preserve old exact review tokens with their old strict scope; never treat them as local. Commands without eligibility continue emitting the existing exact review token.
- Open a fresh current snapshot and verify the non-content token segments before planning. An apply may reconstruct the effect solely from its argv, bound inputs, and current snapshot. Existing planner and check refusals caused by movement invalidate the local review. Usage and I/O failures keep their existing classification where possible.
- On cooperating ledger changes after planning, reuse the executor's bounded pre-publication retry only when the lock/atomic writer confirms a ledger race with no publication. Re-open and revalidate the entire local effect on each attempt. Input and archive drift, wrong file, lock loss and I/O failures retain their recovery rules. Limit attempts so a contended ledger cannot cause a retry loop. Continue verifying the exact current ledger bytes and archive witness before replacement.
- Avoid a persisted read baseline, a new storage format or platform-specific writes. Unverified concurrent activity that occurs outside the lock protocol remains subject to existing filesystem guarantees.

## Evidence

Cover two original previews applying in both orders, loss of scope on same-issue edits or replay, unrelated line offsets, different row ownership, changed input/operation/date, changed stamped output, unsafe syntax, and a race between verification and publication. Preserve line endings, BOM, final newline and unrelated bytes. Use a full clone of the current corpus to measure intended differences. Exact-review commands and retired evidence retain their previous expectations except for verified intentional preview-output changes. Compare end-to-end throughput and parse counts for unchanged and contested ledgers. Expand applicability only where independent review can demonstrate a closed dependency set.
