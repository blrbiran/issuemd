# 写入安全与批量追加设计（dogfood 分诊后实施轮）

日期：2026-12-11。本文件保留实施前设计；有冲突时以 §10 的审阅处置为准，其中 §10.3 是终审后的最终裁定。

## 1. 意图与范围

测试者台账（`issuemd_dogfooding/issue-20261124.md`）逐条对照当前 HEAD 后，本轮只做能同时降低「未审阅写入」「不可逆批量」「平台差异」三类风险的切片，不做文案打磨与存储重构。owner 2026-12-11 裁定：主线全部做完、随后做 #159；`close` 裸快照收紧；#329 只做规模可视；本轮末合入 `main` 并推送一次。

顺序（每一片独立可验收，前一後者不依赖後者）：

1. **P0 Windows 写入守卫**：最后一道 stale 检查改为内容摘要，不再只信 `stat` 身份。
2. **P1 读集绑定**：计划依赖的读取事实进入预演令牌，锁内重验；第一个消费者是 `sync --expunged`（#326）。
3. **P1 #326 显式子集**：`sync --expunged --ids` 分批退休，未选中的继续由 W282 报告。
4. **P1 #308 收窄**：`close` 的破坏性计划属性要求完整令牌；裸 `S` 拒绝。
5. **P2 #215**：批量替换点名「被改写的最新复核轮」，只报告不拦截。
6. **P2 #330**：`expunge --to` 的父路径按文件系统语义解析；记录基准不变，文档写明。
7. **P2 #329**：批量外移的规模可视化；`check` 显示目标里实际行数；不加硬闸、不做 undo。
8. **P3 #159**：`body --append --from-manifest`，一次计划一次写。

### 非目标

- 不引入 v4 统一令牌、plan sidecar、journal、baseline 文件或 known-gaps 持久状态。
- 不改归档帧格式、表结构、诊断码含义、既有退出码语义。
- 不做 `expunge --undo`、`--all-closed`、`--bulk` 硬闸、任意目标外移、legacy 封装转换、判据 item 级动词、子编号模型、后缀号持久模型。
- 不重录冻结语料来「修」有意变更；只对明确新增/改变的真实输出按保真流程重录并留证。
- 真实测试者台账只读；写入验证一律隔离夹具。

## 2. P0：Windows 写入守卫改为内容寻址

**问题。** `writeAtomically` 在 rename 前只比较 `dev/ino/size/mtime/ctime`（`src/io.ts:20`）。真实 Windows（CI run 48796360314）上，一个同大小、同 mtime 的替换文件通过了比较，`{ok:true}` 覆盖了它，而预期是 `{ok:false,stale:true}`。Bun/Windows 的文件身份字段不能承担「还是不是读到的那个文件」的判断；平台无关的判据只有内容。

**决定。**

- `Document` 增加 `sha256`（读到字节的完整摘要）。`readDocument` / `loadWritable` / manifest 读取三处构造点都填。
- `writeAtomically(path, content, expected)` 的 `expected` 改为 `{...stat, sha256}`；在创建临时文件前比较一次内容（快速拒绝），在 rename 前每轮重试的 guard 里再比较一次内容。`stat` 比较保留为廉价预筛，但**不再单独构成通过条件**。
- 内容比较复用 `readRaw`（已含 fstat 一致性校验），失败或摘要不同都返回 `{ok:false,stale:true}`，不抛错。
- `commitWithTarget` 已有的锁内 sha 重读保留：它证明的是「台账字节未变」，与本次 rename 前的内容检查不重复；`writeAtomically` 成为所有写路径共享的最后闸门。
- 代价：每次 apply 多一次整文件读。20 MB 台账的一次读在 macOS arm64 上约 10–20 ms，只发生在写路径，读命令与黄金语料零影响。Windows 的 rename 重试每轮会多一次读，仅在共享冲突时发生，可接受。

**验收。**

1. `tests/write/write-safety.test.ts` 现有用例全绿（macOS / Linux / 真实 Windows）。
2. 新增平台无关用例：先读源文件的 `{stat, sha256}`，再用一个同大小、同 mtime 的文件替换（替换后以替换文件的实际 `stat` 作为 expected），`writeAtomically` 必须返回 `{ok:false,stale:true}`，目标字节不变、无临时文件残留。该用例在 POSIX 上直接编码 Windows 的失败形态。
3. 内容未变的正常写仍返回 `{ok:true}`，mode 保持，目录 fsync 行为不变。

## 3. P1：读集绑定（预演令牌绑定读取事实）

**问题。** `S-I` 令牌的 `I` 绑定台账身份、CLI 输入文件字节和 argv 操作摘要，但不绑定「计划读取的其他文件」。实测：`sync --expunged` 预演列出 `2,3,5,6`；把 `<stem>.archive.md` 移开、台账一字节未改，同一个完整 `S-I` 应用成功，把 `#4` 也退休了。原因是 apply 重新规划时读到的归档事实变了，而令牌没有约束它。

**决定（最小共用接缝，不做通用计划序列化）。**

- `RunContext` 增加一种读取见证：`reads` 里的伪输入 `{flag: "read:<name>", spec: <path>, bytes: <identity>}`。identity 是 `lstat` 的 `dev/ino/size/mtime/ctime` 的 JSON（与现有输入摘要同一哈希函数），缺失为 `absent`，不可读为 `unreadable:<code>`。同 `name+path` 只记一次。
- `ApplyPolicy` 增加 `readSet?: () => { name: string; path: string }[]`，由命令声明；`executeWrite` 在打开台账后、调用 planner 前捕获。这样预演打印的 `S-I` 与 apply 的早检查看到同一份见证。
- 令牌格式不变：见证进入 `inputDigest` 的 inputs 段，仍为 48 位 hex。旧的 `S-I` 在归档变化后自然不匹配。**只有声明了读集的动词**收到新段，其它动词令牌逐字不变。
- `inputDigestRefusal` 增加：若本次运行记录了读集见证而给定的 gate 没有 inputs 段（裸 `S`），exit 4 并提示用预演打印的 `S-I`。防止「绕开新段」。
- 锁内重验：执行器在发布前（三个提交分支：ledger-only、frames、target）重新捕获声明过的读集并比较；不同则 `retryPreview` exit 4，零写。检查点放在取得锁之后、写目标/帧/台账之前。
- 读集身份用 `stat` 元组而非内容哈希：归档是同机 append-only 文件，外部同元数据替换属于 #277 的既有边界（不拦外部写者）。这是刻意的性能取舍，写进 spec。

**第一个消费者。** `sync --expunged`：命令声明读集 `archive` → `<ledger 目录>/<archiveNameHint(file)>`。缺失也记录（`absent`），因此预演后归档出现/消失都会改变令牌。

**验收。**

1. 复现夹具：预演后移走归档，apply 旧 `S-I` → exit 4、台账字节不变、目标/归档未创建；重新预演后 apply 成功，退休集合与预览逐项相同。
2. 预演后归档内容变化（移动一帧或追加）→ exit 4。
3. 未声明读集的动词（`new`、`close`、`body` 单条、`expunge`）令牌字节与行为逐字不变。
4. 锁内重验：测试钩子在取得锁后改动归档，apply 拒绝且不写台账。
5. 裸 `S` 对 `sync --expunged` → exit 4，文案指向预演打印的 `S-I`。

## 4. P1：#326 `sync --expunged` 显式子集

**决定。**

- `sync FILE --expunged --ids LIST`（可重复，支持 `1-477` 与逗号）。只退休选中 id；未选中的缺口继续由 W282 报告。`--ids` 只能与 `--expunged` 同用。
- 校验：空集 exit 2；任何 id 不在本次退休候选（W282 缺失 ∪ W271 registered-removed）中 exit 2 并列出；`--ids` 参与 argv 操作摘要，预演令牌自动绑定选择。
- 结构化预览已存在（`retirement: {ids, missing, registeredRemoved, before, after}`），本轮只补 `--ids` 与读集绑定；报告首行改为 `retire N id(s)` 已足够，不新增字段。
- 文档：`docs/spec.md` W282 段、`skills/issuemd/references/check-codes.md`、`--help`。写明三种状态：known gap（继续报 W282）、retired（`--expunged`，不可逆）、restore（先从 git 恢复再退休）。

**验收。**

1. 155 个缺口的副本上 `--ids 1-10 --dry-run` 只列 10 个；apply 后 W282 的 `missingIds` 恰好少 10 个。
2. 未选中 id 仍报 W282；`--strict` 结果不变（W282 仍 advisory）。
3. 非候选 id、空集、与其它 sync 模式同用 → exit 2，零写。
4. 预演后归档变化 → exit 4（§3 的见证）。
5. 回归：不带 `--ids` 的输出除读集见证导致的令牌变化外逐字不变。

## 5. P1：#308 `close` 破坏性计划属性

**问题。** 实测：预演 `--keep-body` + 判据 A，打印裸 `snapshot: S`；应用时换成 `--drop-body` + 判据 B，`--if-unchanged S` 成功，正文无归档删除、判据写成未审阅文本。换成同一预演的 `S-I` 则 E132 exit 4。`close` 单号固定 `UNGUARDED`，破坏性只按动词静态判定（`prune`、`body --drop-block`、`section --drop`），`close` 漏网。

**决定。**

- `WritePlan` 增加可选 `requiresFullToken?: string`（拒绝文案）。执行器在 plan 返回后、令牌比较前检查：`!dryRun && context.gate != null && (gate.identity == null || gate.operation == null)` → `retryPreview` exit 4。无 gate 的直接 apply 不拦。
- `planOpenClose` 在计划含破坏性动作时设置：`--drop-body`（正文无备份删除）或任一显式判据旗标（`--criteria`、`--criteria-file`、`--criteria-from-body`、`--no-criteria`）。`planCloseBatch` 用同一规则。
- 拒绝文案：`issuemd close: this close deletes the body or replaces criteria; apply the S-I token the preview printed (or close without a preview); re-run --dry-run`。
- 不改 `close --if-plan`、无预览直接关闭、`--keep-body` 备份路径的语义。

**验收。**

1. 夹具：预览 `--keep-body` + 判据 A；用裸 `S` 应用 `--drop-body` + 判据 B → exit 4，字节不变，无归档文件。
2. 用预演的 `S-I` 应用同一计划 → 成功，逐字等于预演。
3. 无预览的 `close FILE ID --status 已修 --drop-body` 仍直接执行（回归）。
4. `--keep-body` 预览 + `--keep-body` 应用（裸 `S`）也被拒：规则是「计划属性破坏性」，不是「选项不同」。
5. 批量 close 含 `--drop-body` 同样要求 `S-I`；不含时行为不变。

## 6. P2：#215 批量替换点名最新复核轮

**决定。**

- 只在 `body --from-manifest` 的替换模式报告：对每个 id，用 `roundBlocks` + `rankRoundBlocks(..., 1, ...)` 找出被排为「latest 1」的轮次；若本次替换改变了该轮内容（同标签配对、`blockContent` 不同），在报告加一行 `#ID replaced the newest review round **LABEL** (lines/bytes old → new); the stamp is kept`，并在 `items[].blocks` 增加 `replacedNewest: [{label, lines, bytes}]`。
- 只报告，不拒绝、不加 manifest 字段；删除/清空已有 `allowRemove` 闸门不变。
- 单条 `body --body-file` 不在本轮（同根因，但 #215 的复现是 manifest；单条的 W280 已可见）。

**验收。**

1. 三块正文、最新块被同标签同行数替换 → 预览与应用都含 `replacedNewest`，`check --strict` 不变。
2. 替换旧轮、新增块、无变化 → 不报告。
3. 同标签重复导致排名不唯一 → 不猜，只在 `blocks.renamed` 等既有字段报告。

## 7. P2：#330 `expunge --to` 解析

**问题。** `resolveExpungeDestination` 先 `resolve(target)`，词法折叠 `..`；文件系统会先解析软链再 `..`。实测 `link/../x.md` 在 CLI 记录到 `work/project/x.md`，而 shell/`realpath` 指向 `store/x.md`。记录基准（台账 realpath 目录）保持不变，避免破坏既有 marker 与跨视图解析。

**决定。**

- 解析父目录时不预先规范化：取原始 `dirname(target)`，相对路径拼成 `cwd + sep + parentRaw` 后 `realpathSync`；`basename` 只取文件名。父目录仍是软链时按其真实目录写入，记录仍相对台账 realpath 目录。
- `--help` 与 `writing.md` 写明：`--to PATH` 从进程当前目录展开（`..` 按文件系统解析）；marker 相对台账 realpath 目录记录。
- `check` 的解析保持与写入同一基准；W287 语义不变。

**验收。**

1. 软链台账夹具 `link -> store/real`：`--to link/../out.md` 的预览记录路径与文件系统 `realpath` 落点一致；apply 后文件在预期目录。
2. 不带软链的普通 `--to out.md`：落点（cwd）、marker、`check` 输出与修复前逐字相同。
3. 目录软链 `outdir -> elsewhere`、`--to outdir/x.md` 行为不变。

## 8. P2/P3：#329 规模可视、#159 批量追加

### #329

- 预览与 apply 回执在 `N >= 2` 时首行改为 `… N of M closed row(s) → PATH (K remain; +bytes, creates the file|appends)`；`N = 1` 输出逐字不变。
- JSON `target` 增加 `closedRows`、`remaining`；`check --json` 的 `expunged[]` 增加 `rows`（目标第一张表的数据行数，读前 256 KiB，未完整计数时省略）；当 `closed == 0` 且目标行数 > 0 时，`check` 增加一条 note：`the closed table is empty; expunged targets hold N row(s)`。
- 不加 `--bulk`、`--all-closed`、`--undo`；小批量输出不变。

验收：63 行夹具显示 `63 of 63 (0 remain)`；`check` 显示目标 63 行；单行 expunge 输出与前次逐字相同；无 expunged 记录的台账 check 输出不变。

### #159 批量追加

**命令。** `body FILE --append --from-manifest PATH`。manifest 仍是 `{items: [{id, file}]}`；拒绝 `--before`、`--occurrence`、`--drop-criteria`、`--allow-archived-drop`、id 位置参数；`--if-unchanged` 仍拒绝（令牌绑定台账、manifest、条目与候选）。只接受「开放、唯一属主、已有唯一正文块」的 id；空白条目为 no-op，全空白不签应用命令。

**实现。** 从 `planBodyReplace` 的 append 分支抽出纯函数 `planAppendEdit(base, idText, incoming, services)`：输入原始 `lines`、`ledger`、该 id 的正文块、`nextStampSeq`、`today`；输出 `{at, inserted: string[], stampCounts?, relabeled?}` 或具名拒绝。单条 append 改为调用它并 `insertBlock`，行为逐字不变。批量对每个条目用**原始**行与原始 ledger 调用同一函数（各 id 正文互不相交），按 `at` 降序一次性拼接一个候选；任何一项拒绝则整条命令零写。最终候选仍过完整 `gateCandidate` 与守恒证明。

**令牌。** `manifestPlanTokenOf` 的 payload 在 append 模式增加 `options.mode: "append"`；replacement 模式不增加字段，既有 replacement 令牌不失效。append/replacement 换票 exit 4。

**验收。**

1. 两条 append 的批量字节等于两次单条 append 顺序执行。
2. 第二项重复标签/截断判据/无正文 → 整条命令 exit 2/3，台账与归档字节不变。
3. append 预览的令牌用于 replacement、或反之 → exit 4。
4. 同一天两次批量 append：`issuemd:seq` 连续递增且不重复；跨日复用预演令牌仍写审阅时日期（v2 语义不变）。
5. 条目文件在预演后被修改 → exit 4，`--json.retry.inputs` 给出 expected/actual/read。
6. Windows 的 manifest 安全读取拒绝不降级；现有 `body --from-manifest` 替换用例全绿。

## 9. 验证与交付

- 每片：定向测试 + `npm run typecheck`；合入前一次 `TZ=UTC ISSUEMD_REQUIRE_BASE=1 npm test`、`npm run golden`、win32 模拟定向。
- 有意的文本变化（多行 expunge 首行、check 空表 note、close 拒绝文案）逐条确认零副作用后按保真流程重录；不改冻结用例来掩盖行为变化。
- 合入 `main`、`npm run build`、按 owner 本轮授权推送 `origin/main`，并记录 CI（Linux + 真实 Windows）。
- 更新 `docs/handoff/handoff.md`；不写死 commit hash。
- 真实台账只读；本机缺测试者归档属预期。

## 10. 独立审阅处置

### 10.1 第一份审阅（§1–§5）

**B1（读集捕获点）采纳并修正。** 见证必须在 `executeWrite` 进入 `openWriteSnapshot` **之前**、每次 attempt 开头捕获一次；`loadWritable` 在打开期间就调用 `inputsRefusal`，此时 `context.reads` 为空会让正确的 `S-I` 被判成 inputs changed。捕获后按 `flag+spec` 去重，重规划 attempt 重新捕获。规划结束后再捕获一次，若与第一次不同则以 `plan-changed` exit 4，不打印绑定未读状态的令牌。

**I2（归档路径）采纳。** 不用 `archiveNameHint`（失败时返回占位符）：命令声明的读集解析必须与规划器实际读的是同一路径；实现时抽一个 `archiveLocationFor(ledgerPath)`（基于 `archiveNameOf`/目录项真实解析）并带 `problem` 哨兵，`absent`/`ambiguous`/`unreadable` 都是见证的一部分。

**I3（锁内重验接缝）采纳。** `lockedWrite` 增加 `beforeWrite?: () => CliResult | undefined`，在 `withLedgerLock` 内、`writeAtomically` 之前运行；返回 refusal 即 `retryPreview(..., "plan-changed")`。frames/target 分支在既有锁内回调里用同一比较函数。不用 `stillOwned` 的 `false`（那是 lockLost）。

**I4（bigint 身份）采纳。** 读集见证用 `lstatSync(path, { bigint: true })` 的 `dev/ino` 与 ns 级时间，序列化为字符串，避免 Windows 64 位 inode 丢精度。

**I5（闭项判据路径）采纳。** `close FILE ID --criteria B` 在**已关闭**行走 `planClosedRow`，同样要 `requiresFullToken`；条件是提供的判据与当前 cell 不同（代码已有 `sameState`）。`--replace-archived-criteria` 同路径。

**I6（精确谓词）采纳，取代「任一显式判据旗标」。** 破坏性 = `(v["drop-body"] && block != null)` 或「提供的判据文本 ≠ 当前 cell」。`--criteria-from-body` 提升出的文本等于当前 cell 时不算破坏性（与默认 close 等价）。批量 closes 的 `Pick` 必须带上该字段，按 step OR 汇总；`change.unchanged` 的计划不设要求。

**I7（语料与迁移）采纳。** `sync --expunged` 的 inputs 段不被 golden 归一掩码；预演 21 例、直接 16 例、裸 S apply 4 例会变，`tests/write/write-executor.test.ts` 的 `normalize` 与 round-73 差分也要改。计划中单列：更新活测试（`tests/check/missing-ids.test.ts` 用截断 S、`tests/close/close-batch.test.ts` 的裸 S 应用）→ 全量测试确认 → 只按 `--only/--source` 重录受影响用例 → `verify` 确认仍计入 verified → 差分归一器改为只掩码 identity 段（inputs 段保留）。`0f31d98093a04d50` 等冻结用例若属「有意行为变化」按保真流程重录并留证。

**I8（签名与读法）采纳。** `writeAtomically` 的 `expected` 带 `sha256`，所有直接调用点同步更新；只保留 **pre-rename** 一次内容读（安全相关），stat 作预筛，避免三次整读。内容摘要用 `sidecar-write.ts` 已有的分块 `digestFile` 思路（不跟随链接），而不是整文件 `readFileSync`。`readRaw` 继续跟随链接（台账已 realpath），窗口与 #277 一致，spec 不宣称关闭。

**I9（`--if-plan`）采纳。** 只有 `--if-unchanged` 会设 `context.gate`；`--if-plan` 的计划令牌已绑定操作，不因裸 S 被误拒。`gate.legacy` 走 `inputsRefusal` 保留旧构建文案；`change.unchanged` 不触发。

**I11（`--ids` 接线）采纳。** `--ids` 加进 `OPTIONS` 与 `COMMANDS.sync.options`；`v.ids != null && !v.expunged` → exit 2；校验放在「无候选」早退之前；令牌绑定**集合**而非拼写（用 `parseIdRanges` 规范化后写入操作摘要，或把规范化集合放进 `readSet` 声明）。

**I12（文档）采纳。** `docs/spec.md:411-413`、`:502`、`:734` 与 `writing.md`、`--help` 同步；`sync --expunged` 预演 JSON 新增 `inputs` 字段要写明。§3 措辞改为「旧的 S-I 一律不匹配（摘要模式变了），需重新预演」。

**M13（Windows 见证限制）采纳。** spec 写明读集见证在 Windows 上只保证存在性/大小/mtime 级别；同大小替换属于 #277 边界。

**M14（批量文案等）采纳。** 批量 close 的拒绝文案不说「无预览直接关闭」。`read:` 伪输入在 `retry.inputs` 里以 `read:archive` 呈现，错误文案单独措辞。

### 10.3 实现终审后的裁定（优先于 10.1–10.2）

- **读集见证不再用 inode 编码进令牌。** 黄金重放证实，明明同样的归档字节，新临时文件的 inode 和时间戳让预演不稳定。令牌绑定完整内容摘要或明确的缺失状态，bigint stat 只用于同一执行中比较路径身份；预演结束及锁内发布前再用流式摘要复核。读取失败、有效帧证据损坏或已知归属不符不同于确认缺失，退休拒绝；确认缺失仍遵循既有选择规则。普通读命令不做此重读；这不是非协作写者的跨文件原子事务。
- **#329 的「小批量不变」有可测边界。** 至少十行，或至少两行且超过关闭表物理行的一半时，写回执给出规模，也保留受影响 ID。历史检查仅在完整识别受支持的生成表时给出行数；仍有无法解析的关闭表行，不称为空。
- **#330 在 Windows 遇到目录别名后还有 `..` 时拒绝而不猜。** 普通路径与记录基准不变；POSIX 逐段解析后以文件系统身份核对。Windows 写入的共享冲突重试也覆盖最后摘要读，重试必须重过完整守卫。
- **#159 附加了候选守恒。** 批量拒绝覆盖选中 ID 的其他闭、开或不可读区间，拒绝会溢出原正文的 HTML/注释块，并比较 retained archive 与有效引用。使用已有 v2 的独立模式摘要；跨预演的失配报 `plan-changed`，不会为了在旧不透明摘要里恢复某个期望条目而引入新令牌版本；锁内确认单个输入变化时点名输入。Windows 继续使用现有 manifest 安全读取拒绝分支。

### 10.2 第二份审阅（§6–§10）

**B1（#330 解析）采纳并改方案。** 不可用 `realpathSync(rawDir)`：macOS 上 Node 24 返回词法结果，Bun 1.3.14 两种拼写都返回词法结果。改为**逐段遍历**父目录：按 `/` 拆段，遇到符号链接就替换成其目标继续，`..` 在已解析的目标上回退（与内核语义一致）；最终文件名单独保留，既有「最终目标是符号链接则拒绝」不变。测试必须覆盖 Node 与 Bun、相对与绝对拼写。若在任一运行时不稳，则退化为**拒绝**含 `..` 且父路径含符号链接的 `--to`（exit 2，指名改用 `realpath` 后的路径），不猜。

**I1（#215）采纳并收窄。** 只比较「最高 seq 的整轮」：`roundBlocks` + `rankRoundBlocks(..., 1, new Set())`，取 `keep` 值为 `latest 1` 的全部块（同一 append 写的同 seq 块是一轮），比较需**含子块**（该轮跨度内全部文本），头标签相同不算相同。印章只在匹配块确实保留了原印章时才能说 `stamp kept`，否则只报改写。配对按原跨度/明确 occurrence，不猜。`items[].blocks.replacedNewest` 只出现在有变化项，保留 `added/removed/renamed`。

**I2（#329 计数）采纳。** `N`/`M` 用**物理行**：`M` 是移动前已关闭表的物理行数，`N` 是本次移走的物理行数，`remaining` 是移动后仍在台账里的已关闭物理行数。`check` 的 `rows` 只在能确认「生成头 + 完整表 + 终止行或已验证 EOF」时给出，读前 256 KiB、循环短读、不跟随链接；否则省略该键（保留 W287 advisory 行为）。多个目标去重后再汇总；单行 JSON 保持逐字不变（新键只在多行情形）。

**I3（#159 预览与令牌）采纳。** 追加走**受门禁的** ledger-only 预览（不复用 replacement 的 `ungatedPreview`），复用 `--dry-run` / `--if-plan` 二选一与 `manifestPlanTokenOf`；`--if-unchanged` 仍拒绝。追加的注入标题与印章用 `snap.dates().given ?? today`，不只用于哈希。全空白时不出令牌、不生成 `nextCommand`。跨模式换票在重规划到达比较时 exit 4；不承诺不可达路径的 exit 4。

**I4（#159 提取尾巴编辑）采纳。** 抽取纯函数保留现有全部校验：围栏检查、`currentLabels`、判据后折叠、日期标签注入、`unusedReviewLabel` 改名、incoming 判据标签拒绝、盖章前 `appendedDuplicate`、incoming 印章剥离、惰性 seq 查询、stop 头保护回执、盖章后的判据 occurrence 与新边界提示。`--before` 的锚点/occurrence/句子拒绝只留在单条路径，批量拒绝。批量仍要求唯一规范 id 与唯一开放正文（空白项也要求）。seq 按 issue 独立；对原始行规划时两个不同 id 可以都拿 seq 1，这是正确的。归档最大 seq 查询按 id 惰性，若承诺「不重复」则读集绑定归档（并入 §3 的读集机制）。

**I5（#159 引用定义冲突）采纳，且这是既有缺陷。** 证明逻辑会剥掉全部选中正文，只拿新增定义与剩余部分比较；新增定义与选中正文里已有的定义冲突时，Markdown 的第一个定义生效，会让未改动引用静默改指向。追加必须拒绝：新增定义与任何**现存有效定义**（含选中正文内）冲突、或新增定义彼此冲突 → exit 2，指名标签与行号。该拒绝也适用于 replacement（同一缺陷），作为独立回归用例。

**I6（重录风险）采纳。** 只在 `record --only/--source` 后确认受影响用例仍计入 `verified`；已退役用例不能借重录覆盖，改为保留旧契约或先补活测试。点名风险：多行 expunge 的 `b4efd941e60c2911`/`da2e2137b077f08e`/`3d11216c3f5ae61b`、单行 JSON 的退役例 `209b0f507a3347a8`、W287 的退役例 `8ec15262be464c28`、裸 close `0f31d98093a04d50`、裸 sync `1817ac66581d1011`/`30fab05db3007f4e`；`tests/archive/expunge-to.test.ts` 的精确对象断言需同步更新。`expunge-to.test.ts` 能精确改的就改断言，不重录。`#215` 只影响有轮次改写的成功替换，不整批重录。

