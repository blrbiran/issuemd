# Ledger status vocabulary implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox syntax.

**Goal** Make `待复测` or another project-specific status usable without adding a second vocabulary or migrating existing ledgers by hand.

**Architecture** Parse the existing controlled declaration once. Readers and planners share the parsed model; guide/adopt preserve it; onboarding uses a normal reviewed write.

**Tech Stack** TypeScript, Bun, existing Markdown scanners and write executor.

**Spec** `docs/superpowers/specs/2026-12-13-ledger-status-vocabulary-design.md`, independent review disposition prevails.

## Global constraints

Use only isolated fixtures for writes. Preserve old built-ins, existing diagnostic ordering and old-ledger byte behavior. No sidecar, no second read or parse on ordinary command paths. Add classes without changing categories of existing rows.

## Review focus

Old malformed block whose valid-looking row would leak into the vocabulary, marker-shaped fenced example, comma in a status name, guide/adopt erasing declarations, stale add/duplicate changed-class request.

### Task 1: Read and write existing declarations

- [ ] Add failing synthetic CLI tests for custom open/closed filters, counts, status and close, plus rejection of invalid/malformed declarations. Assert an old canonical ledger stays byte-compatible.
- [ ] Parse the existing visible owned table once into the data needed by `check`, reference tracking/row recognition, `counts`, `list`, and status-sensitive planners. Reuse default table and exact structural visibility. Recover absent declarations as defaults without auto-edit.
- [ ] Use the same parsed data in `new`, `reopen`, `close`, `narrow`, `status`, `adopt`, and `sync --guide`, preserving old error ordering and semantic barriers. Test exact status selection and guide/adopt retention.

### Task 2: Register a custom name through a reviewed edit

- [ ] Add RED tests for `sync FILE --statuses --add 待复测 --class open --dry-run`, copy its next command, confirm repeat is a no-op and conflict/wrong-class or stale edits are zero-write. Cover CRLF/BOM.
- [ ] Implement single-row declaration insertion using the captured marker range, existing guards and normal write reporting. Reuse the parser for candidate validation. Do not fabricate a missing section or rewrite other statuses.
- [ ] Verify focused suites, typecheck, frozen command parity for unchanged semantics, full suite and golden case audit, and independent code review. Document how to opt in and that all writers need to support custom declarations.
