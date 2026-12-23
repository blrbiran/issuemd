# Legacy archive fixtures

Frozen bytes written by the last build that had `close --criteria-to-archive`,
`close --notes-to-archive` and `sync --criteria-items` (commit 924b8c9), plus
the hand edits named below. No current command can write these forms, so do not
regenerate them. `reads.json` is what that build read from them, except English 102:
it read the moved cell's marker as the criterion, because the marker's leading
space is lost when a cell holds nothing else.

| ID | State |
|---|---|
| 101–103 | criteria cell moved out: automatic, no and custom summary; 103 has escaped pipes |
| 104 | v2 (explicit) items record in the appendix |
| 105 | items record, one inline close note, one archived close note |
| 106 | items record made stale by a cell edit |
| 107 | items record that splits inside a code span |
| 108 | closed record, plus a stale items record added later |
| 109 | replaced criteria (orphan frame), plus a stale items record equal to that frame |
| 110 | moved cell, plus a leftover items record |
| 111, 112 | empty cell and merged row, each with a leftover items record |
| 113 | open |
