# Locate orphaned section frames safely

## Intent

Give maintainers a deterministic way to inspect the exact payload of an orphaned section frame whose visible H3 pointer was removed. This is the safe, bounded part of #359 to deliver now; it improves recovery without introducing a new archive-claim format or changing managed section boundaries.

## Approaches

1. Guess ownership and placement from the frame heading's title. This is unsafe: the title is not covered by the payload digest and does not encode level, occurrence, original location or sequence among frames.
2. Reattach or retire the frame immediately. Reattachment needs explicit structural ownership/position proof. Retirement changes section boundaries and must survive `check`, archive append/reuse, marker guards and later writes. The review found that a compact same-line marker can be absorbed by legacy kept-body parsing and cannot reconstruct several valid husk layouts exactly. This option is deferred until those shared archive claims and byte-preserving layout rules are designed.
3. Expose exact orphan metadata and an exact, read-only frame retrieval command. It makes lost content accessible without asserting an owner or changing the ledger/archive; select this approach for this delivery.

## Exact orphan identity

- Extend `check --json.archive.orphanFrames` section entries with the display heading when parseable, full payload SHA-256, archive frame line, key and diagnostic code. Preserve existing fields and summary behavior. The title is a display hint, not ownership evidence.
- Add a read-only command `issuemd read FILE --orphan-section KEY SHA256`. It determines physical multiplicity before manifest de-duplication by counting complete, payload-verified `section + key + full SHA` identities in one streamed scan; unrelated duplicate frames do not block the read. It loads the payload only when exactly one physical identity matches. A duplicate target identity, absent frame or digest mismatch refuses. A malformed/truncated tail does not count as a complete matching frame; completed frames retain the normal archive reader behavior.
- The frame is claimed only by a visible, position-valid, labelled top-level section pointer outside kept-body/archive payloads, with the same key and a `sha16` prefix matching the requested full SHA. W279 suppression caused by a fenced example, raw text, backup-body marker or other unowned reference does not count as a live claim and does not block exact orphan reading. If the short prefix maps to more than one full SHA, the caller's exact full SHA still selects only that identity; a physical duplicate of the same full identity remains ambiguous.
- The payload output is the frame's LF-joined payload with one CLI output newline; JSON carries exact `payloadLines` and full identity so callers do not parse stderr. The heading/title, archive line and file name are informational and are not authenticated by the payload SHA. No source file is modified.
- Existing `read --archived`, `section --from-archive`, live pointers, W278/W279 classification and `--strict` policy remain unchanged. A reference in a fence, body backup or raw text is not authorization to claim or reattach an orphan.

## Deferred write lifecycle

This delivery does not delete a husk, retire a section claim, or reattach an orphan. Those actions need a separate reviewed design that must prove: the exact original H3/pointer/whitespace layout can be reconstructed byte for byte; a managed record creates a real parser boundary for adjacent legacy kept-body and H3 sections; the claim participates in `check`, archive frame reuse/append, marker guards and every write read set; target heading, level, same-title occurrence and pointer order are explicit; and all writes preserve current archive/source CAS and recovery behavior. No physical frame purge, generic `--wrap`, automatic title-based claim, or new header field is implied here.

## Verification

Test one exact orphan, a duplicate target identity, an unrelated duplicate identity, a changed payload, a changed display heading, a valid live labelled pointer, an in-fence fake pointer, a kept-body/backup pointer reference and same-key/different-SHA frames. Assert `check` reports exact source metadata without changing W279/W278 counts; exact reads return the selected payload, refuse only truly live-claimed or physically duplicated identities, and ignore unrelated duplicates. Include Windows read-only behavior, companion archive absence, malformed archive tails and bounded/streamed archive reads. Assert all persistent ledger/archive bytes remain unchanged.
