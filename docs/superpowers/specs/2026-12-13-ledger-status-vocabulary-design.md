# Ledger-scoped status vocabulary

**Independent review disposition (takes precedence over the draft below).** The first release is additive: retain all 11 built-in names and their classes, disallow ASCII commas and markup/control characters in custom names, and preserve the old malformed-declaration and missing-section diagnostics. A valid custom declaration is scoped to its unique visible `## 状态口径` section; examples elsewhere do not declare statuses. Cache it on the parsed ledger and reuse parsed table cells, plus existing Markdown visibility. Move only vocabulary-dependent command checks after opening. Keep baseline errors and `E120` ordering. `sync --guide` preserves valid custom declarations and refuses malformed input instead of erasing its contents. Adopt recognizes exact custom names before built-in prefix heuristics and carries the declaration forward. Add a reviewed `sync FILE --statuses --add NAME --class open|closed` for existing canonical declaration blocks; identical repeat is a no-op, wrong existing class or a conflict with a live row refuses. Leave creating a missing block out of the first implementation if its placement cannot be proven. Do not require routine hand edits. All real ledgers remain read-only.

**Scope.** This design was drafted and independently reviewed before the implementation plan. All write verification uses isolated fixtures.

## Goal

Today the status vocabulary is a compile-time constant. `src/statuses.ts` exports one `STATUS_CLASSES` object of 11 words, and every command reads it directly. A ledger cannot declare a status the tool does not know, and `check` treats any difference in the controlled `## 状态口径` block as `E112`.

The approved direction is to make the vocabulary **ledger-scoped** while keeping old ledgers working automatically:

- The existing `## 状态口径` controlled block becomes the ledger's declaration.
- The built-in 11 words remain the default when a ledger has no declaration.
- Custom statuses are opt-in by adding rows to that same block.
- One parsed model feeds `check`, `list`, `counts`, writes, `adopt`, and `sync --guide`.
- There is no config file and no second place to store status data.

## Current state

The single global table is imported by every layer:

| Location | Current behavior |
| --- | --- |
| `src/statuses.ts` | `STATUS_CLASSES`: 11 fixed `name -> open/closed` entries |
| `src/ledger-check.ts:36-39` | `STATUS_LINES` built from `STATUS_CLASSES` |
| `src/ledger-check.ts:132-148` | `checkStatusBlock` requires the block to equal `STATUS_LINES` byte for byte; otherwise `E112` |
| `src/ledger-check.ts:378-389` | `checkRows`: undeclared status is `W220`; wrong table is `E112` |
| `src/ledger-edit.ts:1641-1648` | `statusBlockLines()` serializes the global table |
| `src/write/planners/sync.ts:51-84` | `sync --guide` rewrites `## 状态口径` from `statusBlockLines()` |
| `src/adopt.ts:101, 118-123, 652-680, 1347-1349` | adopt recognizes statuses with a global `STATUS_WORDS` set and writes the global block |
| `src/ledger-read.ts:788-817` | `summaryLine` orders open statuses by the global open list |
| `src/cli-shared.ts:288-293` | `statusCategory(status)` looks up the global table |
| `src/commands/issue-edit.ts:76-85, 106-109, 142-147` | `new`/`reopen` default to `未决`; `status` validates globally |
| `src/commands/close.ts:48-49`, `src/close-workflow.ts:238-240` | `close` defaults to `已修`; validates globally |
| `src/write/planners/criteria.ts:107` | `narrow --status` validates globally |
| `src/ledger.ts:101-108, 218-220` | `并入` merge target and `isStatusWord` use the global names |
| `src/reopen-workflow.ts:468, 497-499` | literal `已修` selects `验收判据` vs `关闭理由` |

Two consequences matter for the design:

1. The parsed ledger has no vocabulary. `LedgerRow.status` is only a string; every decision re-reads the global table.
2. A custom status cannot exist without changing the tool. The block is already in every canonical ledger, so it is the natural declaration site, but today it is only an equality check.

## Design decisions

### 1. The controlled block is the only declaration site

The `## 状态口径` block stays a two-column table. No config file, no new marker, no per-row annotation, no second table. The block already exists in `TEMPLATE.md` and every canonical ledger; making it authoritative removes the redundant "tool table" rather than adding a third representation.

The built-in 11 entries remain the **default vocabulary** for a ledger with no declaration. `TEMPLATE.md` continues to ship them, so new ledgers start with the current behavior.

### 2. Parse all-or-nothing; never apply a partial declaration

The vocabulary is read only when there is exactly one visible, ordered `<!-- issuemd:statuses:begin -->` / `<!-- issuemd:statuses:end -->` pair inside the unique `## 状态口径` section, and the content is a valid declaration table. Any problem falls back to the complete default vocabulary and is reported. The parser never returns "the first N rows that looked valid."

This keeps reads deterministic and makes a malformed block a visible `E112`, not a silent reinterpretation.

### 3. Three parsed states, not a boolean

The parsed model carries `declared`, `default`, or `malformed`:

| State | When | Reads | Status-dependent writes |
| --- | --- | --- | --- |
| `declared` | Exactly one section, one ordered marker pair, valid table | Use declared entries | Use declared entries |
| `default` | No `## 状态口径` section, or the section has no marker-like line | Use the built-in 11 | Use the built-in 11 (old-ledger compatibility) |
| `malformed` | A marker-like line is present but the pair is not exactly one ordered pair, or the pair content is not a valid table | Use the built-in 11 | Refuse with exit 3 |

`malformed` is deliberately narrower than "anything `check` dislikes": a missing section or a section with no markers is an old/absent declaration, so writes keep working with defaults. Once the ledger carries marker-like text, the author attempted a declaration; status-dependent writes then fail closed instead of writing default words the author may not have declared.

### 4. Additive vocabulary with three mandatory anchors

A declaration may add any number of custom names and may omit most built-in names. It must keep these three rows, with their built-in classes:

| Mandatory anchor | Class | Why |
| --- | --- | --- |
| `未决` | `open` | `new`/`reopen` default, `adopt` fallback for unknown open rows |
| `已修` | `closed` | `close` default, reopen's `验收判据` special case |
| `未分类` | `closed` | `adopt` fallback for unknown closed rows |

The other built-in names are optional. If present, they keep their built-in class. Custom names may use either class.

This keeps defaults and inference total without a "first open/closed status" rule, and it avoids `adopt` inventing `已修` for an unknown closed row. The trade-off is explicit: this slice makes the vocabulary additive, not fully arbitrary. Changing a default or removing an anchor is out of scope; callers can always pass `--status` explicitly.

### 5. Every consumer reads the parsed model

`parseLedger` attaches the vocabulary. The command layer stops importing `STATUS_CLASSES` for ledger semantics; planners resolve defaults and validate after the ledger is opened. The built-in table remains only as the default constructor and as static `--help` text.

This avoids a second file read or parse. It also fixes the current split where `cmdNew` validates a status before the ledger is even opened.

### 6. Reuse `E112` and `W220`; no new public JSON

Declaration grammar problems and table-class mismatches remain `E112` errors. Undeclared row statuses remain `W220` warnings with their current strict behavior. No new diagnostic code, no new `check --json` top-level field, and no new public API type is introduced in this slice. If review prefers a distinct declaration code, it can be `E114`; this draft chooses `E112` to preserve the existing contract and the reference tables.

### 7. Hand-edit onboarding; `sync --guide` normalizes

Adding a custom status is one row in the existing block followed by `issuemd check FILE`. `issuemd sync FILE --guide` rewrites the block from the parsed declaration, preserving entries and order, so it can be used to normalize formatting. No new command is needed.

## Stored shape and grammar

The block content is the exact table already used today:

```markdown
| 状态 | 分类 |
|---|---|
| 未决 | open |
| 部分解决 | open |
| 观察 | open |
| 已修 | closed |
| 延后 | closed |
| 决定不改 | closed |
| 不是缺陷 | closed |
| 范围外 | closed |
| 撤回 | closed |
| 并入 | closed |
| 未分类 | closed |
```

Grammar:

- **Section:** exactly one `## 状态口径` H2. Duplicate titles are `E112` and the vocabulary is `malformed`.
- **Markers:** zero marker-like lines in the section is `default`, not `malformed`. Exactly one visible `<!-- issuemd:statuses:begin -->` followed by one visible `<!-- issuemd:statuses:end -->`, both inside that section, is the pair to read. Any other presence — a lone marker, duplicate begins or ends, end before begin, markers hidden by a fence/comment/raw HTML, or markers in another section — is `malformed`.
- **Table:** exactly one pipe block strictly between the markers. It has exactly two columns. Header cells are exactly `状态` and `分类` after cell trim. The separator row has exactly two cells, each matching `^:?-+:?$`. Every data row has exactly two cells. Leading and trailing blank lines around the table are allowed; any other visible line between the markers (prose, comments, a second block, an extra column) is `malformed`. An empty pair (markers adjacent) is `malformed`.
- **Name:** `trim(cell)`; non-empty; no control characters; no literal `|` after cell unescaping; exact otherwise. Names are not Markdown-normalized: `**未决**` is a different, literal name, and a row using `未决` is `W220`. This is intentional: the declaration is text, not a rendered status cell. Names are compared exactly (case, width, and internal spaces matter).
- **Class:** exactly `open` or `closed`, case-sensitive, after trim. No synonyms.
- **Uniqueness:** names are unique across both classes. A duplicate is `E112`.
- **Built-in names:** the 11 names above keep their built-in classes. Declaring `已修` as `open`, for example, is `E112`.
- **Mandatory anchors:** `未决 open`, `已修 closed`, `未分类 closed` must be present. Missing or reclassified anchors are `E112`.
- **Order:** declaration order is preserved. It determines `counts` summary order, `list --status` error order, and the order `sync --guide`/`adopt` serialize.
- **Optional built-ins:** `部分解决`, `观察`, `延后`, `决定不改`, `不是缺陷`, `范围外`, `撤回`, and `并入` may be omitted. If omitted, new writes cannot use them; old rows using them remain readable but get `W220`. Literal semantic behavior for `并入` and `已修` is described below.

Valid example with two custom statuses:

```markdown
<!-- issuemd:statuses:begin -->
| 状态 | 分类 |
|---|---|
| 未决 | open |
| 待上游 | open |
| 已修 | closed |
| 已废弃 | closed |
| 未分类 | closed |
<!-- issuemd:statuses:end -->
```

Invalid examples are reported, never partially applied:

- `| 待上游 | Open |` — class token is not `open`.
- `| 待上游 | open | extra |` — wrong column count.
- two `| 待上游 | ... |` rows — duplicate name.
- a block without `未分类` — missing mandatory anchor.
- a block with prose between marker and table — malformed content.

## Parsed model and data flow

The internal model is small and pure. Names are illustrative; the implementation plan may adjust exact field names.

```ts
export type StatusClass = "open" | "closed";
export type StatusEntry = { readonly name: string; readonly class: StatusClass };
export type StatusProblem = { readonly line: number; readonly message: string };

export type StatusDeclaration = {
  readonly state: "declared" | "default" | "malformed";
  /** Declared entries, or the complete built-in defaults for default/malformed. */
  readonly entries: readonly StatusEntry[];
  /** O(1) lookup built once from `entries`. */
  readonly classOf: ReadonlyMap<string, StatusClass>;
  /** Declared order; defaults for default/malformed. */
  readonly names: readonly string[];
  readonly open: readonly string[];
  readonly closed: readonly string[];
  readonly problems: readonly StatusProblem[];
};
```

`parseLedger` stores this as `statuses` on both its normal return and its `E120` early return. Reading the declaration is bounded by the `## 状态口径` section: the parser already has `lines`, `visible`, and `sections`, and it uses the existing `splitCells` for rows. It does not perform a second full-document pass.

Data flow:

1. **Parse.** Locate the unique section and visible marker pair; split rows; validate names, classes, anchors, duplicates, and columns. Return `declared`, `default`, or `malformed`.
2. **Check.** `checkStatusBlock` turns `problems` into `E112` diagnostics. `checkRows` uses `classOf` for `W220`/`E112`. No exact-byte comparison to `STATUS_LINES` remains.
3. **Read.** `list` uses `classOf` for `--status` validation and table selection. `counts` uses `names`/`open` for summary order; `byStatus` stays raw. `show`/`find` keep the raw status string.
4. **Write.** The command adapter passes the raw `--status` value (or `undefined`). The planner, which has `snap.source.ledger.statuses`, resolves the default and validates. `malformed` refuses status-dependent writes before planning.
5. **Adopt.** `adopt` reads the input's `statuses` from its existing parse. A valid declaration is carried to the output; unknown statuses map to the mandatory anchors; a `malformed` input declaration refuses conversion.
6. **Guide.** `sync --guide` serializes `snap.source.ledger.statuses.entries`. A `declared` block is preserved; a `default` state writes the built-in block; a `malformed` state refuses.

## Defaults, old ledgers, and malformed declarations

### Default parity

The default entries are exactly the current `STATUS_CLASSES`, in the current order. For a ledger whose block is the current canonical table:

- `check` remains 0 errors.
- `W220`/`E112` behavior is unchanged for typo and wrong-table cases.
- `counts`, `list`, and `show` output is byte-identical.
- `sync --guide` is a no-op.
- `adopt` of an already-canonical ledger still reports "already canonical" and changes no bytes.
- `TEMPLATE.md` is unchanged.

This parity is a hard acceptance criterion, not an approximation.

### Old files

- No `## 状态口径` section: `default`; reads and status-dependent writes use the built-in 11. `check` keeps its existing structural `E112` for a missing section. This is the automatic-continuation guarantee.
- Section present but no marker-like line: `default`; same behavior. `check` reports the missing marker pair. `sync --guide` keeps its existing refusal for a missing pair; `adopt` preserves the section text and emits the default block.
- Empty or partial block: `malformed` if marker-like lines exist; reads use defaults; `check` reports `E112`; status-dependent writes exit 3.

### Malformed declaration matrix

| Condition | State | `check` | `list`/`counts`/`show` | Status-dependent write |
| --- | --- | --- | --- | --- |
| No section | `default` | existing missing-section `E112` | defaults | uses defaults |
| Section, no markers | `default` | `E112` missing pair | defaults | uses defaults |
| Duplicate/misordered/unpaired markers | `malformed` | `E112` with line | defaults | exit 3 |
| Pair present, bad header/separator/columns | `malformed` | `E112` per problem | defaults | exit 3 |
| Bad class token | `malformed` | `E112` | defaults | exit 3 |
| Duplicate name | `malformed` | `E112` | defaults | exit 3 |
| Built-in reclassified | `malformed` | `E112` | defaults | exit 3 |
| Missing mandatory anchor | `malformed` | `E112` | defaults | exit 3 |
| Valid table | `declared` | no declaration error | declared vocabulary | declared vocabulary |

Reads never fail because the declaration is malformed: `list`, `counts`, and `show` still return rows using the default vocabulary. This preserves diagnosis. Writes that do not touch status (`rename`, `body`, `priority`, `criteria`, `split`, `prune`, `expunge`, `section`, `compact`, `archive`) still proceed, so the user can repair the ledger.

The refusal text should name the first problem and the remedy, for example:

```text
issuemd new: the 状态口径 declaration is invalid at L41: status 待上游 declares class 'Open' (expected open or closed); fix the table, or delete the block to restore the default vocabulary, then retry
```

## Command behavior

### `check`

- A valid declaration produces no declaration diagnostic.
- `malformed` produces one `E112` per problem, each with a line and a specific reason. Structural marker problems produce one `E112`.
- A row status not in `classOf` is `W220`, advisory status unchanged (`--strict` still fails on it, as today).
- A row whose declared class disagrees with its table is `E112`; the message uses the declared class.
- No new JSON keys. `check --json` keeps its current shape.
- `check -` (stdin) uses the same in-memory parser.
- Declaration/table checks stay behind the existing `E120` guard, exactly where `checkStatusBlock` runs today: a ledger missing core sections reports `E120` (and its other structural errors) without also claiming the declaration is malformed. The declaration still parses deterministically for reads and writes.

### `list`

- `--status` values are validated against `classOf`. A declared status selects by its class.
- An undeclared status that actually occurs in a table is still allowed, with the existing `W220` hint. This is how a typo'd row is found.
- An undeclared status that occurs nowhere is exit 2; the message lists the ledger's declared names in declared order, not the built-in list.
- Table selection is unchanged: a closed-only declared filter reads `已关闭`; a mixed open+closed filter needs `--all`; an open filter with `--closed` is exit 2.
- Undeclared statuses do not contribute a class to table selection, matching today.
- `--all`, `--json`, `--expand`, and `--with-body` shapes are unchanged.

### `counts`

- `byStatus` remains raw counts, including undeclared statuses.
- `summaryLine` order: declared open names that are present, in declared order, then any other status present in the open table (declared closed or undeclared) in first-seen order. Then `closed N`.
- The "other" bucket is required: `W220`/`E112` must not make the status breakdown appear smaller than the open total. Do not decide this bucket by membership in the built-in table.
- `byPriority`, `--json`, and `--markdown` are unchanged.

### `new`

- `--status` defaults to `未决` (mandatory).
- The target must be declared and `open`.
- Unknown target: exit 2, listing declared names.
- Declared `closed` target: exit 2 with the existing "create open, then close" hint, using the actual word.
- `malformed` vocabulary: exit 3 before planning.
- Priority handling and the rest of `new` are unchanged.

### `close`

- `--status` defaults to `已修` (mandatory).
- The target must be declared and `closed`.
- Unknown target: exit 2, listing declared closed names.
- Declared `open` target: exit 2 "not a closed status".
- `malformed`: exit 3 before planning.
- Criteria promotion, body backup, notes, and batch behavior are unchanged. Batch `--status` applies the same validation once.
- `close` on an already-closed row for a note keeps its current no-status path.

### `reopen`

- A closed row defaults to `未决` (mandatory); the target must be declared and `open`.
- Unknown target: exit 2, listing declared open names.
- Declared `closed` target: exit 2 "expects an open status".
- `malformed`: exit 3 whenever the command is asked to write a status. This covers every closed-row reopen and an already-open row with an explicit `--status`. An already-open row with no `--status` is the existing no-op (exit 0, nothing written); it stays a no-op so the user can run other repairs, but the missing vocabulary is still visible through `check`.
- Restoring a body, criteria labels, and archive behavior are unchanged. Reopen's literal `已修` label rule remains: `已修` is mandatory, so stable.

### `status`

- The target must be declared. Unknown: exit 2, listing declared names.
- The target's class must match the row's current table class. A class change still points to `close`/`reopen`; it is not a status-only write.
- Same-class changes work for open and closed rows.
- `malformed`: exit 3.
- Batch semantics are unchanged: any refusal refuses the whole write and writes nothing.

### `narrow`

- `--status` is optional. When present, it must be declared and `open`; unknown is exit 2, closed is exit 2.
- Without `--status`, the status is untouched and a `malformed` declaration does not block the criteria/note edit.
- With `--status`, a `malformed` declaration is exit 3.
- The rest of the narrow transaction is unchanged.

### `adopt`

- Read the input vocabulary from the input parse. A valid declaration (custom or default) is carried to the output block in declared order.
- A `default` input (no section or no markers) writes the default block. Existing surrounding text in `## 状态口径` is preserved as today.
- A `malformed` input declaration refuses conversion (exit 3, no write) with the first problem. The user fixes the declaration, or deletes the block to reset to defaults, then reruns. This avoids silently dropping a custom vocabulary or writing a default word the author did not declare.
- Status recognition (`STATUS_WORDS`, `statusFromHeading`, decorated-cell stripping) uses the input vocabulary.
- Unknown open rows map to `未决`; unknown closed rows map to `未分类`; both are mandatory anchors and both write a decision with `原状态：X`, as today.
- Built-in names keep their built-in class in the output. A declared custom status keeps its class.
- The conservation guard and id checks are unchanged. A valid custom block counts as regenerated controlled text, so normalization of its formatting is allowed; content changes are not silent.
- Running `adopt` on its own output remains "already canonical" when the output passes `check` with no `W220`.

### `sync --guide`

- `declared`: rewrite the block with `statusBlockLines(entries)`, preserving entries and order. A valid but unformatted custom block is normalized; a second run is a no-op.
- `default`: write the built-in block, preserving the existing recovery behavior for an old/empty ledger.
- `malformed`: refuse (exit 3, no write) with the first problem and the remedy. Do not rewrite the declaration to defaults; that would drop the author's intent.
- Missing/duplicated/misordered markers keep the existing refusal path.
- The `## 怎么用` block is unchanged. Its `改状态` row remains generic.
- No partial write: the plan is built in memory; if the status block refuses, the guide block is not committed either.

### Other verbs

`priority`, `rename`, `body`, `criteria`, `split`, `prune`, `expunge`, `section`, `compact`, `archive`, and `unlock` do not take a user status. They continue to read raw status strings where semantics require it:

- `并入` in `mergeTargetOf`, `criteria-source`, and `expunge` keys on the literal name. If the declaration omits `并入`, no new row can use it, but old rows keep their merge protection and `W220`.
- `已修` in `reopen-workflow` keys on the literal name. It is a mandatory anchor, so the label behavior is stable.
- `status` rows in foreign/cited tables use the neutral-wrapper stripping (`**未决**`, `✅ 已修`) and then `classOf`, exactly as `isStatusWord` does today.

## Validation and exit codes

- Unknown status on a write: **exit 2**, message lists the ledger's declared names.
- Wrong class for the verb (`new` closed, `close` open, `reopen`/`narrow` closed, `status` across tables): **exit 2** with the existing close/reopen hint.
- Malformed declaration on a status-dependent write: **exit 3**, no write, first problem and remedy.
- Malformed declaration on `adopt`/`sync --guide`: **exit 3**, no write.
- `check` declaration/class problems: **exit 3** (`E112`); `W220` keeps its current advisory/strict behavior.
- Reads (`list`, `counts`, `show`) never exit because the declaration is malformed; they use defaults and report diagnostics as today.

The error-order change is explicit: because the vocabulary lives in the ledger, a status validation now happens after the ledger is opened. On a valid ledger the message and exit code are unchanged. On a missing or unusable ledger, the "cannot open/not a ledger" error wins over "unknown status". This is the same order every other ledger-dependent check already uses.

## Onboarding and migration

### Add a status

1. Append one row to `## 状态口径`, for example `| 待上游 | open |` or `| 已废弃 | closed |`.
2. Run `issuemd check FILE`. A valid table adds the status with no new diagnostics; existing rows are unaffected.
3. Use it: `issuemd new FILE --title "…" --status 待上游`, `issuemd status FILE ID 待上游`, or `issuemd close FILE ID --status 已废弃 --criteria "…"`.
4. Optional normalization: `issuemd sync FILE --guide` rewrites the block from the parsed declaration and preserves entries/order.

This is one row of manual overhead, no new command, no config file.

### Remove or rename a status

- Remove a row only after no row uses the word. Otherwise `check` reports `W220` and writes reject it.
- To rename, add the new name, move rows with `issuemd status` (same class) or `close`/`reopen` (class change), then remove the old row. There is no bulk status rename in this slice.
- The three anchors cannot be removed or reclassified. Callers who want a different default must pass `--status` explicitly. Changing the default status is a separate design question because it would add a second declaration beyond the name/class table.

### `adopt` of an old ledger

- A ledger with a valid `## 状态口径` block carries that vocabulary, custom rows included.
- A ledger without a declaration gets the default block.
- A ledger with a malformed declaration refuses; fix the block or delete it, then rerun.
- Unknown statuses still become `未决`/`未分类` with decisions. Because those anchors are mandatory, adopt never invents `已修` for an unknown closed row.

### Documentation follow-up, not in this draft

The implementation plan must update, in the same change:

- `docs/spec.md` §5 and invariants I10/I11/I13; §6 for `E112`/`W220` wording; §7.7 for `sync --guide`.
- `skills/issuemd/references/check-codes.md`, `format-and-adopt.md`, `reading.md`, and `writing.md` where they say the vocabulary is fixed or is restored from `TEMPLATE.md`.
- `--help` wording: keep the built-in list for a file-less help screen, and note that a ledger may declare more statuses in `## 状态口径`.
- `README.md` only if it states the vocabulary is fixed.

This draft does not edit those files. No public JSON or TypeScript API shape changes, so `api/issuemd.d.ts.snap` should not move.

## Invariants

1. **One declaration site.** Status vocabulary lives only in `## 状态口径`. The parsed model is in memory only.
2. **Default parity.** A canonical default ledger produces byte-identical read/write/check/guide/adopt output before and after this change.
3. **All-or-nothing.** A malformed block never contributes any entry; the fallback is the complete built-in table.
4. **Deterministic state.** The same source always yields the same `state` and entries.
5. **Fail closed for attempted declarations.** A `malformed` declaration blocks only status-dependent writes, not unrelated repairs.
6. **Old ledgers continue.** No section or no markers means defaults, not a refusal.
7. **Exact names.** No case/width/markup normalization in declarations. Neutral-wrapper stripping remains only for recognizing status cells in rows/foreign tables.
8. **Linear cost.** Lookup is a `Map`; the vocabulary parse is bounded by the status section; no extra full parse or per-row linear scan.
9. **No new public surface.** No new JSON keys, no new exports, no config file, no new diagnostic code in this slice.

## Tests

### Unit parser

Add `tests/check/status-vocabulary.test.ts` for the pure parser/serializer:

- Default block parses to the exact 11 entries in order; serialization round-trips byte for byte.
- Custom rows with spaces, punctuation, and non-ASCII names round-trip; `classOf` is exact.
- Reordered rows are valid and preserve declared order.
- Alignment/padding variations and leading/trailing blank lines are valid.
- Duplicate name, empty name/class, bad class token, wrong column count, bad header, prose inside the block, duplicate/misordered/unpaired markers, duplicate sections, missing anchors, and reclassified built-ins all produce `malformed` with a line and reason.
- CRLF and BOM input; hidden (fenced/commented) markers are not declarations.
- Default and malformed states expose the complete default entries; no partial entries.
- `statusBlockLines(entries)` matches the canonical bytes for the default entries.

### CLI contracts

Extend the existing suites (and add `tests/write/status-vocabulary-write.test.ts` if the write file grows past its ceiling):

- `check`: custom declared status is green; undeclared `W220`; wrong table `E112`; malformed `E112` per problem; `--json` shape unchanged.
- `list`: custom open/closed filters, table selection, mixed/`--all`, undeclared-but-present hint, unknown exit 2 with the ledger's names, `--all`/`--json` shapes.
- `counts`: declared order, undeclared bucket, open total, `--json`/`--markdown`.
- `new`/`close`/`reopen`/`status`/`narrow`: custom success paths; wrong-class exit 2; unknown exit 2; malformed exit 3 and zero write; batch refusal writes nothing.
- `adopt`: valid custom block carried; custom rows recognized; unknown rows map to anchors with decisions; absent block -> defaults; malformed block refuses with no write; idempotence on its own output.
- `sync --guide`: default no-op; valid custom normalization and second-run no-op; malformed refusal with zero write; missing pair keeps the existing refusal.
- File effects: every refusal leaves the ledger byte-identical (read and compare before/after).
- No test writes outside `tests/kit.ts` temp directories.

### Golden and CI

- Replay the existing golden corpus. For a default ledger, `check`, `counts`, `list`, `sync --guide`, and `adopt` cases must be byte-identical; any diff is a regression.
- Add golden cases for a valid custom declaration, a malformed declaration, custom `new`/`close`/`status`, `adopt` carrying a custom block, and `sync --guide` preserving it.
- Any changed expected output (for example a more specific `E112` message) must be re-recorded with the new build and documented case by case in `docs/superpowers/specs/2026-12-13-status-vocabulary-golden-migration.json`: old oracle, new output, exit code, and file effects. Do not hand-edit golden blobs.
- CI: `npm run typecheck`, `TZ=UTC npm test`, `npm run golden`, and the Windows policy subset on native Windows. Status parsing is platform-neutral, but add a Windows CRLF custom-vocabulary round-trip and a `--status` CLI round-trip.
- No network. Use isolated fixtures only.

### Performance

- Extend `tests/tools/scale.test.ts` or `tests/check/check-speed.test.ts` with a 10k-issue ledger declaring, say, 64 statuses. Assert parse < 2 s and check < 4 s, the existing generous ceilings, to catch accidental quadratic behavior rather than to benchmark.
- Assert the vocabulary is read once per parse (and `check`/`list`/`counts` still parse once); a projection counter or a spy is enough.
- `classOf` is a `Map`; no `entries.find` per row. `summaryLine` uses a name-to-order map, not repeated `indexOf`.
- The status block is small; do not scan the whole document again to find it.

### Real ledgers

No test writes to a real ledger. If a manual probe is useful, it is read-only, records SHA-256 before and after, and reports the result. The acceptance evidence comes from fixtures and the golden corpus.

## Files to create and modify (implementation blueprint)

| File | Change | Priority |
| --- | --- | --- |
| `src/statuses.ts` | Add `StatusClass`/`StatusEntry`/`StatusProblem`/`StatusDeclaration`, default entries, `validateStatusRows` (takes pre-split cells), `statusBlockLines(entries)`, and `classOf` construction. Keep it a leaf: no import from `ledger.ts`. | 1 |
| `src/ledger.ts` | Locate the section/markers and build `statuses`; attach it to both returns. Use `statuses.classOf` for `isStatusWord`/foreign-table reservation. Keep literal `并入` semantics. | 1 |
| `src/ledger-check.ts` | Replace `STATUS_LINES`/exact comparison with `problems` -> `E112`; use `classOf` in `checkRows`; keep the default re-export for help/docs only. | 1 |
| `src/ledger-read.ts` | `summaryLine(counts, openByStatus, statuses)` takes the parsed declaration for open-name order; keep the undeclared/other bucket. Both call sites (`check`, `counts`) have the parsed ledger. | 2 |
| `src/cli-shared.ts` | `statusCategory(vocabulary, status)`; remove the runtime import of the built-in table. | 2 |
| `src/commands/issue-edit.ts` | Pass raw `--status`; remove global default/validation for `new`/`reopen`/`status`. | 2 |
| `src/commands/close.ts`, `src/close-workflow.ts` | Resolve/validate `已修` and declared closed statuses from the parse; add the malformed refusal. | 2 |
| `src/write/planners/issue.ts` | `planNew`/`planReopen`/`planCell` resolve defaults, validate classes, and refuse `malformed`. | 2 |
| `src/write/planners/criteria.ts` | `narrow --status` validation from the parse; allow no-status edits on `malformed`. | 2 |
| `src/commands/read.ts` | `list` uses `ledger.statuses.classOf` and the ledger's names; `check`/`counts` pass `ledger.statuses` to `summaryLine`; no global import. | 2 |
| `src/ledger-edit.ts` | Use `statusBlockLines(entries)` from `statuses.ts`; remove the global default. | 2 |
| `src/write/planners/sync.ts` | Serialize `snap.source.ledger.statuses.entries`; refuse `malformed`; keep default writing for `default`. | 2 |
| `src/adopt.ts` | Use the input parse vocabulary for recognition/classes; carry valid declarations; refuse malformed; map unknowns to mandatory anchors. | 3 |
| `src/cli-help.ts` | Keep the default list; add the "a ledger may declare more" note. | 3 |
| `tests/check/status-vocabulary.test.ts` | New pure parser/serializer suite. | 1 |
| Existing test files | Add CLI/contract cases as listed above. | 2 |
| `docs/superpowers/specs/2026-12-13-status-vocabulary-golden-migration.json` | Golden migration evidence, created with the implementation. | 3 |

`src/statuses.ts` must not import `ledger.ts`; `ledger.ts` imports it. The validator accepts `{ cells: readonly string[]; line: number }[]`, so the cell splitter stays in `ledger.ts` and the module graph stays acyclic. `src/ledger-edit.ts` already imports `ledger.ts` and can import the serializer from `statuses.ts` without a cycle.

## Build sequence

1. Add the pure types, default entries, validator, serializer, and unit tests. Prove default parity and every malformed case before wiring commands.
2. Attach `statuses` to `parseLedger` (both returns) and switch `ledger-check`/`ledger-read`/`cli-shared` to the parsed model. Keep default-ledger golden cases unchanged.
3. Move write defaults and validation into the planners; remove the command-layer global checks. Add the `malformed` refusal and zero-write tests. Cover `new`, `close`, `reopen`, `status`, `narrow`.
4. Switch `sync --guide` and `adopt` to the parsed/input vocabulary; add custom, absent, and malformed cases.
5. Update `list`/`counts` ordering and messages; add custom/undeclared cases.
6. Record golden changes with per-case evidence; run typecheck, full tests, golden verify, Windows subset, and the scale test.
7. Update the documentation listed above in the implementation change (not in this draft).

## Out of scope

- Implementing any production code, plan, or commit in this round.
- Changing `TEMPLATE.md`; it keeps the default vocabulary.
- A new command or config file for status management.
- Removing or reclassifying `未决`, `已修`, or `未分类`; changing the default close/new status.
- Bulk status rename, status descriptions, colors, or a third class.
- Custom synonyms for `并入` merge semantics or for the `已修` reopen label.
- Auto-migration of undeclared row statuses.
- New diagnostic codes, `check --json` vocabulary fields, or public API types.
- Editing the reference docs or README in this draft.
- Writing to any real ledger.

## Questions for independent review

1. Is reusing `E112` for declaration grammar acceptable, or is a distinct `E114` worth the reference/test churn?
2. Are the three mandatory anchors the right boundary for this slice, versus fully arbitrary vocabularies with first-open/closed defaults and a more complex adopt fallback?
3. Is one-row hand editing plus `sync --guide` enough onboarding, or should a `sync --statuses --add` form be added?
4. Should `sync --guide` refuse a malformed declaration (recommended), or repair it to defaults?
5. Should `adopt` refuse a present-but-invalid declaration (recommended), or preserve its text and write defaults?
6. Should a `malformed` declaration block only status-dependent writes (recommended), or every write?
