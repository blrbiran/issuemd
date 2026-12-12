# Adjacent archive pointers implementation plan

> **For agentic workers:** Use `superpowers:executing-plans` or `superpowers:subagent-driven-development`. Steps use checkboxes.

**Goal:** Extend an existing in-place archive pointer only when the original location and separator can be restored exactly.

**Architecture:** Index each live marker by the numbered label that owns it. Share a single inverse edit representation across evidence and section moves. Resolve frames before accepting inverse proof or user restore.

**Tech Stack:** TypeScript and Bun, using the existing ledger writer and archive frame store.

**Spec:** [Adjacent archive pointers](../specs/2026-12-12-pointer-blocks-design.md)

## Global constraints

- Preserve all frame bytes, digests, numbering and original reconstruction positions.
- Extend only across one empty logical line and only within one verified kind and key.
- Use isolated ledgers for write verification.

## Review focus

- A second frame may follow a marker with a different key or missing label.
- A whitespace-only gap may look blank but must round-trip with its original bytes.
- Reuse can split a selected run, changing which frame is adjacent.
- Replacing an existing summary changes ledger bytes even when the frame bytes are unchanged.
- Archive loss and expunge must handle the shared label once without consuming a neighboring issue's text.

## Shared reader

- [ ] Pin intact stacks, cross-kind and cross-key adjacency, and missing-label diagnostics in `tests/archive/pointer-kinds.test.ts`.
- [ ] Implement `inPlacePointerLabels(ledger): ReadonlyMap<number, number>` in `src/ledger.ts`, mapping one-based marker positions to one-based label positions. Compute it from visible in-place markers in document order.
- [ ] Update W278, `marker-guard.ts` and `archive-lost.ts` to use that inventory. Test lost-record counts and partial conversion in `tests/archive/archive-lost.test.ts`. Count a shared label only once when removing expunged attachments in `src/expunge.ts`.
- [ ] Resolve per-frame pointers through `compaction.ts`; restore first marker plus label with its payload, each subsequent marker with an empty line and its payload. Preserve the marker-level report in `archive-body.ts`.

## Publication proof

- [ ] Pin three consecutive moves and three restores through the normal CLI entry points in `tests/archive/body-archive-cli.test.ts` and `tests/archive/section-archive.test.ts`. Compare the ledger byte-for-byte with the original at LF and CRLF. A tab-and-space gap preserves both labels.
- [ ] In `src/compaction.ts`, update the evidence and section candidate builders using a shared, ordered list of replacement spans. An inverse span carries its new marker position, old pointer prefix when extending, and frame payload. Build it after archive reuse chooses the physical runs.
- [ ] Update `evidence-workflow.ts` and `archive-edit-plans.ts` to resolve each new marker against the archive facts. Carry the verified inverse into all locked proofs, including every step of `compact-workflow.ts`. Test an existing unclaimed frame that splits a new run and a stale preview before publication.
- [ ] Run `TZ=UTC bun test tests/archive tests/compact tests/write` and `npm run typecheck`. Reconcile affected golden cases against the prior build, then run the full gates at integration.
