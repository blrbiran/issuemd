# Round 10 plan — ledger vocabulary, companion minimality, English starter

Spec: `docs/superpowers/specs/2026-12-19-ledger-vocabulary-design.md`.
Branch: `feat/round10-vocabulary`. Baseline build: `.dist-r10-base` (main
before the round). Real ledgers (read-only): `issuemd_dogfooding/issue-20261124.md`,
`cafe_dogfooding/issue-20261119.md`, `orca_archived_files/issue-20261023.md`.

## Phase A — one vocabulary, zero behaviour change (commit per step)

A1. `src/vocabulary.ts`: `Vocabulary` type, `ZH`, `EN` instances,
    `vocabularyOf(statuses)`, `ledgerLanguage(lines)` (visible english
    status marker, fence-aware, cached per array). In phase A the `EN`
    instance spells structure like `ZH` (today's mixed reality: English
    statuses and body labels, zh structure) so marker ledgers do not move.
    `body-vocabulary.ts` and `labels.ts` re-export from it.
A2. Section roles: `Section.role?: SectionRole` set where sections are built
    (`buildSections`, `physicalSectionLayout`) from the ledger language;
    replace every `title === "<zh H2>"` / `CORE`/`CORE_SECTIONS`/`OWN_TABLES`
    comparison with role checks; adopt keeps its own both-language
    recognition (`isCanonical`).
A3. Writers and generated tokens: every literal of spec §1.1 comes from the
    vocabulary (writers) or from a both-spellings regex built from it
    (readers). Messages naming a section take `vocab.sections.*` where a
    ledger is in reach.
A4. Guard `tests/tools/vocabulary-literals.test.ts` (CJK literal ratchet).
Gate: typecheck; targeted tests; `npm test`; golden **0 diffs**;
`real-ledger-probe .dist-r10-base .dist-test` on the three ledgers.

## Phase B — companion minimality, `new --criteria`, close text

B1. Body backup: no prose and no non-empty criteria ⇒ no backup (§2.1).
B2. Items record iff the cell does not stand for the items (§2.2).
B3. `.idx` only for archives ≥ 1 MiB (§2.3).
B4. Reopen: fill an empty criteria block in place; `关闭时判据` only when it
    differs (§2.4).
B5. `new --criteria/--criteria-file`, manifest `criteria`, W261 hint (§3).
B6. Close refusal text (§4).
Gate: targeted tests (TDD: failing test first per item), golden audit
against `.dist-r10-base`, classify, re-record; commit with the classification.

## Phase C — English spellings and starter

C1. Fill `EN` with the English spellings of §1.1; strict role resolution
    by language; both-spelling generated-token readers.
C2. `TEMPLATE.md` in English; `start-ledger` note names `<Project>`.
C3. `adopt` output language (§1.6) and report language.
C4. `show`/`read` display strings via the vocabulary.
C5. E2E no-CJK test from the English template (§5).
C6. Docs: `docs/spec.md`, README, SKILL + references, CHANGELOG, help text.
Gate: targeted; golden audit (zh cases must be unchanged), re-record; full
suite; win32 simulation; growth gate; real-ledger probe.

## Close-out

Independent code review (background subagent, no heavy tests), fix or
reject each finding; handoff (round 10 section, round 8 to history);
ff-merge to main; `npm run build`; push (authorised for this round); watch
CI, every job.
