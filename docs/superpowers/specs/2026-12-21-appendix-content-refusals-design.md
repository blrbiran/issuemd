# 附录有歧义时：先说结构，再说内容（第十五轮）

日期：2026-12-21。承接第十四轮规格 `2026-12-20-appendix-one-reading-design.md`（规则 A 读照常认、规则 C 写只在提交处拦一处、规则 B 原因只说一次）。本轮修测试者 #441、#442，以及分析时查出的 N6、N7。

## 0. 问题（均已在 main 上复现）

- **#441**：附录有歧义（两个结构附录，或唯一附录被注释/`<div>`/`<pre>` 遮住），同时有一条真正损坏的关闭复核帧时：`close --notes-to-archive`、`compact --close-notes`、`close --note` 报 W273，`compact --closed-records` 却报附录门的句子；`sync --fix-hashes` 报 W273 并拒绝，正文里的 hash 也不修。
- **#442**：第十四轮规格 §2.1 要求删掉的两处「附录不止一个」判断仍在：`expunge` 遇重复附录报「generated anchor, heading or fence does not match its owner」（像证据损坏）；`sync --appendix-strays` 遇重复附录以 `ambiguous-appendix` 跳过、exit 0，遇遮住的附录却 exit 3。遮住附录时 `expunge` 还报「no verified owner-body link」（见 N6）。
- **N6（本轮查出，读路径）**：附录标题被 `<pre>…</pre>` 或注释包住时，`show` 对一条默认关闭（记录在伴档）的 issue 显示「(closed, no body kept)」，正文实际完好地在伴档里；`check` 不报。原因：已关闭记录在内存里展开回附录指针（`expandRecords` → `insertAtAppendixTop`），落点在附录标题之后，正好在遮挡块里面，指针被当成隐藏内容。expunge 的「no verified owner-body link」同根。
- **N7（本轮查出）**：`expunge 1` 会被 #2 的损坏复核帧挡住（它取 `problems[0]`，不分号），而 `close 1 --note`、备注外移、`compact` 都只看本号与无主的问题。

## 1. 根因

第十四轮把附录写入的拦截收到提交处，这要求写入方要么规划成功走到提交，要么失败的理由与附录无关。本轮四个问题都是这个前提被打破：

1. 规划时读附录**内容**发现了真问题（复核帧损坏、证据格式），抢在提交之前拒绝。两个原因都真，先说的那个不对：结构问题的下一步多半能自动完成（adopt 合并；我们验证过 adopt 在有损坏帧时照常合并，合并后写入方再报 W273），而且合并会挪行号，先报的 W273 行号随即过时。
2. 残留的「恰好一个附录」判断（规格写了，代码漏了）。
3. 读模型的落点没有考虑遮挡（N6）：读路径照常认（规则 A）的前提是展开的指针可见。
4. 同一条「本号范围」规则在 5 处各写一遍，有一处写错（N7）。

## 2. 设计

### 2.1 先说结构，再说内容（规则 D，一处）

`ledger.ts` 新增 `appendixContentRefusal(ledger, text)`：附录有歧义（`writableAppendix(ledger)` 给出 problem）时返回门的句子，否则返回 `text`。它只用在**读附录内容得出的写入拒绝**上，调用方只有两类：

- 关闭复核历史的写入方（§2.2 的 `closeNoteHistoryRefusal`）；
- expunge 证据校验的拒绝（`expunge-evidence.ts` 的 `refuse`）。

不选「两个原因都报」：W273 的行号在合并后失效，且违背规则 B。不选「每个写入方在规划前问门」：会不会碰附录取决于数据（这个号有没有证据、有没有备注），不能静态声明，也退回第十三轮的多处问门。

`closeNoteProblemText` 现有的「帧标题被遮住时先问门」分支并入规则 D（它本来就是规则 D 的特例）；`closeNoteProblemText` 本身只负责说明 W273 / 解除遮挡，不再问门。`sync --fix-hashes` 不写附录，它的拒绝不走规则 D（§2.3）。

### 2.2 复核历史的「本号范围」收成一个函数（修 N7）

`close-notes.ts` 新增 `closeNoteHistoryRefusal(ledger, inventory, inScope, moves)`：取第一个「无主或 `inScope(id)`」的问题；`moves`（写入方会搬动或删除帧）时再按位置判一次：范围内有帧落在损坏历史的保护区里（`damagedHistoryStart` 及其后，与提交门同一条位置规则），就以第一条问题拒绝（审阅重要 2：原来规划器放行、提交门报含糊的「conservation check failed」）。没有则 `undefined`；有则 `appendixContentRefusal(ledger, closeNoteProblemText(ledger, problem))`。调用点改为它：

| 调用点 | 范围 |
|---|---|
| `compaction.ts` `planCloseNoteArchive`（备注外移、`compact --close-notes`） | `inScope`（选中的号） |
| `write/planners/close.ts`（`close N --note`） | `N` |
| `closed-record.ts` `collapseRecord`、`renumberLaterNotes`（`compact --closed-records` 的跳过理由） | 该号 |
| `expunge.ts` | 选中的号（N7：原来是全部） |
| `close-workflow.ts`（关闭开放项时带 `--note` 或判据条目帧；审阅重要 3，原来另有一句「ambiguous for this ID」） | `N`，不搬帧 |

搬帧的是备注外移、`compact --close-notes`、`collapseRecord`、`renumberLaterNotes`、expunge；`close --note` 只在末尾追加（门允许），不按位置判。

提交门 `closeNotesPreserved` 对 expunge 原来「有任何问题就拒绝」（阻断 1），改为只看被删号与无主的问题；别号的损坏照常由按位置的保护区检查把关。

### 2.3 `sync --fix-hashes`：损坏的历史只读，不挡正文

执行器的写入门 `closeNotesPreserved` 已经定义了「损坏历史的保护区」（dogfood #202）：从第一个问题之前最近的完好边界（附录标题，或不含问题的完好帧/归档的结尾）到文件末尾，必须逐字不变；第一个问题不在任何附录里则一律拒绝。现在 `--fix-hashes` 一见问题就拒绝，比门还严，而修正文 hash 与附录历史无关。

改为同一条规则只写一处：把保护区起点抽成 `close-notes.ts` 的 `damagedHistoryStart(ledger, inventory): number | undefined`（`close-note-protection.ts` 引用 `close-notes.ts`，放在后者避免循环；入参接受门过滤后的清单）（`undefined` = 第一个问题不在附录里），`closeNotesPreserved` 与 `--fix-hashes` 共用。`--fix-hashes`：

- 起点存在：起点及其后的 hash 逐个跳过，理由 `close note history is damaged (W273 at Lx)`；之前的照常修。计划不碰保护区，门放行。
- 起点不存在（问题在附录之外，比如正文里没闭合的围栏把附录吞了）：照旧以 W273 句子拒绝，exit 3。

「只跳过含问题的那个附录」不够：损坏帧的载荷可以伪造出第二个附录（现有测试 `fix-hashes refuses W273 even if payload introduces another appendix`），所以必须到文件末尾，与门一致。

附录有歧义时，附录行原本就按条以 `ambiguous appendix (see W266/W262 in 'issuemd check')` 跳过（第十四轮 H2）；同时在保护区内的行报歧义理由（先结构后内容）。

### 2.4 已关闭记录的展开落点避开遮挡（修 N6 与 #442 的遮住分支）

`closed-record.ts` 的 `insertAtAppendixTop` 是展开（读模型）与 `sync --archive-lost`（写）共用的落点。落点规则加一条：若锚点所在的遮挡（注释或 raw HTML 块）延续到下一行，落点顺延到遮挡结束之后（不出这个附录）。顺延到附录末尾仍在遮挡里时：

- 附录门给出 problem（标题被遮住、遮挡延到附录末尾，比如没闭合的 `<!--`）：`expandRecords` 抛 `AppendixRefusal`（门的句子）。写入路径由执行器的 `planRefusingAppendix` 接住，exit 3；读路径 `withRecordsExpanded` 接住，把这些记录记为「读不出来」（`show` 的 W278 式警告、JSON `recordUnavailable`），理由是门的句子——`read.ts` 已有的原则：读不出来就说读不出来，绝不显示为空历史。
- 门没有 problem（标题可见、锚点处起了一个延到末尾的多行注释，极少见）：落在原锚点，行为与今天相同（接受的限制）。

附录清晰时锚点行不在延续的遮挡里，顺延不触发，读写字节都不变。附录被遮住时，写路径也会变（审阅重要 4 指出原稿说反了）：`expandForPlanning` 在任何门之前展开，reopen/close/expunge 对已记录的号在展开视图上规划；新落点让视图可见，抛出的 `AppendixRefusal` 由执行器的 `planRefusingAppendix` 接住，最终仍由附录门 exit 3。间接调用链 `mergeBlocker → mergeRecord → expandRecords`（check 的 W278 mixed-record 建议、`show`）：`mergeBlocker` 只是建议文字，附录有歧义时直接返回 `AMBIGUOUS_APPENDIX_SEE`（「ambiguous appendix (see W266/W262/W292 in 'issuemd check')」，`--fix-hashes` 的跳过理由同用这一句），不复述门的整句（规则 B）。

`show` 的说法（审阅重要 5）：「记录读不出来」分两种。伴档的问题照旧标 W278、建议从 git 恢复；附录被遮住时只给门的句子，不标 W278、不建议恢复伴档。正文处不再落到「(closed, no body kept)」，改为「(closed; its closed record cannot be read; see the warning on stderr)」——伴档缺失的老情况同样受益（原来也会误显示为「no body kept」）。`list --with-body` 照旧不报（接受的限制，见 §3）。

展开视图上的行号（审阅次要 6）：`record-source.ts` 用 `registerLedgerView(view, file)` 登记视图来自哪份解析结果，`writableAppendix` 在视图上被问时行号取文件的（它本来就有「行号优先取 source」的逻辑）。这样规则 D 与第十三轮 reopen 的问门在已记录的号上都报文件行号，与 `check` 一致。

### 2.5 删掉两处残留（#442）

- `expunge-evidence.ts` `evidenceRanges`：删 `appendices.length !== 1 ||`。证据按位置归到它所在的附录（现有 `appendixAt` 游标）。
- `write/planners/appendix-strays.ts`：删 `singleAppendix` 与 `ambiguous-appendix` 跳过理由（JSON `appendixStrays.skipped[].reason` 少一个取值；公开面当前无用户）。重复附录与遮住的附录走同一条路：照常规划，提交处由门拒绝 exit 3。

### 2.6 矩阵回归：钉住规则，而不是一条条补

`tests/cli/appendix-ambiguity.test.ts` 新增矩阵：附录写入方 × 4 种歧义（重复、`<div>`、`<pre>`、注释）× 2 种内容（完好、该号有一条损坏复核帧），断言 exit 3、stderr 是门的句子、不含 W273、文件不变。写入方：`close --notes-to-archive`、`compact --close-notes`、`compact --closed-records`、`close --note`、`close --keep-body`（开放项）、`reopen`、`prune --to-archive`、`expunge`、`section --retire`（附录 H3）、`sync --appendix-strays`（有散落文字时）、`body --move-evidence`。需要写伴档的在 win32 模拟下跳过（`archiveWrites`）。另加：重复/遮住附录下 expunge 带移动证据（#442）；`show` 在 `<pre>`/注释遮住时读到伴档正文、遮挡延到末尾时报读不出来（N6）；expunge 不被别号的损坏帧挡（N7）；`--fix-hashes` 在有损坏帧时修正文、跳过保护区，问题在附录之外时仍拒绝（§2.3）。

## 3. 不做

- 把已关闭记录做成解析模型里的一等数据（不再展开成文本再解析）：能从根上消除「落点」一类问题，但所有读路径都按文本读指针，等于大重构，换来的只是歧义附录的边角情况。
- 写入方各自声明会不会碰附录、规划前统一问门：见 §2.1。
- W278 未标注的复核指针（`compaction.ts`、`collapseRecord` 两种措辞）并入 `closeNoteHistoryRefusal`：与本轮问题无关，留作以后。
- `list --with-body` 遇读不出来的已关闭记录不报（伴档缺失时今天也一样）：它是批量读取，提示另议。
- `--fix-hashes` 在问题位于附录之外时也只读一段（例如所在正文块）：正文里出现损坏帧签名很少见，门也拒绝这种情况；保持拒绝。

## 4. 兼容与验证

- 行为变化：§2.1 歧义 + 损坏时四个写入方改报门的句子（exit 3 不变）；§2.2 expunge 不再被别号的损坏挡住；§2.3 `--fix-hashes` 有附录内损坏时 exit 3 → 0（正文修、保护区跳过）；§2.4 遮住附录时 `show` 读到正文，或明确报读不出来；§2.5 重复附录下 `--appendix-strays` exit 0 → 3、expunge 改报门的句子。
- 现有测试中需要改判据的：`close-note-protection.test.ts` 的两条「fix-hashes refuses/blocks」改为「修正文、跳过保护区、文件历史逐字不变」。
- 黄金：预计 `sync --fix-hashes` 遇损坏帧的用例 exit 3 → 0；其余以 `golden.mjs audit` 为准，逐例审计后 `record --rebless-retired`，cases/inputs 不变。
- 门禁：定向测试、全量、win32 模拟、黄金、增长门禁、三份真实台账 `real-ledger-probe` 与 `adopt --dry-run` 逐字不变。

## 5. 规格审阅后的修订（1 阻断、4 重要、3 次要）

独立审阅子代理读代码并用探针验证。处理：

- **阻断 1**（提交门对 expunge「有任何问题就拒绝」，只改规划器修不了 N7）：采纳，按同一范围收窄（被删号或无主的问题），没有像审阅建议的那样整条删掉——被删号自己的损坏仍应在门上拒绝。N7 测试含真实落盘。
- **重要 2**（门按位置判，本号范围不够）：采纳审阅推荐的做法，`closeNoteHistoryRefusal` 对搬帧的写入方加按位置判断，与门共用 `damagedHistoryStart`（§2.2）。
- **重要 3**（漏了 `close-workflow.ts` 的调用点）：采纳（§2.2 表）。
- **重要 4**（§2.4 写路径前提不成立；`mergeBlocker` 间接调用链）：采纳，改写 §2.4；`mergeBlocker` 遇歧义附录返回短引用。
- **重要 5**（`show` 的 W278 标签、恢复建议、「no body kept」占位）：采纳（§2.4）。`list --with-body` 不报，列入 §3。
- **次要 6**（展开视图上的 W266 行号与 check 不一致）：采纳，改在 `writableAppendix` 一处，让所有在视图上问门的地方受益（不止规则 D）。
- **次要 7**（「同一遮挡」的定义）：实现用逐行掩码（锚点行与下一行都被遮），相邻两块连着顺延、结果仍可见，无害；规格措辞改为「锚点所在的遮挡延续到下一行」。
- **次要 8**（`damagedHistoryStart` 入参与门一致；`--require-complete` 的汇总不说 W273）：前者已按过滤后的清单实现；后者不改：逐条跳过理由已写明 W273。

## 6. 代码审阅后的修订（0 阻断、3 重要、3 次要）

独立代码审阅子代理读 `git diff main...HEAD` 并用探针验证，结论是没有让写入改动冻结历史、归档载荷或歧义附录的回退。处理：

- **重要 1**（文件末尾多一个空行时，未闭合的 `<pre>` 仍把展开的记录吞进去，`show` 又显示「no body kept」）：采纳。`recordLanding` 改用解析后的行（掩码按它索引；`parse` 会丢掉末尾空行），补测试。
- **重要 2**（按位置判断漏掉「帧尾正好是边界」的帧，用户又看到「conservation check failed」）：采纳，条件改为 `note.end >= start`（帧与保护区有交集），补一条只有修复后才通过的测试。
- **重要 3**（被删号自带备注时，门里的 `reservedIds` 不一致，N7 仍被拒）：采纳。expunge 分支把被删号的保留号一并过滤，补测试（含真实落盘）。
- **次要 4**（expunge 的规划与门算边界的输入不同：门用过滤后的清单）：接受。修了重要 2 后已知场景一致；不一致时由门拒绝，门的说法里本来就带 W273 与修复提示。另一个接受的近似：搬帧的写入方按「范围内的帧」判位置，不区分这次搬哪几条（例如 `--keep-latest 1` 留下的那条在损坏之后也会让整条拒绝），说法仍是那条损坏的 W273。
- **次要 5**（`mergeBlocker` 在 check 里多解析一次）：采纳，可选地接收调用方已解析的台账。
- **次要 6**（只读的 `show` 警告里带门句子的「, then retry」）：采纳，读路径去掉这一截。

黄金：对 main 审计 3 例 × 2 平台，均属预期：`sync --fix-hashes` 遇附录内的损坏帧 exit 3 → 0、正文 hash 包好、保护区那行跳过（2 例）；`expunge 5` 仍 exit 3，原因由「#1 的损坏」（与 #5 无关）变为一条无主的损坏帧（1 例，N7 的范围）。cases/inputs 逐字节不变。
