# Missing companion recovery advice

## Goal and choice

In ordinary ledgers, make a reviewed `archive FILE --adopt SOURCE --dry-run` the natural recovery for a verified missing destination and a plausible original companion. An actual loss remains a separate, explicit operation. Replace hand-edited header instructions at their common source rather than changing one diagnostic or automatically adopting a guessed source.

Discovery and verification have different budgets. Discovery uses the existing bounded sibling scan and frame identities, not a recursive search, a second full archive read, or a call into a write planner. A discovered sibling is a candidate, not proof of ownership, a unique physical match, nested evidence, or writability. The command performs those checks before publishing. Keep the loss guard conservative for plausible siblings, even if adoption cannot prove every dependency. Do not weaken diagnostic codes or modify the ledger or source archive during discovery or preview.

## Behavior

The text and JSON W278 message, the archive write refusal and the `sync --archive-lost` refusal use the same recovery wording/renderer. On a supported platform give a shell-quoted, runnable preview for one candidate; multiple candidates require choosing the original (do not guess); without a discovered candidate describe restoration first and the adoption route only when the user has the original. The loss command stays explicitly conditional on absence of a recoverable original; the existing kept-body special case remains. Resolve a sibling next to the actual ledger, not relative to the caller's cwd; avoid implying paths in unsupported or synthetic contexts are executable. On Windows explain the platform limit and restoration path rather than promising a command that will refuse. Existing destinations, malformed/ambiguous sources, and races remain the adoption command's responsibility.

### Independent review disposition

Keep two conclusions from one bounded scan: every direct pointer has a match (enough to block `--archive-lost`), versus the source is an eligible preview candidate. The latter excludes obvious owner/header, frame damage, duplicate or ambiguous matches with metadata already available; deeper encoding, dependencies and permissions remain preview/apply checks. Use a key/prefix set per sibling to avoid a pointer-by-frame scan; unknown/unscanned sources are not evidence of loss. Reuse the derived facts in the loss refusal. Construct runnable POSIX commands only with a known real ledger and its physical sibling, and only for ordinary writable-format ledgers on a supported platform. Control characters and synthetic locations receive descriptive guidance. Resolve canonical paths once on the existing CLI data path, without introducing another scan.

Also close the cooperating-writer gap found by review: `archive --adopt` can publish a companion without changing ledger bytes. `sync --archive-lost` checks again under the ledger lock, immediately before source replacement, that the intended companion is still absent; a new companion causes exit 4. No second sibling scan for this check. Keep a separate regression for that race rather than claiming that better prose fixes it.

## Verification

Copy a ledger whose path and source contain spaces/apostrophes; the command in the diagnostic must preview without writing, then the reviewed apply produces a companion with identical frame bytes, preserves both inputs, and clears strict W278. Cover JSON/text, refusal paths, arbitrary cwd, ambiguous/no candidate and simulated Windows. Preserve individual diagnostics and grouped text. Audit the expected golden messages; no changed exit codes or stored bytes from replacing advice alone.
