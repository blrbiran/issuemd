# Adjacent archive pointers

## Goal

Keep fewer visible `外移记录` blocks when repeated moves remove consecutive content. A tester measured 3.5 KB of pointer blocks in a single body with a 20 KB limit. Preserve the precise position of each archived run and the original Markdown bytes on restore.

## Approaches

1. Keep one registry block for an entire issue or section. A registry would need to encode where every disconnected run belonged. Line offsets become stale as the ledger changes. Persistent anchors would still occupy those positions, so the proposed registry would add a second representation.
2. Shorten every label. This preserves positioning and saves a fixed number of bytes per move. The number of visible blocks still increases even when the moved material was contiguous.
3. Stack the existing marker lines at one position when they can express the original separation exactly. This retains content-addressed frames and saves a visible label per eligible extension. Different positions keep their own blocks. This is the implementation choice. It supersedes the constant per-issue block count proposed for #322 in the earlier compaction design.

## Stored shape

The visible label `**外移记录**` or `**外移记录 k**` is followed by one or more consecutive markers of the same kind and key. The numbering distinguishes blocks for `show --label` and W275. The first marker must be preceded by the label. Every continuation marker must be preceded by a marker in the same block. The scanner applies the existing visibility and ownership rules before recognizing continuations. A different key, kind, or intervening line ends the block. An invalid label or broken stack remains visible to W278 at the offending marker.

The planner extends an existing block only when the first line of the new run follows that block's last marker and one exactly empty logical line. Spaces, tabs, thematic breaks, prose, and other gaps prevent extension. The current parser separates CRLF before line planning, and the writer reuses the original uniform EOL. The rule operates on the actual logical lines given to the writer. Unsupported line-ending conversions retain the normal write refusal. Leave frozen archive payloads and other positions intact. Reuse splitting runs first, so only a genuinely adjacent physical run can extend the block.

The visible label keeps its existing number and describes the number of frames in the block. Use the existing numbered label form for new standalone moves. Legacy block labels remain readable; extend only text recognizable as generated output. Report actual payload sizes through the read projection and receipts. A label summary carries no restoration data.

## Read and write proofs

For a read or restore, resolve each marker to exactly one frame and replace the whole block with the ordered payloads, separated by one empty line. The one-empty-line precondition proves the separator's bytes. A failed or ambiguous frame refuses the whole restore. `show --json` identifies sources per marker; `read --archived` retains file order. Both old single-marker and stacked blocks use the same scanner.

For publication, record an inverse edit for each affected span. A new standalone block is inverted to its payload. An extension is inverted to the old label, old markers, empty separator and new payload. The new marker's frame is read back by identity before this comparison. Invert the spans from the end toward the beginning and compare with the actual locked document for the single command or each intermediate compact step. Using a user restore as this proof would also restore the already archived frames and fail to recover the immediate pre-write document. Every frame keeps its existing full payload, digest and ownership. No archive rewrite is needed.

Use the shared block inventory when checking markers, guarding body replacements and recording lost archives. A lost archive conversion emits one lost record per marker and consumes the visible label only when its whole block is converted. A removed or dislocated label makes any affected live marker unusable. `expunge` must account for the shared label exactly once and preserve any kept-body payload verbatim. The lookup for a block must run in ledger order and avoid rescanning its prefix per marker.

## Acceptance

- Consecutive moves within the same body or section retain one visible block and restore original whitespace, line endings and run order. Runs separated by retained material or a nonempty whitespace line retain distinct position anchors and distinct labels.
- Old two-line pointers work with the new readers. Older readers must be upgraded before writing to a ledger that contains new stacks.
- The writer detects an incorrect span, frame, label or separator before publication. A stale apply cannot select changed content or consume different surrounding bytes.
- W278, body replacement, archive-lost, close/reopen and expunge preserve their identity and refusal contracts. Test adjacent and separated moves, LF/CRLF, EOF, reuse splits, marker ownership and forced missing frames on isolated fixtures. Document intentional recorded-output changes per affected golden case.
