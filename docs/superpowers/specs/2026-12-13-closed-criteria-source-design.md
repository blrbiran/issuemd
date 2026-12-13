# Closed criteria source design for #328

**Draft for independent review.** Complete that review before any implementation plan or code change. The recommendation is to leave storage and readers as they are. The available samples contain no ledger criteria-items record beside an active criteria pointer for the same ID. The existing criteria move already removes the record from the ledger and carries its item boundaries into the archive.

## Which records carry distinct information

| Storage | What it carries |
| --- | --- |
| Closed table row | Issue identity, status, priority, summary, and either the final criteria cell or an archive summary ending in `（全文已外移）`. The suffix lets readers and W278 detect a missing pointer. Single-ID `close --criteria-to-archive --summary none` already writes the suffix alone. The manifest value `"none"` is literal summary text. |
| Ledger `criteria-items` record | Exact ordered items tied to the decoded final cell by fingerprint. Flattening can erase item boundaries, even for one item containing list-like text. The record remains usable when a body backup is unavailable. |
| `kind=body` frame or kept body | The pre-close body, with its Markdown and any old acceptance criteria. `close --criteria` can supply a different final cell, and a later correction can change the cell again. The body and the final criteria have separate restore roles. |
| `kind=criteria` frame | The final cell and, when carried, its framed item record. A `kind=criteria` pointer identifies the selected frame by ID and hash prefix. A `kind=body` pointer can independently select a body for the same ID. |

`planCriteriaMove` already builds the criteria payload from the original escaped cell and, when present, a blank line and the original record frame. The candidate replaces the cell with its summary, removes the record's own range, and adds the pointer. The planner refuses malformed, duplicate, stale, or known unproven records before a fresh move. Single-ID close, `close --criteria-manifest`, and `compact --criteria-manifest` all use this planner. The manifest paths already provide reviewed batch maintenance for eligible, still-inline criteria. [Move and claim logic](../../../src/criteria-source.ts#L183) · [Batch planner](../../../src/archive-edit-plans.ts#L50) · [CLI entry points](../../../src/cli-help.ts#L37)

Ordinary close separately backs up the body and can write a ledger item record when it promotes the body's items. `--keep-body` can retain the source body in the ledger alongside that record. Matching acceptance text in a body can explain matching visible items for one particular close. It cannot establish the final cell, its item boundaries, or their availability through later corrections, reopen, or a missing backup. There is also an existing re-move path that can claim a prior criteria frame on trimmed item equality. It can select different original cell bytes and explicitly reports that substitution. Its equality rule is too weak for removing an allegedly identical record. [Ordinary close](../../../src/close-workflow.ts#L479) · [Body frame](../../../src/close-workflow.ts#L580) · [Item-equivalent re-move test](../../../tests/archive/criteria-pointer.test.ts#L125)

## Read-only evidence from the local ledgers

Measured on December 13 with the branch build. Counts use parsed physical closed rows, recognized appendix pointers, and validly framed ledger item records. Record byte totals include each record's own lines and their LF terminators and exclude adjacent blanks.

| Sample ledger | Closed rows | Criteria pointers | Ledger item records | Record bytes | Records sharing ID with criteria pointer | Records sharing ID with body pointer |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Cafe `issue-20261119.md` | 92 | 40 | 38 | 28,007 | 0 | 38 |
| issuemd dogfood `issue-20261124.md` | 98 | 14 | 23 | 19,456 | 0 | 23 |
| Orca `issue-20261023.md` | 38 | 22 | 15 | 11,988 | 0 | 15 |

The current Cafe file differs from the December 11 snapshot cited in #328. All 15 record IDs cited there still have inline final cells with records and body pointers. Removing just those 15 frames from an in-memory parse reproduced one W274 covering 12 flattened cells. Removing all 38 current Cafe records produced one W274 covering 34 cells. On the unchanged ledgers, `check --json` found zero errors and no W274 on all three. The three archive companions were missing, and `check` reported W278. The historical claim that the bodies contain matching text could not be independently verified here.

For Cafe #323, #343, and #346, `show --json` and `list --closed --json --with-body` agreed on criteria fields and returned 5, 6, and 5 items respectively despite the unavailable body. Four sampled moved Cafe rows (#18, #27, #33, #39) agreed on the summary, empty items, and criteria unavailability. An in-memory `planCriteriaMove` for #343 with no existing frame to claim put the exact record lines into the proposed frame, removed the record from the candidate ledger, and preserved the decoded cell and item array when decoding the proposed frame. All three ledger SHA-256 hashes matched before and after the probes. The existing archive fixtures cover the successful archive reads and reopen behavior that the local files could not exercise. [Criteria archive fixtures](../../../tests/archive/criteria-archive.test.ts#L86)

## Behavior to preserve

- `show --json` and `list --closed --json --with-body` expose the current table cell as `criteria`. For a moved cell, `closedCriteriaSource` resolves the original cell and matching carried record through the criteria pointer. The body-aware item resolver can use occurrences whose flattened text exactly matches that original cell. Otherwise the record or existing cell fallback supplies the items. If the moved source is unreadable or lost, return empty items and preserve the existing availability fields and warnings.
- `show --archived` on an issue with moved criteria shows the body, when present, followed by the original final cell under `**判据（外移原文）**`. Reopen restores the body separately and uses the final criteria for `**关闭时判据**` and any existing promotion into `**验收判据**`. When rebuilding a skeleton, only a valid record authorizes reconstructing a multi-item list. Preserve distinct original cell text even when two item arrays compare equal.
- E131 checks malformed or duplicate ledger records in every check scope. W274 is advisory and computed from the ledger in full scope. It reports stale records, records matching a known unproven split, and one aggregate for unrecorded splittable inline cells. The aggregate already skips rows recognized as moved from the ledger pointer and suffix. Keep that decision independent of archive availability. W278 covers pointer and archive failures on the existing paths. Preserve W279 for unclaimed criteria history where it applies, and preserve `sync --criteria-items` preview and repair behavior.
- Full CLI `check` already inspects archive facts for its archive diagnostics. Keep W274 and structural checks ledger-only. Ordinary reads can resolve selected payloads on demand and use the existing diagnostics paths. They need no archive search to decide whether a ledger item record is necessary.

[Source and item resolution](../../../src/criteria-source.ts#L69) · [Archived view](../../../src/commands/read.ts#L648) · [Reopen](../../../src/reopen-workflow.ts#L236) · [E131 and W274](../../../src/ledger-check.ts#L1265) · [Moved-cell classification](../../../src/criteria-items-record.ts#L211) · [Read diagnostics](../../../src/ledger-read-use-cases.ts#L94)

## Independent review outcome

Independent read-only review confirmed the conclusion. Removing the 15 originally cited Cafe records in memory changed the show and list item arrays for five IDs, and changed rebuilt reopen body bytes for twelve. Two IDs with changed item arrays did not contribute to W274. No storage change is warranted without a verified duplicate in the active criteria frame.

## Maintenance decision

The only plausible removal within this scope is a stray ledger item record whose exact frame already survives in the uniquely resolved, active `kind=criteria` frame for the same single-ID closed row. A verified example would require an intact pointer and moved suffix, a valid archive frame with a carried record that matches its original cell fingerprint, and byte equality of the complete carried and ledger record frames. The ordered item strings and original cell must resolve identically. Equal item counts, a matching body label, trimmed item equality, or an unclaimed historical frame cannot prove that. None of the three samples even has the required record and criteria pointer on the same ID.

If independent review finds a real example, first compare before and after on scratch copies. Require equal criteria values, item arrays and presence flags, archived text, and reopened body bytes. Compare diagnostic codes, IDs, message meanings, and exit status, allowing line and size shifts and only the removal of a W274 proven to describe the deleted copy. Missing, ambiguous, or conflicting sources leave the record in place. Any eventual removal must target only the generated frame, present the exact diff for review, and revalidate the ledger and selected archive frame at apply time. The existing `sync --criteria-items --drop-record` path checks the ledger and previews a cell-only fallback. That preview by itself does not prove archive equivalence. [Drop-record planner](../../../src/write/planners/sync.ts#L506)

For #328, the requested savings from deleting inline records or grouping pointers would require a different storage contract. The measured removable record bytes under the exact-copy rule are zero. The existing move commands cover intentional offloading of inline criteria, and marker-only summaries already cover new single-ID moves. Close the storage investigation after independent review if it confirms these findings. No format migration, warning suppression, new command, or implementation plan is warranted on this evidence.
