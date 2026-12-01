# 第三十七轮 C：台账精简——把历史搬进归档文件

日期：2026-12-02
状态：设计第一版（待独立审阅）
依据：dogfood #158（精简没有机械出口）、#159（整节搬出）、#214 判据 4（附录 H3 外移）；测试者第五十五、五十九、六十三轮在 cafe/orca 台账上的手工精简记录；owner 在第三十七轮会话中的裁定（见 §1）。
上位设计：`2026-12-01-round36-archive-file-design.md`（§17 优先），本设计在它的帧库、写入协议、故障矩阵上扩展，不重新定义它们。
相关 ADR：ADR-0006（归档文件是台账的附属件）。

## 0. 一句话

台账里三类历史内容可以由工具搬进同目录的 `<stem>.archive.md`，原位留一行人能读的指针加一行机器标记：开放项正文里被取代的旧轮次块、整节（H2，或 `## 附录` 下的 H3）、已关闭项过长的判据单元格。搬走的内容仍能被 `show`、`read`、`find` 读到，也能原样搬回。`issuemd compact` 把三者组合成一次预览、一次提交。

## 1. 已定的事（owner 第三十七轮会话）

- **目标文件**：只有一个，`<stem>.archive.md`（选甲）。不支持用户自选目标路径。测试者既有的 `evidence-*.md` 不迁移、不识别。
- **开放项选块**：以「只留最新 N 块」为主（B），按标签点名为兜底（A）。判断「能不能搬」要看内容：预览必须给出足够的内容让人或 agent 判断，并能用 `--keep` 排除个别块。
- **已关闭项判据**：支持外移（选甲）。原单元格逐字进归档，单元格换成短文本。短文本可由用户给，也可 `--summary auto`（主会话代定）。
- **实现方式**：方案一——一个通用外移原语，挂在 `body` / `section` / `close` 三个入口；再加一层 `compact` 组合三者，一次提交（owner 追加）。

## 2. 非目标与反目标

- 不做通用多文件能力；不做「从归档文件删帧」；不做自动定时精简。
- 不改判据语义：外移后 `criteriaItems`、`reopen` 的结果必须和外移前相同。
- **反目标**：搬走后 `check` 静默变绿但内容丢了；搬走的内容读不回来（#127 的「只写抽屉」）；一次精简把台账留在半完成状态且无法续做。

## 3. 帧种类（扩展第三十六轮 §2）

帧格式、围栏、sha、去重、编码规则全部沿用。新增三种 `kind`，`key` 规则如下：

| kind | key | 载荷 | 帧标题 |
|---|---|---|---|
| `body`（已有） | issue id | 关闭时的正文 | `### #191 关闭正文（issuemd 外置，勿手改）` |
| `evidence` | issue id | 被搬走的一个或多个块，逐字，块间原有空行保留 | `### #120 外移的正文块（issuemd 外置，勿手改）` |
| `section` | `s-` + 标题文本 sha256 前 12 位 | 节的内容行（**不含**标题行），逐字 | `### 外移的小节「复核记录」（issuemd 外置，勿手改）` |
| `criteria` | issue id | 关闭表里该行判据单元格的原始字节（转义后的形态），若有 criteria-items 记录帧则另起一段附上（见 §6.3） | `### #191 外移的判据（issuemd 外置，勿手改）` |

- 帧头注释新增可选字段 `labels=<n>`（evidence，块数）与 `title=<转义后的标题>`（section）。这两个字段只给人看、不参与身份；解析器对未知字段宽容。
- 同一 `(kind, key)` 可以有多帧（例如分两轮搬走两批旧块），按追加顺序即时间顺序。
- 帧标题里的标题文本、标签文本按 §2 的规则转义：`-->`、换行一律拒绝（exit 2，点名）。

## 4. 台账里的指针

每个外移位置留两样东西：一行**可见指针**（人读），一行**机器标记**（工具读），紧挨着，标记在后。

### 4.1 evidence（开放项正文内）

```
**更早的复测**：2 块已外移到 issue-x.archive.md（逐字保留；`issuemd show issue-x.md 120 --archived` 可读）
<!-- issuemd:archived kind=evidence key=120 sha256=<前16位> -->
```

- 位置：被搬走的第一个块原来的位置。多个被搬走的块不连续时（中间夹着 `--keep` 的块），仍只在第一个块的位置留一处指针；载荷按原顺序拼接，每个块之间保留它们原有的分隔空行。
- 同一 id 第二次外移：新帧追加；台账里在已有标记之后再加一行新标记，可见行就地改写为合计（「5 块已外移…」）。可见行由标记重新生成，用户手改可见行不影响恢复（恢复只看标记）。
- 可见行用标签 `**更早的复测**`。它是一个普通标签：W275 的重复检查、`--before` 的锚点都照常对待它。若正文里已有同名标签而不是工具写的指针，用 `**更早的复测（外移）**`。
- 指针块不属于任何被搬走块；它所在的位置在下一次 `--keep-latest` 计算时被跳过（不是候选、不计入 N）。

### 4.2 section（H2 或附录 H3）

保留标题行，把内容换成：

```
## 复核记录

本节内容（162 行，165,021 字节）已外移到 issue-x.archive.md（逐字保留；`issuemd read issue-x.md "复核记录" --archived` 可读）。
<!-- issuemd:archived kind=section key=s-1a2b3c4d5e6f sha256=<前16位> -->
```

- **保留标题**的理由：guide 和正文对该节名的引用继续有效（不触发 W203），`read` 仍能按名定位，恢复时位置不变。代价是标题行与两行指针仍在台账里（约 200 字节/节）。
- 对一节只有指针的节再执行外移：`(no changes)`。

### 4.3 criteria（关闭表单元格）

```
| 191 | 已修 | P2 | 标题 | 3 条判据，全文已外移（原判据已外移） |
```

- 单元格 = 用户短文本（或 `--summary auto` 的「N 条判据，全文已外移」）+ 固定后缀 `（原判据已外移）`。后缀是工具识别外移单元格的**可见**标志之一，但识别以附录指针为准。
- 机器标记放在 `## 附录` 的指针块里（与 `kind=body` 指针同一块，按 `(kind, compareIds)` 排序）：
  `<!-- issuemd:archived kind=criteria key=191 sha256=<前16位> -->`
- 该 id 的 criteria-items 记录帧（`### 关闭判据记录 #191…`）随单元格一起移入载荷并从附录删除；它的单元格指纹对新单元格已不成立。

### 4.4 解析

- `ARCHIVED_POINTER` 扩成 `kind=(body|evidence|section|criteria)`。`evidence` 标记只在开放项正文里合法；`section` 标记只在其节的第一个非空内容行之后合法；`body`/`criteria` 标记只在附录指针块里合法。出现在其他位置：W278。
- 标记行在所有读视图里与其他工具注释同等对待：不算标签、不进判据、W202 豁免。可见指针行是普通正文。

## 5. 选块：`body F ID --to-archive`

```
issuemd body F ID  --to-archive (--keep-latest N | --block LABEL …) [--keep LABEL …] (--dry-run | --if-unchanged S) [--json]
issuemd body F --all-open --to-archive --keep-latest N [--keep LABEL …] (--dry-run | --if-unchanged S) [--json]
issuemd body F ID  --from-archive (--dry-run | --if-unchanged S) [--json]
```

### 5.1 「轮次块」

正文按标签切块（沿用 `bodyBlocks`/`labelBlock`，与 `--move-evidence` 同口径）。一个**轮次头**是满足下列任一条件、且不是骨架标签的标签：

- 去掉末尾括注后，以下列词开头或结尾：`复核记录`、`复测记录`、`复核`、`复测`、`补记`、`实测`、`现场验收`、`真实踩中`、`复测（`、`复核（`；
- 以 `第…轮` 开头（`第\s*[0-9一二三四五六七八九十百]+\s*轮`）；
- 以日期 `YYYY-MM-DD` 开头且其后 20 字内出现 `复核`/`复测`/`补记`。

**骨架标签**（永不作为轮次头，也永不在 B 模式下被搬走）：`现象`、`根因`、`期望`、`影响`、`诚实边界`、任何判据类标签（`isCriteriaLabel` 与 `判据|判定标准|完成标准|验收标准|必须满足`）、`更早的复测`（指针）。带括注的骨架标签（`现象（2026-12-01 第X轮…）`）仍是骨架。

一个**轮次块** = 轮次头 + 其后直到下一个「轮次头或骨架标签」之前的全部行（中间的非轮次标签，如 `**注**`、`**建议（owner 择一）**`，随所属轮次一起走）。正文中第一个轮次头之前的内容不属于任何轮次块。

规则只认这一份列表；实现放在一处（`src/compaction.ts` 的 `roundHead()`），测试用三份真实台账的标签统计作夹具（cafe：`第X轮复核（…）`、`N-N-N 复核（…）`；dogfood：`复核记录（…第X轮…）`；orca：`复核记录（…第X轮）`、`第X轮复核（…）`）。

### 5.2 `--keep-latest N`

- 候选 = 该 id 正文里的全部轮次块，按**文档顺序**；保留最后 N 个，其余搬走。N ≥ 1（N=0 exit 2：要全部搬走用 `--block` 逐个点名）。
- `--keep LABEL`（可重复）：把某个轮次块排除在搬走之外；它不计入 N。LABEL 解析与 `--before` 共用解析器（含第三十七轮的重复标签序号选择）。LABEL 不是轮次头 → exit 2 并列出该 id 的轮次头。
- **不搬**：含判据类标签的块（按构造不会是轮次块，但若轮次块内夹了判据类标签则整块拒绝并点名，exit 3）；含未闭合围栏/注释的块（exit 3，同 `--drop-block`）；含 issuemd 受控帧/标记的块（exit 3）。
- 候选少于等于 N：该 id `(no changes)`。

### 5.3 `--block LABEL`（兜底）

- 可重复。每个 LABEL 必须解析到该 id 的唯一块（重复标签用序号选择），按 `--move-evidence` 的块口径；骨架标签与判据类标签拒绝（exit 2，点名）。
- 与 `--keep-latest` 互斥。

### 5.4 `--all-open`

- 对每个开放 id 执行 `--keep-latest N [--keep …]`；`--keep` 的 LABEL 对每个 id 独立解析，某 id 没有该标签不算错。
- 任何一个 id 被拒（exit 3 情形）→ 整批不写，逐 id 点名；预演里列出全部 id 的结果。
- 一次写入、一个 snapshot、一次归档追加（每个 id 一帧）。

### 5.5 预演输出（判断内容用）

stderr 每个被搬走的块一行，加两行摘录：

```
#120 move L812-L861 (50 lines, 4,213 bytes) **第五十五轮复核（2026-11-30，HEAD `5c549e9`）**
     | 判据 1/2 已达标，判据 3 仍红：`section --move-to` 不存在……
     | （命令与输出 38 行）
#120 keep L870-L902 **第五十九轮复核（2026-12-01…）** (latest 1)
#120 keep L903-L910 **根因 A 已验证…** (not a round block)
#120 total: move 3 blocks, 9,870 bytes; keep 2
```

- 摘录 = 块内第一行非空正文（截断到 120 字符）+ 第二行起的「（… N 行）」摘要；`--json` 给全文 `lines[]`。
- `--json`：`{ok, code, command, dryRun, snapshot, archive:{…}, items:[{id, moved:[{label, from, to, lines, bytes}], kept:[{label, reason}], pointer}], warnings[]}`。

### 5.6 写入后的保证（在候选上逐项校验，任一不成立 exit 3、不写）

1. 台账候选去掉指针两行、插回载荷后，与原台账逐字节相同（守恒）。
2. 该 id 的 `criteriaItems`、`criteria` 读视图不变；其他所有 id 的正文、表格行逐字节不变。
3. 释放的编号（`freedIds`）：给 note，不拒绝（与 close 同口径），并在 `--json.freedIds` 列出。
4. `check` 的 error 数不增加；新增 warning 只允许 W275（可见指针标签与既有标签同名时，不应发生，见 §4.1）。

### 5.7 `--from-archive`（搬回）

把该 id 的全部 `evidence` 帧按标记顺序恢复到可见指针的位置，删除指针两行。帧仍留在归档文件里。标记指向的帧缺失 → exit 3（同 reopen 的帧缺失口径），给出 `check` 的 W278 提示。已关闭 id → exit 2（关闭项正文在 `kind=body` 帧里，reopen 会连同 evidence 标记一起恢复）。

## 6. 入口二、三

### 6.1 `section F "TITLE" --to-archive (--dry-run | --if-unchanged S)`

- 定位与拒绝规则完全沿用 `section --drop`（第三十五轮 B §2、第三十六轮 #214）：H2 或附录下的 H3；核心节、含 `### Issue N`、含受控帧/记录/备注、未闭合围栏 → 同样的退出码；占号变化 → **note**（与 §5.6.3 一致，不再拒绝——内容仍可读、可搬回）。
- 第三十六轮 #214 的重复 H3 选择方式在此同样可用。
- 预演打印行号范围、行数、字节、节内 issue 引用与 guide 引用（不会变成 W203，因为标题保留）。
- `read F "TITLE" --archived`：打印节的帧载荷（多帧时按顺序拼接）；`read F "TITLE"`（不带）照旧打印台账里的两行指针。
- `section F "TITLE" --from-archive`：恢复，删除指针两行。

### 6.2 `close F ID --criteria-to-archive (--summary TEXT | --summary auto)`（单条）

### 6.3 `close F --criteria-manifest m.json (--dry-run | --if-plan TOKEN)`（批量）

- 只作用于**已关闭**行（开放 id → exit 2）。不改状态。
- manifest：`[{ "id": "191", "summary": "TEXT" | null }]`，`null` 表示 auto。字符串 id（与第三十七轮 manifest 修正保持一致，整数 id 按该修正处理）。复用 `body-manifest.ts` 的安全读取与 `manifestPlanToken`。
- 载荷 = 原单元格的原始行内字节（一行），若该 id 有 criteria-items 记录帧，则空一行后附上该帧的全部原始行。
- `--summary TEXT`：单行；含 `|` 按标题约定转义；含换行 exit 2；长度不设上限但超过原单元格时给 warning（外移反而变长）。
- **读视图**（必须同一口径，任一视图不一致是 bug）：
  - `show --json`（关闭项）：`criteria` 仍是单元格当前文本；新增 `criteriaArchived: {file, sha256}`；`criteriaItems` 从帧载荷计算（有记录用记录，否则对原单元格按现有启发式），与外移前逐项相同。
  - `show F ID --archived`：打印原判据。
  - `list --closed`：显示当前短单元格。
  - `reopen`：`**关闭时判据**` 用原判据（帧载荷），不是短文本。reopen 后删除该 id 的 criteria 标记；帧保留。
- 已有 `kind=criteria` 标记的 id 再次外移 → `(no changes)`；用 `close --criteria` 改写外移过的单元格 → 先删掉 criteria 标记（与第三十二轮「更正单元格即删除失效记录」同理），给 note。

## 7. 读回

- `show F ID --archived`：开放项 = 正文（指针处内联展开全部 evidence 帧，stderr 标注每段来自哪一帧）；关闭项 = 第三十七轮 A1 已实现的 body 帧读取 + criteria 原文。
- `show --json`：开放项新增 `archivedEvidence: [{file, sha256, lines, bytes, labels:[…]}]`（不内联全文；全文用 `--archived`）。
- `find`：默认检索全部帧（第三十六轮已有），命中的 `kind` 取帧的 kind；`where:"archive-file"` 不变。
- `check`：
  - W278 扩展到新标记：指向的帧缺失、sha 不唯一、位置非法、开放项上的 criteria 标记、已关闭项正文里的 evidence 标记（关闭时正文进了 body 帧，标记随之进入载荷，不应留在台账）。
  - `size` 新增 `archivedOut: {evidence, section, criteria}`（台账里的标记计数）。

## 8. `issuemd compact`

```
issuemd compact F [--bodies keep-latest=N] [--keep LABEL …] [--section TITLE …] [--criteria-manifest m.json]
                  (--dry-run | --if-unchanged S) [--json]
```

- 依次（固定顺序：criteria → section → bodies）在同一份内存台账上应用三个入口的「算候选」函数；任一入口拒绝 → 整体拒绝，逐项点名。
- 一次 `commitWithArchive`：所有帧一次追加、一次回读校验、一次替换台账。
- 预演给三部分合并清单 + 台账 diff + 归档追加摘要（只给帧头与字节数，不给载荷 diff，避免几百 KB 输出）。`--json` 合并三个入口的 items。
- 门禁只用 `--if-unchanged`（台账快照）。criteria manifest 在 `compact` 里不另验 plan token（manifest 内容会进预演清单与快照校验之外的「manifest 摘要」字段，锁内重读 manifest 并比对摘要，不符 exit 4）。
- 时间不够时可整体推迟，不影响 §5–§7。

## 9. 写入协议

全部沿用第三十六轮 §4、§17：`withLedgerLock` 内按字节重读台账与归档文件、帧去重、tmp→link 新建或整文件原子替换追加、回读校验、替换台账、fsync 目录；中途被杀后重跑同一命令即续做（帧已在 → 复用）。新增要求：

- 一次提交可能追加多帧（`--all-open`、`compact`），回读校验对全部帧逐一进行。
- 故障矩阵新增两个场景：多帧追加时在 `archive-renamed` 与 `ledger-renamed` 之间被杀，重跑得到与一次成功运行相同的字节且无重复帧；`compact` 同理。
- 守恒校验（§5.6.1）在锁内对最终候选重算。

## 10. 退出码

沿用第三十六轮 §11。新增：`--keep-latest 0`、`--block` 指向骨架或判据标签、开放 id 上的 criteria 外移、已关闭 id 上的 `--to-archive`/`--from-archive`（body evidence）→ 2；块内有判据/未闭合容器/受控帧、守恒校验失败、帧缺失 → 3；锁/字节变化 → 4。

## 11. 测试

- 单元：`roundHead()` 对三份台账标签统计中的全部形态（正例与骨架反例）；四种标记的解析与位置合法性；evidence 多块拼接与恢复往返（逐字节）。
- CLI：每个入口的预演/应用/搬回往返（台账与搬回后逐字节相同）；`--all-open` 一个 id 被拒整批不写；`--keep` 与重复标签；criteria 外移前后 `criteriaItems` 相等、reopen 的 `**关闭时判据**` 用原文；section 外移后 guide 引用不报 W203。
- 故障注入：§9 新增两个场景。
- 真实台账（只读副本）：cafe、dogfood、orca 各跑 `compact --bodies keep-latest=1 --dry-run`，人工抽查 10 个块的分类；再真跑，`check` 0 error、W278 0、全部 id 的 `criteriaItems` 前后相同、`--from-archive` 全部搬回后台账与原台账逐字节相同（除指针块空行规范化外，若有差异需逐处解释）；记录净减少量。

## 12. 风险

1. 轮次头规则的误判：把仍有效的分析当旧轮次搬走。缓解：只在已知词族上识别、骨架标签永不搬、预演给摘录、`--keep` 排除、可搬回。
2. 可见指针被手改或删除：恢复只看标记；标记被删则内容仍在归档文件里但无指针（W278 不报——与第三十六轮 §14.4 同口径），`find` 仍能找到。写入 SKILL。
3. 外移后台账「看起来」少了信息：可见指针写明块数、字节与读回命令。

## 13. 主会话代 owner 做的裁定（待复核）

- C1 section 外移保留标题行（避免 W203、便于恢复）。
- C2 所有新外移写入要求 `--dry-run` 或 `--if-unchanged`（与 `section --drop` 一致），不允许无门禁直写。
- C3 外移释放编号只给 note、不拒绝（内容可读可搬回；与 close 一致，与 `prune --to-archive` 的拒绝口径不同）。
- C4 `--summary auto` 的文本为「N 条判据，全文已外移」。
- C5 轮次块的识别词族如 §5.1，不可配置（v1）。
- C6 `--keep-latest` 按文档顺序取最后 N 个，不按标签里的日期排序。
