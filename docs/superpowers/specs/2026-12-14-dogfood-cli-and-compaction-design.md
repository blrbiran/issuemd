# Dogfooding CLI and compaction fixes

## Intent

Resolve the current small user-facing gaps without widening write protocols: machine callers should know when a preview cannot be replayed and why an append was refused; title input must not be silently changed; close-note compaction must follow current row status; archive pointer JSON must distinguish assigned labels from physical location.

## Approaches

1. Patch text messages only. This leaves scripts dependent on parsing human prose and does not prevent silent title changes.
2. Introduce a general diagnostics or planning framework for every command. This is too broad for four concrete facts already available at existing seams.
3. Project the existing facts through the JSON envelope, validate titles before normalization, and extend the existing close-note planner and pointer views. This is the selected approach.

## CLI machine results

- For a successful one-shot input preview, add a fixed JSON field `unreplayable: {sources: [{flag, path}], recovery: "replace-with-regular-files" | "re-preview"}` from the already detected inputs. Use `replace-with-regular-files` only when an S-I is available and the exact captured bytes can be written to regular files; otherwise use `re-preview`. Existing text note, replayable `nextCommand`, exit code and stdin guidance stay unchanged.
- Refactor duplicate-label detection to return a structured fact. The JSON refusal adds `conflict: {kind: "duplicate-label", label, existingLedgerLines?, incomingInputLines?}`. These are 1-based coordinates in their named source; never label candidate-ledger coordinates as input coordinates. Track source line provenance through input normalization/injected headings and omit any coordinate that cannot be proved. The JSON failure envelope explicitly projects `conflict`; putting it only in success `meta.extra` is insufficient. Text wording and exit code 2 remain unchanged.
- `new` and `rename` reject CR/LF in the raw title before the empty-after-trim check, trimming or whitespace folding. Ordinary single-line whitespace and valid titles keep existing normalization.

## Close-note archive selection

- `close --notes-to-archive ID --keep-latest 0` is refused with exit 2 when the current row is open or reopened. For batch `compact --close-notes keep-latest=0`, only IDs with a uniquely readable current closed row and inline notes are selected; open/reopened or ambiguous owners are skipped with a structured reason and keep all bytes. This rule applies to the current move, not as a permanent promise that a row reopened later contains an inline note.
- `close` and `compact` use the same status-aware planner. No new `--all-closed` command is added. Resolve owners from the full parsed ledger and declared status vocabulary, including custom statuses and range rows; `structuralView` alone does not contain enough row-class information. An unprovable row class is a refusal/skip, never a zero-keep move.
- Every operation with `--close-notes keep-latest=0` issues and accepts only a matching whole-ledger v2 plan, including previews that move zero frames. A well-formed v1/v3 token is stale for this effect (exit 4, `plan-changed`); malformed tokens remain usage errors. Recheck the token's snapshot/options before candidate refusals so state drift is diagnosed as stale. In a mixed compact plan, refusal is atomic across all selected parts. Existing positive keep counts and v1/v2/v3 behavior retain their semantics.
- The planner indexes notes and pointers by owner once, preserves `ID.N` ordering/supersedes history and exact conservation, and makes the v2 effect include the full closed-owner selection scope. Pointer-only reads remain supported after all inline notes move.

## Evidence pointer reporting

- Define `k` as the existing assigned pointer label, not a promise of physical order. Do not renumber historical labels.
- For successful `body --to-archive` and `compact` previews, add an additive `pointers` array derived from the final planned candidate. Report newly added live evidence markers by owner, assigned `k`, 1-based candidate marker line, key and `sha16`; if an existing visible label was rewritten, report its actual `k` as read from that candidate. `k` is a label value and may be shared by several markers; line is the physical marker position. Do not reinterpret `items[].runs` or planner run ordinals as final pointer state.
- Preserve existing numbering and archive selection. No automatic second compaction pass or full-ledger pointer rewrite is added.

## Verification

Test the one-shot enum for fd/FIFO, regular-file, stdin, read-only/no-change and plan-gated paths. Verify duplicate-label coordinates for incoming self-duplicates, a repeat inserted before an old label, and normalized/synthetic input heads; candidate coordinates are separate, text and exit code are unchanged. Reject raw LF/CR in `new` and `rename` while preserving single-line cases. Verify single open/reopened zero refusal; batch mixed closed/open/reopened/custom-status/range ownership; zero-frame v3 and v1 stale rejection; new eligible ID after preview; status drift before a candidate refusal; mixed-plan atomicity; pointer-only reads, `ID.N`, supersedes continuity and archive-loss behavior. Cover pointer reporting after split, reuse, merge and insertion between older pointers by asserting each reported candidate line actually contains its marker. Existing normal text output and positive keep counts remain byte-identical.
