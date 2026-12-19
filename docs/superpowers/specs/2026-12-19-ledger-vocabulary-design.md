# Round 10 — one ledger vocabulary, an English starter, and a companion that holds only what the ledger cannot

Date: 2026-12-19 (round 10). Owner decisions of 2026-12-19:

- the default template is fully English;
- the existing `<!-- issuemd:statuses:begin english -->` marker is the ledger's
  one language declaration;
- `adopt` on an undeclared input writes English unless the input reads as
  Chinese;
- order: vocabulary refactor (zero diff) → companion/`new --criteria`/close
  text → English vocabulary and template;
- every necessary golden/criteria rewrite is approved.

Source: a first-run walkthrough on `main` after round 9 (tester ledger has no
open entries besides the fixed #419–#422).

## Problems

1. **A half-English ledger.** `TEMPLATE.md` declares English statuses, and
   `new` writes English body labels, but the H1, the guide, every H2
   (`怎么用/状态口径/索引/已关闭/正文/附录`), the table headers, the labels
   issuemd generates (`重开前的验收条件`, `关闭时判据`, `关闭理由`,
   `复核记录（date）`, `外移记录`, `### 关闭复核记录 #N（date）`,
   `### 关闭判据记录 #N（date）`, `（全文已外移）`…) and the companion
   archive's headings are Chinese. The format spellings live in ~40 source
   files as string literals and regexes; there is no one place that says
   what a ledger's words are.
2. **Closing the simplest issue writes a second (and third) file.** A
   skeleton issue closed with `--criteria "ok"` backs its empty skeleton up
   (`L.archive.md`, 669 B), and `L.archive.md.idx` (647 B) appears. A body
   with a one-line `**验收判据**：页面正常` closed by default writes a
   criteria-items frame (8 lines) and a record frame, and the closed cell
   grows `<!-- issuemd:archived kind=record … -->`. None of it holds
   information the ledger lacks.
3. **Reopen of that skeleton is noisy.** The issue above reopens as
   `**Acceptance criteria**:刷新后正常` + an empty `**重开前的验收条件**:`
   + `**关闭时判据**：刷新后正常` — two blocks repeating or holding nothing,
   Chinese labels in an English ledger.
4. **`new` cannot take criteria.** A fresh issue always carries W261 (strict),
   and W261 tells the user to write the criteria in a file although
   `issuemd criteria FILE ID --criteria TEXT` takes one line.
5. **The close refusal without criteria** is one 400-character sentence
   offering four exits.

## Design principle

*The ledger is the record; the companion stores only what the ledger cannot
express; generated text is not information.* And: *a ledger has one
vocabulary, declared once, kept in one table; readers resolve roles, writers
spell them.*

## 1. Vocabulary

### 1.1 One table — `src/vocabulary.ts`

`Vocabulary` has two instances, `zh` (today's spellings, byte for byte) and
`en`. It owns every spelling of the ledger *format* (strings issuemd writes
and later reads back, or writes as structure):

| role | zh | en |
|---|---|---|
| H1 placeholder | `# <项目名> Issue 台账` | `# <Project> Issue Ledger` |
| section `guide` | `怎么用` | `How to use` |
| section `statuses` | `状态口径` | `Statuses` |
| section `index` | `索引` | `Index` |
| section `closed` | `已关闭` | `Closed` |
| section `body` | `正文` | `Issues` |
| section `appendix` | `附录` | `Appendix` |
| status table header | `状态 / 分类` | `Status / Class` |
| issue table columns | `状态 / P / 摘要 / 判据` | `Status / P / Summary / Criteria` |
| skeleton labels | `现象/根因/期望/验收判据`, `：` | `Symptom/Root cause/Expected behavior/Acceptance criteria`, `:` |
| closing reason (non-fixed close) | `关闭理由` | `Closing reason` |
| reopen history label | `重开前的验收条件` | `Criteria before reopen` |
| criteria at close | `关闭时判据` | `Criteria at close` |
| review label (`narrow`) | `复核记录（D）` | `Review (D)` |
| retest label (`body --append`) | `复测记录（D）` | `Retest (D)` |
| pointer label | `外移记录[ k]` | `Archived[ k]` |
| close note H3 | `### 关闭复核记录 #N（D）` | `### Close note #N (D)` |
| criteria items H3 | `### 关闭判据记录 #N（D）` | `### Close criteria #N (D)` |
| kept body H3 suffix | `（已关闭，正文保留）` | ` (closed, body kept)` |
| moved cell suffix | `（全文已外移）`, `N 条判据（全文已外移）` | ` (full text archived)`, `N criteria (full text archived)` |
| lost cell suffix | `（全文已丢失）` | ` (full text lost)` |
| lost record line | `> 外移内容已丢失：kind=… key=… sha256=…（X 缺失，D 由 … 记录）` | `> Archived content lost: kind=… key=… sha256=… (X missing; recorded on D by …)` |
| retired section H3 | `### 已退休小节` | `### Retired section` |
| evidence link | `[移动证据]` | `[moved evidence]` |
| archive title | `# X 归档` | `# X archive` |
| frame headings | `### #k 关闭正文（issuemd 外置，勿手改）` … | `### #k closed body (managed by issuemd; do not edit)` … |
| guide block | `| 你想做什么 | 命令 |` rows | `| Task | Command |` rows |
| template preamble | two `>` lines | two `>` lines, translated |
| show/read display | `判据:`, `(无正文块)`, `关闭复核记录 …` … | `criteria:`, `(no body)`, `close note …` … |

Status words stay in `statuses.ts` (they are already per-profile); the
vocabulary instance is chosen by the same `StatusDeclaration.defaults`.

### 1.2 The declaration

A ledger is English iff it has a visible (not fenced) line
`<!-- issuemd:statuses:begin english -->`. `ledgerLanguage(lines)` decides it
once per line array (WeakMap cache, one pass with the shared fence scan).
No new flag, no second marker; undeclared ledgers are `zh` and unchanged.

### 1.3 Reading

- **H2 sections resolve to roles by the ledger's language** (strict): an
  English ledger's appendix is `## Appendix`; `## 附录` there is ordinary
  text, and vice versa. Sections carry `role` (set where sections are
  built: `buildSections`/`physicalSectionLayout`); code compares roles, never
  titles. Strict, because accepting both would make `## Index` + `## 索引`
  an ambiguous pair and let a ledger drift into mixed spellings; and for zh
  ledgers it keeps reads byte-identical (an existing Chinese ledger with a
  user H2 called `Appendix` must not change meaning).
- **Generated tokens are read in either spelling** (labels, H3 headings,
  cell suffixes, lost-record lines, frame headings): they are machine
  markers with no ambiguity between spellings, and reading both costs one
  alternation per regex, built once per vocabulary set. This keeps the
  archive and old text readable if a ledger's language is changed by hand.
- **Table headers**: the issue-table column mapping accepts the ledger
  language's names (plus today's zh aliases on zh ledgers). The status
  declaration header must be the language's (`Status | Class` in English).
- Natural-language heuristics that guess meaning from Chinese prose
  (`compaction.ts` review/criteria families, `progress-matcher`, `adopt`'s
  progress cues, W264 prose) are **not** vocabulary: they exist to migrate
  old Chinese ledgers. English ledgers get tool-stamped rounds and explicit
  labels; the heuristics simply find nothing there. Documented as zh-only.

### 1.4 Writing

Every writer spells through `vocabularyOf(ledger)` (or of the lines it
edits). The archive companion takes the ledger's language: its title on
creation and each frame heading.

### 1.5 Messages

CLI messages stay English sentences; where they name a ledger section or a
generated label they take the ledger's spelling (`kept … in Appendix`).
Messages without a ledger in reach keep the zh name. `show`/`read` display
text that is not a sentence (`(无正文块)`, `判据:` …) follows the ledger.

### 1.6 `adopt`

Output language: a declared input keeps its language; otherwise **zh iff the
input reads as Chinese**, else **en**. "Reads as Chinese": a CJK character in
a visible heading (H1–H3), a pipe-table header cell, or a status cell of a
table adopt reads. Inputs are recognized in both vocabularies (it is a
converter), so an English-marked ledger with Chinese headings converts to
the English spellings. The report adopt prints is written in the output
language.

### 1.7 Guard

`tests/tools/vocabulary-literals.test.ts`: a CJK literal in `src/` outside
`vocabulary.ts` is allowed only in an allow-list of zh-only heuristic and
legacy-migration modules, and per-file counts may not grow (ratchet). Same
rule, one place, enforced.

## 2. The companion holds only what the ledger cannot express

### 2.1 Body backup

Today: back up unless the reopen skeleton rebuilt from the closed row equals
the body byte for byte (`sameReopenPayload`). New: **a body with no prose and
no non-empty criteria carries no information** — it is closed without a
backup whatever the cell says (reopen rebuilds the skeleton with the cell's
criteria). Otherwise the existing rule stands (prose, or criteria whose
Markdown the cell cannot reproduce, are backed up). "Prose" is today's
`proseOf` (empty label blocks of any name are not prose).

This replaces "close → reopen is byte-identical" by "close → reopen loses no
information" for exactly one shape — an empty skeleton — where the reopened
body now carries the criteria the issue was closed with.

### 2.2 Criteria items record

Today: written for every close whose criteria come from the body (and for an
explicit override). New: written **iff the cell cannot stand for the items on
its own**: the reader without a record (`criteriaItemsFromCell(cell).items`)
gives something other than the items, or the record carries authority
(explicit override). One item whose text is the cell needs nothing. The
reader is the rule; no second rule. With #385 records, an id with neither a
body frame nor an items frame has no members, so no record frame and no row
pointer: closing a simple issue touches one file.

### 2.3 Archive index

`<archive>.idx` is written only when the archive is at least **1 MiB**.
Round 60/88 measurements: a full archive scan costs ~10 ms/MB (100 MB in
1.0–1.2 s), so below 1 MiB the index saves less than process start-up and is
clutter. It stays a cache: reads already fall back to the scan on a miss; an
index left from a larger archive is ignored by its identity check.

### 2.4 Reopen

- A restored body whose criteria block is **empty** gets the cell's items in
  place; no history block is made (there is no history).
- `关闭时判据`/`Criteria at close` is appended only when it differs from the
  restored body's active criteria after promotion.

## 3. `new --criteria`

`new` takes `--criteria TEXT` / `--criteria-file PATH|-` with exactly the
`criteria` verb's input rules (one function, `criteriaInput`, shared):
one line, or a proven `；` list, or a list file. The skeleton's criteria
block is rendered by the same renderer `criteria` uses. Not with
`--body-file` (the body owns its criteria; exit 2 naming the conflict).
`new --from-manifest`: an item may carry `criteria` — a string (same rules)
or an array of one-line items. W261 then does not fire for those issues.

W261's hint (and the `new` receipt's) offers
`issuemd criteria FILE ID --criteria '…' --dry-run`, and the file form only
for several items.

## 4. The close refusal without criteria

```
issuemd close: #ID has no criteria to record (no --criteria and no non-empty **<label>** in the body).
  record a conclusion: issuemd close FILE ID --status <fixed> --criteria '…' --dry-run
  or close without one: --no-criteria (the body is backed up and reopen restores it; --drop-body deletes it, --keep-body keeps it in <appendix>)
```

## 5. Verification

- Phase A (vocabulary, zh only): golden **0 differences**, three real
  ledgers byte-identical (`real-ledger-probe`), full suite green.
- Phase B (§2–§4): golden differences audited case by case and classified.
- Phase C (en): an end-to-end test from the English template — `new
  --criteria`, `criteria`, `body --append`, `narrow --note`, `close`
  (default, `--keep-body`, `--note`, non-fixed status, `--no-criteria` with a
  prose body), `reopen`, `compact`, `sync --archive-lost`, `prune` — leaves
  **no CJK byte** in the ledger or its archive. zh golden cases unchanged by
  phase C; English cases audited.

## 6. Non-goals and accepted limits

- Legacy migration verbs slated for retirement (`--criteria-to-archive`,
  `--notes-to-archive`, `compact --close-notes`, `sync --criteria-items`,
  `sync --titles` progress notes) write zh spellings only; English ledgers
  never have their legacy inputs.
- zh heuristics (§1.3) are not translated.
- Help text keeps describing zh names with the English ones alongside where
  a flag names a section.
- A ledger whose language is changed by hand (marker edited) needs its H2s
  renamed by hand or by `adopt`; `check` reports the missing sections (E120 /
  E112) as today.

## 7. Independent review (2026-12-19) — amendments (these override the text above)

Review: 3 blocking, 8 important, 6 minor; all folded in.

- **B1 (half-English ledgers).** Since 096ff90 `new --create` writes an
  English marker over zh structure, and that shape must keep working. Role
  resolution: a **zh** ledger reads zh H2 spellings only (zero diff); an
  **en** ledger reads the English spelling of a role and falls back to the
  zh spelling of that role only when the English one is absent (both present
  → E112 duplicate section). The status header inside the marker pair is read
  in either spelling. A new advisory warning **W293** names an English
  ledger whose structure (H2s, table headers, status header) is spelled in
  zh, with the repair `issuemd adopt FILE --dry-run`: adopt on a canonical
  ledger now writes the declared language's structure (it reads both), so the
  repair is the converter, not a new verb. A test pins today's template
  output shape.
- **B2 (items record).** The record is written iff `items.length > 1 ||
  joined || explicitOverride || criteriaItemsFromCell(cell).items ≠ items`.
  So only a single plain item (no `；`) goes without one; "no record" keeps
  its legacy meaning and the heuristic removal plan stands. docs/spec.md
  §(关闭判据记录) gains "a single plain item needs no record".
- **B3 (`；`).** The cell item separator `；` is language-neutral and stays in
  English ledgers (one rule, no new heuristic). The phase-C guard is "no CJK
  ideographs and no fullwidth punctuation except `；`". `new --criteria`
  takes the same `；` list syntax in both languages.
- **I1.** The English body section is `## Details` (not `Issues`, which the
  table-section heuristic matches and hand-made ledgers use for the issue
  table). adopt recognises the canonical H2s of both vocabularies by role.
- **I2 (one language authority).** `ledgerLanguage(lines)` is the authority:
  the first line that is exactly the English marker outside code fences.
  `vocabularyOf(statuses)` agrees with it whenever the declaration is valid;
  a malformed declaration is already an error (E112) and its body labels
  fall back to zh. Accepted limit: an unfenced exact marker line pasted into
  a zh ledger's body makes it English (it would also make check report the
  structure); none of the three real ledgers has one.
- **I3.** Functions working on slices or synthetic fragments take a
  `Vocabulary` argument; only whole-ledger entry points call
  `ledgerLanguage`.
- **I4.** Pointer payload sentences (`N 块旧轮次已外移…`, `本节 N 行…`, `N 条关闭
  复核记录已外移…`), `**判据（外移原文）**`, list/show display rows and output
  headers are vocabulary entries; their writers and parsers leave the
  allow-list. `### Evidence from Issue #N` is already English and is
  vocabulary in both. `Reproduction steps` stays an English body label alias.
- **I5 (reading both spellings).** Phase A reads zh only (true zero diff).
  Phase C adds English alternatives only as fully anchored patterns and with
  distinctive spellings: pointer label `**Archive pointer[ k]**:`, close-note
  heading `### Close review #ID (YYYY-MM-DD)`, criteria record heading
  `### Closing criteria record #ID (YYYY-MM-DD)`, moved cell suffix
  ` (full text in archive)` (exact tail), lost suffix ` (full text lost)`.
  The heading *signature* that marks damaged close-note history requires the
  `#ID` form in English. Phase C gets its own golden audit.
- **I6 (backup rule).** No backup iff the body payload equals the generated
  empty skeleton (either vocabulary): `sameReopenPayload(body, skeleton with
  an empty cell)`. Custom empty labels from a user template keep a backup.
  For a non-fixed status reopen rebuilds with the closing-reason label
  (unchanged; W261 then asks for criteria as today).
- **I7.** docs/spec.md sections superseded: the criteria-items record
  paragraph (single plain item), the default-backup table (generated empty
  skeleton), the index cache paragraph (threshold), the archive header
  (either title spelling, `/^# .+ (归档|archive)$/`), the reopen
  `关闭时判据` paragraph (§2.4), W261 hint text, skeleton description.
- **I8 (index).** Threshold seam `ISSUEMD_ARCHIVE_INDEX_MIN_BYTES` (default
  1 MiB) for tests; a write below the threshold removes a stale index of the
  same archive; only writes build the index (unchanged).
- **M1.** "Reads as Chinese": CJK in an H1/H2, a pipe-table header cell, or a
  status cell — not H3 (issue titles).
- **M2.** Reopen compares items, not text; `关闭时判据`/`Criteria at close` is
  appended after promotion, and only for the fixed status (a non-fixed
  close's reason is restored under the closing-reason label).
- **M3.** `new --criteria*` is refused with `--body-file` and with
  `--from-manifest`; `--criteria-file -` conflicts with another stdin input;
  the criteria file joins the preview token's inputs; `criteriaInput` moves
  to a shared module; manifest `criteria` is a string (same rules) or an array
  of one-line items without list markers; unknown keys stay refused.
- **M4.** The colon applies to every generated label line.
- **M5.** The ratchet counts CJK literals outside comments.
- **M6.** The refusal names the ledger's fixed status and appendix spelling;
  the `--if-plan` stale path stays ahead of it.
