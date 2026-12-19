# Plan: suffixed part references (#320) and the id-possessor fix

Spec: [2026-12-19-suffix-part-references-design.md](../specs/2026-12-19-suffix-part-references-design.md) (independently reviewed; 0 blocking, 4 important, 5 minor, all folded in).

1. **Tests first** (`tests/check/suffix-part-references.test.ts`): parts of an
   open/closed/range/expunged parent, `本台账 #4c`, a suffixed family's
   unfiled sibling (wording without "reserved against reuse"), an untracked
   parent at the ceiling, bare wording unchanged, `new --id 2e` registers
   note, rule (b) non-monotonic, exact expunged ids, the moved-table sibling
   in `registeredRemovedIds`, and `#2e 的` not being a possessor. Confirm the
   failures are the missing rule, not the fixture.
2. **One place** (`src/ledger-search.ts`): `heldSpans` and
   `suffixedFamilies(ledger, alsoKnown)`; `missingProseReferences` drops
   exact expunged ids and part references. `registeredRemovedIds` takes
   `framed` and reads `suffixedFamilies`; `check` and `sync --expunged` pass
   the same spans. `checkProseReferences` only chooses the wording; the
   suffixed wording drops "reserved against reuse".
3. **Possessor** (`possessiveMentions`): the ASCII run before `的` must be a
   whole word. Mirror in `tests/oracles/ledger-search-r71.ts`.
4. **Docs**: `docs/spec.md` W271 row; `check-codes.md` W271 (part rule,
   possessor) and W282/`sync --expunged` sibling sentence.
5. **Gates**: typecheck; affected test files; golden verify → `audit` the
   base build vs the branch → `record --rebless-retired` the intended cases;
   the three real ledgers' `check --json` old vs new.
6. Commit; full suite, win32 simulation and growth gate at the merge.
