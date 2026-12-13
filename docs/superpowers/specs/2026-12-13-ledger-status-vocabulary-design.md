# Ledger-scoped status vocabulary

## Purpose and scope

A project can distinguish work that is only partly implemented from work that is ready for verification. For example, its ledger can declare `待复测` as open, and `status`, `list` and `counts` will treat it consistently. The existing controlled `## 状态口径` table is the single place to declare statuses. Existing ledgers and the template do not require a migration.

We considered adding fixed global words, placing a second vocabulary in configuration, and making the existing declaration authoritative. A global addition would couple project workflows to tool releases and the old equality check. A new config file would duplicate a table already used by people. The chosen approach parses the existing declaration once and shares that result.

The first release is additive. All 11 built-in words retain their class, including the defaults `未决` for new/reopened issues, `已修` for closing, and `未分类` for adoption fallback. Renaming or removing a word, changing its class, and adding workflow-transition rules are out of scope. A project can opt into additional names without a tool release.

## Declaration model

- Use the unique visible `## 状态口径` section and exactly one visible, ordered `issuemd:statuses:begin` / `issuemd:statuses:end` pair. The pair contains one visible two-column `状态` / `分类` table and optional blank lines. Recognize status declarations only within the owning section; examples elsewhere are not declarations.
- After the existing table-cell decoding, compare names exactly. They must be plain nonempty text, without markup, comma (a list-filter delimiter), or control characters. The class is exactly `open` or `closed`, and each name is unique. Allow the declaration to define display order, not override built-in names or classes.
- `readStatusDeclaration` consumes the ledger's already parsed table cells and visibility. The parsed ledger holds the entries, lookup map, section boundaries and one of `declared`, `default`, or `malformed`. No second parse or file read is required for normal commands. Without a declaration use built-ins; preserve the established check diagnostics when an existing controlled block is missing its markers or malformed.
- The parse is all-or-nothing. A malformed declaration cannot supply custom statuses, is reported under E112 using existing structural ordering, and blocks status-dependent writes, adoption, and guide rewrites that could otherwise destroy it. Use the default vocabulary for reads of malformed input. Undeclared row statuses still warn with W220; a declared status in the wrong table is E112.

## Workflow and compatibility

- `sync FILE --statuses --add NAME --class open|closed --dry-run` previews one row addition to an existing valid block. Apply the printed full token. An identical declaration is a no-op. Stale previews, reclassification or conflict with a live row refuse without writing. Preserve everything outside the edited row, including BOM/CRLF, comments, fences, and reserved ID evidence. Do not insert a missing section by guessing.
- `new`, `reopen`, `status`, `narrow` and `close` consult the opened ledger. CLI syntax checks before open are still independent of vocabulary. `status` can correct an undeclared or wrong-class word to a name for the actual table. Batch and reviewed operations keep their existing refusal/zero-write boundaries. Current fixed-status meanings for `已修` and `并入` are unchanged.
- `counts`, `list` filters and reads consume the same parse. Use a class lookup, not a scan of all entries per row. Preserve diagnostics and read output on valid legacy ledgers. Help explains the defaults and how to declare additional statuses; it does not claim a hardcoded vocabulary for every ledger.
- `adopt` carries valid declared entries and recognizes an exact custom name before built-in decoration or prefix heuristics. `sync --guide` preserves good declarations and refuses to rewrite malformed declarations using defaults. Adoption and guide sync leave hidden examples and surrounding text intact.
- Export verification uses the current parsed vocabulary to check closed rows. No new file format outside the existing table, no public declaration snapshot change, and no migration of existing ledgers. Upgrade all writers before writing custom statuses, since older tools may not recognize or preserve them.

## Review and verification

Independent design review kept all built-ins to preserve old defaults and ID reservation heuristics, required a reviewed onboarding command instead of routine manual edits, and kept legacy E112/W220 semantics. Code-review regressions include preserving IDs named in old prose/table evidence, exact custom status matching in adopted verdict text, and preserving hidden declaration surroundings. Verify malformed all-or-nothing handling, guide/adopt parity, BOM/CRLF add/read/write/reopen, combined repair using a custom closed class, one-parse reads and a large synthetic vocabulary. Record old/new golden deltas and verify real Windows behavior. Real ledgers are read-only; write scenarios use isolated fixtures.
