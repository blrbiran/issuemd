# Plan: one heading model (spec 2026-12-19-heading-model-design.md)

1. Tests first: `tests/check/heading-model.test.ts` (views agree, W292, W262 text, #401 hand-written `<pre>`, body input, archive write refusal, slot-shaped H3 in a comment, type-7 mask). Confirm they fail for the stated reasons.
2. D0: `markdownBlockMasks` paragraph flag for type 7; `rawOpeners`.
3. D1: `physicalSectionLayout` post-processes `scan` headings; drop heading mask filters in `parseLedger`, `sectionOwners`, `computeArchiveInventory`, `stray-appendix.ts`; slot-shaped non-slot H3 is protected in `section-claims.ts`; size sections from `scan`, delete `size-scan.ts`.
4. D2: `hiddenArchives` fenced only; rewrite `hiddenAppendixHeadings`.
5. D3: W292 (registry, check-codes reference, spec §diagnostics); W262 names hidden headings; location-free guard.
6. Targeted tests, typecheck, win32 simulation of the touched files.
7. Golden: `golden.mjs verify --report`, `golden.mjs audit` against `.dist-heading-base`, classify every diff, `record --rebless-retired`, verify.
8. Commits per stage; full suite, growth gate, merge, build, push, CI, handoff.
