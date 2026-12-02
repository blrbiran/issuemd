# 第三十九轮设计：dogfood #229–#258 分诊修复

日期：2026-12-02。依据：`issuemd_dogfooding/issue-20261124.md` 62 条开放项按当前代码（第三十八轮 `ae96b6f`）的只读分诊；owner 在会话中的裁定。

## 1. 意图

测试者与 agent 在真实台账上踩到的问题，按「对用户伤害多大」排序修。第一优先是**静默写错数据**与**写入未审阅内容**；第二是「预览 → 应用」链条的契约不一致（脚本与 agent 会误判、照抄提示会失败）；第三是文案与噪声。已关闭历史的清理（新动词）本轮只写设计，下一轮实现。

## 2. 目标 / 非目标 / 反目标

- 目标：§4 的第一档、第二档、§6 锁、§7 第四档全部实现并有回归测试；§8 第三档只出设计。
- 非目标：#111 可逆编码（延后）；新的删除/退役动词（第三档，下一轮）；改台账（测试者维护）。
- 反目标：
  - 为了「不报错」而让解析更靠猜（例如把散文与列表一起读进判据）；
  - 任何把既有台账里已能识别的判据块变成识别不到的改动；
  - 新增退出码。

## 3. 约束

- 逐字节写入、单锁、`--if-unchanged`/`--if-plan` 语义保持；所有新拒绝走既有退出码（2 用法/输入、3 结构拒绝、4 过期）。
- `check` 的耗时不得比第三十八轮慢 10% 以上（orca 副本基准）。
- 三份真实台账只读复测：error 数不增加；新增 warning 必须是真阳性且逐条说明。
- 包 0.1.0 未发版，JSON 形状可调整，但要写进「有意行为变化」。

## 4. 第一档：静默错数据 / 未审阅写入

### 4.1 #241 判据被 W268 的提示截断（新码 W281）

现状：判据列表后跟散文时报 W268，提示「给散文加标签」；照做后，散文下面续编号的判据（`3.` 接在 `1. 2.` 之后）落在非判据标签下，`criteriaItems` 少一条，`check` 全绿，close 只写前两条。

设计：
- 新码 **W281**（不是 advisory，`--strict` 失败）：判据块（canonical 或别名）之后、同一 issue 正文内，第一个**非判据**标签块里出现有序列表，且其首个编号 = 判据最后编号 + 1 时报出，点名该标签与行号：`criteria list continues under **复核记录** (L61: "3. …"); move the item into 验收判据 or renumber it`。
- `close --criteria-from-body`（含默认）遇到该 id 的 W281 时 exit 2，与 W268 相同处理。
- W268 文案分情况：其后还有续编号条目时，不建议「加标签」，改为建议「把这段说明移到列表之后，或并入某个条目」。
- 只看紧随判据的第一个非判据块，不跨块搜索（避免误报）。

### 4.2 #237 reopen 后判据静默回退

现状：已关闭项经 `close --criteria` 改过判据，reopen 时正文仍是旧判据，新判据只留一行 `**关闭时判据**：…`；默认再 close 时把旧判据写回表格，0 warning。

设计：
- reopen 时比较表格判据（条目化后）与恢复出的正文 canonical 判据：不同时，用表格判据重写正文的 `**验收判据**` 块（编号列表），原判据块改名为 `**旧判据（YYYY-MM-DD 前）**` 保留为历史；stderr 打 `note: #ID criteria in the table differ from the body; the table's N items are now 验收判据, the old block is kept as **旧判据…**`；`--json` 带 `criteriaPromoted: {from, to}`。
- 两者相同时行为不变。表格判据是「（全文已外移）」时，按外移帧的全文比较。
- 回归：reopen 前 `show --json .criteriaItems`（关闭态读表格）与 reopen 后（读正文）相等。

### 4.3 #251 `--if-unchanged` 不覆盖输入文件

现状：`--if-unchanged S` 只校验台账字节；预览后改 `--body-file`/`--criteria-file`/`--note-file`/manifest 条目文件，应用 rc=0，写入的是没审阅的内容。

设计：
- 读入外部输入（文件或 stdin）的写动词，在 `--dry-run` 时输出**复合快照** `S-I`：`S` 是台账 16 位快照，`I` 是所有输入字节（按参数顺序，带参数名分隔）的 sha256 前 16 位。提示行变成 `apply exactly this preview: add --if-unchanged S-I`，`--json.snapshot` 仍是 `S`，新增 `inputs: "I"` 与 `ifUnchanged: "S-I"`。
- 应用时给 `S-I`：台账不符 → E130 exit 4（不变）；输入不符 → `issuemd: E131 inputs changed since the preview (--body-file b.md); re-run with --dry-run` exit 4。
- 只给 `S` 仍接受（兼容既有脚本），stderr 多一行 `note: --if-unchanged S checks the ledger only; inputs were not compared (use S-I from the preview)`。
- 命令行参数（`--criteria TEXT`、`--status`）不进 `I`：调用方自己改参数是主动行为。
- 文档 `concurrency.md` 的「exactly what you reviewed」改为写明覆盖范围。

### 4.4 #248 自由表格编号把历史轮次锁死

现状：正文里表格「编号」列的裸数字被当作本台账引用号；移进归档帧后不再计入占号，于是「搬走会释放被引用编号」，单 id `--to-archive` exit 3，`--all-open` 跳过。同一轮换成散文 `见 #2` 却能搬（散文在归档帧里继续占号）。

设计：归档帧里的自由表格与散文**同一口径继续占号**——移走不改变占号集合，因此不会「释放」。freed-ids 的拒绝文案（仍可能因别的原因出现）带上行号，并给出「改表头」的提示（与 `new --id` 的拒绝一致）。

### 4.5 #240 旧格式复核头被当作附属块搬走

现状：有章的主路径已修。旧格式下，没有日期/轮次/章的 `**复核记录**` 被归为 `other`，跟着上一轮一起被搬走（rc=0，无提示），而它可能是最新一轮；三个 `复核记录 / 2 / 3` 时输出 `(no changes)` 却不说为什么。

设计：
- 新类别「**无序复核头**」：标签属于复核词族（与轮次判定同一张词表），但读不出章、日期、轮次号。它既不是 riding，也不参与排序；计入 `skipped`（`reason: "review head without order"`），预演逐条点名，`check --json.compaction.unordered` 计入。
- 旧版 `narrow --note` 把日期写在冒号后正文开头（`**复核记录**：2026-12-02 …`）：把这个日期当作该头的日期证据（只认冒号后紧跟的 `YYYY-MM-DD`）。
- owner 裁定（会话冲突点 5）：两个头都有轮次号时，按轮次号比较，即使其中一个还带日期（改第三十七轮 compaction spec 中「日期与轮次混用不可比」的规则）。只有一个有轮次号、另一个只有日期时仍不可比。
- `(no changes)` 时，若有被跳过的复核头，stderr 说明原因。

### 4.6 #239 `**X**（…）` 无冒号时不是标签

现状：整行 `**现场**（真实环境，r72）` 不被认作标签，内容并进上一块；`**验收判据**（全局）` 加列表 → `criteriaItems=[]`，只报 W261。

设计：
- 整行只有 `**X**（…）`（全角或半角括号，括号后只有空白）时认作标签，名字与判据分类和 `**X**（…）：` 完全一致（同一个函数给出）。
- W261 若在该 issue 里看到「读不出的验收判据形态」（行首 `**验收判据` 开头但未被识别），点名行号与原文。
- 回归：测试者判据 5 列出的形态全部不变；三份真实台账 error 数不变，warning 集合的变化逐条解释。

## 5. 第二档：预览 → 应用契约

### 5.1 #229/#230 跨零点
- plan token 升级为 `v2:YYYY-MM-DD:<64 hex>`，日期是预览当天。`--if-plan v2:…` 应用时用 token 里的日期生成帧（close-note 帧标题、criteria-items 记录、归档帧 `date=`），哈希因此一致。`v1` 照旧接受（当天有效）。
- 覆盖：`close --note`（开放与已关闭两条分支）、`compact`、`body --from-manifest`、`close --criteria-manifest` 中所有把日期写进候选内容的 plan 动词。
- `--if-unchanged` 路径（#230）：不带日期。spec 文字改为「date 是写入当天；同一帧身份 `(kind,key,sha256)` 不含日期，重试复用已有帧」。

### 5.2 #212/#233 裸 `sync --criteria-items` 当作预览（owner 裁定冲突点 1）
不带 `--dry-run`/`--confirm` 时与 `--dry-run` 完全相同：rc 0，`ok:true`，同一信封。`--drop-record` 同。

### 5.3 #242 收尾提示可照抄
`commit`/`commitWithArchive` 接收「应用方式」：`--if-unchanged S[-I]`、`--confirm --if-unchanged S`、`--if-plan TOKEN` 三种。所有写动词的预演统一生成 `nextCommand`（完整命令行，shell 转义），`--json` 带 `nextCommand`，文本收尾从它渲染。`close --note --dry-run` 推荐 `--if-plan`。

### 5.4 #253 预演回执用将来时
`commit` 的预演分支统一：`receipt` 前加 `would `（`would close #1 as 已修`）。真写不变。

### 5.5 #234 同一 note 重放
分配 key 前把 note digest 与该 id **最新一个** note 帧比较；相同 → `(no changes)`，`note: already recorded as 1.2`，`--json` 带 `duplicate: true`。不同 note 之间不查重。

### 5.6 #236 manifest 批量预览行号
进入循环前在原台账里按 id 取记录行号；`items[]` 加 `recordLines: [start, end]`，文本用原行号。

### 5.7 小项
- #243 `show --json` 按 id 未命中/坏 id：stdout 给 `{ok:false, code, command:"show", id, error}`；`--body-only` 仍为空。
- #255 `body --append` 缺 `--body-file`：报 `pass --body-file PATH (stdin: --body-file -)`，不贴 usage。
- #124 尾巴：`show --json .criteriaItems` 遇判据后紧跟围栏时与写入单元格一致（不含围栏内容）。

## 6. 锁：pid 命名空间（第三十八轮报审第 2 项）

- 锁内容新增一行 `pidns=<link>`（Linux：`readlink /proc/self/ns/pid`；读不到则不写这一行）。
- 自动回收新增条件：锁有 `pidns` 且与本进程相同；或双方都读不到命名空间（非 Linux）。锁没有 `pidns`、而本进程有 → 不自动回收，走 `unlock`（note 说明原因）。
- `unlock` 的检查列表多一项 `pid namespace`。

## 7. 第四档：标签、噪声、文案

- **#155（owner 裁定冲突点 4）**：句子形粗体不再是**可寻址标签**：从 `labels`/`labelBlocks` 的键里拿掉，读视图里它的内容并入上一块；`sentenceLabels` 继续列出它们。但**判据终止边界不变**（判据仍在句子形粗体处结束）。`--before`/`--label`/`--block` 指向句子时具名拒绝：`'…' is a sentence, not a label`。台账优先级建议 P1 → P3。
- **#252**：判句子前先剥掉末尾 ` \d+` 序号（`复核记录（日期） 2`）。
- **#27（owner 裁定冲突点 2）**：W202 只在候选串含至少一位数字时报（全字母 hex 不报）。
- **重复标签（#123/#201/#216 的一部分）**：`new --body-file` 与 `body --body-file` 写出新的重复标签时，把 W206/W275 放进本次写入的 `warnings`（写入不拒绝，与 check 同口径）。`#123` 的扁平 `.criteria` 串改由 `criteriaItems` 重新编号生成（只改读视图）。
- 文档：#232（help 与 reading.md 的真实键与开放状态）、#254（check-codes.md 定义四个汇总桶）、#257（拒绝文案补第三条出路；`--drop-criteria` 两条回执合并）、#193（区间行提示点名 `split`）。
- **#258**：归档文件缺失时 W278 每台账合并为一条（`--json` 仍逐条），并提示「若台账是复制或改名来的：把 `<原名>.archive.md` 复制为 `<新名>.archive.md` 并改第 2 行 `ledger=`」；同目录下若有 `*.archive.md` 的帧 sha 能对上，直接点名它。

## 8. 第三档（本轮只出设计，下一轮实现）

写成独立 spec `2026-12-02-round39-history-hygiene-design.md` 的草案，覆盖：
- #245/#246 关闭行退役：`retire FILE ID --to FILE`（先写目标再在台账登记退役 id）；`check` 报高水位以内既无行、又未登记退役、也不在合并/区间行内的 id；旧台账已有空缺用一次 `sync` 登记。
- #235 close-note 帧外移（`kind=close-note`，复用 evidence 帧机制），修 `compact`↔`section` 的循环提示；note key 断号报 W。
- #249 已外移判据单元格上的 `close --criteria` 保留指针；写新帧前复用同 kind+key 的无指针帧。
- #247 受管帧之后的游离正文报 W 并给出口。
- #250/#256 占号提示改口径；`new --json` 带结构化 `skipped`。
- #216 `body --relabel`。

## 9. 方案取舍（记录）

- #241：方案甲「把散文与续编号列表一起读进判据」——被否，解析更靠猜；方案乙「检查报 W281 + close 拒绝」——采用，用户怎么改到这个状态都不会是绿的。
- #251：方案甲「`--if-unchanged` 只给 S 时拒绝」——被否，打破既有脚本；方案乙「复合快照 + 只给 S 时 note」——采用；方案丙「把输入写进台账快照」——被否，快照语义会变。
- #237：方案甲「reopen 时只打 note 不改正文」——被否，下一次默认 close 仍会回退；方案乙「表格判据写回正文、旧判据保留为历史」——采用。
- #155：方案甲「句子形粗体完全不当边界」——被否，可能让判据吞掉后续散文；方案乙「只拿掉寻址、保留判据边界」——采用。
- #229：方案甲「token 去掉日期」——被否，帧标题本身含日期，哈希仍会变；方案乙「token 携带预览日期」——采用。

## 10. 交给实现者决定的

- W281 与新文案的确切措辞、`旧判据` 标签的确切写法（需与轮次词族不冲突、不被当作判据别名）。
- 复合快照里输入哈希的分隔规则（需稳定、与参数顺序有关）。
- `nextCommand` 的 shell 转义复用现有 `shellQuote`。
- 每项的测试文件归属。

## 11. 验收

- 每项先写失败测试（在第三十八轮构建上 RED），再修到 GREEN；`npm run typecheck`、`TZ=UTC npm test` 全绿；`npm run build`。
- 独立审阅：spec 一次；实现按批次各一次；合并前全分支一次。
- 三份真实台账只读复测（SHA 前后不变），与第三十八轮构建对比，新增 warning 逐条解释。
- handoff 第三十九轮小节：有意行为变化、测试者可关闭清单、第三档的下一步。

## 12. 审阅后的裁定（builder check，本节优先于 §4–§7）

主会话按 owner「按推荐执行」的授权裁定：

1. **#155 只改读视图与 `--before`**。共用层 `bodyLabels`/`labelBlocksIn` 不变：compaction 的 stop、盖章的「首个非 stop 标签」、W206/W275、W280 块配对、`--drop-block`、manifest 都照旧把句子当边界。改动只在 `show`/`list --with-body` 的 `labels`/`labelBlocks` 输出（句子块内容并入上一块，`sentenceLabels` 照旧列出）与 `body --append --before`（指向句子 → exit 2：`'…' is a sentence, not a label; --before needs a label`）。`--label`/`--block` 保持「可锚定 + note」（第三十七轮行为不推翻）。带章的句子标签算标签（第三十八轮 §9 Q3），照常可寻址。
2. **#237 先校验、后改写**。`verifyRestoredPayload` 对恢复出的原 payload 照旧逐行校验；校验通过后再在候选上改写判据。「不同」= 表格单元格条目化（与关闭态 `show` 的 `criteriaItems` 同一函数）对比正文 `criteriaItems`。改写：新建 canonical `**验收判据**` 块写表格条目；原有的**所有**判据块（canonical 与别名）整体改名为一个历史块（名字由实现者定，约束：不得被识别为判据别名、复核/轮次头或句子标签），内容逐字保留。`**关闭时判据**` 行照旧追加（历史记录，兼容既有测试）。
3. **#248 按表格规则（无 ceiling）**：只对 evidence 帧（开放项被外移的轮次）生效：freed-ids 闸与 `new` 的分配把 evidence 帧载荷里的自由表格编号当作仍在正文里那样计入（同一 `strayRows` 判定，载荷视为位于 `## 正文` 下）。closed-body 帧照旧不计。效果：移动前后占号集合相同，`new` 的分配与移动前一致（不是新变化）。
4. **#234 去重只限「已关闭项补记 note」分支，且本次没有其他字段变化**（无 `--status`/`--criteria`/`--keep-body` 等）。开放项 `close --note` 不去重。
5. **#240 无序复核头一律保留、不计入 N、永不作为 riding**；不改变其他块的方向门与证据门（它不是有章块，也不参与无章块之间的证据比较）。轮次号互比只用于**无章**的头；有章块仍以章为准，章优先于轮次号。
6. **#239 在判据块内部豁免**：已处于判据块内（判据标签之后、判据终止之前）的 `**X**（…）` 无冒号行仍按今天的规则当内容，不切断判据；只在判据块之外认作标签。若 X 本身是判据标签（`**验收判据**（全局）`），它开启判据块。真实台账复测要求 `criteriaItems` 总条目数不减少。
7. **v2 token 的日期只用于该 plan 动词自己写出的帧**；`--if-unchanged` 路径（`body --append` 注入标签、章日期）照旧用写入当天。v2 token 不设过期：快照绑定已防止过期内容，隔周重放写出的仍是审阅过的字节，这是有意的。
