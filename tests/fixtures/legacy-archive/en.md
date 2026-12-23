# Legacy Issue Ledger

> One ledger, one body per issue. Status lives only in the tables below; bodies never state it. Ids are never reused.
> Read with `issuemd list <file>` / `issuemd show <file> <id>` / `issuemd check <file>`
<!-- issuemd:high-water: 113 -->
<!-- issuemd:skipped: 1-100 -->

## How to use

<!-- issuemd:guide:begin -->
| Task | Command |
|---|---|
| List open issues | `issuemd list FILE` |
| Read one | `issuemd show FILE ID` |
| Add | `issuemd new FILE --title "…" --criteria "…"` |
| Close | `issuemd close FILE ID` |
| Change status | `issuemd status FILE ID STATUS` |
| Rename | `issuemd rename FILE ID "New title"` |
| Check | `issuemd check FILE` |
<!-- issuemd:guide:end -->

## Statuses

<!-- issuemd:statuses:begin english -->
| Status | Class |
|---|---|
| Open | open |
| Partially Resolved | open |
| Watching | open |
| Fixed | closed |
| Deferred | closed |
| Won't Fix | closed |
| Not a Bug | closed |
| Out of Scope | closed |
| Withdrawn | closed |
| Merged | closed |
| Unclassified | closed |
<!-- issuemd:statuses:end -->

## Index

| # | Status | P | Summary |
|---|---|---|---|
| 113 | Open | P2 | Case 13 |

## Closed

| # | Status | P | Summary | Criteria |
|---|---|---|---|---|
| 101 | Fixed | P2 | Case 1 | 3 criteria (full text in archive) |
| 102 | Fixed | P2 | Case 2 |  (full text in archive) |
| 103 | Fixed | P2 | Case 3 | short text (full text in archive) |
| 104 | Fixed | P2 | Case 4 | explicit alpha；explicit beta |
| 105 | Fixed | P2 | Case 5 | alpha 5；beta 5；still beta；gamma 5 |
| 106 | Fixed | P2 | Case 6 | rewritten six |
| 107 | Fixed | P2 | Case 7 | 1. see `x；2. y`；2. zed |
| 108 | Fixed | P2 | Case 8 | alpha 8；beta 8；still beta；gamma 8 <!-- issuemd:archived kind=record key=108 sha256=d8be19237692c262 --> |
| 109 | Fixed | P2 | Case 9 | replaced nine |
| 110 | Fixed | P2 | Case 10 | 3 criteria (full text in archive) |
| 111 | Fixed | P2 | Case 11 |  |
| 112 | Merged | P2 | Case 12 | Merged into #101 |

## Details

### Issue 113: Case 13

**Observed**: case 13

**Acceptance criteria**

- alpha 13
- beta 13；still beta
- gamma 13

## Appendix

<!-- issuemd:archived kind=body key=101 sha256=7ce7cb0b0c80c91d -->
<!-- issuemd:archived kind=body key=102 sha256=828e0fbbbf741308 -->
<!-- issuemd:archived kind=body key=103 sha256=f5215fcb19e11fe0 -->
<!-- issuemd:archived kind=body key=104 sha256=e3db5720e1132c39 -->
<!-- issuemd:archived kind=body key=105 sha256=43e8f56947f48c65 -->
<!-- issuemd:archived kind=body key=106 sha256=77c14530248f4dc9 -->
<!-- issuemd:archived kind=body key=107 sha256=e74ff480c4db6268 -->
<!-- issuemd:archived kind=body key=109 sha256=cf6ebf3b6a46df40 -->
<!-- issuemd:archived kind=body key=110 sha256=b4a3bc895daa799b -->
<!-- issuemd:archived kind=body key=111 sha256=0331d4f08a6789a9 -->
<!-- issuemd:archived kind=body key=112 sha256=960207f23ae6072f -->
<!-- issuemd:archived kind=criteria key=101 sha256=110965f20f85bb7d -->
<!-- issuemd:archived kind=criteria key=102 sha256=471a4aff0247c576 -->
<!-- issuemd:archived kind=criteria key=103 sha256=5c81d944c41ebcf7 -->
<!-- issuemd:archived kind=criteria key=110 sha256=3cdf539de718324d -->

### Close review #112 (2026-12-23)
<!-- issuemd:close-note:v1 key=112.1 lines=1 -->
~~~
closing note 12
~~~
<!-- issuemd:close-note:end -->

### Closing criteria record #111 (2026-12-23)
<!-- issuemd:criteria-items:v1 id=111 cell=011e769ebf8925c0 lines=3 -->
~~~
alpha 11
beta 11；still beta
gamma 11
~~~
<!-- issuemd:criteria-items:end -->
### Close review #111 (2026-12-23)
<!-- issuemd:close-note:v1 key=111.1 lines=1 -->
~~~
closing note 11
~~~
<!-- issuemd:close-note:end -->

### Close review #110 (2026-12-23)
<!-- issuemd:close-note:v1 key=110.1 lines=1 -->
~~~
closing note 10
~~~
<!-- issuemd:close-note:end -->

### Close review #109 (2026-12-23)
<!-- issuemd:close-note:v1 key=109.1 lines=1 -->
~~~
closing note 9
~~~
<!-- issuemd:close-note:end -->


### Close review #107 (2026-12-23)
<!-- issuemd:close-note:v1 key=107.1 lines=1 -->
~~~
closing note 7
~~~
<!-- issuemd:close-note:end -->

### Closing criteria record #106 (2026-12-23)
<!-- issuemd:criteria-items:v1 id=106 cell=b6943d3b11179831 lines=3 -->
~~~
alpha 6
beta 6；still beta
gamma 6
~~~
<!-- issuemd:criteria-items:end -->
### Close review #106 (2026-12-23)
<!-- issuemd:close-note:v1 key=106.1 lines=1 -->
~~~
closing note 6
~~~
<!-- issuemd:close-note:end -->

### Closing criteria record #105 (2026-12-23)
<!-- issuemd:criteria-items:v1 id=105 cell=fa8052b21bfe9b58 lines=3 -->
~~~
alpha 5
beta 5；still beta
gamma 5
~~~
<!-- issuemd:criteria-items:end -->
**Archive pointer**: 1 close review(s) moved to the archive file (verbatim; read with issuemd show FILE 105)
<!-- issuemd:archived kind=close-note key=105.1 sha256=2bf2a8a0dc020d83 -->

### Close review #105 (2026-12-23)
<!-- issuemd:close-note:v1 key=105.2 lines=1 -->
~~~
second note
~~~
<!-- issuemd:close-note:end -->

### Close review #104 (2026-12-23)
<!-- issuemd:close-note:v1 key=104.1 lines=1 -->
~~~
closing note 4
~~~
<!-- issuemd:close-note:end -->

### Closing criteria record #104 (2026-12-23)
<!-- issuemd:criteria-items:v2 id=104 cell=5de354cf4473226b lines=1 -->
~~~
explicit alpha；explicit beta
~~~
<!-- issuemd:criteria-items:end -->

### Close review #103 (2026-12-23)
<!-- issuemd:close-note:v1 key=103.1 lines=1 -->
~~~
closing note 3
~~~
<!-- issuemd:close-note:end -->

### Close review #102 (2026-12-23)
<!-- issuemd:close-note:v1 key=102.1 lines=1 -->
~~~
closing note 2
~~~
<!-- issuemd:close-note:end -->

### Close review #101 (2026-12-23)
<!-- issuemd:close-note:v1 key=101.1 lines=1 -->
~~~
closing note 1
~~~
<!-- issuemd:close-note:end -->

### Closing criteria record #107 (2026-12-01)
<!-- issuemd:criteria-items:v1 id=107 cell=d3c60b886bf7d527 lines=3 -->
~~~
see `x
y`
zed
~~~
<!-- issuemd:criteria-items:end -->

### Closing criteria record #108 (2026-12-01)
<!-- issuemd:criteria-items:v1 id=108 cell=cf65fee7dae1460a lines=2 -->
~~~
old eight a
old eight b
~~~
<!-- issuemd:criteria-items:end -->

### Closing criteria record #109 (2026-12-01)
<!-- issuemd:criteria-items:v1 id=109 cell=0c33850f3c14acf1 lines=3 -->
~~~
alpha 9
beta 9；still beta
gamma 9
~~~
<!-- issuemd:criteria-items:end -->

### Closing criteria record #110 (2026-12-01)
<!-- issuemd:criteria-items:v1 id=110 cell=4c3cf0bc46b37215 lines=2 -->
~~~
old ten a
old ten b
~~~
<!-- issuemd:criteria-items:end -->

### Closing criteria record #112 (2026-12-01)
<!-- issuemd:criteria-items:v1 id=112 cell=079756fbd69e90ca lines=2 -->
~~~
old twelve a
old twelve b
~~~
<!-- issuemd:criteria-items:end -->
