# One open issue review and status change

## Goal and choice

`narrow FILE ID --note[-file] … --status OPEN` records the review and changes status atomically without carrying a copy of the criteria. The reviewed change is the note plus the exact requested status transition, not a whole-body replacement. Do not add a second review verb or ask callers to sequence two writes. Status-only still uses `status`; closing still uses `close`. Criteria replacement and its existing safeguards are unaffected.

## Proof and application

Reuse the same validated note draft, candidate, preview, EOL/BOM, sequence allocator, checks and final ledger CAS. Keep the original row bytes as the local proof baseline. Express the additional effect as a declared status-cell replacement, derived from the selected row and normalized status via the same cell editor used by planning. The verifier independently proves that the final byte stream is exactly the original with that one replacement and the already checked insertion; it recognizes the candidate row as the same issue. No other row, cell, status vocabulary, body bytes, boundaries, or diagnostics can change invisibly. With no cell change the proof has the existing shape; if changing it, bind the resulting row as well. Bind requested flags through the existing operation digest. No new token family. Where the local proof is ineligible use the existing reviewed whole-file effect; never downgrade a submitted local token. The original status/row change invalidates a stale transition; unrelated issues do not. Since a status transition changes the preimage row, do not try to merge two same-issue transitions against one preimage. Existing independent review-only merges must continue working. Do not add broad cross-effect merge rules for this feature.

As a default for the new combination, require preview + apply so both effects are reviewed; direct review-only and already documented criteria combinations retain their own policy. Reject malformed or closed status and empty notes before writing; no-op status with a real note still records that note. Final validation checks both note and unchanged criteria and verifies the requested status landed. Exact review, safe rebase, or no local proof must be distinct in tests, not inferred from a green ordinary-path test.

### Independent review disposition

Require the actual reviewed effect token, including when the requested state already holds; bare snapshot and bare S-I are not sufficient. Separate final serialized byte conservation (mandatory for r1 too) from the Markdown visibility test for local reapplication. Prove the candidate by comparing spans before, between and after the two edits, with no extra whole-file reconstruction or parse solely for the proof. When the status really changes, issue at most exact local r2, not rebasable r3/r4; a truly unchanged status keeps the existing eligible review proof. An intervening writer reaching the requested status still invalidates the transition preview. Validate both row ownership and status in the final candidate; preserve final CAS at the renamed path.

## Verification

Exercise unrelated write then original apply; same-issue status conflict; invalid status/notes; title or surrounding structure drift; byte-faithful criteria and neighboring rows (LF, BOM/CRLF, physical EOF). Show `--json.nextCommand` applies unchanged and a complete token cannot be used for a different status or note. Retain old r2/r3/r4 behavior and current one-shot input recovery. Review policy, candidate byte equality and compare/commit races together.
