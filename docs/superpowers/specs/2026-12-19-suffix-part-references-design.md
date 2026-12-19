# A suffixed reference names a part of its parent issue (dogfood #320)

Status: reviewed 2026-12-19 (independent review: 0 blocking, 4 important, 5 minor; folded in below).

## Problem

W271 reports a visible prose `#N` / `#Na` that no row holds. In the real
Orca ledger the only W271 left is `#646e` ("卡在 #646e 的默认开裁定上",
next to `#646d`): the author names sub-steps d/e of issue #646 and never
means to file them as rows. The warning cannot be cleared except by filing a
row nobody wants or by writing a false source prefix. Across the three real
ledgers (Orca, cafe, issuemd dogfood) this is the only W271.

What W271 is for:

1. **Reuse protection.** A bare `#21` above the table max would be taken by
   the next `new`; the reference reserves it (`skipped` marker, etc.).
2. **Dangling references.** A row deleted by mistake, or a planned row never
   filed.

`new` allocates only bare integers. A suffixed id (`646e`) exists only when
someone runs `new --id 646e`, which is already allowed for a prose-cited id
and prints `note: registers #646e referenced at L…`. So for suffixed ids
purpose 1 never applies, and the current text "This ID is reserved against
reuse here" is not true of them. Only purpose 2 remains, and for `#646e`
the reference is not dangling: it lands on #646.

The same Orca ledger also has a real suffixed row (`393b`). Both uses exist
side by side and the ledger itself tells them apart: a family that already
has suffixed rows uses suffixes as rows; a family that has none uses them as
parts.

## Rule

A visible, self-ledger prose reference `#Ns` (`s` one lowercase ASCII
letter, the only suffix the scanner reads; an explicit `本台账 #Ns` included) whose exact id nothing holds is a **part reference** of #N, and is
not untracked, when both hold:

- **(a) the parent is held:** the bare integer N is held by an open or closed
  row (ranges and merged rows included), an unreadable row, a cited table
  (W225; it already makes a bare `#N` tracked, so its parts follow), a
  moved round's table in the archive (the `alsoKnown`/`framed` spans `check`
  and `sync` already pass), or the expunged marker as a bare integer;
- **(b) the family has no suffixed ids:** no row, unreadable row, cited
  table or moved table holds any `N<letter>`, and the expunged marker holds
  no `N<letter>`.

Everything else is unchanged: an untracked bare `#N`, a `#Ns` whose parent
is not held (a skipped or registered-removed N is not held), and a `#Ns` in a
family that has suffixed ids (`#22c` next to rows `22a`, `22b`: likely a
sibling not yet filed, or a typo) are reported as today.

### One place

`missingProseReferences` (`src/ledger-search.ts`) answers "which prose
references are untracked" for both `check` (W271) and `sync --expunged`
(`registeredRemovedIds`). The rule goes there. The "family has suffixed ids"
set is the same fact `registeredRemovedIds` already builds by hand ("`22a`
never registered 22", round 41 E4); both read one helper,
`suffixedFamilies(ledger, alsoKnown)`, so the two rules cannot drift.
Side effect, intended: `registeredRemovedIds` now also counts suffixed spans
of moved-round tables (it took no `alsoKnown` before), so a bare `#22`
whose only holder is an archived table row `22a` is no longer called
"registered and its row was removed" (it was never registered). It keeps
the plain W271 wording, as an integer with a live suffix sibling does today.

Reservation (`reservedProseReferences`, used by `new`, `drop`, freed-id
notes) does not change: "is this number taken" is a different question from
"is this reference dangling". `new --id 646e` keeps its `registers` note.

Expunged ids live in the same place: the existing skip "an exact expunged
id is never reported" moves from `checkProseReferences` into
`missingProseReferences` (review item 1), so W271 only chooses the wording.
Neutral for sync (`registeredRemovedIds` already drops retired ids) and W282
(expunged ids are already marked present).

### Wording

A W271 for a suffixed id no longer says "This ID is reserved against reuse
here" (never true for a suffix). The rest of the text (source prefix, or
preview filing it with `new --id`) stays. Bare ids keep their three
wordings.

## Cost and complexity

One pass over the rows/spans to build the family set (it is already walked
for the `IdSet`), then O(1) per reference. No I/O, no format change, no new
marker, no new command, no migration.

## Accepted limits

- A typo that turns another number into a part of an existing issue
  (`#646e` meant `#64e`) is no longer flagged. A typo between two existing
  bare ids is not flagged today either.
- In a family that already has suffixed rows, a sub-part written `#22c`
  still warns (advisory). Write "#22 的 c 部分" or file the row.
- Rule (b) is not monotonic: filing one part (`new --id 646e`, which W271
  itself suggests for siblings) or expunging one makes the family suffixed,
  and the other part mentions (`#646d`) start to warn. That is the signal a
  suffix family needs (an unfiled sibling); file them too or reword them.
  Dropping (b) would be monotonic but would silently accept `#22c` next to
  rows `22a`/`22b`.

## Tests

- `#646d`/`#646e` with row 646 and no suffixed 646 ids: no W271 (open row,
  closed row, range row `645-647`, expunged bare 646).
- Row 393 + row 393b, prose `#393c`: W271, text has no "reserved against
  reuse".
- Expunged `5b`, prose `#5c`, no row 5: W271 for `5c` (existing test keeps).
- No row 21, prose `#21e` with the ceiling at 21 (or an explicit `本台账
  #Ne`): W271. A bare-parented `#Ne` above the ceiling is filtered before
  this rule, so a test above it proves nothing.
- `本台账 #2e` with row 2: no W271.
- Filing `2e` turns a remaining `#2d` into W271 (rule (b)).
- Exact expunged `#5b`: still not reported (skip moved).
- Bare `#21` cases and their wordings unchanged (existing tests).
- `new --id 646e` still prints the `registers` note.
- `registeredRemovedIds`: bare `#22` with only an archived moved-table row
  `22a` (high-water ≥ 22, else 22 is above the bound and the test is
  vacuous) is not "registered and its row was removed". Both callers pass
  the same `framed` spans.

## Docs

`docs/spec.md` W271 row (including its round-41 E4 sentence),
`skills/issuemd/references/check-codes.md` W271 entry ("the id is still
reserved" only for bare ids; the part rule) and W282/`sync --expunged`
entry (the sibling may also sit in a moved round's table).
Golden: audit old vs new build; expected changes are W271 lines, the
`warning W271 xN` summary counts and `check --json` warning arrays only.

## Adjacent fix found in review: an id is not a possessor

`possessiveMentions` reads the ASCII run before `的` as a ledger name
(`Orca 的 #446`). In Orca's own sentence `卡在 #646e 的默认开裁定上`, the run is
the `e` of the id, so every later `#N` on that line was taken as another
ledger's and never reported. Rule: the possessor is a whole word (the
character before it is not a digit, `_` or `#`). Mirrored in the round-71
oracle so the fast-path comparison stays exact. Test: `卡在 #2e 的默认，#21
未登记。` reports `#21`; `Orca 的 #21` still does not.

## Code review follow-ups (2026-12-19)

Independent code review: 0 blocking, 3 minor, all done.

- `archiveCloseNoteSpans` kept only a close note owner's base, so a note for
  `22a` made bare 22 "held" (and `#22b` a part) and hid the suffixed family.
  It now keeps the exact owner; W282 still marks the base.
- The possessor boundary is read from the line, not the 40-character
  lookback; a word longer than the lookback is no ledger name. `#orca 的` and
  `_bar 的` are not names either (tested).
