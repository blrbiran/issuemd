# Navigation: one anchor per command and per exact diagnostic code

Part of the issuemd skill. Read [SKILL.md](../SKILL.md) first; it holds the rules this file assumes. Open a row's target only when that command or code is the task; each anchor is one short hop, and the target section holds the long-form rule once.

Anchors are `<a id="…"></a>` lines directly above the rule they introduce. `src/skill-navigation.test.ts` keeps this table and those anchors in step with `COMMANDS` and the E/W codes the build can emit.

## Commands

Every entry in `COMMANDS` has one row. The example is the shortest real invocation; previews and applies use the exact `next:` command, never a hand-made snapshot.

| Command | Anchor | Read for |
|---|---|---|
| `check` | [check-codes.md#check](check-codes.md#check) | exit codes, `--strict`, diagnostic codes |
| `list` | [reading.md#list](reading.md#list) | the open/closed tables, filters, `--json` fields |
| `show` | [reading.md#show](reading.md#show) | one issue, labels, `--body-only`, archive reads |
| `counts` | [reading.md#counts](reading.md#counts) | per-status counts (computed, never stored) |
| `find` | [reading.md#find](reading.md#find) | search scope, `--positions`, archive frames |
| `limits` | [writing.md#limits](writing.md#limits) | per-ledger W201 thresholds |
| `read` | [compaction.md#read](compaction.md#read) | a section verbatim, archive content, exact retired-section read |
| `new` | [new-and-close.md#new](new-and-close.md#new) | file an issue; the body starts under the heading |
| `close` | [new-and-close.md#close](new-and-close.md#close) | promote criteria, back up the body |
| `reopen` | [writing.md#reopen](writing.md#reopen) | restore a kept or backed-up body |
| `status` | [writing.md#status](writing.md#status) | open→open or closed→closed only |
| `rename` | [writing.md#rename](writing.md#rename) | table, body title and archive heading together |
| `body` | [writing.md#body](writing.md#body) | replace, append, move evidence, manifests |
| `criteria` | [writing.md#criteria](writing.md#criteria) | edit one open issue's criteria |
| `narrow` | [writing.md#narrow](writing.md#narrow) | criteria + status + review note in one write |
| `priority` | [writing.md#priority](writing.md#priority) | `P0`–`P3` or `""` |
| `split` | [writing.md#split](writing.md#split) | one row per id; bodies are not invented |
| `prune` | [compaction.md#prune](compaction.md#prune) | remove one kept body, or move it to the archive |
| `expunge` | [writing.md#expunge](writing.md#expunge) | verified self-contained export and reviewed route relocation |
| `relate` | [reading.md#explicit-dependencies](reading.md#explicit-dependencies) | add/remove an explicit exact-ID dependency |
| `sync` | [check-codes.md#sync](check-codes.md#sync) | mechanical drift repairs, `--confirm` |
| `section` | [compaction.md#section](compaction.md#section) | drop or move one H2/H3 section, retire or restore an appendix H3 layout |
| `compact` | [compaction.md#compact](compaction.md#compact) | one reviewed plan for every move |
| `archive` | [compaction.md#archive](compaction.md#archive) | adopt the source archive for a copied or renamed ledger |
| `adopt` | [format-and-adopt.md#adopt](format-and-adopt.md#adopt) | convert an old ledger with a report |
| `unlock` | [concurrency.md#unlock](concurrency.md#unlock) | remove a provably stale lock |

## Diagnostic codes

Every `E`/`W` code the build can emit has one row. The target is the section that states the rule once; codes with a short entry point at that entry.

| Code | Meaning | Anchor |
|---|---|---|
| `E101` | body with no index row | [check-codes.md#e101](check-codes.md#e101) |
| `E102` | index id with no body | [format-and-adopt.md#e102](format-and-adopt.md#e102) |
| `E103` | duplicate id in one table | [check-codes.md#e103](check-codes.md#e103) |
| `E104` | id in both tables | [check-codes.md#e104](check-codes.md#e104) |
| `E105` | body ids not unique/increasing | [check-codes.md#e105](check-codes.md#e105) |
| `E106` | body title differs from summary | [writing.md#e106](writing.md#e106) |
| `E107` | status line in a body | [format-and-adopt.md#e107](format-and-adopt.md#e107) |
| `E108` | too many cells / unescaped pipe | [format-and-adopt.md#e108](format-and-adopt.md#e108) |
| `E109` | invalid id or count range | [check-codes.md#e109](check-codes.md#e109) |
| `E110` | heading inside a body | [format-and-adopt.md#e110](format-and-adopt.md#e110) |
| `E111` | closed issue still has a body | [format-and-adopt.md#e111](format-and-adopt.md#e111) |
| `E112` | status block or table placement | [check-codes.md#e112](check-codes.md#e112) |
| `E120` | missing core section | [format-and-adopt.md#e120](format-and-adopt.md#e120) |
| `E121` | count in a heading | [format-and-adopt.md#e121](format-and-adopt.md#e121) |
| `E122` | table without a separator | [format-and-adopt.md#e122](format-and-adopt.md#e122) |
| `E123` | issue heading outside 正文 | [check-codes.md#e123](check-codes.md#e123) |
| `E124` | issue row under a retired heading | [format-and-adopt.md#e124](format-and-adopt.md#e124) |
| `E130` | ledger changed after read | [concurrency.md#e130](concurrency.md#e130) |
| `E131` | malformed criteria items record | [check-codes.md#e131](check-codes.md#e131) |
| `E132` | preview token/file/input mismatch | [concurrency.md#e132](concurrency.md#e132) |
| `E133` | malformed expunged/skipped marker | [check-codes.md#e133](check-codes.md#e133) |
| `E134` | damaged v2 export record in the ledger | [check-codes.md#e134](check-codes.md#e134) |
| `E135` | invalid explicit dependency or cycle | [check-codes.md#e135](check-codes.md#e135) |
| `W201` | body exceeds size limits | [check-codes.md#w201](check-codes.md#w201) |
| `W202` | short hash pinned in prose | [check-codes.md#w202](check-codes.md#w202) |
| `W203` | guide points at a missing heading | [check-codes.md#w203](check-codes.md#w203) |
| `W205` | pipe escaped in a write | [check-codes.md#w205](check-codes.md#w205) |
| `W206` | repeated criteria label | [check-codes.md#w275](check-codes.md#w275) |
| `W210` | merge target missing | [writing.md#w210](writing.md#w210) |
| `W211` | id at or below the high-water mark | [format-and-adopt.md#w211](format-and-adopt.md#w211) |
| `W212` | duplicate summary | [check-codes.md#w212](check-codes.md#w212) |
| `W220` | undeclared status | [check-codes.md#w212](check-codes.md#w212) |
| `W221` | undeclared priority | [check-codes.md#w212](check-codes.md#w212) |
| `W225` | issue-shaped table outside the tables | [format-and-adopt.md#w225](format-and-adopt.md#w225) |
| `W240` | commit not found | [check-codes.md#w263](check-codes.md#w263) |
| `W250` | kept-body archive in 附录 | [check-codes.md#w250](check-codes.md#w250) |
| `W251` | archive heading differs from the row | [check-codes.md#w250](check-codes.md#w250) |
| `W252` | archive kept for an open issue | [check-codes.md#w250](check-codes.md#w250) |
| `W253` | duplicate copy of a body | [check-codes.md#w250](check-codes.md#w250) |
| `W260` | progress text in a summary | [check-codes.md#w260](check-codes.md#w260) |
| `W261` | open issue without criteria | [check-codes.md#w212](check-codes.md#w212) |
| `W262` | comment left open | [check-codes.md#w262](check-codes.md#w262) |
| `W263` | commit check skipped (no repo) | [check-codes.md#w263](check-codes.md#w263) |
| `W264` | criteria supplement alias | [check-codes.md#w264](check-codes.md#w264) |
| `W265` | high-water marker inconsistent | [check-codes.md#w265](check-codes.md#w265) |
| `W266` | duplicate `## 附录` | [check-codes.md#w266](check-codes.md#w266) |
| `W267` | bad `issuemd:limits` marker | [check-codes.md#w267](check-codes.md#w267) |
| `W268` | ambiguous criteria boundary | [check-codes.md#w268](check-codes.md#w268) |
| `W269` | malformed archive framing | [check-codes.md#w269](check-codes.md#w269) |
| `W270` | unclosed fence | [check-codes.md#w270](check-codes.md#w270) |
| `W271` | prose cites a missing id | [check-codes.md#w271](check-codes.md#w271) |
| `W272` | substantial kept-body volume | [check-codes.md#w272](check-codes.md#w272) |
| `W273` | malformed close-note history | [check-codes.md#w273](check-codes.md#w273) |
| `W274` | closed criteria items record | [check-codes.md#w274](check-codes.md#w274) |
| `W275` | duplicate ordinary label | [check-codes.md#w275](check-codes.md#w275) |
| `W276` | write-time criteria removal | [check-codes.md#w276](check-codes.md#w276) |
| `W277` | archive file problem | [check-codes.md#w277](check-codes.md#w277) |
| `W278` | appendix pointer problem | [check-codes.md#w278](check-codes.md#w278) |
| `W279` | unclaimed archive frame | [check-codes.md#w279](check-codes.md#w279) |
| `W280` | write-time block removal | [check-codes.md#w280](check-codes.md#w280) |
| `W281` | criteria list continues elsewhere | [check-codes.md#w281](check-codes.md#w281) |
| `W282` | ids missing from the tables | [check-codes.md#w282](check-codes.md#w282) |
| `W283` | close-note key gap | [check-codes.md#w283](check-codes.md#w283) |
| `W284` | stray text in 附录 | [check-codes.md#w284](check-codes.md#w284) |
| `W285` | `关闭时判据` differs from criteria | [check-codes.md#w285](check-codes.md#w285) |
| `W286` | blank run in 附录 | [check-codes.md#w286](check-codes.md#w286) |
| `W287` | expunge target missing | [check-codes.md#w287](check-codes.md#w287) |
| `W288` | unclaimed frame, text still present | [check-codes.md#w288](check-codes.md#w288) |
| `W289` | evidence anchor never referenced | [check-codes.md#w289](check-codes.md#w289) |
| `W290` | list omitted from criteria | [check-codes.md#w290](check-codes.md#w290) |
| `W291` | v2 export file missing, damaged or unchecked | [check-codes.md#w291](check-codes.md#w291) |
| `W292` | raw HTML hides a structural heading | [check-codes.md#w292](check-codes.md#w292) |
| `W293` | Format words spelled in the other language | [check-codes.md#w293](check-codes.md#w293) |