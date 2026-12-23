# 第 31 轮：只有一个伴档（2026-12-24）

## 1. 要解决什么

一条关闭的 issue 现在可能散在三处：台账、`<stem>.archive.md`、以及 `expunge --to` 写出的任意导出文件。导出文件是另一套存储：有自己的所有者、路径、逐条证明（v1 / v2）、修复（`sync --repair-export`）、搬迁（`--relocate`）、搜索（`find --include-expunged`）和诊断（W287 / W291 / E134）。这套东西约占 2900 行源码，标记占 issuemd 台账 17% 的字节，三份真实台账里还有导出文件已经丢失。它解决的问题（把关闭行移出台账）伴档本来就能做。

另外两件相关的事：

- 「小节退役」（`section --retire/--restore-retired`，`read --retired-section/--orphan-section`）约 970 行源码，三份真实台账现在都没有用。
- 0.1.0 台账里 `--keep-body` 留在附录的正文，`compact --closed-records` 不迁移，还打印 `(no changes)`。

目标：**一份台账，一个伴档**。凡是移出台账的内容都在伴档里，读得回、放得回。

## 2. 用户看到的行为

### 2.1 `expunge` 把关闭行移进伴档

```
issuemd expunge FILE ID… (--dry-run | --if-unchanged S-I) [--json]
```

- 没有 `--to`。行、正文、判据、关闭备注都进 `<stem>.archive.md`；台账只留编号。
- `show N` 照常显示这条 issue，退出码 0，并说明它的行在伴档哪一行。
- `reopen N` 把它放回未决表，和重开普通关闭行一样。
- `find` 本来就搜伴档；命中归到该 id，`table: "expunged"`。
- `list`、`counts` 不含它：移出去就是为了让表变短。`check` 给一行 note 说明有多少行在伴档。
- 其他要写这一行的命令（`close --note`、`rename` 等）仍拒绝，并给出 `reopen` 命令。

删除（不留别名，用法错误，退出码 2）：`expunge --to`、`expunge --relocate`、`sync --repair-export`、`find --include-expunged`。

### 2.2 旧导出

旧的 `expunged-to`（v1）和 `expunged-to:v2` 标记仍能读：`show N` 说出它移去了哪个文件。导出文件是普通 Markdown，用户自己保管。issuemd 只检查路径还在不在（W287，建议性，每个路径一条），不再逐条核对内容，W291、E134 取消。`compact --closed-records`（不带 `--ids`）把 v2 标记（含 `expunged-proof-required`）改写成一行一个路径的紧凑 v1 形式，丢掉摘要，并在报告里说明。不把旧导出的内容导入伴档。

### 2.3 一条命令迁移旧台账

`compact --closed-records` 也接收附录里的内联 kept body：先变成 body 帧，再并进记录。迁移后的读法不变。以后 `close --keep-body` 仍可把正文留在台账；再跑 `compact --closed-records` 就会移走它（这是用户明确要求的迁移）。边界不能证明的、或移走会释放被引用编号的 kept body，跳过并说明原因，和其他跳过一样。

### 2.4 删除小节退役

删掉 `section --retire/--restore-retired` 和 `read --retired-section/--orphan-section`。普通的 `section --to-archive/--from-archive/--drop` 不变。W279 仍列出没有标记指向的 section 帧，读法改为 `find FILE -- TEXT`。

留下的 `section-retired:v1` 标题按普通 H3 处理。它的帧（含布局证明）仍在伴档，当普通文字搜索和计入引用，不影响伴档的读写。这个格式只在 rc.1 出现过，不做迁移。

### 2.5 兼容承诺（写进 README 和 spec）

稳定版保证能读两种格式：0.1.0 写出的台账，和 0.2 的关闭记录加伴档格式。开发期的中间格式（v1/v2 导出标记、散开的附录指针等）目前能读，建议用 `compact --closed-records` 迁移一次；不承诺长期支持。

## 3. 存储格式

### 3.1 行帧

新帧种 `row`，键是编号。负载：

1. 第 1 行：关闭表里的原行，逐字节，含它的记录指针。
2. 可选：一个空行，然后是附录里 `body --move-evidence` 写出的、只属于这个 id 的 `### Evidence from Issue #N` 整块，逐字节，块间空一行。

一行没有列名就看不懂，所以帧标题写明列序：`### 移出的关闭行 #N（编号｜状态｜优先级｜摘要｜判据）`，英文同理。

正文之外的 evidence **指针**块不带走：它们今天就是读不回的 W278，`expunge` 拒绝并给出现有的修复建议。

### 3.2 台账标记

```
<!-- issuemd:expunged: 3,5-9,22a -->                                       已退休的编号（不变）
<!-- issuemd:archived-rows: 5=0123456789abcdef,22a=fedcba9876543210 -->    行在伴档里的编号，和行帧的 sha256 前 16 位
```

`archived-rows` 紧跟 `expunged`，是它的子集。每个 id 约 20 字节。摘要不能省：两条分支各自移出同一个 #5，合并后伴档里有两帧 `row 5`，只有摘要能说清台账指的是哪一帧；拿错伴档时，也只有摘要能发现。一条 issue 移出、放回、再移出也同理。

可见性、位置、重复、上限用现有 id 标记的同一套规则。看不懂、标记重复、同一 id 两次、不是 `expunged` 的子集：E133。

**表里的行优先。** 台账里若同时有 #N 的行和 `archived-rows` 里的 #N（git 合并、手改），所有命令都用表里的行，`check` 报现有的 W265；它的建议改为再运行一次 `expunge` 或改正标记。同一 id 若还留在旧导出标记里，以 `archived-rows` 为准。

### 3.3 依赖

`frameDependencies` 加一种：`row` 依赖它的记录指针。台账对行帧的依赖由 `reliedPointers` 给出（kind、id、sha16，和其他指针同形），`check`（W278）、`archive --adopt`、写伴档前的旧副本检查、兄弟伴档提示都走这条路。

伴档整个丢失时仍只有一条 W278，列出受影响的 id。

## 4. 实现

### 4.1 一个新模块 `src/archived-row.ts`

- `archivedRows(ledger)`：读标记，得到 id → sha16，以及问题。
- `setArchivedRows(lines, ledger, rows)`：写标记。
- `rowPayload(row, evidence)` / `parseRowPayload(id, payload)`：负载的唯一写法和读法；行必须是该 id 的单 id 行。
- `insertRow(ledger, frame)`：把行放回关闭表末尾，把证据块放回附录顶部（`--move-evidence` 自己放的位置），返回文本和**每行来源**（台账行，或伴档行）。不动标记：表里的行优先，读取时标记不碍事。

`show` 和 `reopen` 都用 `insertRow` 得到「行还在台账里」的文本，再走现有的记录展开逻辑，不为移出的行另写读法。

### 4.2 `expunge` 的步骤

对每个选中的 id：

1. 门禁，沿用现有的：标记可读；id 存在、关闭、单 id 行、不歧义、不在不可读行里；没有已登记的归档丢失；没有正文外的 evidence 指针。
2. 内联 kept body → body 帧（与 `prune --to-archive`、`compact` 共用一个函数，包括「移走会释放被引用的编号则拒绝」这条检查）。
3. 折叠成记录（`collapseRecord`）。不能折叠就拒绝，给出原因。
4. 找出证据块。归属证明简化为：台账里没有别处引用它的锚点。原来还扫描整个伴档，任何历史帧提到锚点就拒绝；证据现在移进同一个伴档，历史引用不会失去什么。那次扫描会让「移出 → 重开 → 再移出」和崩溃重跑必然失败（评审实测）。
5. 生成行帧，从台账删掉行和证据块，更新两个标记。

然后证明：

- 用 `resolveDependencies` 走一遍新行帧（已有帧加本次新帧），每一项都唯一且完整，否则拒绝。
- 反向证明：对结果做 `insertRow`，与第 3 步之后的台账相比，除去选中 id 的行、证据块和两个标记，其余非空行序列相同；选中的行和证据块逐字节相同；其他 id 的 kept body 负载和框架逐字节相同（沿用 `archivePayloadSnapshot` / `archiveFramingSnapshot`）。
- 现有的「不得释放被引用编号」检查保留。

写入走执行器现有的「先伴档、后台账」分支。提交门禁的历史证明和 `compact --closed-records` 一样用 `judged` 交代：折叠由 `closed-record.ts` 自证，移出由上面的反向证明自证。`ExpungeToTarget`、`peek.expungeTarget`、`target-snapshot`、`target-dependency` 全部删除。Windows 不能写伴档，`expunge` 在 Windows 上拒绝，和其他伴档写入一致。

### 4.3 `并入` 的目标

现在移走 `并入 #N` 的目标会被拒绝，因为会触发 W210。目标的行还在伴档、`show` 能读，所以 W210 把 `archived-rows` 里的 id 当作存在，拒绝随之取消。

### 4.4 `reopen` 放回一行

`planReopen` 先看表里有没有这一行，没有再看 `archived-rows`。在则读行帧、`insertRow`、把 id 从两个标记里去掉，在结果上运行现有规划，执行器仍对磁盘上的真实字节做比较和写入。凡是放回了一行，拒绝信息里的行号都带现有的「行号按展开后的文本计」说明，不论它有没有记录。行帧留在伴档当历史，不算孤儿（同记录帧）。

### 4.5 `show`

- 正常：退出码 0，`table: "expunged"`。顶层 `line` 是伴档行号，同时给 `archiveFile`。所有行号都由来源表换算；没有台账行的内容不给台账行号。任何合成行号都不能当作台账行号输出（#483、#487 的教训）。
- `--archived`、`--body-only`、`--label` 与普通关闭行相同。
- 伴档缺失、行帧缺失或损坏：退出码 3，说明原因（同 W278），不打印半条记录。
- 台账来自 stdin：退出码 3，说「请传台账路径」。

### 4.5a 其他要认识 `row` 的地方

| 处 | 做法 |
|---|---|
| `frameIssueId`、`validFrameKey`、`archiveFrameHeading`、`FRAME_KINDS` | 加新帧种 |
| `dependencyReader`、`losses`、两个 `CheckFrameSource` | `row` 要载入负载才知道依赖 |
| `issueArchiveHistoryProblem`（取号） | 沿 `row` → 记录往下验 |
| `check` | 每个 `archived-rows` 指针走一次依赖遍历报 W278；放回后留下的旧行帧不算 W279 |
| `find` | 搜行的可见文字，不搜记录指针 |
| `changedPreambleHistory`（`adopt`） | 同时比较 `archived-rows` |
| `.idx` | 解析指纹改版，旧索引按既有规则被忽略 |

### 4.6 丢失

`sync --archive-lost` 只在伴档缺失时运行。它把 `archived-rows` 标记里的 id 去掉（编号仍在 `expunged`，不会再分配），报告里列出这些 id。不逐条写丢失记录：台账里已经没有这些 issue 的行可供挂靠，一行标记的消失加报告足够，git 里有原文。

伴档在但某个行帧的链条有缺口：W278 点名缺哪一帧。恢复伴档是唯一的修法，与其他 W278 相同。

### 4.7 未知帧种

rc.1 遇到 `row` 帧会报 W277「更新的版本写的，请升级」，不会损坏伴档。写进 CHANGELOG。0.1.0 不读伴档。

## 5. 删除清单

整文件：`expunge-to.ts`（留下 v1/v2 标记的读取，移到 `legacy-exports.ts`）、`expunge-proof.ts`、`expunge-routes.ts`、`expunge-output-proof.ts`、`expunge-destination.ts`、`expunge-repair.ts`、`expunge-closure.ts`（`ownerLinks`、`evidenceFenceEnd`、证据锚点定义并入 `expunge-evidence.ts`）、`write/planners/expunge-relocate.ts`、`write/target-dependency.ts`、`write/target-snapshot.ts`、`section-retirement-{claims,guard,layout,proof}.ts`、`write/retirement-dependency.ts`、`write/planners/section-retirement.ts`、`commands/section-retirement{,-read}.ts`；`section-claims.ts` 只留普通 section 指针需要的部分。

伴档写入后替换台账前的伴档复核（`replaceAfterArchiveFrames`，`reviewedMove` 部分）不是退役功能，要保留并挪到合适的模块。

## 6. 判据

1. 一条带正文、多条判据、两条备注（其中一条 supersedes）、已移证据的关闭 issue：`expunge` 后 `show N --json` 与移出前相比，只有 `table`、`archiveFile`、各处行号和正文来源字段、`snapshot`、诊断不同。
2. 上面那条 `reopen` 后的台账，与不经 `expunge` 直接 `reopen` 的台账相同，只允许高水位标记多一行、证据块在附录里的先后不同。
3. `expunge` → `reopen` → 改 → `close` → `expunge`，`show` 给出最新内容；内容改回第一次的样子再移出一次，仍正确。
4. 以上两条都带已移证据再做一遍。伴档写入后、台账写入前崩溃，重跑成功，伴档没有多余的行帧。
5. 伴档缺失、行帧缺失、记录成员缺失、证据缺失，`check` 都报 W278；完整时没有。
6. 0.1.0 台账（含 `--keep-body`）一次 `compact --closed-records` 后没有内联正文（报告为跳过的除外），再跑一次没有改动，每个 id 的 `show --json` 只有第 1 条允许的字段不同。
7. 含 v1/v2 导出标记的真实台账副本：`check` 0 错误；`show` 说出文件；`compact --closed-records` 后标记变小，再跑没有改动。
8. 被删的选项都以用法错误退出 2，提示下一步。
9. `archive --adopt` 拒绝缺行帧或其成员的伴档。
10. 三份真实台账的副本整批移出关闭行，再逐条 `show`，全部可读。
11. 类型检查、全量测试、win32 模拟、黄金语料审计、增长门禁通过。

## 7. 不做

- 不把旧导出导入伴档；不迁移小节退役。
- 不改记录在内部「展开 → 规划 → 折叠」的写法。
- 不裁剪其他命令或选项。
- `list` 不加「含移出的行」的选项；要整批看就看伴档。

## 8. 独立评审处置

| 评审意见 | 处置 |
|---|---|
| 1 证据归属扫描使再次移出、崩溃重跑必然失败 | 采纳，§4.2 第 4 步 |
| 2 空前缀在一半的查找里不匹配；3 无摘要会认错帧、合并后歧义 | 采纳，标记带 sha16，帧键改为编号，去掉 `ID.N` |
| 4 合成行号；8 表里的行优先；9 漏列的读取方；10 `show` 失败行为 | 采纳，§3.2、§4.1、§4.4–4.5a |
| 5 证据块顺序；6 反向证明偏弱；7 释放编号 | 采纳，§4.2、判据 2、6 |
| 11 `proof-required` 标记 | 采纳。Windows 上仍不提供这次改写：整条命令本来就不能在那里运行 |
| 12 布局证明帧 | 不留谓词，按普通文字处理并写明 |
| 13 判据太严；14 无效的一句 | 采纳 |
| 15 正文外的 evidence 指针 | 采纳，拒绝而不搬运 |
