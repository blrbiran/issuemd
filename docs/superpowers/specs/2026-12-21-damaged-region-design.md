# 损坏历史的保护区：一处定义、一处执行、看结果不猜（第十六轮）

日期：2026-12-21。承接第十五轮规格 `2026-12-21-appendix-content-refusals-design.md`（§2.2 复核历史的范围规则、§2.3 `--fix-hashes` 与门共用保护区）。本轮修测试者 #445、#447，以及分析时查出的 N8。#446 不改行为（§4）。

## 0. 问题（均已在 main `28ee2d9` 上复现）

- **#447（P2）**：唯一可见附录里，#9 的手写损坏复核帧之后放着 #2 已外移备注的指针块。
  - `compact --closed-records --ids 2` dry-run 与应用都 exit 0，把保护区里的指针块搬走（折叠进记录）；损坏帧仍在，`check` 只剩 W273。保护区（`damagedHistoryStart` 到 EOF）本应逐字节只读。
  - 同一台账上，#3 的备注帧在损坏**之前**（中间隔着归档，边界是 #3 归档的末行）：`close 3 --notes-to-archive --keep-latest 0` 与 `compact --closed-records --ids 3` 都 exit 3，只报「conservation check failed: the close note history would change」。搬动全在边界之前，按 W273 的规则（「写入可以在边界之前插入、改动」）本应放行。
- **N8（本轮查出，与 #447 同根）**：保护区里的 **body 指针**（`kind=body`，`prune --to-archive` 留下的）同样被 `compact --closed-records --ids 2` 搬走，exit 0。测试者建议的修法（`closeNoteHistoryRefusal` 的位置预测把备注指针也算进去）覆盖不到它。
- **#445（P3）**：整帧被 `<div>`/`<pre>` 遮住的完好复核帧，`check` 只报 W292（不报 W273，第十四轮起由 W262/W292 点名）；但写入回执写 `note: existing W273 left unchanged (L65)`，`sync --fix-hashes` 把其后的附录行以 `close note history is damaged (W273 at L65)` 跳过。

## 1. 根因

保护区的**定义**只有一个（`damagedHistoryStart`），**执行**却有两处，且两处都不完整：

1. **提交门**（`closeNotesPreserved`）比较「写前 / 写后」两份台账，从边界到 EOF 逐字节不变。但它比较的是 `judged` 视图：`compact --closed-records` 传 `judged = { source: 原文, candidate: 原文 }`（记录折叠前的候选就是原文），门实际比的是原文对原文，等于没查。这个写入方的自证 `collapseProblem` 只证往返（展开记录后指针一个不少），不证保护区。
2. **写入方的预测**（第十五轮 §2.2 的 `moves` 分支：`inventory.notes.some((note) => inScope(note.id) && note.end >= start)`）按「会搬哪些东西」推断会不会碰保护区。它只列了内联帧，漏了备注指针（#447）和 body/criteria 指针（N8）；以后写入方每多删一类东西，就会再漏一次。
3. 另外，门比较 `reservedIds` 用 `JSON.stringify`，**按顺序**比较。#3 的帧变成指针后在清单里的顺序变了（帧在问题之前收集，指针在之后），集合没变，门判为「历史改变」，给出含糊的通用句（#447 第二个现象）。
4. #445：回执和 `--fix-hashes` 各自把 `problems` 一律称为 W273，没有复用「这条问题由谁点名」的判断（`closeNoteProblemText` 已有，但只给拒绝用）。

## 2. 设计

### 2.1 一个函数回答「这次写入改没改保护区」（规则 E）

`close-note-protection.ts` 新增：

```ts
/** 这次写入改动了损坏历史的保护区时，返回划定保护区的那条问题（第一条）；没有损坏或保护区原样时为 undefined。 */
export function damagedRegionChange(before: Ledger, after: Ledger, removed?: ReadonlySet<string>): Problem | undefined
```

内容就是今天 `closeNotesPreserved` 里「有问题时」的那一半，原样搬出：问题列表平移后相同、`finalNewline` 相同、边界行对齐、边界所在附录不缩短、边界到最后一个非空行逐字节相同（可以在其后、尾随空行之前追加一个块）、遮挡与归档上下文相同。`removed`（expunge 拿走的号）只用于选边界：这些号的帧末行不能当边界，因为写后它们不存在。

返回**问题**而不是布尔值：调用方据此说出唯一的原因（`closeNoteProblemText`：真损坏说 W273，被遮住的帧说怎么解除遮挡）。

`closeNotesPreserved` 改为「历史并集证明 && 没有保护区改动」，内部调用它；对外语义不变。历史并集那一半拆成 `closeNoteHistoryKept(before, after, expunged?, lostNotes?)`（并集、保留帧逐字节、标签、`reservedIds`、不新增问题），供提交门在 `judged` 视图上单独调用。

### 2.2 提交门：保护区一律比较磁盘原文与实际写出的文件

`cli-commit.ts` 的复核历史检查改为两步：

1. **保护区**：`damagedRegionChange(diskSource, writtenParsed, expunged)`，**不看 `judged`**。有改动时拒绝，exit 3：`issuemd: refusing to write; ${closeNoteProblemText(diskSource, problem)}`；真损坏时后接现有的 `damagedHistoryHint`（说明可以写哪里、常见原因）。
2. **历史并集**：照旧在 `judged` 视图上跑（`appendedNote` 的 strip 证明、批量帧证明、普通写入），但只调 `closeNoteHistoryKept`，不再重复保护区检查。失败时仍是现有的 `closeNoteRefusal` 通用句。

`judged` 存在的理由是记录折叠后，历史并集要在折叠前的形态上证明（记录里的指针在伴档里）；保护区是**文件字节**的性质，没有理由在折叠前的形态上判断。原型验证（本机 dist）：

| 场景 | 今天 | 磁盘原文对写出文件 |
|---|---|---|
| `--ids 2` 搬走保护区里的备注指针 | 放行（bug） | 拦住 |
| `--ids 2` 搬走保护区里的 body 指针（N8） | 放行（bug） | 拦住 |
| 损坏台账上 `close 1` 默认关闭（生成记录、删正文） | 放行 | 放行 |
| 损坏之前 #3 的帧换成指针 | 误拒 | 放行（剩下的拒绝只来自 `reservedIds` 的顺序） |

**性能**：`damagedRegionChange` 在写前没有问题时立即返回（写前清单按 `lines` 缓存，门本来就算过）；有损坏时每次写多一次写后清单与 `archiveInventory`，O(n)。健康台账零额外开销。

### 2.3 写入方：不预测位置，检查自己的结果

> **§6 修订**：下表只保留 `compact --closed-records`（逐号跳过）一处写入方自查；其余写入方交给提交门，`closeNoteMoveProblem` 只证历史。保护区起点改为边界之后第一个非空行。

`closeNoteHistoryRefusal` 去掉 `moves` 参数，只回答语义问题：本号或无主的历史读不出来（第一条「无主或 `inScope`」的问题）。位置一律由 §2.1 的函数在**写入方自己的结果**上判：

| 写入方 | 检查点 | 失败时 |
|---|---|---|
| `compaction.ts` `planCloseNoteArchive`（`close --notes-to-archive`、`compact --close-notes`、记录折叠里的备注外移） | 生成候选之后，`damagedRegionChange(ledger, 候选)` | `{ error: verb + appendixContentRefusal(closeNoteProblemText(...)), code: 3 }`，与今天 `moves` 分支的说法相同 |
| `closed-record.ts` `collapseRecord` | 折叠全部完成之后（备注外移、判据外移、删指针、改行），比较入口原文与最终行 | `{ skip: ... }`，同上句子；`--ids` 选中时整条 exit 3（现有规则） |
| `closed-record.ts` `mergeRecord`（含 `renumberLaterNotes`） | 同上，入口原文对最终行 | 同上 |
| `expunge` | 只靠提交门（`expunged` 传入作 `removed`） | 门的句子：`issuemd: refusing to write; W273 at …` |

为什么不在 `closeNoteMoveProblem` 里区分：它的五个调用方都把结果前缀成「conservation check failed」，那是「自证失败」的说法；保护区被碰是可预期的用户情形，应在规划阶段用 W273 的句子拒绝。`closeNoteMoveProblem` 仍调 `closeNotesPreserved`，保护区检查在那里只是冗余的自证（规划阶段已拦过），不会再出现在用户面前。

只在写前有问题时才多做一次解析：`if (inventory.problems.length)`，健康台账零开销。

### 2.4 `reservedIds` 按集合比较

`closeNoteHistoryKept` 里改为排序后比较。`reservedIds` 是「被复核历史占用的号」，是集合；顺序来自清单收集顺序，没有含义。

### 2.5 「这条问题叫什么」一处回答（#445）

`close-notes.ts` 新增 `closeNoteProblemName(ledger, problem): { code: "W273" | "W262" | "W292"; line: number }`：标题在 `namedHiddenHeadings` 里时，取 `renderHiddenStructure(...).by.get(line)` 的遮挡块，`raw` → W292、`comment` → W262，行号为遮挡块开头（与 `check` 报的行一致）；否则 W273 与问题行。

- **写入回执**（`cli-commit.ts`）：按码分组，每个码一行，格式不变：`note: existing W273 left unchanged (L67); fix it by hand or see 'issuemd check FILE'`、`note: existing W292 left unchanged (L64); …`。在**实际写出的文件**（`writtenParsed`）上算，行号是写后的行号（§4）。今天用的是 `parsed`，对 `judged` 写入方那是折叠前的形态，行号与写后文件不符。
- **`sync --fix-hashes` 跳过理由**：`close note history is damaged (W273 at L65)` 或 `close note history is hidden from rendering (W292 at L64)`。保护区范围不变：被遮住的帧同样划定保护区（门把它当问题），跳过与门一致。

### 2.6 回归

`tests/cli/appendix-ambiguity.test.ts` 新增第十六轮一节（不新开文件，保护区规则已在这里）：

1. 保护区里的备注指针 / body 指针：`compact --closed-records --ids 2` dry-run 与应用都 exit 3、W273 句子、台账与伴档字节不变；不带 `--ids` 时 #2 以同一句跳过，其他号照常。
2. 损坏之前的帧（边界是其后归档的末行）：`close 3 --notes-to-archive --keep-latest 0`、`compact --closed-records --ids 3` 放行，写后 `check` 仍报同一条 W273（行号平移）。
3. 门本身不可绕过：经测试接缝 `tests/commit-seam.ts` 的 `__commitWithArchiveForTest`，带 `judged: { source: 原文, candidate: 原文 }` 提交一个删掉保护区里指针行的候选，exit 3、W273 句子、零写入（修复前此测试放行）。
4. #445：整帧 `<div>` 遮住时，`status` 回执为 `existing W292 left unchanged (L<开头>)`、不含 W273；`--fix-hashes` 跳过理由为 `hidden from rendering (W292 at L<开头>)`；注释遮住时为 W262。真损坏时回执与理由不变。
5. `reservedIds` 顺序：单元测试，同一集合不同顺序判为保持。

## 3. 不做

- **去掉 `judged`，让门在写出的文件上展开记录再证历史并集。** 那样就完全不信任写入方，但门要自己读伴档展开记录，等于第十五轮否掉的「记录成为一等数据」。数据安全已由 §2.2（保护区一律看实际字节）保证；历史并集由 `collapseProblem` 的往返证明负责。
- **W273 自动修复**（把手写的 `### Close review #N` 改名）。三份真实台账 W273/W262/W292 均为 0。
- **被遮住的完好帧不划保护区**（测试者 #445 的期望之一）：门把它当问题（W262/W292 已点名，下一步是解除遮挡），保护区与门一致；在这里放开，写入会在门处被拒。

## 4. #446：行号的约定（不改行为）

写入输出里的行号，指写入**之后**的文件（之后 `check` 报的行），dry-run 与真写相同；被这次写入移走的东西用输入台账的行号。这已是 `new` 跳号 note（spec「skipped #N (cited at Ln)」）与关闭判据记录（「the criteria items record at Lx-Ly moves with it」）的口径；`existing W273 left unchanged` 符合前者（帧留在文件里）。`docs/spec.md` 把这条写成通用规则（§3.11），回复测试者按设计。

## 5. 兼容与验证

- 行为变化：
  - 保护区里的指针（备注 / body / criteria）不再被 `compact --closed-records` 搬走：exit 3（`--ids`）或该号跳过。
  - 损坏之前、边界之前的备注外移与记录折叠放行（原 exit 3 通用句）。
  - 提交门因保护区拒绝时的说法：从「refusing to write; close note history would change or its boundaries are ambiguous: 问题列表 + 提示」改为「refusing to write; W273 at Lx (#N): …; repair it first (see 'issuemd check')」+ 原提示（真损坏）或解除遮挡句（被遮住）。黄金中凡经门因保护区拒绝的例子会变，逐例审计后重录。
  - 回执与 `--fix-hashes` 对被遮住帧的命名（#445）。
- 验证：typecheck；全量；win32 模拟；黄金逐例审计；增长门禁；`real-ledger-probe` 三份真实台账逐字相同；三份 `adopt --dry-run` 逐字相同。

## 6. 规格审阅后的修订（2 阻断、4 重要、1 次要；全部处理）

独立审阅的复现在标题边界台账上（附录里损坏之前没有任何完好的帧或归档，边界就是附录标题）。

- **阻断 1（采纳，改法不同）**：门在写出文件上判保护区，会把写入自己插在附录顶部的帧（`close --note`、批量 close、判据记录）算成改动；今天只靠 strip 证明豁免单帧，批量路径根本不判保护区。审阅给了两种修法，采纳第二种（审阅重要 1）：**保护区从边界之后的第一个非空行开始**，改在 `damagedHistoryStart` 这一个定义里（门与 `--fix-hashes` 共用，同时变）。边界到它之间只有空行，插入块落在那里不碰任何受保护的字节；插入块若改变其后的遮挡，上下文掩码比较照常拦住。原型验证：审阅的三个复现（`close --note`、批量、默认关闭带正文）由「boundary line」失败变为放行；§2.2 表中四个场景结论不变。
- **阻断 2（由阻断 1 的改法一并解决）**：写入方拿内存入口（展开视图或已插新帧的候选）自查时，落在附录顶部的内存块会被算进保护区。新起点下它们在起点之前。另按重要 3，写入方不再普遍自查（见下）。
- **重要 1（采纳）**：见阻断 1。由此第十五轮 I3「边界就是某帧末行时搬走该帧算改动」不再成立：那帧在起点之前，可以搬。§3 第三条「放宽边界帧本身」删除，第十五轮代码审阅 2 的回归改为放行。
- **重要 2（采纳）**：`reservedIds` 仍只在写前有问题时比较，只把比较改成集合比较，健康台账行为不变。
- **重要 3（采纳）**：同一判断不在多处跑。保护区只由**提交门**判（§2.2）；`closeNoteMoveProblem` 改调 `closeNoteHistoryKept`（只证历史），不再经 `closeNotesPreserved` 重复判保护区；`planCloseNoteArchive` 不加自查，被门拒时说门的句子（`issuemd: refusing to write; W273 at …`，不再有动词前缀）。唯一的写入方自查在 `compact --closed-records`（`planClosedRecords` 的逐号循环，覆盖 `collapseRecord` 与 `mergeRecord`）：那里的拒绝要变成「该号跳过、其他号照常」，必须在规划时知道；比较的是本号折叠前后的磁盘形态行。`closeNotesPreserved`（历史 && 保护区）只剩 adopt 一个调用方。
- **重要 4（采纳）**：边角语义写明：写前的第一条问题在所有附录之外（`damagedHistoryStart` 为 undefined）时，任何改动复核历史签名所在文件的写入都返回该问题（与今天相同）；写入新增或修掉问题、使问题列表平移后对不上时，返回写前第一条问题，说法同样是「repair it first」。
- **次要（采纳）**：一个遮挡块遮住多帧时回执按码去重行号。
- 审阅缺的测试，补：标题边界台账上 `close --note`、批量 close 放行；已有记录的号在标题边界台账上 prune / close 照常；被 W292 遮住的帧之后的指针，`compact --closed-records --ids` 说解除遮挡；expunge 一个帧在保护区里的号给门的句子、零写入。`sync --archive-lost` 与「问题在附录之外」行为不变，不另加。

## 7. 代码审阅后的修订（1 阻断、2 重要、4 次要）

- **阻断（修）**：`skills/issuemd/references/check-codes.md` 的 W273 行超过 1,000 字符（`#224` 门禁）；拆成续行。
- **重要 1（修）**：起点前的空白缝里写入一行内容，可以改变区内首行的读法（`===`/`---` 成为 setext 下划线、惰性续行、type-7 HTML 块延续到损坏标题），掩码比较看不到（遮挡模型在单行注释后对 type-7 只遮开头一行，是既有缺口，另记）。规则：写后区前一行必须是空行或与写前那一行相同，区后一行必须是空行或文件末尾。真实写入方都用 `insertBlock` 补空行，不受影响；审阅的 8 种插入均被拒，回归钉住 3 种。
- **重要 2（修）**：`removed`（expunge）与新起点冲突：排除被删号的帧末行后边界退回附录标题，那帧反落进保护区，`expunge` 被拒而同一帧的 `--notes-to-archive` 放行。新起点下边界帧本就在区前，删掉 `removed` 参数。
- **次要 1（修）**：`compact --closed-records` 的跳过理由用文件里的行号（划界的问题即写前第一条，前面各号都没动它）；每个号只解析一次。
- **次要 2（修）**：保护区随**划界的那条问题**平移（同号、同消息、同行文字），不再取写后第一条问题，写入在区前新增问题时不再误报为碰了保护区；问题列表的比较归历史一半（按多重集合）；历史失败的通用拒绝只列这次写入新增的问题，不再附「先修 W273」。
- **次要 3（修）**：`closeNoteProblemText`/`closeNoteProblemName` 共用 `hidingBlock`；过时注释。
- **次要 4（接受）**：区以未闭合的 `~~~` 结尾（截断帧）时，删掉 EOF 空行会改变该截断帧的载荷；空行不受保护。截断帧本身已是 W273、只读，影响仅在边角，记录不改。
