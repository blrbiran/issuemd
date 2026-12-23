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

旧的 `expunged-to`（v1）和 `expunged-to:v2` 标记仍能读：`show N` 说出它移去了哪个文件。导出文件是普通 Markdown，用户自己保管。issuemd 只检查路径还在不在（W287，建议性，每个路径一条），不再逐条核对内容，W291、E134 取消。`compact --closed-records`（不带 `--ids`）把 v2 标记改写成一行一个路径的紧凑 v1 形式，丢掉摘要，并在报告里说明。不把旧导出的内容导入伴档。

### 2.3 一条命令迁移旧台账

`compact --closed-records` 也接收附录里的内联 kept body：先变成 body 帧，再并进记录。迁移后的读法不变。以后 `close --keep-body` 仍可把正文留在台账；再跑 `compact --closed-records` 就会移走它（这是用户明确要求的迁移）。边界不能证明的 kept body 跳过并说明原因，和其他跳过一样。

### 2.4 删除小节退役

删掉 `section --retire/--restore-retired` 和 `read --retired-section/--orphan-section`。普通的 `section --to-archive/--from-archive/--drop` 不变。W279 仍列出没有标记指向的 section 帧，读法改为 `find FILE -- TEXT`。

留下的 `section-retired:v1` 标题按普通 H3 处理。它的帧仍在伴档，可搜索，不影响伴档的读写。这个格式只在 rc.1 出现过，不做迁移。

### 2.5 兼容承诺（写进 README 和 spec）

稳定版保证能读两种格式：0.1.0 写出的台账，和 0.2 的关闭记录加伴档格式。开发期的中间格式（v1/v2 导出标记、散开的附录指针等）目前能读，建议用 `compact --closed-records` 迁移一次；不承诺长期支持。

## 3. 存储格式

### 3.1 行帧

新帧种 `row`，键 `ID.N`（和 `close-note` 同一语法，N 从 1 起）。负载：

1. 第 1 行：关闭表里的原行，逐字节，含它的记录指针。
2. 可选：一个空行，然后是附录中只属于这个 id、而记录装不下的内容，逐字节：`body --move-evidence` 写出的 `### Evidence from Issue #N` 整块，以及正文之外的 evidence 指针块。多块之间空一行。

一行没有列名就看不懂，所以帧标题写明列序：`### 移出的关闭行 #N（编号｜状态｜优先级｜摘要｜判据）`，英文同理。

为什么用 `ID.N` 而不是「同键取最后一帧」：一条 issue 可以移出、重开、改动、再移出。帧按 (kind, key, sha256) 去重，若内容回到更早的样子，「最后一帧」就会指错。编号让台账点名要哪一帧，合并两份伴档时帧的先后也不影响结果。

选 N：该 id 现有行帧里 N 最大的那帧，若负载和这次相同就复用（崩溃后重跑），否则 N+1。

### 3.2 台账标记

```
<!-- issuemd:expunged: 3,5-9,22a -->          已退休的编号（不变）
<!-- issuemd:archived-rows: 3,5-8,9.2,22a --> 其中行在伴档里的编号
```

`archived-rows` 紧跟 `expunged`。`5` 表示行帧 `5.1`；N>1 时写 `9.2`。它是 `expunged` 的子集。不写摘要：帧自带 sha256，缺帧由键就能发现。

可见性、位置、重复、上限用现有 id 标记的同一套规则。看不懂、重复、不是 `expunged` 的子集、同一 id 出现两次：E133。

### 3.3 依赖

`frameDependencies` 加一种：`row` 依赖它的记录指针和第 2 部分里可见、带标签的 evidence 指针。台账对行帧的依赖由 `reliedPointers` 给出：`{kind:"row", id:"ID.N", sha16:""}`，空前缀匹配该键的所有帧，所以唯一、缺失、歧义都由现有查找给出。`check`（W278）、`archive --adopt`、写伴档前的旧副本检查、兄弟伴档提示都已经走这条路，不另写规则。

伴档整个丢失时仍只有一条 W278，列出受影响的 id。

## 4. 实现

### 4.1 一个新模块 `src/archived-row.ts`

- `archivedRows(ledger)`：读标记，得到 id → 键，以及问题。
- `setArchivedRows(lines, ledger, keys)`：写标记。
- `rowPayload(row, extras)` / `parseRowPayload(key, payload)`：负载的唯一写法和读法；行必须是该 id 的单 id 行。
- `restoreRows(ledger, entries)`：把行放回关闭表末尾，把附带内容放回附录，把 id 从两个标记里去掉。只改文本。

`show` 和 `reopen` 都用 `restoreRows` 得到「行还在台账里」的文本，再走现有的记录展开逻辑，不为移出的行另写读法。

### 4.2 `expunge` 的步骤

对每个选中的 id：

1. 门禁，沿用现有的：标记可读；id 存在、关闭、单 id 行、不歧义、不在不可读行里；没有已登记的归档丢失。
2. 内联 kept body → body 帧（与 `prune --to-archive`、`compact` 共用一个函数）。
3. 折叠成记录（`collapseRecord`；已有记录又有旧附件时给出现有的合并建议）。不能折叠就拒绝，给出原因。
4. 找出附带内容（`expungeEvidence` 的归属证明保留）。
5. 生成行帧，从台账删掉行和附带内容，更新两个标记。

然后证明：

- 用 `resolveDependencies` 走一遍新行帧（已有帧加本次新帧），每一项都唯一且完整，否则拒绝。
- 反向证明：对结果做 `restoreRows`，应得到第 3 步之后的台账（非空行序列相同，行的位置除外，标记除外）。这一条取代 `expungeConservationProblem`、`removedAttachmentLine`、提交门禁里的 `expunged` 例外。
- 现有的「不得释放被引用编号」检查保留；行帧计入保留引用的帧种（`hasArchivedProse`），所以移走一行不会释放它提到的编号。

写入走执行器现有的「先伴档、后台账」分支。`ExpungeToTarget`、`peek.expungeTarget`、`target-snapshot`、`target-dependency` 全部删除。Windows 不能写伴档，`expunge` 在 Windows 上拒绝，和其他伴档写入一致。

### 4.3 `并入` 的目标

现在移走 `并入 #N` 的目标会被拒绝，因为会触发 W210。目标的行还在伴档、`show` 能读，所以 W210 把 `archived-rows` 里的 id 当作存在，拒绝随之取消。

### 4.4 `reopen` 放回一行

`planReopen` 先看 id 是否在 `archived-rows`。是则读行帧、`restoreRows`、在结果上运行现有规划，执行器仍对磁盘上的真实字节做比较和写入。放回后 id 离开两个标记，高水位不变。行帧留在伴档当历史，不算孤儿（同记录帧）。

### 4.5 `show` 的位置

`show` 的行位置来自伴档：JSON 顶层 `line` 是伴档行号，同时给 `archiveFile`（与 `body` 里同名字段的约定一致），`table` 为 `"expunged"`。记录成员沿用 `recordPointerLine` 的地方，移出的行没有台账行，改为不给台账行号。任何合成行号都不能当作台账行号输出（#483、#487 的教训）。

### 4.6 丢失

`sync --archive-lost` 只在伴档缺失时运行。它把 `archived-rows` 标记整个去掉（编号仍在 `expunged`，不会再分配），报告里列出这些 id。不逐条写丢失记录：台账里已经没有这些 issue 的行可供挂靠，一行标记的消失加报告足够，git 里有原文。

伴档在但某个行帧的链条有缺口：W278 点名缺哪一帧。恢复伴档是唯一的修法，与其他 W278 相同。

### 4.7 未知帧种

rc.1 遇到 `row` 帧会报 W277「更新的版本写的，请升级」，不会损坏伴档。写进 CHANGELOG。0.1.0 不读伴档。

## 5. 删除清单

整文件：`expunge-to.ts`（留下 v1/v2 标记的读取，移到 `legacy-exports.ts`）、`expunge-proof.ts`、`expunge-routes.ts`、`expunge-output-proof.ts`、`expunge-destination.ts`、`expunge-repair.ts`、`expunge-closure.ts`（`ownerLinks`、`evidenceFenceEnd`、证据锚点定义并入 `expunge-evidence.ts`）、`write/planners/expunge-relocate.ts`、`write/target-dependency.ts`、`write/target-snapshot.ts`、`section-retirement-{claims,guard,layout,proof}.ts`、`write/retirement-dependency.ts`、`write/planners/section-retirement.ts`、`commands/section-retirement{,-read}.ts`；`section-claims.ts` 只留普通 section 指针需要的部分。

伴档写入后替换台账前的伴档复核（`replaceAfterArchiveFrames`，`reviewedMove` 部分）不是退役功能，要保留并挪到合适的模块。

## 6. 判据

1. 一条带正文、多条判据、两条备注（其中一条 supersedes）、已移证据的关闭 issue：`expunge` 后 `show N --json` 与移出前相比，只有位置字段和 `table` 不同。
2. 上面那条 `reopen` 后的台账，与不经 `expunge` 直接 `reopen` 的台账逐字节相同，但高水位标记可能多一行。
3. `expunge` → `reopen` → 改 → `close` → `expunge`，`show` 给出最新内容；内容改回第一次的样子再移出一次，仍正确。
4. 伴档写入后、台账写入前崩溃，重跑成功，伴档没有多余的行帧。
5. 伴档缺失、行帧缺失、记录成员缺失、证据缺失，`check` 都报 W278；完整时没有。
6. 0.1.0 台账（含 `--keep-body`）一次 `compact --closed-records` 后没有内联正文，再跑一次没有改动，每个 id 的 `show --json` 只有位置字段不同。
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
