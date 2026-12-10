# Explicit Keep No-Move Diagnostics Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans and TDD. This is a diagnostic sub-slice of #297; do not change ranking, W201 probes, tokens, frames or what would move.

**Goal:** Tell an operator how much text remains under each `--keep`, `latest N` and stop-label decision when explicit `--keep` produces no moves.

**Architecture:** The existing preview already receives `roundBlocks` and the reason for each kept label. Carry stop span bounds on the same scan, using the existing label/heading boundaries and trim rule; render bytes only for `--keep` no-move reports. Preserve rc=0 plus `noChanges` and keep the report shared by text and JSON.

**Tech Stack:** TypeScript, Bun, golden replay.

**Spec:** [Reviewed session design](../specs/2026-12-11-session-test-layout-and-compaction-design.md) §4.2 subject to §7. Preserve movement permissions; show the number of raw UTF-8 bytes per retained block excluding trailing separators and final newline.

## Tasks

- [ ] Add a fixture with a protected latest round, an older retained round, and an intervening stop heading. Verify `--keep-latest 1 --keep TITLE` is rc=0, no bytes written, and text/JSON report name each reason and report the correct block sizes. Watch it fail before production edits.
- [ ] Reuse the existing selection result; detect a kept reason of `--keep` and an empty run list in `evidencePreview`. Track stop bounds between consecutive visible blocks (paragraphs after a stop belong to it until the next label/heading). Print the reason that explicit protections are in addition to `--keep-latest`, and label/byte detail. Leave all nonzero moves byte-identical.
- [ ] Run keep/latest and compaction contract tests and replay the two `body --to-archive --keep` corpus cases. If a non-retired case changes, verify expected fields and record only that case. No full-suite run before local merge.
