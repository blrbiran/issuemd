# issuemd 交接历史（逐字移自 handoff.md，2026-12-09）（2026-12-18 再次逐字迁入一批，见下节）

## 交接正文旧稿（第三十七批，第三十八轮，逐字移自 handoff.md）

## 伴档不在，不等于坏了（第三十六轮）

[规格](../superpowers/specs/2026-12-26-round36-absent-companion-design.md)（第 8 节是审阅处置）、[计划](../superpowers/plans/2026-12-26-round36-absent-companion.md)、[审计](../superpowers/audits/2026-12-26-round36-summary.md)。

- **缺伴档时 `close` 直接成功。** 正文、多行判据和备注留在附录，不新建伴档。唯一判断是 `src/archive-destination.ts` 的 `staysInLedger`。要读旧内容或明确要求写伴档的命令仍拒绝；伴档在但损坏仍拒绝，`Choose:` 只列真能成功的选项。
- **“不在”报 W294（advisory），`--strict` 通过。** 仍报 W278 的情况：git 还跟踪着这个文件（给恢复命令），同目录有内容齐全的改名伴档（给复制提示），伴档在但缺帧或损坏。说法只在 `src/absent-companion.ts`。
- **输出不再推荐 `sync --archive-lost`**，命令保留，只在帮助和文档里说明。
- **空的 `list` 退出码是 0**（原 1）。
- **接受的限制**：没进 git 的伴档真丢了，也只有 W294 提示。缺伴档时批量关闭逐条规划附录，300 条约 24 秒（有伴档 1.2 秒）。作废编号（`--expunged`、`--skipped`）仍要伴档在场。
- **审阅与门禁。** 规格审阅 7 条、实现审阅 6 条，都已处置（规格第 8、9 节）。全量 3,946 过／3 跳过；win32 模拟无失败；差分种子 1–2000 通过；增长、打包门禁通过；黄金重录 108 例后 8,644/8,644；测试者台账的副本（无伴档）`check --strict` 与 `close` 都成功，原文件未动。
- **教训。** 全量测试与黄金回放同时跑会让子进程撞上 5 秒超时，看起来像随机失败；这两项分开跑。`bun test -u` 会重排快照文件，提交前恢复原顺序，否则真正的改动埋在几千行里。

## 交接正文旧稿（第三十六批，第三十七轮，逐字移自 handoff.md）

## 同一件事只在一处判断（第三十五轮）

测试者 22 条未决里的多数是同一类问题：一条规则写了几份，彼此不一致。本轮按“一处规则”改设计，不逐条打补丁。[规格](../superpowers/specs/2026-12-26-round35-one-place-design.md)（第 5 节是审阅处置）、[计划](../superpowers/plans/2026-12-26-round35-one-place.md)、[审计](../superpowers/audits/2026-12-26-round35-summary.md)。`src` 净减约 450 行。

- **删掉 `<伴档>.idx`（#512、#518）。** 第三十一轮后它已不划算；删除后 23 MB 伴档的 `counts` 反而更快（398 → 274 ms）。残留的 `.idx` 文件不再读写，可以手工删。
- **命令行只解析一次（#502、#507、#511、#524）。** `src/cli-args.ts` 解析，`src/typed-ids.ts` 是命令行编号的唯一读取处：前导零、空项一律 exit 2。
- **台账的路径和名字（#510、#513、#516、#521、#522）。** `src/ledger-target.ts`。不能当台账的名字在预演时就拒绝；链接一律先取真实文件。234 字节以上的文件名不再可写（锁的派生名放不下）。
- **`list --status` 两张表都找（#506）。** JSON 的 `table` 因此是 `"all"`；`--open`、`--closed` 只缩小范围。
- **搬走的行在哪（#500、#501、#525）。** `findMovedRow`：表 → `archived-rows` → 伴档里唯一的行帧。伴档有损坏或有几种内容时不猜。丢了的标记由下一次 `expunge` 或 `reopen` 补回。
- **小修**：#499、#504、#505、#514、#515、#517。
- **与批准方案不同的两处**（规格审阅用实验推翻）：`expunged` 与 `archived-rows` 不一致仍是 E133，否则丢号后会重发旧编号；行帧取“唯一的”而不是“最后的”，因为相同的帧会被复用，最后一个可能是旧行。
- **接受的限制**：标记丢失期间 `list`、`counts`、依赖视图与 `find` 的 `table` 不读伴档。
- **审阅与门禁。** 规格审阅与实现审阅各一次；实现审阅 5 条全部先写失败测试再修，其中两条严重：当前行帧损坏时把旧行当成唯一的行；`compact` 丢掉旧导出的最后线索。全量 3,921 过／3 跳过；win32 模拟 3,100 过；增长、打包门禁通过；黄金重录 41 例后 8,644/8,644；真实台账副本的读取结果与旧构建一致，只有一句提示文案不同。
- **教训。** “只有一个候选”只有在来源完整时才算证明；过滤后的视图只能用来读，拿它重写文件会丢数据。合并几处正则时要连标志一起核对（`s` 标志丢过一次，由旧测试抓到）。

## 交接正文旧稿（第三十五批，第三十六轮，逐字移自 handoff.md）

## 批量关闭一次完成，编号与标题的三处漏洞（第三十四轮）

规格与两次审阅的处置：[规格](../superpowers/specs/2026-12-25-round34-batch-close-design.md)、[计划](../superpowers/plans/2026-12-25-round34-batch-close.md)。

- **批量 `close` 不再随台账变慢。** 300 条全关（预演，CPU）22.3 → 1.2 秒，内存 1,333 → 189 MB；800 条 2.5 秒、293 MB，以前耗尽 4 GB。字节不变。规则仍是逐条代码；`src/write/close-batch.ts` 让每条在只含自己的小台账上跑同一套代码，一次拼好、证明一次，不成立就对半分。
- **仍会逐条的情况**：附录里已有该号的旧内容、正文有未闭合的注释或栅栏、`--keep-body`、文件以多余空行结尾、台账本身有错误。要是旧内容的号与普通号隔一条交错，整批都是逐条。
- **占号提示整批一行**，行号是原台账的，不再是用户没见过的中间稿。
- **`sync --expunged` 与 `--skipped` 共用历史证明。** 以前伴档缺失时能把伴档里还占着的号永久作废。`check`（W282、W271）只在命令能成功时才推荐它。
- **`sync --fix-hashes` 也包标题**，表格和正文标题一起改，要么都改要么都不改（#27）。代码在 `src/write/planners/fix-hashes.ts`。
- **`check` 提醒伴档没进 git**，只是 note，`--strict` 不变。
- **顺带修的旧缺陷。** 附录在已关闭表之前时，带备注和多条判据的关闭静默留下旧形态；正文只有标题的条目关闭时抛异常。
- **审阅与门禁。** 规格审阅 11 条，实测出初稿五处不等价；实现审阅 6 条，另比较约 4,000 份随机台账，无差异。自带差分默认 240 个种子，加大用 `ISSUEMD_CLOSE_SEEDS=1-2000`。全量 3,871 过／3 跳过；win32 模拟 3,053 过；增长、打包门禁通过；黄金重录 17 例，[审计](../superpowers/audits/2026-12-25-round34-summary.md)。真实台账 19 条开放项批量关闭，与旧构建的台账、伴档逐字节相同。推送后 CI 的 `test`、`windows`、`node-min` 全部成功。
- **教训。** 默认 120 个种子全过时，放大到 2,000 个才找到三处问题（其中一处会把附录藏进别人的注释）；差分测试写完要先放大跑一次。给出命令的提示和命令本身必须用同一个判断，否则会推荐必被拒的命令。

## 等人的事（第三十五轮时）

1. **发版由用户决定。** 用户 2026-12-24：不要频繁打 tag、发版本，做稳定了再考虑。每轮只合入 `main`，CHANGELOG 继续累积在 `0.2.0 — unreleased (draft)`，不升版本号。`main` 的 `package.json` 仍写 `0.2.0-rc.1`，内容已比已发布的 rc.1 新。
2. **测试者更新台账并复测。** 台账 22 条未决（第三十五轮开始时）：#519 不做，其余 21 条已在第三十五轮修复，等测试者复测后改状态。建议先升级所有写者，再按 `check` 打印的 `closed rows:` 一行运行 `compact --closed-records`。伴档从未入 git，**必须和台账一起提交**（先看第 3 条）。
3. **测试者台账的伴档不见了。** `issuemd_dogfooding/issue-20261124.archive.md`（2.9 MB）在 2026-12-25 22:22 前后从磁盘消失，原因不明。本仓库留了较早的副本：`.omc/backup-issuemd-dogfooding-20261225/`（git 忽略）。**把副本复制回去还不够**：台账此后又变过，副本缺其中 9 个 `record` 帧。先请测试者找 2026-12-25 22:22 之后的版本（Time Machine、编辑器历史、其他机器）；找不到再放回副本，并决定那 9 条怎么处理。在此之前不要运行 `sync --archive-lost`，也没有擅自放回。
4. **cafe、orca 两份台账缺伴档**（W278），所以没有迁移、也不能 `expunge`；需要持有者把原 `<stem>.archive.md` 放回（改过名的复制成新名字即可，不用改内容），或确认丢失后用 `sync FILE --archive-lost`。
5. **不做**：让写命令直接改伴档里的行（仍给出 `reopen` 命令）；一次 `show` 多个号；重写关闭记录内部的展开—规划—收拢；大面积删 CLI 选项；#349、#377、#319、#371、#328、#445、#519；长文件名用哈希派生锁名；归档头转义；把几个前言标记合成一种新格式；`find` 标“已取代”或去重；让 `check` 自动 `git add`；把旧导出文件导入伴档；完整 CommonMark；原生 Windows 归档写入。

## 交接正文旧稿（第三十四批，第三十五轮，逐字移自 handoff.md）

## 已修行的长判据只有一份（第三十三轮）

规格与审阅处置：[规格](../superpowers/specs/2026-12-24-round33-criteria-once-design.md)（实现步骤写在规格第 3 节，没有单独的 plan 文件）。

- **表里只留短文本。** 默认关闭状态（“已修”）且判据超过 120 字节时，行里是 `N 条判据（全文已外移）`，全文在伴档的 `kind=criteria` 帧。`show`、`list --with-body`、`reopen`、`criteria`、`close --criteria/--note` 都在全文上工作，不需要 `--replace-archived-criteria`。关单理由和短判据不动。
- **规则只在 `shortenRow`**（`src/closed-record.ts`），只看一行，不碰附录；还原在展开记录时。迁移仍是 `compact --closed-records` 一条命令。
- **`expunge` 接受区间**（`450-498`）：区间里不能搬的号点名留下，单独写出的号才拒绝整条命令。
- **提示变少。** W282 只由 `check` 报；旧导出文件不在不再报 W287。`check` 在能省 4 KiB 以上时打印迁移命令。
- **`sync --archive-lost`** 会把短文本改成“已丢失”，并点名要重写判据的号和随文件丢失的行。
- **代价。** 只看台账文件（例如 GitHub 渲染页）看不到长判据；伴档丢失时这些判据要从 git 找回。这是用户同意的取舍。
- **没做，留作以后判断**：`find` 仍会命中被改正过的旧判据，不标“已取代”；`list --closed` 不提示短文本的全文在哪；补备注、改判据仍要先 `reopen` 搬走的行。
- **教训。** `bun test -u` 会把整个快照文件重排；只替换变化的条目再提交。skill 有字数门禁（新建加关闭 8 KB、单行 1,000 字符），改文档后也要跑 `tests/tools` 与 `#224` 两项。
- **审阅与门禁。** 规格审阅 14 条、实现审阅 3 条、新用户试用 8 条，处置在规格第 8、9 节。全量 3,838 过／3 跳过；win32 策略模拟、增长门禁、打包门禁通过；黄金重录 424 例（多为两句回执文案），Node 24／22 各 8,644/8,644，[审计](../superpowers/audits/2026-12-24-round33-summary.md)。真实台账副本 63 条逐一重开，与旧构建一致。
- **批量 `close` 慢**已在第三十四轮解决。

## 交接正文旧稿（第三十三批，第三十四轮，逐字移自 handoff.md）

## 一条 issue 一个视图（第三十二轮）

规格与审阅处置：[一个视图](../superpowers/specs/2026-12-24-round32-one-issue-one-view-design.md)、[收拢耗时](../superpowers/specs/2026-12-24-round32-collapse-cost-design.md)。

- **搬走的行仍是已关闭的 issue。** `list --closed/--all`、`counts`、`check` 的计数、`show`、`find` 都包含它，`table` 是 `closed`，JSON 另有 `archiveFile`。读不到时总数不变，`counts.closedUnreadable` 与 `unreadableRows` 说明缺口。推翻第三十一轮“`list`、`counts` 不含它”。默认 `list` 不读伴档。
- **伴档归属看内容，不看文件名和第 2 行。** 台账点名的帧在里面就是它的伴档，所以改名、复制后直接能读能写；`archive --adopt` 已删，恢复办法就是复制文件。同目录的 `x` 与 `x.md` 会用同一个伴档名，此时拒绝写并要求改名其一。
- **开账语言看格式词。** `--status` 的状态词 → 正文行首标签 → 标题与判据里的汉字。
- **首次收拢接近线性。** 800 段正文 57 秒 → 约 2.6 秒，字节不变。规则仍只在 `settleOne`；`collapse-batch.ts` 证明不了就对半分。
- **脚本测试进了 `npm test`**，`refactor-probe` 已删。
- **已知的接受限度。** 改名后先 `reopen` 完所有归档项、再第一次写归档，此时没有任何指针能证明归属，会报 W277，需要移开旧伴档或改第 2 行；搬走的行全读不到时 `list --closed` 退出码仍是 1（没有列出任何项）。
- **教训。** “新旧两条路径结果相同”的测试必须同时断言新路径真的走到了：批量收拢的第一版因小台账缺必需小节而从未成批，400 个随机台账照样全过。
- **审阅与门禁。** 两份规格与实现各经独立审阅（实现审阅 7 条，修 6 条），处置在规格第 9 节与收拢规格第 6 节。黄金重录 46 例，[审计](../superpowers/audits/2026-12-24-round32-summary.md)。真实台账副本搬走 60 行，前后 `list --closed --json`、`counts` 相同。
- **测试用构建。** `tests/cli/bin.test.ts` 等用 `.dist-test/`；单独跑它们前先 `node scripts/build.mjs --out .dist-test`，否则测的是旧代码（本轮因此漏看一处回归一段时间）。

## 交接正文旧稿（第三十二批，第三十三轮，逐字移自 handoff.md）

## 只有一个伴档（第三十一轮）

- **行也进伴档。** `expunge FILE ID…` 把已关闭行先收成关闭记录，再逐字搬进 `<stem>.archive.md` 的 `row` 帧；`show` 照读，`reopen` 搬回，其他写入给出 `reopen` 命令。`--to`、`--relocate`、`sync --repair-export`、`find --include-expunged`、小节退役、W291、E134 都删了，`src` 净减约 3,200 行。
- **旧导出只认标记。** `src/legacy-exports.ts` 只读号和路径，文件不在时报 W287；不打开、不核对、不搜索。它们只出现在开发期版本里（0.1.0 没有 `expunge`）。
- **一条命令迁移旧台账。** `compact --closed-records` 也收附录里的 `--keep-body` 正文，并把 v2 导出标记缩成一行一个文件。
- **兼容承诺**（README、CHANGELOG）：稳定版只保证 0.1.0 格式与“关闭记录 + 伴档”格式；开发期中间格式目前可读，不长期承诺。
- **有意的取舍。** 附录里有写出的 `### Evidence from Issue #N`、有丢失记录行或损坏复核的号不能 `expunge`；编号标记统一用“只看围栏”的可见性；损坏的旧 v2 标记不再拦写入。
- **审阅与试用。** 规格审阅 15 条（规格第 8 节）；实现审阅约 1,130 份随机台账往返，修了两处严重问题：标记重复时 `reopen` 丢其他行指针、`并入` 目标丢失后 `--archive-lost` 走不通。只看 README 和 skill 的新用户试用另修 5 处。
- **门禁。** 全量 3,801 过／3 跳过；win32 策略模拟通过（一条并发测试在机器高负载时超时，单独重跑两次通过）；增长门禁、打包门禁通过；黄金删 185 例、重录 52 例，Node 24／22 各 8,644/8,644，[审计](../superpowers/audits/2026-12-24-round31-summary.md)。真实台账副本搬走 502 行，抽查的 `show` 全部一致。
- **留下没做的**四项（首次收拢平方增长、`list` 不列搬走的行、开账语言 W293、`--adopt`）第三十二轮都已处理。
- **教训。** 两个可选参数同类型时，删掉前一个而调用方没跟上，`tsc` 不报错（`closeNoteHistoryKept` 就这样漏过一次）；删参数时逐个看调用点。

## 交接正文旧稿（第三十一批，第三十二轮，逐字移自 handoff.md）

## 已关闭项的旧复核（第三十轮）

- **#498：漏报丢失帧。** 已关闭正文所指的 evidence 帧丢失时，`check` 报 W278 而 `find` 说搜全了；经 `.idx` 的读取同样漏。根因是数据源接口里这一项可以不填，两处没填就等于“没有”。现在帧头必带 `namesEvidence`，三种来源都走 `resolveDependencies`，漏给编译不过。
- **候选列表，不是布尔。** 扫描时记下正文各行所指的摘要；全部找得到就不可能丢，不重读正文。重嵌套的 49 MB 归档上 `check` 约 1.3 s → 0.4 s，`find` 不变。
- **`--archived` 只有一个意思：按没有搬走过来读。** 开放、已关闭、整篇、`--label` 都一样，废除“已关闭项不展开，要读先 reopen”。只有搬走的轮次里有的标签，不带 `--archived` 时说明在哪并给命令，不再推荐别的轮次。
- **审阅与门禁。** 规格审阅 11 条、实现审阅 5 条，处置在[规格](../superpowers/specs/2026-12-23-round30-archived-history-one-view-design.md)第 7 节。全量 4,068 过／4 跳过／0 失败；win32 策略模拟 3,298 过／0 失败；增长门禁通过；黄金重录 3 例（仅文字），Node 24／22 各 8,829/8,829，[审计](../superpowers/audits/2026-12-23-round30-summary.md)。
- **教训。** `as` 强转会绕过必填检查（发布路径写索引处就是），加必填字段时先搜强转。

## 等人的事（第三十一轮时）

1. **发版由用户决定。** 用户 2026-12-24：不要频繁打 tag、发版本，做稳定了再考虑。每轮只合入 `main`，CHANGELOG 继续累积在 `0.2.0 — unreleased (draft)`，不升版本号。npm 上 `latest` 是 `0.1.0`，`next` 是 `0.2.0-rc.1`（2026-12-23 起的流程已成功跑通一次）。注意 `main` 的 `package.json` 仍写 `0.2.0-rc.1`，内容已比已发布的 rc.1 新。
2. **测试者复测**：第三十一轮的变化（见下节）。测试者台账 0 开放。
3. **cafe、orca 两份台账缺伴档**（W278），所以没有迁移、也不能 `expunge`；需要持有者把原 `<stem>.archive.md` 放回，或确认丢失后用 `sync FILE --archive-lost`。
4. **不做**：重写关闭记录内部的展开—规划—收拢；大面积删 CLI 选项；#349、#377、#371、#328、#445；把旧导出文件导入伴档；`scripts/retirements.json` 旧条目清理；完整 CommonMark；原生 Windows 归档写入。

## 交接正文旧稿（第三十批，第三十一轮，逐字移自 handoff.md）

## 帧闭包、措辞与发布（第二十九轮）

- **依赖只写一处。** `src/frame-dependencies.ts` 说明每种帧依赖什么；`archive --adopt`、`check` 与 `sync --archive-lost` 的同目录伴档判断、`check` 的正文 evidence、`reopen` 都走它。以前各写一份，所以 `check` 说“全在”而 `--adopt` 拒绝。
- **缺一帧不等于丢整份。** 伴档里只缺成员时，`--adopt` 与 `--archive-lost` 都拒绝，并给出复制加改第 2 行的保留办法。比规格初稿更严，是有意的。
- **`reopen`。** 判据帧或正文引用的 evidence 帧读不到 → exit 3；复核帧读不到 → 放行、点名、保留指针和 W278。开放项丢失的复核不拦其他条目归档。`close ID --criteria TEXT --replace-archived-criteria` 在文字不变时也能去掉死指针；但伴档整体缺失或改名时不走这条路，先修文件。
- **`check` 不探测写权限（#491）。** 它是本进程的事实，不是台账的事实；写命令仍会检查并 exit 2。
- **标签与措辞。** 带日期复核的第二份叫 `… 2`，之后用全名引用；越界或未命中时列出同日其他名字。令牌占位统一 `S-I`。
- **发布。** 原定 npm 暂存发布；用户已配好 GitHub `npm` 环境与 npm 登记（允许 `npm publish`），所以改为环境审批加直接发布。只有 `publish` job 拿得到 OIDC 令牌，且不检出代码。
- **审阅与门禁。** 规格审阅 13 条、实现审阅 4 条，处置在[规格](../superpowers/specs/2026-12-23-round29-archive-closure-and-release-design.md)第 9、10 节。全量 4,047 过／4 跳过／0 失败；win32 策略模拟、增长门禁通过；黄金重录 255 例（仅文字），Node 24／22 各 8,829/8,829，[审计](../superpowers/audits/2026-12-23-round29-summary.md)。
- **教训。** `bun test` 在后台跑时会写回快照文件，更新快照前先确认没有别的测试进程；给建议文案取文件名时不能依赖当前目录，测试要在别的目录里断言。

## 等人的事（第三十轮时）

1. **发布 `0.2.0-rc.1`（用户，有时限）**：`main` 的 CI 绿后 `git tag v0.2.0-rc.1 && git push origin v0.2.0-rc.1`，再到该次 `release` 运行页批准 `npm` 环境。npm 登记于 2026-12-23，须在 2026-12-25 前首次成功发布，否则要重新登记。版本仍是未发布的 `0.2.0-rc.1`，tag 直接打在含第三十轮的 `main` 上，不需要 rc.2。工作流的 OIDC 发布一步只有真正发布时才能验证；npm 侧登记无法只读核对。步骤见 [releasing.md](../releasing.md)。
2. **测试者复测**：#498，以及同一轮的 `show --archived`／`--label --archived` 新读法。#489–#497 与此前各条测试者已标已修。
3. **真实迁移 → 正式版**：主反馈副本仍缺原伴档及导出。按原名带齐后用 rc 先 `issuemd check FILE`，再 `issuemd compact FILE --closed-records --dry-run`；核对确有迁移项且所有跳过可解释，再发正式版 `0.2.0`（CHANGELOG 标题去掉 unreleased/draft）。
4. **机器消费者**：`check --json` 只剩 `diagnostics.errors`／`diagnostics.warnings`；`compaction.probeDenied` 已删。
5. **不做**（用户已同意）：`scripts/retirements.json` 旧条目清理；evidence 永久丢失的登记命令（等真实案例）；#495 的 W206/W275 二次告警（没有复现）。第二十八轮去掉的两项能力已确认接受。此外不扩大完整 CommonMark、原生 Windows 批量框架、无凭据的旧编号重建、缺根帧/缺伴档时强行部分发布；`--occurrence` 不跨名计数（`X` 与 `X 2` 是两个名字）。

## 交接正文旧稿（第二十九批，第三十轮，逐字移自 handoff.md）

## 退役旧外移写入口（第二十八轮）

- **删了什么。** `close --criteria-to-archive/--summary/--criteria-manifest/--notes-to-archive`、`compact --criteria-manifest/--close-notes`、`sync --criteria-items`、W274、`check --json` 顶层别名。不留兼容别名，一律用法错误 exit 2；`tests/cli/retired-options.test.ts` 钉住零写入，并禁止源码和 skill 文字再提这些选项。
- **读取全保留。** 旧 `criteria`／`close-note` 指针、`（全文已外移）` 单元格照常读；冻结字节在 `tests/fixtures/legacy-archive/`，测试造旧形态用 `tests/legacy-archive.ts` 或 `ISSUEMD_TEST_CLOSED_RECORDS=off`。
- **迁移只有一条路。** 单元格已变的条目记录丢弃并列在 `staleCriteriaRecords`；合并行的有效记录照常归档；共享行点名并给 `split` 命令。单元格写着“已外移”却没有判据指针时，附录里还有条目记录的跳过（可能是唯一副本），没有的照迁，W278 一直报到单元格改写为止。
- **没做。** 导出永久丢失的登记命令（等真实案例）、TypeScript 7 升级。
- **审阅与门禁。** 独立审阅 0 Blocker／3 Important／7 Minor，处置在[规格](../superpowers/specs/2026-12-23-retire-legacy-archive-writes-design.md)第 10 节。全量 4,023 过／4 跳过／0 失败；win32 策略模拟与增长门禁通过；黄金删 517 例、剩 8,829 例，Node 24／22 全过，[审计](../superpowers/audits/2026-12-23-round28-summary.md)确认退出码和落盘字节零差异。三份真实副本除已删别名和新 JSON 字段外输出不变。

## 交接正文旧稿（第二十八批，第二十九轮，逐字移自 handoff.md）

## 外部文件诊断（第二十七轮）

- **分类只看坏在哪里。** E134 只表示台账**内**的导出记录损坏（error，拦写入）；v2 导出**文件**缺失、损坏或未检查是 W291（`integrity`，`--strict` 失败，普通 `check` exit 0，写入照常）。以前同一情形下 `check` 报错而写入放行，两处口径不一致。
- **一个原因一条。** 缺失或不可读的伴档是一条 W278（`checkArchiveFile` 的 `unreachable` 收集全部指针、复核、退休小节）；导出按「登记路径 + 原因」一条 W291（v2，`unverifiedExports`）或 W287（v1）。诊断带 `file` 与 `ids`（此时没有 `id`），`strict.failures` 同样带；消息写出编号。`MISSING_ARCHIVE_ADVICE` 的展示层折叠已删，文本与 JSON 同源。逐帧问题（读得到伴档但缺某帧、指针挂错）仍逐条。
- **建议必须走得通。** `inspectRecordedExport` 按路由登记的属主验证，与 `--relocate` 同口径：内容完好且台账已改名才给 `--relocate`，否则报真实原因。有退休小节时 `missingArchiveRecovery` 不给必然被拒的 `--archive-lost`，仍给 `--adopt`。
- **#475 措辞。** `body --append` 遇判据标签时点名能一次写完的 `narrow --note-file … --add-item …`，纯判据用可重复的 `criteria --add-item`。
- **原生 Windows 教训。** 首次推送后只有 `windows` job 失败：新测试用裸路径比对打印出的命令，而含反斜杠的路径会加引号。断言命令里的路径一律用 `ledgerArgument`／`pathArgument`；本地可把 `TMPDIR` 指到带空格的目录复现，win32 策略模拟测不出。
- **没做。** 导出并入伴档、导出永久丢失的登记命令（等真实案例）。
- **审阅、门禁与对照。** 规格与实现各经独立审阅，处置在规格末两节。全量 4,105 过／6 跳过／0 失败；win32 策略模拟 3,313 过／788 跳过／0 失败；Node 24／22 黄金各 9,346/9,346（重录 43 例，仅文字）；增长与打包门禁通过。三份真实副本的诊断从 241／213／200 条降到 2／5／5 条，[审计](../superpowers/audits/2026-12-23-round27-summary.md)。

## 交接正文旧稿（第二十七批，第二十八轮，逐字移自 handoff.md）

## 搜索覆盖、跨行代码与复核追加（第二十六轮）

- **#488 搜索覆盖。** `ledger-check.ts` 的 `findArchiveCoverage` 复用归档读取事实，`commands/read.ts` 的 `cmdFind` 仍只做一次 `withArchivePhysicalFacts` 扫描；命中在最终描述符核对成功后才发布。缺档、缺记录成员、坏帧和截断尾分别给出 `archiveFileSkipped`／`archiveFilePartial`，有命中仍 exit 0 但在文本 stderr 和 JSON `diagnostics` 报 W277/W278；外来或坏头伴档保留 manifest 的编码、损坏和截断尾 W277（`archive-check-facts.ts` 的 `unusableArchiveSource`）。`find-archive-coverage.test.ts`、`find-single-pass.test.ts`。
- **#451 Markdown。** `scan.ts` 的 `inlineCodeSpanEnds` 用 `isolateLine` 让 pipe 表格行只拥有本行代码跨度，`markdown-blocks.ts` 的 `archiveMasks` 不再跳过该行同行代码，缩进续行和 type-7 标签继续保留段落内跨行代码；共享 `masks.inlineCode` 供 `ledger.ts` 的 `commentSpans` 使用。表格内字面 `<!--` 不再制造 W262/W266，真实未闭合注释仍报。`comment-lexer.test.ts`。
- **#475/#476 批量追加与复核追加。** `ledger-edit.ts` 的 `editOpenCriteriaItems` 共享判据项解析、编号和插入；重复 `criteria --add-item` 按给定顺序一次原子追加（空块、有序/无序列表、终端编号上限与异常输入明确拒绝；单条保留 `criteriaItemChange`，多条给有序 `criteriaItemChanges`）。`narrow --note/--note-file --add-item ...` 要求非空严格复核，用 r1 绑定最终候选（拒绝裸快照、r2–r4 和直接应用），并校验复核、判据与可选的开放状态一起落地；`\|` 提示与 `criteria` 一致。`criteria-batch-append.test.ts`、`criteria-pipe.test.ts`。
- **#482 show 回执。** `commands/read.ts` 的 `selectorFailure` 覆盖 `--label` occurrence 超界（含 `--archived`），失败 JSON 仍带原始字节快照、id 与 label 并保留物理位置和 exit 2；`read-envelope.test.ts`。
- **审阅与门禁。** 独立整分支审阅的三项重要问题和一项一致性问题（表格内联代码遮罩、段落续行代码边界、外来伴档 W277、narrow 追加 `\|` 提示）均先红后绿并提交。黄金仅重录 4 例 × 两平台（三个帮助 retired oracle 与 `expunge-to` 的一个 check 不再误报 W262），清单、输入和落盘结果不变；[审计](../superpowers/audits/2026-12-23-round26-summary.md)。三份真实副本 51 项读取比较中 45 项逐字相同，6 项为预期的 `find` 伴档覆盖/W278 差异，六次 `adopt`／`compact` 预演逐字一致且台账不变。
- **性能。** #488 的 100 MB 单次扫描探针中，候选与基线同样只开一个伴档描述符，各读 100,024,254 字节；健康路径的输出逐字相同。CI 同款增长门禁在本机通过，17,600 项档位中位数为 `check` 1,427 ms、`list` 1,160 ms、`close-dry` 8,669 ms、`body-all-open` 2,775 ms；本机墙钟样本有波动，未降低门槛。

## 交接正文旧稿（第二十六批，第二十七轮，逐字移自 handoff.md）

## 回执来源与参数契约（第二十五轮）

- **输入。** `src/input-text.ts` 严格验证捕获到的 UTF-8 bytes，不把无效序列替换后写回；真实的 U+FFFD、既有 BOM/CRLF 及 token 字节不变。`close --note-file` 的 I/O 错误分开报告。含伴档的 `new --criteria-file` 延迟返回内容错误直到 archive witness 和预演摘要已核对；合法的旧预演绑定的输入变动仍 exit 4。
- **读取。** `expandRecordsForRead` 为原账行与合成插入点分开投影；`readRecords`、`projectIssueLines` 用原始字节快照、真实 ledger 行和伴档来源。缺 record 根时出 `recordUnavailable` 和 `closeNotesComplete: false`，不以「没有正文」取代；坏成员独立诊断。`CloseNoteJson.line` 改可选，记录内给 `recordPointerLine`；归档 `criteriaBlocks` 给 `archiveFile/payloadLine`。混合旧附件仍运行原有合并自证，不保证这条例外只有两次解析。
- **用法。** 共同 token 层拒绝重复布尔与 `--dry-run` 混 `--if-unchanged`；closed-records 非法 token exit 2、合法陈旧 token 仍 exit 4。目标模式校验不能被输入错误分支吞掉。`body --append` 遇判据给单项 `criteria --add-item ... --dry-run`，不引导整块替换；不加批量 API。`archive-index-config.ts` 只承认可见独立配置，仍服从环境覆盖。
- **本地门禁。** 候选和合入后全量均 4,057 过／6 跳过／0 失败；合入前 win32 策略模拟 3,278 过／775 跳过／0 失败，合入后类型检查、Node 24／22 默认黄金各 9,346/9,346、CI 同款绝对增长门槛通过；候选相对增长通过。旧契约测试先按批准修订；后续默认全量仅规划器纯度测试在本机超过 5 秒，串行复跑 Bun `--timeout=20000` 全绿，未改 CI。
- **审阅与对比。** 规格和实现各有独立审阅，处置在规格末节。黄金只重录 87 个案例 × 两平台，五个案按新用法改变退出码，所有落盘结果不变。三份真实副本 51 次读对照中 43 次逐字相同，余八次仅补原账 W278；六次预演逐字相同。测试者材料仍不足，不能代替真实迁移。离线打包与 TypeScript 消费者通过；包内 CLI 冒烟确认非法字节拒绝、原账快照、复核 record 指针及归档判据位置。

## 交接正文旧稿（第二十五批，第二十六轮，逐字移自 handoff.md）

## 后续切片：引用边界与空迁移性能（已合入本地）

- **状态。** 已从 `fix/reference-boundaries-compact` 提交并快进合入本地 `main`，重建全局 CLI。本次没有推送或发布；第二十四轮远端推送 CI 已绿，不能代替本切片尚未运行的远端验证。对照构建 `.dist-reference-compact-base` 与 `.dist-reference-compact-reviewed`。
- **编号（P2）。** `src/ledger-search.ts` 的 `scanProse` 让跨行跨度所在的行以同一代码遮罩解析来源和引用，关闭反引号不再在后续散文里重新配对。配对之外的字面反引号不拦引用读取，仍不放松 hash 修复的写入限制。单条／清单回归：可见 `#2` 报 W271，新条目取 `#3`；真的代码或纯外部引用不占 `#2`。修正所影响的段落才需要旧视图的补充保号：`historical` 与可见来源分开，能使取号避让和保护 W282，但不会伪造 W271、发 `skipped` 或授权回填／退休。独审发现的来源分叉、注释／属性和无关段落重复扫描均已处置。规格 `docs/spec.md` §4.4。
- **空迁移。** `legacyRecordAttachmentIds` 和 `planClosedRecords` 按快照归集附件和已知阻塞；只为真正可能收拢或还需详细检查的行进入旧流程。250 条没有迁移项的关闭行从 251 次解析降到 1 次；有一个无主 W273 时从 252 次降到 1 次，仍报 250 项跳过。三对交错、Node 24、同一合成夹具：100／400／1,000 行中位墙钟 135→89／512→94／2,391→102 ms；1,000 行 CPU 2,620→110 ms，峰值 RSS 282→75 MiB，预演 JSON 逐字一致。这是无迁移项的改进，不代表真正搬迁同样提速。
- **验证。** 候选及合入后全量均 4,016 过／6 跳过／0 失败；合入前 win32 策略模拟 3,245 过／767 跳过／0 失败；合入后类型检查、Node 24／22 默认黄金各 9,346/9,346、CI 同款绝对增长门槛通过（本机负载较高）。合入前相对增长门槛通过。三份真实副本 48 项读比较、六次 `adopt`／`compact` 预演与基线逐字一致。隔离夹具已实际验证批量新建避让、迁移后读回及幂等；#1 缺子帧时只迁 #2，坏行与无工作行逐字不变。
- **离线交付预检。** 从候选源文件的隔离副本运行现有 `scripts/pack-consumer-check.mjs`：本地离线 pack、install、TypeScript `node16` 消费者及包导出边界均通过。用安装后的包内 CLI 跑通 W271 → 取 `#3` → 旧关闭记录迁移 → 判据读回 → 再预演无变更；技能示例门禁也通过。不代表真实台账迁移完成，未发布。
- **边界与后续。** 不放松缺根帧或整个伴档时的发布门，不重写真正搬迁路径或完整 Markdown。最新反馈副本仍缺原伴档与导出：162 项 E134、34 项 W278，`compact` 在旧构建与合入构建都 exit 3，提示缺伴档并零写。等测试者带齐原件，在副本上先 `check`，再核对 `compact` 的实际迁移项和跳过；通过后才讨论 npm 发布和退役旧入口。未改测试者台账。

## 伴档证据与 Markdown 边界（第二十四轮，上一轮）

- **编号。** `issue-allocation.ts` 的 `archivedIssueOwners` 按精确 issue 归属收集伴档帧，不提高取号起点或把已用号写作 `skipped`。单条、清单、显式回填、W271/W282 和 retirement 候选复用。`archive-claims.ts` 的 `issueArchiveHistoryProblem` 对严格入口验证活 record → 成员 → 正文 evidence，不追逐孤立载荷。`write/archive-reads.ts` 与 `reviewed-ledger.ts` 绑定单条证据内容并在应用中保护实际目录项；缺档的普通读写策略未扩大。
- **迁移。** `closed-record.ts` 的 `resolveRecordFrames` 供 W278 与 `compact --closed-records` 共用；迁移验证物理帧、最终成员和计划的伴档身份。缺记录／成员或记录挂在共享行时，预演点名跳过，显选 exit 3。验证前已存在的全局发布门保持，某一坏指针仍可能阻止其他项实际发布。应用后不回滚已经发布的伴档帧。
- **Markdown。** `scan.ts` 的 `nextTickClosers` 区分转义后的开头与原始关闭串；W202／修复识别已读过的跨行关闭符，注释和标签不把载荷反引号当成开头。空列表项首块和空白隔断由 `container-prefix.ts` 给出，`containerFacts` 把空项起点供代码跨度扫描使用。注释的同一行扫描不为每个注释重扫尾部。
- **本地门禁。** 合入前后类型检查均通过；全量 4,007 过／6 跳过／0 失败，Node 24／22 默认黄金各 9,346/9,346；win32 策略模拟 3,238 过／765 跳过／0 失败（本机 Bun 单测超时 20 秒；没有改 CI 配置）。合入后 CI 同款绝对增长最大档 `check`／`list`／`close-dry`／`body-all-open` 分别 1,034／886／3,004／1,005 ms。
- **审阅与对照。** 一次独立规格审阅、归档与 Markdown 两次独立代码审阅，处置见规格末节。黄金只重录 6 个案例 × 两种平台策略的伴档输入摘要，清单与输入不变。三份真实副本 48 项读取、三个 adopt 预演逐字相同；compact 预演分别指出 32、17、0 项跳过，均无真正迁移项。性能：独立最后一次相对及绝对增长四命令全档通过；早先本机负载下 `list` 两档超相对门槛，五对交错复测墙钟 1.01–1.04×、CPU 1.00–1.06×。8,000 个带反引号的同行注释微基准从审阅后约 7.6 秒降到约 3.3 毫秒（合成压力夹具，非端到端 CLI 指标）。

## 交接正文旧稿（第二十四批，第二十五轮，逐字移自 handoff.md）

## 编号证据和有序字面块（第二十三轮，上一轮）

- **编号。** `issue-allocation.ts` 的 `allocationReferences` / `nextIssueAllocation` 给单条和清单共用候选号判定：先查结构证据，再按精确号查已有、非外部的引用。新的歧义 `avoided` 不记作可回填 `skipped`。`skippedIds` 缓存隐藏记录行，`hiddenSkipRecovery` 共用解释；`archivedReclaimHolders` 从现有伴档帧头核对回填历史。明确被占用或证据缺失时，W271 不再给无效的回填建议。
- **Markdown。** `container-prefix.ts` 用按顺序的列表和引用栈及绝对 tab 列供 `scan.ts` 的 `containerFacts` 生成字面行、原文起点及闭合保护。原文归属与渲染注释状态分开。`legacyStructuralFences` / `round22ReferenceScope` 只保存适用的旧来源，不授予写权限。W240、L1 和渲染中被遮住的标题恢复继续独立。
- **审阅和语料。** 两份规格各独立审阅一次；编号与 Markdown 各一轮代码审阅，反例验证及取舍见各规格末节。只重录 55 例、两种策略的预期；输入与清单不变，[审计](../superpowers/audits/2026-12-22-round23-summary.md)。Node 24/22 默认黄金各 9,346/9,346；三份真实副本 48 项读取及六次 `adopt`／`compact` 预演逐字相同，未改原文。三个 `compact` 都没有迁移项，这不是完整迁移验收。
- **本地门禁。** 合主线后 `npm run build`、类型检查与全局 CLI 预演通过。串行全量 3,973 过／6 跳过／0 失败；win32 策略模拟 3,208／761／0（只在本地用 Bun `--timeout=20000`，CI 配置不变）。冻结构建 `.dist-round23-base` 与 `.dist-round23-final` 留本机作对照。
- **性能。** 分组增长对照的 `list`/`body-all-open` 全档过，`check`/`close-dry` 的部分档位随负载超相对门槛。改用同夹具五对交错：`check` 墙钟比 1.01–1.30×、CPU 1.02–1.06×，`close-dry` 墙钟 1.02–1.24×、CPU 1.00–1.03×；大档 `close-dry` 高负载时两端都超过 9 秒，未降低 CI 门槛。800 项容器密集 `check` 对照：普通列表／引用墙钟 232→253 ms，CPU 430→500 ms，峰值 RSS 100→112 MiB；混合嵌套墙钟 253→308 ms，CPU 450→500 ms，峰值 RSS 98→101 MiB。不是零成本；普通增长与容器密集用不同夹具。不带基线的 CI 同款增长门禁随后四命令全部通过，最大档 `check`/`list`/`close-dry`/`body-all-open` 分别 1,076 / 1,157 / 3,803 / 1,088 ms。16,000 层列表加 1,024 短空行的扫描微基准相对审查前候选 661→1.87 ms（不与无同等解析能力的旧解析器比较）。
- **仍不做。** 完整 CommonMark、旧台账无凭据时追溯已删除编号、无可验证来源时自动回填、原生 Windows 清单捕获、真实迁移及 npm 发布。

## 交接正文旧稿（第二十三批，第二十四轮，逐字移自 handoff.md）

## 正文拼接与字面内容（第二十二轮，上一轮）

- **原文边界。** `scan.ts` 的 `containerFacts` 记录列表／引用内围栏、注释及原始 HTML；`structuralFences` 更正已证明归属的分隔符，`plainBodyFences` 保留旧读法。`write/text.ts` 的 `bodyEndProblem` 校验输入末尾，`write/append-edit.ts` 的 `appendBoundaryRefusal` 校验实际插入。正文、清单、hash 修复共用位置事实，W240 仍独立。
- **保号与提示。** `ledger.ts` 的 `legacyFenceReservations` 仅在围栏视图变动时保全旧表格编号，`numberedPreambleLines` 分开旧范围的保号与实际前言的写入权。`allocationMarkerRefusal` 给单条和清单同一个坏记录出处。W203 使用实际同行代码跨度，保持标题存在性判定。
- **审阅与黄金。** 独立规格审阅 2 项高、4 项中；两份代码审阅发现的拼接吞块、历史保号、候选顺序、列表 tab 与扫描开销反例均有处置，见规格末节。黄金在本地 Node 24、Node 22 各 9,346/9,346；只重录七例两策略输出，[审计](../superpowers/audits/2026-12-22-round22-summary.md)。三份台账的 39 项读取与三次迁移预演逐字一致；迁移预演一致不表示每份源文件都迁移成功，也不代替带原伴档的真实预演。
- **本地门禁。** 类型检查通过。并发首跑默认与 win32 策略模拟都分别触发 `write-executor` 的测试钩子与 `write-planner-purity` 的默认超时；改为串行并只在本机用 Bun `--timeout=20000` 后，全量 3,952 过／6 跳过／0 失败，win32 策略模拟 3,187／761／0。未放宽 CI。
- **性能。** `check`、`list`、`close-dry` 增长对照四档均过；`body-all-open` 的 17,600 档在两次分组墙钟对照为 1.59×、1.84×。用同一个冻结夹具做七对交错复测，8,800／17,600 项 CPU 中位 940→950／1,470→1,550 ms，墙钟 733→748／1,194→1,729 ms（最大档 1.45×）。容器密集 200／400／800 项五对交错 `check` 墙钟中位 359→561／478→816／818→872 ms；最大档峰值 RSS 约 100→113 MiB，`list --with-body` 最大档约 111→116 MiB。本机高负载，CI 门槛未变。
- **测试范围。** 原生 Windows 不支持清单捕获是现有平台契约；补了预演拒绝和零写入用例。完整嵌套容器、L1 迁移、原生 Windows 清单能力和发布不在本轮范围。

## 交接正文旧稿（第二十二批，第二十三轮，逐字移自 handoff.md）

## 原文边界与编号保留（第二十一轮，上一轮）

- **编号。** `ledger.ts` 的 `highWaterRecords` / `idMarkerRecords` 给出原文位置和 `owned`，`allocatedMax` 继续考虑兼容值。隐藏的退休仍按精确号保留。隐藏跳号只保护自动取号；显式回填先核对并修成独立记录。v2 路线按精确独立退休号核对，v1 的旧路线读法继续适用。`adopt` 拒绝改变编号历史或既有路线的重建候选。
- **Markdown。** `scan.ts` 的 `containerFacts` 提供完整列表/引用注释与容器围栏的原文行，`archiveMasks` 区分独立缩进代码与列表内容。`hash-scan.ts` 的 `diagnosticHashSpans` 向修复传真实区间。普通 W240 和旧散文保号照常。既有标题恢复及 L1 继续独立。部分列表项同行开围栏、raw HTML 中含注释形文本的 `--body-file` 接缝仍可能被旧判定保守拒绝，见规格 §5。
- **CLI。** `itemDiagnostics` 只列有 W201/W205 的清单项。`list --open` 与其他表选择器互斥；默认 `show` 在本号已关闭正文确证判据相同时省掉重复的表格行。
- **独立审阅与语料。** 规格评审的 3 项阻断、2 项高与 1 项中见规格 §4。代码评审 2 项高、2 项中已加回归并修复，见 §5。默认黄金 9,346/9,346；只重录 14 个案例的两平台输出，[审计](../superpowers/audits/2026-12-21-round21-summary.md)。三份真实台账 51 项读比较及 3 项 `adopt` 预演逐字一致。
- **本地验证。** 类型检查通过；全量 3,917 过 / 5 跳过 / 0 失败，win32 策略模拟 3,152 / 760 / 0。与 `.dist-round21-base` 的五轮增长比较四命令全档通过；容器密集输入 200 / 400 / 800 项三次中位 138 / 162 / 212 ms（Node 24、macOS，非 CI 性能门槛）。

## 交接正文旧稿（第二十一批，第二十二轮，逐字移自 handoff.md）

## 内容归属与读写契约（2026-12-21 第二十轮，上一轮）

- **入口。** 本轮分支 `fix/round20-ledger-boundaries`。现查 `git log --oneline -15`、`git status --short --branch`、`git rev-list --left-right --count origin/main...main`、`issuemd --version`。第十九轮侧枝保留远端原样，不需要合并两次。
- **规格审阅。** 独立评审 4 项高、1 项中；规格 §6 记录分开写权限与旧保号、成套迁移、源区间授权及无声明/坏声明区别。
- **定位。** `src/markdown-blocks.ts` 算原文占位、`ownsMetadataLine`、`visiblePipeLine`；`src/scan.ts` 区分第 2 类结束行、独立缩进代码、跨行代码；`src/ledger.ts` 的旧自由表引用扫描只做保全，`guideMarkerPair` 给校验和同步；`src/adopt.ts` 用表块源位置而非标题赋予首迁权限。
- **读写契约。** `ledger-read.ts` 的 `openCriteriaFields` 和 `body.id/inherited`；`bodyStatusLabels`、`relabelLine` 和 `parseLabelLine` 供多个写入方共用。关闭正文历史, 只有可确认的单行标签才原地更新；多行和附加注释保留。#450 保留 `narrow` 的单记录规则。
- **仍留边界。** 不切换用于历史保号的前言 `high-water`、`expunged`、`skipped`；L1 的旧兼容路径留用；完整容器、显示与批量便利项等下一轮。真实迁移与正式发布未执行。
- **独立审阅与黄金。** 规格 4 项高、1 项中；代码审阅 6 项高均有对应处置与回归（规格 §§6–7）。第十九轮 #455 单独重录 4 例 ×2；本轮另重录 29 例 ×2，[审计分类](../superpowers/audits/2026-12-21-round20-summary.md)。`cases.jsonl`、`inputs.jsonl` 逐字一致。三份真实台账 51 项读比较与三份 adopt 预演均无差异，台账未改。
- **验证。** 最终定向、类型检查通过；默认全量 **3,897 过 / 5 跳过 / 0 失败**，win32 策略模拟 **3,132 / 760 / 0**（高负载期间本地将单测默认超时设为 20 秒），黄金 **9,346/9,346**。增长对照三轮时 `list` 两档受噪声越线，五轮单独复测全档通过，其余三个命令首轮均通过。早期全量的 8 KiB 和提示路径守卫均已修复；新增 legacy 保号回归经红绿验证。当前 CI 状态以实际提交和 `gh run view … --json jobs` 为准。

## 交接正文旧稿（第二十批，第二十一轮，逐字移自 handoff.md）

## 围栏一处；`--!>`；代码跨度与 HTML 块（2026-12-21 第十九轮，上一轮）

- **接手入口。** `fix/round19-fences-and-edges` 已快进合入 `main` 并按本轮授权推送（第十八轮的 9 个提交一起）。侧枝 `fix/round19-code-spans-html` 已推到 origin 同名分支，**未合入**，等 owner 批准语料改动。现查 `git log --oneline -15`、`git log --oneline main..fix/round19-code-spans-html`、`gh run list --workflow ci.yml --limit 5`。
- **开场的 owner 选择（AskUserQuestion）。** 授权推送；L1 保持例外；围栏判定统一；边缘写法本轮都修。修的三条是：多行代码跨度里的行首 `<!--`、容器里的块、`--!>`。
- **设计要点与范围变化。**
  - 规格审阅（3 阻断 6 重要 5 次要）指出，容器支持需要一个按状态剥前缀的容器栈：
    - 块里的 `>` 是内容；
    - 列表内容列要随引用层重置；
    - 引用里的空行与惰性续行要单独处理。

    这远超开场描述，真实台账里也一处没有，所以按约定跳过、报 owner。其余四件照做：
    - ① 围栏：零行为变化，新旧差分 6 万例 0 差异。
    - ② `--!>`：按 HTML 分词器，`<!--!>` 不结束注释。
    - ③ 跨行代码跨度停在 HTML 块：改了默认语料，放侧枝。
    - ④ `htmlBlockLines` 去掉自写的一份规则：差分 5 万例，唯一差异是单独一行的 `</pre>` 等闭合标签，与其它读者一致。
  - L2 不需要裁定，直接修了：`rewriteLabelSpan` 用 `commentOpenAtLineStart` 与 `scanComments`。顺带发现提升的判据块会插进标签行关闭的注释里，导致回退到旧路径，已修。
- **需要 owner 审核的偏差（已按推荐执行）。**
  - M1：容器支持推迟（开场选的是「都修」）。
  - M2：跨行代码跨度一项放在侧枝、不合入 main，等 owner 批准语料改动。按约定，改默认语料须逐个文件批准。
  - M3：`scan-equivalence.test.ts` 的「与第 67 轮实现等价」测试改为在关掉 HTML 块规则的前提下比较（该测试证明的是第 68 轮性能重写）；`scan-work.test.ts` 一条钉住旧读法的测试按 CommonMark 改写。这两处都在侧枝。
- **验证（main 线分支，合入前）。**
  - typecheck 通过。
  - 全量 **3,860 过 / 5 跳过 / 0 失败**；win32 模拟 **3,092 / 760 / 0**（代码审阅修复前；修复后全量 3,860/5/0）。
  - 黄金 **9,346/9,346，零差异**。
  - 增长门禁对 main 构建 4 项 PASS。
  - `real-ledger-probe` 三份真实台账 48/48 逐字相同；三份 `adopt --dry-run` 逐字相同。
  - 侧枝：全量 3,862/5/0，win32 3,097/760/0，黄金在重录后 9,346/0。
  - 审阅：规格独立审阅 3 阻断 6 重要 5 次要（规格 §4，范围修订）；代码独立审阅 0 阻断 4 重要 5 次要，重要全修，次要修 3 条、接受 2 条（规格 §5）。
- **踩到的坑。**
  - ① 交互式 `cp` 别名会卡在覆盖确认上：恢复文件用 `/bin/cp -f`（又踩一次，已停掉卡住的任务）。
  - ② 改了报错文字就会改黄金：需要不动语料时，只改判断、不改文字。
  - ③ rebase 冲突用脚本自动「ours + theirs」拼接，可能拼进一个测试的中间：拼完先跑 `tsc -p tsconfig.test.json`。
  - ④ 侧枝基于中间提交，合入前要先 rebase 到最新的主线分支。
- **推送后 CI。** 推送后手动触发，run 50757866530 五个 job（test、windows、node-min、nightly、release）全部 success。合入后在 main 上：全量 3,860/5/0，黄金 9,346/0。侧枝已推到 origin 的 `fix/round19-code-spans-html`。

### 交给测试者的意见（第十九轮）

见会话最终回复（纯文本、可直接转发）。

## 交接正文旧稿（第十九批，2026-12-21 第二十轮，逐字移自 handoff.md）

## 一个注释词法（2026-12-21 第十八轮，上一轮）

- **接手入口。** 分支 `fix/round18-comment-lexer` 已快进合入 `main`（分支已删），第十九轮按授权一并推送。提交依次为：
  - `test(golden)`：剥 `retiredLive`
  - `docs(spec)`：规格
  - `docs(spec)`：规格审阅修订
  - `docs(plan)`
  - `fix(structure)`：词法与迁移
  - `docs:`：spec.md、CHANGELOG
  - `fix:`：代码审阅
  - `docs(handoff)`

  现查 `git log --oneline -12` 和 `gh run list --workflow ci.yml --limit 5`，逐个 job 看。
- **开场的 owner 选择（AskUserQuestion）。** 注释扫描统一为一个词法；历史偏差全部按推荐保持；`meta.json` 的 `retiredLive` 本轮剥离（只批准这一个文件）；发版继续等迁移预演。
- **设计要点。**
  - 「注释在哪关」原来散在约 12 处，各写 `indexOf("-->", open + 4)`，于是 `<!-->`、`<!--->` 都被当成没闭合；「接续注释在本行关闭」的几处只找第一个 `-->`，不再看其后的 `<!--`。现在一个 `commentEnd` 定关闭位置，一个 `scanComments` 定一行的注释区间与行末状态，各调用方只通过 `skip` 说明「哪些 `<!--` 是文字」。
  - 缺陷 2 的判据是仓库一直用的渲染近似：没闭合的 `<!--` 遮到下一个 `-->`。规格审阅指出，CommonMark 的语法树、pandoc、cmark 在这里各不相同，所以不拿它们当判据。
  - 不做的部分：词法不认反引号（会改变 `` <!-- `a --> `<!--` `` 一类写法）；托管标记解析（`<!-- issuemd:… -->`）不动。
- **需要 owner 审核的偏差（已按推荐执行）。**
  - L1：表格可见性扫描保留「只认独占一行的 `-->` 作接续关闭」的例外，只把它的同行关闭位置换成 `commentEnd`。理由：别处顺带提到的 `-->` 不该改变前面表格的可见性。
  - L2：`reopen-workflow.ts` 的标签改写只换关闭位置，接续状态的推断保持原状。真实台账里没有那种排列。
- **验证。**
  - typecheck（src 与 tests）通过。
  - 全量 **3,849 过 / 5 跳过 / 0 失败**；win32 模拟 **3,085 / 759 / 0**。
  - 黄金 **9,346/9,346，零差异**。剥 `retiredLive` 后与词法改动后各跑一次。
  - 增长门禁对 main 构建 4 项 PASS。
  - `real-ledger-probe` 三份真实台账 48/48 逐字相同；三份 `adopt --dry-run` 逐字相同。
  - 日期平移全量（`ISSUEMD_TEST_DATE=2027-03-15`）只有 2 例失败，都是因为全局打开了 `ISSUEMD_TEST_HOOKS`，与日期无关。
  - 审阅：
    - 规格独立审阅：2 阻断 6 重要 5 次要，全部处理（规格 §5）。阻断是清单漏了 5 处：`expunge-to` 前言、`compaction`/`ledger-edit` 剥注释正则、`ledger-search` 两处、`ledger.ts` 第一个 opener 循环。
    - 代码独立审阅（含新旧差分模糊测试 4 万例）：2 阻断 0 重要 2 次要，全修（规格 §6）。阻断是 `withoutComments` 吞掉未闭合注释，以及重开行被登记成 opener。
- **踩到的坑。**
  - ① 夹具 `canonical-clean.md` 末尾的 `### …` 不是结构标题，要测 W262/W292 就遮一个 `## H2`。
  - ② 改「剥注释」一类函数时，未闭合的情形要按旧行为保留原文：有调用方靠它发现未闭合注释。
  - ③ 下游用 `comments[i] && !commentOpeners.has(i)` 判断「从注释里开始」，所以不要随手往 `commentOpeners` 里加行。

### 交给测试者的意见（第十八轮）

见会话最终回复（纯文本、可直接转发）。

## 交接正文旧稿（第十八批，2026-12-21 第十九轮，逐字移自 handoff.md）

### nightly 重新有用；行首注释是 HTML 块（2026-12-21 第十七轮，上一轮）

- **接手入口。** 分支 `fix/round17-nightly-and-masks` 已快进合入 `main`，按本轮授权推送（分支已删）。提交依次：`docs(spec)`、`ci(nightly)`（去掉 mutation check 一步）、`test:`（钉日期）、`fix(structure)`（注释块规则）、`chore(golden)`（删退役工具）、`docs(spec)`（规格审阅处理与语料盲点）、`docs:`（spec W292、CHANGELOG）、`fix:`（代码审阅）、`docs(spec)`（代码审阅处理）、`docs(handoff)`。现查 `git log --oneline -12` 和 `gh run list --workflow ci.yml --limit 5`（含 `workflow_dispatch` 触发的 nightly），逐个 job 看。
- **分诊。** 测试者台账最后一次提交早于第十六轮开工，三条未决都在等复测。已关闭但不是「已修」的 26 条逐条重看，理由都还成立，不重开。本轮工作全部来自内部：一是 nightly 连红（交接没记，因为当时只看 push 触发的 run），二是交接「已知未修」里的遮挡缺口。分析时又查出 `tests/cli/appendix-ambiguity.test.ts` 有 3 条测试写死了 `(2026-12-20)` 的复核标题，从 12-21（UTC）起在 main 上就会失败。
- **设计要点（owner 要求「从头设计会怎样」）。**
  ① nightly 的问题不只是「空列表没处理」。整理过的语料（`curated: true`）让 `golden-mutation-check` 拒绝批准任何退役；候选按 `测试文件:行号` 匹配，语料冻结后只会衰减到 0；即使跑通，它也只会因「缺口」失败，而 0 个候选不可能有缺口。所以删掉整条判定/证明流水线。A 方案「空列表无操作」只是让一个空转的步骤变绿。已退役的用例仍有三处守着，不丢防护：`golden.mjs record` 的「退役用例仍在」检查、对应的测试、`golden verify`。
  ② 行首 `<!--` 开一个第 2 类 HTML 块，闭合后不算段落；行内开的注释闭合后段落继续。原来两个方向都错：单行注释之后的 `<foo-bar>` 没有遮住后文；`text <!-- a` / `b -->` 之后的 `<foo-bar>` 遮过头。现在一个判断 `startsCommentBlock`，两处遍历各记一位「这段注释是不是块」。不换 CommonMark 库：项目零运行时依赖、需要按行映射，而这个缺口只是一位状态。
- **需要 owner 审核的偏差（已按推荐执行）。**
  K1：删除测试退役工具（`golden-retire`、`golden-mutation-check`、`golden-mutants`、`golden-approval`、`build.mjs --from` 等，约 3,000 行），而不是只修空列表。失去的是「用语料证明测试可删」的能力，而整理过的语料本来就禁止它；测试者台账 #319「退役常规流水线」随之不再有对象。
  K2：nightly 改为全量测试 + 5 轮增长门禁，超时从 120 分钟降到 45 分钟。
  K3：#446 第二次审视后仍维持「写后行号」。
- **验证。**
  - typecheck（src 与 tests）通过。
  - 全量 **3,841 过 / 5 跳过 / 0 失败**，win32 模拟 **3,077 / 759 / 0**。这是代码审阅修复之前的结果；修复后 check/body/cli 1,078 例全绿，合入后在 main 上又跑了一次全量，见下面的「推送后 CI」。
  - 黄金 **9,346/9,346，零差异**（每个阶段都跑）。
  - 增长门禁对 main 构建 4 项 PASS。
  - `real-ledger-probe` 三份真实台账 48/48 逐字相同；三份 `adopt --dry-run` 逐字相同；`retirement-probe --self-test` ok。
  - 审阅：规格独立审阅 1 阻断 4 重要 6 次要，全部处理（规格 §4）；阻断是 `staleToken` 仍被 record 使用，已保留。代码独立审阅 0 阻断 0 重要 5 次要：修 1 条、加注释 1 条、3 条记为已知（规格 §6）。
- **踩到的坑。**
  ① zsh 里 `L="a b c"; cmd $L` 不拆词，要用数组 `L=(a b c)`（又踩了一次）。
  ② `bun test` 直接读 `src/*.ts`：全量测试在后台跑时不要改 src。
  ③ 写死日期的复核标题跨日后就会失败：写入复核记录的测试文件要用 `pinnedDate`。
  ④ nightly 只在 schedule/dispatch 时跑，推送后的核对要单独看它。
- **推送后 CI。** 推送后用 `gh workflow run ci.yml --ref main` 手动触发，run 50717471160 五个 job 全部 success：test、windows、node-min、nightly（不再有 mutation check）、release。手动触发会按 concurrency 取消同一提交的 push run（50717458562 显示 cancelled，属正常）。合入后在 main 上：全量 3,841/5/0，win32 3,077/759/0，黄金 9,346/0；全局 `issuemd` 已按 main 重建。

#### 交给测试者的意见（第十七轮）

见会话最终回复（纯文本、可直接转发）。

## 交接正文旧稿（第十七批，2026-12-21 第十八轮，逐字移自 handoff.md）

### 损坏历史的保护区：一处定义、一处执行、看结果（2026-12-21 第十六轮，上一轮）

- **接手入口。** 分支 `fix/round16-damaged-region` 已快进合入 `main` 并按本轮授权推送（分支已删）。提交依次：`docs(spec)`（规格）、`docs(spec)`（规格审阅修订）、`docs(plan)`（计划，**也带上了先写的失败测试**）、`fix(archive)`（实现与黄金重录）、`docs:`（spec §3.11、W273 参考、CHANGELOG）、`fix:`（代码审阅）、`docs(spec)`（代码审阅处理）、`docs(handoff)`。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，逐个 job 看。
- **分诊。** 开场时测试者已复测 #441–#444（含 N6、N7）为已修；未决 #445（P3：被遮住的完好帧在回执与 `--fix-hashes` 里被叫成 W273）、#446（P3：dry-run 回执的 W273 行号是写后行号）、#447（P2：损坏之后别号的备注指针被 `compact --closed-records` 搬走；损坏之前的搬动报含糊的 conservation 错误）。#445、#447 属实；#446 符合既有约定（spec「skipped #N (cited at Ln)」：写入输出指写后文件），不改。分析时另查出 N8（损坏之后的 **body** 指针同样被搬走——测试者建议的「把备注指针加进预测」覆盖不到）、N9（带 `--note` 的写入规范掉 EOF 多余空行，在损坏台账上被误拒；main 上就有）。
- **设计要点（owner 要求「从头设计会怎样」）。** 根因是「保护区」一个定义、两处执行：提交门在 `judged`（记录折叠前）视图上判，`compact --closed-records` 传的 judged 是原文对原文，等于不查；写入方的位置预测只列了内联帧。改为：①`damagedRegionChange` 一个函数回答「这次写入改没改保护区」，返回划界的那条问题以便说出原因；②提交门**总是**拿磁盘原文对实际写出的文件跑它，`judged` 只留给历史并集；③写入方不再预测位置（`moves` 分支删除），只有要「该号跳过、其他照常」的 `compact --closed-records` 逐号自查；④起点改为边界之后第一个非空行（规格审阅：边界是附录标题时，附录顶部的插入原本只靠 strip 豁免），并要求区前后一行是空行（代码审阅：防 setext/惰性续行/type-7 改变区内读法）；⑤`reservedIds` 按集合比较（误拒的直接原因）；⑥末端证明不了的旧式归档不当边界（新起点下暴露的旧缺口）；⑦EOF 空行不算历史（N9）。不做：去掉 `judged` 让门展开记录（等于记录成为一等数据的大改）；W273 自动修复（真实台账 W273/W262/W292 均为 0）。
- **需要 owner 审核的偏差（已按推荐执行）。** J1：#447 判据 1 改判——损坏**之前**的备注外移与记录折叠放行（测试者期望 W273 拒绝）。J2：门因保护区拒绝时统一说 `issuemd: refusing to write; W273 at Lx (#N): …; repair it first (see 'issuemd check')` + 原修复提示（原来是「close note history would change…」+ 问题列表）；expunge、prune 等经门拒绝的写入都变成这句。J3：**推翻第十五轮 I3**——正好结束在边界上的帧可以搬走/expunge（它在区前）。J4：保护区没被碰、只是历史并集变了的通用拒绝，只列这次写入**新增**的问题，不再附「先修 W273」提示。J5：损坏台账上带 `--note` 的默认关闭（备注进记录）、批量关闭由 exit 3 改为放行，且与健康台账一样走记录形态（原来退回旧形态把备注留在附录）。
- **验证。** typecheck（src 与 tests）；全量 **3,901 过 / 5 跳过 / 0 失败**；win32 模拟 **3,137 / 758 / 0**；黄金 **9,346/9,346**（对 main 审计重录 8 例、11 处差异含 win32：门的说法 2×2、带备注关闭 exit 3→0 共 2、记录形态代替旧形态回退 2（含重复行号「L83, L83」消失）、回执行号取写出文件 2；cases/inputs 逐字节不变；代码审阅修复后黄金零差异）；增长门禁 4 项 PASS（与 main 同机对照）；`real-ledger-probe` 三份真实台账 48/48 逐字相同；三份 `adopt --dry-run` 逐字相同。审阅：规格独立审阅（2 阻断 4 重要 1 次要，全部处理，规格 §6；阻断由「新起点」一并解决）；代码独立审阅（1 阻断 2 重要 4 次要：阻断与重要全修，次要修 3 条、接受 1 条，规格 §7）。
- **踩到的坑。** ①`git commit -- PATH` 会把已暂存的其他文件一并提交（rtk 输出里的「2 files changed」不是误报）：暂存失败测试后不要再用 pathspec 提交别的。②原型验证保护区规则很便宜：照抄函数到 scratch 脚本，从 `.dist-test/src/*.js` import，对「写前文件 / 写后文件」直接跑。③在 `.dist-test/chunks` 里插桩调试后必须从备份恢复或重建，否则后续黄金验的是插桩版。④损坏台账上 `close --note` 是否碰附录取决于是否折叠成记录：默认关闭的备注进伴档，要测附录内联帧用 `--keep-body`。⑤起始台账自带 `## Appendix`，夹具别再追加一个（会变成 W266）。⑥`tests/commit-seam.ts` 的 `__commitWithArchiveForTest` 走写伴档分支，用例要 `test.skipIf(!archiveWrites)`。⑦zsh 里变量不按空格拆，批量传测试文件用 `${=files}`；`q` 是本机别名。
- **推送后 CI。** run 50666908441：test、node-min 一次 success；原生 Windows 第一次失败在与本轮无关的 `tests/tools/golden-tools.test.ts:1106`（「--only with an unknown id exits 2 before running anything」，Windows runner 上 7.4 s 超过 bun 默认 5 s 超时），`gh run rerun --failed` 后 success（nightly/release 按设计跳过）。这条若再超时，给它显式超时或减少它启动的子进程。

#### 交给测试者的意见（第十六轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#445、#447 已修待复测（#447 判据 1 改判），#446 按设计关闭；N8、N9 建议补记。

## 交接正文旧稿（第十六批，2026-12-21 第十七轮，逐字移自 handoff.md）

### 附录有歧义时先说结构，再说内容（2026-12-21 第十五轮，上一轮）

- **接手入口。** 分支 `fix/round15-appendix-content` 已快进合入 `main`，按本轮授权推送（分支已删）。提交依次：`fix(archive)`（阶段 A，#442、N6，含回归测试）、`docs(spec)`（规格与规格审阅修订、计划）、`fix(archive)`（阶段 B，#441、N7）、`docs:`（spec §3.10、W273 参考、CHANGELOG）、`fix:`（代码审阅）、`test(golden)`（重录 3 例）、`docs(spec)`（代码审阅处理）、`docs(handoff)`。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，逐个 job 看。
- **分诊。** 开场时测试者已复测 #435、#436 为已修；未决 #441（P3：附录有歧义、同时有真实损坏帧时，四个写入方先报 W273，`sync --fix-hashes` 被挡）、#442（P3：第十四轮规格要求删的两处「恰好一个附录」判断漏改：expunge 报证据损坏，`sync --appendix-strays` 以 `ambiguous-appendix` 跳过），均属实。分析时另查出 N6（附录标题被 `<pre>`/注释包住时，`show` 把伴档里完好的正文显示成「(closed, no body kept)」：展开的记录指针落进了遮挡块）、N7（expunge 会被别号的损坏帧挡住，其它写入方只看本号）。审阅又查出几处同类：搬帧时落在别号损坏之后报含糊的「conservation check failed」、`close-workflow.ts` 另有一句 W273、展开视图上的 W266 行号与 check 不一致、`show` 的 W278 标签与「从 git 恢复」建议用错了地方。
- **设计要点（owner 要求「从头设计会怎样」）。** 第十四轮把附录写入的拦截收在提交处，前提是写入方要么规划成功、要么失败理由与附录无关；本轮的问题都是这个前提被打破。①**先结构后内容**（`ledger.ts` 的 `appendixContentRefusal`，一处）：附录有歧义时，读附录内容得出的写入拒绝（复核历史损坏、证据证明不了自己）让位给门的句子——门的下一步多半能自动完成（adopt），合并还会挪动内容拒绝要点名的行号。②**复核历史的范围只有一条规则**（`close-notes.ts` 的 `closeNoteHistoryRefusal`，六个调用点）：本号与无主的问题；搬/删帧的写入方再按位置判，与提交门同一条位置规则（`damagedHistoryStart`）。③**`--fix-hashes` 与门共用保护区**：损坏历史只读，之前的正文照修。④**读不出来就说读不出来**：展开的记录落在遮挡之后（`closed-record.ts` 的 `recordLanding`），遮挡延到附录末尾时按「读不出来」报。⑤展开视图登记来源文件（`registerLedgerView`），`writableAppendix` 在视图上被问时报文件行号。不做：把已关闭记录做成解析模型的一等数据（大重构，只换边角情况）；写入方各自声明会不会碰附录（取决于数据）。
- **需要 owner 审核的偏差（已按推荐执行）。** I1：附录有歧义时，W273/证据损坏一律等合并或解除遮挡后才报（先结构后内容）。I2：`sync --fix-hashes` 遇附录里的损坏帧不再拒绝：从保护区起点（损坏前最近的完好边界）到文件末尾逐个跳过（理由 `close note history is damaged (W273 at Lx)`），之前的照常修；损坏在所有附录之外时仍拒绝。黄金 2 例 exit 3 → 0。I3：搬帧的写入方按「范围内的帧」判位置，不区分这次搬哪几条：例如 `--keep-latest 1` 留下的那条落在别号损坏之后，整条也拒绝（说法是那条损坏的 W273，不再是 conservation check failed）。I4：`show` 遇读不出来的已关闭记录，正文处改为「(closed; its closed record cannot be read; see the warning on stderr)」，伴档缺失的老情况同样（原来误显示「no body kept」）；测试者台账没有伴档，对已关闭项跑 `show` 会看到这一新占位。附录被遮住导致读不出来时警告不标 W278、不建议恢复伴档。I5：`sync --appendix-strays --json` 的跳过理由去掉 `ambiguous-appendix`（重复附录时 exit 3，与遮住的附录一致）。
- **验证。** typecheck；全量 **3,890 过 / 5 跳过 / 0 失败**；win32 模拟 **3,135 / 750 / 0**；黄金 **9,346/9,346**（对 main 审计重录 3 例 × 2 平台：`--fix-hashes` 2 例 exit 3→0；`expunge 5` 1 例仍 exit 3、原因改为无主损坏；cases/inputs 逐字节不变；代码审阅修复前后两次审计逐字相同）；增长门禁 4 项 PASS（对 main 构建同机对照，close-dry 17,600 项约 4.5 s，本机此刻偏慢、基线同样）；`real-ledger-probe` 三份真实台账 48/48 逐字相同；三份 `adopt --dry-run` 逐字相同。审阅：规格独立审阅（1 阻断 4 重要 3 次要，全部处理，规格 §5）；代码独立审阅（0 阻断 3 重要 3 次要：重要全修并补「修复前失败」的测试，次要修 2 条、接受 1 条，规格 §6）。
- **踩到的坑。** ①附录里任何托管块的 `<!-- … -->` 都会在第一个 `-->` 处关掉一个未闭合的注释：「注释遮到文件末尾」在真实台账里几乎不可能，能遮到末尾的是没闭合的 `<pre>`（CommonMark 第 1 类）。②`closed-record.ts` 的 `parse` 是 `parseLedger(lines.join("\n"))`，会丢掉文件末尾的空行，掩码按解析后的行索引：凡是拿掩码判断的地方都用 `ledger.lines`，不要用调用方的 `lines`（代码审阅重要 1）。③默认 close 的复核备注进伴档里的记录，附录里没有内联帧：要测内联备注，用 `close --keep-body` 之后再 `--note`（`base()` 的 #2）。④提交门 `closeNotesPreserved` 对 expunge 有自己的「被删号」过滤，规划器放宽范围时门也要同步（含 `reservedIds`）。⑤矩阵里 `close 1 --keep-body` 遇 `<div>` 会放行：遮挡块开在 #1 正文末尾，被关闭一起带走（第十三轮坑⑤）。⑥`section --retire` 要求伴档已存在：`base()` 没有伴档。⑦worktree 里的 `node_modules` 软链要先单独删（不带结尾斜杠）再 `git worktree remove`。
- **推送后 CI。** run 50653108384 一次通过：test、原生 Windows、node-min 全部 success（nightly/release 按设计跳过）。

#### 交给测试者的意见（第十五轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#441、#442 已修待复测；N6、N7 建议补记。

## 交接正文旧稿（第十五批，2026-12-21 第十六轮，逐字移自 handoff.md）

### 附录有歧义时：读照常认，写只拦一处，原因只说一次（2026-12-20 第十四轮，上一轮）

- **接手入口。** 分支 `fix/round14-appendix-recognition` 已快进合入 `main` 并按本轮授权推送（分支已删）。提交依次：`fix(body)`（阶段 C，#435）、`docs(spec)`（规格与审阅修订、计划）、`fix(archive)`（阶段 A + 守卫 + B，#436 与 N2–N5，含黄金重录）、`docs:`（spec §3.9、W273 参考、CHANGELOG）、`fix:`（代码审阅）、`docs(handoff)`。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，逐个 job 看。
- **分诊。** 开场时测试者已复测 #432–#434 为已修；未决 #435（P3：`body --move-evidence` 附录拒绝 exit 2）、#436（P3：备注外移遇重复/遮住附录报 W273），均属实。分析时另查出同根的 N2（`check` 在 W266 外把完好复核帧报 W273、`show` 说 incomplete）、N3（`close --note`、`sync --fix-hashes` 被 W273 挡）、N4（重复附录下退休槽报 W278「recover the matching ledger and archive」、伴档帧报无主 W279「put a pointer back」、附录 H3 下章节指针报「放错位置」、`read --archived`/`section --retire` 说找不到标题）、N5（重复附录 + 复核帧时 `rename` 已关闭项被备注保护拒绝，指引让人改完好的帧）。
- **设计要点（owner 要求「从头设计会怎样」）。** 根因：「附录不是恰好一个」被约 12 处各自解读，读取侧有的认、有的不认，写入侧靠「不认 → 判损坏」顺带拦截，理由与下一步都错。三条规则：读照常认（规则 A）、写在提交处只拦一处（规则 C，单点执行，写入方不必记得问门）、原因在根上只报一次（规则 B）。比「在清单里标记被挡住」更好：去掉一个特例而不是加一种状态，读取口径与正文块一致。
- **需要 owner 审核的偏差（已按推荐执行）。** H1：附录有歧义时，任何改附录行的写入都拒绝（严格口径，单点执行）；原地改正文块标题（rename，dogfood #23 的决定）与写入自己解除歧义（第十三轮）除外。代价：`compact --closed-records` 由逐条以 W273 跳过、exit 0 改为整条 exit 3；`section --retire`/`--to-archive`、`sync --appendix-strays`、expunge 等改为同一句话 exit 3。H2：`sync --fix-hashes` 跳过有歧义附录里的行（短理由 `ambiguous appendix (see W266/W262 in 'issuemd check')`），正文照常修。H3：reopen 收紧第十三轮 G3：仅可见重复时，#N 在附录里有归档、指针、判据记录或复核帧都被拒（G3 只列前两种）。H4：写入方被复核历史挡住时统一句子 `W273 at Lx (#N): close note history is damaged (<原因>); repair it first (see 'issuemd check')`（原来六处各写一句；expunge 原来最多列 3 个行号，现只点第一个）。不做：W250 每条照旧带门的句子（规格 §5 次要 7）。
- **验证。** typecheck；全量 **3,857 过 / 5 跳过 / 0 失败**；win32 模拟 **3,118 / 734 / 0**；黄金 **9,346/9,346**（重录 10 例 ×2 平台，对 main 审计，cases/inputs 逐字节不变：`body --move-evidence` exit 2→3 共 3 例；W273 统一措辞 7 例：`close --note` 4、`sync --fix-hashes` 2、expunge 1。审计中途发现 round20 三例钉住「重复附录时 rename 同步所有正文块标题」，据此给守卫加了「原地改标题」例外，三例恢复原样）；增长门禁 4 项 PASS（与 main 同机对照）；`real-ledger-probe` 三份真实台账 48/48 逐字相同；三份 `adopt --dry-run` 逐字相同。审阅：规格独立审阅（0 阻断 5 重要 6 次要：重要 4 条采纳、1 条不采纳并写明理由，规格 §5）；代码独立审阅（1 阻断 2 重要 5 次要：阻断与重要全修，次要修 2 条、接受 3 条，规格 §6）。
- **踩到的坑。** ①比较两份台账的行时，候选要按 `source.finalNewline` 补回结尾换行再解析（与 `structuralView` 同一做法），否则以多余空行结尾的文件里，最后一节会少一行（代码审阅阻断 1）。②关闭复核帧自己的 `~~~` 载荷在 `masks.fenced` 里为真：判断「整帧被遮住」只能看标题行是否在围栏里，不能要求整帧都不在围栏里。③W292 只在没有 E120 时由 check 发出，W262 在 E120 时也不发（解析提前返回）：凡是「这个原因已由 W262/W292 报了」的抑制，都要在 E120 时失效。④探针测试文件放在 `tests/` 下会被 layering 门禁（测试命名规则）抓到，用完立即删。⑤win32 模拟下外移类命令先报「不支持写伴档」：只在 `archiveWrites` 时断言它们的附录拒绝。⑥本机 Python 3.9 遇长中文行仍会误报编码错误：改中文文档用 Edit 工具或 Node 脚本。
- **推送后 CI。** run 50631112363 一次通过：test、原生 Windows、node-min 全部 success（nightly/release 按设计跳过）。

#### 交给测试者的意见（第十四轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#435、#436 已修待复测；N2–N5 建议补记。

## 交接正文旧稿（第十四批，2026-12-21 第十五轮，逐字移自 handoff.md）

### 遮住的重复小节；附录写入只有一道门（2026-12-20 第十三轮，上一轮）

- **接手入口。** 分支 `fix/round13-hidden-duplicates` 已快进合入 `main` 并按本轮授权推送（分支已删）。提交依次：`docs(spec)`（规格与审阅修订、计划）、`fix(adopt)`（阶段 1，#432）、`fix(check)`（阶段 2，#433，含黄金重录）、`fix(archive)`（阶段 3，N1，含黄金重录）、`docs:`、`fix:`（代码审阅）、`test:`、`docs(handoff)`。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，逐个 job 看。
- **分诊。** 开场时测试者已关闭 #426、#430、#431；未决只有 #432（P2，丢内容）、#433（P3，下一步不可执行），均属实。分析时另查出 N1：默认 close（无正文备份、走「删旧指针」）遇两个可见附录 exit 3 并报内部断言 `Archive pointers need exactly one visible ## Appendix`；同时各写入方对「遮住/重复」的检查顺序、措辞、退出码各不相同，`sync --archive-lost`/`--criteria-items` 完全不查（规格审阅 B1）。
- **设计要点（owner 要求「从头设计会怎样」）。** 三个缺陷同根：同一事实多处各自判断。①可见性两种含义各起准确名字（`unfenced` 与 `contentHidden`），自动标记一个判定。②「哪些标题被遮住」一个来源，提示由它生成，adopt 合并读同一个判定；遮住的修复是「先解除遮挡、再合并」，解除说法一处（`unhideStep`：注释在标题前以 `-->` 关闭；`<div>` 型要空行；`<pre>` 型在标题前关闭）。③「写到哪」与「能不能写」合成一个函数 `writableAppendix`，拿到目标即已过门。模型 B 不变（遮住的标题仍是结构）。
- **需要 owner 审核的偏差（已按推荐执行）。** G1：所有附录写入拒绝统一 exit 3（reopen、prune、`close --keep-body` 原为 2；compact 汇总「有 3 就 3」、`close --criteria-manifest` 汇总「有 2 就 2」照旧）。G2：拒绝句尾统一加 `, then retry`，因此 check/show/list 的 W250「cannot prune: …」也带这一截，prune 的拒绝是「…, then retry; nothing written」，略重复但每句正确（代码审阅 M3，接受）。G3：reopen 的口径——附录被遮住时总拒绝（遮住的帧查不到），只有可见重复附录时仅在 #N 有归档或指针才拒绝（原来一律拒绝）；`prune` 可修剪判定也过门，附录被遮住时 W250 的修剪提示、expunge 同样说不能修剪。G4：`sync --archive-lost`、`sync --criteria-items` 遇重复或遮住的附录由「写进第一个」改为拒绝。
- **验证。** typecheck（src 与 tests）；全量 **3,825 过 / 5 跳过 / 0 失败**；win32 模拟 **3,097 / 723 / 0**；黄金 **9,346/9,346**（阶段 1 零差异；阶段 2 重录 1 例 ×2 平台：adopt 拒绝只遮一个标题时 `before them`→`before it`；阶段 3 重录 25 例 ×2 平台：`, then retry` 19 例、exit 2→3 共 7 例（与前者重叠）、遮住附录的拒绝点名块与步骤 5 例、重复行号取自原台账 1 例；均对 main 审计，cases/inputs 逐字节不变）；增长门禁 4 项 PASS，close-dry 与 main 交替测三轮一致（本机此刻 17,600 项约 3.6–4.0 s，基线同样慢，非回退）；`real-ledger-probe` 三份真实台账 48/48 逐字相同；三份 `adopt --dry-run` 逐字相同。审阅：规格独立审阅（1 阻断 5 重要 5 次要，全部处理，规格 §5）；代码独立审阅（0 阻断 3 重要 8 次要：重要全修，次要修 6 条、2 条接受，规格 §6）。
- **踩到的坑。** ①`npm run golden`（`golden.mjs verify`）默认重放 `.dist-test`，不会自己重建：改完 src 先 `node scripts/build.mjs --out .dist-test`，否则验的是旧构建。②`build.mjs --out` 只收 `.dist-…` 名：基线在 main 的 worktree 里构建再 `mv` 到本仓库（worktree 需要 `node_modules` 软链）。③`cli.ts` 只减不增（layering 门禁），`write/executor.ts` 上限 600：兜底放在 `write/policy.ts`，执行器只改一行。④`expandRecords` 也调 `insertAtAppendixTop`：它是内存展开（`commands/read.ts` 也用），在那里过门会让读取失败，所以目标附录改由调用方传入。⑤夹具里把 `<!--` 放在最后一条正文末尾时，关闭会连同正文移走遮挡块（写入门按 planned 判断，放行是对的）；要测「遮住」得让遮挡块属于另一条 issue。⑥需要写伴档的用例在 win32 模拟下要 `test.skipIf(!archiveWrites)`。⑦本机 `/usr/bin/python3` 是 3.9：源码里有很长的中文行时，分词器会误报 `Non-UTF-8 code starting with '\xef'`（写成文件也一样，不只是 stdin）；把长文本放进单独的数据文件、脚本里读进来。
- **推送后 CI。** 第一次推送（run 50596906321）原生 Windows 失败：新回归测试拼期望的 `next` 用了裸路径，Windows 上 CLI 会给含反斜杠的路径加引号；改用 `ledgerArgument` 后 run 50597690920 一次通过：test、原生 Windows、node-min 全部 success（nightly/release 按设计跳过）。教训：测试里凡是比对 CLI 打印的路径，都用 `ledgerArgument`/`pathArgument` 生成期望。

#### 交给测试者的意见（第十三轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#432、#433 已修待复测；N1 建议补记。

## 交接正文旧稿（第十三批，2026-12-20 第十四轮，逐字移自 handoff.md）

### 词从台账来；一个角色一个小节（2026-12-20 第十二轮，上一轮）

- **接手入口。** 分支 `feat/round12-ledger-words` 已快进合入 `main` 并按本轮授权推送（分支已删）。提交依次：`docs(spec)` ×2（规格与独立审阅）、`fix(vocabulary)`（阶段 1，#430 与同类）、`fix(messages)`（阶段 2，#431）、`feat(adopt,check)`（阶段 3，#426 判据 3，含黄金重录）、`docs:` ×2、`fix:`（代码审阅）、`docs(handoff)`。规格 `docs/superpowers/specs/2026-12-20-words-from-the-ledger-design.md`（§6 规格审阅、§7 代码审阅），计划同名在 `plans/`；`docs/spec.md` §3.7。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，逐个 job 看。
- **分诊。** 开场时测试者台账：#425、#427、#428、#429 已由测试者关闭；未决 3 条全部属实：#426（判据 3：重复附录在任何拼写下都是 W266，adopt 却说「已规范」；有别的错误时转换又以「会丢失」拒绝）、#430（预览帧标题用中文）、#431（半英文台账的 sync/close/list 消息用词表拼写）。顺着 #430 的根因查出同类写入缺陷：英文台账上 `rename` 把 `（已关闭，正文保留）` 写进台账、`archive --adopt` 写中文伴档头、`compact --close-notes` 写中文指针标签、`sync --criteria-items` 写中文记录。
- **设计要点（owner 要求「从头设计会怎样」）。** ①语言是台账的属性：生成函数没有「不知道语言」的状态，词表参数必填；「未声明即中文」只在 `LEGACY_LANG` 定义一次；门禁让 src 无法点名单一语言词表。②词表的小节拼写只用来写新标题，称呼已有小节只问台账（`sectionName`）。③「一个角色一个小节」是一条规则：adopt 合并重复 H2（状态口径除外）。用实验否掉了两个替代方案：让 adopt 对规范台账幂等、取消早退（黄金 3,280 个台账输入里 1,836 个会被改写，代价太大）；把 W266 统一成 E112（E112 挡所有写入，重复附录只该挡归档写入，码按后果分、修复路径统一指向 adopt）。
- **需要 owner 审核的偏差（已按推荐执行）。** F1：重复附录仍是 W266（警告、`--strict` 失败、只挡归档写入），没有改成 E112；修的是 adopt（合并）与下一步（W266/E112 的 `next`、所有重复附录拒写的同一句话）。这改写了测试者 #426 判据 3 的「统一为 E112」一支，按「修 adopt 早退」一支完成。F2：合并不只附录，怎么用/索引/已关闭/正文的重复也合并（原来正文、怎么用的重复会以「丢内容」拒绝）；被注释/raw HTML 遮住的标题不参与；宿主是文档顺序第一个（附录在正文之前时合并后仍在那里）。F3：adopt 的「已规范」说实话，只计台账文本里 `--strict` 会失败的警告（伴档类 W278 不计，那不是格式问题）；Orca 真实台账的 `adopt --dry-run` 报告因此多一句「1 warning(s) remain …」，台账字节不变。F4：英文台账上证据移动的预演令牌变化一次（帧标题参与布局哈希），旧预演 exit 4 需重新预演；`narrow --note` 的输入校验发生在读台账之前，示例照旧同时列两种拼写。
- **验证。** typecheck（src 与 tests）；全量 **3,806 过 / 5 跳过 / 0 失败**；win32 模拟 **3,079 / 722 / 0**；黄金 **9,346/9,346**（阶段 1、2 零差异；阶段 3 有意重录 32 例 × 2 平台，对上一版 main 审计，cases/inputs 逐字节不变、写出快照不变：check 13（E112/W266 的 `next`、W250 内嵌原因）、close 7 / reopen 3 / prune 1 / body --move-evidence 1（统一措辞与合并下一步）、adopt 5（4 例「remain」、1 例重复索引多一行合并说明）、list 1、show 1）；增长门禁 4 项 PASS，与上一版 main 耗时一致（close-dry 17,600 项约 2.4 s）；`real-ledger-probe` 三份真实台账（issuemd_dogfooding、cafe_dogfooding、orca_archived_files/issue-20261023.md）51/51 逐字相同；三份 `adopt --dry-run` 两份逐字相同、Orca 那份只多 F3 的一句。审阅：规格独立审阅（2 阻断 8 重要 5 次要，全部处理，规格 §6）；代码独立审阅（0 阻断 3 重要 7 次要：重要全修、次要修 4 条、3 条写为接受的限制，规格 §7）。
- **踩到的坑。** ①`--report` 文件不能含 `FILE` 占位（`LEDGER`）：写入守卫会以内部错误拒绝；planner 在生成报告前按真实路径渲染。②`checkParsedLedger(ledger, "")` 不读伴档，W278 这类只有 `check FILE` 的完整流程（`inspectLedger`）才有。③含长中文行的 Python 编辑脚本照旧写成文件（stdin 会报编码错）。④真实台账探针第一次跑时中途退出、重跑通过（多半是测试者同时在改那份台账）；探针只读。⑤技能参考文件单行 ≤1,000 字符的测试只在全量里出现，改 references 后要跑。⑥`write/planners/adopt.ts` 行数天花板 182：不要抬，压代码。
- **推送后 CI。** run 50580507668 一次通过：test、原生 Windows、node-min 全部 success（nightly/release 按设计跳过）。

#### 交给测试者的意见（第十二轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#426（判据 3 按「adopt 合并 + 下一步」口径）、#430、#431 已修待复测。

## 交接正文旧稿（第十二批，2026-12-20 第十三轮，逐字移自 handoff.md）

### 台账语言的两层规则；关闭格含义一条规则（2026-12-20 第十一轮，上一轮）

- **接手入口。** 分支 `feat/round11-ledger-language` 已快进合入 `main` 并按本轮授权推送（分支已删）。提交依次：`docs(spec)` ×2（规格与独立审阅）、`refactor(vocabulary)`（LEXICON、读生成文字的正则两种拼写、AST 门禁）、`feat(sections)`（#426/D5）、`feat(messages)`（#425/#427、CLI 叙述英文）、`feat(close,reopen)`（D2）、`feat(new)`（#428/D4）、`feat(adopt)`（D1/#429）、`feat(adopt,check)`（D6）、`docs:`、`fix:`（代码审阅）、`docs(handoff)`。规格 `docs/superpowers/specs/2026-12-20-ledger-language-design.md`，计划同名在 `plans/`；`docs/spec.md` §3.6。现查 `git log --oneline -14`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，逐个 job 看。
- **分诊。** 开场时测试者台账 5 条未决 #425–#429 全部属实，本轮全修。owner 对第十轮偏差的意见：D1 本轮翻译完（做了，且改为只用英文，见 E1）；D2 重新看（改为 `**关闭理由**`）；D3 无需处理；D4 与 #428 同根因（统一）；D5「统一」（标题也两种拼写都认）；D6 adopt 之后改成台账拼写（做了）。
- **设计要点。** 见规格 §1：问题根源是「哪些输出算台账语言」没有定义。两层规则让每个输出点不用再判断；所有中文词进词表、AST 门禁让 #425 这类漏网写不进去。D2 的根源是同一格的含义判断散在四处，收成 `closedCellIsCriteria`。D6 的根源是 W293 与 adopt 的改写各写一份，收成 `foreignSpellings`。
- **需要 owner 审核的偏差（已按推荐执行）。** E1：adopt 报告与报错对中文台账也改成英文（引用的台账词照旧中文），没有做双语——双语要永久维护两份约 130 句；同理 list/show 的说明句（`(no body block)`、关闭复核记录行的括注等）也变英文，只有列名「判据」和「关闭复核记录」随台账。E2：中文台账里 `## Appendix`/`## Details` 等英文角色标题现在就是该角色，与中文同角色标题并存时报 E112（附录是 W266）；三份真实台账无英文 H2，不受影响；改写了测试者 #426 判据 4。E3：`new --from-manifest` 也按条目内容定语言（取消第十轮 D4 的例外，改写了 #428 判据 3）；给了起始词表里的状态词时以它为准（`--status 未决` + 英文标题 → 中文台账）。E4：D2 的接受限制——`--drop-body` 关闭、非已修、且格子是从正文提升来的判据时，骨架 reopen 会把它写成 `**关闭理由**`（来源已随正文丢弃，今天就是这样）。E5：W293 现在也报中文台账里的英文正文标签与结构（advisory，不影响 `--strict`）；一条正文同时有两种拼写的判据标签时 W293 与 adopt 都不碰它。
- **验证。** typecheck；全量 **3,781 过 / 5 跳过 / 0 失败**；win32 模拟 **3,060 / 716 / 0**；黄金 **9,346/9,346**（有意重录：第二阶段 2 例、第三阶段 132 例、第五阶段 18 例、第七阶段 220 例，各 ×2 平台，逐例分类写进各提交说明；第七阶段逐例核对写后快照相同，即台账字节未变；cases/inputs 逐字节不变）；增长门禁对上一版 main 4 项 PASS（close-dry 17,600 项约 2.4 s）；`real-ledger-probe` 三份真实台账 51/51 逐字相同；三份 `adopt --dry-run` 只有报告文字变化（都是「already a canonical ledger」）。审阅：规格独立审阅（2 阻断 7 重要 6 次要，全部处理，见规格 §12）；代码独立审阅（0 阻断 2 重要 8 次要：修 I-1 注释/HTML 内标签、I-2 重复角色不改写、剩余消息用实际标题等，见规格 §13）。
- **踩到的坑。** ① 本机 `rm` 是交互别名，`rm FILE` 会卡在确认；删除用 `/bin/rm -f`，不要 `cd 目录 && rm ./*`（安全检查会拦）。② 黄金变异夹具按源码原文定位：改了消息字面量要同步 `scripts/golden-mutants.mjs`。③ 基线构建比较测试里的 JSON 是嵌套字符串，遮罩要递归解析（`maskAdoptReport`）。④ 行数天花板：`cli-commit.ts` 838、`commands/issue-edit.ts` 168；W273 提示因此挪进 `close-notes.ts` 的 `damagedHistoryHint`。⑤ typescript 包只能从仓库目录内 import（临时脚本放仓库根并用完删除）。⑥ worktree 占着 `main` 时不能在主目录切到 main，合并前先 `git worktree remove`。
- **推送后 CI。** run 50540621561 一次通过：test、原生 Windows、node-min 全部 success（nightly/release 按设计跳过）。

#### 交给测试者的意见（第十一轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#425–#429 已修待复测；其中 #426 判据 4、#428 判据 3、#429 的「报告随输出语言」按本轮 owner 授权改了口径。

## 交接正文旧稿（第十一批，2026-12-20 第十二轮，逐字移自 handoff.md）

### 台账词表与英文起始台账、伴档最小化（2026-12-20 第十轮，上一轮）

- **接手入口。** 分支 `feat/round10-vocabulary` 已快进合入 `main` 并按本轮授权推送（分支已删）。提交依次：`docs(spec)` ×2（规格与独立审阅并入）、`refactor(vocabulary)` ×5（词表、H2 角色、生成文字两种拼写）、`feat(close,new)`（伴档最小化、`new --criteria`、更短的拒绝）、`test(new)`、`fix(close,reopen)`、`test:` 跟进、`test(golden)`（B 段 1,090 例重录）、`feat(vocabulary)`（英文台账、起始台账跟输入语言、W293、adopt 输出语言）、`feat(read)`（list/show 文字、CJK 字面量棘轮）、`test(golden)` ×2（C 段与 help）、`docs:`、`fix:`（代码审阅）、`chore(growth-gate)`、`fix(reopen,new)`（#423/#424）、`test:`、`docs(handoff)`。规格 `docs/superpowers/specs/2026-12-19-ledger-vocabulary-design.md`（§7 是规格审阅修订），计划同名在 `plans/`；`docs/spec.md` 新增 §3.5 汇总本轮规则与被取代的段落。现查 `git log --oneline -24`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。
- **分诊（用户视角）。** 开场时测试者台账的 #419–#422 已在当前构建验证修好，无新条目。用户提出「默认模板全英文」，据此设计词表方案（用户批准：`statuses:begin english` 作唯一语言声明；adopt 默认英文、输入能看出中文就中文；本轮批准改写所有必要判据）。会话中测试者新报 #423（`new` 拒绝信封带计划 id）、#424（E112 的 reopen 把错表开放行判据写成关闭理由），属实，已修。
- **设计要点。** 见 spec §3.5。关键取舍：一份词表、按角色比较，不在各处加英文分支；读两种拼写、写一种，旧台账和混合台账都不用迁移；起始台账由词表生成（`TEMPLATE.md` 由测试守住相等），运行时不再读包内文件；`new` 也用 adopt 的「看输入是不是中文」规则（用户只对 adopt 说了这条，我按一致性推广到 `new`，见 D4）。
- **需要 owner 审核的偏差（已按推荐执行）。** D1：adopt 输出英文台账时报告文字仍是中文（约 130 条消息，翻译会让 adopt.ts 超行数天花板；推荐下一轮把报告句式移进词表）。D2：规格审阅 M2 建议非已修关闭 reopen 后写 `**关闭理由**`，未采纳，仍写 `**关闭时判据**`，因为第四十一轮 #237/W285 依赖它。D3：带 `--note` 关闭开放项的预演令牌因计划变小而改变，旧构建给的预演会判过期（exit 4）需重新预演；`plan-token-pin` 三个令牌已重钉。D4：`new` 的起始台账语言按输入判断（中文标题/判据/状态 → 中文）；`new --from-manifest` 不看 manifest 内容，空文件上一律英文。D5：列名两种拼写在任何语言的台账里都认，中文台账里 `| # | Status | Summary |` 的自由表现在也算 issue 形表（W225、保留编号）；黄金零差异。D6：12-14 起的台账（英文声明、中文结构）从本轮起生成文字写英文（外移记录、复核记录标题等），结构保持中文直到跑 adopt；读两种都认，W293 提示。
- **验证。** typecheck；全量 **3,756 过 / 5 跳过 / 0 失败**；win32 模拟 **3,035 / 716 / 0**；黄金 **9,346/9,346**（B 段 1,090 例 × 2 平台有意改写，逐例分类写进提交说明：W261 新提示 441、`.idx` 阈值 184、单条判据不写记录及连带的伴档/指针/令牌变化、空骨架不备份、拒绝文案、reopen 填判据、help；C 段与文档只改 help 8 例，中文用例逐字节不变；cases/inputs 逐字节不变）；增长门禁对上一版 main 4 项 PASS（close-dry 17,600 项约 2.4 s）；`real-ledger-probe` 三份真实台账 48/48 逐字相同，三份 `adopt --dry-run` 新旧逐字相同。审阅：规格独立审阅（3 阻断 8 重要 6 次要，全部并入规格 §7）；代码独立审阅（2 高 5 中 3 低：修 1–4、6、8、10 与 5 的空正文占位；7 写为有意行为 D5；9 不成立，scan 不识别 setext 标题；5 的 `；` 是两种语言共用分隔符，按设计保留）。CI 见本节末。
- **踩到的坑。** ① 审计基线必须在 worktree 里跑：旧构建按包根读 `TEMPLATE.md`，拷进本仓库会读到新的英文模板。② `rm -r` 在本机是交互别名，删自己刚建的目录用 `/bin/rm -rf`。③ 黄金变异夹具按源码原文定位，挪进词表的字面量要同步改夹具。④ `errors-scope: skip` 标记必须独占一行、成对出现，行尾注释会吞掉下一个块。⑤ 技能参考文件有大小上限（单行 ≤1,000 字符、new-and-close ≤2,000 字节）。⑥ 测试文件名不能带轮次。⑦ 含长中文行的 Python 脚本别走 stdin，写成文件并声明 utf-8。
- **推送后 CI。** 第一次 run 50514567924 的原生 Windows job 失败：新测试 `new-criteria` 的 manifest 部分在原生 Windows 上读不了 manifest（win32 模拟抓不到），拆成单独测试并 `skipOnWin32(WIN32.manifest)`。第二次 run 50515208822 的 Windows job 在无关的 `size-hint` 测试上卡到 5.5 s 超时（平时 35 ms，同一代码上一次 run 也是 35 ms），判为 runner 抖动，重跑失败 job 后 test、原生 Windows、node-min 全部通过（nightly/release 按设计跳过）。

#### 交给测试者的意见（第十轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#423、#424 已修待复测；第十轮新行为请按新口径看；其余维持。

## 交接正文旧稿（第十批，2026-12-20 第十一轮，逐字移自 handoff.md）

### 第一次使用第三轮：错表行带移动命令、缺失台账即空源（2026-12-19 第九轮，上一轮）

- **接手入口。** 分支 `fix/first-run-3` 已快进合入 `main` 并按本轮授权推送（分支已删）：`docs(spec)` ×2（规格与规格审阅）、`docs(plan)`、`fix(adopt)`（#420）、`fix(adopt)`（#421）、`fix(check)`（#419）、`fix(new)`（#422）、`fix(adopt)`（#421 审阅 I1）、`docs:`、`docs(help)`、`test(golden)`（7 例重录）、`fix(first-run)`（代码审阅后续）、`refactor(commit)`（行数天花板）、`docs(handoff)`。规格 `docs/superpowers/specs/2026-12-19-first-run-3-design.md`（含规格审阅与代码审阅两节），计划 `plans/2026-12-19-first-run-3.md`。审计基线构建 `.dist-first3-base`（上一版 main `760dcc9`）。现查 `git log --oneline -16`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。
- **分诊。** 测试者新报 #419（P2）、#420/#421/#422（P3）全部属实。其余非「已修」条目与第七、八轮分诊相同，不再细抠。
- **#419（用户批准「按你的建议」）。** 根本问题不在 adopt：任何手改词表/状态格造成的 E112 都没有下一步，adopt 的改类提示是第二份不全的「怎么移」。改为 E112 自己带 `next`：多号行/区间先 `split`（超过 split 上限说明手拆），单号应关闭时 `close … --dry-run`（正文无判据才带 `--no-criteria`，合并状态带 `--criteria '并入 #N'`），应开放时 `reopen … --dry-run`。规格审阅 B1：写入门禁按 `code|id|message` 比较诊断，若把随判据变化的命令写进 message，给这条 issue 补判据会被当成「新增错误」拒绝，所以放在独立字段。`split` 拆行不改状态，本行 E112 落到每一片不算新增。区间拆开后各片摘要相同，`reopen` 会拒绝重复标题并提示 `rename`（保留这道防线）。否掉的方案：新加改类动词（要复刻 close 的判据/正文与 split 的拆行，且不覆盖手改）。
- **#422（用户批准，改了第七轮 D3）。** 缺失台账就是空源：`new` 一律在虚拟空源上完整规划，规划失败就报输入错误本身；预演 exit 0，stderr 首行 note 说明路径是新的、`--json` 带 `creates: true`，`next` 在门禁前带 `--create`；不带 `--create` 的应用在加锁前拒绝（`cannot open 'X': not found; … rerun with --create`，与 #405 同口径），下一步是原命令加 `--create`。`--create` 不进操作摘要，带不带它预演令牌相同。`ledgerMissing` 与「失败后追加提示」的分支删除。
- **#420/#421。** `--status-class` 解析只管语法，大小写折叠与冲突在 `resolveStatuses` 一处；未知名字的报错分开列「会加入的词」与「其他读到的新词」（第八轮 M3 的「未生效」照旧）。`| # | 状态 |` 这类没有摘要列的表不迁移（issue 必须有标题），无行时点名它要加 `摘要` 列，转换成功时以 `titleless-table` 决定点名；代码审阅 I1 后只在「有摘要列就会被读」的标题下点名（引用表不误报）。
- **验证。** typecheck；全量 **3,741 过 / 5 跳过 / 0 失败**；win32 模拟 **3,024 / 712 / 0**；黄金 **9,346/9,346**（7 例 × 2 平台有意改写：adopt 回执改类提示 4、`check --json` 的 E112 带 `next` 1、`--help` 2，审计逐例分类写进提交说明，cases/inputs 逐字节不变）；增长门禁对 `.dist-first3-base` 4 项 PASS（close-dry 17,600 项约 3.0 s）；`real-ledger-probe` 三份真实台账 51/51 逐字相同，三份 `adopt --dry-run` 新旧逐字相同。两次独立审阅：规格（1 阻断 5 重要 7 次要，全部并入；M6 按测试者判据 3 保留「未生效」口径）、代码（0 阻断 1 重要 7 次要，修 I1/M1–M4/M6，M5/M7 写为接受）。CI 见本节末。
- **踩到的坑。** ① 黄金变异夹具 `scripts/golden-mutants.mjs` 按源码原文找位置：改 `nextCommandFor` 的 `const gate = …` 那行会让 `golden-tools` 测试失败，新逻辑另起一行。② `cli-commit.ts` 行数天花板 838：一行之差也会挂，收紧写法而不抬天花板。③ 测试读 `src`，全量/模拟跑着时不要改源码。
- **推送后 CI。** run 50492626417 全部 job 通过（test、原生 Windows、node-min；nightly/release 按设计跳过）。

#### 交给测试者的意见（第九轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#419–#422 已修待复测，#422 按新口径（缺失文件的预演 exit 0）；其余维持。

## 交接正文旧稿（第九批，2026-12-20 第十轮，逐字移自 handoff.md）

### 第一次使用第二轮：决定行、表头认表、开账判定（2026-12-19 第八轮，上一轮）

- **接手入口。** 分支 `fix/first-run-2` 已快进合入 `main` 并按本轮授权推送（分支已删）：`docs(spec)` ×2（规格与规格审阅）、`docs(plan)`、`fix(new)`（#417）、`docs(spec)`（用法行）、`fix(adopt)`（决定行，#415/#418/#416）、`fix(close)`（#416 的 E112）、`fix(adopt)`（N1）、`test(golden)`（11 例重录）、`fix(adopt)`（代码审阅后续）、`docs(handoff)`。规格 `docs/superpowers/specs/2026-12-19-first-run-2-design.md`（含规格审阅与代码审阅两节），计划同名在 `plans/`。审计基线构建 `.dist-first2-base`（上一版 main）。现查 `git log --oneline -14`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。
- **分诊。** 测试者新报 #415（P2）、#416/#417/#418（P3）都针对第七轮的改动，全部属实；另实测发现 N1：表格在 `## 问题列表`/`## Bugs`/H1 下时 adopt 报「没有带 # 列的表」（这句本身就是错的）。其余 23 条非「已修」条目与第七轮分诊相同。
- **状态词（用户批准「按你的建议」）。** 规格初稿用「词自己的证据」定分类，规格审阅指出 cafe 形状（索引带自定义关闭词、已关闭表无状态列）会退化，改为**决定行**：有已关闭副本的 issue 取第一份读得出词的已关闭副本，否则取第一份读得出词的其他副本（cafe）；其他 issue 取第一行读得出词的行。只有决定行造词，且只加成为某 issue 最终状态的词。新词分类：`--status-class`（任意大小写）→ 起始词 → 常见词表（整词、任意大小写，只定分类）→ 它决定的 issue 都有已关闭副本则 closed → open。有已关闭副本而决定词是 open：开放词就写在已关闭副本里且分类已知 → 移回索引并出决定；否则保持关闭为 `未分类` 并出决定。读格：只差强调符/大小写是中性（不备注、不出决定），勾号/括注/理由算丢信息（备注 + 决定）；每份读不成最终状态中性写法的行都写 `原状态：…`（落败副本的词因此不再丢）。行为变化：索引 `未决` + 已关闭 `已修` 过去重开，现在保持关闭（黄金 2 例）。
- **改类（#416）。** 猜出的分类（常见词或按表推断）的 `added-status` 带结构化 `reclass`，报告按模式渲染：预演给 `--status-class`；已写入给「改 `## 状态口径` 那一行 → `issuemd close FILE ID… --status 词 --no-criteria --dry-run`」（改 open 时逐条 `reopen`；多号行用首号；超过 20 条指向 `list --all --status`）。`close`（单条与批量）的 `allowLost` 允许消掉所关闭 id 自己的 E112（带 id 的 E112 只有错表这一种）。
- **表头认表（N1）。** 首次转换（无规范 `## 索引`/`## 已关闭`）时，表头同时有编号列和 `状态` 列的表在任何标题下（或无标题）都读，`正文/附录/状态口径/怎么用` 下除外；`### Issue N:` 正文里的表一律不当 issue 行（代码审阅 I1，原先在关键词标题下也会误读）。报告点名按表头识别的标题；无行时报错只列没被读、且有 issue 编号的表。已有规范索引的文件仍只按小节名读（接受的限制，见规格 M3/M5）。
- **开账（#417）。** `startBlocker` 一处判定；不能开账时提示改为点名原因、无 `nextCommand`；`new --from-manifest --create` 可用。
- **验证。** typecheck；全量 **3,731 过 / 5 跳过 / 0 失败**；win32 模拟 **3,014 / 712 / 0**；黄金 **9,346/9,346**（11 例 × 2 平台有意改写，审计逐例分类写进提交说明，cases/inputs 逐字节不变）；增长门禁对 `.dist-first2-base` 4 项 PASS（close-dry 17,600 项约 3.1 s）；2 万行旧表 `adopt --dry-run` 新旧耗时相同（约 7.9 s）；`real-ledger-probe` 三份真实台账 51/51 逐字相同，三份 `adopt --dry-run` 新旧逐字相同。两次独立审阅：规格（1 阻断 4 重要 4 次要，全部并入）、代码（0 阻断 2 重要 7 次要，修 6 条，M3/M5 写为接受的限制，M7 补测试）。CI 见本节末。
- **踩到的坑。** ① 全量测试期间并行跑真实台账比对，`write-planner-purity` 因 CPU 争用超时（单跑 3.2 s）：全量测试期间别并行跑重活。② `write/planners/adopt.ts` 行数天花板 182：改类提示放回 `src/adopt.ts`（猜分类的地方），不抬天花板。③ zsh 不按空格拆分变量，多个路径用数组 `"${L[@]}"`。④ 基线构建：`git worktree add` 到 scratchpad、软链 `node_modules`、`build.mjs --out .dist-x`（只接受 `.dist-…` 相对名），再拷回仓库。
- **推送后 CI。** run 50479453509 全部 job 通过（test、原生 Windows、node-min；nightly/release 按设计跳过）。

#### 交给测试者的意见（第八轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#415–#418 已修待复测，#418 判据 2 按新口径；N1 不在台账内；其余维持。

## 交接正文旧稿（第八批，2026-12-19 第九轮，逐字移自 handoff.md）

### 第一次使用：状态词、E120、new 开账（2026-12-19 第七轮，上一轮）

- **接手入口。** 分支 `fix/first-run` 已快进合入 `main` 并按本轮授权推送（分支已删）：`docs(spec)` ×2（规格与规格审阅）、`docs(plan)`、`fix(check)`（E120）、`fix(adopt)`（状态词）、`feat(new)`（开账）、`docs:`、`refactor(new)`（抽 `start-ledger.ts`、守卫跟进）、`fix(first-run)`（代码审阅后续）、`test(golden)`（102 例重录）。规格 `docs/superpowers/specs/2026-12-19-first-run-design.md`（含两次审阅的处理），计划同名在 `plans/`。审计基线构建 `.dist-first-base`（上一版 main），候选 `.dist-first-cand`。现查 `git log --oneline -14`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。
- **分诊（用户视角重看）。** 台账 26 条非「已修」：13 条「并入」的父条目全部已修，2 条「撤回」，其余 11 条维持（#285 主体已交付待复测；#319 工具已有；#370/#213/#331 不是缺陷；#328 等迁移预演；#27/#371/#349/#377/#273 不值得细抠）。真正的体验问题来自实测「第一次使用」：手写台账 adopt 后自己带 3 条警告、已完成的 issue 被重开；E120 没有下一步；新建台账要跑一行 `node -e`。
- **adopt 状态词（用户批准 D1/D2）。** 只从表头具名的「状态」列造词；已有词按包装/大小写/「词：理由」认；像词的格（合法名、≤12 字、含字母、无 `：:，,；;。/`、非优先级）加入 `状态口径`；分类依次 `--status-class NAME=open|closed` → 起始词表（任意大小写，取起始拼写）→ 用到它的 issue 都在已关闭表里则 closed → open；只有决定 issue 状态的那份表行造词；按 open 造的词不重开已关闭的 issue（保持原关闭词或 `未分类` + `原状态`）。剩余文本分开：判据进 `**原表格判据**`，附加列与 `原状态：…` 进 `**原表格列**`（不是判据标签）。每词一条 `added-status`，锚在词表行。
- **E120 与开账（用户批准 D3）。** E120 消息在 `parseLedger` 一处给下一步（空文件 → `new`，其余 → `adopt --dry-run`）；读命令对空文件仍报 E120（截断的台账照样显眼）。`new`（含 manifest）对只有空白的文件按模板规划，diff 对真实空文件、回执提示改 `<项目名>`；伴档存在（截断/移动）或路径是归档/锁的保留名时拒绝。缺失文件默认仍 exit 2，提示原命令加 `--create`；`--create` 预演与应用都走虚拟空源（缺失条目身份经真实父目录解析，令牌可用），提交时在锁内 `wx` 占名再原子替换，失败删占位；不建目录。`withTemplateHint`（node -e 复制命令）删除。
- **验证。** typecheck；全量 **3,711 过 / 5 跳过 / 0 失败**；win32 模拟 **2,994 / 712 / 0**；黄金 **9,346/9,346**（102 例 × 2 平台有意改写：E120 90 例、状态词 5、原表格列 3、no-rows 提示 2、`--help` 2，审计逐例分类写进提交说明，cases/inputs 逐字节不变）；增长门禁对 `.dist-first-base` 4 项 PASS（close-dry 17,600 项约 3.0 s）；`real-ledger-probe` 三份真实台账 45/45 逐字相同，四份真实台账 `adopt --dry-run` 新旧逐字相同。两次独立审阅：规格（1 阻断 5 重要 8 次要，全部并入）、代码（0 阻断 3 重要 7 次要，修 9 条，M7「提交窗口内伴档出现不复查」写为接受的限制）。CI 见本节末。
- **踩到的坑。** ① Python 在超长的含中文行上分词报 Non-UTF-8，用 `exec(compile(open(f, encoding='utf-8').read(), …))` 跑补丁脚本。② `npm test` 的写入族模块有行数天花板（`tests/tools/layering.test.ts`）：新功能先找归属模块，不要直接抬天花板。③ 冻结 round-75 基线对照（`tests/check/check-order-contract.test.ts`）比较构建产物：改诊断文案要在 `tests/oracles/reviewed-contract-normalize.ts` 登记归一化（文本与 `--json` 两条路径）。④ `rm -rf` 被权限拒绝，审计 `--out` 用新目录名即可。
- **推送后 CI。** 第一次 run 50451386573 的原生 Windows job 失败：`tests/cli/e120-next-step.test.ts` 写死了未加引号的路径，而 `LEDGER` 占位在 Windows 上给反斜杠路径加引号；测试改用 `ledgerArgument(path)` 后，run 50452112276 全部 job 通过（test、原生 Windows、node-min；nightly/release 按设计跳过）。教训：断言里的路径一律用渲染器 `ledgerArgument` 拼。

#### 交给测试者的意见（第七轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#285 请复测后改已修；其余维持原状态及理由；本轮新修的第一次使用问题不在台账内。

## 交接正文旧稿（第七批，2026-12-19 第八轮，逐字移自 handoff.md）

### #320 后缀子部分引用（2026-12-19 第六轮，上一轮）

- **接手入口。** 分支 `fix/suffix-part-refs` 已快进合入 `main` 并按本轮授权推送：`docs(spec)` ×2（规格与审阅修订、代码审阅后续）、`fix(references)` ×2（规则与代码审阅后续）、`docs(release)`（CHANGELOG 草稿）、`docs(check-codes)`（W271 子部分规则单列一条，技能行限 1,000 字符）。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。审计基线构建 `.dist-suffix-base`（上一版 main）。
- **分诊（owner 授权「按推荐」）。** 测试者台账 0 开放；未修的 12 条逐条重看：只重开 #320（真实台账里唯一的 W271 就是它，且无法消除）；#370/#371/#27/#349/#377/#285/#319 维持（建议级或无消费者，#319 的主体已由第五轮 `golden.mjs audit/record --rebless-retired` 覆盖）；#328/#213/#273 无需处理。另一个体验小项（缺伴档时 `show` 对同一原因打三条消息）判不值得做。
- **设计（取代上一轮提的 `sync --expunged --ids 646e` 方案）。** `new` 从不自动分配后缀号，所以后缀引用的「防重用」从不成立，剩下的只是「悬空」；`#646e` 落在 #646 上就不悬空。规则：`#Ns`（一个小写字母，含 `本台账 #Ns`）本身无行时，若 N 有行（含区间/合并/无法解析行/外部引用表/已外移轮次的表）或是 expunged 裸号，且 N 这一族在任何地方都没有后缀编号（行、外部引用表、已外移表、归档关闭备注的 owner、expunged 标记），读作 #N 的一部分。族里已有后缀行（如 `393b`）时照旧报，提示可能漏登。规则 (b) 非单调：登记 `646e` 后其余 `#646d` 重新报（规格写明为接受的限制）。后缀号的 W271 文案去掉「reserved against reuse」。规格 `docs/superpowers/specs/2026-12-19-suffix-part-references-design.md`，计划同名在 `plans/`。
- **顺带修（审阅发现）。** ① `possessiveMentions` 把 `#646e 的` 的 `e` 当成台账名，同行后续 `#N` 全被当外部引用豁免；现在所有格必须是完整单词（前一字符不是数字/`_`/`#`，超过 40 字回看窗口的长词不算名字），镜像到 round-71 oracle。② `archiveCloseNoteSpans` 只保留 owner 的整数，`22a` 的备注让裸 22「有行」；现在保留后缀（W282 仍标整数）。③ 「expunged 的号不报」从 `checkProseReferences` 挪进 `missingProseReferences`，一处维护。
- **验证。** typecheck；合入后 main 全量 **3,678 过 / 5 跳过 / 0 失败**（分支中途一条技能行超长已修）；win32 模拟 **2,961 / 712 / 0**；黄金 **9,346/9,346**（2 例 × 2 平台有意改写：`#5a` 父号无行，W271 文案去掉 reserved 句；`audit` 逐例确认，cases/inputs 逐字节不变）；增长门禁对 `.dist-suffix-base` 全 PASS（close-dry 17,600 项约 3.1 s，不变）；三份真实台账 `check --json`：cafe、issuemd dogfood 逐字节相同，Orca 只少了唯一一条 W271（`#646e`）。两次独立审阅：规格（0 阻断 4 重要 5 次要，全部并入）、代码（0 阻断 3 次要，全部已修）。CI 结果见本节末「推送后 CI」。
- **踩到的坑。** ① 技能文档单行不能超过 1,000 字符（`tests/archive/close-note-frame-editing.test.ts` 的 #224 守卫），长说明拆成子条目。② 改 `proseScan` 语义时要同步改 `tests/oracles/ledger-search-r71.ts`（两个契约测试按它比对快路径），并在 oracle 文件头记一笔。③ `golden.mjs verify` 约 80 秒；`npm test` 与 win32 模拟都写 `.dist-test`，不要并行跑。
- **推送后 CI。** run 50433896653 全部 job 通过（test、原生 Windows、node-min；nightly/release 按设计跳过）。

#### 交给测试者的意见（第六轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#320 重开并已修待复测；其余未修条目维持原状态及理由。

## 交接正文旧稿（第六批，2026-12-19 第七轮，逐字移自 handoff.md）

### #401 标题部分：统一标题模型（2026-12-19 第五轮，上一轮）

- **接手入口。** 分支 `fix/heading-model` 已快进合入 `main` 并按本轮授权推送：`feat(golden)`（审计/重录工具）、`docs(spec)`（规格与计划）、`fix(structure)` ×3（实现、黄金审计后的修正、代码审阅后的修正）、`test(golden)`（48 例重录）。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。审计基线构建 `.dist-heading-base`（上一版 main）。
- **设计（owner 本轮批准模型 B）。** 一句话：**只有代码围栏能遮住标题**。fence 外的 ATX 标题对 issuemd 一律是结构，raw HTML 与注释都不遮标题；所有视图（主解析、`physicalSectionLayout`、归档清单、`sectionOwners`、状态口径、W262 范围、W284、`read`、`isLedger`、`adopt`、大小统计）共用 `scanHeadings`。否决的模型 A（跟随渲染）：一个手误的 `<pre>`/`<!--` 会删掉后面的 issue，要靠截断规则兜底，截断又偏离渲染；只换来 `<pre>## 示例</pre>` 能写入，而 fence 能表达同样内容、真实台账一次没用过。受管权威（退休槽、kept-body 帧）另外要求标题在渲染中可见：被注释/raw HTML 包住的帧是结构边界但不是帧（进 `hiddenArchives`，show/reopen/prune 照旧拒绝）。
- **报告。** W292（新，integrity）：raw HTML 块遮住结构标题（H1/H2、正文下 `### Issue N:`、附录下 H3），在块起始行点名（至多 3 个），提示 fence / 闭合 / `<div>` 类补空行。W262 在注释遮住结构时同样点名。W266 的「被遮」只剩 fence 情形和 W262/W292 都没点名的情形（如表格行里开的注释）；W269 的「被遮」只剩 fence 情形。W262/W292 的身份只看码（点名的标题是细节）。
- **写入。** adopt 遇到源文件里遮住结构的 raw HTML/注释拒绝转换；归档写入在结构 `## 附录` 被渲染遮住时拒绝（理由写明是什么遮住）；`section` 移动/删除在结束它的标题被未闭合块遮住时拒绝并点名；前言标记与 relations 块写在遮住首个 H2 的块之前。
- **顺带统一。** `scan` 原来用不认列表缩进的围栏，整本台账视图用认列表缩进的 `fencedLines(lines, true)`；现在同一条（黄金 `a16d7d79`：原来 `read FILE 附录` 报两个附录、check 报一个）。W240 保留文档写明的「列表 fence 里的 hash 也验证」，用显式的无缩进围栏扫描。`markdownBlockMasks` 按 CommonMark 处理 7 型（段落后的单独标签不开块，主题分隔/setext 下划线/缩进代码之后可以）。`size-scan.ts` 删除。
- **验证（合入前分支，合入为快进）。** typecheck；全量 **3,667 过 / 5 跳过 / 0 失败**；win32 模拟 **2,950 / 712 / 0**；黄金 **9,346/9,346**；增长门禁对 `.dist-heading-base` 全 PASS（close-dry 17,600 项约 3.05 s，不变）；三份真实台账 `check --json`/`list --all --with-body --json` 新旧逐字节相同。黄金改写 48 例（32 例退役），96 个 posix/win32 差异逐例全文审计并分类写进提交说明；cases/inputs 逐字节不变。两次独立审阅：规格（2 阻断 5 重要，已全部改进规格）、代码（0 阻断 2 重要，已修；2 条接受的限制写在规格末尾）。推送后第一次 CI 的原生 Windows job 失败：新加的 full-view 回放测试在原生 Windows 上没有 harvest 记录，已按同文件其它回放测试的 `skipOnWin32(WIN32.golden)` 跳过；之后 CI run 50386485218 全部 job 通过（test、原生 Windows、node-min；nightly/release 按设计跳过）。
- **踩到的坑。** ⓪ 依赖 golden harvest 的测试在原生 Windows 上要 `skipOnWin32(WIN32.golden)`。① 写 `docs/spec.md` 表格时用脚本插行误截掉了后半部分，`git diff --stat` 发现后从 HEAD 补回——改大文件后先看 diff stat。② 消息里写 `issuemd <小写词>` 会被技能文档命令检查当成命令（`skill-consistency.test.ts`），所以写成 `still structure to issuemd.`。③ `golden.mjs audit` 的 `--out` 必须是新目录。

#### 交给测试者的意见（第五轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#401 判据 2 的标题部分按 owner 批准改写为「不静默改读 + W292/W262 点名」，全部判据可复测。

## 交接正文旧稿（第五批，2026-12-19 第六轮，逐字移自 handoff.md）

### #401 正文部分与诊断行号（2026-12-19 第四轮，上一轮）

- **接手入口。** 四个提交已快进合入 `main` 并按本轮授权推送：`fix(diagnostics)`（消息不重复自身行号）、`docs(spec)`（规格与计划）、`test:`（两条断言跟随新文案）、`fix(body)`（#401 正文视图）。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。审计基线构建 `.dist-visibility-base-20261219`（上一版 main）。
- **设计取舍（owner 本轮同意 C′，执行中按两次独立审阅收窄）。** 原方案「一个分类器管正文、标题、围栏」经审阅发现标题由更多视图决定（`computeArchiveInventory`/`sectionOwners`/`hiddenArchives` 用 `markdownBlockMasks`，`read FILE TITLE`/`isLedger`/`adopt` 用只认围栏的 `scan()`），只改其中两处会制造新分歧，所以本轮只做正文视图。与 owner Q3′（「标题扫描也统一」）的差异：标题部分推迟；注释是否隐藏标题已量过（`7fb98326`：标题里一个 `<!--` 配上任意标记的 `-->` 会吞掉整节），下一轮设计时一并定。规格 `docs/superpowers/specs/2026-12-19-raw-html-visibility-design.md`（顶部写了两次审阅的修订与「§ Next」清单），计划同名在 `plans/`。
- **正文视图（#401 正文部分）。** `walkBody` 一遍按 CommonMark 顺序走围栏 / raw HTML 块 / 注释：1、3–7 型，独立标签（7 型）不打断段落；`<script>/<style>/<textarea>` 里的 `<!--` 是字面文字，其他块里未闭合的 `<!--` 延续到块外；注释规则一条没改。`BodyVisibility` 多了 `html`：raw HTML 行隐藏（不是标签、条目、状态行、判据文字），但像一段散文一样结束列表（`labelBlockAt` 的 `endsAtParagraph`：后面续接同一列表报 W268，否则判据到块前为止）。诊断专用视图、8 轮不动点、「complex HTML」提示删除，W268/W290/criteria-repair 读同一视图；E107 跳过 raw HTML；W289 仍认 raw HTML 里的锚点；正文输入里 raw HTML/注释中的标题照旧拒绝，但提示改用 fence。
- **结构与语义分开（审阅后定的边界）。** `fencedLines`/`scanFences` 保持只认围栏的结构扫描（整本台账、归档掩码、标记、W266/W270、输入门禁、写入器都用它）；只有正文语义（`ledger-edit` 的默认参数、`fencesOf`、`checkBodies`、`show` 的判据）用 `bodyFences`。曾经让 `fencedLines(lines, true)` 直接变成 HTML 感知，结果 `<pre>` 里的 ```` ``` ```` 吞掉 `## 附录` 时 W266 消失——黄金审计抓到后改回。两视图只在「raw HTML 里有围栏定界符」时不同：此时哪个视图的围栏没闭合都报 W270（不会静默），输入门禁本来就拒绝这种输入。`bodyView` 只缓存围栏和「有没有 raw HTML」；可见性每次重算（`reopen` 会在分析后原地改数组，缓存可见性曾导致崩溃，黄金审计抓到）。没有 raw HTML 的正文走原来的两遍，三份真实台账 `check --json`/`list --with-body --json` 新旧构建逐字节相同。
- **诊断行号。** W268/W285/W261 提示/W264/W281/W266/W271/W284 的消息不再写自己的行号（渲染层负责）；嵌入诊断或提示的地方自己补 `L<n>:`（`close` 拒绝里列出的判据诊断现在每条都带行号，W261 写入回执的 `also` 部分）。W284 文案改为 `N line(s) (T with text) through L<末>, …`。旧版对照测试用 `legacyOwnLine` 投影。
- **验证（合入后 main）。** typecheck；全量 **3,649 过 / 5 跳过 / 0 失败**；win32 模拟 **2,933 / 711 / 0**；黄金 **9,346/9,346**；增长门禁对 `.dist-visibility-base-20261219` 全 PASS（close-dry 17,600 项约 3.0 s，不变）。推送后 CI run 50357743193 全部 job 通过（test、原生 Windows、node-min；nightly/release 按设计跳过）。黄金改写：诊断行号 462 例、正文视图 26 例，均做「上一版构建 vs 新构建」逐例全文审计（posix 与 win32），分类写在提交说明里；cases/inputs 逐字节不变，退役用例按记忆 `golden-retired-rerecord` 标记。
- **踩到的坑。** ① 审计脚本在会话 scratchpad（`golden-audit/audit.mjs` 全文对照、`residual*.mjs` 分组、`layout.mjs` 把语料用例摊到目录里复现、`bless-retired.mjs`），scratchpad 会被清，下次照记忆重建。② `--report` 的 id 带 ` (win32)` 后缀，去掉再 `record --only`。③ 工作树里并行跑全量会被别的编辑影响：提交后在 `git worktree add --detach` 的副本里跑（`node_modules` 软链过去），主树继续开发。
- **下一步（§ Next：统一标题模型）。** 先写设计再动手：一个「结构标题」判定，供 `ledgerSections`/`scan`、`physicalSectionLayout`、`computeArchiveInventory`、`sectionOwners`、`hiddenArchives`、`read FILE TITLE`、`isLedger`、`adopt`、`normaliseBodyText`、`visible` 行集共用；`markdownBlockMasks` 的未闭合块要有界（用「下一个终止符位置」的备忘，O(n)）；注释是否隐藏标题要定（推荐：不隐藏，理由见上）；raw HTML 遮住标题时给出点名开标签的诊断。做完后正文视图与台账扫描在「raw HTML 里的围栏」上也会一致。

#### 交给测试者的意见（第四轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#401 正文部分已修待复测，标题部分（`<pre>` 里的 `## 示例` / `### Issue 9`）延后到统一标题模型；诊断消息行号去重是顺手修的体验问题。


## 交接正文旧稿（第四批，2026-12-19 第五轮，逐字移自 handoff.md）

### 测试者反馈 #393–#414 处理（2026-12-18 第三轮，上一轮）

- **接手入口。** 五个提交已快进合入 `main` 并按本轮授权推送：`fix(record)`（A）、`fix(cli)`（B）、`fix(appendix)` ×2（W284 插入点，C 的前置）、`feat(gate)`（C）、`fix(preamble)`（D）。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`（报 CI 用 `gh run view RUN --json jobs` 逐个 job 看）。
- **设计取舍（owner 本轮 Q1–Q5，均按推荐）。** Q1「目标不存在」一律 exit 1 且先于输入文件判断；Q2′ 诊断四分类、写入只拒绝新增结构完整性问题、内容类照常写但打印；Q3′ 可见性统一（本轮只落地 #399/#400，#401 延后，见下）；Q4 同 kind 完全相同的重复指针合并时去重；Q5 单值选项重复且取值不同才报错。
- **A 关闭记录（#406/#408/#410/#411/#412/#414）。** 判据条目「已记录」只有一个判据：附录内联记录、附录任何 `kind=criteria` 指针、或记录里有 criteria 成员；`check` 在归档检查之后判 W274（`checkUnrecordedCells`），读不到的记录不推测；`sync --criteria-items` 对缺条目的记录行在展开形态上写再收拢，`--drop-record` 能删帧里的条目记录。合并建议就是合并的预演（`closed-record.ts` 的 `mergeBlocker`/`mixedRecordAdvice`，check、show、写入拒绝共用）；同 sha 重复指针去重，不同 sha 点名两处行号与 sha。合并自证只忽略帧边界两端空行。`expunge` 导出带 `kind=record` 帧。`criteria` 走 close 规划器时前缀是 `issuemd criteria:`。测试 `tests/close/closed-record-lifecycle.test.ts`。
- **B 命令契约（#393/#394/#395/#396/#397/#398/#403/#404/#405/#413）。** `src/cli-target.ts`（输入失败时若 id 不存在改报 exit 1，只在失败路径多读一次）；解析层 `repeatedOption`（tokens 恒开）；`cannotOpen` 读写共用；`rowName` 让 `findRow`/parse index/`rowHolder` 都认 `7-20`/`7~20`；`reservedCompanionName`（archive/idx/锁名）给 `adopt --report`、`expunge --to` 共用；`.idx` 跟踪检查用 `--literal-pathspecs`；list 已关闭行的 label 视图与 show 同源。spec §7 开头有「命令契约」小节。测试 `tests/cli/contract-consistency.test.ts`。
- **附录插入点（测得的新缺陷）。** 旧形态（Windows/记录关闭）下 close 新建附录时 auto marker 会变成 W284 游离文字。修法：附录顶部插入点只有一处 `appendixTopAnchor`；W284 把任意位置的 auto marker 视为受管行（新建附录布局不变，reopen 的逐字节回收仍成立）。测试 `tests/close/appendix-anchor.test.ts`。
- **C 诊断分类与写入门禁（#400/#402/#409）。** `src/diagnostic-classes.ts` 是唯一登记表（advisory 集合是其投影，成员不变；测试比对 src/ 里全部 W 码）。门禁对新增 `integrity` 警告 exit 3，按 `(code, id)` 计数；`diagnosticKey` 去掉消息里的行号（回执不再把平移的旧问题报成新问题）。文本模式在 `run()` 末尾打印新增 `content` 警告（≤5 条，不含 W289/W212），替代了两处只打 W206 的旧代码。新增 evidence/section 标记必须指向本次追加或归档已有的帧（`src/write/marker-provenance.ts`，在 executor 里，平常不多解析）。正文输入以未闭合注释/raw HTML 结尾 exit 2（`endsInsideHtml`）。规格与独立审阅修订：`docs/superpowers/specs/2026-12-18-write-gate-integrity-design.md` 顶部。测试 `tests/write/write-gate-integrity.test.ts`。
- **D 前言标记（#399）。** `preambleInsertionLine`（ledger.ts）是 limits/high-water/skipped/expunged 的唯一插入点：raw HTML 块之后改放在 H2 正前方。测试 `tests/check/preamble-marker-placement.test.ts`。
- **#401 延后（审阅后决定）。** 直接让 `bodyVisibility` 隐藏 raw HTML 会把 `<pre>` 从判据列表的「边界」里一起抹掉（W268 与关闭守卫回归，测试已证）；需要三态模型：raw HTML 块既不是标签也不是判据内容，但仍终止列表。写在 line-visibility 规格顶部，下一轮先写设计再动手（预计影响约 126 个黄金输入）。
- **验证（合入后 main）。** typecheck；全量 **3,634 过 / 5 跳过 / 0 失败**；win32 模拟 **2,918 / 711 / 0**；黄金 **9,346/9,346**；增长门禁对 `.dist-record-merge-main-20261218` 全 PASS（close-dry 17,600 项 3.0 s）。推送后 CI 全部 job 通过（test、原生 Windows、node-min；原生 Windows 曾因新测试用 `URL.pathname` 拼路径失败一次，已改 `fileURLToPath`——测试里取路径一律用它）。黄金按阶段改写共约 590 例，每阶段都做了「上一版 main 构建 vs 新构建」逐例审计（posix 与 win32），分类与理由写在各提交说明里；cases/inputs 逐字节不变。
- **踩到的坑。** ① `golden.mjs verify --report` 给的 id 带 ` (win32)` 后缀，`record --only` 前要去掉，否则只在 win32 上变的用例漏录。② 审计脚本放在会话 scratchpad（`replay-full.mjs`/`diff.py`/`classify.py`/`bless-retired.mjs`），流程见记忆 `golden-retired-rerecord`；下一轮需要时照抄重建即可。③ 与冻结 round-73 基线比对的测试（`tests/write/write-executor.test.ts`）对本轮有意变化加了投影（新打印的 `warning:` 行、重复选项探针改为替换值）。

#### 交给测试者的意见（第三轮）

见第三轮会话最终回复；要点：#385 可在复测 #406/#408/#410/#411/#414 后关闭；#393–#400、#402–#414 已修待复测；#401 部分处理（输入侧未闭合块由 #400 覆盖），raw HTML 假判据/假标题延后。


## 交接正文旧稿（第三批，2026-12-19，逐字移自 handoff.md）

### 关闭记录：旧写者并存合并与判据修正（2026-12-18 续，历史）

- **接手入口。** 本轮在 `session/record-coexist-20261218` 开发，已快进合入本地 `main` 并删除分支，经 owner 本轮同意已推送 `origin main`（推送仍属手动，每轮单独授权）。现查 `git status -sb`、`git log --oneline -12`、`git rev-list --left-right --count origin/main...main`。合入后构建 `.dist-record-merge-main-20261218`（`node .dist-record-merge-main-20261218/bin/issuemd.js`，`--version` 显示源提交且 clean）；npm 包未发，版本仍 `0.2.0`；全局 `issuemd`（node 24 下 npm link 到仓库 `dist/`）已按 owner 决定用 `npm run build` 从干净 main 重建，`issuemd --version` 显示源提交且 clean。
- **旧写者与记录并存（新）。** 实测旧构建（`.dist-diagnostics-main-20261217`）读新台账：`check` 把 `kind=record` 帧报为未知 kind 的 W277 并提示升级；`close --note` 把复核写进附录且重用记录里已有的 key（如 1.1）。此前新版 `show` 说「复核记录不完整，请运行 check」而 `check` 0 警告，`close --note`/`reopen` 以不透明的 W273 拒绝、没有出口。现在：`check` 对该 id 报 W278 并给合并命令；在展开形态上规划的写入（`expandForPlanning`）exit 3 并给同一命令；`show` 告警，JSON 给 `closeNotesComplete: false`、`recordNeedsMerge: true`；`compact FILE --closed-records [--ids ID]` 负责合并：展开记录，把该 id 的内联复核按文件顺序改编号到已占用最大 key 之后（`supersedes` 随之映射，未撞号不改），改编号读回自证后再收拢成新记录，报告 `renumbered: [{id, from, to}]`。代码在 `src/closed-record.ts` 的 `recordsWithLegacyAttachments`/`mergeRecord`/`renumberLaterNotes`；测试 `tests/close/closed-record-coexist.test.ts`。
- **记录里的判据成员（回归修复）。** 默认关闭把条目记录收进单元格不变的 `kind=criteria` 帧。此前 `show`/`list --with-body` 从不读它（条目只是碰巧与正文一致）；`criteria`/`close ID --criteria` 改判据时被要求 `--replace-archived-criteria`，还误称会产生孤儿帧，正好挡住 #188 改判后的用法。现在 `closedCriteriaSource` 在帧的单元格等于当前单元格时用帧里的条目（`recordInArchive`）；改写这样的单元格不需要标志，旧帧当过期条目记录丢弃（以帧单元格等于行单元格为证；手工删掉 `（全文已外移）` 的旧外移单元格仍需标志）；`criteria --criteria-file 列表` 对已关闭项按列表项记录条目边界。
- **expunge 后的 W279。** `frameIssueId` 认 `kind=record`，已 expunge 的 id 的记录帧按历史处理，不再报 W279（旧形态本来就不报）。
- **独立审阅。** 审阅 6e0cbc1/b731ae7：2 个 IMPORTANT（旧外移单元格被手工去后缀时绕过标志；并存台账 `show` 静默显示空历史）已修并加回归测试；改编号缺独立证明已补自证。未改：手工编辑让内联复核 supersedes 一个同时是记录 key 与内联 key 的键时，会映射到内联的新 key（旧写者产生不了这种状态）；缺伴档的并存台账一行可能出两条 W278（只影响观感）。
- **性能（决定不再优化）。** `close --dry-run` 在 17,600 项上约 3.2 s，旧附录形态约 2.2 s（1.4×，阈值 1.5×）。多出的约 0.9 s 全在收拢时的几次整本解析（初次解析、判据搬移后重解析、展开自证两次、门禁判旧形态一次），与台账大小成正比；真实台账（100–200 KB）只多几十毫秒。要消掉得让 close 直接产出记录形态并重写自证，风险大于收益。增长门禁对上一版 main 构建全过。
- **验证（合入后 main）。** typecheck；全量 **3,598 过 / 5 跳过 / 0 失败**；win32 模拟 **2,894 / 699 / 0**；黄金 **9,346/9,346**（无期望变化、无重录）；增长门禁 PASS。真实台账只读副本的收拢自证结果不变（cafe 120/121、−24.6%，唯一跳过的 #331 是「并入」状态，单元格按设计视为并入指针；issuemd 92/115、−22.6%），原文件 SHA 未变。
- **owner 本轮决定（2026-12-18）与落实。** ① 推送：已推。② 发版与全局链接：先只重链接、不发版——已重建 `dist/`；发版仍等测试者在有伴档的台账上跑完迁移预演。③ `.idx`：保持在台账旁，只加提示——`check` 发现 `<stem>.archive.md.idx` 被 git 跟踪时加一条 note（不是 warning，不影响退出码和 `--strict`；`--json` 在 `notes`），给出 `git rm --cached` 命令并建议加 `.gitignore`；只有该文件存在才调用 git（`src/archive-index-tracked.ts`，测试 `tests/check/archive-index-tracked.test.ts`），spec §7.2a 与 compaction 参考已写明。④ 第二阶段退役旧整理命令仍等真实台账迁移完。
- **原生 Windows CI 更正。** 上一轮的推送（run 50227949668）原生 Windows job 实际是失败的，当时报成了全绿：`tests/cli/ledger-argument.test.ts`（源码守卫用了 URL pathname `/D:/…`；夹具文件名含 Windows 不允许的 `"`）与 `tests/read/find-dash.test.ts`（把打印出的、带单引号的 Windows 临时路径原样当参数）。本轮已修测试，推送后 CI（含原生 Windows）全绿。以后报 CI 结果要用 `gh run view RUN --json jobs` 看每个 job，不只看 test job。
- **续：缺伴档时不建议必败的合并（新）。** 审阅留下的「缺伴档的并存台账一行出两条 W278」已修：伴档缺失或读不了时，`check` 只报缺档那条 W278（给恢复/adopt/`--archive-lost` 出口），不再同时给 `compact --closed-records` 合并命令；对该 id 的写入（`expandForPlanning`）也先判记录能否读，读不了就给缺档拒绝，能读才给合并建议。回归测试在 `tests/close/closed-record-coexist.test.ts`。全量 **3,601 过 / 5 跳过 / 0 失败**，黄金 **9,346/9,346**。owner 同意后已推送。
- **清理与旁注。** 经 owner 同意，仓库根下 93 个历史构建目录 `.dist-*`（约 780 MB）已移到 macOS 废纸篓，只留本节引用的 `.dist-record-merge-main-20261218`、`.dist-closed-record-main-20261218`（增长门禁基线）、`.dist-diagnostics-main-20261217`（旧写者实测）；`.dist-test` 由 `npm test` 重建。开放 PR #1（外部贡献者，仅改主页文档）上的原生 Windows 失败来自它基于修复前的 main，rebase 到当前 main 即可，与其改动无关；未代为操作。测试者台账工作区有测试者未提交的改动（#304/#386/#388/#391 已关、新增 #392 等），均已在前几轮处理，只读未动。
- **测试者侧。** 上一轮列的复测与迁移预演不变；另请在迁移前确认所有写者都已升级。若已有旧版写过有记录的台账，`check` 会报 W278 并给出合并命令。

## 交接正文旧稿（第二批，2026-12-18 晚，逐字移自 handoff.md）

### 本轮整理（2026-12-18 再续）

- handoff 从 275 KB 精简到约 17 KB：较早的各节逐字移到 `history.md`（逐行核对无遗漏，相对链接全部有效）。
- 本地分支清理：45 个已合入 `main` 的本地分支用 `git branch -d` 删除；另两个未合入的 `feat/dogfood-write-safety-batch`、`backup/write-safety-unpublished-fixtures`（同指 `5ee35ad`，独有提交 `1e0c13d` 的 src/tests 与 main 上的 `bc406b0` 相同，只多误提交的夹具文件）经 owner 同意用 `-D` 删除，需要时可从 `5ee35ad` 找回。远端分支未动。
- 仓库根下历史构建目录已清到 3 个（见最新一节）。
- **Node 下限与依赖（owner 2026-12-18 决定）。** Node 20 已于 2026-04 停止维护，而 CI 只测 Node 24，`engines >=20` 是没人守的承诺。0.2.0 未发版，借此把 `engines` 提到 `>=22`，esbuild 打包目标改 `node22`，`@types/node` 升到 22.20.8；CI 新增 `node-min` job，在 Node 22 上构建并回放黄金语料。描述已发布 0.1.0 的文字（Node 20+）保留不改。esbuild 0.25.12 → 0.28.2；TypeScript 7 按决定暂不升（重写版，等生态稳定、有实际需要再单独做）。验证：typecheck、全量 3,601/5/0、win32 模拟 0 失败、黄金在 Node 20/22/24 上都是 9,346/9,346（升级前 20 也通过）、增长门禁对上一版 main 构建全过。本地 npm 11 会提示 esbuild 的 postinstall 未获批准；它只校验二进制，不运行也能用。


### 关闭记录指针、提示统一与 #188 改判（2026-12-18，历史）

- **接手入口。** 本轮在 `session/guidance-closed-record-20261218` 开发，已快进合入本地 `main` 并经用户临时授权推送 `origin main`；现查 `git status -sb`、`git log --oneline -16`、`git rev-list --left-right --count origin/main...main`，CI 用 `gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"` 查实际推送提交，不沿用旧运行。合入后构建 `.dist-closed-record-main-20261218`（`node .dist-closed-record-main-20261218/bin/issuemd.js`）；全局 PATH 链接与 npm 包未更新，版本仍 `0.2.0`。设计见[独审规格](../superpowers/specs/2026-12-18-closed-record-design.md)与[计划](../superpowers/plans/2026-12-18-closed-record.md)。
- **提示统一（A/B）。** 所有运行时建议命令里的台账参数只在 `run()` 末尾渲染一次（`LEDGER` 占位，`src/cli-text.ts`）：stdout/stderr/meta/`find` 流式块共用同一渲染，JSON 转义，stdin `-` 与含控制字符的路径仍写 `FILE`，前导 `-` 加 `./`；执行器拒绝把占位写进台账或归档。约 50 处 `FILE`/真实路径/重复 quoting 改为占位，英文词表用台账实际判据标签。持久化文本（指针标签、guide、adopt 报告）保持 `FILE`。`tests/cli/ledger-argument.test.ts` 有源码守卫与行为测试。
- **#385 关闭记录（新格式，默认启用）。** 关闭的单 id 行的全部附录附件（正文备份指针、判据指针、判据条目记录、关闭复核记录与指针块）收成归档里一个 `kind=record` 帧；闭表行判据单元格末尾一个隐藏注释 `<!-- issuemd:archived kind=record key=ID sha256=… -->`，附录不再有该 id 的任何行。`close`（单条/批量）在旧形态上规划后收拢；`close --note`、`prune`、`reopen`、`expunge` 与对已关闭项的 `criteria` 在「记录展开」的旧形态上规划（`src/write/record-source.ts` 的 `planOnLegacyForm`），门禁 `judged` 选项让历史证明判旧形态、错误检查判实际写入；收拢与展开逐行自证（`collapseProblem`），证不出就保留旧形态。`show`/`list --with-body` 展开后读，读不到记录时告警并给 `recordUnavailable`。Windows（不写伴档）展开回旧形态。`sync --archive-lost` 把行指针改成 `kind=record` 丢失记录，reopen 重建骨架。迁移动词 `compact FILE --closed-records [--ids LIST] (--dry-run | --if-plan TOKEN)`：不能收拢的 id 跳过并列出（`--ids` 显式选中则整次拒绝），重复运行 `(no changes)`。删除了从未启用的 closed-catalog 实验（约 −2.7k 行）。
- **#188 改判（Q3）。** `close ID --criteria TEXT` 对开放项不再要求 `--status`，用默认关闭状态；`criteria` 动词可改已关闭项的单元格（列表项以 `；` 连接），条目编辑仍只限开放项；已外移判据仍须 `--replace-archived-criteria`（`criteria` 也接受此参数）。
- **独立审阅。** 规格审阅的 BLOCKER/IMPORTANT 已并入规格。实现审阅的 3 个高危已修：旧式 `--criteria-to-archive` 与 criteria manifest 对记录行改为 no-op（原会切断行指针）；`show` 缺归档时不再显示为空历史；删去「行无指针而归档有记录 → W278」及迁移补回指针（reopen 后 `--drop-body` 再关会误报并复活已删正文）。未追的 PLAUSIBLE：旧形态指针与记录同 id 并存时展开会重复（收拢会跳过，不丢数据）；内层计划候选等于展开视图时可能追加同字节记录帧（帧复用，未触发）。
- **已知限制。** 旧版 issuemd 写者看不见记录；旧写者改写判据单元格会丢行指针，记录帧成为检测不到的历史（id 仍在表里时记录帧免 W279），所以先升级所有写者再迁移。对记录行的拒绝信息若带行号，按展开视图计（信息末尾有说明）。对记录行不能再用 `--criteria-to-archive` 缩短长单元格。
- **真实台账（只读副本）。** issuemd/cafe dogfood 台账本机没有伴档，迁移按设计 exit 3（缺伴档不新建）。直接对副本跑收拢自证：cafe 121 个闭项中 120 个可收拢、体积 −24.6%；issuemd 115 个中 92 个（其余无附件）、−22.6%；唯一跳过 cafe #331（单元格被识别为并入指针）。原文件 SHA 未变。
- **验证。** typecheck；macOS 全量 **3,589 过 / 5 跳过 / 0 失败**；win32 策略模拟 **2,894 / 690 / 0**（非原生 CI）；黄金 **9,346/9,346**。黄金迁移：2,108 例（含 854 个退役例）期望变化，`cases.jsonl`/`inputs.jsonl` 字节不变；双构建审计（旧 main 构建 vs 新构建、关闭记录关掉、台账参数归一）1,599 例逐字相同，其余 509（win32 503）只是预期文案变化，外加 22 个 2→0 退出码，恰为 #188 与 closed criteria；退役例无法再 harvest，`observed` 设为审计过的新期望，登记表不变（提交说明有细节）。增长门禁对旧构建：`close-dry` 17,600 项 3.1 s vs 2.2 s（1.4×，阈值 1.5×），其余三项持平。
- **必须等人的事。** ① 测试者在有伴档的真实台账上跑 `issuemd compact FILE --closed-records --dry-run`，确认后再应用，并先升级所有写者。② 测试者复测 #387/#389/#390/#392、本轮提示统一与 #188 改判。③ 发版与全局重链接由 owner 决定。④ 第二阶段（退役 `--criteria-to-archive`、`--notes-to-archive`、`compact --close-notes`、`sync --criteria-items`、W274）等真实台账迁移完再做。⑤ 旁注：`.idx` 被提交进仓库会带来合并冲突，未处理。
- **分诊意见。** #385 按新设计交付（#328 并入）；#320/#370/#285/#377/#349 维持不做；测试者台账未写。


## 交接正文旧稿（2026-12-18 逐字移自 handoff.md）

上轮概览（2026-12-12，逻辑轮选择版本、单条判据修复与操作指引；受审替换、归档探测与机器回执；证据随行外移、最新复核回执、当前判据边界与隔离基准复测；dogfood 重新分诊，交付 #303/#315/#324 与 #306 的保护说明；测试分域迁移收口，交付 #317 与 #297 的零搬移诊断；测试加速与布局首批：测试内隔离跳过静态拒绝等待，三组写锁测试迁至 tests/；第七十八轮：密集引用扫描、正文诊断、表定位、归档认领、多帧回执及退役批准门禁；第七十七轮：读视图与 JSON 信封收敛、首族回执、4 份契约测试搬迁、W278 缺归档路径去重复扫描；第七十六轮：纯重构——`check` 再抽出 5 个具名步骤（close-note 清点、归档事实、延迟 advice、附录/指南、表格/正文），`FrameIdentity` 统一 scan/manifest/header/index 四种视图；0 行为变化，独立复审 0 BLOCKER/IMPORTANT；第七十五轮：#286 后继按路线 B 启动——独立审阅后收窄为「有序 CheckPipeline + LedgerView + FrameCatalog + 回执/信封」；Task 10 完成采集前提修复、全量采集 11,138 例 / 10,769 保真与退役 122 条；CI 分 PR / Windows / nightly / release 四层；第七十四轮：公开 API 换成小门面并升 0.2.0（未发版）、声明快照门禁取代 15 份包根逐字冻结、采集与日期解耦并全量重录语料、Windows CI 全绿并改为阻塞、`expunge --to` 令牌绑定目标、6 个 Markdown 词法潜在 bug 修复、变异工具 3 个 bug 修复且全部已退役测试被变异触达；#286 本轮收口，剩余拆为独立事项；第七十三轮：#286 S73——全部写动词收敛到「纯规划器 + 单一写执行器」并与冻结基线逐字相同、黄金语料 v2（令牌身份绑定、cwd 模板化，9,124 例 / 7,838 保真）、分层变异检查并再退役 115 条测试、修复大台账 `compact` 栈溢出；第七十二轮：#286 方案 B 第一程——读命令按需诊断、check 去掉两处二次方查找、散文扫描精确快路径、黄金契约语料（6,662 例，含 win32 期望与保真校验）为主 oracle 并据此退役 690 条测试、bin 用 esbuild 打包；第七十一轮：测试文件纳入 typecheck、Windows CI 首跑 209 失败待修）。当前开发线版本为 `0.2.0`（本轮未发版）。

## 一句话现状

`issuemd` P0–P5 已完成，工作树包版本 `0.2.0`（未发版）。第三十七轮修了第三十六轮留下的读路径回归（默认 close 后 `show` 读不到备份），按 owner 裁定处理了 #155/#211/#220/#222/#224 等，并实现台账精简：开放项旧轮次、整节、已关闭项长判据都能用工具搬进同目录 `<stem>.archive.md`，原位留指针，`show`/`read`/`find` 可读回，`--from-archive`/reopen 可逐字节搬回，`compact` 一次预演一次提交。第三十八轮解决「只留最新 N 轮」靠猜标签排序的问题：工具在写入时给复核轮次盖章，旧数据按证据推断，拿不准就保留；并修了 dogfood 台账复测出的一批问题。第三十九轮按测试者 62 条开放项的分诊修了「静默写错数据 / 写入未审阅内容」与「预览→应用契约」两档问题。第四十轮修了测试者 #259–#265 的关闭工作流问题，并把第三档（已关闭历史的清理与守恒）全部落地。第四十一轮按测试者实际遇到的问题逐条复现后修复（含测试者 2026-12-03 第八十一轮复测新数据），并给归档真丢失的台账加了显式出口。第四十二轮按测试者第八十四轮复测与 #267–#283 逐条修复，补齐了脚本契约（统一 exit 4 信封、读失败信封、令牌绑定文件身份）与精简出口；第四十三轮实现了 compact 多写者条件下的意图级应用、崩溃后的帧复用和 W288，补了 #251 的操作/目标绑定、#271 的帧间空行清理。外部台账仍由测试者维护，本轮只读核对；测试者台账的 `<stem>.archive.md` 在测试者机器上，本机缺失属正常（owner 2026-12-02）。

第四十五轮承接 #286：首批已完成写入解析复用、关闭复核清点的扫描优化与归档载荷精确批量匹配。后续处理原始读视图、完整编辑计划及大归档 I/O；其他 dogfooding 问题按 owner 要求等重构后再测、再修。

第四十六轮继续 #286，已建立读快照和结构化检查入口，减少普通关闭重复解析及大归档预演的整份复制。第四十七轮交付无持久索引的定向归档读取及旁系提示，减少区段归属查找和简单写入诊断的重复工作。

第四十八轮把主归档 `check` 与 `find` 的归档扫描改为流式：一次验证扫描折叠 claims 与解码字节数，载荷按需读取；`check` 的 W277/W278/W279/W288/W289/W273 全部经 `CheckFrameSource` 消费，materialized 兼容入口保留。写路径用 `structuralView`（一次标题扫描 + 表行，不做完整解析）定位附录/行/指针，close、compact、reopen 的中间候选不再整本重解析；最终候选仍过完整写闸门。100 MB `check` 峰值 RSS 降到约 296 MiB、端到端约 465 ms；68k 相似帧 `check` 从约 29 s 降到约 1.8 s。完整 `EditPlan` 类型提取、`ParseIndex`、CLI 适配器拆分、建议探测的元数据化、密集 `find` 的分块输出仍未交付。非重构的 dogfooding 问题继续延期；#277 独立可信基线仍待 owner 裁定（本轮明确留到下一轮）。

第四十九轮完成了 `check` 共享探测、实际按需取载荷及 `find` 分块输出，并解除盖章语法与台账编辑的运行时循环。普通 100 MB `check` 的最终参考中位数约 356 ms / 128 MiB；活动建议仍有独立的 ID 保留证明整读。`ParseIndex` 迁移、`EditPlan`、CLI 大拆分和契约测试退役仍待交付。

第五十轮交付 `ParseIndex` 读消费者、`status` / `priority` / `rename` 的替换行 `EditPlan`、W201 的独立流式预留号证明；测清密集 `find` 的验证、渲染和管道成本。复杂写计划、完整 CLI 拆分和大范围测试收敛仍待实施，#286 保持开放。

第五十一轮迁移开放项 `close` 单条/批量、`reopen` 和 `compact` 的写尝试，并对密集 `find` 分段。验证与 Git 集成状态见本节。CLI 拆分、旧缓存退役、搜索和大归档优化、契约测试收敛与跨平台发行仍待处理；#286 保持开放。

第五十三轮移除 CLI 调用级全局状态，抽出 `reopen` 的闭表规划以及 `close --criteria-manifest`、`section` 与 `compact` 共用的归档候选和守恒证明。证据帧无表格时跳过引用解析，小改动补丁只分配必要的共同上下文。#286 继续开放。

第五十四轮将开放项 `close` 单条与批量规划接到同一个工作流模块，抽出 `compact` 尝试及逆序证明，去掉序列化原稿的 WeakMap。常规大归档关闭在证明无 ID 解除保留时省去提示读取，写入复核和新 fd 实际回读采用分块。#286 继续开放。

第五十五轮让 `body`、`compact` 和检查建议直接复用证据规划，退役规范化写原稿的 WeakMap。选帧证明在干净前缀上只解析新增尾部，并从精确相等的已选快照复用写准备的解析与摘要。#286 保持开放。

## 诊断证据、恢复指引与批量登记（2026-12-17，历史）

- **接手入口。** 核对 `git status -sb`、`git log --oneline -8`、`git rev-list --left-right --count origin/main...main`。本轮从 `session/diagnostic-batch-new-20261217` 开发并集成到本地 `main`；见[独审规格](../superpowers/specs/2026-12-17-diagnostics-and-batch-new-design.md)与[实施计划](../superpowers/plans/2026-12-17-diagnostics-and-batch-new.md)。默认 PATH 上的链接 CLI 本轮未覆盖；要复测使用本轮隔离构建 `.dist-diagnostics-final/bin/issuemd.js`，或从当前提交新建构建并用 `--version` 核认。未发 npm 包。每次推送不用等待 CI；下一会话用 `gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"` 查实际推送 SHA。
- **#304/#386。** `check/list/counts/show/find` 共用明确的 JSON 诊断投影；`check` 顶层数组仍是等值兼容别名，脚本读 `diagnostics`。W282 带 `missingIds` 和 `gapScope`，紧凑号段超预算时给完整 JSON 出口；轻量读不增伴档扫描，`snapshot` 只代表台账字节。归档复核占号统一排除于 W271、W282 和退休候选；历史是否可重用仍需明确确认，仅登记选择号。
- **#387/#389/#390/#391。** W250/W272 和关单回执优先推荐保留历史的受审搬移；已知缺档/失配、平台阻断时不给必败命令。W271/W279/W282/W284 的相关运行时路径采用真实路径及引用；历史指针和 guide 保持路径无关、无迁移。英文判据诊断、标签修复、清空后的骨架沿用实际 canonical 或 starter 词表。Skill 把普通 Markdown 的带备份恢复和受管历史分开；W274 用现有 `--drop-record`，不猜孤帧归属。
- **#388。** `new FILE --from-manifest PATH --dry-run` 一次给完整 diff、顺序 `ids`，`--if-plan` 一次原子应用。自动编号使用单条分配规则、固定单项前缀上界，处理前项引用及号段；不支持批内命名别名与显式取号，原生 Windows 受现有安全捕获限制（单条不变）。清单及正文、档案占号、台账身份与内容、归档声明及最终替换重验均受门禁。已验证多条落盘、输入/伴档变动和未知复核属主零写、BOM/CRLF/EOF 保真。
- **批量实测。** macOS / Node 24，同一 1,500 条、177,123 B 夹具及 40 个证据帧，三轮交替，逐条方式与批量方式都执行受审预演及应用，最终落盘逐字一致。1 / 5 / 100 条逐条中位 453 / 2,151 / 45,458 ms，批量 435 / 405 / 464 ms；批量源 `read-raw` 事件始终 2 次、目录同步 1 次，逐条分别 2N/N。解析计数含小正文和归档载荷片段，不能当整账扫描数；批量的共同台账与伴档见证不随条目数重复。脚本在当轮 `.superpowers/sdd/2026-12-17-diagnostics-and-batch-new/bench-intake.mjs`。合成数据不外推生产端延迟。
- **测试与默认黄金。** 类型检查通过，最终 macOS 冻结全量 **3,627 过 / 3 跳过 / 0 失败**；Windows 策略定向 **43 过 / 7 跳过 / 0 失败**（不是原生 CI）。独审四项重要发现全部回归验证：错配伴档、活复核占号退休、未知归属及必败搬移指引；另补末尾空行及私有诊断字段投影。原默认与最终候选逐项双跑并保留 9,346 用例、全部输入及退出/文件效果；983 例、1,819 平台期望变化，含 432 个保留的退役用例。安装只替换 `expectations.jsonl` 和 `meta.json`，最终 corpus SHA `d7b6812e79232a705f497ce56df546528800242a9ad69e3850571176d9dd880f`；不带 `--corpus` 回放 **9,346/9,346**。原件备份及前后审计见 `.superpowers/sdd/2026-12-17-diagnostics-and-batch-new/`，备份标记 `before-install.paTtkJ`。
- **增长门禁。** 更新前后对照 `.dist-nearby-integration-1797475705`，macOS / Node 24 三轮，`check`、`list`、`close-dry`、`body-all-open` 的四档增长及回退门禁全过。17,600 项的候选中位分别为 944 / 835 / 2,207 / 905 ms。批量基准和增长门禁分开运行。
- **本地集成与待推送。** 已快进到 `main`，无冲突。合入后从干净源码重建 `.dist-diagnostics-main-20261217`，类型检查、macOS 冻结全量 3,627 过 / 3 跳过 / 0 失败和默认黄金 9,346/9,346 再次通过；随后仅补本条交接记录。尝试推送 `origin main` 时 auto mode 按手动推送边界拦截，未重试也未绕过。远端仍为上一轮；由用户手动推送或在后续明确通过当前审批后再推，CI 还没为本轮开始。
- **分诊。** 测试者真实台账只读，不主动调整状态。#385 仍部分解决；缺精确配套档及旧写者隔离，不开迁移、不继续调布局。#308/#349 无新写入行为；沿用已有证据交测试者验收，不扩 v4。

## 用户反馈指引与批量错误修复（2026-12-18，历史）

- **接手入口。** 本轮代码从本地 `main` 分支开发并已快进集成；先现查 `git status -sb`、`git log --oneline -8`、`git rev-list --left-right --count origin/main...main`。手推/npm 发布无关，本轮用户临时授权推送；不等待 CI，后续按 `origin/main` 实际 SHA 查询。版本仍 `0.2.0`，全局 `dist`、PATH 链接和 npm 包未更新。复测构建可用 `.dist-repair-guidance-main-20261218/bin/issuemd.js`。
- **#387。** W250 和 W272 在一次 `check` 的归档/所有权/已读伴档事实下共用每个 kept body 的下一步判断。单条成功 `close --keep-body` 的 report 和 JSON warnings 只确认正文仍在附录，不建议立即再写；独立 `check` 仍可给预演。独占正文/判据/证据/复核的预约号可阻止必然失败的搬移；同一完整预约键有 ledger 内其他来源则保留搬移预演，未知伴档来源交给完整预演。归属批索引每 ID 仅保留计数、独主或最多三条冲突位置；不展开 ID 区间，不按每个 kept body 重扫全表或伴档。
- **#389/#390。** W285 的 check 与 close 拒绝指向实际 canonical 标签和真实路径，并优先让用户读回整篇正文、保留历史；混合或有歧义时要求先梳理。保持原 W285 历史/当前比较与拒绝优先级。W261、body 丢判据和 closed criteria/narrow 提示明确预演并使用实际路径。英文读取示例包含 `Acceptance criteria`；持久化指针和 guide 继续用路径无关的 `FILE` 占位，由 skill 说明替换，不迁移历史文本。
- **#392。** 单条与批量共用正文结构校验，但错误在入口层构造；批量空/空白正文只报一次 `nothing written`，指引补充正文文件或省略该项 `file` 生成骨架。裸 CR 和未闭合围栏用批量 `file` 语境；单条 `--allow-empty-body`、退出码和零写语义不变。
- **实现取舍。** 不改变 W285 比较、写入 token、归档格式/语料输入或对外 API。W250/W272 只对从已有读证据可证明的阻断下结论；完整候选和并发检查仍由 `prune --to-archive --dry-run` 负责。
- **测试与增长。** 最终本地 main 构建的 typecheck 通过；macOS 冻结全量 **3,633 过 / 3 跳过 / 0 失败**，Windows 策略模拟全量 **2,952 过 / 674 跳过 / 0 失败**（不是原生 CI）。四项增长门禁相对冻结基线通过；17,600 项 `check/list/close-dry/body-all-open` 中位 **920/735/2,056/830 ms**。另一个闭项密集夹具在 500/2,000/8,000 块上，基线中位 **152/337/1,967 ms**，候选 **142/262/843 ms**；仅为合成对照，不外推生产总 I/O。
- **黄金迁移。** 保留 **9,346** 个 case 及全部输入；审计 **930 case / 1,710 个 macOS+Win32 输出视图变化**，294 个退役 case 仍保留。候选逐例复现旧预期，候选重复运行一致；全部差异只在 stdout/stderr/meta，无 exit code 或持久文件变化，unexpected=0。默认不带 `--corpus` 回放 **9,346/9,346**。`cases.jsonl` 与 `inputs.jsonl` 字节未变。旧/新 corpus SHA `d7b6812e79232a705f497ce56df546528800242a9ad69e3850571176d9dd880f` / `259b3994a194132a04f33423e5207cd394aed5705b4fcb53359a05cbb301f756`；仅更新 `expectations.jsonl` 与 `meta.json`（旧/新 expectations SHA `62125e04693f26a606f9eef793c7d182a0a641584e59f1bc22290390c12fc10e` / `40019b2798bbb0e9de061e08b6c20ca4e266ebec31b90ce33941ae2b5ec709fd`，meta SHA `03953f2b2deae68d387ffa1e413e75a719e2183185360b9b2b19253cfde5b692` / `ce2da57e8399e5254ec5425c8c76a6ccae49918f42d002175fa249a376ff42c4`）。安装前字节备份已核验，原件也保留在 Git 历史。
- **测试者分诊。** #387/#389/#390/#392 可用当前隔离构建复测并由测试者更新状态；#385 仍等精确配套账/伴档及旧写者隔离，不迁移、不再细调目录编码。#308/#349 不扩范围；前轮 #304/#308/#386/#388/#391 已由测试者关闭，本轮不代改状态。三个 sibling dogfood ledger 均未由本轮执行写命令。issuemd 台账 SHA 保持 `75c913c2…`；Orca 镜像由初核 `0eff2e1c…` 变为末核 `a1b14906…`，Cafe 镜像由 `0cadd697…` 变为 `4a804571…`。变化来源未确认，交测试者核对并决定台账状态。

## W264 指定条目修复与联合黄金门禁（2026-12-17，历史）

- **接手先查状态。** 本轮产出从 `session/evidence-effect-20261217` 集成；以 `git status -sb`、`git log --oneline -8` 和 `git rev-list --left-right --count origin/main...main` 为准。通过 `gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"` 定位实际推送提交的 CI，不沿用旧主线运行。产品构建在 `.dist-nearby-integration-1797475705`（干净实现提交），PATH 上的全局 CLI 仍旧，未发包。
- **#349。** `check` 和关单 W264 拒绝共用同一条修复建议：能证明合并时给带实际引用路径与 `--ids ID --dry-run` 的命令；散文只在可无损改名时给空闲标签和准确 occurrence，作者仍决定是否是解释。前导连字符的路径和标签可安全传参。明确选择用完整 S-I，任一选中项不能修复时零写，不会改无关 issue；原无选择批量保留跳过语义。现存/新增判据续项、未解 W264、HTML 示例、带限定语等不拿机械修复碰运气。W261 的旧提示没扩围。见 [独审规格](../superpowers/specs/2026-12-17-nearby-criteria-repair-design.md) 和[计划](../superpowers/plans/2026-12-17-nearby-criteria-repair.md)。
- **算法与验证。** 合并用增量条目集合、按行定位和单次候选组装；`joinClauses` 不再对已拼文本重复扫尾。最终构建在 macOS / Node 24 的 2,048 块合成样本中，旧合并 557 ms、兼容合并 26 ms、带新版范围证明 18 ms；另一方面，2,048 个各有 W264 的独立 issue 做 `check`，逐项证明使约 82 → 138 ms（均为每臂五次交替的中位数，本机内存测试，无 CLI 或 I/O）。诊断与写端同源，不能把额外验证说成无开销。规格与代码独审；HTML、前导连字符、空 canonical 与 W281 优先级的发现各自复现后修复。类型检查、定向 47/47、干净实现构建的 macOS 冻结全量 **3,608 过 / 3 跳过 / 0 失败**；同构建 Windows 策略定向 **55 过 / 37 跳过 / 0 失败**（本地策略模拟；原生 CI 见「推送与 CI」）。
- **联合黄金。** `.superpowers/sdd/nearby-golden-uxsRX7Ya/candidate`，SHA `b8606bfad011ba79eb592a25f84e5a4cdfe2b39a0061a08e844ecab81788161d`，已包含上一节的 e1 候选。相对上轮已审候选，#349 新增 142 例／284 平台期望差分（含 109 个保留的退役用例）；旧期望同冻结构建复现、新期望逐例双跑一致。相对默认共 466 平台差分，保留 9,346 用例及全部用例/输入流，退出码与落盘文件不变。增量审计 `audit.json` 与 `diffs.json` 在同目录，旧 e1 审计见下一节；审查修补后的联合候选再次回放 **9,346/9,346**。
- **默认黄金安装。** 获得针对两个目标的明确批准后，核对原默认 SHA `3a524f08047c48730f43aae7bdc00469f45f27c41f03473ea26a7a7d39be1307`、候选 SHA、备份及 `cases.jsonl` / `inputs.jsonl` 原字节。仅替换 `golden/corpus/expectations.jsonl` 与 `golden/corpus/meta.json`（后者最后），默认树现与联合候选同 SHA。原两文件的逐字备份在 `.superpowers/sdd/2026-12-17-evidence-effect/default-before-install.t2GSgHBO`。干净实现构建的默认入口（不带 `--corpus`）回放 **9,346/9,346**，同时复跑类型检查及 macOS 冻结全量 **3,608 过 / 3 跳过 / 0 失败**。
- **推送与 CI。** 2026-12-17 推送 `main` 的提交 `274c8f1`（包含本轮代码、交接及已审黄金）触发了 [ci.yml run 49968921752](https://github.com/blrbiran/issuemd/actions/runs/49968921752)：`test`（Linux，含 typecheck、全量测试、`npm run golden`、Windows 策略模拟和 growth gate）与 `windows`（原生 Windows）均为 **success**。此结果仅对应本次推送提交；后续接手仍按实际 `origin/main` 提交查询 CI。
- **测试者分诊。** #308 的三条证据外移路径可交测试者核验：无关写可并行，选区变化零写，保留近两日的作用域证明。暂不扩通用 v4 与任意位置合并。#385 重复指针确认存在，旧写者仍能绕过格式识别，缺三份真实配套侧档及写者隔离，不迁移、不调 Packed16。今后先证明部署写入边界及完整 I/O，才定布局。测试者台账保持只读，缺配套文件不判数据丢失。

## 证据外移效果与黄金安装门禁（2026-12-17，历史）

- **接手位置。** 实现在 `session/evidence-effect-20261217`；先查 `git status -sb`、`git log --oneline -6` 和 `git rev-list --left-right --count origin/main...main`。默认黄金安装被自动审批阻止，未合入、未推送，不能把新候选或主线旧 CI 当成最终 CI。上次确认本地/远端 `main` 对齐，同提交 Linux、默认黄金和原生 Windows 已过。
- **#308 有界收口。** `e1` 供单条/全开 `body --to-archive` 及纯 `compact --bodies`，同规则校验选中载荷、相对位置、指针布局与相关归档帧。无关关单或状态修改不作废预演，批量超出明细预算仍使用同一效果判定。选区变化、被扩展指针关联帧的日期变化、短摘要歧义和相关物理重复保守拒绝。每轮绑定实际选择读到的伴档（包括证实缺席），发布前和最终源替换复核名称及实际文件。保留旧 v3、v2、精确同日 S-I，混合 `compact` 仍走原门禁。独立规格和实现评审已做；见[设计](../superpowers/specs/2026-12-17-evidence-effect-design.md)与[计划](../superpowers/plans/2026-12-17-evidence-effect.md)。
- **#349 提示。** W264 的解释性散文修复提示在 `check FILE` 文本和 JSON 中使用实际路径，按 Bash 语法引用（Windows 使用 Git Bash）；stdin 仍给 `FILE`。含空格和单引号路径已用 `/bin/sh` 实际执行预演。保留通用重命名语义、W264 advisory 和判据内容。
- **默认黄金阻塞，不能绕过。** 默认树保持 SHA `3a524f08047c48730f43aae7bdc00469f45f27c41f03473ea26a7a7d39be1307`。独立候选 `.superpowers/sdd/2026-12-17-evidence-effect/golden-candidate` SHA `1a557bea5cf46dc440d96ad7b4aa09a5d5abfeb3aeae0e89b3f3a5bb23f7e7c1`；逐例报告 `golden-audit-ship.json`。159 例／194 平台差分（body 120、compact 62、check 12），其中 20 例属于退役判据。对被冻结的旧构建逐例复验原预期，候选双跑一致，所有差分退出码、持久文件效果、输入流和用例流不变；2,557 条退役判据都保留。审批拒绝替换 `golden/corpus/expectations.jsonl` 与 `golden/corpus/meta.json`；未尝试从其他路径绕过。获明确针对这两文件的批准后，先逐字备份并核验两份摘要，只安装这两文件（`meta.json` 最后），对隔离构建运行默认 `node scripts/golden.mjs verify BUILD`，**不带 `--corpus`**；默认绿后再合入，并按届时推送许可查同提交原生 Windows/Linux。不要恢复旧 `.gz`。
- **最终验证与性能。** 类型检查通过；macOS 冻结全量 **3,590 过 / 3 跳过 / 0 失败**；Windows 策略模拟定向 **185 过 / 123 跳过 / 0 失败**，不是原生 CI；独立候选黄金 **9,346/9,346**。四类四档增长与冻结基线回退门禁通过，17,600 项 `check` / `list` / `close-dry` / `body-all-open` 中位 922 / 797 / 2,117 / 922 ms。单条外移＋10,141,909 B 合成伴档（8,000 帧、五次交替采样）预演中位 434→315 ms，应用 541→455 ms，应用最大 RSS 的样本中位 252.1→207.8 MB，双方落盘逐字一致，伴档各增 330 B。尚未更换整档发布器，不宣称实际磁盘流量同比下降。测量脚本在本轮 SDD 目录 `bench-evidence.mjs`。
- **构建定位。** `node .dist-evidence-effect-commit-20261217/bin/issuemd.js` 由本轮代码提交重建，`--version` 显示 `dirty` 是当时只有本文未提交；标准夹具 `check --strict` 0/0。接手可用 `node scripts/build.mjs --out .dist-evidence-effect-resume` 另建可验版本；PATH 仍是旧全局构建。
- **后续。** 测试者台账仍只读，只有测试者在其环境更新状态。#308 蒸馏后的证据外移验收可交测试者，通用计划制品不做。#385/#328 仍等真实伴档及旧写者隔离，未启用生产迁移。未重建全局 CLI。共享 Git 历史未改写。

## 精简黄金与文本迁移（2026-12-16，历史）

- **接手位置。** 经用户确认，`session/curated-golden-20261216` 已无冲突快进合入本地 `main`，包含上轮受审写入与本轮精简文本语料。用 `git status -sb`、`git log --oneline -5`、`git rev-list --left-right --count origin/main...main` 现查状态。旧 `.gz` 已停止跟踪；切换分支时 Git 移除了工作副本，随后从 `.superpowers/sdd/golden-before-text-ePJFZz/original-corpus.json.gz` 无覆盖地恢复为忽略文件，已核对字节一致。未改测试者台账及全局 `dist`，未推送或重写共享历史。
- **黄金真相只在 `golden/corpus/`。** 三份有序 UTF-8 流，`meta.json` 绑定摘要；输入、场景与预期分离，等值 Windows 预期省一份存储但仍独立回放。`verify` 不写入；`harvest` / `record` 必须指定全新 `--out`，新案例需 `--discover` 后审阅，默认不回灌全量调用。见 README 和[设计](../superpowers/specs/2026-12-16-curated-golden-design.md)。精简库不授权自动删除测试；保留既有退役判据、变异诊断与冻结对拍。
- **精简证据。** 从上轮已审候选（SHA `45943506af241636dd48d6b75c0b8cdac64eea6be0914b8e00b7c2d8830af075`）导入；11,326 行 / 10,957 回放 → 9,346 行 / 9,346 回放。1,595 条实际等价回放、17 条仍由活测试生成的规模用例（16 条原本参与验证）、368 条未参与验证的记录移出。完整裁剪记录 `.superpowers/sdd/golden-curation-final-20261216.json`，默认目录摘要 `3a524f08047c48730f43aae7bdc00469f45f27c41f03473ea26a7a7d39be1307`。所有保留记录和输入逐条等于已审候选，2,557 条退役判据全保留。大伴档测试另钉预演和模拟 Windows 拒绝时源/伴档逐字不变。
- **体积与耗时。** 原包展开约 41.23 MiB，首份精简文本检出 24.50 MiB；隔离 Git 对单个快照的 pack，gzip 3.45 MiB、精简文本 3.21 MiB。macOS / 同构建 / 4 worker 串行对照，完整 74.30 s 与精简 74.10 s，没有实证墙钟提速；测得最大 RSS 432,013,312 → 285,622,272 B（非所有进程 RSS 总和）。最终不带 `--corpus` 的默认回放 **9,346/9,346**；冻结全量 **3,579 过 / 3 跳过 / 0 失败**、类型检查通过。保留大规模和真实 Windows 门禁，未运行新提交原生 CI。
- **本地主线复验。** 快进后从干净树单独构建 `.dist-curated-main-20261216`，`npm run typecheck` 通过，强制冻结全量 **3,579 过 / 3 跳过 / 0 失败**，不带 `--corpus` 的默认黄金 **9,346/9,346**。直接运行 `node .dist-curated-main-20261216/bin/issuemd.js` 使用合入版；标准台账 `check --strict` 零错误、零警告。PATH 上的全局 `issuemd` 仍用旧 `dist`，复测前用 `--version` 分辨。
- **历史清理演练。** 一次性单分支裸克隆 `.superpowers/sdd/golden-history-rehearsal.HCi7t0/trial.git`，仅过滤 `golden/corpus.json.gz`、保留空和退化提交；pack **138.57 → 10.68 MiB**，1,100 个提交数及新尖端整棵树摘要不变，旧路径不可达、`git fsck` 通过。从裁剪后干净检出离线构建，不存在旧 `.gz`，默认回放 **9,346/9,346**。该数字只针对试验分支，不包含远端全部 refs 和服务端缓存；没有重写真实仓库。
- **下一步。** 本轮许可只覆盖本地合入；未推 `origin/main`，合入提交在远端尚无 CI。用户推送或明确授权推送后，以 `gh run list --workflow ci.yml --commit "$(git rev-parse main)"` 查同提交原生 Windows 和 Linux，不能沿用旧 run。共享历史改写仍需清点实际 refs、建立可恢复备份、核对已有克隆/标签/PR 的迁移窗口并取得明确强推许可。#308 仍等测试者复测，#385 不开生产迁移。

## 受审写入与归档恢复（2026-12-16，历史）

- **接手位置。** 分支 `session/reviewed-writes-20261216`。先现查 `git status -sb`、`git log --oneline -6`、`git rev-list --left-right --count origin/main...main`；本轮没有改动测试者台账、未重建全局链接 `dist`、未启用闭项目录写入。主线既有 CI run `49710891386` 的 Linux、原生 Windows 已通过；不能当作本轮新代码的 CI 证据。
- **W278/归档恢复。** 对普通复制/改名的台账，从既有有界兄弟档扫描给出经过 shell 引用、解析实际路径的 `archive --adopt … --dry-run`。所有直接指针匹配只是恢复候选，真正认领仍验属主、帧与依赖；多个候选不猜，Windows 提示平台限制。即使兄弟档有缺陷也不会把可找回的数据登记为丢失。`sync --archive-lost` 在最终替换前拒绝已经出现的伴档，台账原样。只修缺档恢复，目标归档已存在但属主不同的 W277 语义不变。[设计](../superpowers/specs/2026-12-16-archive-recovery-advice-design.md) · [计划](../superpowers/plans/2026-12-16-archive-recovery-advice.md)
- **#308：复核＋状态。** `narrow --note[-file] … --status OPEN` 用同一次受审提交记录复核及开放状态，判据逐字保留。不需重传判据；单独改状态仍用 `status`。实际状态变化最多签精确局部 r2，不能局部证明时用整账 r1；目标行漂移（即使已处于请求状态）拒绝，其他 issue 不影响合资格 r2。保留原复核 r2/r3/r4、关单日期及输入绑定。[设计](../superpowers/specs/2026-12-16-review-with-status-design.md) · [计划](../superpowers/plans/2026-12-16-review-with-status.md)
- **#308：证据归档意图。** 单条及 `--all-open` 的 `body --to-archive` 与 `compact --bodies` 共用 v3 的内容与布局证明；`nextCommand` 用 `--if-plan`。复核完整选择范围：以前无动作的条目新增可搬轮次也 `added`/exit 4，仅新增一轮且仍不搬不会误拒。体积超过 16 KiB 回到精确 v2。普通 body 仍绑定伴档整份字节（含无档），新预演给可选同日整账 S-I；旧 body/compact 证据令牌重预演，`--from-archive` 不变。验证发布前重算和首次发布后不重放；伴档读回后再变会保留源正文。未做通用 v4、任意块合并或其他搬移动词的升级。[设计](../superpowers/specs/2026-12-16-evidence-move-intent-design.md) · [计划](../superpowers/plans/2026-12-16-evidence-move-intent.md)
- **本地验证。** `npm run typecheck`、最终隔离构建 `.dist-reviewed-ship` 的冻结全量 **3,573 过 / 3 跳过 / 0 失败**。相对现有全局构建 `dist` 的四类四档增长/回退门禁通过（macOS / Node 24，三次；17,600 项 `check` / `list` / `close-dry` / `body-all-open` 中位数 928 / 750 / 2,163 / 861 ms）。这不测实际大伴档写入的全部开销。最终构建的 Windows 策略模拟定向 **65 过 / 56 跳过 / 0 失败**，不是新提交的原生 Windows CI。
- **当时的黄金安装阻塞（已由新格式消除）。** [审计摘要及精确 SHA](../superpowers/specs/2026-12-16-reviewed-writes-golden-migration.json)。保留 11,326 条记录、输入、退役及保真标志；249 例／348 个平台输出差分，退出码与持久文件效果全部相同。用 `.dist-reviewed-ship` 对独立候选 `.superpowers/sdd/2026-12-16-evidence-move-intent/audited-final.json.gz` 回放 **10,957/10,957**。当时自动审批否决替换 `golden/corpus.json.gz`；随后按用户批准从该候选生成精简文本语料并合入本地 `main`，详见「精简黄金与文本迁移」。不要把旧候选覆回默认路径。
- **分诊。** #308 保留「部分解决」，前述有界项等测试者用可验证构建复测；#385/#328 继续等真实配套伴档和旧写者隔离，不迁移、不手工删重。#313/#124 保真回归不需本轮再改。#349/#377/#319 及 #285 超出现有 `depends-on` 的关系暂缓，无新需求不扩。外部测试者台账未改；此处的缺伴档是本地副本状态，不能推断测试者数据丢失。

## 黄金集成与 macOS 描述符夹具（2026-12-16，历史）

- **远端与本地区分。** 已按用户指示把共享复核/关单日期代码快进合入并推送 `origin main`（第一次 GitHub TLS 中断，重试成功）。[代码先行的远端 CI](https://github.com/blrbiran/issuemd/actions/runs/49708434599) 原生 Windows 成功、Linux 只在默认黄金失败 650 处：该提交还带旧语料。黄金安装和 macOS 测试夹具已进一步快进到本地 `main`，不是这次代码先行推送的一部分。接手查 `git rev-list --left-right --count origin/main...main`、`git ls-remote --heads origin main` 和实际 SHA 的 CI；补推须用本轮授权，不把旧 CI 当成新组合的证据。
- **默认黄金已在本地验证。** 按用户明确许可核对旧 SHA、候选 SHA，逐字备份后安装。[审计和 SHA](../superpowers/specs/2026-12-16-dated-close-golden-migration.json) 及原文件备份 `.superpowers/sdd/2026-12-16-shared-review-proof/before-install.LKscRn/original-corpus.json.gz`。在本地主线重建后，`node scripts/golden.mjs verify dist` **不带 `--corpus`，10,957/10,957**。全局链接 CLI 已从干净的本地代码/黄金/夹具提交构建，`check` 基准台账 0 错误/0 警告，原构建备份在 `.superpowers/sdd/2026-12-16-shared-review-proof/before-global-build.tpBbMc/dist`。冻结全量 **3,557 通过 / 3 跳过 / 0 失败**；后续只改本文交接，不影响构建源码。未发 npm 包。
- **macOS 测试夹具。** 旧 `fd-link/../fd/3`（`fd-link` 指向 `/dev/fd`）在无 issuemd 的直接文件读取中也发生 `ENOENT`（30 次中 1 次），同次 `fstat(3)` 和直读 `/dev/fd/3` 成功。夹具改成经根目录符号链接解析 `..`，再进入 `/dev/fd/3`，不从描述符挂载点向外穿越；保留真实继承 fd、符号链接/`..`、无 `nextCommand` 和结构化一次性输入恢复的覆盖。不改生产读取、不兜底替换路径。独审通过，12 次串行定向 48/48，随后本地主线冻结全量通过。
- **后续顺序。** 优先把已验证的黄金、夹具和交接一起补推，检查同一提交的 Linux／原生 Windows。#308 的局部复核与关单日期可交给测试者；出现新的实际工作流冲突再扩契约，不上通用 v4。#385/#328 仍等三份精确配套台账/伴档与能验证旧写者隔离的部署条件；具备后先在隔离副本验证完整读回、发布 I/O 与重试，再定磁盘布局，不先开生产迁移。#349/#377/#285 的扩展/#319 暂不投入。测试者台账只读。

## 共享复核与关单日期绑定（2026-12-16，历史）

- **集成先现查。** 产出保留在 `session/shared-review-proof-20261216`。用户手动合入并推送了上轮的关单保真 / W284 代码；本次复查本地和远端 `main` 虽一致，但 `git show main:golden/corpus.json.gz | shasum -a 256` 仍为原语料，未安装上轮或本轮候选。`gh run list --workflow ci.yml --commit "$(git rev-parse main)"` 按同 SHA 查；上轮原生 Windows 已过，Linux 的默认黄金回放有 306 处旧基线差分。未重建链接的全局 CLI，未发包。
- **#308 有界共享复核。** [独审规格](../superpowers/specs/2026-12-16-shared-review-proof-design.md) · [计划](../superpowers/plans/2026-12-16-shared-review-proof.md)。普通 `narrow` 论证最终标签和确切插入，允许在无关条目写后按原令牌应用。显式独立轮次能在同一条的判据前与正文尾依任意次序应用；按实际提交分配 `roundSeq`。两处共用候选字节、可见性、章号、补齐空行和合并限额证明，旧 r3 冻结构建签发的两个令牌仍能在新包落地。隐藏标题、原始字节或判据变化、同轮、重放、超限拒绝零写。r4 是有界复核效果后缀，不新增通用 `--if-plan v4` 或持久格式。
- **#308 关单日期。** [独审规格](../superpowers/specs/2026-12-16-dated-close-review-design.md) · [计划](../superpowers/plans/2026-12-16-dated-close-review.md)。带日期的单号/批量关单绑定预演日。逻辑去重旁用同一次物理扫描证明被复用帧的实际日期：预演后冒出的异日同载荷帧拒绝零写，原已选历史帧保持原日，精确相同帧可中断复用；保留既有可验的 v2 note 路径。无日期更正、无预演直接关单和既有非破坏性裸 S 口径不变；带日期的旧整账 S-I 要重预演。已用打包 CLI 证明日期篡改 rc=4 零写，模拟 Windows 默认内联跨日保持原日。独立代码审查后补了隐藏判据边界、可合法生成的空尾轮首，以及先拒绝缺日期旧令牌再探测坏伴档的回归。
- **黄金待安装，不能绕过。** [审计汇总与 SHA](../superpowers/specs/2026-12-16-dated-close-golden-migration.json)；候选 `.superpowers/sdd/2026-12-16-shared-review-proof/audited-final.json.gz` 对 `.dist-shared-final` **10,957/10,957**，已含上轮候选变更。相对上轮已审候选 239 例／427 平台差分：282 只增日期后缀、58 只增 v2 备用令牌、87 次拒绝验证源/伴档/索引零写；11,326 条记录的身份、输入、退役和保真标志原样。自动审批先前因授权在粘贴段拦下覆盖；默认文件保持原 SHA。取得适用授权或由用户手动操作后：核对原件和候选 SHA，逐字备份原件，安装最终候选，用 `node scripts/golden.mjs verify .dist-shared-final` **不带 `--corpus`** 验证默认入口。只有默认黄金及测试绿才快进 `main`、备份后重建全局 CLI；推送许可按当轮和实际提交重新确认，查同提交原生 Windows / Linux。
- **验证。** `npm run typecheck`、关单与复核定向套件和冻结写入矩阵通过。`.dist-shared-final` 的 Windows 策略模拟 **2,898 通过 / 652 跳过 / 0 失败**，不是原生 CI。第一遍 macOS 完整冻结 **3,556 通过 / 3 跳过 / 1 失败**，唯一失败是此前已有的 `/dev/fd` 符号链接加 `..` 用例（exit 2）。不改超时或删断言；无并行负载复跑该文件 4/4，后续完整冻结 **3,557 通过 / 3 跳过 / 0 失败**。`node scripts/growth-gate.mjs .dist-shared-final --baseline .dist-close-handoff --rounds 5` 四类四档全过，17,600 项 `check` / `list` / `close-dry` / `body-all-open` 中位 885 / 731 / 2,052 / 835 ms。本机性能不外推至生产目录迁移。
- **#385/#328 仍部分解决。** 复跑 `node scripts/closed-catalog-bench.mjs .dist-close-handoff --rounds 3`，实际合成伴档发布重验字节：512 记录的 Patricia/Packed16 中位 71.1/53.4 ms，另带约 8 MiB 时 109.1/89.5 ms，逻辑读字节约 39.4/38.1 MB；前缀复制仍主要，不据此定持久布局。未获得三组精确配套真档及部署写权限证明，不开放生产迁移，不另做 #328 压缩。测试者台账只读、缺伴档不判丢失；#372 已由测试者复测结案，#313/#124 保真残留可交新构建复测。

## 关单保真、真实目录复开与附录修复（2026-12-16，历史）

- **集成未完成，先现查。** 阶段工作在 `session/close-fidelity-appendix-20261216`。`main` 与远端尚未接收本轮改动；接手查 `git status -sb`、`git ls-remote --heads origin main`、`git rev-list --left-right --count origin/main...main`，用 `gh run list --workflow ci.yml --commit "$(git rev-parse main)"` 核对实际提交。本机全局 CLI 留原已验证构建，未发包。本轮测试者台账只读，前后 SHA 一致；由测试者按证据更新状态。
- **本轮代码。** [独审规格](../superpowers/specs/2026-12-16-close-fidelity-and-appendix-repair-design.md) · [实施计划](../superpowers/plans/2026-12-16-close-fidelity-and-appendix-repair.md)。默认 close 复用无备份复开渲染，以逐行比较决定是否可省略备份；嵌套围栏、行内空白和历史注释不再静默折叠。已知平台不支持伴档写时保留内联，外部归档故障零写。带预演的默认存储选择要求完整 S-I；已经关闭的条目更正不绑定无关平台策略。单条和批量使用同一规则，保留显式 `--keep-body` 与 `--drop-body`。
- **#385/#328 仍部分解决。** 目录准备使用真实复开候选，不用伪造 Issue 标题；用正式活动证据归属验证遮蔽和物理身份，判据更新移动坐标也能验证，同描述符读回混合的旧式外移判据；共用普通复开的共享闭表行拒绝，避免内部候选移除同一行的其他编号。CLI 生产写禁令不变；不选择 Packed16，不启用迁移，不为 #328 另做压缩。继续等三份精确配套伴档和可验证的旧写者拒写。
- **#372 / W284。** `sync FILE --appendix-strays --dry-run` 原位包装所有可证明安全的游离区间；`appendixStrays.wrapped`／`skipped` 显示理由，危险 H4、受管块和未闭合 Markdown 分开跳过，完整 S-I 一笔应用。诊断和修复共用区间模型，验证真实 H3 的范围，不外移或删除原文；密集 diff 使用经过验证的插入位置，不误呈现整片删除。#359 既有退休和恢复不变。
- **黄金安装待明确确认。** [逐例审计汇总](../superpowers/specs/2026-12-16-close-fidelity-golden-migration.json)。独立候选 `.superpowers/sdd/2026-12-16-close-fidelity-and-appendix-repair/audited-ship.json.gz` 保留 11,326 条记录，261 例／306 平台差分，96 个持久效果验证保留精确原文，41 次受审拒绝零写。最终构建 `.dist-close-handoff` 成功回放独立候选 10,957/10,957；默认 `golden/corpus.json.gz` 保持原摘要，不能把候选绿当默认绿。获准后先备份原件并按汇总核验两份 SHA，再安装并运行 `node scripts/golden.mjs verify .dist-close-handoff`（不带 `--corpus`，验证真正的默认入口）；只有通过才快进本地 `main`、备份后重建全局 CLI，另按接手会话确认权限推送并查同提交 Linux／原生 Windows CI。
- **本机门禁。** 隔离构建 `.dist-close-handoff` 的类型检查通过；`TZ=UTC ISSUEMD_REQUIRE_BASE=1 ISSUEMD_BUILD_DIR=.dist-close-handoff bun test tests` **3,529 通过 / 3 跳过 / 0 失败**。同构建 `ISSUEMD_TEST_PLATFORM=win32` 全量 **2,874 通过 / 648 跳过 / 0 失败**，不是原生 CI。开工前的冻结基线曾在 `/dev/fd` 符号链接用例失败，单文件循环 48/48；另一次并行全量运行的写执行器钩子超时，单文件重跑及最终串行全量通过。未为波动放宽超时或删除用例。
- **性能。** macOS / Node 24 同本机旧 `.dist-test` 对照，标准四类四档增长和回退门禁均通过（17,600 项 `check` / `list` / `close-dry` / `body-all-open` 中位 898 / 740 / 2,075 / 836 ms）。密集 W284 合成预演与本轮原 Myers 路径对照：2,048 区间时不再把 18,422 行未改原文显示为删除，diff 790,922 → 335,724 B，三次交替中位 340 → 309 ms。只代表此合成预演与常规增长检查，不外推到生产迁移或原生 Windows。
- **分诊。** #313/#124 的关单保真残留待主线验收后给测试者复测，不替测试者写状态。#308 保留有界 r3，不引入通用 v4；真实并发受阻先保留原预演和回执。#366 在上轮主线已可复测。不要用本机不齐的归档判断原档丢失。

## 闭项目录布局验证与命令纠错（2026-12-16，历史）

- **集成与 CI。** 本轮已快进合入本地 `main`，本次交接现查远端 `main` 与本地是同一提交。该提交的 [CI](https://github.com/blrbiran/issuemd/actions/runs/49598086777) 中原生 Windows `windows` 已通过，Linux `test` 查询时仍在运行。接手现查 `git status -sb`、`git ls-remote --heads origin main`、`git rev-list --left-right --count origin/main...main`，按 `gh run list --workflow ci.yml --commit "$(git rev-parse main)"` 核对实际提交；交接文档后续提交不沿用旧 CI 状态。全局链接的 `issuemd` 已从合入后的干净 `main` 重建，旧构建保留在 `.superpowers/sdd/2026-12-16-cli-recovery/dist-backup.QsZOrs1X/dist`。开发版 `0.2.0` 未发包。测试者台账仍只读，本轮哈希前后一致。
- **#385/#328：完成实验，生产仍部分。** [独审规格](../superpowers/specs/2026-12-16-catalog-evaluation-and-cli-recovery-design.md) · [可复现测量与边界](../superpowers/specs/2026-12-16-catalog-evaluation-results.md) · [计划](../superpowers/plans/2026-12-16-closed-catalog-evaluation.md)。`node scripts/closed-catalog-bench.mjs .dist-test --rounds 6` 比较平面、二叉 Patricia 与 16 路紧凑页，保留实际历史前缀并逐条验物理发布字节。512 条复核的可达控制量 434,647 → 44,970 B，累计伴档 1,444,650 → 1,130,758 B，准备＋发布 71.4 → 53.4 ms；另带约 8 MiB 无关载荷 106.8 → 89.5 ms。本机合成归档发布器测量，不含 CLI 全链或持久布局验收；紧凑页历史不可达字节更多、单行超过当前 256 B，作为后续候选，不定持久格式。独审后结构回放验证了实际拼装的 64 个属主及 512 个原始精确帧身份。
- **#385 外部门禁。** 冻结上一版 CLI 的直接 `reopen` rc=0 但没有恢复封存正文，`close --note` rc=0 但复用了已归档的 `1.1`，新版均报 W278。旧 `priority` 甚至可改完再通过新版 strict；标题改名和状态声明变化也不足以挡完入口。保持生产写拒绝与迁移未注册。续做需三份原台账的精确、同时配套的伴档，以及能自动约束源台账、伴档、导出路径与父目录替换的实际部署写入端。先用旧二进制复核这些物理权限，再做完整读写、发布、源 CAS、中断重试。PATH 或版本钉住单独不足；新版普通写端和目录读视图保持前一轮状态。
- **#366：实现与独审完成，可供复测。** [计划](../superpowers/plans/2026-12-16-cli-recovery.md) · [逐例黄金审计](../superpowers/specs/2026-12-16-cli-recovery-golden-migration.json)。命令表只给唯一近似选项；`--open`、`--fields id,title` 给现有可执行出口；`find` 已有搜索词时不再替换它，缺搜索词时保留可用的 `--`/stdin 出口。独审后补上原始 `--` 与列表过滤规范化、已知但不适用的缺值选项、拒绝多行可复制模式三处 RED→GREEN。定向 55/55；Node 20.19.5、24.22.3 的打包 CLI 9/9；类型检查通过。未增加 flag，未修改诊断信封形状或持久文件行为。
- **默认黄金已安装。** 用户对本轮候选明确批准后，逐字核对原件和备份再安装。两个 `find ... --bogus` 用例、四个平台策略差分，仅 stderr／JSON `error` 改文案。保留全部 11,326 条记录、退役和夹具，安装后的默认 `npm run golden` 10,957/10,957。审计及原备份保留在 `.superpowers/sdd/2026-12-16-cli-recovery/`。Windows 写入策略模拟定向 38 通过 / 1 跳过 / 0 失败；原生 Windows CI 须按当前 `main` SHA 现查。
- **本机回归记录。** 冻结基线全量一度失败在 `tests/write/replayable-input.test.ts:56` 的 `/dev/fd` symlink + `..` 用例（预期 0、实际 2）；单文件重跑 4/4，审阅后的定向合跑也通过。合入后复跑 `npm run typecheck`、`TZ=UTC ISSUEMD_REQUIRE_BASE=1 npm test`（**3,510 通过 / 3 跳过 / 0 失败**）与默认 `npm run golden`（**10,957/10,957**），均通过；隔离候选的四类四档增长门禁通过，17,600 项本机中位数 `check` / `list` / `close-dry` / `body-all-open` 分别为 1,042 / 747 / 2,159 / 828 ms。
- **分诊。** #308 继续保持有界 `r3`，关单裸快照切换/判据替换 rc=4 零写已现测；无新的真实冲突证据不做通用 v4。#385 保持部分，#328 随它；#366 可交测试者复测，台账状态由测试者更新。#377、#285 其余关系、#27/#273/#319/#320/#349 维持暂缓。测试者自行更新状态。

## 共享复核与闭项目录只读候选（2026-12-15，历史）

- **接手先查当前状态。** `git status -sb`、`git log --oneline -10`、`git ls-remote --heads origin main`，并按实际 `main` 的 SHA 查询同提交 Linux / 原生 Windows CI。此前开发分支已快进合入 `main`。开发版 `0.2.0`，未发版。测试者台账只读；三份真实伴档仍未随本机副本提供。
- **黄金恢复已单独提交。** 经本轮用户明确确认，逐字核对备份后安装原审计候选。迁移 173 例、346 平台差分；原退出码与持久文件不变。以同提交干净构建回放默认语料，10,957 例通过。原备份仍在上一轮 `.superpowers/sdd/2026-12-15-cli-input-and-help-contract/`。先前远端原生 Windows 已过，Linux 唯一失败步骤是默认黄金回放；用 `gh` 现查各 SHA。
- **#308 有界交付。** [独审设计](../superpowers/specs/2026-12-15-shared-reviewed-round-insertion.md) · [计划](../superpowers/plans/2026-12-15-shared-reviewed-round-insertion.md)。显式独立 `narrow --note/--note-file` 复核共享尾追加的受审插入证明；判据前的双侧字节、换行和实际生成序号同时核对。两种应用顺序、最后 CAS 竞争、CRLF/BOM、同轮、非法章号、超限及改输入覆盖。跨行代码段中的判据入口拒绝。同一原令牌冲突不重签、不掉回整账；正常无资格的预演仍可给 r1。局部证明保留其他既有保守拒绝，不做通用 v4。
- **#385 不启用持久写端。** [验真和发布门禁](../superpowers/specs/2026-12-15-closed-issue-archive-catalog-design.md) · [实施计划](../superpowers/plans/2026-12-15-closed-issue-archive-catalog.md)。已推进单描述符目录归属、`check`/`show`/`find`/带正文 JSON `list` 和 v2 导出独立证据、复开残余根的纯准备。二次独审后补了全局见证失败不能假报完整、`find` 不发布未获证的目录域结果、混合旧行继承、W279/W289 守恒、判据整格验真、`archive --adopt` 入口拒绝和复开只移交可成为活指针的证据。源命令正常读视图可退回传统格式；大台账已有 W201 建议路径可能额外探测伴档，不宣称所有命令总共只读一次。普通迁移、归档发布与 CLI 复开/导出目录所有权删除仍未开放。冻结旧 CLI 在同权限、同路径试验中对含目录标识的台账执行 `priority` 返回 0 并改写源，`adopt --dry-run` 也不会拒绝。当前开发构建的集中拒绝只保护当前构建。未证明旧写者能被强制隔离，不能注册迁移命令；需要证据齐备后再定耐久布局、磁盘发布成本和外部恢复承诺。
- **最终验证。** `npm run typecheck`、`TZ=UTC ISSUEMD_REQUIRE_BASE=1 npm test` 均通过，3,490 通过 / 3 跳过 / 0 失败；默认 `npm run golden` 10,957 例 / 0 差分。Windows 策略定向 45 通过 / 9 跳过，不是原生 Windows CI。本机 macOS / Node 24 相对上一轮干净构建的四项四档增长门禁均通过；17,600 项中位数依次为 `check` 866 ms、`list` 735 ms、`close-dry` 2,039 ms、`body-all-open` 822 ms。另用冻结上一轮构建签发的两份 `body --append` r3 令牌在本轮候选按序应用，获实际章号 1、2。
- **目录只读性能证据。** 同一闭项 1 / 64 / 512 条复核，旧格式与目录交替、预热后每组 6 次。本机 512 条时主台账 41,087→2,466 B，伴档 211,101→654,957 B；`check --strict --json` 110→127 ms，`show --json` 101→113 ms。小样本 1 条时主账 2,355→2,466 B。保留短根契约，持久布局先对照紧凑目录页，不能把此试验当作迁移、大伴档写入或真实账本验收。复现脚本留在本机 `.superpowers/sdd/catalog-read-compare-20261215.mjs`（用最终 `.dist-test`）。
- **集成与分诊。** 用户随后明确授权先合入和推送已验证候选。功能提交已快进合入 `main` 并推送；重建了全局链接 `dist`，并保留旧构建供本机回退。合入后本机冻结全量 3,490 通过 / 3 跳过、默认黄金 10,957/10,957。[功能推送的 CI](https://github.com/blrbiran/issuemd/actions/runs/49571067042) 的 Linux 与原生 Windows 均通过；后续交接文档提交按实际 SHA 现查。#385 的写端门槛没有放宽，推送许可不代表启用迁移。先用当前冻结构建确认旧写者隔离和读取策略，再在隔离副本验证含真实伴档的迁移、复开、导出、最终源 CAS、发布崩溃重试；没有可靠证据前不要启用持久写。#328 重复载荷并入 #385。#377、#285 的其余关系、#27/#273/#319/#320/#349/#366 不自动扩大。测试者台账前后字节一致，由测试者复测后自行更新。

## 写入输入、显式依赖与闭项归档目录基础（2026-12-15，历史）

- **接手先查。** `git status -sb`、`git log --oneline -10`、`git ls-remote --heads origin main`，及 `gh run list --workflow ci.yml --commit "$(git rev-parse main)"`。上轮用户手动推送已核对：本地/远端 main 对齐，同提交 Linux 和原生 Windows CI 通过。当前轮在 `session/cli-archive-relations-20261215`，未合入或推送；全局 CLI 仍指向上一轮。开发版 `0.2.0` 未发版。测试者台账只读，缺伴随档不推断原始数据丢失。
- **CLI 候选。** [独审规范](../superpowers/specs/2026-12-15-cli-input-and-help-contract-design.md) · [计划](../superpowers/plans/2026-12-15-cli-input-and-help-contract.md)。#380 双 stdin 在消费前拒绝、显式空复核拒绝、组合输入保留原子性。#384 粘贴一个明确列表前缀按纯条目落盘，旧效果令牌重新预演。#376/#378 保留作者复核头、同族副本；合法复制的尾戳重新分配，历史不完整则拒绝。#381/#382 用法三处一致，stderr `next:` 与 JSON `nextCommand` 等价。#383 显式选空号走 `sync --skipped --ids LIST` 与 S-I，不能用 W282 推断历史。补强嵌套帧、回取占用及最终替换的伴档复验。
- **依赖视图候选（#379/#285）。** [独审设计](../superpowers/specs/2026-12-15-explicit-dependency-edges-design.md) · [计划](../superpowers/plans/2026-12-15-explicit-dependency-edges.md)。`relate FILE FROM --depends-on TO [--remove]` 写前言唯一结构化边；只从显式关系取边，E135 校验可见性、精确端点及循环。`list FILE --all --json --relations` 给同快照图，可不展开范围；`scripts/dependency-graph.mjs` 读 JSON 产 DOT，Graphviz 外置。本机无 `dot`，不把 DOT 测试当成 SVG 已验收。旧目录元数据不参与该图。
- **#385 仍部分。** [独审设计](../superpowers/specs/2026-12-15-closed-issue-archive-catalog-design.md) · [计划](../superpowers/plans/2026-12-15-closed-issue-archive-catalog.md)。内部短根见证、Patricia 节点路径复制、物理唯一/内容摘要/精确属主、真实正文位置和传递 evidence 认领有隔离夹具。合成 256/1,024/4,096 条追加的单次最大新节点 9/11/13，载荷上界实测 1,896/2,327/2,757 B（`ISSUEMD_TEST_CATALOG_GROWTH=1 bun test tests/archive/closed-issue-catalog.test.ts`）；不等于实际磁盘发布成本。**没有新格式生产写入、迁移动词或完整 read/close/reopen/expunge 接线。** 续做该计划、验证旧写者隔离和已安装伴档后源 CAS；缺真实三份伴档只用合成证明，不能宣布交付。
- **黄金安装待本人确认。** [逐例审计](../superpowers/specs/2026-12-15-cli-relations-golden-migration.json)：173 例 / 346 平台差分，326 例次为精确诊断或用法变化、20 例次仅帮助，退出码和各个持久文件 SHA 不变。当前 `golden/corpus.json.gz` 保留原文件；自动审批拦下覆盖。原备份、核验脚本及 `golden-audited-candidate.json.gz` 在 `.superpowers/sdd/2026-12-15-cli-input-and-help-contract/`，随本机工作区保留。用 `node scripts/golden.mjs verify .dist-test --corpus .superpowers/sdd/2026-12-15-cli-input-and-help-contract/golden-audited-candidate.json.gz` 跑独立候选。拿到覆盖批准后，先 `cmp` 确认受保护路径仍与备份一致，再安装候选，跑默认 `npm run golden`。不得把独立候选绿当作默认门禁绿。
- **验证与集成。** 本轮本机 `npm run typecheck` 通过；`TZ=UTC ISSUEMD_REQUIRE_BASE=1 npm test` 3,423 通过 / 3 跳过 / 0 失败；独立审计候选黄金 10,957/10,957；Windows 只读策略模拟定向 37 过 / 2 跳过 / 0 失败，非原生 Windows。macOS / Node 24 四类增长门禁全过，17,600 项本机中位数依次为 `check` 864 ms、`list` 716 ms、`close-dry` 1,979 ms、`body-all-open` 843 ms；另用上一轮 `dist` 作基线，四类四档均通过同一增长/回退门禁（不外推到原生 Windows 或 #385 持久写入）。本轮无新的远端 CI。代码保存在开发分支；先补完 #385 的公开生命周期并跑过默认黄金门禁，再按用户确认快进 main、重建全局链接版，核对本轮是否另有推送授权，并查发布提交的两平台 CI。有条件推送授权不跨会话，当前未触发。
- **范围。** #308 保留有界 r3，#377 暂缓；#27/#273/#319/#320/#328/#349/#366 无优先新证据，不自动扩大。#353/#359 等上轮交付已在台账标已修；真实 Orca 13 小节仍需删前台账与精确匹配伴档。最终由测试者复测并更新，开发者不写其台账。

## 自包含导出与可逆小节退休（2026-12-15，历史）

- **接手入口。** 用 `git status -sb`、`git ls-remote --heads origin main`、`git rev-list --left-right --count origin/main...main` 确认本地与远端，再用 `gh run list --workflow ci.yml --commit "$(git rev-parse main)"` 查同一提交的 Linux `test` 和原生 Windows `windows`。开发版本仍为 `0.2.0`，npm 发布另定。本轮的有条件推送授权不跨会话。冻结运行器、历史工作树和测试者台账仍保留。
- **集成状态。** 已快进合入本地 `main` 并重建全局链接版 `dist`，保留原构建备份。合入后重新执行类型检查、强制冻结全量和黄金回放，均通过。推送 `git push origin main` 被自动审批拦住，要求用户直接确认远端这次写入；远端保持在本轮基线，本轮远端 CI 尚未启动。下一步由用户手动推送，或在新消息明确授权后现查工作树与远端并推送，再查该提交 CI。此状态按上面的 Git 命令动态确认。
- **#353 可供复测。** `expunge --to` 默认生成分组 v2 导出，包含可证明归属的原始行、完整附件和传递依赖帧。计划基于单归档描述符的物理事实、保留号和证据排他性，见证绑定确切路径、文件身份和完整原字节。同一物理目标已有 v2 认领与新选中条目一起核对实际候选。先发布并验真目标，再提交源台账。`expunge FILE ID [ID…] --relocate --to PATH --dry-run` 从旧登记属主读出已验真的选中条目，支持复制/改名后的逐范围重定向，旧目标和未选路由原样保留。v1 继续兼容读与有证修复，W287 仍为 advisory，复制/改名后的 v2 恢复走重定向。先升级所有参与写入的 CLI，再使用 v2。参见[设计](../superpowers/specs/2026-12-15-expunge-v2-routes.md)与[黄金迁移](../superpowers/specs/2026-12-15-expunge-v2-golden-migration.json)。
- **#359 可供复测。** `section FILE "### TITLE" --retire --dry-run` 用一行受管 H3 保留原位，并将布局证明写进匹配伴随归档。`check --json.archive.retiredSections` 给原标题、当前行和精确证明身份；`read FILE "### TITLE" --archived` 在普通 H3 零匹配时可读取唯一已验真退休内容，重名时用 `read FILE --retired-section KEY SHA256`。`section FILE KEY SHA256 --restore-retired --dry-run` 逐字节恢复旧布局，只读伴档可用。修复循环覆盖末行 Markdown 例子、计数归档、传统 footer 语义、最终候选竞争认领、发布/源替换后的回执。保留旧孤帧的 `read --orphan-section` 明确出口。不会依据旧帧标题猜原位置。真实 Orca 的 13 个小节须拿**删前台账与精确配套归档**在隔离副本复测。参见[设计](../superpowers/specs/2026-12-15-reversible-section-retirement.md)与[帮助黄金迁移](../superpowers/specs/2026-12-15-section-retirement-golden-migration.json)。
- **算法与性能。** 严格退休位置、物理帧与旧诊断投影分开，共用读取和替换接点。普通命令没有退休签名时保持兼容快路径，普通优先级预演未打开归档。#353 在另一组本机合成负载中，归档约 48 MiB、内容都与选中行无关，预演三次中位数从 456 降到 324 ms，峰值 RSS 从 321.4 降到 149.7 MiB。macOS / Node 24，三档 512/1,024/2,048，预热后每组 5 次，中等量 2,048 小节普通 `check` 186.5→191.6 ms、优先级预演 186.0→196.6 ms，无严格归属投影。2,048 个退休小节 `check` 261.8 ms / 120.0 MiB，精确孤帧读 203.7 ms，原位恢复预演 350.6 ms / 155.1 MiB；均为每命令一次规划扫描。现有四项增长门禁全过，17,600 项的 `check` 874 ms、`list` 719 ms、`close-dry` 2,005 ms、`body-all-open` 807 ms。可跑 `node scripts/section-retirement-bench.mjs BASE CANDIDATE --rounds 5` 并单独跑标准增长门禁。本机合成结果不外推到原生 Windows 和真实 tester 台账。
- **验证证据。** 合入前本机 `npm run typecheck` 通过，强制冻结全量 **3,371 通过 / 3 跳过 / 0 失败**，黄金 **10,957/10,957**，归档生命周期 Windows 策略定向 **31 通过 / 37 跳过 / 0 失败**。#353 黄金迁移审查了 135 个用例、270 个平台差分。#359 旧格式诊断的 5 个历史差分已恢复，黄金迁移只改 3 个帮助用例的 6 个平台输出，无文件效果。原生 Windows 及 Linux 远端 CI 按当前 `main` 的实际提交现查。
- **测试者与后续。** #353/#359 请用新构建对完整副本复测；#347、#355、#358、#364、#369 先复验证据和回执后由测试者更新状态。#308 保持有界 `r3`，下一次正常并发误拒时保留原预演、两份输入与机器回执。#278 已标已修，缺伴随文件的 W278/W287 不证明原数据丢失。`--wrap`、按旧标题重挂、重编号、物理回收和通用 v4 暂缓。#27/#273/#319/#320/#328/#349/#366 无优先新增证据。测试者台账前后字节一致。

## 分组 v2 导出验真基础与小节退休计划（2026-12-15，历史）

- **接手先现查。** 这轮从干净且本地/远端一致的 `main` 建立 `session/verified-retirement-20261215`，此前相同提交的 Linux `test` 与原生 Windows `windows` 已过。接手按提交现查 `git status -sb`、`git ls-remote --heads origin main`、`git rev-list --left-right --count origin/main...main` 和 `gh run list --workflow ci.yml --commit "$(git rev-parse HEAD)"`。本轮授权的推送条件是全部工作完成，当前阶段没有触发。后续会话不能沿用临时授权。0.2.0 仍未发布。
- **#353 已写代码、未启用写侧。** [分组 v2 独审设计](../superpowers/specs/2026-12-15-expunge-v2-routes.md) · [实施计划](../superpowers/plans/2026-12-15-grouped-expunge-v2.md)。v2 可见记录和压缩的 proof-required 集有双向约束，整组丢失、旧格式降级、模糊属主和受保护的归属变化会报 `E134`。流式读侧共用源/目标身份、原始字节摘要、解析和工作上限；未完整验证报 `W291`，且 `find --include-expunged` 不释放未证明的命中。混合旧记录保留明确旧版状态；现有 `expunge` 仍写 v1，在带 v2 认领的台账上拒绝走旧写入口，历史 `repair-export` 也受该保护。当前读侧夹具并非新写侧已经交付的证据。
- **#353 续做。** 已有按精确 owner 的初步依赖图、逐帧原字节提取、分组路由改写和序列化候选逐 ID 联合验真。先将保留号、证据排他性和选帧证明接到同一归档描述符，消除当前规划中物化整份归档的入口；用真实传递依赖、物理重帧、特大无关载荷和丢失记录验证。然后把候选验证和旧目标的全部现有 v2 认领接进已有发布＋读回＋最终源 CAS；审阅实际黄金文件差分与增长门禁后，才启用默认 v2 写端。最后在完整端到端的合同上做有审阅的属主重定向。源归档帧保留，旧导出不补假证明。
- **#359 已完成独立设计评审和实施计划，尚未写生命周期实现。** [设计及审阅处置](../superpowers/specs/2026-12-15-reversible-section-retirement.md) · [计划](../superpowers/plans/2026-12-15-reversible-section-retirement.md)。先共享结构位置/认领事实，保持旧诊断投影；再证明同名 H3、相邻计数备份、接缝、CRLF/BOM、EOF 等往返及发布身份。原位可见的受管 H3 提供解析边界，归档证明保存字节布局。退休和恢复一起启用。报告中删过的 13 个 Orca 空壳只可用删前台账加匹配归档验收退休；只有标题提示的旧孤帧用现有精确只读出口。
- **其余反馈。** #308 维持有界 `r3`；没有新的实际冲突复现就不推广通用计划制品。#347/#355/#358/#364/#369 的已交付路径已用当前构建定向复核，由测试者复测更新。#278 已标已修；缺原始归档的现场不推断丢失。#27/#273/#319/#320/#328/#349/#366 无新优先证据。测试者台账字节前后一致，仍只读，历史工作树和冻结构建保留。
- **阶段验收与集成。** 最新 `npm run typecheck`、强制冻结全量 **3,300 通过 / 3 跳过 / 0 失败**、黄金 **10,957/10,957**，Windows 策略模拟定向 **148 通过 / 1 跳过 / 0 失败**。独审在最后复验了真实证据定义、物理别名终检和累计摘要预算。macOS / Node 24 对已链接的旧 `dist` 跑四项增长门禁全过；17,600 项中位数：`check` 874 ms、`list` 722 ms、`close-dry` 1,946 ms、`body-all-open` 804 ms。这是现有日常负载的增长门禁，不是新写侧或原生 Windows 的测量。已验证基础记录在开发分支，本地 `main` 和远端未改。生产 v2 写入、属主重定向、#359 可逆写侧未完整交付；勿把当前只读验真完成误报为已能生成和迁移 v2 导出。

## 导出发布保护、同条追加与归档读回（2026-12-15，历史）

- **接手先现查。** `git status -sb`、`git ls-remote --heads origin main`、`git rev-list --left-right --count origin/main...main`；用 `gh run list --workflow ci.yml --commit "$(git rev-parse main)"` 按实际提交查 Linux `test` 与原生 Windows `windows`，勿把上一轮 CI 当作当前证明。测试者台账和兄弟仓保持只读；应用测试只使用隔离夹具。本轮临时推送授权不跨轮。0.2.0 未发布。
- **#353 部分交付。** 数字批次和后缀复用导出发布保护：先确认目标及持久性，在源 CAS 前读回校验，最后快速重查目标目录和文件；目标消失、换 inode 或目录搬移会保留源记录。同步失败可能留下导出，告知先检查再预演。已有 v1 路由和 W287 advisory 不变；归属不匹配给专门恢复提示。**自包含导出、逐 ID v2 证明和可证归属重定向尚未实现**。续做 [设计](../superpowers/specs/2026-12-14-recoverable-expunge-design.md) 和 [计划](../superpowers/plans/2026-12-15-expunge-export-verification.md) 后半部分；不要把行数或发布读回当作历史内容验真，不回收源归档帧。
- **#347/#364/#369。** 一次性输入成功预演增加 `unreplayable`，区分同字节常规文件凭原令牌应用和重预演；重名拒绝增加 `conflict.kind`、标签和可证明的源文件行号（原回执文本和 exit 2 不变）；`new`/`rename` 在规范化前拒绝 CR/LF，单行规范化不变。测试者可从 JSON 直接选择恢复动作。
- **#355/#358。** 单条 `close --notes-to-archive --keep-latest 0` 只准可证明唯一、当前已关闭的项；批量复用 `compact --close-notes keep-latest=0`，报告并跳过开放和无法证明归属的项，使用完整 v2 快照；混合模式还绑定归档依赖。外移后可继续 `show`、追加及跨帧 `--supersedes`。证据预演 `pointers` 从已过门禁的候选给 `k`、实际 marker 行和帧身份；`k` 不承诺正文位置顺序，不重编号、不多遍自动搬移。
- **#308 部分交付。** r3 让同一开放项已审阅、顶格、空行隔开的显式独立轮次顺序落盘；只晚分配受管章号，JSON 应用回执有 `roundSeq`。同轮、歧义、手工不可生成的后缀、合并超限或基线字节变化则拒绝；有归档/旁系章号来源及其他走旧作用域。不做通用计划制品、同块合并或任意位置并发编辑。后续扩围以实证输入为准。
- **#359 部分交付。** `check --json` 的 section 孤帧附完整 SHA、标题提示和归档行；`issuemd read FILE --orphan-section KEY SHA256 [--json]` 按精确身份只读取回正文，拒绝真正的活指针认领和所选物理重复。围栏样例、冻结备份标题不会取得归属。**空壳退休与重挂未交付**；需要在归档追加和写保护中共用 claim，并证明 H3 与邻段字节可恢复。W279 仍为 strict 豁免。无物理删除或 `--wrap`。
- **验收证据。** 本机强制冻结全量 **3,219 通过 / 3 跳过 / 0 失败**，类型检查通过，黄金 **10,957/10,957**。逐例审计 [95 例 / 130 平台差分](../superpowers/specs/2026-12-15-dogfood-golden-migration.json)，无持久文件效果变化；两处退出码变化是零保留预演从拒绝变为成功。Windows 策略模拟定向 **115 过 / 20 跳过 / 0 失败**（不代表原生 Windows 本轮已过）。macOS / Node 24 对旧链接构建的四类增长门禁均通过；17,600 项中位数 `check` 854 ms、`list` 725 ms、`close-dry` 1,980 ms、`body-all-open` 777 ms。不外推到实际台账、并发或 Windows。
- **集成范围。** 只合入已验证交付；#353 v2 导出和 #359 写侧生命周期未完成，本轮未推送。续做时按现查结果决定推送，不沿用临时授权。
- **不扩大范围。** #27、#273、#319、#320、#328 无新的优先数据；不要重写历史编号、为测试退役设配额或自动猜归属。真实样本若缺伴随归档，等测试者带齐再复测。由测试者更新 issue 状态。
- **磁盘清理待确认，未删除。** 本机 `.superpowers/sdd/2026-12-15-dogfood-cli-compaction/cleanup-candidates.tsv` 列出 317 个旧基准临时目录（约 10.81 GiB，逐路径验证 Git 忽略且顶层内容符合生成名册）；移动/删除前重验路径与活动进程并取得具体批准。保留 `.superpowers/sdd/round73-base/build`（冻结门禁）、本轮记录、`dist`（全局链接）。`.dist-review-base` 同时有黄金审计材料；五个本机旧 worktree 有未提交文件或未合入提交，不当成缓存处理。

## 安全归档、退休依赖与双语判据（2026-12-14，历史）

- **接手先现查。** 在 `main` 上核对 `git status -sb`、`git ls-remote --heads origin main`、`git rev-list --left-right --count origin/main...main`；用 `gh run list --workflow ci.yml --commit "$(git rev-parse main)"` 按实际 HEAD 查 Linux `test` 和原生 Windows `windows`。开发版本为 `0.2.0`，未打发布标签，未发布 npm；当轮推送授权不跨轮。测试者台账和兄弟仓只读，验证写入用隔离夹具。
- **待用户：推送。** 本轮产出已快进合入本地 `main`；其类型检查、构建、冻结全量和黄金回放均通过。自动审批拒绝 `git push origin main`，要求用户在非粘贴消息中明确授权该远端写入。没有推送，也没有把旧远端 CI 当成当前提交的结果。授权后重新核对远端和工作树，再推送并查 CI。
- **#357 / #358：安全自动选择。** 写入章不赋予结构小节轮次身份；只有可辨识的复核头和明确续接参与自动搬移。单条/批量的 `--keep` 一致，保护实际可见标签，整批未命中拒绝；JSON `retainedLabels` 显示搬后仍在正文的原标签。混合章号已有历史指针时具名保留缺稳定见证的无章轮，避免因搬走比较证据而第二遍放宽；无额外归档读或用户循环。新旧令牌区分，明确块选择仍有出口。物理拆帧不破坏去重所依赖的完整 run，去重不能只搬逻辑轮的一部分。本轮不追指针重编号，不做全档迭代；真实 Orca 原归档未随本机样本提供。
- **#352 / #353 保护首段。** 永久退休的精确 ID 不再因最后一处引用消失被误判释放；后缀兄弟或仍靠引用保留的 ID 继续受保护。数字和后缀同样校验直接指针及备份正文内的证据；缺帧或目标尾部会隐藏附件，预演拒绝，零写。`check` 批量按目标核对已登记行，对缺行、owner 不符、有界扫描未完成作明确区别；不再把行数说成内容验真。既有导出附件仍可能依赖伴随归档：**自包含、逐 ID 摘要和可证明的 owner 重定向未交付**。继续按[经审设计](../superpowers/specs/2026-12-14-recoverable-expunge-design.md)处理，不物理回收源归档，不给旧导出补假证明。
- **#367 / #354 / #308 判据部分。** 英文 starter 生成英文正文骨架；中英文 canonical 共享读取、编辑、关单与复开，旧中文标签不迁移，两种拼写竞争拒绝隐式合并。`auto` 摘要只在有效条目记录、同源保留正文或明确列表能证明数量时报数；逐字不同的单元格不冒用旧归档帧。显式覆盖用与现值指纹绑定的 `criteria-items:v2`，先升级所有写端；来历不明的旧冲突保留两份，W285 阻止静默重关。整块 `criteria` / `narrow` 损失既有条目时需预演和完整令牌，裸快照拒绝，状态和复核备注不会部分写；追加、重排和真正 no-op 无额外确认。**同 issue 的独立尾追加自动合并仍未实现，不做通用 v4。**
- **#356：** `check` 文本把建议放在最终诊断摘要前（包含 stdin 和只报 `size` 的情况）；JSON 与退出码不变。脚本优先读取 `check --json`，不要把自由文本建议当成判定。
- **验收证据。** 全量强制冻结执行器 **3,173 通过 / 3 跳过 / 0 失败**；类型检查通过，黄金 **10,957/10,957**；Windows 本机策略定向 **24 过 / 32 跳过 / 0 失败**，原生 CI 以实际推送提交现查。第一阶段黄金 193 例 / 244 平台差分无持久文件变化；[后续黄金审计](../superpowers/specs/2026-12-14-criteria-and-summary-golden-migration.json) 209 例 / 339 平台差分，其中 108 个由成功变为受审拒绝的案例逐例确认零写入。原语料、夹具、退役库存均保留。
- **性能实测。** macOS / Node 24，对上一构建的四类增长基准全部通过；17,600 项中位数分别为 `check` 905 ms、`list` 742 ms、`close-dry` 2,094 ms、`body-all-open` 850 ms。合成宽正文（每组热身后交替 5 次，选中区间和载荷哈希相同）：2,000 结构标签预演 178→153 ms，RSS 101.3→100.4 MiB；8,000 标签 489→257 ms，RSS 131.0→131.2 MiB。仅证明这两类本机负载的速度变化，不外推到归档读写、真实测试者台账或 Windows。
- **测试者复测与续做。** 真实反馈台账保持只读（开始 13 开放、90 在闭表）；已标「已修」的 #352 要请测试者复核反例。#347 只需稳定机器恢复字段、#364 只需重名结构化拒绝，#355 尚可复用关闭项归档能力，#359 先做可恢复的指针空壳处理。#369 低优先级、#373 已有受审原子出口；#319、#27、#273、#320、#328、物理回收和通用计划制品本轮不做。缺原始归档才可判定的现场，等测试者给确切副本，不从缺件冒推。发 0.2.0 另定。

## 剩余工作分诊（2026-12-14，历史）

- **当前基线。** 接手先按文首命令现查本地与远端同步、工作树和 CI（本次 handoff 提交可能尚未推送），勿把本文的提交当作之后运行结果的证明。开发版本仍为 `0.2.0`（未打标签、未发布 npm），全局链接版已从当前源码重建。#347–#350 的实现验证：类型检查、强制冻结基线全量 **3,138 过 / 3 跳过 / 0 失败**（262 文件）、黄金 **10,957/10,957**、Windows 只读策略定向 **20 过 / 3 跳过 / 0 失败**；实现提交的 Linux 与原生 Windows CI 已通过，随后只有文档和参考命令更新，其 CI 以当前提交现查。
- **已交付，等测试者更新。** 只读重列反馈台账：仍开放 11 条（#27、#273、#278、#308、#319、#320、#328、#347–#350）。可用 `issuemd list ../issuemd_dogfooding/issue-20261124.md` 查看，台账保持只读。#347–#350 不重做，测试者在自己的台账和环境复测后更新状态。本轮推送授权不跨轮。
- **已补参考命令。** `skills/issuemd/references/reading.md` 的状态筛选和 `writing.md` 的写入示例已与英文 starter 一致，多词状态按 shell 语法加引号；旧台账仍用自己的词表，迁移说明不变。已用临时副本重放英中筛选、英文 `narrow`、批量 `status`、受审 `close` 和 `reopen`，文档与英文 starter 定向测试 19/19 通过。改动已提交并同步到远端。
- **#319：只在有证据时退役。** 建议先做一次限时、只读筛选。按被覆盖的契约和运行成本挑少量候选；只有逐例语料重放、具名变异和测试库存均证明无损，且有可测的时间或维护收益，才退役。在同一孤立基准环境比较。不要把候选数、删减比例或自动删除设为目标。
- **#278 / #308：先等输入，不猜。** #278 要原台账与完整伴随归档才能对比原例中 `check.compaction.bytes` 与预演的实际选择。#308 目前相邻 `r2` 夹具通过；再失败时收原始预演回执和两份输入，先查具体冲突域，不做通用计划制品或块级合并。
- **不建议投入。** #27 裸短十六进制无法从形状区分提交缩写与线程号；#273 把具体新问题拆条，纯尾部空行不扩大 W284；#320 优先用 `#646 的 e 切片`，有机器消费者再建关系模型；#328 现有外移能减量，未证明安全等价的内联判据记录不能删。
- **发布另定。** 如决定推进 `0.2.0`，先按现有 release 门禁做离线打包、消费者与升级验证，并确认发布说明；打标签、发布 npm、远端变更另行授权。不决定发版时不建平行发布流程。
- **接续建议技能。** 调用 `issuemd` 读取测试者台账（只读，写入验证用隔离夹具）；推进 #319 前先用 `superpowers:brainstorming` 明确小批量试点的收益门槛，再调用 `superpowers:writing-plans`、`superpowers:test-driven-development` 和 `superpowers:verification-before-completion`。改动前查看相关设计/计划和现有门禁，不沿用历史轮的临时授权。

## 一次性输入、开放项复核与判据修复（2026-12-14，已交付）

- **接手。** 用 `git status -sb`、`git ls-remote --heads origin main` 和 `gh run list --workflow ci.yml --commit "$(git rev-parse main)"` 现查基线及 Linux `test`、原生 Windows `windows`。本轮临时推送授权不跨轮。开发版仍是 `0.2.0`，未打标签或发布 npm。测试者台账和兄弟仓保持只读。
- **#347。** 直接文件参数能读取进程替换、描述符和 FIFO，但这类一次性路径在有改动的预演中不再生成 `next:` / `nextCommand`。保留预演、完整令牌和同字节替换说明；普通文件与显式 stdin 不变。单条 `close` 若同时给出计划令牌和 S-I，换输入路径用 S-I；不放松 manifest 或计划对路径的绑定，也不在磁盘暂存输入。读不到文件是 I/O 错误，与读到不同字节的 exit 4 区分。
- **#350。** 开放项可 `narrow FILE ID --note TEXT --dry-run`（或 `--note-file PATH|-`）只记一轮复核。状态、判据和既有正文不变；连续复核各自有日期、标签和序号。受审应用沿用预演日期；单条、批量 `close --note` 的开放项提示都指向该入口。保留原有带判据的 `narrow` 和闭项 `close --note`。
- **#349。** W264 为可判断的散文候选提示受审 `body --relabel`。只在正文归属、当前判据及续项仍可证明时放行；保留列表、历史及指针保护。批量 `--merge-nearby --json` 有跳过项时返回 `skipped`（ID、行号、原因），保留退出码和原有保全规则。
- **#348 与英文演示。** `npm test` 在构建前调用 Node 版 Bun 检查，沿用 Bun 和 `.dist-test`，不引入第二 runner。首轮原生 Windows 发现 `cmd.exe` 未找到命令也会返回 1；现仅在探查失败时用 `where.exe` 区分未安装与已找到但启动失败，并保留 `.cmd` 包装器。README、首页、实采 JSON/预演和词汇表统一到 `fixtures/example-issues.md` 的英文状态；旧中文台账和结构标题不迁移。
- **设计和兼容。** [独立审阅处置](../superpowers/specs/2026-12-14-review-loop-and-replayable-inputs-design.md) · [实施计划](../superpowers/plans/2026-12-14-reviewed-inputs-and-notes.md) · [黄金逐例差分](../superpowers/specs/2026-12-14-reviewed-notes-golden-migration.json)。106 个用例、212 个平台差分（含 48 个已退役平台差分），改动为提示、帮助和跳过回执，逐例验证退出码及持久文件字节无变化；无语料或退役登记删减。
- **验证。** 类型检查通过；强制冻结基线全量 **3,138 过 / 3 跳过 / 0 失败**（262 文件），黄金 **10,957/10,957**，Windows 只读策略定向 **20 过 / 3 跳过 / 0 失败**。另实测缺 Bun 时 `npm test` 在构建前失败、英文演示预演与严格检查通过、混合合并保留逐项跳过回执。Windows Bun 探查修订后本机定向 4/4、typecheck 通过。原生 Windows 和 Linux CI 以当前 `main` 动态查询，不用模拟结果代替。
- **后续。** 由测试者在其台账上复测 #347–#350 并更新状态。#278 等其带齐原台账和伴随归档；#308 相邻 `r2` 夹具仍通过，等原始回执与输入，不扩大写入协议。#319 单独评估变异与库存收益（上次只读扫描 26 个候选）；#27/#273/#320/#328 本轮不扩。#345/#346 已由测试者标为已修。

## 英文模板、构建来源与显式关单判据（2026-12-14，历史）

- **接手。** 用 `git status -sb`、`git ls-remote --heads origin main` 与 `gh run list --workflow ci.yml --commit "$(git rev-parse main)"` 查当前基线和 Linux `test`、原生 Windows `windows`。测试者台账与兄弟仓只读；当轮推送授权不跨轮。开发版本为 `0.2.0`，不打发布标签、不发布 npm。
- **英文模板。** 新 `TEMPLATE.md` 与 README 样例使用英文状态。`new` / `reopen` 默认 `Open`，`close` 默认 `Fixed`；保留 Markdown 结构标题。英文词表须以 `issuemd:statuses:begin english` 显式选用且完整验证；未声明和旧中文词表语义不变。同步指南和 adopt 保留声明。`Merged` 有同样的 W210、退休前置和判据外移保护。历史样本与冻结 oracle 不重写。[设计](../superpowers/specs/2026-12-14-english-statuses-and-build-provenance.md)
- **#346。** `--version` 追加构建时来源：完整 Git commit 和 `clean` / `dirty`，无可证来源或 `--from` 显示 `unknown`。运行 CLI 不调用 Git。已验证本地干净与脏构建、无 `.git` 的副本、预编译重打包和离线 npm 安装。`clean` 是采样到的 Git 状态，不是构建证明；比较链接版与源码请读实际 `--version`，无需打临时版本标签。
- **#345。** 明确的显式单行列表在关单或更正闭表行时写 v1 判据记录；共享拆分器保护引号、括号和代码内的分隔符，无法证实的语境不部分拆分。正文准确边界优先。批量修复跳过引用正文冲突或备份不可读的项；`sync --criteria-items --accept-flat ID` 用原 S-I 接受在表内的单条，复核目标及归档读集。`--replace-archived-criteria` 延续旧语义，避免破坏 #249 的同项重用。真实历史不自动迁移；普通单行输入、已有正文判据和归档格式保持。[设计](../superpowers/specs/2026-12-14-closed-criteria-input.md)
- **兼容证据。** [版本](../superpowers/specs/2026-12-14-build-provenance-golden-migration.json)只改 2 个版本输出；[英文词表](../superpowers/specs/2026-12-14-english-statuses-golden-migration.json)只改 10 个帮助输出；[#345](../superpowers/specs/2026-12-14-closed-criteria-golden-migration.json)逐例核对 35 个用例、64 平台差分（11 个既有退役用例）。52 个持久文件差分仅插入一份匹配判据格指纹的记录及其留白，不改归档字节和退出码；没有移除语料、夹具或退役登记。
- **本地验收。** TypeScript 检查通过；冻结基线强制开启全量 **3,120 过 / 3 跳过 / 0 失败**（258 文件）；黄金 **10,957/10,957**。Windows 归档只读策略定向 **15 过 / 1 跳过 / 0 失败**。README 样例的受审关闭和严格检查通过；短 skill 路径 8,103 B，未放宽预算。真实反馈台账快照前后一致，当前 9 开放、106 关闭。
- **反馈处置。** #308 相邻条目的两个 `r2` 预演在当前夹具可应用，报告中的拒绝仍要原始预演回执和两份输入。#278 等测试者带齐原台账和伴随归档；#27/#273/#320/#328 不扩大范围，#319 等有收益的独立变异与库存门禁。#344/#235/#246/#158 已由测试者标记已修，#158 只接新的真实 legacy 拒绝样本。

## 受审尾追加与反馈收口（2026-12-13，历史）

- **接手。** 以当前 `main` 为准：`git status -sb`、`git ls-remote --heads origin main`、`gh run list --workflow ci.yml --commit "$(git rev-parse main)"`。Linux `test` 和原生 Windows `windows` 分开确认。真实反馈台账、兄弟仓只读；本轮临时推送授权不跨轮，不发 npm。
- **#308。** 普通、已盖章、可证独立的单条尾追加发局部受审令牌。另一个 issue 先落盘时，原令牌仍可应用；从最终序列化字节证明恰一处插入、属主唯一及顶层边界，再用实际打开的整份字节做提交 CAS。目标状态、正文、轮次章或作用域漂移拒绝应用。引用、表格、围栏、HTML、缩进缝和新诊断等保留精确审查。无归档见证的源 CAS 竞争最多尝试三次；锁、输入和归档竞争不自动重试。旧精确令牌保持原口径。恢复所有绑定状态可让旧局部令牌重新可用；不存消耗记录。未扩展到同 issue 块级合并、批量追加或通用计划制品。[设计](../superpowers/specs/2026-12-13-reviewed-local-append-design.md) · [计划](../superpowers/plans/2026-12-13-reviewed-local-append.md)
- **评审与兼容。** 独立设计复审指出引用表、共享引用与归档见证的边界；终审指出缩进的下一条标题可被尾部列表吸收，已用 RED→GREEN 验证拒绝。黄金逐例对照 [21 个预演 / 42 平台差分](../superpowers/specs/2026-12-13-reviewed-local-append-golden-migration.json) 均仅令牌版本变化，另有两条 `close --help` 的单纯文案变化。保持旧退出码、文件效果、语料和退役登记，不退役测试。
- **CI 文档门禁与 #344。** 恢复 skill 的 advisory 集合、读→预演→原令牌→校验流程及 8 KiB 短路径预算。归档示例优先读 `selectedBytes`，不以复用拆帧的物理 payload 加总冒充源选择字节。`counts --help` 与 skill 都指向 `counts.byPriority`；默认文本及 Markdown 输出不变。
- **#235/#246/#158/#278。** `check` 不承诺识别完全外删且无痕的历史，`close --help` 与归档指南给版本历史恢复出口；不造独立基线、不回收原归档。新增测试证明可证边界的 markerless legacy 可 `prune --to-archive` 再逐字恢复正文。被拒 legacy 只接完整原例。#278 单章号正反例通过；真实 19 块仍待测试者带原台账和伴随归档复测。
- **本地验收。** 类型检查通过，冻结基线强制开启的全量 **3,106 过 / 3 跳过 / 0 失败**，黄金 **10,957/10,957**，Windows 策略模拟定向 **54 过 / 0 失败**。`dist` 重建，全局链接仍指向本仓的 0.2.0，`counts --help` 冒烟通过。远端两平台结果按当前提交查询。
- **性能。** macOS / Node 24，507,486 B 合成台账，预热后交替 7 组，旧、新最终台账字节一致。无竞争的预演加应用中位数 487→484 ms、均 6 次解析；预演后另一 issue 改优先级，旧版重新预演后应用 718 ms / 9 次解析 / 2 次审阅，新版 480 ms / 6 次解析 / 1 次审阅。该负载只验证局部追加，不外推给其他输入或 Windows。
- **本轮不扩。** #27 裸十六进制歧义、#273 尾部空行、#320 子引用模型、#328 假定的判据冗余暂不改。#319 需要单独的逐例变异与库存证明，不为退役数量改门槛。真实反馈台账只读：11 开放，0 个结构错误，本机 117 个阻断均为缺伴随归档的 W278。

## Agent 入口与正文并发设计接续（2026-12-13，历史）

- **接手。** 本轮从 `main` 建立工作分支 `session/issue-sweep-20261213`。验证、提交、合并及推送前，用 `git status -sb` 和 `git diff` 核对工作树。用 `git ls-remote --heads origin main` 及 `gh run list --workflow ci.yml --commit "$(git rev-parse main)"` 查当前基线和 Linux `test`、原生 Windows `windows`。推送授权只在当轮有效。真实反馈台账与兄弟仓只读。
- **#308。** 已核实普通受审追加的真实剩余问题：预演后只改另一个 issue 的状态，也会导致旧预演 exit 4、`ledger-changed`，拒绝后字节不变。[局部追加设计草稿](../superpowers/specs/2026-12-13-reviewed-local-append-design.md) 提议复用同一规划器和执行器，校验目标行、正文、确切插入与序列号，并以最新整文件字节作为提交时的 CAS。草稿待独立子代理审阅。先完成独审和修改，再写 plan、TDD 并核对黄金差分。本轮未改写入实现。
- **#278。** 当前二进制的单章号夹具里，第六十七轮可搬，`check` 和预演同为 66 B。第八十九轮保留，两个读数同为 0 B。回归补在 `tests/compact/keep-latest.test.ts`，以一个章号下仅凭可比轮次号的正反例校验。新增测试待执行。真实 19 块仍等测试者带原伴随归档复测。
- **Agent 文档与 #344。** README 前置按构建版本选择 skill 的入口。skill 前置 JSON 读取、预演、使用原命令应用、按 `reason` 恢复及写后校验。读取参考现在可直接查 `counts.byPriority`。`counts --help` 的提示仍待补。归档参考说明 `size.sections`、`size.archiveFile`、`selectedBytes` 及精简命令。
- **取舍。** #158 等有可证边界的 legacy 原例。#235/#246 使用现有受控外移与退休及可读归档读数。外部整段删除无法由当前文件证明，归档回收另需独立恢复契约。#27/#320/#328 暂缓。#273 的尾部空行不扩大 W284 范围。#319 扫描有 27 个候选，未作变异批准或退役。
- **验证与阻塞。** 上一阶段当前 `main` 的 Linux 和原生 Windows CI 已核对，另有 88 个定向测试通过。此次改动后的运行、独立子代理、Git 操作被自动审批服务 `group/smart[1m]` 超时阻断。草稿、文档与测试在工作树，尚未提交、合入或推送。终端恢复后先跑新增定向用例，再运行 typecheck、冻结基线全量、黄金校验及构建。

## 受审正文、精确退休和历史证据修复（2026-12-13，历史）

- **接手。** 用 `git status -sb`、`git ls-remote --heads origin main` 和 `gh run list --workflow ci.yml --commit "$(git rev-parse main)"` 现查本地、远端以及 Linux `test`、原生 Windows `windows` 两个作业。推送授权不跨轮；未发 npm。真实反馈台账与兄弟仓只读，历史导出和写故障用隔离夹具验证。
- **#308 / #343。** 普通 `body --body-file`（包括 `--append`、`--before`）有改动的预演发 `S-I-r1-DATE-HASH`，把日期与已过门禁的台账字节绑定。应用保留预演日期，若源归档历史导致章号或最终字节不同则 exit 4、零写。只对实际参与章号计算的归档做两阶段复核：昂贵校验先于台账最终哈希，归档身份紧贴替换再验。旧普通正文 S-I 要重做预演，裸快照不能代替；无令牌写和其他计划格式不变。追加预演给目标 ID 和插入位置，patch 的三行上下文仍可能包括邻条标题。尚未复现 #343 报告的大公共段误改写，不重写 diff 算法。通用 v4、序列化计划、块级并发、多文件结果见证仍不做。
- **#307。** `expunge` 可退休独占闭项后缀行。裸号和后缀兄弟按精确身份分开；数字号段、跳号和推断缺口仍是整数语义。后缀导出要有可验真的生成头、附件和同属主帧；发布后再核对依赖和目标，失败保留源行，重预演复用唯一同字节成果。普通整数退休保留原发布契约。`check --json.expunged[].ids` 混合记录中整数用 number，后缀用 string；首次用后缀退休前升级全部写端。#320 不从后缀推断父子关系，未声明引用仍有 W271。
- **#342。** `sync FILE --repair-export ID --dry-run` 核验已退休整数 ID 在旧生成导出的唯一归属、原正文指针、物理唯一归档帧、可见生成入链和完整证据边界。POSIX 应用先发布可核对的同字节附件并读回确认，最后替换台账前重验依赖。中断可用新预演复用已发布附件；归属不明、仍有引用、证明失效或持久性不明时保留主台账。Windows 只预演，不发应用令牌。用冻结旧 CLI 真生成的 W289 复测过：修复后消警、仅一个同属主的证据搜索命中、源伴随归档逐字未变。仍不做自包含新导出或伴随归档物理回收。
- **#341。** `## 状态口径` 的既有受控块是自定义词表来源，保留全部内置词与类别。`sync FILE --statuses --add 待复测 --class open --dry-run` 可受审添加；旧台账无需迁移。`list`、`counts`、状态敏感写入、`sync --guide` 和 `adopt` 共用解析结果，损坏声明不混入部分自定义词、不被 guide 覆盖。自定义词要启用在已有可验证声明块；不猜测缺块位置，也不自动转换真实台账的状态。升级全部写端后再用自定义词。
- **#328、#235、#246、#278。** 独审发现现有判据外移已经让条目记录随判据帧走。三份只读样本的 76 个内联判据记录没有一个和同 ID 的已识别判据指针同时出现。移除报告里 15 个内联记录的内存模拟会改变 5 个 ID 的判据条目、12 个 ID 的骨架重开字节，所以不删记录、不合并指针；保留 `--summary none`。不加新历史基线、不回收归档、不扩张任意外移目的地。#278 单章逻辑有夹具证据，19 块原例仍需测试者带齐原归档复测。测试者负责更新状态；不替测试者改台账。
- **README。** 按 GitHub 项目首页重排用途、安装、临时台账快速上手与文档入口。TypeScript 使用细节移到 [Library API](../library.md)。源构建的快速上手及 TypeScript 示例已验证，npm 版仍以对应发布 tag 为准。
- **性能。** macOS / Node 24，合成输入 5 轮交替，旧、新输出逐字相同。重叠整数历史检查中位数 1,132→228 ms；1,500 行数值导出预演 590→198 ms。5.19 MB 普通正文追加预演 2,849→2,838 ms，仅表明该负载未观察到明显回退。不将这些读数外推到归档修复或其他平台。
- **验收。** 类型检查通过；冻结基线强制开启的全量 **3,081 过 / 3 跳过 / 0 失败**（255 套件）；黄金 **10,957/10,957**，新增 196 个保真用例，119 个既有用例的有意差分已逐例核对，既有输入、夹具、保真标记和退役登记保留。模拟 Windows 定向 **115 过 / 22 跳过 / 0 失败**；四档增长门禁全绿。真实反馈台账只读核对，`--strict` 0 errors、113 条阻断皆为本机缺伴随归档的 W278。远端 CI 按当前 `main` 动态查询。
- **复核入口。** [受审正文](../superpowers/specs/2026-12-13-reviewed-write-effects-design.md) · [精确退休](../superpowers/specs/2026-12-13-exact-id-retirement-design.md) · [历史修复](../superpowers/specs/2026-12-13-export-evidence-repair-design.md) · [状态词表](../superpowers/specs/2026-12-13-ledger-status-vocabulary-design.md) · [判据储存调查](../superpowers/specs/2026-12-13-closed-criteria-source-design.md)。各存储与写路径先独立设计审阅再规划实现；合并审阅发现的发布后漂移和混合导出缩进均有 RED→GREEN 用例。

## 受审输入、判据条目和导出读侧验真（2026-12-13，历史）

- **接手。** 用 `git status -sb`、`git ls-remote --heads origin main` 和 `gh run list --workflow ci.yml --commit "$(git rev-parse main)"` 现查本地、远端和两平台。开发构建 0.2.0 已重建，未发 npm。推送授权不跨轮。真实台账与兄弟仓只读；用隔离夹具验证写入与故障。根目录未跟踪的 `n.md` 是本会话早期误写的合成素材，没有纳入任何提交。
- **#308 / #253。** 带文件、stdin 或逐条批量备注的条件写在读输入前拒绝裸 `S`（exit 4，`plan-changed`），使用预演的完整 S-I；保持无令牌直接写、合法 `--if-plan`、全令牌输入漂移诊断和无外部输入的内容 CAS。普通 `body` 不再忽略不适用的 `--if-plan`，usage 列预演和应用。`prune` 两种模式、重命名和闭项判据更正的预演报告使用拟议语义，应用保留原措辞。通用 v4、序列化计划及日期或归档历史导致的生成结果见证未做。
- **#327 / W201。** 开放项判据可 `--add-item TEXT`、`--set-item N --item-text TEXT`、`--remove-item N`，预演后用 S-I 应用。编号为 `criteriaItems` 一基位置，不改邻条或重编号；跨界、重复参数、EOF 空行无法保全时拒绝。文本与 `criteriaItemChange` 给精确变更。W201 沿用门禁后的净字节/行数，只有改善至少一个超限量且另一维未恶化才推荐外移；仍超限时列余量及裁剪出口，不增加候选解析次数或改变显式外移动作。
- **#340 / #342 / #235 / #246。** 读侧正视导出的 `1-1` 单号行，逐字保留；重复或重叠归属不声称计数或检索完整。用冻结旧构建生成的真实路径夹具复现 W289：可沿唯一导出记录、导出中的原正文指针、匹配的同主归档帧，找到同主生成入链。尚未启用自包含导出和历史修复写入。下一步应先让候选导出按逐 ID 完整哈希与边界验真，再补发布后的读回/持久性和最后替换前的依赖复核；旧导出搜索不能当作归属写证。伴随归档继续只追加，暂不物理回收或另建历史基线。
- **验收。** 累计独立设计及代码审阅，复审发现的末项空行、Unicode 分隔、重复旗标、参数优先级及导出冲突均有 RED→GREEN 用例。最终 TypeScript 通过，全量 **2,985 过 / 2 跳过 / 0 失败**（253 套件，冻结执行器基线强制开启），黄金 **10,761/10,761**，Windows 策略定向 **87 过 / 10 跳过 / 0 失败**。快进后重建全局链接的 0.2.0 并做受审写冒烟。真实反馈台账字节未变，`check --strict` 0 错误，116 条阻断均为 W278；#278 真实原例等测试者带齐归档复测。远端 CI 以当前 `main` 现查。
- **证据。** [设计与审阅处置](../superpowers/specs/2026-12-12-reviewed-writes-and-archive-lifecycle.md) · [实施计划](../superpowers/plans/2026-12-12-reviewed-writes-and-archive-lifecycle.md) · [黄金逐例差分](../superpowers/specs/2026-12-13-reviewed-writes-golden-migration.json)。89 个 case / 166 个平台差分（15 个已退役 case），每个先重放旧预期再重复新结果；六个退出码或文件效果变更均为受审输入拒绝，拒绝时不写。未退役测试。

## 相邻归档指针、导出检索与批量关闭（2026-12-12，历史）

- **接手。** 以当前 `main` 为准，用 `git ls-remote --heads origin main` 和 `gh run list --workflow ci.yml --commit "$(git rev-parse main)"` 核对远端与两平台。推送授权仅限本轮。开发构建仍为 0.2.0，发版另定。真实测试台账只读，写入及故障演练用隔离夹具。
- **#322。** 正文及小节外移在同 kind/key、已有工具生成的标签、间隔恰为一个空逻辑行时复用原位标签并续加 marker。不同位置和含空白字符的间隔保留独立指针。新读者兼容旧两行指针。含堆叠指针的台账需用支持它的版本写入。发布证明恢复的是本次写入前的指针与正文，用户恢复再逐帧展开。旧 `body`、`section --to-archive` 预演须重做，含指针续加的 compact 计划绑定被改写的指针前缀。参见[设计与独审处置](../superpowers/specs/2026-12-12-pointer-blocks-design.md)和[实施计划](../superpowers/plans/2026-12-12-adjacent-archive-pointers.md)。
- **#340、#330。** `find FILE PATTERN --include-expunged` 逐行检索归属可核对的外部导出，逐目标报告 `searched`、`missing`、`skipped` 或 `not-searched`。默认不读导出内容。`--to` 仍相对 cwd、导出记录仍相对台账 realpath。两套路径解释指向不同位置时，预演给实际落点，`check` 报 advisory W287。历史 W289 孤儿恢复单独验证归属后设计。
- **#261、#258。** 批量 `close` 的 `--notes-manifest PATH` 和 `--notes-dir DIR` 各自输入逐条复核记录，遗漏 note 允许，受审令牌绑定输入，锁内复查。复制后可用 `archive FILE --adopt SOURCE --dry-run` 核对后创建新伴随归档，源载荷保持逐字节，既有目标拒绝。两项保持现行 Windows 文件访问策略。
- **#253、#257、#328。** 补齐预演回执的定向契约测试。单条 `body --drop-criteria` 清空判据时保留空标题。新执行 `close --criteria-to-archive --summary none` 的行只留 `（全文已外移）`，缺归档仍可检测。已外移行的存储迁移未纳入。
- **验收。** 快进 `main` 后，本机 typecheck 通过，全量 **2,955 过 / 2 跳过 / 0 失败**（252 套件，冻结执行器基线强制开启），黄金 **10,761/10,761**，Windows 策略模拟定向 **48 过 / 36 跳过 / 0 失败**。`dist` 已 rebuild，全局链接 0.2.0 冒烟通过，未发 npm。真实反馈台账 `check --strict` 有 0 错误，110 条阻断均为本机缺归档的 W278，台账 SHA-256 不变。
- **黄金证据。** [逐例迁移](../superpowers/specs/2026-12-12-archive-workflows-golden-migration.json)覆盖 262 个 ID / 399 个平台差分（67 个已退役用例）。每个差分先重放旧构建再重复新结果。100 个文件效果差分逐字核对，仅空判据标题插入，退出码、未涉及语料和夹具均未变。不新增退役。
- **后续。** 等测试者在原归档齐全时复测 #278。#158 使用现有 `prune`/受管外移，边界不明的 legacy 不升级。不引入 #235/#246 的独立历史基线，也不扩张 #308、#307/#320 或 #341。issuemd README 已同步导出检索，Orca、cafe、ccmem、syncskill 的审查只读，编辑这些工作区需单独明确范围。

## 逻辑轮、单条判据修复与操作指引（2026-12-12，历史）

- **接手入口。** 以 `main` 当前状态为准，查 `git rev-list --left-right --count origin/main...main` 和 `gh run list --workflow ci.yml --commit "$(git rev-parse main)"`，分别确认 Linux 与原生 Windows。本轮推送授权仅限本轮。开发构建仍为 `0.2.0`，npm 发版另定。测试者台账仅只读，本机缺测试者归档是已知边界。写入验收用隔离夹具。
- **#332。** 同一轮号、同一有效标签日期、在排名及正文都相邻的多次 append 按一个逻辑轮保留或搬移；不同日期、无明确日期或分隔内容不合组。同日同轮有分隔且会被选择切开时，单条拒绝、批量跳过该 ID。`check`、W201、正文外移和 `compact` 复用选择，`items[].rounds` 和相关块的 `roundKey`、`group` 显示实际合组。清单替换回执检查最新逻辑轮的所有成员，原位定位与归档格式继续沿用。
- **令牌。** 单条和批量 `body --to-archive --keep-latest` 的旧 S-I，以及含 `--bodies` 的 compact 旧 v1/v2/v3 均须重预演。独审证明相同载荷的不同原位曾可能通过旧 v3 选择比较，故全部版本绑定策略。实测旧构建计划搬 3 块、新构建搬完整旧轮的 2 块，旧 v3 exit 4 且零写，新 v3 应用后能逐字恢复。`--block`、恢复和不含 `--bodies` 的 compact 路径继续兼容。
- **#239/#324。** 落盘后的唯一近邻列表别名可用 `sync FILE --criteria-labels --ids ID --dry-run` 只修指定项，再运行预演 `next:`。支持多个 ID、数值范围和带后缀的完整 ID。限定标签走 W261 给出的单条 `body --relabel` 预演。拒绝把隐藏的竞争标题合成一段判据，需先审阅正文。独审复现了自动提升限定标签的歧义，撤回试做，保留现行判据读取和关闭守卫。
- **#336/#337、#253/#262。** JSON 文档区分内容 `snapshot`、完整 S-I、`plan` 和 `nextCommand`，说明预演与已应用回执。关闭拒绝给真实状态选法，保留原本的退出码和备份行为。追加拒绝引向 `criteria` 动词。README 区分 npm 安装版和 `main`，补了可运行的起步流程。
- **复核材料。** [设计与独审处置](../superpowers/specs/2026-12-12-logical-rounds-and-criteria-entry-design.md) · [计划](../superpowers/plans/2026-12-12-logical-rounds-and-criteria-entry.md) · [黄金语料逐 ID 迁移](../superpowers/specs/2026-12-12-logical-rounds-golden-migration.json)。迁移 **350 个 ID / 621 个平台差分**，其中 **159** 为已退役用例；退出码和持久文件效果均未改变。本轮不退役测试。
- **验收。** 类型检查通过；含冻结基线的本地全量为 **2,925 过 / 1 跳过 / 0 失败**（251 套件，单独复跑使用本机 `--timeout 60000`；此前一次钩子超时，CI 门槛未调整）。黄金 **10,761/10,761**；Windows 策略模拟定向 **26 过 / 12 跳过 / 0 失败**。真实反馈台账哈希未变，`check` 0 错误，严格阻断均为本机缺归档的 W278。远端结果按当前 `main` 现查。
- **接下来。** #340 外移目标检索与历史 W289 孤儿修复分开设计。优先考虑显式搜索导出目标并分目标报告查找状态，历史孤儿先用夹具证明归属和可恢复。#322 保留原位定位桩。等测试者在归档齐全的环境复测 #278。其他仓库 README 范围需要明确仓库名。

## 受审替换、归档探测与机器回执（2026-12-12，历史）

- **接手先查 Git 与 CI。** 从 `main` 的当前提交查 `git rev-list --left-right --count origin/main...main` 与 `gh run list --workflow ci.yml --commit "$(git rev-parse main)"`；区分 Linux 与真实 Windows。推送授权仅覆盖当轮，未发布 npm。测试者台账只读，本机缺测试者归档属预期；写验证用隔离夹具。
- **#338 / #308。** `criteria`、`narrow`、单条正文整篇替换若用 `--if-unchanged` 做条件写，且实际有变更，裸内容快照 exit 4，完整 `S-I` 才绑定操作和输入；仍保留无令牌直接写、内容相同 no-op 与追加 CAS。正文、小节和关闭判据外移要求完整令牌，绑定归档见证并锁内重验；旧票重新预演。关闭复核记录外移也要求完整票，选择不因归档独立追加而失效，保留中断后的同帧复用。恢复、现行日期口径、通用 v4 与块级并发未改。
- **#335。** 显式空白 `--body-file` 在 `new`、单条替换和追加报 exit 2、原始输入字节数、零写；已审文件/标准输入被清空仍按输入漂移拒绝（exit 4）。省略 `--body-file` 仍生成骨架，`new --allow-empty-body` 为显式空正文出口。批量与 note-file 的既有规则不变。
- **#333 / #253。** JSON 读视图的 warning 加 `advisory`；`check` 两处诊断继续镜像一致，新增与调用参数无关的 `strict: {ok, failures}`，`failures` 只列阻断 warning，顶层 `ok` 仍表示本次调用。写入 JSON 的预演 `receipt` 改为待执行动作或无改动，真实写入文字保持。公开类型快照随 JSON 迁移。
- **诊断。** #334/#339 共享归档原因不再附 close 专用选项；只有可用的 close 分支提示保留或删除正文。EPERM 探测拒绝不等于文件只读，`compaction.probeDenied` 带 errno，写仍保守拒绝；整理后请在测试者原沙箱复测。#336 改用预演 `next:`，#337 不输出假冒可直接执行的 `--status S`，#312 给不冲突的轮次限定标签，#324 给无可重命名标签时的 `criteria` 出口。#330 保留 `--to` 相对 cwd、marker 相对台账 realpath 的规则，补帮助与预演。
- **#278 / #27。** 单章加可比旧轮在完整夹具上实测 `check` 与预演同为 60 B，不可比同为 0 B；不猜排序。复用既有帧拆 run 时用 `items[].selectedBytes` 对照 `check.compaction.bytes`，`runs[].bytes` 仍是实际物理帧字节。裸短十六进制歧义继续按启发式，thread id 用行内代码，不加猜测规则。
- **验收。** 两次独立审阅与后续终审，后者无 Critical/Important；本轮保留三项小边界：非法台账仍可先拒绝 `new`，`selectedBytes` 在有拆分的应用回执也给出，极小的归档竞态拒绝仍可能重复 `nothing written`。typecheck；冻结执行器与定向契约 **494 过**；Windows 策略模拟定向 **24 过 / 5 跳过**；本地 `main` 全量 **2,901 过 / 1 跳过 / 0 失败**（249 套件）。首跑两项失败均因旧回执变异定位，修复并复跑，未改门限。黄金 **10,761/10,761**；构建及 npm link 的 0.2.0 冒烟通过。
- **远端首跑。** Linux 完整工作流绿；真实 Windows 唯一失败是 `archive-publish` 的措辞断言：Windows 只读属性的 access 探测返回 EPERM，按新契约只说明「无法确认写权限」，不能归因为 POSIX 模式位。补齐原生 Windows 与 POSIX 的断言分支，保留 exit 2、零落盘保护和平台门槛；第二次结果按当前 `main` 现查。
- **兼容证据。** [设计与审阅裁定](../superpowers/specs/2026-12-12-dogfood-reviewed-contracts-design.md) · [计划](../superpowers/plans/2026-12-12-dogfood-reviewed-contracts.md) · [逐 ID 迁移](../superpowers/specs/2026-12-12-reviewed-contracts-golden-migration.json)。复核 3,069 个 ID、6,038 个平台差分（含 958 退役用例）；新拒绝没有文件变化，8,061 未涉及用例及所有夹具保持一致，不退役测试。
- **后续。** 优先考虑 #332 的逻辑轮次合组及旧令牌版本迁移；不能只改排序。#340 历史孤儿清理与外部目标检索拆开定契约。#322 保留原位定位桩；不追 #27 裸片段消噪、#261 逐条 note manifest、#307 后缀迁移或 #308 通用 v4 除非有新用例证据。#262 如再优先做，先对照 W268 的真阳性守卫。#341 等项目状态确需扩展再定。

## 证据随行外移、最新轮次回执与判据边界（2026-12-12，历史）

- **接手先查 Git 与 CI。** `git rev-list --left-right --count origin/main...main` 核对准备好的本地提交，`gh run list --workflow ci.yml --commit "$(git rev-parse main)"` 查当前提交；真实 Windows 与 Linux 分开看。推送只在本轮末获用户临时授权，不跨轮。真实反馈台账只读，本机缺测试者归档不处理；写验证用工具创建的隔离夹具。
- **#301：可证明才搬。** `move-evidence → close [--keep-body] → expunge` 对有唯一属主正文入链的工具生成块，将原锚点、标题、围栏与载荷随行带到 `## Attachments of #ID`。共用证据、异常边界、重复定义、无法验证的归档或依赖拒绝。检查台账及已验证归档载荷，也保守拒绝指向该锚点的历史提及；不推断复杂跨帧闭包。`expunge` 的完整令牌现在绑定归档状态，锁内重验；旧令牌须重新预演。目标先发布、一旦中断，同一目标可重新预演，仅复用同字节行和附件；缺半边、重复/冲突行、目标显式异主均拒绝。既有孤儿修复及外部导出检索未做。
- **#215：批量替换回执。** 预演和应用对最新复核轮中确认删去或清空的块都具名，JSON 加 `items[].blocks.removedNewest`；原 `replacedNewest` 保留。比较同一父轮次，避免用旧轮的同名附件抵作最新轮仍在。工具加的轮次章不是内容，不能代替 `allowRemove`。不要求 `check` 推断已消失的历史。
- **#124：只改当前判据投影。** 已有 W268 判定的独立尾部围栏保留在原文，但不进开放项的 `show` / `list --with-body` 当前判据或新 `close --keep-body` 提升的判据。普通关闭仍按原 W268 门禁，条目内示例及既有续列规则保留；旧闭项与写入防护继续使用原判据形状。新 kept-body 的记录与投影精确相符时，reopen 保留正文；仍可由原写闸识别围栏内容的丢失。若新旧条目不同却会形成同一个单元格，含糊的保留正文关单拒绝并提示显式判据。
- **CI 增长基准。** 上一 docs-only HEAD 的 Linux 禁用归档写步骤报 `list --with-body` 单号规模增长 3.20×（限 3×），真实 Windows 通过。Bun 1.3.14 Linux 容器单跑没有复现；新复测用每次一个干净 Bun 进程，在导入读模块后只量命令 CPU，原 3× 比例及 3 s 上限保留。另修复冻结执行器测试用假路径推导 flags、把临时输入写进仓库根目录；本轮生成的七个夹具已隔离保存，470 个冻结执行器用例通过，根目录不再生该批文件。
- **兼容证据与裁定。** [设计（独审边界）](../superpowers/specs/2026-12-12-dogfood-evidence-and-criteria-design.md) · [实施计划](../superpowers/plans/2026-12-12-dogfood-evidence-and-criteria.md) · [逐 ID 迁移](../superpowers/specs/2026-12-12-dogfood-golden-migration.json)。黄金差分 84 例 / 168 平台差分，其中 21 个是已退役用例；只有 5 个 kept close 的判据单元格和附录判据记录改字节，其他文件效果和退出码一致。不退役活测试。
- **本地验收与集成。** 类型检查通过；冻结执行器 470/470；禁用归档写的定向组合 67 过 / 6 跳过 / 0 失败。快进本地 `main` 后首跑只有 skill W268 说明单行超限一项失败，拆行后全量 **2,881 过 / 1 跳过 / 0 失败**（245 套件）；首跑增长组 3.20× 触发隔离复测，结果 1.76×，门槛不变。黄金 **10,761/10,761**，`npm run build` 和全局 `issuemd --version` 冒烟通过（0.2.0），未发布 npm。Git 推送与远端 CI 按本节首条现查。
- **接续。** #332 的逻辑轮次合组仍需与旧令牌迁移同做（不能允许旧令牌执行新选择）；#333 有实际机器消费者再上 additive 分类。#322 留原位恢复点。#308 本轮不扩展 v4、通用块级并发或新存储。#301 旧孤儿如需处理，先单独定恢复契约、只在隔离副本验证。

## 写入守卫、受审退休与批量追加（2026-12-12，历史）

- **接手先核对发布状态。** 此轮以 `main` 为合并目标，按本轮授权快进并推到 `origin/main`，构建 `dist`，不发 npm。用文首 Git 命令和 `gh run list --workflow ci.yml --commit "$(git rev-parse main)"` 现查对应提交；本文不写死 HEAD，也不把历史绿灯算给现在。临时推送授权不跨轮。真实测试者台账只读，本机缺测试者归档属预期。推送前发现七个误入未发布提交的临时夹具，隔离保留字节，重建的提交链不含夹具；本地留有原链，不推备份分支。
- **写入守卫。** 上一版 docs-only push 的真实 Windows CI 曾放行同大小、同修改时间的文件替换。原子替换前用不跟随末级链接的描述符流式核对原始字节 SHA-256；stat 只是快速拒绝。Windows 共享冲突在同一有限期限内重过守卫再试。锁内发布前复用已有源摘要；不承诺拦住绕过锁且恰在最终核对与 rename 之间的外部写者。
- **受审应用。** #326：`sync --expunged --ids 1-10,15` 可显式选择，重复 flags 会规范化为同一集合；未选中缺号仍报告。预演的 `S-I` 绑定实际归档的字节摘要或已确认缺失状态，局部身份用 bigint 见证，锁内重验；不可读、坏帧证据或异主归档不能用来推导退休。旧令牌须重预演，不加 known-gap 状态。#308 本轮仅补 `close` 条件应用：显式删正文或改写判据拒绝裸 `S`，覆盖批量和闭项判据更正；普通无令牌直接关单、备份工作流与既有 note plan 保留。v4 与通用块级并发未做。
- **正文。** #159 新增 `body FILE --append --from-manifest PATH`：每项仅 `id`/`file`，每个 id 须有独占开放正文；单条与批量复用局部规划，批量一次构建候选、一次写入，任一项违规整批不写。锁内复查输入字节与归档见证，采用预演日期盖章；替换令牌旧行为保留，实际 Windows 仍按安全 manifest 读取契约拒绝。#215 批量替换在预览与回执点名被改写的最新复核轮（同标签同行数、含随轮子块），不加新硬闸；同时防止有变化的批量正文链接定义改写保留正文的引用目标。
- **外移动作。** #329 大批量回执显示移走、原有及剩余物理行数；关闭表为空或有多 ID 导出时，`check` 对能完整识别的生成表报告真实行数，不能证明就不报数。小批量默认写回执不变，不加 `--bulk` / `--undo`。#330 普通相对 `--to` 仍从 cwd 出发，marker 相对台账 realpath；POSIX 逐段处理目录链接与 `..`，Windows 对目录别名后接 `..` 以明确路径为出口，不猜。若旧版目标已先落盘，用原实际目标的明确路径重新预演。
- **验收与证据。** [产品提交 CI](https://github.com/blrbiran/issuemd/actions/runs/48821090536) 的 Linux 和真实 Windows 均通过，真实 Windows 原同大小替换用例与新共享冲突用例实际通过。随后只同步旧令牌说明，不改构建代码；当前 HEAD 的 CI 仍要按文首现查。两份独立设计审阅与终审的处置见[设计 §10](../superpowers/specs/2026-12-11-write-safety-and-batch-append-design.md#10-独立审阅处置)；[逐 ID 黄金迁移](../superpowers/specs/2026-12-11-write-safety-golden-migration.json)含 40 例 / 80 平台差分，8 条为已退役用例。七条旧令牌从写入变为拒绝，候选零写；其余文件效果一致。typecheck；本地全量 **2,853 过 / 1 跳过 / 0 失败**；黄金 **10,761/10,761**；Win32 模拟定向 **76 过 / 2 跳过 / 0 失败**。一次默认超时全量仅纯度门禁超时，定向通过，最后全量用本机 `--timeout 60000`，CI 门禁不放宽。测试者台账不写，未退役活测试。
- **接续。** 下一项是 #301：只在能证明证据独占并验证依赖读集、目标先发布后的恢复时自动搬，保留当前拒绝保护；既有孤儿修复另做。若机器消费者有明确需求，再做 #333 additive strict 分类。#240 原口径无需重做，#332 同轮跨 append 的分组合并要连旧令牌迁移一起设计；#322 保留原位恢复点。其余低收益文案、新存储层、`--undo` 与后缀号模型不重启。

## 反馈契约迁移与证据保护（2026-12-11，历史）

- **工作区与授权。** 本批和 S3b 已按授权快进合入 `main` 并推送 `origin/main`，`dist` 已重建，未发版。更新本文前已核对本地和远端 `main` 同步、工作树干净；接手时以文首 Git 命令复查，不把本文或所链接的 CI 当作未来 HEAD 的证明。真实台账只读；黄金迁移和推送授权不跨轮。
- **发布验收。** 首轮 Linux CI 捕获 #298 的平台差异：Bun/Linux 将 `lstatSync` 的失败标为 `statx`。修复仅在探查入口的步骤识别 `ENOENT`，不依赖系统调用名；末级悬空链接和后续读取失败不给建账命令。修复推送后，本轮 [CI](https://github.com/blrbiran/issuemd/actions/runs/48736329477) 的 Linux `test`（含黄金、Win32 模拟和增长门禁）与真实 Windows 均通过；`nightly`、`release` 按 push 规则跳过。最终本地 typecheck、全量 **2,830 过 / 1 跳过 / 0 失败**、黄金 **10,761/10,761**；该补丁未再更新语料。
- **本轮行为。** #27 让 W202 与修复器共享「散列嵌在标识符」的词法边界（包含表格中的这种标识符）；保留裸散列诊断、真正不可安全编辑的拒绝和显式 Git 核验口径。#298 缺台账给出实际包内模板及排他复制命令，不自动建账/覆盖，目录形路径不给复制命令；#299 给唯一近似动词和 FILE 在前提示，歧义不猜；未知命令 `--json` 的错误信封不再取决于是否有建议。#267 用已过门禁的候选正文量净字节/行数，计入指针、分隔开销，不改 payload 统计和全局限额。
- **输出契约。** #304 `check --json` 顶层与嵌套诊断引用相同结果，保留两个字段名；其它读动词的紧凑投影不变。#311 E107 点名 `**状态**` 及证据的写法；#313/#314 只在有当前判据时比较 W285，W261 区分历史/无法机械重命名以及真实可合并/修复的候选；`close` 原拒绝守卫未放松。#325 仅文本 `show` 的自有开放正文不重复打印同源判据；闭项、继承与 JSON 语义不变。#326 预览给完整 ID、W282 与已登记被移除两个来源及 marker 前后；不改默认退休选择。现有令牌未绑定归档读集，归档可能变时须重预演；正式读集门禁后续与 #301/#159 共用，不把预览当成新的跨归档不变保证。
- **证据保护的本轮范围。** #301 拒绝搬出仍有附录取证标题的已选号，也检查从当次可读台账/归档候选看得见的新增断链（含别号最后一条入链）；没有自动搬证据。#310 W287 检查是否为可读普通文件和已知生成头里的归属，不证明无头旧导出归属、不逐条验证历史行。#302 `find` 不打开外部导出；有记录时说明未扫目标数，并置 `scope.complete:false`。完整归档证据读集、目标先发布的恢复、历史孤儿修复仍按 [#301 独审设计](../superpowers/specs/2026-12-11-expunge-evidence-ownership.md)，不扩大只读锁或假称持久守恒。
- **黄金与验收。** [逐 ID 迁移清单](../superpowers/specs/2026-12-11-dogfood-golden-migration.json) 列 **282 个用例 / 555 个平台差分**，其中 174 个为退役用例。逐条重现旧基线、两次运行新候选，比较规范化字节与安全断言，所有文件效果一致；唯一退出码变化为标识符不再误阻拦的 `sync --fix-hashes --require-complete`，无写。未受影响项、退役登记、公开声明表面未改；没删活测试，保留读路径、混合 W278、退休应用的旧基线门禁，仅对明确新增的输出作对照。迁移阶段 Win32 模拟定向 **239 过 / 18 跳过 / 0 失败**，`git diff --check` 通过；最终构建的验收见上面的「发布验收」。
- **接下来。** [#159 批量追加的设计及独审](../superpowers/specs/2026-12-11-batch-body-append.md) 尚未实施：先构建共享的输入/归档读集绑定、锁内重验与复用，然后拆局部追加规划器，保持 replacement 旧令牌、跨日盖章与最终候选守恒。#301 自动搬移、#326 归档读集及显式子集共用该边界。#240 分组/令牌保持延期；#322 不合并原位定位锚。不要恢复任意外移目的地、脚手架、后缀号模型等低收益扩张。
- **接续建议技能。** 先调用 `superpowers:brainstorming` 明确共享读集的绑定范围、重验顺序和故障恢复契约；设计经审阅并获准后，调用 `superpowers:writing-plans`、`superpowers:test-driven-development`。若需要读或核对真实台账，先调用 `issuemd`，只读真实文件，写入验证用隔离夹具。

## 破坏性应用门禁与反馈后续（2026-12-11，历史）

- **用户裁定。** #308/S3b 要完整令牌；#240 本轮不改分组/令牌版本；#301 能证明独占就搬，否则拒绝；#304 只收敛诊断投影、保留旧字段。当前工作在 `fix/dogfood-reviewed-writes`，更改未提交/合入/推送，上轮临时授权不跨轮。真实台账未写，`dist` 未替换。
- **本轮保留。** `expunge`、`prune`（含 `--to-archive`）、`section --drop`、`body --drop-block` 在既有预览 guard 内要求完整 S-I；缺门禁仍按用法失败，裸 `S` exit 4 无写，旧版令牌保留 E132；其它内容 CAS 不变。崩溃测试各自在原路径预览/重试，保住真实恢复覆盖。#313 只改 `close` 的缺当前判据拒绝说明，未放松默认、`--criteria-from-body` 或 `--keep-body`；显式判据与 `--no-criteria` 不变。#312 补复核头操作样例；#322 只解释 `runs` 是物理连续段、不是应用次数，未改 CLI 回执、持久格式或原位标记。#311 运行时 E107 仍未改。
- **验证与语料。** `npm run typecheck`、`TZ=UTC ISSUEMD_REQUIRE_BASE=1 npm test` **2,807 通过 / 1 跳过 / 0 失败**（243 文件）、黄金 **10,761/10,761**、`git diff --check` 通过；Win32 模拟定向 6 过、7 跳过。黄金只更新 41 个未退役裸 S 用例的观察/期望：每条先证实 exit 4、完整令牌提示和所有文件零差异，两种平台各重放两次；归档坠机和实际 apply 仍由活测试钉住。其余语料与 2,557 个退役冻例逐项不变，无退役。未运行本批远端 CI。
- **未合入的尝试。** #304 两个列表共用原报告时触及大量 `check` 冻例（组合实验 117 个）；#326 精确退休集合、W282/W271 来源、marker 前后值命中 1 个 `sync --expunged` 冻例；#313/#314 完整 W261/W285 调整单独测到 11 个不同用例，其中 5 个冻结（含 `reopen` 和正文写入）。这些会改变既有默认输出的代码已撤回，不改冻例来过门。#325 的文本去重也未实施。下一轮裁定：批准逐项替换受影响的旧 oracle（先在活测试恢复原安全断言，再验证有意变更），或用显式新版/新选项保留旧契约；推荐前者，不永久维护两套实现。#326 的显式子集另作契约，不擅改退休选择规则。
- **#301 尚待实现。** [证据归属设计与独审结论](../superpowers/specs/2026-12-11-expunge-evidence-ownership.md) 记录入链闭包、归档读集绑定/锁内重验、目标已发布但台账未替换的重新预览。现有 S-I 绑定目标但没有这套 sidecar 读集证明。不能只靠 W289 反推归属、对失联历史猜测或留新孤儿后告警。#310/#302 的目标核验、搜索范围与已遗留孤儿各自处理。

## Dogfood 分诊与窄契约修复（2026-12-11，历史）

- **接手基线。** 待决 69 写的是当时状态：实际开始时本地与远端 `main` 已同步，GitHub push CI 的 Linux `test` 和真实 `windows` 通过。以后按文首现查；本轮直接推送授权仅在本轮末使用，不跨轮。真实测试者台账及其内容不写；本机缺测试者归档仍是预期边界。
- **本轮交付。** #315：Git 子进程固定 `LC_ALL=C`，只把普通仓库发现失败识别为 W263，无效 `GIT_DIR` 等仍是 exit 2。#303：W289 不认行内代码（含跨行和标题）示例中的定义；同一行的显式链接计入，同行裸片段仍不能给定义自证。保留 raw HTML、真孤儿、归档正文和字面提及规则；复用现有代码/标签扫描。#324：`new` / `body` 候选 W261 把磁盘修复命令标明为应用预览后可用；不擅改输入。#306：有日期的首个受保护标签未盖章时具名解释（文本及 JSON `report`），后面的复核头照常盖章；不变更选择、令牌、归档或 stop 类型。
- **本地验收。** `TZ=UTC ISSUEMD_REQUIRE_BASE=1 npm test` 在快进后的 `main` 一次全量：2,800 通过 / 1 跳过 / 0 失败，242 个套件；定向 89/89、typecheck、黄金 10,761/10,761、`npm run build` 及全局命令 0.2.0 冒烟通过。冻结语料、退役登记和公开 API 快照无改动；没有新增退役。远端 CI 现查，不把先前一笔 push 的绿灯当作这批证据。
- **记账而不重做。** #317 的无部件和 #297 收窄的零搬移诊断已交付；#278 可证明更旧的单章和 #248 引用守恒已有实现。#193、#214、#239、#253、#257、#258、#260、#261 已有主要出口，剩余判据不等于原缺陷仍未修。不替测试者改状态。#256 已有结构化 `skipped` + 明示 `--id` 认领，不把前向引用默认领作新条目。
- **下一工作点。** [判据设计及独审处置](../superpowers/specs/2026-12-11-criteria-repair-boundaries.md)：接着做 #313/#314 的历史/当前判据分离和可执行的提示；抑制错误 W285 不得放松无判据关单守卫，保留可合并列表的冻结正例。#124/#262 / #321 不随提示改动；散文补充只能在明确受审操作下精确处理。先用隔离夹具证明拒绝零写，不把「建议先手工整篇改正文」当作长期方案。
- **压缩与危险写入。** [压缩升级及独审处置](../superpowers/specs/2026-12-11-compaction-selection-upgrade.md)：#240 改组前盘点冻例，同一发布边界升级受影响的 S-I 和 compact v1/v2；有精确集合的 v3 仍按审阅集合判定；同日不分组，受管或无法完整搬的组不拆。#322 不合并不连续定位点；只在有实测收益且旧读/写者兼容证明成立后考虑精简原位桩。W201 净减字节与行数单列，下游不能把 payload 当净减。
- **优先于低收益工作。** #308/S3b：把裸内容 CAS 与受审的破坏性 apply 分开，先做明确兼容迁移，不先造通用 v4/侧车；#301：优先防 `expunge` 产生新真孤儿，可证明独占归属才搬，外部目标检索/历史恢复各自设计；#326：全量永久退休不是日常清理，先让预览给精确集合及出处、再设计显式选择。#304 可先合并诊断来源，不重做所有 JSON 形状/退出码。先不追 #27 裸短十六进制意图推断、#320 子编号模型、#327 条目 CRUD、#307 后缀号持久模型、逐项 note manifest、任意目标外移、新脚手架、测试退役数量或无剖析证据的性能微调。

## 测试布局收口与压缩诊断（2026-12-11，历史）

- **测试布局。** `src/` 的 220 个测试全部移出；默认 242 个 Bun 套件统一按契约放在 `tests/<domain>/`，另迁共享助手和 JSON 夹具。`npm test`、模拟 Windows、发布核验、黄金采集、退役扫描和库存工具现以新布局为准。递归门禁禁止 `src/` 活测试、测试根目录散放套件以及轮次名。以后测试加在相应域，不新增 `roundNN*`。
- **守恒证据。** `scripts/test-layout-moves.json` 是一对一映射，贯通文件身份和日期见证；审计工具只读比较迁移前与布局提交的 Git 树，244 项通过（其中 5 份有逐字摘要绑定的必要改动）。12 条黄金候选分别按完整路径、名称、语料 ID 比对一致，7 个动词的日期见证身份不变。黄金仍为 11,130 例 / 10,761 保真，2,557 冻结条目逐项不变；没有退役或删活测试。`test-inventory.mjs from-junit REPORT.xml OUT.json` 可复用已有全量报告。三笔布局前已失效的逐项退役替代路径保留待补证；不把它们伪造为活测试。
- **产品行为。** #317：`compact FILE --dry-run` 不选任何部分仍成功且不写，但文本点名四个可选部分，JSON 给 `reason: "no-parts"` 与 `selectedParts: []`；已选择但无候选的旧行为不变。#297：显式 `--keep` 下零搬移仍成功，报告区分 stop、最近 N 轮与显式保留并按原区间给字节数；重复标签按规划器选中的具体轮次，不按名称猜。没改排序、令牌、帧/指针或写入顺序。两条有意变化的非退役黄金回执按保真采证重录，其他期望不动。测试者台账保持只读。
- **审阅后未做。** [设计的审阅处置](../superpowers/specs/2026-12-11-session-test-layout-and-compaction-design.md#7-独立审阅处置覆盖初稿)覆盖初稿：#278 已支持能证明更旧的单章情形，不比较日期与纯轮次号；#240/#306 改排序先解决跨版本旧预览仍可能被接受、同日不同轮的分组和带日期的受管标签边界；#322 不能把不连续的原位标记挪成单块而仍逐字恢复，需独立设计。W201 净减字节/行数的预测、判据 stretch、S3b/#308 延后。保持归档格式与守恒，不靠重录退役语料越过这些边界。
- **本地验收。** 快进后唯一一次 `TZ=UTC ISSUEMD_REQUIRE_BASE=1 npm test`（同时写 JUnit）：**2,775 通过 / 1 跳过 / 0 失败**，242 个文件，Bun 126.17 s；不要把与上轮的时间差解读为提速。用已存的完整库存对账，四个夹具名仅归一已确认的绝对路径前缀后 **2,723 → 2,775 键，0 未登记丢失**。`npm run typecheck`、冻结定向、退役探针 self-test、Windows 模拟定向 **29 过 / 13 跳过 / 0 失败**；`npm run build` 及 0.2.0 冒烟通过；黄金 **10,761/10,761**。本轮没有推送，当前提交的 Linux/真实 Windows CI 未运行；最近远端成功不代表本地提交已过远端 CI。
- **执行记录。** 先完成 [布局计划](../superpowers/plans/2026-12-11-test-layout-finish.md)，再做 [#317](../superpowers/plans/2026-12-11-compact-no-parts.md) 与 [#297](../superpowers/plans/2026-12-11-explicit-keep-no-move.md) 的诊断切片。默认开发只做定向检查，本轮已快进合入本地 `main`；远端和 CI 见文首动态查询。临时推送授权不跨轮。

## 测试加速与布局首批（2026-12-11，历史）

- **测试反馈。** 原本本机 `TZ=UTC npm test` 176.42 s（Bun 173.24 s），Linux CI 的全量步骤 158 s；主要成本不是构建。若干单进程拒绝测试只需要断言不能拿锁/回收与 exit 4，本轮用独立 async-local 接缝在首次获取锁和回收尝试失败后跳过轮询。正常写者仍等 2 s，生产参数和环境变量不变；实际 `Atomics.wait`、真实 bin、并发和故障测试保留。新增重叠作用域回归，测试捷径不能影响无作用域的真实写者。五个定向套件同一组 61 用例从 38.75 s 到 0.63 s。散文差分复用扫描计数，仍比对 4,000 个输入。
- **目录首批。** `round36-lock-fsync` / `round38-reclaim` / `round39-lock-pidns` 已搬到 `tests/write-lock-{durability,reclaim,pid-namespace}.test.ts`。31 个身份的运行与断言相同，inventory 31→31，0 未登记丢失。黄金语料仅重定位 3 个来源、3 个调用点和 24 个跳过来源，11,130 个条目的非来源内容完全相同；没删活测试，没重录。
- **验收。** 合入 `main` 后唯一一次本地 `TZ=UTC npm test`：**126.58 s**（原 176.42 s，少 49.84 s），**2,768 通过 / 3 跳过 / 0 失败**。此前只做 typecheck、受影响定向与冻结执行器（565 过）、31 个搬迁键 inventory、指定三个黄金 ID 的 replay（唯一保真例过，其余不重录）。候选扫描仍为 12 条，未执行退役。CI 按当前 HEAD 现查，未改变 CI 配置。
- **全面整改接续。** 用户允许分轮做，已完成独立审阅的[完整设计与裁定](../superpowers/specs/2026-12-11-test-organization-design.md)及[首批计划](../superpowers/plans/2026-12-11-test-organization.md)。后续统一 `tests/`，只按功能/契约命名；剩余 `src/` 还有 220 个测试文件，其中 135 个为轮次名（另有轮次名测试助手及夹具）。先做路径映射、文件级 identity 证明、日期见证与完整来源迁移，再切 runner/default glob 与最终零遗留门禁；没有逐项替代证据的测试不退役。现阶段新测试只能加在 `tests/`，不能再加 `roundNN*`。

## 第七十八轮（2026-12-10）

- **范围。** 按路线 B 续做 #286 技术主线；测试退役对应 #319。先做独立 spec 审阅，再按切片交付；减半和 100× 是探索目标。见[设计与裁定](../superpowers/specs/2026-12-10-issuemd-286-round78-design.md)及[计划](../superpowers/plans/2026-12-10-issuemd-286-round78.md)。CLI、包根门面、归档格式、写入与事务顺序保持原契约。没有动真实台账、S3b 或其他 dogfood 项。
- **散文扫描。** 每个遮罩行只保留一份 W202 位置事实，区间二分查询，同一时刻只保留当前行。保留旧的原因顺序。连续、以空格或 tab 隔开的 `#N` 复用已确定的上下文；遇到截断 `.md`、有歧义的嵌入、句界等继续按原前缀判断，裸 `ledger:` 只影响当前位置。未保留全行推断替代逐前缀的原型。`prose-reference-contract` 使用 r71 前缀和独立冻结的 r77 哈希识别，并钉住实际扫描计数。
- **正文。** 无 raw-text opener 的正文复用现有未遮罩的围栏和可见性投影；有 opener 继续走原来的诊断遮罩。5 MB 合成台账围栏请求 47,464→33,482，实际全扫 12,225→6,541，原投影缓存未命中数不变。未为全量 `check` 保留额外正文切片。
- **代码收敛。** 完整解析和轻量候选共享开闭表定位及行解码；编辑坐标仍只取第一块，完整和轻量仍读取首节里的全部块。检查和写选帧复用归档认领折叠，检查认台账原文 close-note 标记、写选择只认结构化台账指针，两者均认载荷指针。执行器接管五处多帧归档回执，保留字段顺序和零新增帧已发布的 `durable`；显式 `unchanged`/`ungatedPreview` 与 `CellReceiptFacts` 不可组合。
- **性能。** macOS arm64 / Node 24.22.3，五轮配对、同输入同输出。1,024 个同一行引用的进程内扫描（不含解析）普通 49.17→0.55 ms、带台账名称 197.88→0.92 ms、URL 混排 638.79→0.73 ms（最终轻量分配切片前，所测三种输入，不代表整命令）。最终版 `check --json` 5 MB **1,638→1,477 ms**、20 MB **5,925→5,411 ms**，20 MB 首字节 **5,897→5,387 ms**；峰值 RSS 分别 **311→315 / 749→770 MiB**，不宣称内存改善。长行的复杂前缀仍可能走旧路径；未承诺所有输入为线性。
- **进程内 CPU。** 同机同口径，5 MB **1,667→1,534 ms**、20 MB **6,394→5,894 ms**，不含进程启动，不能与 CLI 端到端数字混用。
- **增长门禁。** 带 `--baseline` 的非交替首跑报 `check` 2,000 项 1.51× / `body-all-open` 8,800 项 1.70×。同夹具五轮交替复核逐字相同，分别 **246→232 ms / 629→590 ms**；CI 同口径的无基线四动词增长门禁全部 PASS。未改阈值。
- **退役批准。** 旧 `--apply` 已关闭；`golden-retire --all --list` 递归覆盖测试树。`golden-mutation-check --auto --approve-out` 的报告绑定源树与默认语料字节，需有成功对照和逐测试的具名变异/自身语料证据。`--apply-approved` 不执行报告提供的代码，按当前可信变异目录重新定位并运行，写回前再验证源树、语料、测试和登记表。检查快照符号链接及非零对照退出。12 条候选通过未变异对照；旧工作树上开始的完整变异批次因源树变化失效并停止，没有本轮可用的完整批准证据。本轮未删除测试或重录语料，两处改名登记为 inventory `move`，受影响的两个文件快照 **105→106 键、零未登记丢失**。nightly 只校验当前候选，不自动删除。
- **验收。** typecheck；UTC **2,767 通过 / 3 跳过 / 0 失败**，win32 模拟 **2,229 / 541 / 0**，本机复跑用 `--timeout 60000` 给 hook 留余量，CI 默认超时不变；最终退役工具＋层级定向 **139/0**。`ISSUEMD_REQUIRE_BASE=1` 的 `check-order-contract`、`round69-equivalence`、执行器 **482/0**；黄金语料 **10,761/10,761**；parity Node 24 **249**，Node 20 **249**（轻量分配候选）；三份真实台账 **51+3**、SHA 与目录列表不变、无 `.idx` 新增；离线 pack 与 TS 消费者、`retirement-probe --self-test` 通过。首次全量暴露了执行器行数门禁与本机 hook 超时；渲染辅助函数移到现有 `cli-commit`，未提高门禁。
- **规模。** 运行时 **32,986→33,058 行**（+72，103 文件不变）。减在表解码、认领和回执的重复实现；散文位置查询、精确前缀和正文快路径新增了代码。测试与冻结 oracle 另计，没有为减行数删覆盖。
- **后续取舍。** 只有普通大台账 RSS 或吞吐可稳定归因时再优化；不把复杂前缀全面改写、搬 WeakMap、合并提交分支或帧 codec 当作目标。真实台账继续只读；S3b 另立契约等 owner，其他 dogfood 项在重构后再复测。提交和远端状态动态查，推送授权仅本轮。

## 第七十七轮（2026-12-10）

- **范围。** 用户确认路线 B：按已审的边界逐步收敛，再做不改持久化协议的实测性能切片。代码减半与 100× 仍是方向，不当硬指标；其他 dogfood 项延期。见[设计与独立审阅裁定](../superpowers/specs/2026-12-10-issuemd-286-round77-design.md)、[计划](../superpowers/plans/2026-12-10-issuemd-286-round77.md)。本轮不改 S3b、CLI 行为、归档格式、事务和公开声明。
- **S1a（窄版）。** 已有读命令本来就用 `LedgerDocument`；剩下的普通 `read` 不再在命令里自行扫描标题与切行。`sections.ts` 共用输入原文、物理行与标题扫描；`LedgerDocument` 保留非规范 Markdown 的轻量读法，不触发完整解析。命中、重名、隐藏、缺节、双 BOM/混合行尾/裸 CR 等命名文件与 stdin 共 14 次逐字等价。`ParseIndex` 已按所选正文精确区间缓存，不为整个 `check` 保留所有切片、不改不同遮罩的 WeakMap 身份、不另加一层缓存。`checkTablesAndBodies` 开闭表参数已命名。
- **W5 / S3a。** 命令表是读写模式、JSON 能力及补单号的来源；删除两份并行 set，`limits --id` 和 `unlock` 仍按原模式。`cli-envelope.ts` 集中拒绝/写信封及物化 JSON 编码；保留 `show` 专用失败、空白/字段顺序、`find` 流式分块及所有前置拒绝时机。`status`/`priority` 与 `reopen` 已开放项改状态共用 `CellReceiptFacts`，执行器渲染；其余动词保留独有文案与现有提交分支。
- **S4e 第一批。** inventory 新增精确 `move` 记录，检查目标冲突、链/环、执行数与断言。4 个无 corpus 来源及退役替代依赖的 `round*` 文件按契约改名，登记 16 个运行键，内容不变；保留 `src/round69-equivalence.test.ts` 名称。全量 inventory 先报 6 项差异：4 个夹具名含捕获树的绝对路径、1 条旧基线未记录执行次数、1 条静态用例因不再经过 `openId` 少一条动态断言。独立审阅复现了零断言旧基线的误拒：现仅在候选证明至少全部基线实例都运行时放行未知执行数，否则提示重采。仅规范夹具路径及放行该具名动态计数差，保留旧基线计数，最终 2,708 → 2,723 键、15 新、**0 未登记丢失**。没有删测试；全量 `golden-retire --files '^(?:src|tests)/[^/]+\.test\.ts$'` 找到 12 条候选，`--apply` 仍不消费逐条变异证据，且 `--out` 可含 `UNREACHED`，留待绑定批准流水线再退役。
- **性能。** 归档 W278 复用检查已有的区间索引，避免逐指针遍历开闭表；重复指针分组不再拷贝逐渐长大的数组；文本折叠由逐项查数组改为线性过滤。96 指针用例旧版触发 201 次表扫描，新版通过 `<16` 次硬门禁，范围、后缀、超安全整数的输出逐字保留。未改异常大组的 `Math.min` 上限；散文扫描继续保留旧实现，前缀截断与上下文继承不能以通用正则替换草率合入。
- **本机性能实测。** macOS arm64 / Node 24.22.3，本轮起点对候选，5 轮交替中位数，输入与输出逐字一致。CLI E2E：8,192 个缺归档指针 `check` **426→205 ms**；16,384 个 **1,094→299 ms（3.66×）**，首字节 **1,085→291 ms**，RSS **170→146 MiB**，输出均 697 B。相同两档的进程内 CPU **353→159 ms / 1,130→263 ms（4.30×）**；输入翻倍时 E2E **2.57×→1.46×**。普通 5/20 MB `check --json` E2E **1,703→1,616 / 6,059→6,055 ms**，进程内 CPU **1,822→1,847 / 6,791→6,828 ms**；20 MB RSS 样本中位数 **751→669 MiB**，不单独归因。5 MB 文本 `list` **350→331 ms**、`show` **359→361 ms**。四动词四档 growth gate PASS。测量脚本与原始夹具保留在 `.superpowers/sdd/round77-start-iUL57SrZ/`（不入 Git）。
- **独立复审。** 运行时差分 Critical 0 / Important 0；测试工具的旧基线误拒已修并补 RED→GREEN。留 1 个运行时 MINOR：`ReceiptFacts` 的类型尚未排除显式 `unchanged`/`ungatedPreview`，现在三条调用都走实参的普通提交分支，无当前行为问题；将来扩大 facts 覆盖前宜把这两种组合变成静态错误。
- **规模。** 运行时 32,922→32,986 行（+64）；测试文件中的源码 37,053→37,207 行（新增门禁，未退役旧用例）；`round*` 142→138 个文件。以减少重复职责与机器可验证性验收，不拿代码搬家充当减量。
- **投影次数（5 MB，前后相同）。** 总执行数：`check --json` 28,001（`diagnosticView` / `fencedLines` / `fences` 6,991 / 14,010 / 6,991，`proseScan` 1）；`list` 8，`list --with-body --json` 20,999；`show` 10、`show --json` 20,999；`counts --json` 与 `find --json` 各 20,999；普通 `read` 0；`limits --id --json` 2。不同遮罩/切片的扫描不能按实例总数判定可合并。
- **验收。** typecheck；UTC **2,721 通过 / 3 跳过 / 0 失败**，win32 模拟 **2,185 / 539 / 0**；golden **10,761/10,761**；强制冻结 check、执行器及 errors-scope **480/0**；parity **249**；真实台账 **51 + 3** 次比对、台账/相关 sidecar 与现有 `.idx` 的 SHA 和目录列表均不变；离线 pack + TS 消费者、`retirement-probe --self-test` 通过。无语料重录。

## 第七十六轮（2026-12-10）

- **范围。** 继续第七十五轮批准的设计（[spec](../superpowers/specs/2026-12-10-issuemd-286-round75-design.md) §5 W1 S1b、W2 S2a；[计划](../superpowers/plans/2026-12-10-issuemd-286-round76.md)），**纯重构，0 行为变化**。没有新增 owner 裁定。
- **`CheckPipeline` 再抽出 5 个具名步骤。** close-note 清点（W273，`readCloseNotes` 返回后续归档步骤消费的清单）、归档标记与证据（`checkArchiveFacts`）、延迟 W201 advice（`applyDeferredAdvice`）、附录/指南（`checkAppendixAndGuide`）、表格/正文（`checkTablesAndBodies`，返回 full 块复用的 `limits`）。加上第七十五轮的 4 个，`checkLedgerWithIndex` 现在由具名步骤组成；调用位置、`full`/`errors` 作用域守卫、`// errors-scope` 块数（6）与求值顺序全部不变。
- **`FrameIdentity`。** `Frame`/`FrameMeta`/`FrameHeader`/`ArchiveIndexFrame` 共用 `archive-file.ts` 导出的 `FrameIdentity`（kind/key/sha256）；删掉内部 `FrameIdentityLike` 与索引里的内联副本。纯类型，编译后擦除；`.idx` 的 `PARSER` 无需 bump（身份字段语义未变）。
- **独立复审。** 子代理终审 0 BLOCKER / 0 IMPORTANT；1 条 MINOR 已修（索引行复用 `FrameIdentity`，本轮最后一笔提交），1 条 MINOR 记入 ledger 留后续（`checkTablesAndBodies` 的 10 个位置参数，`open`/`closed` 同型）。
- **验收。** typecheck；`TZ=UTC npm test` **2,706 通过 / 3 跳过 / 0 失败**（238 文件）；win32 模拟 **2,170 / 539 跳过 / 0**；`npm run golden` **10,761/10,761**；`ISSUEMD_REQUIRE_BASE=1` 契约+执行器 **471/0**；`parity` 249 次 0 差异；`growth-gate` PASS；`real-ledger-probe` 3 份台账 51/51、SHA 不变、无 `.idx`；`pack-consumer-check` 通过；CI 第二查：**Linux 6m31s、Windows 3m13s 均全绿**（nightly/release 按设计跳过）。
- **下一步（按 spec 顺序）。** ① `LedgerView`（S1a）：`ProjectionCache` 下推、读命令统一经 `LedgerDocument`，报告每命令投影执行次数；② W5 信封（命令表声明 + 单一渲染器）；③ S4e `round*` 搬家（先给 `test-inventory` 加 move 条目）；④ S3b 破坏性 apply 收紧仍等 owner。

## 第七十五轮（2026-12-10）

- **决策与范围（owner 2026-12-10）。** owner 选定**路线 B（核心抽取）**：新边界先定死、旧模块退化为适配器、按命令族切换；目标是整体最优、技术债最小、少人干预，并为后续扩展留出边界。设计经独立对抗审阅，**5 个 BLOCKER 全部采纳并收窄范围**：RuleRegistry 的前提与模型不成立 → 改为有序 `CheckPipeline`（先 parseRules 后 checkRules，先迁一族）；`ArchiveView` 与 `write/snapshot.ts` 既有类型同名且缺 `claims`/`bytesByIdentity` → 改名 `FrameCatalog`，只收敛身份字段；S3b 令牌收紧会改 `expunge`/`prune` 的选项面 → **单列等 owner**；S2b 归档追加发布改发布协议/字节/阶段次数 → **本轮不做**；13 个 WeakMap 迁入快照不可行（数组/切片键、环依赖、候选解析）→ `ProjectionCache` 下推。信封债务补为 W5。[设计](../superpowers/specs/2026-12-10-issuemd-286-round75-design.md)（§10 审阅裁定优先于正文）；[计划](../superpowers/plans/2026-12-10-issuemd-286-round75.md)。
- **Task 10（采集前提 + 全量采集/退役）。** 修 5 个前提：重叠调用共享日期钉、测试自设日期不被撤、`recordCall` 抛错时撤钉、`localDate` 真实时钟路径有测试、退役工具按 `retiredLive` 归属与冻结用例同输入的活测试。全量采集 11,029 次调用 → **11,138 例（+49）**；录制 65 例；`verify` **10,769/10,769 保真、0 失败**；退役后再次全量采集 + 录制 218 例 + `verify` **10,761/10,761、0 失败**。`golden-retire` 扫全部测试文件 **129 条候选**；变异检查（`--auto --per-module 2`）**185 个变异、0 缺口**；`--apply` 退役 **122 条**（测试 2,843 → 2,708、文件 254 → 238、测试源码 38,729 → 37,076 行；断言数不降）；`test-inventory` 0 未登记丢失。
- **工具修复。** 测试范围解析器按调用链末端的实参取名字（旧实现会把正文里 `new URL("…")` 的字符串当成名字；条件名/循环变量名保持未知而不是误名）；`golden-retire --files` 选中目录时不再 `EISDIR`；`closed-note` 盲区变异保持 `candidateText` 被读取，避免 `noUnusedLocals` 让变异树构建失败并中止整批；parity 探针接受已包含 `expunge --to` 令牌变化的基线（249 次比对，0 差异）。
- **架构第一刀（CheckPipeline 首个族，四个具名步骤）。** `check` 的四段各抽成具名步骤：附录建议（W284/W286）、criteria-items 记录（E131/W274）、分配标记（E133/W265/W267）、散文引用（W271/W282），调用位置、顺序与作用域不变。新增 `src/check-order-contract.test.ts`：canon + 240 份固定种子损坏台账 + 三档 scope（`full`/`errors`/`{criteriaFor}`）对冻结构建的**完整报告**逐字相同；四个 fixtures 的 CLI text/`--json`/`--strict` 字节相同。它是后续所有检查切片的前置门禁。
- **CI 分层。** PR：typecheck + 全量 + golden（Linux；语料工具 POSIX-only）+ win32 模拟 + growth-gate（3 轮）；Windows 阻塞不变；nightly：变异检查 + growth-gate（5 轮）；release（手动触发）：离线 pack + TS 消费者 + skill 一致性。
- **规模。** 运行时 32,877 行 / 102 文件（第七十四轮 32,853）；测试 38,729 行 / 254 文件（退役前，新增的是契约与前提修复测试）。
- **验收。** typecheck；`TZ=UTC npm test` **2,706 通过 / 3 跳过 / 0 失败**（238 文件）；`ISSUEMD_TEST_PLATFORM=win32` 全量 **2,170 通过 / 539 跳过 / 0 失败**；`npm run golden` **10,761/10,761**；`ISSUEMD_REQUIRE_BASE=1` 检查契约测试 + 执行器 **471/0**；`parity` 249 次比对 0 差异；`real-ledger-probe` 3 份台账 51/51 逐字相同、SHA 与目录列表不变、无 `.idx`；`growth-gate` PASS；`pack-consumer-check` 0.2.0 离线安装 + TS 消费者通过；CI（`3fd413a` 首跑）：Linux job 全绿，Windows 唯一失败是 `new --body-file -` 经 `sh` 管道的用例超时（7.4 s > bun 默认 5 s），已给该用例显式 30 s（`23b2230`）；第二跑 **Linux 6m59s、Windows 3m28s 均全绿**，nightly/release 按设计跳过。
- **未完成 / 下一轮（按 spec 顺序）。** ① `CheckPipeline` 其余族与 `LedgerView`（S1a/S1b）；② `FrameCatalog`（S2a）；③ `ReceiptFacts`/单一回执渲染器（S3a）与 W5 信封；④ S4e `round*` 搬家（先给 `test-inventory` 加 move 条目）。**S3b（破坏性 apply 收紧）单列等 owner**：它改 `expunge`/`prune` 的选项面（两者当前没有 `--if-plan`），与「本轮 0 差异」冲突。

## 第七十四轮（2026-12-09～10）

- **决策（owner 在选项框裁定）。** ① Windows 本轮修，授权多次推送（推 `round74` 分支 + `gh workflow run ci.yml --ref round74`，未动 main）；② Windows 上 manifest 输入**按契约拒绝**（exit 2，台账不变），不做降级；③ 公开 API 没有使用者、可升版本 → **小门面 + 0.2.0**；④ 采集钉日期并整体重录；⑤ 本轮中途：**#286 本轮末关闭**，剩余拆为独立事项，「减半 / 100×」改为四条标准（不留重复职责、编译器报死代码、门禁不退化、规模增长无二次方）；S75 词法表只做只读评估；`expunge --to` 令牌**绑定目标**；Task 10（最终采集与退役）**移到下个 session**。[设计](../superpowers/specs/2026-12-09-issuemd-286-round74-design.md)（§10 审阅裁定优先）；[计划](../superpowers/plans/2026-12-09-issuemd-286-round74.md)。
- **公开门面（0.2.0，未发版）。** `src/index.ts` 只导出 `run(argv)`、`query(command, file, options)`、`VERSION` 与 `src/api-types.ts` 的 JSON 形状类型；`query` = 进程内 `run` + `JSON.parse`，成功结果也带 `stderr`，失败按 `{ok:false,…}` 信封判定（不看退出码）；拒绝一切 stdin 形式的输入（`-`、`/dev/stdin`、`/dev/fd/0`、Windows `CON`/`CONIN$`）。类型契约测试用 TypeScript checker 要求每个声明字段都在真实输出中出现。**新硬约束**：包的公开面 = `api/issuemd.d.ts.snap`（`tests/bin.test.ts` 逐字比对构建产物、闭包只许 `index.d.ts`+`api-types.d.ts`，CI 也跑）；改公开面用 `ISSUEMD_UPDATE_API_SNAPSHOT=1 npm test` 有意更新快照。旧的 15 份包根逐字冻结、`scripts/api-probe.mjs`、`stripInternal`/`@internal` 已删除，内部模块不再是契约。`tsconfig` 开了 `newLine: lf`、`noUnusedLocals`、`noUnusedParameters`。离线 pack + TS 消费者检查：`node scripts/pack-consumer-check.mjs`（尚未接入任何门禁）。
- **语料与日期解耦。** 采集钩子对未设日期的调用逐次注入 replay 日期（2026-12-08）并写入用例 env；测试在场的测试钩子以 `testHook` 进入用例 id；已退役用例在合并时**逐字节冻结**；`--tests` 子集采集会给语料打 `sourcesStale`，`golden-retire` 在其存在时拒绝运行；采集用 `--timeout 60000`。结果：9,124 → **11,089 例，保真 7,838 → 10,716**；换一个系统日期再采集 +0；可退役测试 10 → 118（本轮未退役，留给 Task 10）。`--version` 的版本号在重放归一化里掩码为 `<VERSION>`。
- **有意的行为变化（相对冻结构建 round73-base，均有测试）。** ① `expunge --to` 令牌的操作段含目标状态（不存在 / dev+ino+sha256 / 不可读），预演后目标被删、换、改或新建 → apply E132 exit 4、不写；裸 `--if-unchanged S` 仍不绑定目标（见 63 ②）。② 6 个词法潜在 bug（S75 评估发现，语料均未覆盖）：一行内每个 `<!--` 都参与注释判定、块级 HTML 标签行延续到下一个空行、孤立 `-->` 前的文字是正文、`<pre/>` 不开原始文本块、正文/附录插入只在插入首行确实落入围栏时拒绝、有序列表兄弟项（按内容列判断）结束上一项的代码 span；被反斜杠转义的 `\<!--` 在所有扫描里都是文本（语料 4 个用例按记录的程序用 HEAD 重录，见 `c34ee24` 提交说明）；`<div>` 行里未闭合的 `<!--` 无论先后都按隐藏后续内容处理（W266 + 拒写）。③ bin 在 stdout 读端离开时把 ENOTCONN 与 EPIPE 同等处理（macOS 上原来偶发 exit 1 + 栈）。④ 仅真实 Windows：目录 fsync 跳过、锁文件创建拒绝悬空符号链接/非普通文件并清理自建空文件、替换文件在共享冲突时最多重试 2 s 且每次重试前重跑过期/持锁检查、`expunge --to` 与归档复用以可写句柄 flush。
- **工程与门禁。** 测试从 `cli.ts` 再导出改指源模块（`cli.ts` 只导出 `run`/`runForBin`）；运行时净减 223 行（死函数、单用包装、测试缝移出 `src/`）后，加上门面、Windows 与词法修复，运行时 32,592 → **32,853 行**；测试 36,887 → 38,616 行（本轮未退役）。纯度门禁改为 TypeScript AST + checker（35 种绕过写法全部拦截）；`WritePlan` 按提交分支类型化；执行器策略误配统一报内部错误。变异工具修了 3 个 bug（describe 名、转义名、快照缺 TEMPLATE.md——第七十三轮「0 缺口」实际有 15 条未覆盖），新增 31 个定向变异：184 变异 / 0 缺口 / **0 条已退役测试无变异触达**；`golden-mutation-check --only NAME`（每个 flag 一个名字）与每批一次增量构建（单个变异的主要耗时是测试 + 语料校验 28–200 s，不是构建）。执行器四条分支的未测顺序/文案差异已钉成测试，其中 8 条执行器基线钉子改为字面值（`tests/oracles/executor-base-pins-r74.ts`），无冻结构建也运行；`ISSUEMD_REQUIRE_BASE=1` 让其余基线比对测试在缺构建时失败而非跳过。`refactor-probe parity` 对 `expunge --to` 改为各用自己的令牌并断言 HEAD 拒绝旧令牌：252 次比对 0 差异。#296 补了 `tests/skill-consistency.test.ts`（skill 文档里的动词与参数都真实存在）。
- **评估后不做（已写进 #286 结论）。** S74 帧编解码全量合并（净省约 123 行）、执行器四条分支合并（净省约 30 行、动崩溃恢复顺序）、S75 词法表合并（净省约 130 行，其发现的 6 个 bug 已单独修）、编译缓存（<10 ms）、20 MB 级 RSS。
- **Windows CI。** 196 失败 → 6 → 1 → **0**；`.github/workflows/ci.yml` 已去掉 `continue-on-error`，Windows job 与 Linux 同为阻塞。平台跳过一律经 `tests/kit.ts` 的 `skipOnWin32(WIN32.<reason>)`。
- **验收（合入前 HEAD）。** 见「等待用户决策」63 ④；Windows 收尾时查出的 inode 丢精度缺陷也在那里。

## 第七十三轮（2026-12-09）

- **决策与文档。** owner 批准顺序 P0 → P1（语料 v2）→ P2（变异检查与退役）→ S73（单一写执行器，形态 C：纯规划器 + 一个执行器），本轮末授权 push（仅本轮）。[设计](../superpowers/specs/2026-12-09-issuemd-286-round73-design.md)（§13 审阅裁定优先于正文）；[计划](../superpowers/plans/2026-12-09-issuemd-286-round73.md)（Task 1–18 + 13b）。第六十九轮及更早的轮次与审查 8/9 已原样移到 [history.md](history.md)。
- **S73 写执行器（`src/write/`）。** `executeWrite(context, file, dryRun, policy, planner, input)`；`Planner<I> = (snap, input) => WritePlan | Refusal | Done`，规划器按动词族分在 `src/write/planners/`（body、close、sync、issue、criteria、maintenance、compact、adopt 等）。执行器统一负责守卫（preview-required、confirm、dry-run 与 `--if-plan` 互斥）、令牌比较（`planToken` 为 compute/stale/given/gatesApply 联合）、带输入 thunk 的重规划（重查日期窗口）和四条提交分支（仅台账、带帧、expunge 先写目标、adopt 不加门）。规划器纯度由 `tests/write-planner-purity.test.ts` 把守：快照包装过的 IO 函数（含 `retryPreview`/`currentSnapshot`/`archiveNameHint`）一律禁止作自由标识符，IO 只经快照闭包进入；`tests/layering.test.ts` 保证 `write/` 不 import `commands/` 并给每个规划器模块设行数上限。逐字相同由三层证明：`src/write/executor.test.ts` 对冻结基线构建（`.superpowers/sdd/round73-base/build`，git 忽略）逐字差分含会话/竞态、黄金语料、计数测试；`src/plan-token-pin.test.ts` 在子进程里固定台账身份，**不依赖基线构建**地钉住 close/compact 的 6 个令牌字面值。
- **黄金语料 v2。** 采集钩子改为 bun preload（`tests/golden/preload.ts`，全局键 `Symbol.for("issuemd.harvest")`），运行时只剩钩子查找、包内无采集模块。用例新增 `tokenFrom`/`tokenMode`（bound 需预演后输入未变）、cwd 模板化、`observedConflict`；身份绑定段归一为 `<PLAN2>`/`<PLAN3>`/`<OPDIG>`；`settleRecord` 保护已退役用例的期望；`--tests` 子集采集不再剪掉未见用例。现 **9,124 例 / 7,838 保真**（第七十二轮 6,662 / 6,355），397 例带令牌。
- **变异检查与退役。** `scripts/golden-mutants.mjs` 从当前源码生成分层变异（字面插入、退出码 ±1，按 lcov 覆盖分层，另有 6 个静态盲区变异含「令牌不再绑定某字段」），`golden-mutation-check.mjs` 的判定抽成纯函数 `judgeMutant`、worker 全部汇合后再清理。`tests/kit.ts` 新增 `pinnedDate(date)`，33 个文件钉日期后放开了大部分「日期相关」拒因。本轮再退役 **115 条**（153 个变异 0 缺口、6 个不可构建；`scripts/retirements.json` golden 条目 690 → 805）。两个语料盲区已关：相对台账路径（新增保真用例）、`ledgerIdentityDigest`（直接单测；重放归一使语料天然看不见它）。
- **修复。** `compact --bodies keep-latest=2` 在 20 MB 且每条都有可搬轮次的台账上 `RangeError: Maximum call stack size exceeded`（`unifiedDiff` 的 `push(...)` 展开；冻结基线同样崩，非本轮回归）：所有随台账规模增长的 `push(...)`/`splice(..., ...)` 展开改为不展开的等序写法（`src/splice-lines.ts`），回归测试用 120 万行。
- **其他收敛。** Task 17 帧 codec 合并评估为 NO-GO（全做净省约 123 行 <200 门槛，且碰冻结的 `parseArchive`/W277 字节与逐帧哈希性能），只做了低风险子集（共享帧围栏语法与索引读，−16 行）；删去 161 个无外部 importer 的 `export`；执行器对不可达的策略误配统一报内部错误并在任何写之前拒绝。
- **性能（本机，负载 45–180，仅供参考）。** 编译缓存**未采用**：同构建配对 30 轮 `--version` 省 5.6 ms、`list` 省 8.5 ms，均未达 10 ms 门槛（且 bin 是静态 import，体内启用只会更少）。写命令冻结基线 → HEAD 中位数：5 MB `close` 预演 0.92×、`body --to-archive` 0.79×、`compact --dry-run` 1.00×；20 MB 1.04× / 0.85× / 0.99×；无 >10% 回退。峰值 RSS 297–739 MB（20 MB `close` +7%、`compact` +10%，单样本）。
- **代码规模。** 运行时（src+bin 非测试 .ts，`git ls-files` 计）31,226 → **32,592 行（+1,366，约 +4.4%）**：S73 是重组不是减量，Task 13b 已压回约 330 行，余量卡在冻结声明面与执行器四条提交分支；见「等待用户决策」62。
- **终审与修复。** 最强模型整分支终审：写路径（四条提交分支、守卫与令牌比较顺序、compact 重规划）与冻结基线一致，0 Critical；1 Important（纯度门禁漏掉 body/compact/maintenance 规划器里的 IO）已修并经限定复审确认，7 个 Minor 中 5 个已修。注意：`6dc9531..760cdc8` 这几笔单独检出时会过不了 15 份 `.d.ts` 字节门禁（`33a443a` 修正），bisect 时跳过。
- **验收（合入前 HEAD，本人在本会话重跑）。** typecheck；`TZ=UTC npm test`  **2,732 通过 / 0 失败**、win32 模拟 2,195 通过 / 537 跳过 / 0 失败；`npm run golden` 7,838/7,838；`api-probe` 15 声明 0 失败；`parity` 254；`growth-gate` PASS；`real-ledger-probe` 对 round73 基线 4 份台账 **68/68 逐字相同**、SHA 与目录列表不变、无 `.idx`；离线 `npm pack` 安装可用、包内无采集模块。

## 第七十二轮（2026-12-08）

- **决策。** owner 本轮把 #286「架构/性能重构总方案」排在 Windows CI 之前（Windows 209 失败等重构后再修），选**方案 B**：新核心并行建、按命令族切换，每次切换逐字差分并同提交退役旧路径与被覆盖测试。选项框裁定：先写 spec 并派独立审阅；esbuild 可作 devDependency（实测 ≥15 ms 才采用）；以「黄金语料 + 自动变异验证」为主 oracle 批量退役测试；本轮末授权 push（仅本轮）。
- **设计与审阅。** [第七十二轮设计](../superpowers/specs/2026-12-08-issuemd-286-round72-design.md)（§9 审阅处置优先于正文：3 BLOCKER / 6 IMPORTANT 全部采纳，§10 是实施者代 owner 的 6 个裁定）；[实施计划](../superpowers/plans/2026-12-08-issuemd-286-round72.md)。实现后派最强模型做整分支终审（结论与处置见本节末）。
- **S72-1 读命令按需诊断。** `CheckScope` 增加 `{ criteriaFor }`：纯文本 `list`、文本 `counts`、文本 `find` 走 `"errors"`；文本 `show` 只为所示 issue 跑正文检查（W268/W281/W290）；所有 `--json` 维持 `full`。门禁 `src/round72-read-scope.test.ts`（1,500 份生成台账上 errors 与选中 id 的判据 warning 与 full 逐项相同；对 round72 基线构建的 CLI 逐字差分含 `find`）。
- **check 的两处二次方。** `movesFreeNothing` 的 `inRun`（每引用扫全部 run）与 `findRow`（每个 `#N` 扫全部行），以及 `allocation` 的逐引用 `findRow`：改为逐行位图与一次性行索引 `src/row-holder.ts`（与 `findRow` 等价测试 `src/round72-scaling.test.ts`；放在新模块是因为 `ledger-read.d.ts` 属包根 15 份冻结声明）。
- **散文扫描精确快路径。** 一行 prose 不含 `台账/ledger`（不分大小写）、`.md`、`的` 时任何前缀都不可能产生 mention，命中直接取继承上下文。旧实现逐字拷为 `tests/oracles/ledger-search-r71.ts`，在 fixtures、三份真实台账与 5,000 份生成台账上 `references/literalHtml/tagOpen` 逐项相同。`findLedgerText` 改用缓存的 `proseScan`（它扫的正是 `sourceRanges(ledger)`），`find` 不再二次扫描。
- **黄金契约语料（主 oracle）。** `ISSUEMD_GOLDEN_HARVEST=DIR` 让 `run()/runForBin()` 记录每次进程内调用的输入（argv、相关台账/归档字节、身份摘要、白名单环境）；`node scripts/golden.mjs harvest` 跑全量并去重合并进 `golden/corpus.json.gz`（3.2 MB）；`record BUILD` 用冻结构建在**进程内**重放两次（`scripts/golden-worker.mjs`，比对 code/stdout/stderr/**meta**/写出文件，存 SHA-256），不确定的标记排除；`verify [BUILD]`（`npm run golden`，CI 已加步骤）逐字校验，本机约 1 分钟。7,899 次调用 → **6,662 个确定性用例**（每例另录 `ISSUEMD_TEST_PLATFORM=win32` 期望 `expectedWin32` 并一同校验；`faithful` = 重放与采集时测试实际看到的结果逐字相同；`dateDependent` = 换一个固定日期输出就变）。`verify` 只校验 `faithful` 的 **6,355 例**（不保真的重放不是任何测试看到的场景，其中 46 例因采集的 manifest 内含本机临时路径而在 Linux 上不同）。不采集：stdin、故障/时序钩子、符号链接、非常规权限、目录内未点名的隐藏文件（锁）；`.idx` 不重放（标 `idxDropped`）、写出的 `.idx` 只比是否存在；`--version` 的构建路径归一为 `$BUILD`。**有意改变行为时**：用新构建 `record --only ID…/--source FILE:LINE` 重录受影响用例，并在提交里说明。
- **按语料批量退役测试。** `scripts/golden-retire.mjs`：只退役「通过/失败完全由语料逐字比较的数据决定」的用例——只经 `run()` 结果与文件字节观察 CLI（不引用内部模块、仓库文件（fixtures 除外）、env、计时、spawn、并发、链接/权限 API），每个 `run(` 调用点都对应该用例的已录确定性语料，无被跳过调用、无不可重绑的应用令牌（`--if-plan`、身份不在映射中的 `--if-unchanged`）、无 `.idx` 丢弃、语料全部 `faithful` 且非 `dateDependent`、kit 只用纯夹具写入器，且不是循环/函数里生成的用例。`scripts/golden-mutation-check.mjs`：对照组 + 7 个变异（诊断顺序、读视图提示、单元格转义、写出的表标题、缺号文案、manifest 两处），语料在每个变异下都抓到了被退役用例抓到的一切（0 缺口）。`test-inventory compare` 接受 `oracle: "golden"` 条目（其用例须仍在语料且已录）。结果：**测试 3,115 → 2,316（690 条整测试退役，含 test.each 行共 −799），测试代码 43,396 → 35,628 行（−18%），文件 262 → 246**；inventory 0 未登记丢失。
- **bin 打包。** `scripts/build.mjs` 在 tsc 后用 esbuild 把 `bin/issuemd.js` 原位替换为 ESM bundle，按命令族拆 chunk 到 `dist/chunks/`；`dist/src/**` 与声明仍是 tsc 产物（包 API 不变）。离线 `npm pack` 安装复验 bin、版本、23 个包导出。`tests/runtime-dependencies.test.ts` 的图门禁改从 `src/cli.js` 起算（bundle 由它构建），新增「bin 是 bundle 且版本正确」用例。`--version` 的 `(build: …)` 现在指向 `dist/bin`（安装位置文本，非契约，§10.3）。
- **性能（本机 macOS arm64 / Node 24，round72 起点构建 vs HEAD，交替 5 轮中位数；20 MB 为 1 轮；输出逐字相同）。**

  | 负载 | list | counts | show | check | find | counts/list --json |
  |---|---|---|---|---|---|---|
  | 真实 606 KB 台账 | 220→90 ms（2.4×） | 210→80（2.6×） | 200→90（2.2×） | 280→260（1.1×） | 280→130（2.2×） | ≈1.0× |
  | 合成 0.6 MB | 2.6× | 2.8× | 2.5× | 1.1× | 2.1× | ≈1.1× |
  | 合成 5 MB | 1450→340（4.3×） | 4.3× | 4.4× | 2940→1610（1.8×） | 2.6× | ≈1.0× |
  | 合成 20 MB | 5660→1190（4.8×） | — | 4.8× | **36,900→6,100（6.1×）** | 2.2× | — |

  `--version` 70→60 ms（打包；paired 15 轮各命令省 28–47 ms）。峰值 RSS：真实台账 `list` 96→74 MB，5 MB `list` 301→172 MB，20 MB `list` 591→374 MB、`find` 976→614 MB。`check` 在 20 MB 上由二次方变为线性。**不宣称 100×**：单进程地板（node 33 ms）使单命令端到端 100× 不可能；数量级收益在随规模增长的负载上（20 MB `check` 6×）。合成台账由 `node scripts/scale-fixture.mjs OUT SIZE_KB [SEED]` 生成（可提交、无真实数据）。
- **代码规模评估（供下一轮）。** 运行时 30.9k 行：死导出仅约 16 行，6 行窗口的字面重复仅 132 行——「删一半运行时代码」已无低垂果实，余量是不同规则本身（诊断、历史格式、安全保证）。继续减量需要结构性收敛：S73 统一写执行器（每动词 `plan → EditPlan`）、S74 归档编解码收敛、规则注册表化（设计 §4「后续轮次」）。黄金语料已覆盖全部写动词的预演/应用对（除不可重绑令牌的应用），可作这些切片的 oracle。
- **终审与修复。** 最强模型整分支终审：引擎改动（读命令按需诊断、二次方查找、散文快路径、打包）正确；**C1**：首版退役把 7 条 `--from-manifest` 用例算作「已覆盖」，但 manifest 引用的条目文件未采集，重放走 ENOENT——已修（采集同时记录测试实际看到的结果，`record` 只把重放与之逐字相同的标 `faithful`，同输入多次观察不同标 `observedConflict`；全部已退役用例从 `273e0dd` 恢复后按新规则重退役，这 7 条保留）。**I1** win32 期望逐例录制并校验；**I2** 日期相关用例不退役；**I3** kit 名单白名单。M1–M3（采集代码随包发布但无环境变量时惰性；相对路径改写；采集时多一次动态 import）记录未改。第一版退役的两笔提交仍在 Git 历史里，由修复提交整体恢复再重退役。
- **验收（HEAD）。** typecheck（含测试）；全量 `TZ=UTC npm test` **2,317 通过 / 0 失败**（246 文件）；`ISSUEMD_TEST_PLATFORM=win32` 全量 0 失败（435 跳过）；`golden verify` 6,355/6,355 保真例（含 win32 期望）；`test-inventory` 对本轮起点 3,115 → 2,316、0 未登记丢失；`api-probe` 15 声明 0 失败；`parity` 254；`growth-gate` PASS；`real-ledger-probe` 三份真实台账 + 健康副本 **68/68 逐字相同**、SHA 不变、无 `.idx`；离线 pack 安装可用。
- **放弃/未做（已测或已判）。** ① 正文扫描进一步共享（S72-3）：剩余热点 `nearestMention`/跨行行内代码的精确改写审阅已指出多处陷阱，真实台账收益 <10%，本轮不做。② `scanProse` 与 `hashRepairRanges` 共享 `multilineInlineCodeRanges`：二者输入不同（`protectedLines` vs `searchable`），不可证等价。③ `maintenance.ts` 的重复参数表（52 行）：收益小，未动。④ 跨进程诊断缓存仍按第六十七/六十八轮否决。
- **推送与 CI。** 本轮授权推送，已推。CI 首跑：Linux job 因 5,000 份生成台账的等价扫描在 runner 上 5.4 s 超过 bun 默认 5 s 失败（已给本轮重型用例显式超时）；第二跑 `npm run golden` 有 46 例不保真用例因本机临时路径而不同（已改为只校验 `faithful`）；第三跑 **Linux job 全绿（含 golden）**。Windows job（非阻塞）：1,706 通过 / 436 跳过 / **172 失败**（第七十一轮 209；减少来自退役，不是修复）。
- **下一步建议。** ① 修 Windows CI 172 失败（第七十一轮分类；`fileURLToPath`、路径分隔、`fsync` EPERM、可执行位、锁 pid），变绿后去掉 `continue-on-error`；manifest 输入读取在 Windows「降级实现 vs 按契约拒绝」需 owner 裁定（「等待用户决策」61）。注意：CI 上 `npm run golden` 是首次在 Linux 跑，若有平台差异（错误文案、路径）先看 `golden.mjs verify` 的 DIFF 再决定归一或重录。② S73 统一写执行器（入口条件已满足）。③ 继续退役：剩余主要拒因是「日期相关」（约 650，可改为每个写日期的动词保留一条真实日期用例后放开）、「调用点不在语料」、「引用内部模块」、「`.idx` 丢弃」、「不可重绑令牌」（可让 worker 把同一测试内的调用串成会话，先重放产生令牌的预演再重写 argv）、「重放与测试所见不同」（多为 manifest 内含原始临时路径或引用未采集文件：可在采集时把文件内容里的原路径模板化并按 manifest 采集条目文件）。

## 第七十一轮（2026-12-08）

- **决策。** owner 重发「整理可做工作、需判断的用选项框、做完更新 handoff」；本轮无新增需裁定的设计问题，唯一待定是 push；本轮末 owner 在选项框里同意推送（见「等待用户决策」60）。**接手时先查** `git rev-list --left-right --count origin/main...main`：右侧非零就说明还有本地提交没推（例如记录 Windows 首跑结果的 handoff 提交，第二次 push 被自动模式拦下）。push 仍要 owner 当轮授权。
- **退役探针收紧。** 非参数化标签必须恰好选中 1 条用例（标签是后缀匹配，别的用例名以它结尾时会一起跑，可能替它「抓到」变异——第七十轮审查的 LOW 项）。31/31 仍通过。
- **第二批退役 7 条**（第七十轮未采纳清单里补一条断言即成超集的）：sync 预览 `error`/dry-run `nextCommand`、干净台账读视图无 check note、rename 修标题的 diff 行、keep-body 附录标题、append 拒绝文案、`list --all --closed` 文本模式 exit 2、adopt 预览不改字节。拒绝 B6（锁文件有/无 pidns 记录，Linux 上是不同路径）与 A11（round25 专测「边界空行」形状）。`scripts/retirements.json` 31 行。
- **测试文件纳入类型检查。** 新增 `tsconfig.test.json`（继承 strict + noUnusedLocals，bun 类型，`skipLibCheck` 因 bun-types 与 @types/node 20 有几处库名冲突）；`npm run typecheck` = 构建配置 + 测试配置，CI 随之生效。清掉 14 个死名（4 个是第七十轮解除门禁后遗留）。类型错误里查出一个**真缺陷**：`round40-relabel`「stamped line … keep their bytes」的夹具根本没有印章（`new --body-file` 会去掉输入里的印章），且只断言新标签出现——现在把印章写进台账并逐字断言 `-旧行`/`+新行`。其余是纯类型问题（警告助手类型过窄、两个 fs mock、令牌联合类型、可空退出码）。
- **验收（HEAD）。** typecheck（含测试）；全量 `TZ=UTC` **3,113 通过**（一次负载下的全量出现 1 条未具名失败，复跑 0 失败——记为负载敏感，未定位）；`ISSUEMD_TEST_PLATFORM=win32` 全量 2,656 通过 / 457 跳过 / 0 失败；`test-inventory` 对第七十轮起点 3,140 → 3,111，0 丢失；`retirement-probe` self-test + 31/31；`api-probe` 15 声明 0 失败；`parity` 254；`real-ledger-probe` 68/68、SHA 不变、无 `.idx`。未改任何命令输出。
- **推送与首次 Windows CI（owner 选项框：现在推）。** `1b3f58b..b60a468` 已推。CI run 48039664033：Linux job（含「归档写不支持」全量）**通过**；windows job（非阻塞）**2,444 通过 / 457 跳过 / 209 失败**。跳过数与本机模拟完全一致，说明归档写门禁在真实 Windows 上正确；209 条失败是归档之外的平台差异，日志存于本机 `.superpowers/sdd/round71-windows-ci.log`（`gh run view --job <id> --log` 可重取）。按错误类：`fsync` 报 `EPERM`（约 30 处）；`--from-manifest`/`--criteria-manifest` 的「非阻塞 + 不跟随链接」输入读取在 Windows 不可用（约 30 处，`body-manifest.ts` 的 win32 分支按设计拒绝）；`new URL(...).pathname` 得到 `/D:/…` 路径（约 40 处，应改 `fileURLToPath`）；可执行位、锁的 pid 命名空间/回收、`layering` 等按 `/` 拼路径的门禁。
- **下一步建议。** ① 下一轮主线（owner 已选）：修 windows job 的 209 条——先修可修的（`fileURLToPath`、路径分隔、`fsync` EPERM 按平台容忍），再把「平台按设计不支持」的契约像归档写一样用门禁 + 拒绝用例钉住；变绿后去掉 `continue-on-error`。② 继续退役：剩余候选都需要「第二个用例共同支撑」或输入形状不同，收益递减；更大的减量要按命令族把 round13–45 的散装用例并入命令族文件（同一契约一处），可作为下一轮的专题。③ 若再出现全量负载下的偶发失败，用 `--reporter=junit` 留档以定位。

## 第七十轮（2026-12-08）

- **决策。** #286 保持开放。owner 第六十九轮末批准的两项本轮直接开做：测试按契约语义归并、Windows 先列契约再进矩阵。owner 要求不被任何事卡住、需判断的留到最后文字提交。本轮**未**授权 push。
- **设计与审阅。** [第七十轮设计](../superpowers/specs/2026-12-08-issuemd-286-round70-design.md)（记录式：两项都已获批，先实现再派独立子代理审查整个 diff）。审查结论 APPROVE，0 CRITICAL/HIGH；LOW 项已逐条核对（`reopen` 无正文路径仍由 `reopen-empty.test.ts` 钉住；`ifUnchanged` 形状仍由 `round40-close-batch`/`round36-small` 断言）。
- **S70-1 退役探针是空验证（已修）。** `retirement-probe` 的 scratch 拷贝没有 `.dist-test`，spawn CLI 的替代用例在 scratch 里**无论变异与否都失败**，第六十七轮以来的 CLI 类退役都被空验证。现在：每个 scratch 树都编译（变异编译失败算问题）；先在未变异构建里跑对照组；替代用例按名字单跑（`-t`，允许 describe 前缀与 `%s`）；`find` 必须恰好一次、替换不解释 `$&`；`--self-test` 同时证明空变异不算抓到；新增 `--only TEXT`。
- **S70-2 Windows 契约枚举。** `archiveWritesSupported()` 默认参数改为 `hostPlatform()`：`ISSUEMD_TEST_PLATFORM=win32` 在任何 OS 上按 Windows 作答（只能收回归档写，所以不挂在 `ISSUEMD_TEST_HOOKS` 下——后者会被测试中途清掉，挂在其下时模拟悄悄只剩 69 条失败）。用 `ISSUEMD_TEST_FORCE_GATES=1` 强制开门在该模式跑全量，失败者即「契约需要归档写」：声明为 `test.skipIf(!archiveWrites)`（`tests/kit.ts`），参数表按行设条件；门生效后 0 失败、跳过集合 = 失败集合（例外：`round37-marker-guard` 全部从真实外移开始；新增的「别处写的归档可读」）。**该拒绝的**由 `src/archive-unsupported.test.ts` 在两种模式下钉住：默认 close、`body --to-archive`、`compact` exit 2 不写；`--keep-body/--drop-body` 照常；W201 不建议做不到的外移；别处写的归档可 `show --archived`/`check`/`reopen --dry-run`。**该跳过的**以 `grep -rn "skipIf(!archiveWrites" src tests` 为准（分族见设计 S70-2）。CI：Linux job 追加「归档写不支持」全量一步；新增 `windows-latest` job，首次变绿前 `continue-on-error: true`；`.gitattributes` 加 `* text=auto eol=lf`（Windows runner 的 autocrlf 否则会改夹具字节；只有 `fixtures/crlf-bom.md` 保持 CRLF）。**真实 Windows 还没跑过**（需要 push）。
- **S70-3 按契约语义退役 22 条。** 三个只读子代理分段找「另一用例已钉住同一可观察契约」的用例并给出变异；只收整条覆盖或补一条断言即成超集的。16 条原样覆盖、6 条补断言（`new`/`rename` 的 W205 并入转义用例；W281 不含 `or renumber it`；重放关闭记录的 `noteKey`；W274 的 `unproven split`；`show` 缺号的 exit 1 与首个 error 码）。`scripts/retirements.json` 24 行，`retirement-probe` 24/24（修正后的探针）。未采纳的候选（输入形状不同或需第二个用例支撑）：round36-lock 两条 vs round38-reclaim、round36-lock-fsync vs round42-retry、round36-review vs round36-small #212、round35-labels W275 help、round25 prune legacy vs prune-legacy、round13 #63 vs json-diagnostics、round17 rename drift vs edit-plan、cli-write keep-body reopen 标题、round40-refusal-copy vs round41-append-stamped、round40-list-all `--all --closed`、round41-preview-verbs vs round39-preview-envelope/round42-receipts、ledger-verbs split 拒绝 vs cli-write multi-id、dogfood keep-body 无判据——下一轮可按同法补断言后退役。
- **S70-4 顺带修。** `drop.ts` 的模块级 `parseLedger("")` 计入首个加载它的命令的解析预算，`round51-close-counts` 单独运行时 3 ≠ 2；改为首次使用时解析。另：逐文件单独运行全部 262 个测试文件，只有 `tests/find-output.test.ts` 在 4 路并行负载下失败过一次，单独重跑通过（负载敏感）。
- **验收（HEAD）。** typecheck；全量 `TZ=UTC npm test` **3,120 通过 / 0 失败**（262 文件）；`ISSUEMD_TEST_PLATFORM=win32` 全量 **2,663 通过 / 457 跳过 / 0 失败**；`test-inventory` 对本轮起点 3,140 → 3,118，0 丢失；`retirement-probe` self-test + 24/24；`api-probe` 15 声明 0 失败；`parity` 254；`growth-gate` 四命令 PASS；`real-ledger-probe` 三份真实台账 + 健康归档 scratch 副本 **68/68 逐字相同**、SHA 不变（`f48b1692`/`648c0e0f`/`ea43564b`）、无新增 `.idx`。本轮未改任何命令的输出，未做性能宣称。
- **下一步建议。** ① push 后看 windows job：修真实 Windows 差异（路径分隔、chmod/符号链接、`body-manifest` 的 O_NOFOLLOW），变绿后去掉 `continue-on-error`。② 按上面未采纳清单继续补断言退役（每条仍走注册表 + 修正后的探针）。③ #286 性能余项见第六十九轮「下一步建议」。


> 更早的轮次记录（第六十九轮及以前、第八/九轮复审）已逐字移到 [history.md](history.md)。本文件只留现状、最近三轮、工作流约定、等待用户决策与参考章节。

## 等待用户决策 / 动作

78. **受审写入与历史证据。** 从文首最新节接手。#278 需测试者带齐原归档；#342 已有可证明正例，先完成严格的目标读者与发布证明后才启用修复。#235/#246 不另建失落历史基线，伴随归档暂不回收。其他仓库 README 范围仍需另行确认。

77. **相邻归档指针与关闭流程。** 从文首最新节接手。外移方案只合并可逐字恢复的相邻指针。#340 的显式导出检索可用，历史孤儿待设计。#278 等测试者带齐归档复测。其他仓库 README 的编辑范围另外确认。远端状态随 `main` 查询，临时推送授权不跨轮。

- **S78-1 退役批准门禁（round 78，实施中）。** `golden-retire --apply` 停用（无证据也删）；`golden-mutation-check --approve-out` 只从**内存证据**写批准：绑定源树逐字节 `treeDigest`（与变异快照同一 parts）、`golden/corpus.json.gz` 的 sha256、每条测试的 file:line、describe 链、渲染名、全部 case id，以及「对照运行的**精确** JUnit 实例已执行且通过」+「至少一个**静态**（resident 编辑，来自审阅过的脚本）非对照变异让**同一实例**失败且失败其**自身** case」。参数化/同名多实例/缺对照/未被触达/只有生成或盲区变异 → 拒绝；文件按快照根完整路径匹配，不再用 basename。`golden-retire --apply-approved` 只把批准当“待重证清单”：从当前树重算 digest、候选、静态变异目录（从脚本重建，**不读批准里的编辑**），在临时快照里重跑对照与每个静态变异、重放语料，要求同一实例失败且自身 case 集合一致、对照 0 语料失败，再在内存里规划所有删除并逐字节校验保留语句不变、文件与 registry 未被改动、digest 未变；任何差异在写前拒绝。`--corpus` 在批准路径只允许默认语料。`--all` 现递归枚举 src/tests 全部测试（242 文件）。
76. **逻辑轮与定向修复（2026-12-12）。** 从文首最新小节接手。#332 旧选轮预演须重做，#239/#324 通过显式单条预演处理，#336/#337 已补齐操作指引。#340 的导出检索与历史孤儿分开，#322 保留原位桩。Git 和两平台 CI 以当前 `main` 查询，推送授权不跨轮。

75. **受审替换与机器回执（2026-12-12，历史）。** 从最新小节接手。#338、#335、#333 与 #253 已交付；旧的正文、小节、关闭判据外移令牌要重预演。关闭复核记录外移保留同帧恢复。下一项 #332 连同选择版本迁移一起设计；#322 不移动原位桩，#340 历史与查询分开。真实台账只读，远端与 CI 按当前 `main` 现查，当轮推送授权不跨轮。

74. **外移与判据（2026-12-12，历史）。** 从最新小节接手。自动搬证据只收可证明独占的形状；历史孤儿、目标检索另做。旧 `expunge` 预演须更新。下一项 #332 做逻辑轮次时一起设计旧令牌迁移；#333 等机器消费者，#322 原位桩不动。远端与 CI 现查，测试者台账只读，推送授权不跨轮。

73. **写入与批量追加（2026-12-12，历史）。** 从最新节接手；#326 已有共享读集、锁内重验和显式子集，#159 追加已上，#301 自动搬证据仍待做。真实 Windows 以当前远端 CI 为准，推送授权不跨轮。#332 不单改选择，#322 留原位。

72. **受控迁移完成（2026-12-11，历史）。** 从最新节接手；滚动黄金证据逐 ID 单列。下一刀优先统一依赖读集与锁内重验，供 #159 批量追加、#301 自动搬移、#326 退休用，不先各写一套；#240 仍延期。发布现查，真实台账只读。

71. **四项裁决后的交付（2026-12-11，历史）。** 从首个最新小节接手；S3b 本地已验证，#240 保留现状。需判断的是已批准输出变化的冻例迁移政策，以及 #301 的归档读集绑定与恢复协议；未提交的分支保留，不继承推送授权。

70. **反馈重新分诊后（2026-12-11，历史）。** 从上文最新小节接手：优先 #313/#314 的来源/关单守卫、#308/S3b 的破坏性应用边界及 #301 真孤儿；#240 排序必须和相应版本守卫一起转，先过冻结迁移审计。不要重启布局或广泛重构。日常只跑定向；真实台账只读；远端与 CI 现查，推送授权不跨轮。

69. **测试布局已切换；压缩仍有设计选择（2026-12-11，历史）。** ① 新测试放 `tests/<domain>/`；本地日常只跑定向，CI 保留全矩阵。② #240/#306：先设计不让旧预览应用不同搬移集合的升级门禁，保留受管 stop；#322：先分离可聚合摘要与不可丢的原位定位信息；W201 另以候选正文测净减字节与行数。③ #308/S3b 仍待裁定，勿与诊断修复合并。④ 已完成产物在本地 `main`，推送/CI 状态现查；禁止继承临时推送授权。

68. **测试整改接续（2026-12-11，已由待决 69 接替）。** ① 先按[独立审阅后的设计](../superpowers/specs/2026-12-11-test-organization-design.md)完成剩余目录迁移和最终门禁；不要只去掉 `round` 前缀。② 12 条退役候选未因这个迁移获得新批准，不直接删；日期见证、旧替代目标和黄金期望保留。③ 日常只跑定向，本地全量只在合入 main 后或 release 前按需一次；这轮临时推送授权不跨轮。④ S3b 与真实台账仍按待决 67 的边界处理。

67. **第七十八轮。** ① **S3b 仍待裁定**：破坏性 apply 的令牌和选项契约单独设计。② **性能收口**：普通大台账 CPU/首字节已改善，RSS 未证明下降；除非能用代表性负载定量定位，不继续微调。通用复杂前缀和持久化协议未改。③ **续做范围**：退役只接受已执行对照和逐项变异证据；无证据的候选及有语料来源的迁移保留。其他 dogfood 项排在本主线之后。④ 真实台账保持只读，冻结构建与 check/error-scope 门禁继续强制；临时推送授权不跨轮。远端：`git rev-list --left-right --count origin/main...main`；CI：`gh run list --workflow ci.yml --commit "$(git rev-parse main)"`。

66. **第七十七轮。** ① **S3b 待裁定不变**：裸 `--if-unchanged` 的破坏性 apply 单独设计；推荐先确定 `expunge`/`prune` 的版本化选项契约，不混在纯重构里。② **可直接续做**：先让 `golden-retire --apply` 只应用绑定源树＋语料＋精确测试 ID、逐项有变异触达的批准条目；再搬有语料来源的测试（同步 `sources`/`sites`/`skippedSources`/`retiredLive`，保留期望与 date witness）并退役真正重复的覆盖。③ **性能**：优先追踪已测热点，散文要先建立截断前缀、上下文、密集引用和分配保留号的差分，发布协议/读会话另立；本轮只改了缺归档密集指针路径。④ 验收后按本轮临时授权推送；后续不得沿用。远端是否同步用文首命令现查，CI 用 `gh run list --workflow ci.yml --commit "$(git rev-parse main)"` 随 `main` 查证。

65. **第七十六轮。** ① push：沿用本轮会话 owner 的临时授权，已 ff 合入 `main` 并推送（推送后 `git rev-list --left-right --count origin/main...main` 为 `0 0`）；CI Linux 6m31s、Windows 3m13s 全绿；授权仅覆盖本轮。② **待裁定不变**：S3b 破坏性 apply 收紧（裸 `--if-unchanged S` 仍可 apply `expunge --to`）单列等 owner。③ **已知小项（review MINOR，未做）**：`checkTablesAndBodies` 的 10 个位置参数中 `open`/`closed` 同型，未来互换不会触发类型错误；建议改成 `{ open, closed }` 或 options 对象。④ 下一轮从 `LedgerView`（S1a）开始。

64. **第七十五轮。** ① push：owner 在会话正文里临时授权「本轮全部做完后 push `origin main`」，已执行：`9402e92..3fd413a` 合入并推送，随后 `23b2230`（Windows 超时修复）再推一次；`git rev-list --left-right --count origin/main...main` 为 `0 0`，CI 第二跑 Linux 与 Windows 均全绿。授权仅覆盖本轮。② **待裁定：S3b 破坏性 apply 收紧**（裸 `--if-unchanged S` 仍可 apply `expunge --to`）。本轮按审阅裁定单列：它会给 `expunge`/`prune` 新增 `--if-plan` 并改变已发布 CLI 的选项面（registry 上已有 0.1.0），不能混在「0 差异」里；建议下一轮单独做，保留旧语义或走版本化。③ **旧 issue 收口**（与第七十四轮 63③ 一致）：建议测试者关闭 #288–#292、#294–#296；新立「退役流水线」「单变异成本」两个小项。④ **Task 10 结果**：全量采集 11,138 例 / 10,769 保真；退役 **122 条**；变异 **185 个、0 缺口**；`test-inventory` 0 未登记丢失。⑤ **未完成项**见「第七十五轮」末条：`CheckPipeline` 其余族、`LedgerView`、`FrameCatalog`、回执/信封、S4e 搬家。⑥ 已知小项：`golden-retire --list` 默认只扫 `src/round*`；全量退役要显式 `--files '^(?:src|tests)/[^/]+\.test\.ts$'`（本轮已按此跑）。

63. **第七十四轮。** ① push：本轮授权多次推送；`round74` 分支用于 Windows CI 循环，收尾 ff 合入 `main` 并推 `origin main`（核对 `git rev-list --left-right --count origin/main...main` 为 `0 0`），远端 `round74` 分支合入后删除。② **待裁定**：裸 `--if-unchanged S`（只绑台账内容）仍可 apply `expunge --to` 而不校验目标；这与 #300、#308（owner 2026-12-07「计划即制品，取消整本快照门禁」）是同一件事——建议下一轮把破坏性动词的 apply 收紧为只接受计划令牌。③ **#286 收口（owner 已定）**：本轮末关闭；建议测试者关闭 #288/#289/#290/#291/#294（判据达成）、#292（普通 100 MB `check` 342.8 ms / 134 MB 达标；三条建议同时触发的夹具 1,167 ms 不追）、#295（−50% 未达成，改为退役常规流水线）、#296（本轮补齐一致性测试）；新立：退役常规流水线、变异检查单变异成本（只在继续退役时值得）；S75 词法表评估为 NO-GO，其 6 个 bug 已修，不再立项；Windows 已全绿不立项。重构期间延期的产品 issue（#300、#251、#222、#280、#310、#230 等）请测试者复测，很可能已被顺带修复。④ 验收数字：本人在本会话于合入前 HEAD 重跑：typecheck；`TZ=UTC npm test` **2,829 通过 / 2 跳过 / 0 失败**；`ISSUEMD_TEST_PLATFORM=win32` 2,287 通过 / 544 跳过 / 0 失败；`npm run golden` 10,716/10,716；`ISSUEMD_REQUIRE_BASE=1` 执行器测试 467/0；`refactor-probe parity` 252 次比对；`growth-gate` PASS；`real-ledger-probe` 对 round73-base 4 份台账 68/68 逐字相同、SHA 与目录列表不变、无 `.idx`；`pack-consumer-check` 0.2.0 离线安装 + TS 消费者通过；CI（round74 分支，合入前最后两次）Linux 与阻塞的 Windows 均全绿。另：收尾时 Windows 偶发失败查明为真实缺陷——Number 形式的 inode 对 >2^53 的 NTFS 64 位文件号丢精度，台账与其归档被判为同一文件 → `check` 静默读不到归档、`close`/`reopen` 误报硬链接；已改为 bigint 比较目录项身份（`030f296`，有在 macOS 上模拟丢精度的回归测试）。⑤ **下一轮 Task 10 的前提**（采集只影响这几处，都要先修再全量采集）：重叠调用时被搁置的测试钩子恢复过早（`tests/golden/harvest.ts` ~72-74）；最后一个调用会删掉测试在调用中设置的 `ISSUEMD_TEST_DATE`（~79-82）；`recordCall` 抛错时日期钉不撤（~401-409）；`localDate` 的真实时钟路径没有测试；`golden-retire` 须按来源或测试名对应活测试（11 个活调用与已退役用例同输入，因冻结而不记到活测试名下，属保守结果）。然后：全量采集 → 冻结构建 record → verify → `golden-retire --list` → `golden-mutation-check --auto --per-module 2` → `--apply` → `test-inventory` 0 丢失。⑥ 已知小项（不阻塞）：`<x-demo>` 自定义标签行后续未闭合 `<!--` 现在也会屏蔽（偏安全，宽于 CommonMark）；缩进 ≥4 的有序兄弟项仍漏 W202（与基线相同）；`drop.ts` 有序项缓存只以行数组为键；`body-scope.ts` 对 `<pre/>` 按类型 6 处理；库的 `run` 等锁时会阻塞调用方事件循环至多约 2 s（README 已写）；真实 Windows 上执行器的符号链接/硬链接类基线钉子跳过。

62. **第七十三轮（实施者代 owner 的裁定见第七十三轮与下列各项，待复核）。** ① push：本轮授权推送，已 ff 合入 `main` 并推 `origin main`（核对：`git rev-list --left-right --count origin/main...main` 应为 `0 0`；CI：Linux job 全绿（含 golden）；Windows job（非阻塞）1,677 通过 / 870 跳过 / 182 失败，第七十二轮为 172，增量未逐条比对、未修，按 owner「暂不测 Windows」）。② **运行时 +4.4%（约 +1,366 行）需裁定**：S73 换来单一写执行器与纯规划器，但没有减量。继续减量的选项：(a) 下一次有意改冻结基线时收窄 15 份包根声明面（`__commitWithArchiveForTest`、`CommitOptions` 注释仍提已删的 `commitWithArchive`），释放被声明面锁住的旧入口；(b) 把执行器四条提交分支合成一条带可选阶段的流水线（风险在崩溃恢复顺序）；(c) 接受现状，把行数目标让位于结构。实施者推荐 (a)+(c)。③ **Windows**：仍不测（owner 本轮指示）；CI 的 Windows job 仍非阻塞，manifest 输入读取「降级 vs 按契约拒绝」仍是 61 的待裁定项。④ 验收数字（本人重跑，合入前 HEAD）：`TZ=UTC npm test` **2,732 通过 / 0 失败**（246 文件）；win32 模拟 2,195 通过 / 537 跳过 / 0 失败。⑤ 已知未做：采集仍依赖运行当天（未钉日期的测试跨天采集会被标「重放不同」而不能退役，只损失退役产出，不损害 oracle；钉日期会改用例 id，需整批重录）；36 条已退役测试没有任何变异触达（只靠静态规则与覆盖）；`body --from-manifest` 与 `close --criteria-manifest` 的令牌字节只有依赖基线构建的测试钉住；`golden-mutation-check` 不能单选变异，本机负载下整批约 44 分钟。⑥ 实施者代裁定的主要条目：令牌用例在绑定重放不保真时退回 unbound 模式；输入文件（`--body-file` 等）由命令层在打开台账前读、规划器保持纯；增设 Task 13b 压回行数；本机负载 >30 时全量测试允许 `--timeout 60000`（失败须重跑通过）；编译缓存门槛为两条命令配对中位数各省 ≥10 ms；Task 14 的两个语料盲区自行关闭；Task 17 只做低风险子集；令牌字节以提交的测试钉住（令牌格式有意变更时需同步更新该测试）。

61. **第七十二轮（owner 在选项框裁定方案 B；以下为实施者代裁定，待复核）。** ① push：本轮授权推送，已推（见本轮末 `git rev-list --left-right --count origin/main...main` 应为 `0 0`）。② 设计 §10 的 6 个裁定：预演→应用对进语料（令牌身份重写）；测试↔语料用栈帧 + 静态 `test(` 解析映射，spawn-only 测试不退役；`--version` 构建路径可变、版本号不可变；符号链接/特殊权限/锁排除、`.idx` 不重放；记录与校验固定日期与时区；判据提示密集语料由采集的测试台账提供。③ 退役判定是「静态可观察性规则 + 覆盖」并以 5 个变异 + 对照抽检，而不是逐条变异——若 owner 要更强证据，可加变异再跑 `golden-mutation-check.mjs`。④ **待裁定**：Windows 上 `--from-manifest`/`--criteria-manifest` 的输入读取是「降级实现」还是「按契约拒绝 + 跳过测试」（第七十一轮遗留）。⑤ 是否接受「运行时代码减半」改为以 S73/S74 结构收敛为路径（本轮评估：无低垂果实）。

60. **第七十一轮（owner 已在选项框裁定）。** ① push：已推 `1b3f58b..b60a468`（授权仅本轮；记录首跑结果的这笔 handoff 提交未推，第二次 push 被自动模式拦下）。② 下一轮主线：修 Windows CI 暴露的问题（首跑 209 失败，分类见第七十一轮）。manifest 输入读取在 Windows 是「降级实现」还是「按契约拒绝 + 跳过」可能需要 owner 裁定。

59. **第七十轮。** ① push：本轮 4 笔提交（探针修正、Windows 契约枚举与 CI、22 条退役、`drop.ts`）只合入本地 `main`，未推送——推送后 CI 才会第一次在真实 Windows 上跑。② Windows job 首次变绿前为非阻塞（`continue-on-error: true`）；建议由接手者在变绿后去掉，不需 owner 再裁定。③ `ISSUEMD_TEST_PLATFORM=win32` 是写在运行时里的测试开关，只能收回归档写（误设时只会拒绝归档写，不会多写），不需要 `ISSUEMD_TEST_HOOKS`。

58. **第六十九轮（owner 已在选项框裁定）。** ① push：owner 同意推送本轮提交到 `origin main`（仅本轮）。② `.idx`：**维持默认开启**（复测见第六十九轮 S69-4），此项关闭。③ 测试减量：**批准按契约语义归并的专轮**——每条退役在 `scripts/retirements.json` 登记替代用例 + 变异，由 `retirement-probe` 判定；下一轮可直接开做。④ 跨平台：**Linux 现在、Windows 下一步**——本轮加了 `.github/workflows/ci.yml`（ubuntu-latest、Node 24、bun 1.3.14、typecheck + `TZ=UTC npm test`）；Windows 要先列出归档写入不支持时该跳过/该拒绝的契约，再加进矩阵。⑤ 首次 Linux CI 已在 GitHub 上通过（3m11s，全量含基准）；随后把 `actions/checkout`/`setup-node` 升到 v5（v4 运行在已弃用的 Node 20 上），这一笔只在本地，**未推送**（第二次 push 被自动模式拦下，等 owner 手动 `git push origin main`）。

57. **第六十八轮（本轮结束时 owner 在休息）。** ① 本轮 owner 临时授权「全部做完后本地合入 main 并 push 到 origin main」一次；若发现未推送，按该授权执行一次 `git push origin main`，授权不跨轮。② #277 已按 owner 同意的方案以 ADR 0007 定界（按设计不修），不再列为待裁定。③ `.idx` 默认值复测：owner 要求等机器空闲；本轮负载 6–19，未测。④ Linux/Windows：owner 要求先只测 macOS。⑤ 测试减量路线需 owner 认可：同形状机械改表最多省约 230 行，真正减量要「按契约语义归并」的专轮（每条退役仍走 `scripts/retirements.json` + 变异）。⑥ 本机 shell 的 `cp`/`rm` 是交互式别名：脚本里恢复文件要用 `/bin/cp -f`，否则会静默不覆盖。

56. **第六十轮（本轮结束时 owner 在休息）。** ① 本轮 owner 临时授权「全部做完后 push 到 origin main」；若发现未推送，按该授权执行一次 `git push origin main`，授权仅覆盖本轮这几笔。② `.archive.idx` 已按 owner 裁定默认开启；owner 说过默认值可在之后**大文件实测**后再改（更倾向 B 还是 C），当前实现默认写、可用台账标记或 `ISSUEMD_ARCHIVE_INDEX=off` 关闭。③ 下一轮优先项：S4 提交引擎搬迁（先枚举闭包含 `retry`/`currentSnapshot`，加「commands/* 不得 import cli.js」门禁）与 S2 文档级投影（owner 改为 `ledger.lines` 键的模块 store）。④ 需要在真实大任务上验证索引的实际收益：生产台账通常有 close-note 指针，会使 `show` 回退全扫；若多数工作负载无法走稀疏读，应重新评估默认值。⑤ Windows 验收、#277 独立可信基线仍待 owner。**不要**把 `.idx` 提交进 git（已加 `.gitignore`）。

55. **第五十九轮（本轮结束时 owner 在休息）。** ① 本轮 owner 临时授权「全部做完后 push 到 origin main」；若下一位接手时发现未推送，按该授权执行一次 `git push origin main` 即可，授权仅覆盖本轮这 7 笔。② 下一刀的建议：先抽 `cli-shared.ts`（`loadFile`/`loadWritable`/`withLedgerLock`/`openLedger`/`writeFailure`/`retry` 等无回边的 I/O 与错误映射），再把 `gateCandidate`+`CommitOptions` 与尝试上下文搬进 `src/transaction.ts`，最后才搬读命令 adapter；每一步仍按 parity 254 + declarations 15 + 全量测试验收。③ `tests/growth.test.ts` 的斜率门禁在并发满载时可能偶发失败，README 式的处置写在第五十九轮条目里；若 owner 认为它不该进常规 `npm test`，可移入 `scripts/growth-gate.mjs` 由 CI/人工调用。④ Windows 验收、#277 独立可信基线、`.idx` 仍维持既有裁定。

54. **第五十四轮**：Windows 的现有 CLI／安装能力仍待有运行器时验证。归档写仍按现有平台能力限定。#277 仍待独立可信基线裁定，与 #286 分开。下一轮继续收敛写命令接缝与归档写准备，其他 dogfooding 项等重构后再测。远端状态用文首命令查看，本轮临时推送授权仅覆盖本轮。

53. **第五十三轮**：#277 继续沿用当前契约。若要检测台账与归档同时回滚，需裁定独立可信基线的位置、同步及合法恢复步骤，以及只告警或阻止写入。#286 的本地切片可继续。发行验收仍需要可运行的 Linux 和 Windows 环境。

47. **第四十七轮**：继续 #286 不等人；完整重构尚未完成，本轮未使用有条件的临时推送授权。若未来要求检测台账与归档同时被外部替回的 #277，再裁定独立可信基线的存放、合法恢复流程及告警或禁写。

45. **第四十五轮报审**：建议保留现有文件格式与写后回读，继续以实测决定是否引入 `.idx`，不让常规使用依赖用户手工维护缓存。首批之后的 #286 工作不需要等裁定；如未来要改变归档格式或引入持久状态作为第二份事实来源，再单独报审。其他 dogfood 项按用户要求排在重构之后。

43. **第四十三轮报审（执行方裁定，待复核）**：
   - W288 与 #277 按既定限制：只提示能从磁盘观测到的帧状态。完整的外部整份回滚仍可能丢失写入并复用编号，不尝试检测。
   - #251 完整预演令牌加第三个摘要，第四十二轮签发的待应用预演需重跑；裸内容基线不变。`expunge --to` 同时复核规范路径和目录身份，检查与最终文件操作不是同一系统调用，不承诺对不协作的外部目录改写绝对排他。
   - 单个 run 的哈希覆盖块间原文；只知 run 变了时列出该 run 所有标签，不把其中任一标签猜成唯一变化点。超集/重叠无法无损复用时保留旧帧历史，可能仍有 W279。
   - 下一轮优先确认混合/重启判据列表：建议只在没有明确复核边界时阻止从正文带歧义地关闭；不要误拦独立的复核证据列表。完整复现与临时规避见第四十三轮小节。
0. **第四十二轮报审（owner 2026-12-04 已复核同意以下裁定）**：
   - **偏离 spec 或新口径（对外可见）**：
     - #283 的证据入口改为写后诊断 W289（spec 原写「删除时阻拦」）。原因：删除时做链接解析在两轮审阅中查出 8 个误判形状；W289 是非 advisory，`--strict` 会失败，符合测试者判据 3 的第二种选项。代价：删除不会被拦，只会在下一次 `check` 报出。
     - #271 在 Task 4 被批次派发跳过（我的流程失误，终审才发现），补做时改为失败安全：只有两侧都是纯正文的空行才报/才收。代价：列表项、缩进块下的空行漏报。
     - #280 的目标路径一律相对台账目录（外部目标用 `..`），不写绝对路径，避免把家目录写进可提交文件。
     - #267 的 `limits --id` 字段名按测试者判据用 `bodyBytes`/`bodyLines`，id 不存在 exit 3（判据写的是 exit 1）。
     - #278 的 `check.compaction.bytes` 与预演的一致性在真实台账上并不存在差异（独立审阅未能复现 45.3 KiB vs 0），只加了回归测试。
   - **流程例外**：终审后多做了两轮定向修复（超出 SDD 的「一个修复波次」）。理由：剩余缺陷在本轮新增功能上是字节保真与 `--strict` 死胡同，属 spec 的反目标。
1. **第四十一轮报审（owner 尚未复核；第四十二轮沿用了全部口径）**：
   0. **第四十一轮报审（均已按推荐执行，请复核）**：
   - **偏离 spec 或新口径（对外可见）**：
     - W285 是新码（spec 原定「不新增诊断码」）：W264 的定义明文排除 `关闭时判据` 且以 `--keep-body` 为出口，同码异义会误导，并会让 `narrow`/`--before` 的守卫堵死正常收窄。
     - 台账没有可见 `## 附录` 时，任何被遮住的附录标题仍拒绝写入（E1 字面会允许，但写入会新建第二个附录）。
     - SKILL.md 的 advisory 码清单保留（spec 原想删掉）：测试 #207 把它与 `--help` 绑定，不会过时；只加了 W285。
     - `sync --archive-lost` 的 kept-body 残留只给 reopen 出路（spec E3 原写「prune or reopen」，但归档缺失时 prune 必拒）。
     - `--archive-lost` 让丢失记录行结束标签块，并在任何开放项判据会变时整体拒绝（终审 C1 及其复审的结论）。
     - round17 之外，`tests/archive-crash.test.ts` 等多进程测试也加了显式 30 s 超时。
   - #251 的 E132 `expected/actual` 已于第四十二轮补齐；第四十三轮另加写操作/目标绑定。此项不再待裁定。
0a. **第四十轮报审（owner 2026-12-03 已复核：全部同意；后缀号跳号按建议于第四十一轮实现）**：
   - **超出 spec 的裁定（对外可见）**：
     - `expunge` 把该号在台账里的附属物（指针、close-note 帧、判据条目记录、kept-body）一并逐字搬进目标文件，而不是按草案 §11 S1 拒绝——否则默认关闭过的号几乎全部无法 expunge；W279 因此不报 expunged 号的归档帧；expunged 号仍有表行报 W265。
     - `new --id N` 跳过的号也写进 skipped marker（spec §7 原本只覆盖正文前向引用）；后缀形 `--id 24a` 尚未覆盖（见本轮「未做」）。
     - W284 的出口命令用 `"### TITLE"`（plan 写的 `"TITLE"` 选不中附录 H3）；受管块插入点改到附录引言之后，已被挤下去的引言仍报 W284。
     - W284 不是 advisory：dogfood 与 orca 台账现在 `check --strict` 会因各 1 条 W284 失败（都是真阳性，需测试者处理）。
   - **执行中的裁定**：
     - 已外移判据的已关闭行没有原地恢复动词，拒绝文案指向 `show --archived` / `reopen` / `--replace-archived-criteria`。
     - #249 判据 3：Orca 的旧孤儿帧按「只看最新帧」成为历史，不逐条列出。
     - `--replace-archived-criteria` 用在未外移的单元格上是 no-op（便于脚本无条件带上）。
     - #265 拒绝文案重放用户原命令时保留 `--dry-run`/`--json`、去掉 `--if-plan`。
     - 批量关闭的最终提交 `preserveTrailingBlanks: true`（以「批量 = 逐个」字节等价测试为准）。
     - `archivedReferences` 不读 close-note 正文（owner 号的保留走 `new`/allocation），偏离草案 §11 S2，理由写在 spec。
0b. **第三十九轮报审（owner 2026-12-03 已复核：全部同意，含第四十轮草案 §9 四点）**：
   - **第四十轮设计草案待裁定**（`docs/superpowers/specs/2026-12-02-round39-history-hygiene-design.md` §9）：① 缺号检查 W282 建议 advisory；② `expunge` 目标文件用纯 Markdown、不做读回；③ #246 判据 3「把归档帧再搬到别的文件」建议不做；④ close-note 外移 `keep-latest` 必填。草案已改名 `retire` → `expunge`（与 GLOSSARY 的 Retired range 撞名）。
   - **与旧裁定冲突的 5 点已按建议执行**（会话中 owner 同意）：裸 sync 当预览、W202 数字规则、#111 延后、#155 只动寻址、轮次号互比。
   - 执行中的裁定（详见本轮小节与 `git log`）：
     - W281 让 `close --keep-body` 也拒绝（否则仍会写出缺条目的单元格）；`narrow`/`append` 引入 W281 只报警不拒绝。
     - reopen 回写只对 `已修` 行；历史块名 `**重开前的验收条件**`；判据原文逐字写回，不包反引号。
     - 输入不符用 **E132**（E131 已表示判据条目记录损坏）；输入按参数名排序后哈希。
     - 无序复核头只认 `复核|复测|复跑(记录)?( N)?`，旧 narrow 冒号后日期只认 `复核记录( N)?`。初版用子串匹配，审阅发现会把最新一轮搬走，已收窄。
     - `**验收判据**（全局）` 不当 canonical 判据（与带冒号形态一致），走 W261 点名。
     - 预演回执前缀 `preview: `（不用 `would ` + 过去时）；close --note 预演同时给 `ifUnchanged` 与 `--if-plan`，`nextCommand` 用后者。
     - #124 尾巴的「截掉围栏」改动已撤回，判为不是缺陷。
     - 锁里没有 `pidns`、本进程有：不自动回收，`unlock` 可清。
     - 句子形粗体不并入判据块（`labels.<判据>` 必须等于判据解析结果）。
     - 外移前的 hash 包裹规则与 W202 统一（全字母 hex 不包，UUID 不再被拆）；reopen 骨架判据也逐字恢复，代价是这类正文会出现 advisory W202。
   - 手写的 `**复核记录**：日期` 子注释会被当作一轮（这正是旧 narrow 的写法），请留意。
0c. **第三十八轮报审（owner 2026-12-02 已复核）**：归档文件在测试者机器上，不用关心；锁残余风险要优化（第三十九轮已做 pid 命名空间）；不做一次性补盖章：同意；注入标签带日期：同意。原文如下：
   - **需要人处理**：测试者台账缺归档文件，cafe 有 21 个、dogfood 有 1 个指针指向不存在的 `<stem>.archive.md`。请测试者找回并和台账一起提交；找不回的话，这些备份正文就丢了（见本轮「未做」）。
   - **推翻第三十六轮 Q4**：可证明失效的锁由写入方自动回收（同主机、pid 已死、锁龄 ≥ 60 s）。
     - 残余风险：共用主机名、但 pid 命名空间不同的容器会把仍在运行的持有者当成已死，此时只有 60 s 的锁龄在兜底。
   - **#215 新码 W280**：写入时专用，`check` 不报；行数计标签行；不加门禁。
   - **轮次章的执行裁定**（spec §8/§9）：
     - 旧块的顺序在规划时现场推断，**没有做一次性补盖章命令**，这和会话中说的不同，原因见 spec §4.3。
     - 拿不准的块保留，不计入 N。
     - 同号的多个 round 头按一个轮次计。
     - 续接类开头的追加不盖章。
     - 替换时章按文本计次数，标签名唯一时可按名补回。
     - 注入的标签带日期（对外可见的变化）。
   - `--all-open`/`compact` 遇到会释放被引用编号的 id 时跳过并点名；`check --json.compaction` 与之一致。
   - #214 的裸标题歧义要求写明层级，没有新增选择器语法。#228 只在未闭合围栏起点位于写入位置之前时拒绝。
   - #199：短名的近似建议阈值收紧（长度 < 4 只允许 1 处编辑）。
0d. **第三十七轮报审（均已按推荐执行，请复核；完整清单见本轮 spec §13 与下列）**：
   - C1 section 外移保留标题行（不触发 W203）；C2 所有外移写入必须预演或带门禁；C3 外移内容里的 `#N` 读归档帧继续占号（不改 high-water）；C4 `--summary auto`=「N 条判据」+「（全文已外移）」；C5 轮次词族固定不可配置；C6 按日期→轮次排序，不可比的 id 跳过；C7 可见指针标签 `外移记录`、不写文件名；C8 `close --drop-body` 遇外移指针只警告。
   - 句子形标签若不满足轮次条件一律算停止标签（保守，少搬）；规范字面判定为轮次的几类（cafe #18「代码级能力矩阵」、dog #146「第X轮数据」、dog #223/#224「实测（…）」、orca #596「收尾更正」）保留为轮次，靠预演与 `--keep` 兜底。
   - `--all-open`/`compact` 遇合并开放行或无法排序的 id 是跳过并点名，不是整批失败。
   - 普通 `prune` 遇含外移标记的 kept-body 拒绝（改用 `--to-archive`）；`sync --merge-nearby` 跳过即 exit 0。
   - 判据 manifest 接受裸数组与 `{version,items}` 两种形状；判据外移的整体校验对判据部分是「从原字节重新规划再比对」，不是逐字节换回。
   - 标记丢失守卫按 owner 计分：把指针块挪到别的正文/小节会被拒；已经缺标签行的旧标记只要求保留。
   - #222 `--legacy` 的年龄阈值 10 分钟；#211 `--confirm` 在存在错误切分记录时 exit 2。
   - `section --line` 本轮先引入、合入前已改为 `--occurrence`，以与标签一致。
   - 停放到下一轮：section 同内容二次外移的重复标记（见本轮「未做」）。
0e. **第三十六轮报审（均已按推荐执行，请复核）**：
   - Q1（#211 偏离会话表述）：会话里说「不可证明的单元格留在 W274 里」，实际做法是：它们算一条（`criteriaJoined`），不进 W274 汇总。原因是 `sync --criteria-items` 无法消除它们，留在 W274 里就成了永久噪声。由旧切分器写下的错误记录，另由逐条 W274 报出。推荐维持。
   - Q2（#215）：manifest 删除或清空非空块必须列进 `allowRemove`（含 `(preamble)`），否则整批 exit 2；单条 `body --body-file` 只给 warning。这是对批量脚本的破坏性变化。推荐维持。
   - Q3（#223）：`list --json --with-body` 默认字段收窄，旧消费者需加 `--fields all`。0.1.0 未发版，推荐维持。
   - Q4（#222）：`unlock` 检查不通过 exit 3；只有 pid 的旧版锁永不由 `unlock` 删除；年龄阈值 60 s。推荐维持。
   - Q5（方案 A spec §15 的 Q1–Q8，主会话代 owner 按推荐裁定）：
     - 一本台账只配一个归档文件，名字固定为 `<stem>.archive.md`；
     - 每次备份都在附录写一行指针；
     - `check` 默认读取归档文件，W277/W278 使 `--strict` 失败；
     - guide/adopt 的关闭行改回 `--criteria-from-body`；
     - Windows 上外置写 exit 2；
     - 故障注入用环境变量门控 + SIGKILL；
     - 已有的附录归档不自动迁出，由用户执行 `prune --to-archive`。
     - 若想改用别的方案（例如完全依赖 git），说一声。
   - Q6（#226）：不加内联 `--body TEXT`，只把报错改成指向 `--body-file -`。推荐维持（多一条写入口就多一套逐字节写入规则要守）。
   - Q7（#188，延续）：owner 裁定维持 exit 2，但测试者的判据仍要求 exit 0，需在台账里改判据（我们不写台账）。
   - Q8（测试钩子随包发布）：`ISSUEMD_TEST_*` 只在 `ISSUEMD_TEST_HOOKS=1` 时生效，只能让进程提前终止或固定时钟，不能伪造成功。推荐接受。
   - 第三十五轮 Q1–Q5 已由 owner 在第三十六轮会话中回复：
     - Q1、Q2 同意；
     - Q3 改为方案 A，本轮已实现；
     - Q4 的 adopt 差异随 guide 关闭行改回而消失；
     - Q5 外移本轮先做 close 备份与 `prune --to-archive`，`section`/evidence 外移留下一轮。
1. **push 默认由用户手动执行**。第三十九轮 owner 授权本轮结束后 push `origin main`。第三十八轮 owner 授权本轮结束后 push `origin main`；结果见会话报告，若被拦截请在终端执行 `git push origin main`。第三十六轮 owner 在会话中临时授权本轮结束后 push `origin main`；结果见会话报告，若被拦截请在终端执行 `git push origin main`。第三十五轮 owner 在会话中临时授权本轮结束后 push `origin main`；结果见本轮末尾的会话报告，若被拦截请在终端执行 `git push origin main`。第三十一轮会话内的临时 push 授权被权限分类器拦截（需要来自会话正文而非粘贴块的明确授权），且当时 `git fetch` 因网络失败，无法核实远端。第三十四轮 owner 已在会话正文中临时授权本轮结束后 push `origin main`；若分类器仍拦截，请用户在终端执行 `git push origin main`（若显示 `Everything up-to-date` 说明远端已含本轮）。是否有待推送提交以 `git rev-list --left-right --count origin/main...main` 现查为准。
2. **发版（用户决定时机，2026-11-25 明确「暂不发版」）**：`npm version minor` → `npm publish`（`prepack` 会自动 build `dist/`）→ `git push --follow-tags`。发布前冒烟：`npm pack --pack-destination <scratch>` → 临时目录 `npm install <tgz>` → `npx issuemd new/check` + `import('@blrbiran/issuemd')`；包内不能出现 `.cafe`、`scripts/`、`.dist-test`。
3. dogfooding 台账状态由测试者更新，**我们不写**（用户 2026-11-24 裁定）。#53 建议把已达标条目与「owner 裁定不做」的判据在台账里标注出来，这同样留给测试者。
4. `.cafe` 已移出版本库并加入 `.gitignore`（本地文件保留）。其他 clone 拉到那次提交时，git 会删掉它们工作区里的 `.cafe`，需从上一提交恢复（`git show <移出前的提交>:.cafe > .cafe`）。
5. 第十轮报审 Q1–Q3 用户已同意（写锁保留；`sync --titles` 拒绝保留）。其中 Q2「W225 编号不占用」在第十一轮被用户改判为**占用**（见下）。
6. 第十二轮报审 Q1–Q6 用户已回复「同意」（Q1/Q2 维持，Q3/Q4 暂不做，Q6 由用户 push、测试者复测）。
7. **第十三轮报审（四个行为抉择用户已在会话中选定；其余已按推荐执行，请复核）**：
   - Q1（用户选定）`split` 不再替缺正文的号补空骨架：其余号保留 E102，stderr 点名并提示 `issuemd body`。理由：一次合法写把 error 洗成 warning 会让 `check` 变宽松。代价：`split` 之后不再无条件 `check 0 error`；开放区间行会从「第一个缺失号」变成逐号 E102。
   - Q2（用户选定）新增 **W261**：开放项正文没有非空 `**验收判据**` 时 warning、`--strict` 失败。代价：三份真实台账的 `--strict` 现在会失败——dogfood 5 条、cafe 1 条、orca 20 条（`check` 仍是 0 error）。这是「每条 issue 都应可验证」这条契约的代价；若不想让 `--strict` 在历史台账上变红，下一轮可讨论改成只用 `--strict` 触发的子级开关。
   - Q3（用户选定）写命令无事可做时 stdout 打 `(no changes)`、exit 0（与 `--dry-run` 同词）；真正有改动时 stdout 仍为空，`new` 仍只打编号。
   - Q4（用户选定）摘要查重的等价类放宽到**删除所有空白**再比较（NFKC、大小写之后）；`new`/`rename` 的硬拒绝与 W212 用同一个 `summaryKey`。代价：`支持 IE11` 与 `支持 IE 11`、`Fix CSV` 与 `FixCSV` 会被当成同一条。
   - Q5（已执行，推荐维持）读命令与 `check` 一致化：`check` 有 error 时 `list`/`counts`/`show` 的 stderr 多一行 `note: 'issuemd check' reports N error(s) …`，`--json` 顶层附 `diagnostics.errors`（无 error 时不出现）。退出码仍是 0/1。
   - Q6（已执行，推荐维持）`show` 借兄弟号正文时显式标注（`body.id` / `body.inherited` / `criteriaFrom` + stderr note）；`list --json --with-body` 一次取回同快照的 labels/criteria；`list` 的 `id` 回灌 per-id 命令时报错点名多个编号并指向 `--expand`。
   - Q7（已执行，推荐维持）adopt 报告：W225 早退不再只说「无需转换」；外来小节标题被剥计数时点名改名、H2 标明「以原级别 H2 并入附录」；开放摘要的计数剥离按「两侧同计数静默 / 单侧带计数出 `summary-count-stripped` / 计数不同报 `open-title-conflict`」处理。
   - Q8 台账 #56–#74 由测试者复测（我们不写台账）。
8. **第十四轮报审（全部按推荐执行，请复核）**：
   - `close` 现在**拒绝**晋升「反斜杠紧邻竖线」的判据（exit 2、不写），提示 `--criteria` 或 `--keep-body --no-criteria`；`--criteria` 输入按标题约定解转义（`\|` = 字面竖线）。
   - `reopen` 已开放项：不带 `--status` 或同状态是 `(no changes)`；只有显式 `--status` 换另一个开放状态才改状态（原来 exit 2）。
   - `rename` 改到自己当前摘要是 `(no changes)`（不再被重复摘要拒绝）。
   - `adopt` 无改动时 stdout 先打 `(no changes)` 再打报告（与 `--dry-run` 一致）。
   - 读视图：纯坏行台账上 `show` 也给 check 计数 note（N = 全部 error）；`show` 借区间内部号的正文；closed 的 `--with-body` 带 `criteriaSource`；`show --json --label` 错误时 stdout 为空。
   - `check`：`## 已关闭（3）` 同时报 E120+E121；E124 的 JSON 带 `id`；只含 HTML 注释的判据不再算非空（W261/close 同口径）。
   - **接受不改的 4 项**见「第十四轮」小节（`--expand` 行序、snapshot 原始字节、`--with-body` 省键、close 选项互斥）。若想让 `list --expand` 按编号排序，或让 snapshot 跨编码相等，说一声即可——都只影响输出顺序/口径，改动很小。

9. **第十一轮报审（备查）**：Q1 W225 编号占用（已执行，第十二轮维持）；Q2 更多「台账表小节」词（未做，推荐暂不做：改成 E124 会把 `## 已完成` 的行当开放项）；Q3 年份标题（第十二轮已做）；Q4 `list --json` 暴露被占用编号（第十二轮已做，`citedRows`）；Q5 台账复测留给测试者。

## 必须先读的材料

| 文件 | 作用 |
|---|---|
| `docs/spec.md` | 唯一规格。第十一轮改了 §6（E124 的表头判定与「只跳过台账真正读的那一节」、W225 的范围与编号占用、E130 读入竞态 exit 4）、§7（dry-run diff 的无尾换行标记、取号跳过 W225 编号）、§10（`cited-table`、无表头三列逐行状态）。第九轮改了 §7（`new` 打编号、只读、`close` 判据与 keep-body 拒绝情形、`rename` 查重、`sync` 选项、写命令 miss 走 stderr）、§9（`show` 的游离行提示）、§10（同号多行摘要、附加列、开放多号行、状态格、坏编号行、搬走的正文）。第八轮改了 §6（E124、W212 口径）、§7（`--if-unchanged` / `snapshot`、`new` 重复摘要拒绝、取号算上 E124 行）、§9（读命令 `--json` 带 `snapshot`）、§10（adopt 对混合文件） |
| `docs/adr/0001`–`0006` | 0006「只做台账、一个入口」 |
| `docs/superpowers/specs/2026-11-24-ledger-verbs-design.md` | `body` / `priority` / `split` / `reopen --status` 的设计 |
| `docs/superpowers/specs/2026-11-24-issuemd-ledger-only-design.md` | 第四轮设计，末尾「实施后的偏差」 |

辅助：`GLOSSARY.md`、`README.md`、`skills/issuemd/SKILL.md`（随包发布）、`TEMPLATE.md`、`THIRD_PARTY_NOTICES.md`。

## 命令表面（main）

```text
issuemd check    FILE [--json] [--strict] [--verify-commits]
issuemd list     FILE [--status S] [--priority P] [--closed] [--expand] [--json [--with-body]]
issuemd show     FILE ID [--body-only | [--json] [--label NAME]]
issuemd counts   FILE [--json]
issuemd read     FILE <H2 标题>

issuemd new      FILE --title T [--id N] [--status S] [--priority P] [--body-file PATH|-] [--allow-duplicate-title]
issuemd close    FILE ID [--status S] [--criteria TEXT | --criteria-from-body | --no-criteria] [--keep-body]
issuemd reopen   FILE ID [--status S] [--allow-duplicate-title]
issuemd status   FILE ID NEW_STATUS
issuemd rename   FILE ID "NEW TITLE" [--allow-duplicate-title]
issuemd body     FILE ID --body-file PATH|- [--append]
issuemd priority FILE ID P0|P1|P2|P3|""
issuemd split    FILE ID
issuemd sync     FILE [--guide | --fix-tables | --titles [--prefer body|table] [--move-progress | --drop-progress]]
issuemd adopt    FILE [--dry-run] [--report PATH]
issuemd <command> --help
```

所有写命令另接受 `--dry-run`（stderr 打 `snapshot: S`）与 `--if-unchanged S`。读命令的 `--json` 顶层带 `snapshot`。`new` 成功时 stdout 只有分配到的编号。写命令找不到编号 → stderr + exit 1；编号格式非法 → exit 2。台账文件只读 → 真写 exit 2。**写命令算出的字节与原文相同**时不落盘，stdout 是 `(no changes)` + exit 0（与 `--dry-run` 同一措辞；真正有改动时 stdout 仍为空；`adopt` 无改动时先打这一行再打报告）。`reopen` 对已开放项：目标状态相同是无操作，`--status` 换另一个开放状态则更新单元格。`rename` 只有索引摘要、正文标题、归档标题都等于目标时才是无操作；相同摘要也能修复其他副本漂移（第十七轮）。`close` 拒绝「表格单元格无法表示」的判据（反斜杠紧邻竖线，exit 2，不写）。读命令在 `check` 有 error 时退出码不变，但 stderr 加 `note: 'issuemd check' reports N error(s) …`（N 是 `check` 的全部 error 数），`--json` 顶层带 `diagnostics.errors`；`show --json` 的 `--label` 错误时 stdout 为空。`list --json --with-body` 的 closed 项带 `criteriaSource: "table"`。

退出码：0 成功 / 1 没有这条 issue 或空结果 / 2 用法或 I/O / 3 校验失败 / **4 E130 并发改动或 `--if-unchanged` 不符（可重试）**。

## 架构要点（改之前必须知道）

- **`src/io.ts`** —— **不要改**。原子写、快照复核、BOM/行尾/尾换行/权限位。符号链接在 CLI 层（`loadWritable`）解析成真实路径再交给 io；硬链接数也在 CLI 层 `lstat`。**写锁也在 CLI 层**：`commit()` 与 adopt 都经 `lockedWrite(loaded.path, …)` 调 `writeAtomically`，新写路径不要直接调 `writeAtomically`。
- **`src/cli.ts`**：
  - `COMMANDS` 表是命令与选项的唯一来源：`run()` 用它拒绝越界选项、生成全局与 `<cmd> --help`。新增命令/选项要同时进 `COMMANDS`、`OPTION_HELP`、`OPTIONS`。`OPTION_HELP` 文案里别写别的命令专属的选项名（`close --help` 有用例断言不出现 `--json`）。
  - 写命令共享 `commit()`。候选内容经 `terminate`、`joinDocument`、`parseLedger`、`checkParsedLedger` 后，按 multiset 拒绝新增 error。`new` 在同一候选解析结果上通过 `validateCandidate` 查占号。`tolerate` 专用于 `split` 按原行覆盖编号放行细分的 E102。校验完成后，dry-run 打印 diff 与 snapshot，真实写入通过 `lockedWrite` 原子替换。E130 返回 exit 4，有硬链接时提示原路径和其他链接可能看到不同内容。
  - `cmdSplit` **不补正文骨架**（第十三轮，dogfood #64/#70）：拆行后按原来的 body 集合算 `missing`，不插入任何骨架；缺正文的号继续 E102，stderr 点名并提示 `issuemd body`。整段循环没有 `parseLedger`，性能与 `check` 同量级。
  - `Loaded = { doc, lines, path, links, snapshot }`。**`--if-unchanged` 在 `loadWritable(file, expected)` 里、刚读完文件时比对**，所以任何命令逻辑（「已关闭」之类）之前就 exit 4。所有写命令经 `openLedger(file, v["if-unchanged"])` 或（adopt）直接 `loadWritable(file, v["if-unchanged"])` 读文件；新写命令必须照做。
  - `snapshotOf(text)` = sha256 前 16 位十六进制。写路径对 `joinDocument(lines, doc)`、读路径对 `readFileSync(file, "utf8")` 求值；两者对合法 UTF-8 文件逐字节相同（BOM、CRLF、无尾换行都保留）。`run()` 校验格式（16 位小写十六进制），不对就 exit 2。
  - 插入正文块用 `insertBlock`（两侧恰好一个空行）；`close --keep-body` 的归档插入仍是 `insertLines` + 手动前导空行——`reopen` 的逐字节还原依赖它，别改成 insertBlock。
  - `cmdClose` 的判据规则：`--criteria` > `--no-criteria` > `--criteria-from-body`（空则拒）> 正文自动提升 > `--keep-body` 允许空 > 否则 exit 2。`--criteria` 先 `unescapeCell`（与标题同约定）；晋升前做 `unescapeCell(escapeCell(criteria)) === criteria` 往返检查，表格表示不了「反斜杠紧邻竖线」时 **exit 2 不写**（第十四轮，A1）。
  - `cmdNew`：先查重复摘要（只比开放行，`summaryKey` 归一），再取号；成功后 stdout 是编号（只在非 dry-run 时替换 `commit()` 的空 stdout）。`cmdRename` 同样查重复摘要（排除自己那一行；目标是已关闭项时不查）；若目标摘要等于表格摘要则绕过重复检查，但仍构造候选内容，让 `commit()` 判定整体字节是否无变化，从而修复正文标题/归档标题漂移，同时保留已一致的转义写法（第十七轮）。
  - `titleProblem()` = 空标题（第十二轮）+ 计数后缀（`countSuffix`，E121）+ 结尾 `#`；`new`/`rename` 用于输入，`reopen` 用于已关闭行的旧摘要。
  - `readOnlyRefusal()` 在 `commit()` 与 adopt 的写入前各调一次（`accessSync W_OK`）。
  - `missingIssue(verb, id)` / `badIdText()`：写命令的「没有这条」走 stderr；`show` 仍用 stdout 的 `(no such issue: N)`。`badIdText` 遇到多号形状（`30, 31`，`parseIds` 得到多个 span）时点名这些号并指向 `list --expand`（第十三轮，dogfood #71）。
  - 读命令的一致性 helper（第十三轮）：`structureNote(errors, knownLines)` / `diagnosticsField(errors)`。`cmdList` / `cmdCounts` / `cmdShow` 各跑一次 `checkLedger`；stderr 的 note 与 `--json` 的 `diagnostics` 都只在有 error 时出现。**N 是 `check` 的全部 error 数**（第十四轮：不因错误都在不可读行上而整体抑制）；`known` 只用于挑「first」，逐行细节仍由 `unreadableNote` / `diagnostics` 给出。`cmdShow` 的 `withNote` 现在拼 `structureNote + inheritedNote + twinNote`，查无此号的分支也拼 `structureNote`。
  - `list --with-body`（第十三轮 / 第十七轮）：`withBody(ledger, issue, index)` 在 `ledger-read.ts`，与 `viewIssue` 同源解析兄弟号正文（含区间行内部号，`bodyFrom` 标明）；必须配 `--json`，否则 exit 2。`cmdList` 按本次输出 ID 构造一次 `indexWithBody(ledger, issues, blocks)`，不展开未请求的区间编号；区间正文回退按 suffix + ID 二分取候选，并按行缓存，exact body 始终优先。显式同号行索引阻止错误借正文；扩大行序仍与 `findRow` 一致（#81/#82 复审修复）。两条读取路径都把正文块切片后调 `labelsIn`/`labelBlock`/`extractCriteria`。
  - `readBodyFile` 剥 BOM 与开头空行，拒绝 fence 外的 `KEPT_BODY_VERSION` / `KEPT_BODY_START` / `KEPT_BODY_END`。新归档带 version 标记，reopen 按 start/end 标记间的原行恢复；legacy archive 不按新标记猜边界，全部内容（含字面标记和旧 provenance note）保留进恢复的正文。
- **`src/ledger-edit.ts`**：
  - `escapeCell` / `unescapeCell`：竖线前反斜杠为奇数才算已转义，与 `ledger.ts` 的 `splitCells` 读法一致。标题输入用 `unescapeCell` 归一，别再写 `.replace(/\\\|/g, "|")`。
  - `extractCriteria()` 合并所有非空 `**验收判据**` 块（去重，`joinClauses` 连接：前段以 `；`/`;` 结尾时不再加 `；`）；close 提升与 `show --json criteria` 都走它。`labelName()` 把 `**验收判据：**` 归一成 `验收判据`，labelBlock / labelsIn / W206 都用它。
  - `labelBlock()` 是唯一的标签解析：从 `**标签**` 行到下一个标签行或标题；空行、列表、fence 内容都属于它。**fence 内与本标签同名的标签行不算内容**（第十三轮，dogfood #61；只跳同名标签，Gherkin 的 `**Given**` 仍是判据——复审(16) 4）；块内 fence 允许任意缩进（`fencedLines(own, Infinity)`），列表项里的示例也能识别。fence 里的普通内容（`npm test`）仍算判据。`findLabel`、`extractCriteria`、`show --json labels` 都走它。
  - 归档格式常量：`archiveHeading()`、`ARCHIVE_HEADING`、`KEPT_BODY_VERSION`、`KEPT_BODY_START`、`KEPT_BODY_END`。close / adopt / reopen / rename / check 共用，改格式只改这里，并跑 `keep-body round trip`。
  - `ledger-edit` 与 `ledger-check` 互相 import（只在函数里用对方，模块初始化时不能用）。
- **`src/ledger.ts`**：
  - `parseLedger` 的 `unreadable: UnreadableRow[]`：E108/E109 丢掉的表行，**以及 E124 的「游离行」**（`table: "stray"`）。下游（`maxIssueId`、`new --id` 撞号、`show` exit 3、`unreadableNote`、`list --json unreadableRows`）都靠它，所以 E124 行自动被保留编号。
  - `strayRows()`（#52）：台账表小节名下只把 `tableHeader` + `mappingFor` 接受的表作为 E124/unreadable；其他小节按 W225 / cited 规则处理。`怎么用`、`状态口径`、第一个 `索引`/`已关闭` 受控节跳过。`正文`/`附录` 不被当作正式 issue 表，但可见、非注释、带分隔行的引用型表行进入 cited、不报 W225（第十七轮 #84）。H1 与第一个 H2 之间的表不算。
  - `isTableSection`（台账表小节名正则）、**`mappingFor`（issue 表的列映射）**、**`tableHeader`（首行是不是表头）**、`isStatusWord` 都定义在这里，adopt 从这里 import。改其中任何一个都要同时看 check 与 adopt 两边。
  - `tableHeader(rows, synthetic)`（第十一轮）：首行不含数字 → 表头；首行下不是分隔行 → 无表头；`synthetic`（adopt 的 `fixSeparators` 自己补的分隔行）→ 有以数字开头的格就是数据（旧规则）；真实分隔行 → 表头，除非首行是 issue 行：首格是编号且其余格有非数字文字（`issueLike`），并且第二格是状态词 / 分隔行下没有行 / 下面每行都 `issueLike`。统计表（`| 2026 | 开放 | 关闭 |` 下接纯数字行）因此仍是表头。
  - `strayRows` 口径（第十一轮 + 第十七轮）：第一个 `索引`/`已关闭` 是规范表；`怎么用`/`状态口径` 是受控块；这些不按外来表处理。`正文`/`附录` 保持自由格式，只把可见、非注释、带分隔行的 issue 形表编号记入 `cited`，不报 W225、不入 `unreadable`。其他小节下按既有 W225 识别规则：真实分隔行，且表头含 id + 摘要/标题，或只有两列含 id，或表头位置是 issue 行；ID+状态无摘要列则只对状态格为默认词的行占号。
  - `parseLedger().cited`：外来表及 `正文`/`附录` 自由格式表里的引用编号，**不进 `unreadable`**（否则读命令会说「结果不完整」、`show` exit 3）。`cmdNew`（取号逐个跳过、`--id` 撞号 exit 2）、`cmdShow`（miss 时 stderr 提示）和 `list --json` 的 `citedRows` 用它。库导出的 `maxIssueId` 不看它。
  - **`countSuffix` / `stripCountSuffixes`**（第十二轮）：「标题末尾的计数」唯一定义。4 位 19xx/20xx 年份不算；全角数字算；整个标题只是 `（3）` 不算。调用方负责先去掉 `#` 标记、ATX 结尾 `#`、`Issue N:` 前缀：E121（ledger-check 对 Issue 标题取冒号后）、`titleProblem`（cli）、`stripCounts`（adopt，反复剥）、adopt 对开放行摘要也剥。
- **`src/ledger-check.ts`**：`PRIORITIES`、`summaryKey`（W212 的 NFKC/大小写/**删除全部空白**——第十三轮，dogfood #65）、`checkHashes` 区分 pinned（W202）与仅校验（判据列，给 W240 用）；`checkAppendix` 出 W250/W251/W252/W253。**W261**（第十三轮）：开放项正文没有非空 `验收判据` → warning，已关闭项不判（判据在表格列）；只含一条 HTML 注释的块不算非空（第十四轮）。`--strict` 仍只豁免 W250。
- **`src/ledger-read.ts`**：`ListedIssue` 带 `ids`/`count`；`expandIssues`（上限 10 万）；`viewIssue` 带 `labels`、`criteriaSource`，借正文用与 `withBody` 同一个 `covers`（区间内部号也算，第十四轮）；**`body.id` / `body.inherited` / `criteriaFrom`** 标明借用兄弟号正文（第十三轮，dogfood #69）；`withBody` 给 `list --json --with-body`（#67）。批量路径由 `indexWithBody()` 一次建立 row/id、正文块和显式行索引，再给每个 issue 复用；区间 fallback 按 owner id 二分查找，重叠独立行不得借正文（第十七轮 #82）。closed 项补 `criteriaSource: "table"`（第十四轮）。
- **`src/statuses.ts`**：默认状态词表 `STATUS_CLASSES`（第十一轮从 ledger-check 移出，ledger.ts 要用且不能与 ledger-check 循环引用）；`ledger-check` 仍 re-export。
- **`src/adopt.ts`**（改前读完它）：
  - `pipeBlocks(lines, sections, synthetic)`：表头走 `tableHeader`，`synthetic` 是 `fixSeparators` 补分隔行的行号集合。无表头宽 3 的块带 `rowStatus`：`rowsOf` 逐行判断，第二格是精确状态词的行按 `# | 状态 | 摘要`，其余按 `# | 摘要 | 判据`。
  - W225 的 `cited-table` 决定不在 adopt() 里产生，而在 `cmdAdopt` 对输出跑 check 后补上（早退路径也有）；报告因此在 check 之后渲染。
  - 开头：输入 `check` 0 error 且无 W220 → 原样返回。E124 是 error，所以「规范骨架 + 旧表」的混合文件会走完整转换。
  - `demoteHeadings`（第十二轮）：只在正文块里把 H4–H6 降级——从 `Issue` 标题（H1–H3，行首 0–3 空格）到下一个同级或更高级标题。旧 cafe 是 `## Issue N:` + `### 期望` + `####`，所以不能写成「下一个 H1–H3 结束」。
  - `stripCounts` 现在返回 `renames`（被改写的标题行 + 原名/新名，输入坐标）。`adopt()` 用 `separated.origin` 把它映射到输出坐标：报告里的「去掉标题里的（N）计数」点名每一处（**报告里标 `源 L…`**，因为此时输出行号还没定——复审(16) 3）；`foreign-section` 的消息据此区分「原样移入附录」与「标题去掉计数后移入附录」，H2 另加「以原级别 H2 并入附录」（第十三轮，dogfood #72）。
  - 开放项摘要计数（第十三轮，dogfood #73）：**先按原始摘要与原始正文标题比**（`headingTitleOf(originalTextAt(body.line))` 取 stripCounts 前的标题）。两侧相同 → 静默剥；**只有摘要带计数**且剥后相同 → `summary-count-stripped` 决定（带 id 与新旧值）；两侧都带计数时比较归一化后的计数值：同值静默、不同值才是 `open-title-conflict`；只在正文标题上的计数由 `stripCounts` 报告，不产生摘要决定（复审(16) 1/2）。别再把「先剥所有开放摘要、再判冲突」写回来——那会把真漂移吞掉。
  - 早退文案（第十三轮）：有 W225 警告时写「结构合法（check 0 error）；另有 N 张表按 W225 原样保留、不迁移，无需转换」，没有 W225 时仍写「已是规范台账」。无改动时真运行也先打 `(no changes)` 再打报告（第十四轮，A5）。
  - 正文标题与摘要的比较一律先 `unescapeCell(title)`：E106、adopt 的 `open-title-conflict`、`sync --titles`（第十二轮）。
  - `layoutLines`：被消费的表块的表头/分隔行，**加上表格小节里只有表头+分隔行的空表**（#52：混合文件里规范表是空的，以前会被当成说明文字复制进附录）。
  - `Row` 有 `criteria`（真判据）与 `extras`（附加列、溢出格、`原状态：X`）两个字段，**不要再把 extras 拼进 criteria**：开放项 extras 进 `**原表格判据**`，已关闭行在输出表时才拼成「判据；附加列」。`Row.overflow` 记溢出格数，`rawStatus` 记去格式前的状态格。
  - 开放正文组装：每个开放行按 `parseIds` 逐号生成 `bodyEntries`（已有正文或骨架），最后全体 `compareIds` 排序再展开；索引表行仍用 `sortedOpen`。
  - `movedBodyLines`：被搬进正文/归档的 `### Issue N:` 块，在 H1 说明与外来小节的逐字副本里跳过。`topBodyLines`：首个 H2 之前、且是 `bodyById` 选中的那份正文，在 H1 说明与前言里跳过（没选中的同号副本留原处转义）。`appendixBodies`：输入附录里的正文块，不参与挂载，原地改标题。
  - 列映射 `mappingFor`、状态优先级、保留规则、**守恒守卫**（逐行文本 + 编号集合）同前：新增任何「重建」逻辑时，要么把行复制到输出，要么把它加进 `regenerated`（= `rowLines` ∪ `layoutLines`）。
- **`src/write.ts`**：Myers 行级 diff + 3 行上下文多 hunk。`unifiedDiff(old, next, path, finalNewline, eol, bom)`：无尾换行时末行后加 `\ No newline at end of file`，只在一侧是末行的上下文行拆成 -/+，这样 `patch` 能应用。
- **`src/cli.ts` `openFailure`**：`loadWritable` 的读入异常；io 的「E130 file changed while being read」→ exit 4，其余 exit 2。
- **`scripts/build.mjs [--out DIR]`**：`tsc --outDir .<DIR>-staging` → chmod 755 bin → rename 换入。默认 `dist`；`npm test` 用 `--out .dist-test`。类型错误时目标目录不变、`npm test` 停在 build。
- **`tests/built.ts`**：测试里执行 CLI / 导入编译产物一律用 `built("bin/issuemd.js")` 之类（默认 `.dist-test`，可用 `ISSUEMD_BUILD_DIR` 覆盖）。**测试里不要再写 `../dist/`**。打包测试只校验 manifest（`files` 含 `dist`、`bin`/`exports` 指向 `dist/…`）加测试产物本身。

## 实现时踩过的决定（照直觉改会出错）

1. `--keep-body` 归档不是 `### Issue N`（E123）；先删正文块、再重新 parse 定位附录；删索引行前再 parse。
2. 多编号行 / 区间行 + per-id 命令 = exit 2，统一走 `perIdRefusal`（指向 `split`）。
3. 写入门禁基线是 `checkLedger` 的完整诊断集，按计数比对。
4. id 是 `\d+[a-z]?`，`2` ≠ `2a`；查正文、插正文、排序都用完整 id。
5. fence 内皆非数据；受控块 marker 必须在自己的小节内。
6. `replaceCell` 按原文拼接；`escapeCell` 不二次转义。
7. 正文块按编号升序插入（`bodyInsertAt`）。
8. `--strict` 只豁免 W250。
9. adopt 的宽度推断只在台账表格小节内可信；保留内容不重排，只做必要转义/降级。
10. `adopt --dry-run --report` 会写报告，但 `--report` 不能是台账本身、不能覆盖非 adopt 报告的已有文件。
11. adopt 的捷径条件含「无 W220」：未声明状态词要走完整转换以便报告 `unknown-status`。
12. `list --status` 的值若在台账里真实出现（即使不在词表），允许——这是查拼错状态行的办法。
13. W202 判据列识别靠「已关闭行的最后一个原始单元格」，不是 `row.criteria`。
14. adopt 里表格小节下的 `### Issue N:` 是**正文块**：section-prose 循环用 `bodyStarts` 跳过它（#50）。
15. adopt 守恒有两层：逐行文本守卫 + 编号集合守卫；通过时 `changes` 里写 `守恒自检：issue N → N…`。
16. W253 只报「第二份」；开放项的第一份归档仍归 W252，不双报。
17. E124 是 **error** 而不是 warning：只有这样 adopt 才不走「已合规」捷径、`--strict` 之外的普通 `check` 也会失败。它的编号走 `unreadable`，不进 `rows`——进 `rows` 会让 `list`/`close` 把游离行当正常行改写，而它不在规范表里。
18. `--if-unchanged` 的比对点在读入处，不在 `commit()`：放在 `commit()` 时，文件被改后命令可能先因「已关闭」等原因 exit 2，调用方就分不清是并发还是自己错了。
19. `new` 的重复摘要拒绝发生在任何改动之前，`--dry-run` 也同样拒绝；只比开放行（以 `并入` 关闭的重复项不挡新建）。
20. 「首行是不是表头」不能简单地按「有没有以数字开头的格」判断：adopt 自己补分隔行后，无表头表的首个数据行就在分隔行上面（要当数据）；而真实的统计表、年份表头（`| 2024 | 2025 |`）要当表头。所以 `tableHeader` 区分 `synthetic`，真实分隔行上只认明显的 issue 行（第十一轮复审(12)、黑盒 3 来回修过两次）。
21. W225 的编号放在 `cited` 而不是 `unreadable`：`unreadable` 会让读命令说结果不完整、`show` exit 3，叙述表不该有这种后果。
22. 默认取号对 `cited` 逐个跳过，不是取最大值：错误码表里的 500 不能把下一个 issue 推到 501。
23. 标题计数判定只有 `countSuffix` 一处；新加任何「看标题末尾数字」的逻辑都调它，并且先剥掉 `#`、ATX 结尾 `#`、`Issue N:` 前缀——否则 check 与 adopt 又会互相指认（第十二轮复审(14) 1、黑盒 D2）。
24. 改 adopt 的机械改写（降级、剥计数、补分隔行）后，除了 fixture，还要拿 `../cafe_dogfooding` 的 git 历史版本对比新旧 build 的 adopt 输出：第十二轮 D4 的第一版修法只有在 cafe 历史版本上才暴露。
25. 标题正则要认 CommonMark 的 0–3 空格缩进与制表符（`scan` 就是这么读的），否则 check 看得见的标题 adopt 看不见（复审(15) 1）。
26. `split` 不能替缺正文的号造骨架：E102 会因此消失（或变成 W212），一次合法写让 `check` 变宽松。缺正文就让它继续报，stderr 点名，让调用方用 `body` 决定写什么（第十三轮 #64）。
27. 写命令的「无改动」必须与 `--dry-run` 同词：stdout `(no changes)`。重试的调用方靠它区分「已经改过」与「刚才改成功」；`new` 的编号输出不受影响（第十三轮 #66）。
28. 读命令不能对 `check` 有 error 的台账保持沉默：stderr note + JSON `diagnostics`，但退出码不变——读一份坏台账去修它是正当用法（第十三轮 #63）。
29. `show` 的历史回退（多号行只在首号写正文）可以保留，但必须标明归属（`body.id` / `inherited` / `criteriaFrom`）。不标明就是与 `check` 的 E102 互相矛盾（第十三轮 #69）。
30. adopt 的「剥计数」不能先于「判冲突」：判断必须看 stripCounts 之前的原文标题。两侧同计数才静默；单侧带计数要被看见；计数不同是冲突（第十三轮 #73）。
31. 外来 H2 搬进附录**不要降级成 H3**：降级后它里面的表不再处于非台账小节名下，W225 消失、编号不再保留（第十三轮实测会让 `#56/#57` 的占用回退）。报告写「以原级别 H2 并入附录」即可。
32. 单元格的转义模型（`splitCells`/`escapeCell`）只能表示「字面竖线」和「偶数个反斜杠 + 竖线」；「奇数个反斜杠紧邻竖线」不可表示。把正文/用户文本写进单元格的路径必须先做往返检查，表示不了就拒绝，不能照写（第十四轮 close）。
33. 读命令的 check note 的 N 必须是 `check` 的总 error 数；不可读行只是细节，不是抑制整条 note 的理由（第十四轮）。
34. 区间行的正文归属必须在 `viewIssue` 与 `withBody` 用同一条 `covers` 规则，否则两个读命令互相矛盾（第十四轮）。
35. diff 要能应用到原始字节：BOM 属于首行，`unifiedDiff` 必须把它带上（第十四轮）。
36. 标题计数检查不能受 E120 门禁影响：`## 已关闭（3）` 既缺小节又有计数，两个都要报（第十四轮）。
37. `(no changes)` 契约对 `adopt` 与它的 `--dry-run` 同样适用：真运行先打一行再打报告（第十四轮）。

## 已完成的审查与验证

- 回归用例：`src/dogfood.test.ts`（按 dogfooding 编号分组；第九轮自测的用例以 `probe:` 开头，在文件末尾）、`src/round13.test.ts`（第十三轮，按 #61–#73 分组）、`src/round14.test.ts`（第十四轮黑盒发现）、`src/ledger-verbs.test.ts`、`src/write.test.ts`、`tests/bin.test.ts`（bin 执行位、FIFO 驱动的真实并发 → exit 4、打包 manifest）。
- 第八轮手工验证：`npm test` 前后 `dist/` 与 `dist/bin/issuemd.js` 的 inode + mtime 不变；故意制造类型错误时 `npm test` exit 1 且 `.dist-test` 不含残留；`npm pack --dry-run` 不含 `.dist-test`。
- 第八轮末尾派了独立 subagent 复审本轮 diff，结论见最后一节「第八轮复审」。

## 仍然接受的已知项

- **Legacy 归档没有版本标记时只能按 H3/最后可见 end marker 取边界**（第二十轮）：如果旧归档正文里恰好出现 `<!-- issuemd:kept-body:end -->`，`reopen` 会把它当成末行边界，后面的字面内容留在附录而不是被恢复。新归档带 `kept-body:v2` 标记，不受影响。手工修复方式是把那行放进 fence 或改成实体写法；不要再去猜 legacy 内容，猜测会删掉真实正文。
- **W261 会让历史台账的 `--strict` 变红**（第十三轮）：三份真实台账分别有 5 / 1 / 20 条开放项没有非空 `验收判据`（`check` 仍是 0 error）。这是「每条 issue 都应可验证」的直接代价；若下一轮觉得太吵，可讨论把 W261 收进一个只在 `--strict` 下启用的子级开关，但不要静默删掉它——空骨架正是 #62 的病灶。
- **摘要查重把「所有空白差异」当同一条**（第十三轮 #65）：`支持 IE11` / `支持 IE 11`、`Fix CSV` / `FixCSV` 会被 `new` 拒绝并报 W212。中文标题里空格不承载语义，英文里去掉空格也不是另一种写法，所以接受；真需要并存的用 `--allow-duplicate-title`。
- **读命令的 `diagnostics.errors` 与 error 数同长**：误把整份台账写成坏表时，`list --json` 会带很多条（与 `check --json` 一致）。消费者应按 `code`/`id` 自行截断。
- **`split` 对缺正文的开放区间会让 `check` 保持红色**（第十三轮 #64）：区间行原本只报第一个缺失号，拆开后逐号 E102；写入门禁对这同一些 id 的 E102 放行（`commit(..., tolerate)`），因此 split 之后 `check` 仍 exit 3，直到补齐正文。
- **写命令的 `(no changes)` 是一个输出契约变化**（第十三轮 #66）：以前无改动的 `status`/`priority`/`rename`/`body`/`sync` 是零 stdout，现在是一行 `(no changes)`；依赖「stdout 为空」判断的脚本需要调整。
- **外来 H2 进附录仍保持 H2**（第十三轮 #72）：报告会写「以原级别 H2 并入附录」，但 `## 附录` 之后的下一个 H2 在结构上会结束附录小节（`checkAppendix` 也只扫到那里）。不降级是刻意的——降级会破坏 W225 的编号占用。
- `list --json --with-body` 只给开放项补 `labels`/`criteria`（已关闭项本来就有判据列）；兄弟号正文用 `bodyFrom` 标明来源，不复制成自己的。
- `scan` 的标题扫描仍只认 0–3 空格缩进的 fence（`scan.ts` 顶部文档化的取舍）。列表项里缩进 4+ 的 fence 现在对判据/标签识别有效（`fencedLines` 的 `maxIndent` 参数），但其中的 `# 标题` 仍可能被当成真标题——这是扫描器的旧限制，不在第十三轮范围内。
- 原子替换的竞态：issuemd 写者之间已由写锁串行化（第十轮）；**非 issuemd 的写者**（编辑器）在复核与 rename 之间改文件仍会被覆盖（窗口极小）。
- 读命令把非法 UTF-8 解码成 U+FFFD（只影响输出；这类文件写命令本来就拒绝，所以 snapshot 不一致无影响）。
- W202 不把 7–39 位纯数字当 hash（会漏掉约 3.7% 的纯数字短 hash）。
- `adopt` 对已经保留进附录的外来小节重跑时会再报 `foreign-section`。
- adopt 宽度 2 的 `| # | 说明 |` 把「说明」当摘要；需要更好摘要时人工 `rename`。
- `build` 换入时两次 rename 之间有微秒级窗口没有目标目录。
- 写锁只串行化「复核 + rename」，不排队：并发冲突仍是 exit 4 + 调用方重试。锁残留（进程被 SIGKILL 于毫秒级窗口内）由下一个写者按 pid/30 s 接管；两个写者同时判定残留时理论上可能互删对方新锁（极罕见）。
- 附录以空行结尾时，`close --keep-body` 的归档前会多一个空行（改它会破坏 close+reopen 逐字节还原）。
- adopt 守恒守卫的局限：同号的两个正文块会被拒；以「文本集合」比对，测不出「丢了一行、但同样文字别处还有」。
- diff 超过 2000 步编辑时退化为一整块 -/+（正确但粗）。
- E124 的小节判定沿用 `isTableSection` 正则（含 `总览`/`open`/`issues?`），像 `## Open questions` 下的「首格是数字、宽 2–5、无表头」的管道块、`## 总览` 下的错误码表、`## 状态总览` 下首格是数字且有文字的统计表会被报——真实台账里没有出现过；需要时把正则收紧（adopt 用同一个函数，自动同步）。
- adopt 不展开 >1000 号的开放区间，于是这类区间行没有正文 → 转换后 E102，adopt 拒写（旧行为）。
- 无分隔行、首行像表头（`| 负责人2 | 甲 | 乙 |`）的块：check 与 adopt 都当成非 issue 表；在台账表小节下仍报 E122，adopt 说「没有可迁移的行」，需人工补分隔行或改表头。
- W225 表里的编号**占用**（第十一轮改判）：叙述性的 `| # | 步骤 |`、`| 编号 | 说明 |`（错误码）也会报 W225、占用编号；默认取号只是逐个跳过它们。`变更记录` 下的 `| # | 状态 | 说明 |`（三列、无摘要列）有意不报。
- 只有管道行、没有分隔行的块不算表：非台账小节里不报 W225；台账表小节里仍按无表头表报 E124（adopt 会补分隔行迁移）。
- 被 `7a` 占用时 `new --id 7` 照写（`7` ≠ `7a`），默认取号按数字最大值跳到 8——与规范行一致，不是缺陷。
- `close --keep-body` 在没有 `## 附录` 的台账上会新建附录；`reopen` 不删它（不知道附录是不是 close 建的），往返后多出 `## 附录`。
- reopen / body 会把原文里「正文块前缺空行」「正文末尾多个空行」规范成恰好一个空行（只改空白）。
- adopt 转换失败时，对重建的表行 error 只能给 `source line unknown (converted L…)`。
- W253 只扫 `## 附录` 内；旧版 adopt 留在附录之后外来 H2 里的转义正文副本不报（第九轮起 adopt 不再产生）。
- 英文表头（`| ID | Status | Title |`）adopt 不认，整表进附录（`foreign-section`，有报告）。
- 结构已坏的台账（E103/E112）上 `check` 头部的分状态计数可能对不上总数；开放表里有未声明状态（W220）或关闭类状态（E112）时，`counts` 的括号里只列默认开放状态词，同样加不出总数。
- 年份与计数只按数值区分（第十二轮 Q1）：`## 已关闭（2013）` 不报 E121；`（1894）` 报。`⑵` 这类带圈/括号数字字符不算计数。
- `check` 不报空摘要 / 空正文标题（第十二轮 Q4）；adopt 不会再制造它们，`reopen` 拒绝。
- `new`/`rename` 把标题空白（含 U+3000）折叠成一个半角空格（第十二轮 Q3）。
- `sync --titles` 因「会引入 E121」拒绝时 exit 3（写入门禁），`new`/`rename` 对同一规则是 exit 2。
- W225 表里超出安全整数的编号（`99999999999999999999`）既不进 `citedRows`，也不报 E109；kept-row 进附录时行首 `|` 被转义（`\| 备注 | x |`；黑盒指出「不严格是按原文」，未核实是否有意，下一轮可查 `neutralizePreserved`）。
- 正文里的 setext 标题（`文字` + `===`）让 adopt 以 E110 自拒（旧行为）；同一编号两份正文块被守恒守卫拒绝（旧行为）。
- 游离行（E124）首格解析不出编号时整行不报（无法判断它是 issue）；`new` 的重复摘要检查只看规范开放表，不看游离行——有 E124 的台账本来就该先 `adopt`。
- **表格单元格表示不了「奇数个反斜杠紧邻竖线」**（第十四轮）：`close` 晋升这种判据时 exit 2 不写；`--keep-body --no-criteria` 把正文原样留在附录是逃生口。这是 `splitCells`/`escapeCell` 的模型限制，改它要连带改所有单元格的解码规则（迁移风险大，未做）。
- **`list --expand` 保持表格行序**（第十四轮）：文档只承诺「一个 id 一行」；`100, 99` 展开为 `100`、`99`，行在它所在的位置展开。要排序的话是独立的小改动。
- **snapshot 是原始字节的 SHA-256 前 16 位**（第十四轮）：LF/CRLF/BOM/无尾换行是不同文件、不同 snapshot；同一文件内 `check`/读命令/写命令 dry-run 一致，`--if-unchanged` 用错编码的 token 会 exit 4（保守且安全）。
- **`list --json --with-body` 在缺判据/缺正文时省略 `criteria`/`criteriaSource`/`labels`**（第十四轮）：与 `show --json` 同口径；消费者按键是否存在判断。

## 还没做 / 仅供参考

- spec §14 的 Q2（`adopt --prefer` 信息丢失）与 Q5（第二套状态词）：用户明确不做，需要时先 brainstorming。
- #46 的独立 `adopt --verify=<原文件>` 与 `check` 的「附录重复段落」warning：未做。
- #18 的写命令 `--json`：未做（写锁第十轮已做，见上）。

## 验收与命令

```bash
npm run typecheck                       # 提交前配合受影响的定向测试；CLI 黑盒需要先 build --out .dist-test
TZ=UTC npm test                         # 本地仅在合入 main 后或 release 前按需一次；只写 .dist-test/
npm run build                           # 合入 main 后更新 dist/（全局 issuemd 用它）
node dist/bin/issuemd.js check fixtures/canonical-clean.md   # 0 errors, 0 warnings
node dist/bin/issuemd.js check TEMPLATE.md                   # 0 errors, 0 warnings
node dist/bin/issuemd.js list fixtures/canonical-clean.md --closed --json   # 带 snapshot；每项带 ids/count；issueCount = 17
node dist/bin/issuemd.js list fixtures/canonical-clean.md --json --with-body  # 每项带 labels / criteria，同一 snapshot
node dist/bin/issuemd.js close --help                        # 只列 close 的选项（含 --if-unchanged）
node dist/bin/issuemd.js list fixtures/canonical-clean.md --title x; echo $?   # 2
node dist/bin/issuemd.js status fixtures/canonical-clean.md 2 未决 | cat       # (no changes)，exit 0
node dist/bin/issuemd.js check ../issuemd_dogfooding/issue-20261124.md | tail -1   # 0 errors, 8 warnings（W261 5 条，见已知项）
node dist/bin/issuemd.js check ../orca_archived_files/issue-20261023.md | tail -1   # 0 errors, 158 warnings
node dist/bin/issuemd.js adopt fixtures/canonical-clean.md | head -1          # (no changes) 后接报告
node dist/bin/issuemd.js show fixtures/canonical-clean.md 2 --json --label 不存在 >/dev/null; echo $?   # stdout 空，1
ls -l dist/bin/issuemd.js                                    # -rwxr-xr-x
npm pack --dry-run --ignore-scripts   # 含 TEMPLATE.md、THIRD_PARTY_NOTICES.md、SKILL.md、dist/*.d.ts；不含 scripts/、.dist-test
```

写新命令时的自检清单：进 `COMMANDS`（写命令带上 `dry-run` 与 `if-unchanged`）；经 `openLedger(file, v["if-unchanged"])` 读文件；`--dry-run` 不改字节；被拒绝的写不留部分修改；无尾换行保持；BOM/CRLF 保持；写后 error 不增加；非 UTF-8 / 混合行尾 exit 2；多号行/区间走 `perIdRefusal`；插入正文用 `insertBlock`。

## 已知的坑

1. bun 的 `spawnSync({ input })` 是 socket，不是 FIFO；隐式 stdin 只认 FIFO 与普通文件，测试用真实管道。
2. `text.split("\n")` 带出 EOF 哨兵，读写的行数组要去掉尾部空串。
3. 行号在插入/删除后会变：先改一处再算下一处必须重新 `parseLedger`。
4. `--dry-run` 也跑校验：不合法的操作 dry-run 也 exit 3。
5. `adopt` 的决策行号指向转换后的文档；`sourceLine` 是源坐标；报告里 `源 L…` 表示输出里找不到。
6. zsh 下变量里的命令不分词（`I="node x.js"; $I …` 会报 no such file），批量探针用 bash 脚本。
7. 写路径读文件两遍（预检 + readDocument），另加一次 lstat/stat。
8. 把一个已跟踪文件改成「忽略 + git rm --cached」后，若在分支上提交再 checkout main 并 ff 合入，git 会**删掉工作区里的该文件**。处理这类文件时先备份到 scratch。
9. 用 python 做多处文档替换时，每处都先 `assert old in s`，否则静默不改。
10. 本机 `cp` 是交互式别名（`cp -i`），覆盖时会卡住等输入；脚本里用 `/bin/cp -f`。
11. 写测试时注意「两边都是 undefined」的假通过（`expect(a).toBe(b)` 两边都没取到值）：先断言值存在。

## 建议调用的 skill

- `superpowers:test-driven-development`：改写命令或 adopt 前先写失败用例。
- `superpowers:systematic-debugging`：行级拼接、io、「check 通过但输出不对」。
- `superpowers:requesting-code-review`：一轮结束前派独立复审。

## 第六十九轮（2026-12-08）

- **决策。** #286 保持开放。owner 本轮要求：预定工作之外多做不需判断的工作；spec 先派独立子代理审阅；每阶段一笔提交；完成后合入本地 `main`。本轮**未**授权 push（第六十八轮的授权不跨轮）。需要 owner 判断的事项改用选项框提问。
- **设计与审阅。** [第六十九轮设计](../superpowers/specs/2026-12-08-issuemd-286-round69-design.md)经独立子代理审阅（0 BLOCKER / 6 IMPORTANT / 5 NIT），处置表在文末且优先于正文；[实施计划](../superpowers/plans/2026-12-08-issuemd-286-round69.md)。审阅纠正了两处：W201 建议不只 `check` 算，`body`/issue-edit 写入的 stderr 也经 `withBodyBudget` 走同一路径（因此写动词也受益）；`candidateScope` 不能放进 `CommitOptions`（会经 spread 泄漏给写路径），改为专用 `adviceGate`。实现完成后又派了第二个子代理审查实现 diff：0 BLOCKER / 3 IMPORTANT / 5 NIT，全部是测试缺口（探针顺序没被钉住、默认运行下候选覆盖为空、不可读归档用例缺失），已补齐并逐一用变异验证；处置表在设计文末。
- **S69-1 先问归档（逐字等价）。** `archiveBodyAdvice` 的每一道关都是「拒绝 → 无建议」或「抛出 → catch → 无建议」，彼此无可观察副作用，所以重排不改答案。顺序改为：`planEvidenceMove` → 读源 → **以「其他 id 的依赖指针」探针**（该移动的帧都以 `plan.id` 为键，所以这些指针无论帧是什么都在集合里；探针拒绝对指针集单调：更多指针只会多出缺失/悬空）→ `planEvidenceCandidate` →（仅当存在本 id 的依赖指针时）完整探针 → 预留号 → 候选闸门。归档缺失/硬链接/外来头的台账（三份真实台账都是）不再建候选、不再解析、不再整册检查。新测试 `src/round69-advice.test.ts`：被阻断时 1 次检查 / 1 次解析（旧顺序 2/3，已验证旧代码失败）。
- **S69-3 `movesFreeNothing` 先证。** 每段独立时第三十八轮 §4.4 的证明已足以断定不释放预留号（`compact` 与压缩报告早就依赖它），建议路径跳过读归档预留事实与两次整册 `allocation`；写路径 `body --to-archive` 不变（它要那条 warning）。`src/round69-equivalence.test.ts`：fixtures、真实台账与 600 份生成正文（`本台账：` 声明、未闭合代码段/链接/HTML 标签、引用表行、高水位、归档散文）上「证明成立 ⇒ 无释放」；让证明提前成立的变异使其失败。`check-archive-probe`：独立段夹具归档打开 4 → 3；原用例名与断言移到证明不成立的夹具（仍 5 次打开 / 1 次整读，与第六十八轮相同）。
- **S69-2 候选只算 error。** `checkLedgerWithIndex(…, scope)`（`@internal` 位置参数）在 `"errors"` 下跳过只写 warnings/notes 的 6 个块（用 `errors-scope: skip/end` 标出）；`adviceGate` 用它，并且不再为它不读的 `sourceWarnings` 重检源台账。门禁：两种 scope 在 fixtures、真实台账、每条建议候选与 1,500 份生成台账（覆盖 E101–E133 全部 15 个码）上 errors 逐项相同；被跳过块及其调用的 ledger-check 函数（递归）不出现标识符 `errors`；`ledger.ts`/`ledger-check.ts` 之外的运行时模块不写 `.errors`。往被跳过的函数里加 error、或把 E106 挪进跳过块，都会失败（已验证）。15 份声明逐字不变（单一 return、只用条件）。
- **S69-4 `.idx` 复测（只测量，默认未改）。** 新脚本 `scripts/archive-fixture.mjs BUILD DIR [COUNT] [KB]` 生成大归档夹具（逐条 `close --criteria-from-body` 发布正文帧）；`scripts/paired-bench.mjs` 新增 `--base-env/--cand-env`，同一构建对比两种设置。113 MB / 95 帧、负载 11–15、9 轮：**索引开 vs 关**——`show` 已归档正文 138 vs 661 ms（`--json` 4.8×、文本 5.1×），`list`/`find`/`check --json`/`show` 开放正文 0.99–1.00×（无差别），输出全部逐字相同。结论：开启只在「读已归档正文」时有收益、其余无代价——建议维持默认开启（选项见「等 owner」）。
- **放弃的候选（已测）。** 压缩报告的整批预留号比较：`check --json` 的 `compaction.skipped` 依赖它，不能跳过；按计划逐个证明会改变「哪些计划被点名」的判定顺序，不做。`withBodyBudget` 复用候选解析：那份解析来自 CRLF/BOM 拼接后的内容，复用需要另一份等价证明，收益约 8% 且路径少见，不做。
- **验收（HEAD）。** typecheck；全量 `TZ=UTC npm test` **3,136 通过 / 0 失败**（261 文件）；`test-inventory` 对本轮起点 3,121 条 0 丢失（+13 新增）；`retirement-probe` 2/2；`api-probe` 15/15 + `cli.d.ts`；`parity` 254；`growth-gate` 四命令 PASS；`real-ledger-probe` 三份真实台账 + 健康归档 scratch 副本 **68/68 逐字相同**、SHA 不变、无新增 `.idx`。
- **性能（本机 macOS arm64 / Node 24.22.3，对照本轮起点 `main` 构建 `.superpowers/sdd/round69-base/build`，HEAD 上 9 轮交替，负载 11.0→11.6，只报比值）。** 真实 606 KB 台账（归档缺失）`check` **0.58×**（483 → 278 ms）；同一台账 `sync --archive-lost` 后的 scratch 副本（归档健康，建议走完整条路径）`check` **0.73×**；`body … --append --dry-run`（触发 W201 建议的写入预览）**0.74×**；`list` 0.99×、`--version` 0.99×（噪声；`--version` 的输出差异只是构建路径与复制出的基线找不到 `package.json`）；378 KB 台账（无 W201）0.94×。CPU 剖析：真实台账 `check` 568 → 285 ms，W201 建议子树 257 → 约 0 ms（被阻断时）/ 370 → 113 ms（健康归档）。**不宣称 100×。**
- **owner 裁定（本轮末，选项框）。** push 本轮；`.idx` 维持默认开启；批准测试按契约语义归并的专轮；Linux CI 现在、Windows 下一步（见「等待用户决策」58）。
- **下一步建议（按收益）。** ① `check` 剩余大项是基础台账的散文扫描（`proseScan` 约 60 ms，必须）与压缩报告的整批预留号比较（约 45 ms，输出依赖）；再往下要做「每正文一次派生全部事实」的增量框架（第六十八轮已记）。② 启动：每个命令约 40 ms 模块加载。③ 测试减量专轮（待 owner）。

## 第六十八轮（2026-12-08）

- **决策。** #286 保持开放。owner 同意切片顺序与 #277 处置；本轮临时授权完成后合入本地 `main` 并推送 `origin main` 一次（授权不跨轮）。**#277 按设计不修**：[ADR 0007](../adr/0007-external-rollback-out-of-scope.md) 记录理由（目录内基线会被一起回滚；目录外基线引入本机状态与合法恢复后的人工重设；合法恢复与回滚字节相同），`skills/issuemd/references/concurrency.md` 加了「协作目录放在版本控制/备份下」的使用约束。
- **设计与审阅。** [第六十八轮设计](../superpowers/specs/2026-12-08-issuemd-286-round68-design.md)经 1 个独立子代理审阅（0 BLOCKER / 10 IMPORTANT / 3 NIT），处置表在设计文末且优先于正文；[实施计划](../superpowers/plans/2026-12-08-issuemd-286-round68.md)。审阅改变了两件事：S68-2 的 `planEvidenceMove` 记忆化**撤销**（建议最多 3 次，只省几 ms）；「show 诊断按需」**不可行**（`show/list/counts --json` 输出整册 `diagnostics`），改做检查核心扫描算法。
- **T1 测试 kit。** `tests/kit.ts`（`canonical`、`tempDir`、`writer`、`writerInDirs`、`makeFixture`、`round42Fixtures`）取代 207 个测试文件里复制的前导样板；`src/test-fixture.ts` 删除，`tests/round42-fixtures.ts` 改为再导出。测试源码 43,183 → 42,757 行（未改任何断言）。新增 `scripts/test-inventory.mjs`：JUnit 导出「文件 > 用例」与断言数，`compare` 要求基线每条用例仍在且断言数不降（退役按注册表；`--tolerate benchmark` 放过会按负载重采样的基准用例）。
- **T2 `check` 不加载写动词。** W201 建议工厂及其依赖搬到 `src/commands/body-advice.ts`；`localDate` → `src/local-date.ts`；`expungeOperationDestination` → `src/expunge-destination.ts`（`cli.ts` 派发前就要它）。`check` 只动态加载 `body-advice`（仍含 `cli-commit` 提交闸门，审阅已指出，不宣称免提交引擎）；`tests/runtime-dependencies.test.ts` 用**精确禁集**断言它到不了写动词与其规划器。
- **T3 写动词按族拆分。** `commands/write.ts`（5,033 行）删除，拆成 `body`（1,246）、`close`（close/compact/section，1,109）、`maintenance`（sync/prune/expunge/unlock，1,116）、`issue-edit`（new/rename/status/priority/limits/reopen/split，739）、`criteria`（criteria/narrow，309）、`adopt`（220，唯一引用 `src/adopt.ts` 的模块）、`write-shared`（25 个跨族辅助，364）。`cli.ts` 每族一个懒加载器。`split` 的上限改从 `issue-id.ts` 取、`shortenNote` 移到 `cli-text.ts`，所以单条编辑不再加载 expunge/close 规划器。新门禁：每族静态图断言、每模块行数天花板（实测 +5%）。拆分用一次性 TS-API 搬移脚本完成（零回边）。
- **T4 扫描算法（逐字等价）。** `inlineCodeRanges` 用「下一个同长度反引号串」表配对（每行 O(t)，原 O(t²)）；`inlineCodeSpanEnds` 在无待决段落时跳过无反引号行（原本就是空操作）；`multilineInlineCodeRanges` 只访问开头行；HTML 标签扫描用 `indexOf` 跳到 `<`；`scanProse` 删除一个永假的二次判断（审阅 I8）。`src/scan-equivalence.test.ts` 逐字保留第六十七轮实现，对 fixtures、`ISSUEMD_REAL_LEDGERS` 指定的真实台账与 4,000 份生成文档逐项比对；每处改写的变异都会使其失败（已验证）。
- **额外。** ①`noUnusedLocals` 开启，清掉 32 个死名（未用 import、没人读的解构、`createArchive` 的只写标志、`cli-help` 每次启动读 `package.json` 却从未使用的 `VERSION`）。②`round17` 的 with-body 增长基准在负载下 3.16× 失败、单跑 1.55× 通过；重采样改为比较两档各自最快一次（负载只会加时，二次项仍约 4×）。③新脚本 `scripts/paired-bench.mjs`（A/B 交替配对，打印负载与输出是否一致）、`scripts/real-ledger-probe.mjs`（给定台账路径，固定读命令集逐字差分 + SHA + `.idx` 未增）。
- **验收（HEAD）。** typecheck（含 `noUnusedLocals`）；全量 `TZ=UTC npm test` **3,123 通过 / 0 失败**（259 文件）；`test-inventory` 对本轮起点 3,114 条 0 丢失（+7 新增）；`retirement-probe` 2/2；`api-probe` 15/15 + `cli.d.ts`；`parity` 254；`growth-gate` 四命令 PASS；`real-ledger-probe` 三份真实台账 51/51 逐字相同、SHA 不变（`issue-20261124.md` 仍为 `f48b1692…`）、无新增 `.idx`。
- **性能（本机 macOS arm64 / Node 24.22.3，对照本轮起点 `main` 构建 `.superpowers/sdd/round68-base/build`，11 轮交替，负载 8.5→17.1，只报比值）。** `check` 0.93×（606 KB）/ 0.94×（378 KB）、`show` 0.93×、`list` 0.95×、`counts` 0.98×、`--version` 0.99×；写动词 `--dry-run` 0.96–0.98×（噪声内）。同构建自比噪声 ≤8%。`list` 的 CPU 剖析里 `checkLedgerWithIndex` 约 195 → 123 ms，但墙钟被启动（node 36 ms + 模块）摊薄。**不宣称 100×。**
- **规模。** 运行时 84 文件 / 30,830 行（起点 30,650：拆分带来 7 个模块头与 import，净 +180）；测试 259 文件 / 43,022 行（起点 43,183；含新增 170 行等价测试）。
- **下一步建议（按收益）。** ①**W201 建议的增量检查**：`check` CPU 约 45% 在为最多 3 个候选台账各做一次整册 `checkParsedLedger`，而候选只改了一个正文；按「正文内容 + 该正文用到的全局上下文」记忆每正文诊断，候选检查只需重算改动的正文与全局遍。需要先枚举 `checkBodies` 读取的全局输入并写成等价证明——这是剩下唯一的大块。②测试减量：同形状分组共 41 组 / 576 行（`node` + TS AST 现算），机械改表最多省约 230 行；真正的减量要按契约语义归并，需专轮。③剩余扫描开销分散在 `checkBodies`、`proseScan`、`criteriaBoundaryHints`、`diagnosticVisibility`（各 15–45 ms），下一步是「每正文一次派生全部事实」而不是逐个函数优化。
- **等 owner。** ①`.idx` 默认值复测（owner：等机器空闲）；②Linux/Windows 验收（owner：本轮只测 macOS）；③测试减量是否接受「按契约语义归并」的专轮（每条退役仍走注册表 + 变异）。

## 第六十七轮（2026-12-08）

- **决策。** #286 保持开放。owner 本轮裁定两件事：①退役 `cli.d.ts` 逐字门禁，改成「导出名 + 种类 + 解析后签名」的门禁；②**否决** batch/常驻服务前端——agent 对单命令延迟不敏感，而跨请求复用解析必须在每请求证明文件未变，换来「基于陈旧事实写入」这一唯一不可接受的错误面。否决理由连同测量已写入本轮设计的「否决记录」，后续轮次不必重新论证。
- **设计。** [第六十七轮设计](../superpowers/specs/2026-12-08-issuemd-286-engine-consolidation-design.md)，已经 1 个独立子代理审阅（其 6 条 BLOCKER 全部落实：别名声明的形状比对、`retry` 会造成回边、`RunContext` 类型边被叶子门禁拦截、`gateCandidate` 的 `terminate()` 等价条件、`runtime-dependencies` 需识别动态 import、`S67-5` 需机器可判定）。
- **S67-1 门禁换代。** 新 `scripts/api-probe.mjs`：包根 15 份声明仍逐字比对；`cli.d.ts` 比「导出名集合 + 种类 + 解析后签名」，并**追加非导出别名声明的文本**（跟随 re-export、递归 `CommitWithArchiveOptions = CommitOptions & {…}`）。RED 取证：删掉 `CommitOptions.preserveTrailingBlanks` 后 `__commitWithArchiveForTest` 失败，干净构建 41/41。依据：`cli.d.ts` 不在 `src/index.d.ts` 递归得出的 15 份可达声明闭包内，逐字冻结实际是在冻结「实现放哪」，正是第六十二轮 S64 退回的原因。
- **S67-2 写引擎搬出（`src/cli-commit.ts`，972 行）。** 候选闸门、锁与归档发布编排、拒绝文案搬出。`src/cli-token.ts`（80 行）放 `parseIfUnchanged`/`inputDigest`/`openFailure`；新增 `retryPreview(context, …)`，让引擎不需要回边到 `cli.ts`。
- **S67-2b 预览层（`src/cli-preview.ts`，294 行）。** `ApplyMode`、`RunContext`、预览令牌/摘要、`nextCommandFor`、拒绝时回放命令的提示。**必须单独成层**：`cli.ts` 每次派发都要它们，放进引擎会让 `--version` 加载提交路径。
- **S67-3 写动词（`src/commands/write.ts`，5,033 行）。** `new/close/reopen/status/priority/rename/body/criteria/narrow/split/prune/expunge/section/sync/compact/adopt/unlock` 全部搬出，`cli.ts` 只保留 argv 解析、派发、退出码与信封。**`cli.ts` 7,125 → 369 行**；layering 棘轮 7,125 → 400。
- **S67-3b 按需加载。** `commands/write.js` 只经 `import()` 到达；测试接缝 `__commitWithArchiveForTest` 移到 `cli-test-seam.ts` 内部 `await import()`（否则 cli.ts 的 re-export 会把引擎拽回 `--version`）。三个被 cli.ts re-export 的值各自找到叶子：`REOPEN_HISTORY_LABEL` → `labels.ts`、`nextStampSeq` → `stamp-advice.ts`、`resolveExpungeDestination` → `expunge-destination.ts`。静态模块 **67 → 52**；`reopen-workflow`/`adopt`/`expunge`/`compact-workflow`/`close-workflow` 全部移出 `--version` 图。`--version` **77 → 62–66 ms**（node 自身 36 ms）。
- **S67-4 W201 候选解析复用。** `validateEvidenceMove` 已为证明预留号解析过候选；把它作为 `candidateParse` 交给 `gateCandidate`（后者只在 `candidateParse.content === content` 时复用，`terminate()` 改字节仍会重解析）。真实 606 KB 台账 `parseLedger` 32 → 30；进程内 `check` 677 → 320–340 ms。
- **S67-5 测试契约化（第一批 + 机器判定）。** 10 份同形的 `sync --fix-hashes` 用例并成一张 `test.each` 表（`review-regression.test.ts` 859 → 775 行），并把断言收紧：现在要求 `skipped W202` 行里出现原因——旧的宽松断言在「转义规则被改坏」时仍会通过，因为夹具自身文件名里就有 `escaped`。新增 `scripts/retirement-probe.mjs` + `scripts/retirements.json`：每条退役必须登记「替代用例 + 一个变异」，脚本复制工作树、施加变异、要求替代用例失败；`--self-test` 证明 harness 能分辨。本轮注册 2 条，验证 2/2。
- **门禁扩张。** `tests/runtime-dependencies.test.ts` 现在也走动态 `import()` 边（否则懒加载的模块会从环检查里消失），并新增「`commands/read.js` 的静态图不得到达 `commands/write.js`」。`tests/layering.test.ts` 学习新模块、要求它们真的导出搬走的东西。`src/skill-navigation.test.ts` 的码字扫描改为递归（W211 现在在 `src/commands/`）。
- **验收。** `npm run typecheck` 通过；全量 `TZ=UTC npm test` **3,116 通过 / 0 失败**（258 文件）；`api-probe` 41/41；`declarations` 15/15；`parity` **254/254**；`growth-gate` 四命令对 round-60 基线全 PASS；真实台账（606 KB）`check --json` 输出 md5 与 SHA 不变、0 error、无 `.idx`。
- **性能（同机 7 轮配对，本机负载 100+，只报比值）。** `--version` 0.88×、`check` 0.84×、`list` 1.07×、`show` 0.96×（对照本轮起点 `main`）。`check` 的收益全部来自候选解析复用；`list`/`show` 未变，符合预期。**不宣称 100×**——按字节/按项的 100× 已在第六十/六十一轮（稀疏归档读 100 MB → 1,798 B、68k 帧比对 18.3 s → 14.5 ms）交付。
- **规模。** 运行时 77 文件 / 30,650 行（轮次起点 67 / 30,882：7.8k 行搬动 + 6 个新叶子，净减 232 行）；测试 258 文件 / 43,129 行；`cli.ts` 369、`cli-commit.ts` 972、`cli-preview.ts` 294、`cli-token.ts` 80、`commands/write.ts` 5,033、`commands/read.ts` 982。
- **下一步建议。** ①`round*` 里 14 份同形 `fixture(text)` 的批量归并，每批都走 retirement 注册表（这是唯一能把 26.5k 行 `round*` 降下来的机器路径）；②`adopt.ts`（1,477 行）降级为子命令/脚本；③`check` 里 `roundBlocks`/`planAllOpenEvidence` 的共享（本轮 profile 显示 51 ms）；④`show` 的 220 ms 里约 100 ms 是台账诊断，可考虑按需。
- **等 owner。** Linux/Windows 验收、#277 独立可信基线、`.idx` 在真实大任务上的默认值取舍、`.idx` 的 1.07× `list` 波动是否要复测。

## 第六十二轮（2026-12-07）

- **决策。** #286 保持开放。owner 本轮要求：把 S62–S64 尽量做完，每阶段一笔 commit，完成后本地合 main 并临时授权 push 一次；遇到必须等人的事情就跳过、记在交接里；spec 先派独立子代理审阅。本轮 11 笔提交全部直线落在 `main` 上，未 rebase、无冲突。
- **测量先行（本轮起点）。** 运行时 66 文件 / 30,667 行；测试 255 文件 / 42,867 行 / 2,670 用例，其中 `round*` 145 文件 / 26,476 行（62%）；`src/cli.ts` 8,228 行。
- **S62-1 投影缓存单一计数所有者（`src/ledger-facts.ts`）。** 13 个 `WeakMap` 投影（`blank-lines`、`body-scope`×2、`close-notes`、`document-index`×2、`ledger-search`×2、`ledger`×4、`scan`）在 miss 分支调用 `noteProjection(name)`；`PROJECTIONS` 记录每个缓存所属文件。**没有把缓存物理搬进同一模块**——独立审阅指出 `ledger.ts ⇄ ledger-facts.ts` 会形成运行时环，`tests/runtime-dependencies.test.ts` 会拒绝。计数只在 `ISSUEMD_TEST_HOOKS=1` 时累积；新增门禁 `src/round45-parse-counts.test.ts` 断言一次 `check` 每个共享投影执行 **1 次**（`ISSUEMD_TEST_HOOKS=1 bun test src/round45-parse-counts.test.ts`）。
- **S62-2 W201 建议改注入。** `cmdCheck(rest, values, advice)` 接收建议工厂；`ledger-read-use-cases.inspectLedger` 不再知道 `checkBodyAdvice`。`check --archive-probe` 的 opens/fullReads 计数不变。
- **S62-3 共享层与读命令拆分。** `cli-shared.ts` 收 `OPTIONS`、`Values` 和 15 个辅助（`loadFile`、`ledgerFilePath`、`archiveForCheck`、`archiveReadThrew`、`readArchiveOrProblem`、`onceArchive`、`bodyContentEnd`、`labelKey`、`editDistance`、`suggestLabel`、`statusCategory`、`isExpunged`、`expungedRefusal`、`renameCopyHint` 的实现、`parseOccurrence`）。`RunContext` **没有**搬：它引用 `cli.ts` 的 `ApplyMode`/`ParsedIfUnchanged`，搬动会破坏叶子规则或 `cli.d.ts` 字节门禁。`src/commands/read.ts`（979 行）承载六个读动词与 `readCommands` 表。**独立审阅的处置**：B1（读模块无法完全避开 `archive-edit-plans`）→ 把禁区收窄为写事务引擎（`cli`/`adopt`/`expunge`/`compact-workflow`/`close-workflow`/`reopen-workflow`），`reliedPointers`/`planAllOpenEvidence` 允许；B2（`LedgerFacts` 环）→ 改为注册表；B3（`RunContext`）→ 不搬；B4（启动收益）→ 撤回宣称，实测不变；I6（`importsOf` 只认 `"./"`）→ 新增 `tests/read-commands.test.ts` 在**发射后的 JS** 上解析相对路径、含 `../`；I8（`BinResult` 字节）→ 仍声明在 `cli.ts`。
- **S63 写路径少一次完整解析。** `close` 的 note 候选归档快照证明与 criteria-items 的 strip 证明改在 `structuralView` 的同一字节上做。**`close`（dry-run 与 apply，含备份/note/keep-body/drop-body 四形态）的 `parseLedger` 从 4 次降到 2 次**（源 + 最终候选）。等价性成为契约：`src/structural-view.test.ts` 对合成夹具（kept-body v3、criteria-items 记录、close-note 帧、fenced 引例）、4 个 fixtures 和两份真实台账断言「结构视图与完整 parse 的归档清单、payload/framing 快照、close-note 与 criteria 记录清点逐字相同」。`round51-close-counts.test.ts` 的断言收紧到 2。
- **S64 读模块按需加载。** `cli.ts` 不再静态 import `commands/read.js`，`runCommand` 改 async、在读动词处 `await import(...)`。门禁：`--version`/`--help` 不加载该模块，`list` 加载（`ISSUEMD_TEST_TRACE_IMPORTS=1` 的 stderr 标记，正常输出不变）。
- **S64 写路径按需加载（未达成，明确退回）。** `cli.d.ts` 逐字门禁要求 `parseIfUnchanged`/`inputDigest`/`openFailure` 等公开签名留在 `cli.ts`，而这些函数经调用链可达整个写闭包（约 6,989 行）；把写动词搬走并不能让 `--version` 少加载它们。可行路径是先让这三个公开函数在 `cli.ts` 只留签名、实现搬到 `cli-commit.ts`，再搬写动词；本轮时间不够，没有做半截迁移。
- **死导出。** 删了 2 个全仓库无引用的值导出：`expungeRecords`、`indexNameFor`。`findLedgerTextOf`/`archiveBytesAfter`/`ascendingRows` 虽然全仓库无调用，但位于包根声明闭包内，删除会改变 `*.d.ts`，已恢复（`declarations` 门禁当场拦下）。`__testFenceLines`/`__resetTestFenceLines` 是测试钩子、`criteriaSupplementHint` 有内部调用，保留。
- **S65（测试契约化）本轮只做了诊断。** 145 个 `round*` 文件里：无重复标题（2,588 个标题全不同）、无逐字相同的测试体、无 0.25 以上相似度的文件对。57 个文件各自带了形状不同的本地 fixture 辅助（`fixture` 有六种签名）。**结论：没有可直接删除的重复用例**；「测试减半」只能通过归并同名契约（行为相同的多份断言等价改写）实现，不是删除。这项工作需要逐条映射与反向验证，留待 S65 专轮。
- **验收。** `npm run typecheck` 通过；全量 `TZ=UTC npm test` **3,115 通过 / 0 失败**（258 文件，起点 3,100）；`parity` 254/254；`declarations` 15/15；`growth-gate` 四档 PASS；两份真实台账 `check --json` 与冻结基线逐字相同、SHA 不变、无 `.idx`；额外对 `fixtures/{cafe-shaped,orca-shaped,canonical-clean}.md` 做了同样核对。
- **性能（同机交替 5 轮中位，对照同源构建的 r61 HEAD）。** `check` 571→583 ms、`show` 214→221 ms、`list` 216→210 ms、`close --dry-run` 310→316 ms、`body --all-open --to-archive` 479→488 ms——全部在 ±3% 噪声内。**本轮是结构收益，不是速度收益；如实记录，不宣称 100×。**
- **规模变化。** `cli.ts` 8,228 → 7,125 行（−1,103）；新增 `commands/read.ts` 979、`cli-shared.ts` 264→384、`ledger-facts.ts` 69、`structural-view.test.ts` 与 `read-commands.test.ts`。运行时总量 30,667 → 30,882 行（+215）：`cli.ts` 净减 1,103，其余是新模块的 import、说明与门禁胶水。**本轮不是净减量轮次**；真正的删量要等 S65/S66。
- **下一步建议。** ①S64 续：先把 `parseIfUnchanged`/`inputDigest`/`openFailure` 的实现搬到 `cli-commit.ts`、`cli.ts` 留转发，再搬 20 个写动词到 `commands/write.ts`，最后按命令动态 import；退出条件 `cli.ts ≤3,000`、`--version ≤60 ms`。②S65 专轮：按六类契约归并 `round*`，每条退役用例记录旧用例、替代用例与反向验证。③S66：`adopt.ts`（1,477 行）降级为子命令/脚本，`archivedCitationsOf` 与 moved-criteria 的物化读改为帧源。
- **等 owner。** 本轮提交已推送到 `origin/main`（11 笔，快进，无冲突）；Windows 验收、#277 独立可信基线、`.idx` 在真实大任务上的默认值取舍仍待 owner。

## 第六十一轮（2026-12-07）

- **决策。** #286 保持开放。owner 本轮要求：优先做 #286 总方案；spec 先派独立子代理审阅，再写 plan 并实现；每阶段一笔 commit；完成后本地合入 main 并临时授权 push 一次；不等待人工裁定。**push 未完成**：harness 的自动分类器把 `origin/main`（`blrbiran/issuemd`）判为公开仓库并要求 owner 显式点名，拒绝了 `git push origin main`；本地 `main` 领先 origin（数量以 `git rev-list --left-right --count origin/main...main` 现查为准），等待 owner 执行或授权。
- **本轮定位（测量先行）。** 真实台账（555 KB / 5,280 行）`check --json` bin 墙钟 0.54–0.55 s；其中 W201 建议路径约 330 ms（禁用建议后 0.28–0.30 s）。真实生产形态的 100 MB 归档（已归档正文 + 一条已归档复核记录）的 `show --json` 仍整读 100,025,560 B、1.03–1.21 s——第六十轮的稀疏读只覆盖「台账没有任何 close-note 指针」的窄形态。8.8k 合成台账 `check` 仍有 52,829 次 fence 请求。
- **S61-1 归档读走索引（最大真实收益）。** `<archive>.idx` 增加 section 帧 `heading`；新增 `archive-index-source.ts`（`@internal`）把索引呈现为 `CheckFrameSource`：结构/身份/编码/归档名/section heading 全部校验，逐帧重验帧头与 payload sha，任何不确定抛 `IndexFallback` 回退全扫。`issueReadDiagnostics` 与 close-note 展示路径（`ArchiveBodyResolver` 的 `noteSource`，注册表放在 `close-notes` 叶模块以避免运行时环）共用同一索引源。**100 MB 归档 + 已归档复核记录：`show --json` 归档逻辑读 100,025,560 → 1,798 B（idx 21→44 KB），bin 墙钟 1.03–1.21 → 0.65–0.73 s，stdout/stderr/exit 与基线逐字相同；`list --with-body --json` 同样逐字相同。** 损坏 JSON、缺字段、payload 越界、篡改 heading、陈旧索引、同字节换 inode 均有回退测试。
- **S61-2 W201 建议不再跑写路径。** `checkBodies` 只登记待建议正文；报告定稿后（含 E133 之后、排序之前）用最终 `errors/warnings` 作为基线调用建议；闸门复用已解析的源台账与基线 warnings。555 KB 台账 `check` **0.54–0.55 → 0.41–0.42 s**；三份真实台账 `check --json` 逐字相同；`tests/check-archive-probe.test.ts` 的归档 opens/fullReads 计数不变。
- **S61-3 正文事实单一所有者收尾。** `criteriaDiagnosticView` 委托 `body-scope.diagnosticVisibilityOf`，删除 `ledger-edit` 的第二份 8 轮实现（含未用 import，−70 行）；删除无引用的 `rangeMemo`（−40 行）；`labelBlockAt` 对第 0 列标签复用 body fence 切片（缩进标签保留本地扫描，避免嵌套列表 listMargin 漂移）。8.8k `check` 的 fence 请求 **52,829 → 44,029**；墙钟在交替噪声内（基线 0.63–0.74 s，候选 0.61–0.73 s）。
- **声明与兼容。** `ledger-check.d.ts` 在包根闭包内，公开 `bodySizeAdvice` 签名保持不变；CLI 用 `@internal` 的 `bodySizeAdviceWithBaseline`（`stripInternal` 剥离）。`declarations` 15/15、`parity` 254/254、`cli.d.ts` 逐字门禁通过。全量 `TZ=UTC npm test` **3,100 pass / 0 fail**（round17 CPU 基准在并发满载时会抖，单跑 16/16 通过）。
- **独立审阅（1 个子代理）的处置。** BLOCKER：①`viewIssue`/`withBody` 仍会为 close-note 物化整份归档——已补 `NoteFrameSource` 稀疏路径；②W279 短路的充分条件必须包含 criteria（最终收紧为「所有非 body 帧已命名」）。IMPORTANT：索引 header/嵌套形状校验、payload 越界、section heading 字节校验、非 `ok` 编码回退、归档名/属主校验、`IndexFallback` 纯函数重跑、E133 之后解析建议、`labelBlockAt` listMargin 护栏——均已落实；`testStage` 常量提升会破坏运行期测试钩子，已放弃；`roundBlocks` 记忆化无收益，已放弃；evidence 帧仍会被 `archivedCitationsOf` 读取、已外移判据与 open 正文 evidence 仍走物化归档，列入残留。
- **本轮未做（有意）。** `LedgerFacts` 收编 14 个 WeakMap、`cli.ts` 按命令迁移、写路径 `EditPlan`、`round*` 测试契约化、启动按需、42 个死导出复审——路线与退出条件见第六十一轮设计「整体路线」。
- **下一步建议。** ①S62：`LedgerFacts` + `commands/read.ts`，把读命令的整册投影与模块边界一次收敛；②S63：写路径 `EditPlan`（close dry-run 的 4 次 parse → 2）；③S65：测试契约化。残留在 evidence 密集归档的 `archivedCitationsOf` 与 moved-criteria/open-evidence 的物化读，可随 `ArchiveRead` 消费点迁移一并解决。
- **等 owner。** Windows 验收、#277 独立可信基线、`.idx` 默认值在真实大任务上的最终取舍（本轮证明 close-note 形态也能稀疏读，但 evidence 密集形态仍有全读）；#277 与 #286 独立。

## 第六十轮（2026-12-07）

- **决策。** #286 保持开放。owner 本轮裁定：`<archive>.idx` 从「维持否决」改为**默认开启、可配置关闭、可重建**（其后可再按大文件实测调整默认值），并临时授权本轮完成后 push 到 origin/main。设计、独立审阅与结果：[第六十轮设计](../superpowers/specs/2026-12-07-issuemd-286-round60-architecture-design.md)。
- **本轮定位。** 先现测 `main`（8.8k 台账 / 79,250 行）：`check` 588 ms、`list` 520 ms（其中 82% 是 `issueReadDiagnostics → checkLedgerWithIndex`）、`close --dry-run` 1,371 ms；小台账 `--version` 71 ms（裸 node 36 ms，模块加载约 35 ms）。二次项已在第五十九轮消除，本轮不再有二次项可修。
- **S1 正文事实单一所有者（`src/body-scope.ts`）。** `check` 对每个正文做十余次分析，各自重算 fence/visibility/raw-text 诊断视图：重正文夹具实测 **25.1 → 14.1 次 fence 请求 / 正文**。缓存键是 `(lines 数组身份, start, end, fenced 身份, visibility 身份)`——审阅 BLOCKER 指出只按 `(lines,start,end)` 会让显式 `fenced` + 默认 `visibility` 的调用方与其他调用方互相污染，已按此键实现。**墙钟不变**（588→约 615 ms，在噪声内），该成本不是主项；这是结构收益，不是速度收益，如实记录。门禁 `src/body-scope.test.ts` 在基线构建上失败（25.1）、现在通过（<18）。
- **S5 稀疏读 `<archive>.idx`（本轮最大收益，也是唯一真实 100× 量级）。** `src/archive-index.ts`（JSON 索引）、`archive-index-bridge.ts`（从已验证扫描写索引 / 稀疏读一帧）、`archive-index-config.ts`（开关）。发布路径用**同一次已验证的 `scanFrames`** 写索引；`show` 一条已归档正文只 pread 该帧头部+载荷并重验 sha256。**95.4 MB / 101 帧夹具：`show` 0.43 s → 0.11 s，峰值 RSS 410 MB → 108 MB，逻辑读 100,023,969 → 1,000,204 字节。** 缺失/陈旧（新 inode）/损坏 JSON/篡改载荷哈希全部回退全扫且输出逐字不变。`check`/`find`/只读命令**从不写索引**（真实台账目录验收：0 个 `.idx`）。
- **索引的适用条件（重要，别过度宣称）。** `show` 只有在台账无 close-note 指针、该行无外移判据、公开正文无 evidence 标记、且未用 `--archived` 展开时才走稀疏读；命中任一条件回退全量缓冲读。验收夹具就是满足这些条件的那条已归档正文。
- **配置。** `<!-- issuemd:config archive-index=off -->`（从**解析后的 `loaded.lines`** 判定，不截断前 64 KiB；已加「标记放在 400 行之后仍生效」的回归用例）或 `ISSUEMD_ARCHIVE_INDEX=off`。索引写失败的代价只是下次全扫，不改变任何输出。
- **S3 CLI 分层第一刀。** 新增 `src/cli-shared.ts`（`jsonReadFailure`、`mergeListFilters`、`archiveNameHint`、`findDashPatternHint`、`knownOptionFor`、`archiveFileRefusal`、`unusableLedger`、`trimBlank`、`PER_ID_WRITES`）。`cli.ts` **8,294 → 8,198 行**。`tests/layering.test.ts` 学习新叶子模块、只允许 `archive-index.ts` 的三个写 API，并**独立守住 `cli.d.ts` 逐字不变**（声明探针从 `index.d.ts` 出发，到不了 `cli.d.ts`——审阅指出这条门禁之前并不存在）。
- **顺带修的缺陷。** `loadFile`/`loadWritable` 对一个 FIFO/设备会永久阻塞（`round42-retry` 的 FIFO 用例在整轮里超时）；现在读路径先 `statSync().isFile()` 拒绝，错误文案为 `cannot open '…': expected a regular file`。
- **未做（明确留给下一轮）。** ① S2 文档级投影——审阅指出 `check` 路径没有 `ParseIndex`，且 `inventoryCloseNotes(archive)`（会写回 `supersedesInvalid`）、范围参数化的 `proseReferences`、需要 `(lines,src,raw)` 的 `size` 都不能按 lines 折叠；正确 owner 是 `ledger.lines` 键的模块 store，只收编可缓存项。② S4 提交引擎搬迁——闭包含 `retry`→`currentSnapshot`、`openFailure`（公开导出，搬走会让 `cli.d.ts` 变），需先枚举完整闭包再加「commands/write 不得 import cli.js」的门禁。③ S6 启动按需——`dispatch` 要改成 `Promise<BinResult>`，`finally` 要 `await`，且 `--version`/`--help` 才约 71 ms，收益上限约 16 ms。④ S7 测试归并——审阅指出 round13–25 的 helper 并不同形（`one` 是 TEMPLATE 变换、`fixture` 有四种签名、round22 的 `fixture` 是 URL 常量），需先订正清单。⑤ Windows、#277 仍待 owner。
- **验收。** typecheck 通过；全量 **3,089 通过 / 1 失败**，唯一失败是 `round17` 的 CPU 比值基准（并发满载抖动；单独跑 3/3 通过，与第五十九轮 growth 噪声同类）；`parity` 254/254；`declarations` 15/15；三份真实台账 `check --json` 逐字相同、SHA 不变（140 / 66 / 80 warnings，0 errors）；growth-gate candidate vs round-60 基线四命令全 PASS。运行时净增（新模块），`cli.ts` 净减约 96 行。
- **本轮提交（8 笔，`main` 上的直线提交）。** `perf` 正文事实缓存 + 门禁；`test` 门禁与 cwd 隔离；`fix` `scan.d.ts` 注释；`feat` 索引格式与扫描偏移；`feat` 稀疏读；`chore` 忽略 `.idx`；`refactor` cli-shared；`fix` 标记取自解析行 + `cli.d.ts` 门禁；`docs` 设计与结果。**现查** `git log --oneline` 取实际提交，不要依赖写死的数字。

## 第五十九轮（2026-12-07）

- **决策。** #286 保持开放。本轮 owner 明确要 B（文档索引）与 C（CLI 分层）一起推进、尽量做完、每阶段一笔 commit、最后合并并**临时授权本轮结束后 push 到 origin/main**。本轮未改归档/台账格式、公开声明闭包、锁内复核、fsync、新 fd 回读或归档先发布顺序；用户可见字节经 `parity` 254 项与三份真实台账 `check --json` 逐字核对。设计与审阅：[文档索引与 CLI 分层设计](../superpowers/specs/2026-12-06-issuemd-286-document-index-and-cli-layers-design.md)（已按独立审阅的全部 BLOCKER/IMPORTANT 修正并落地，见下）。
- **本轮最重要发现：`check` 是二次复杂度，根因在 CLI 而非解析器。** 基线上 550/2,200/8,800/17,600/35,200 条开放项的 `check --json` 为 75 ms / 446 ms / 3,378 ms / 13,550 ms / 77,036 ms（N 翻倍约 4 倍）。CPU profile（8.8k）里 `openBody` 24.5%、其下 `covers` 4.4%、`bodyBlocks().filter` 11.0%、`roundBlocks` 11.0%。根因是 `compactionReport → planAllOpenEvidence` 对**每个开放项**执行 `ledger.rows.open.find(...)`（O(N)）、`bodyBlocks(ledger).filter(...)`（O(N)，且 `bodyBlocks` 每次 `slice()` 复制整表）与 `bodies.some(...)`，三处叠加 O(N²)。`checkLedger`/`parseLedger` 本身一直是线性的——所以只测 `checkLedger` 的基准看不见它；必须走 `run()`。
- **反向教训（写给下一轮）。** 只把 `openBody` 返回值 memoize、不加索引时实测 3,528 → 3,828 ms，**零收益**：二次项来自每个 id 各自线性扫全表，缓存单点结果没用。任何「看起来更省」的改动必须先在同一夹具上量。
- **S1 索引（`src/document-index.ts`，全部 `@internal`）。** 两张表按各自实际读取的数组做生命周期键：`rows.open` → 精确 id 表 + 按 suffix 的范围二分（范围互相重叠时整表回退逐行 `find`，形状不变）；`sections` → `idText → BodyBlock[]`（与 `bodyBlockCache` 同键）。**不复用 `indexRows`**（它跨开放+关闭两表且有「范围行遮蔽精确行」规则，会把 `"#id is not an open issue"` 变成正文条数拒绝）；`rowCovering` 只收开放行数组、与原 `find` 逐条等价。未做 `roundBlocks` 记忆化（依赖 `lines`+`sections` 两数组，实测零收益，风险大于收益）。

  | 命令 / N | 基线 | 本轮 | 倍率 |
  |---|---|---|---|
  | `check` / 8,800 | 3,378 ms | **594–618 ms** | ~5.5× |
  | `check` / 17,600 | 13,550–15,232 ms | **1,071–1,142 ms** | ~13× |
  | `check` / 35,200 | 76,046–77,036 ms | **2,106–2,186 ms** | ~36× |
  | `body --all-open --to-archive` / 8,800 | 3,467 ms | **630 ms** | ~5.5× |

  大归档（95.4 MB 夹具）：`check` 447 ms / `find` 349 ms / `close --dry-run` 452 ms，与基线一致（本轮收益在台账规模，不在归档 I/O）。550 项小台账：`check` 173 → 148 ms（主要是模块与索引建表成本，不是算法项）。
- **增长门禁（两个层次）。** ① `tests/growth.test.ts`：1k/2k/4k/8k 进程内 CPU 采样，对 log-log 斜率断言 < 1.5（线性 ≈ 1.0，二次 ≈ 2.0）。**在未改源码的构建上实测斜率 2.14 并失败**（RED 已取证），S1 后通过；单独跑 5 次稳定。② `scripts/growth-gate.mjs`：真实 bin，500/2k/8.8k/17.6k 四档，`--baseline BUILD` 时逐档比较，任一档回退 > 1.5× 即失败，并打印 node/平台/样本。**读法**：相邻档是 4×/4.4×/2×，不能用固定比值判真假，只能比基线或看绝对上限。本轮 final 对 baseline 四命令全 PASS。
- **S2 去重。** 24 处手写 `${id.start}${id.suffix}` 与 22 处 `bodyBlocks(...).find/filter` 改走 `idText` 与 `bodyBlocksFor`/`bodyIdsOf`。**逐处保原语义**：`[0]` 即原 `.find`；两处 `new Map(blockList.map(...))` 保留「重复键后者胜」；`drop.ts` 仍是首个匹配、不用 0/多判定。任何拒绝文案、诊断、顺序未变。
- **S3 CLI 分层（叶子模块，逐笔 commit）。** 依赖闭包实测：读命令与写命令共享约 290 个 helper（闭包经 `run`→`COMMANDS`→全部 `cmd*` 连成一体），所以「一次性把读命令搬出」必须先有共享层。本轮按「叶子先行」落地：
  - `src/cli-help.ts`（327 行）：`COMMANDS`、`OPTION_HELP`、`HELP`、`COMMAND_OPTION_HELP`、`commandHelp`、`EXIT_CODES`、`READ_COMMANDS`、`WRITE_COMMANDS`、`acceptsJson`；`cli.ts` 再导出 `COMMANDS`，`--help` 与 `close --help` md5 与基线逐字相同。
  - `src/cli-format.ts`（117 行）：`formatDiagnostics`、`diagnosticJson`、`diagnosticsField`、`citedRowsField`、`framesByKind`、`structureNote`、`criteriaCutNote`、`unreadableNote`、`unreadableHolding`、`receiptIds`。
  - `src/cli-result.ts`（104 行）：`WriteMeta`/`Retry*`/`ResultMeta`/`CliResult` 与 `ok`/`noMatch`/`missingIssue`/`badIdText`/`err`；`cli.ts` 再导出 `CliResult`、`WriteMeta`。
  - `src/marker-guard.ts`（185 行）：§15.6 标记守卫全部（`lostArchiveMarkers`、`markerLossProblem`、`markerLossRefusal`、`orphanWarning`、`archivedDropExits`、`describeMarker`、`shellQuoteTitle` 等）；`cli.ts` 再导出 `lostArchiveMarkers`、`markerLossProblem`、`LostMarker`、`MarkerAllowance`，`close-workflow.ts` 的 import 不变。
  - `tests/layering.test.ts`：叶子模块不得 import `cli.ts`、不得写文件；`cli.ts` 行数棘轮（只降不升，当前上限 8,245）；`cli.ts` 不得重新长回已搬出的 helper；每个叶子模块必须真的导出搬走的东西（不靠 `.dist-test` 是否存在，避免单文件跑测试时的假失败）。
  - `cli.ts` **8,858 → 8,245 行**（−613）。运行时总量 29,522 → **29,784** 行（`src` 非测试 59 文件 + `bin` 1 文件）：拆分本身是搬动，净增 262 行全部是新模块的说明与 import；`cli.ts` 减掉的 613 行是真减量。
- **S5 测试减重（第一批）。** 13 个 CLI 测试里同形的三行 `fixture(text)` 合成 `src/test-fixture.ts` 的 `makeFixture(dir, name, text)`；各测试保留自己的 `mkdtempSync` 目录与 `afterAll` 清理、各自的计数器（生成的路径名不变）。`layering.test.ts` 断言该 helper 不进入包根声明闭包。每个被改文件各减 1 行（13 行），两个新门禁测试与共享 helper 又加回约 200 行，**净增**：测试源码 42,196 → 42,390 行、248 → 250 文件、3,070 → 3,077 用例。**未**退役任何 `round*` 用例——没有替代断言就不删。
- **验收。** `npm run typecheck` 通过；全量 **3,077 通过 / 0 失败**（250 文件，基线 3,070/248）；`npm run build` 后全局 `issuemd --version` 指向本 checkout 的 `dist/`；`refactor-probe parity` 254 项逐字相同；`declarations` 15 份逐字一致；三份真实台账 `check --json` 输出与基线逐字相同、SHA 前后不变（140 / 66 / 80 warnings，0 errors）。growth-gate final vs baseline 四命令全 PASS。**注意**：`tests/growth.test.ts` 在全量并发跑时偶尔会因共享 CPU 抖动而失败（单独跑 5/5 稳定）。如果下一次全量偶发 1 个 `growth` 失败，重跑即可确认；若连续失败，说明真有回退，再看斜率本身。
- **未完成（明确留给下一轮）。** ① 事务引擎（`CommitOptions`…`openLedger`，约 835 行）与尝试上下文（`RunContext`/令牌/`gateCandidate`，约 1,000 行）仍未搬：闭包会带回 `run`、`nextCommandFor`、`openFailure`、`unusableLedger` 等回边，搬到一半会形成循环；正确做法是先抽 `cli-shared.ts`（I/O、锁、错误映射）再搬引擎，不是硬切。② 读命令 adapter 真正搬出 `cli.ts` 也依赖同一层。③ 合并行（`row.ids.length > 1`）在 `planAllOpenEvidence` 里仍有一条 O(bodies) 扫描；规范台账全是单 id 行，休眠，已加测试钉住「单 id 行不进入该分支」。④ `.idx`、分段存储维持否决；Windows 仍未跑；#277 待 owner。
- **下一轮建议调用的 skill。** 继续 #286 的切片前先 `Skill(superpowers:brainstorming)` 定型，再 `Skill(superpowers:writing-plans)` 写计划；实现阶段用 `Skill(superpowers:test-driven-development)`（新门禁先 RED）；搬动大块代码后的复查用 `Skill(superpowers:requesting-code-review)`；收尾用 `Skill(superpowers:verification-before-completion)` 再报结论。性能结论的测量纪律见本段「反向教训」与 `scripts/growth-gate.mjs` 的读法。
- **本轮提交（9 笔，均为 `main` 上的直线提交）。** `perf(issuemd)` 索引 + 增长门禁；`refactor(issuemd)` 身份键/正文查找；`refactor` 诊断渲染器；`test` layering 棘轮；`test` 共享 fixture + `.gitignore`；`refactor` 结果信封；`refactor` 标记守卫；`docs` 本轮交接与设计结果；`test` 把 layering 检查改成读源码（原检查读 `.dist-test`，单文件跑测试时会假失败）。**现查**：`git log --oneline` 取本段之前的提交即可，不要依赖任何写死的 hash。

## 第五十八轮（2026-12-06）

- **决策。** #286 保持开放。本轮只做读路径与两处写路径冗余，**没有**改归档/台账格式、公开声明闭包、锁内复核、fsync、新 fd 回读、归档先发布顺序或任何用户可见字节。两份文档落地：[读路径单遍设计](../superpowers/specs/2026-12-06-issuemd-286-read-path-single-pass-design.md)（独立审阅后并入全部裁定）与[实施计划](../superpowers/plans/2026-12-06-issuemd-286-read-path-single-pass.md)。
- **S1 W288 免二次回读。** `frameDiagnostics.equalsOpenBody` 对流式源改用「行数相等 + 台账行区间摘要 == 帧 sha」，**仅限流式源**：材料化公开 API（`checkLedger(src, file, { archive })`）仍逐行比较真实载荷文本，因为调用方给的 `ParsedArchive` 可能被就地改写，程序构造的字符串也可能含孤立代理项（`"\ud800"` 编码为 U+FFFD，文本不等而摘要相等）。判定用 `archive-check-facts.ts` 的 `@internal isStreamingSource`。新增 `src/ledger-check-materialized.test.ts` 三条差分腿固定该边界。
- **S2 按字节区间哈希。** `ArchiveFileLines` 增加 `begin/endPayloadDigest`；`next()` 在摘要活动时并入原始行字节（`isUtf8` 通过则用字节，否则按解码文本重新编码，与旧逐行字符串哈希逐字节相同），行间补 LF。摘要窗口严格起于载荷首行、止于关闭围栏**之前**，否则围栏与 end marker 会混入。另加 `nextBytes()`：发布扫描只需空白/围栏/CR 事实，不再逐行 `toString`。`buffer.isUtf8` 在 Node 与 Bun 都有，`Buffer.isUtf8` 不存在（已实测）。
- **S3 `find` 单遍。** 验证扫描的 `observe.line` 直接产出命中：非 section 帧当场解析 owner（expunged/open/closed），section 帧只暂存到 `consume` 再按 `manifest.frames` 的 heading 补标题；输出顺序仍是台账命中在前、归档帧文件顺序。删除了第二次 `loadPayload` 回读。**回应了第五十六轮对单趟 `find` 的否决**：独立的写后观察仍在（`withRegularFileNoFollow` 消费后再 `fstat`，任何扫描后写入 → E130 → 台账-only 回退 + `skipped`），并新增 `src/find-single-pass.test.ts` 的扫描后改写归档用例固定它。
- **实测（macOS arm64／Node 24.22.3，暖缓存，七轮交替取中位；同一台机器不同时段整体墙钟会浮动，比值比绝对值稳定）。** 夹具 B（500 条开放项 + 354 个与开放 id 同号的 body 帧 + 105 MB 归档）`check --json` 约 **1.6×**（两批样本 1,342 → 835 ms、1,767 → 1,149 ms），归档读 210.0 → 105.0 MB（`work-count` 精确值）。夹具 A（100 个 key≥1000 的 body 帧）`check` 约 1.04–1.12×、读量不变（W288 不触发：那 100 帧与正文无同号），`find` 约 **1.2–1.3×**、读 200.0 → 100.0 MB。夹具 C（25,000 命中，真实归档）`find` 读 9.66 → 4.83 MB，墙钟几乎不变（命中集与 JSON 序列化支配）。`close 5 --dry-run --json`（默认备份）570 → 450 ms。夹具 A 的 `check` 已无单一热点：`hash.update` 自约 456 ms 降到约 34 ms，余下是模块加载、fd 读、账本检查与各诊断。所有读量为 `scripts/work-count.mjs` 的逻辑字节，不是设备 I/O。**不**声称 100×、跨平台 p95 或稳定绝对值。
- **写路径。** `openLedger` 已算出完整基线警告，`commit` 闸门此前不接、会重查同源。现在 `status`/`priority`/`rename`/`criteria`/`narrow`/`new`/已闭项 `close`/`sync` 各子命令都把同一份基线传给闸门，`narrow` 自己的基线重查也复用它：`criteria` 预览检查 3 → 2、`narrow` 5 → 3、`new` 3 → 2。新增 `commitFrom`、`commitWithBaseline` 两个内部入口承载这件事。`close --drop-body` 不碰归档是既有优化，不是本轮成果。未改任何锁内复核、fsync、回读或发布顺序。
- **测试与减量。** 全量 **3,070 通过／0 失败**，248 个文件（较上轮 +3 文件：`archive-file-lines`、`ledger-check-materialized`、`find-single-pass`；新增 8 条游标 UTF-8／摘要边界用例）。与冻结的切片前构建 `254` 项差分全等；包根可达声明逐字一致（本轮多次因新 helper 泄漏到 `.d.ts` 而回归，最终都以 `@internal` 收口）。`narrow` 与 `criteria` 的检查计数下降由现有 `round45/51` 计数契约保留原断言。三份真实台账 `check --json` 逐字相同、SHA 不变。未发 npm 包、未改 CI；Windows 仍未跑。运行时代码本轮为净增（字节路径与内部 helper），**不**声称代码减半。
- **下一刀。** ① 写路径：`commitWithArchive` 的调用方（`body --to-archive`、带备份的 `close`、`section --to-archive`、`prune`）仍会在闸门里重查同源，可照 `commitFrom` 的样子接基线；`drop.ts` 模块加载时的 `parseLedger("")` 仍计一次解析。之后再谈「一次尝试」统一。② 归档读回验与重发布对 prefix/suffix 的整段复制与哈希仍是候选（可改为段内分段哈希），未做；需先证明写入顺序与错误优先级不变。③ 分段存储与 `.idx` 仍按总方案只做有完备覆盖证明的实验。④ #277 独立可信基线仍待 owner 裁定。Windows 验收、测试按契约归并、`cli.ts` 分层仍未动。

## 第五十七轮（2026-12-06）

- **决策。** #286 保持开放。owner 采纳[生产架构总方案](../superpowers/specs/2026-12-06-issuemd-286-production-architecture-design.md)：继续 TypeScript 和现有格式，快照和写计划按命令接管并退役旧路径；`.idx` 只能在完整覆盖可证、计入验证/重建仍显著获益时引入。分段存储、#277 独立可信基线单列，其他产品问题等 #286 完成后复测。两次独立总方案审阅已纳入裁定；包根可达的 15 份声明包含归档声明，不得变更。
- **归档切片 A/B/C0。** 普通写准备在已捕获的字节上逐行验证，只保留身份；不展开整份归档字符串及切行，坏帧首次失败后沿用带行索引恢复。`body`、`section`、`compact` 初次选帧共享同一干净历史扫描，按 `(kind, key, 完整 SHA256)` 折叠首个有效帧，载荷从原缓冲按需解码并复验；历史标记认领保留，短前缀歧义与损坏跨追加边界仍沿用原语义。已选快照的独立写准备用新 no-follow fd 与原字节逐块比较到 EOF，不再分配第二份完整缓冲。`prepareArchive` 兼容入口、预留号独立观察、锁内摘要、归档先发布、fsync、真实新 fd 回读及台账替换顺序不变。[A 计划](../superpowers/plans/2026-12-06-issuemd-286-bounded-archive-preparation.md) · [B/C0 设计](../superpowers/specs/2026-12-06-issuemd-286-selection-witness-design.md) · [B/C0 计划](../superpowers/plans/2026-12-06-issuemd-286-selection-witness.md)
- **归档实测。** macOS arm64／Node 24.22.3，100 MB 级合成历史，暖缓存五对交替中位数。A 相对第五十六轮最终构建，`close` 应用墙钟 815.6 → 597.1 ms、CPU 736.0 → 528.2 ms、RSS 396,560 → 181,952 KiB。B 相对 A：`body` 1,047.4 → 803.6 ms／514,048 → 291,728 KiB；`compact` 935.6 → 681.9 ms／501,408 → 285,120 KiB。C0 相对 B：`body` 815.1 → 801.3 ms／291,200 → 193,536 KiB；`compact` 686.4 → 661.5 ms／285,088 → 187,760 KiB。另以最终构建复测标准 `100mb-archive-close-patch` 预演：相对第五十六轮最终构建，墙钟 618.4 → 378.0 ms、首字节 604.8 → 371.3 ms、CPU 833.9 → 621.2 ms、RSS 428,480 → 212,176 KiB。墙钟来自实际 bin，RSS 与 CPU 来自独立进程内样本。各配对复验预演、应用输出及落盘字节一致；逻辑写入约 100 MB，`close`／`body`／`compact` 分别读约 500／700／600 MB，切片均未减少该口径 I/O。锁时长没有稳定下降，不声称 p95 或跨平台提速。样本在忽略目录 `.superpowers/sdd/2026-12-06-issuemd-286-bounded-archive-preparation/`，独立构建在 `.superpowers/sdd/round57-main-builds/`。复跑用第五十五轮 `archive-benchmark.mjs`，按两端重建合成夹具。
- **读预算复验。** 同机五对样本，100 MB 普通 `check` 最终墙钟中位 342.8 ms、RSS 134,384 KiB，参考预算内；真正触发三支建议的夹具仍为 1,167.6 ms、RSS 243,344 KiB，墙钟未达 400 ms。工作量探针对两份只读夹具分别实测 1／4 次归档打开、100,024,254／500,098,226 B 逻辑读量、1／7 次完整台账解析（活动建议含候选和历史伪台账解析，不能算作重复解析同一台账）。小 `show` 约 87.6 ms；密集 `find` 238.97 ms、首字节 187.82 ms，输出 11,239,355 B。这些读负载与第五十六轮处在相近范围，未声称读路径提速。
- **正文与减量。** 普通 `body` 替换/追加、移证据、relabel、drop-block、from-archive 使用同一 `EditPlan`；relabel 只在本地正文副本验证一行编辑。manifest 保留预演与 `--if-plan` 校验顺序，只在完全相同的终止字节上复用候选解析。定向夹具普通正文替换预演的完整检查 4 → 2 次、manifest 应用的完整解析 4 → 2 次。五个测试文件共享临时夹具，净减 24 行脚手架、未撤独有断言。包括新归档覆盖后，`src`+`bin` 运行时从 29,205 → 29,305 行，测试及辅助从 41,833 → 41,957 行，`cli.ts` 8,792 → 8,795；本轮不是净减量。[正文计划](../superpowers/plans/2026-12-06-issuemd-286-body-edit-attempts.md)
- **验收。** macOS arm64 Node 24.22.3／Bun 1.3.14：3,057／0；Linux arm64 Node 22.23.2／Bun 1.3.14、普通用户、无网络：3,056／0，各 245 文件，含进程崩溃与锁矩阵。两边独立脚本测试各 10 项，双基线差分各 254 项，含正文与 manifest 的 BOM／CRLF、双 BOM 和双向令牌。另在 512 个固定种子的归档扰动夹具上对照普通准备与选帧，185 个接受、327 个拒绝，均等价。macOS Node 20.19.5 再跑 254 项参考差分并通过离线安装、bin、23 个根导出及类型消费；装包后不用 `--help` 完成 `new` → `body` → `close` 预演/应用 → `check`，0 error。Linux 离线安装、bin 与 23 个根导出通过。15 份包根可达声明及 `cli.d.ts` 逐字节相同。三份真实台账 `check --json` 只读：0 error、输出逐字一样、SHA 不变，W278 137／66／73。未发 npm 包、未改 CI；Windows 尚无验收运行器。
- **下一刀。** A/B/C0 和正文阶段已验；C1 前缀流式复制、C2 私有字节见证、C3 回读后的帧证明复用尚未上线。先单列成本，优先验证 C3 是否能在完整逐字回读后减少**内存中的**帧复扫；损坏回退、`newFile`、缺失/复用及 inode 规则逐支验收。C1/C2 不能仅凭同 fd 或哈希取代稳定字节见证，不能抢跑创建 tmp 或改变错误优先级。其余推进已闭项特殊 `close` / `new` / `criteria` / `narrow`、CLI 适配和渲染、剩余读索引/缓存、契约测试归并、密集 `find` 与冷启动。实际 Git 整合状态由文首命令核对，本轮临时推送授权不延续。

## 第五十六轮（2026-12-06）

- **本轮落地。** `body --to-archive` 的预留号证明复用 W201 的流式事实投影，独立打开归档，并从同一 no-follow fd 按需取载荷。外来、坏头、读取／投影失败保留材料化回退及拒绝文案。未把预留号、初次选帧与发布准备混成一个快照；不变更归档先发布、锁内复核、fsync 和新 fd 实际回读。`close` 提示的行为不变。详见[独立审阅设计](../superpowers/specs/2026-12-06-issuemd-286-body-reservation-design.md)与[实施计划](../superpowers/plans/2026-12-06-issuemd-286-body-reservation.md)。
- **工作量。** `node scripts/work-count.mjs BUILD WORKDIR -- <args…>` 输出命令退出码、工作目录内逻辑 opens／读写字节与阶段计数；只在生成夹具使用，会实际执行写入。计数不含模块加载，也不重复记 `readFileSync`／`writeFileSync` 的内层操作。100 MB 全载荷 `find` 为一次摘要扫描加逐帧载荷回读，约 200 MB；普通 `close` 实际更新约读 500 MB，分别为准备、锁内初始摘要、替换前两次摘要及新 fd 比对。`scanPublishedBytes` 读已比对的内存，不是额外一次磁盘读取。[工作量与方案边界](../superpowers/specs/2026-12-06-issuemd-286-work-and-single-pass-design.md)。
- **实测。** macOS arm64／Node 24.22.3，100,024,267 B 合成归档，暖缓存、五对交替，`body --to-archive` 应用墙钟中位 1,405.1 → 1,119.4 ms，进程内 CPU 1,267.3 → 995.2 ms，峰值 RSS 823,712 → 511,088 KiB（804 → 499 MiB）。读取 700,170,203 → 700,170,221 B（多读小 section 载荷 18 B），写入均 100,024,601 B，帧扫描均 305 次。两端预演、应用与落盘对照相同；不是减少了一次全量 I/O，也不做 p95 或跨平台性能宣称。样本和冻结构建在 `.superpowers/sdd/round56-baseline.Gd9ILS/`；写入基准可复跑上一轮 `archive-benchmark.mjs` 的 `e2e|bench body`。
- **可靠性与减量。** macOS 3,048／0、Linux arm64（Node 22.23.2、Bun 1.3.14）3,047／0，每平台 245 文件；两平台脚本测试各 10 项并通过离线安装与 23 个根导出，macOS 安装后类型消费通过。双基线各 218 项行为对照，包根可达 15 份声明逐字一致。三份本地台账只读 `check --json`，0 error、诊断与基线逐字相同、SHA 不变；W278 仍为 137／66／73。合并了 `round37-body-archive-cli.test.ts` 两个共用一次文本预演的断言，隔离禁用帧摘要后新旧用例均在同一帧标题断言失败；未删独有故障。`cli.ts` 8,793 → 8,792，运行时代码净减 1 行，不能称为完成代码减半。
- **未采用。** 单趟 `find` 草稿丢失 section heading，且去重、回调时序和二次载荷完整性核验都不能照搬；草稿撤回，实际搜索路径未改。把回读与内存帧复扫合一不会减 I/O。`.idx` 只有显著实测收益且能证明完整覆盖才允许，未新增；文件系统 clone 常量也不是支持／收益证据。本轮按要求不做 CI，未发包，Windows 未跑。
- **接手顺序。** #286 保持开放。优先为初次选帧、普通写准备和前缀流式复制写独立设计；分别实测材料化、锁内各遍摘要、回读和异常拒绝，保留损坏历史回退及发布顺序。然后迁非归档正文写入与 manifest、CLI 适配和渲染、剩余读索引消费者；按已验证的契约逐批归并测试，再处理密集 `find` 和冷启动。#277 单列，其余产品问题等 #286 后复测。当前工作位于 `refactor/286-round56`；总清单未全部完成，未做最终本地整合或推送。用文首 Git 命令及 `git log main..refactor/286-round56` 核对，不沿用旧轮推送授权。

## 第五十五轮（2026-12-06）

- **规划与缓存**。`evidence-workflow.ts` 持有证据批量选择、候选及复用守恒。`compact` 直接调用，意图仍绑定物理拆分前的逻辑 runs，v3 只在原发布前竞争时重试，最多三次。开放项关闭批次和普通写入通过 `Loaded` 持有对应的规范化解析，语义不同的 BOM／CRLF 走原解析。`cli.ts` 9,130 → 8,793 行，运行时 TypeScript 29,087 → 29,152 行，尚未实现运行时净减。详见[独立审阅后的设计](../superpowers/specs/2026-12-06-issuemd-286-evidence-archive-preparation-design.md)与[实施计划](../superpowers/plans/2026-12-06-issuemd-286-evidence-archive-preparation.md)。
- **归档**。虚拟追加用已验证前缀与实际编码的尾部推导有序帧及行号；重复帧、短 SHA 查询和旧末尾换行遵循原规则。对损坏历史保留有行索引的完整重解析。独立审阅后将损坏夹具改成旧帧跨追加边界从无效变有效，禁用回退的隔离副本确实失败。选帧后的写准备继续从稳定 no-follow fd 逐字读取并复查身份、权限和本次指针，再复用原解析、原缓冲和全文摘要。普通写准备只保留帧身份与诊断，每帧临时组载荷，仍完整解码和切行。锁内完整 SHA 复核、约 100 MB 原子替换、fsync、新 fd 逐字回读后才写台账。
- **实测**。macOS arm64 / Node 24.22.3、暖文件缓存、本轮起点和候选五次交替。100 MB `body --to-archive` 应用墙钟中位 1,992.5 → 1,266.3 ms，进程内 CPU 1,908.8 → 1,192.8 ms、峰值 RSS 1,265,248 → 824,128 KiB、载荷扫描 507 → 305 次。`compact --bodies` 墙钟 1,570.8 → 887.0 ms，CPU 1,554.4 → 830.7 ms、RSS 1,020,272 → 500,816 KiB、载荷扫描 406 → 204 次。普通 `close` 墙钟 872.5 → 838.0 ms，CPU／RSS 接近基线。三组预演与应用的输出和落盘一致。另用去除 `readFileSync` 与底层 `readSync` 重复计数的探针核对，`close`／`body`／`compact` 各读 500,120,255／700,170,203／600,145,936 B，各写约 100 MB，基线与候选相同。脚本和原始样本位于 `.superpowers/sdd/round55-9d8ibel5/`，可从第五十四轮的合成关闭夹具重建，证据负载加一个小 section 帧和两轮带日期的 #2 正文。五对样本不作 p95、并发或跨平台速度保证。
- **#291 单独测量**。同一 Node 进程，比对 12,000 行共享首行与 8k／32k／68k 个不匹配载荷，`matchArchivePayloads` 七次计时中位数为 5.6／11.4／38.7 ms。68k 范围为 29.2–71.5 ms。这里只测精确匹配，整命令仍需验证归档并渲染诊断。
- **测试与验收**。macOS 3,048／0，Linux arm64（Node 22.23.2 / Bun 1.3.14）3,047／0，各 245 个测试文件，含并发与真实进程故障矩阵。Linux 用普通用户和有 Git 元数据的隔离副本。两边的离线安装 bin 和 23 个 ESM 导出通过，macOS 安装后 Node 类型消费通过，Windows 仍待运行。基准脚本 6 项。归并 `round37-compact.test.ts` 的无序跳过与仅列移动项回执，复用同一次预演，保留原断言；隔离变异同时使旧用例和替代用例失败。两轮基线各 209 项差分，包根可达 15 份声明逐字一致；`cli.d.ts` 仅内部测试提交钩子去掉了未用的归档入参。三份本机台账只读诊断与基线逐字一致，前后 SHA 未变，0 error，W278 仍为 137／66／73。
- **接手**。本轮常用证据规划与选帧清理完成，复用/发布仍需要全量原始前缀。优先追 `body` 实际写入的预留号材料化读取、初次选帧和无选择快照时的整份准备，再迁正文其余写入和 manifest。余下为 CLI 适配器和渲染、旧读索引消费者、契约测试、密集 `find`、冷启动和 Windows 验收。无 `.idx`，无格式变化。本轮推送授权不跨轮，以文首命令核对 Git 状态。#277 独立可信基线单列，其他产品问题在 #286 完成后复测。

## 第五十四轮（2026-12-05）

- **工作流**。`close-workflow.ts` 负责开放项关闭、逐项闸门和候选衔接。已关闭项的补复核、改判据、外移模式由原适配器调度。`compact-workflow.ts` 负责构建一次候选、逆序守恒和 v3 的限域重试，继续在原竞争条件下最多尝试三次。序列化原稿的解析绑定到 `Loaded`，仅当字节相等时复用。规范化原稿缓存仍有消费者。`cli.ts` 9,893 → 9,130 行，整体运行时代码仍净增。详见[工作流计划](../superpowers/plans/2026-12-05-issuemd-286-close-compact.md)。
- **归档**。`drop.ts` 在分配上限、覆盖 ID 的 span 集合和本地保留键足以推出空差集时，省去仅用于提示的归档读取。其他关闭用流式事实，读失败或所有者异常时使用原读取回退。追加拆开写前缀与后缀，三次发布前字节复核计算完整 SHA，发布后从新 fd 读到 EOF 并逐字比较，再验证归档头和帧。损坏历史沿用有行索引的回读解析，工作量回归先见 22 次载荷扫描，修复后 2 次。锁内协议、归档先发布、fsync 和回读后才写台账的顺序保留。详见[归档 I/O 设计](../superpowers/specs/2026-12-05-issuemd-286-archive-write-io-design.md)。
- **工作量**。第五十三轮同规格 100,023,969 B 合成归档默认关闭，新增 410 B。预演读取 200,047,938 → 100,023,969 B，应用读取 600,144,224 → 500,120,255 B。临时文件写出 100,024,379 B。文件调用计数含暖页缓存。以后用独立场景追复核、写准备和 `compact` 选帧的读取成本。夹具和计数可用本机 `.superpowers/sdd/round53-kflh9idz/count-write-amplification.mjs` 重跑。
- **性能**。Node 24.22.3、macOS arm64、暖文件缓存，基线和候选各五轮交替。真实 bin 应用的端到端墙钟中位数 1,605.0 → 869.8 ms。进程内样本 CPU 1,428.7 → 796.3 ms，峰值 RSS 1,186,672 → 398,368 KiB，从 `ledger-locked` 到锁文件解绑 623.4 → 397.5 ms。预演、应用 stdout/stderr 与台账／归档落盘内容一致。脚本在本机 `.superpowers/sdd/round54-close-benchmark.mjs`。小 `show` 另测 15 对，墙钟中位数 88.2 → 89.7 ms，首字节 85.1 → 86.4 ms，未建立稳定变化或 p95 结论。
- **验收**。macOS 类型检查和全量 3,043／0（245 文件），Linux arm64 Node 22.23.2／Bun 1.3.14 全量 3,042／0（245 文件，含真实进程崩溃与锁矩阵）。Linux 用 Node Alpine 加 Git、GNU patch，测试快照去掉 macOS `._` 元数据。补齐大小写敏感文件系统和带 PID 命名空间的合成锁夹具。基准脚本 6 项，父版本和历史构建各 209 项 parity，含双向令牌。包根可达 15 份声明与 `cli.d.ts` 逐字节相同。macOS 与 Linux 离线安装 bin 和 23 个 ESM 导出通过，macOS Node 类型消费通过。Windows 仍需运行器。
- **测试减量**。`round37-hints.test.ts` 的备份预演文案归并到 `round36-close-archive.test.ts`，补齐原断言。隔离副本将 `would be backed up` 改成 `backed up`，归并前旧测试和归并后的替代测试均失败。真实台账维持只读，三份 `check --json` 为 0 error，与对照报告逐字一致，前后 SHA 相同，W278 仍为 137／66／73。
- **接手**。继续迁移写命令与旧缓存消费者，归并 `compact` 和 `body` 共享的 evidence 工作流，后续针对大写准备和选帧的材料化、密集 `find` 和冷启动按剖析定序。无 `.idx`、无格式变化。#277 只在要求识别台账与归档同时被替回时需要独立可信基线。#286 保持开放，其他产品问题在重构后复测。

## 第五十三轮（2026-12-05）

- **调用隔离**。`run` 与 `runForBin` 显式传递每次调用的 `RunContext`。旧版的双入口测试证实，同步嵌套 `check` 只改变外层 `limits --dry-run` 的操作摘要段，文件身份段、台账和 diff 均相同。过渡提交用栈隔离，最终实现移除了栈。原始 `FILE` 仍用于回读重试快照，写入使用解析出的路径。`compact` v3 仍最多三次，逐次重新取证，仅在既有发布前竞争时重规划。同进程的命令仍共享 stdin。详见[显式调用上下文设计](../superpowers/specs/2026-12-05-issuemd-286-explicit-run-context-design.md)。
- **工作流**。`reopen-workflow.ts` 负责闭表项复原、守恒和判据提升，CLI 保留状态校验、提交和回执。`archive-edit-plans.ts` 负责关闭判据批次、节归档候选、共享帧复用和压缩逆序证明。压缩步骤移除未用的 `after`。归档锁内身份／字节复核、原子发布、fsync 和实际回读保持原顺序。发射后的 bin 依赖图验证新模块可达及无运行时环。运行时 TypeScript 28,786 → 28,908 行，`cli.ts` 10,538 → 9,893 行。测试与夹具辅助 41,600 → 41,675 行，增加双入口重入及归档工作量覆盖，替换一条模糊 diff 断言为完整字节断言。详见[重开设计](../superpowers/specs/2026-12-05-issuemd-286-reopen-workflow-design.md)和[归档规划设计](../superpowers/specs/2026-12-05-issuemd-286-archive-edit-plans-design.md)。
- **归档 `check`**。仅查表格引用时，完整加载后跳过载荷无 `|` 的 evidence 伪台账解析。查表与 prose 的组合证明继续共享原解析。Node 24.22.3、macOS arm64、五对交替中位数。8k 帧 e2e 墙钟 452.9 → 345.7 ms，首字节 443.5 → 338.1 ms，进程内 CPU 719.6 → 551.6 ms，峰值 RSS 187,600 → 133,024 KiB。68k 帧墙钟 1,986.9 → 1,333.3 ms，首字节 1,949.5 → 1,188.4 ms，进程内 CPU 2,316.2 → 1,447.1 ms，RSS 563,776 → 386,128 KiB。两种夹具输出逐字一致，分别为 812,018 B 与 6,872,026 B。详见[证据表格引用设计](../superpowers/specs/2026-12-05-issuemd-286-archive-citations-design.md)。
- **局部补丁**。Myers 算法及回退保持现有对齐。共享首尾仅为紧邻改动的各三行分配操作，以省略行数恢复绝对锚点。百万行中间替换一行，旧版在 Node 64 MiB 堆限制下退出，候选通过。默认堆五对中位数，补丁函数墙钟 115.0 → 13.8 ms，独立进程 RSS 288,160 → 69,184 KiB，104 B 补丁相同。与切片前 4,004 项差分相同，另经独立审阅差分。详见[补丁上下文设计](../superpowers/specs/2026-12-05-issuemd-286-diff-context-design.md)。
- **写放大基线**。100,023,969 B 合成归档，默认 `close #2` 增 410 B。预演两次整读共 200,047,938 B，分别为 ID 保留提示和写准备。应用六次整读共 600,144,224 B，包括这两次、锁内发布前检查、原子替换的两次复查和落盘回读。临时文件写出 100,024,379 B 并发布为归档。字节来自 Node 文件调用，暖页缓存也计入该口径。原始样本及工作量探针见本机 `.superpowers/sdd/round53-kflh9idz/`，可从相应切片前的 Git 对象与 `scripts/refactor-probe.mjs` 夹具重建基础负载。
- **接手顺序**。沿显式上下文继续抽 `planOpenClose`、批量关闭和 `compact` 尝试编排，保留已闭项特殊模式。逐个迁移旧读缓存的消费者后再退役旧缓存。以写放大为下一性能候选，先对比 ID 保留读取与写准备的不同拒绝语义，再试流式完整性复验及临时文件复制。保持密集 `find` 的归档回读；其余命中集、冷启动和测试收敛继续按实测优先级推进。测试退役须有替代契约及反向验证。无 `.idx`、无格式变化，不写测试者台账。
- **小命令**。实进程小台账 `show` 对第五十二轮的九对样本墙钟 90.4 → 97.7 ms，十五对复验 93.7 → 94.6 ms，首字节 89.8 → 91.1 ms。未建立稳定回退或提速结论，后续用进程加载与解析分段继续测，当前没有跨平台 p95 结论。
- **终验**。类型检查和隔离构建通过，全量 3,037 通过／0 失败（245 文件）。基准脚本 6 项。与第五十二轮、历史基线各 209 项 parity，含双向预演令牌和落盘。15 份包根可达声明及 `cli.d.ts` 逐字一致。离线安装 bin、23 个根 ESM 导出和 TypeScript 消费通过。三份真实台账 `check --json` 只读，0 error、报告逐字一致、前后 SHA 未变。W278 为 137／66／73，来自本机缺失的外部台账归档。各代码切片独立终审无阻断项。
- **平台和 owner**。Docker 客户端在本机但守护进程不可用，暂无 Windows 运行器，Linux／Windows 发行与故障矩阵未跑。#277 是否提供独立可信基线仍待裁定，与本轮差分基线独立。其他产品问题按约定在 #286 重构后复测。本轮临时允许普通推送，授权仅覆盖本轮，远端实际位置以文首命令及 `git ls-remote origin refs/heads/main` 为准。

## 第五十二轮（2026-12-05）

**范围**：先完成上轮终验并本地快进整合，再交付两项独立审阅设计：[等价 Markdown 扫描](../superpowers/specs/2026-12-05-issuemd-286-scan-work-design.md)和[正文判据诊断共享](../superpowers/specs/2026-12-05-issuemd-286-body-context-design.md)。无 `.idx`、无格式变化、不发包、不写测试者台账。#286 保持开放；远端状态用文首 Git 命令实时检查。

- **扫描和诊断**：整册解析和 `archiveInventory` 的围栏请求 3→1；已有归档掩码先命中缓存再求默认值。无 `<!--` 的正文跳过注释扫描，保留独立文本拷贝和全假掩码。`checkBodies` 在同一正文复用原始可见性，W268/W290 共用按需的 HTML 感知诊断视图；W270 的 ignored mask、起点 1/2 及块内视图保持独立。553 正文夹具只计 `checkParsedLedger`，围栏**请求** 7,210→5,557，约少 23%，不是完整状态机运行数。15 份包根可达声明逐字节一致。
- **测试减量**：退役 `criteria-roundtrip.test.ts` 的 `a flat cell without list markers keeps the joined signal`，原封不动的功能覆盖在 `criteria-items.test.ts` 的 `a flat closed cell reports joined items`。在隔离副本把 `criteriaJoined` 翻为 `false`，两者都在同一断言失败。保留独有历史格式和故障用例。本轮生产代码净增 23 行（复用边界，非净减量），`cli.ts` 未拆；另用 5 个测试覆盖扫描、局部注释和缓存契约。
- **终验**：类型检查、构建、全量 **3,034 通过／0 失败**（244 文件）、基准脚本测试 6 项、父版本与历史 parity 各 209 项、声明 15 份、离线安装 bin／23 个根 ESM 导出／TypeScript 消费、三份台账只读 0 error，前后 SHA 与同基线诊断字节一致；W278 仍是 137 / 66 / 73，本机缺归档，不算现场归档验收。独立终审无 Critical/Important；待补无判据正文的专门惰性预算（当前早退保留）。
- **测量**：Node 24.22.3、macOS arm64、暖输入，双构建顺序交替。`5mb-archive-find-dense` 的 25,000 命中及 stdout/stderr 逐字相同（stdout 11,239,355 B）。五对 e2e 的 TTFB 338.2→250.0 ms、墙钟 435.7→366.5 ms；七对复验 TTFB 290.4→244.3 ms、墙钟 366.7→384.9 ms。两组首字节更早，不宣称总耗时稳定提升。进程内 CPU 412.1→370.7 ms、RSS 210,736→211,040 KiB。5k `check` CPU 325.4→272.0 ms、RSS 91,008→89,968 KiB。5k 与 100 MB `check` 的墙钟初测变慢、复测反转；无稳定结论。小 `show` 五对 e2e 107.7→114.3 ms，未证明无回退。原始样本位于 `.superpowers/sdd/round52-benchmark-ExmdK2/`；缺失可用 `ISSUEMD_PROBE_CASE` 和现有脚本重建。没有本轮 p95 或跨平台性能承诺。
- **下一刀**：独立审阅通过测试钩子复现了同步重入可污染外层 `limits --dry-run` 的操作令牌；把四个 CLI 全局字段换成一个全局并不能修。先写重入 RED，再显式传递一次调用的状态，并以 `close`/`reopen`/`compact` 为首批真实工作流拆分；其余写动词和关闭项专门子模式尚未迁移。旧 `ParseIndex` 缓存等最后调用方退出才删。密集 `find` 归档约 19 ms 回读/复验仍保留，直接移除会失去归档变化检测；归档密集 `check` 的 8,000 次 evidence `framePseudo` 是独立算法候选。另继续量写放大、局部 diff、冷启动，不承诺通用 100×。
- **平台／owner**：Linux/Windows 发行与故障矩阵尚未执行；本机 Docker 守护进程未连接，也无已验证的 Windows 运行器。Windows 保持现有能力边界，不冒称支持归档写。#277 独立可信基线待 owner 裁定；其他产品问题等 #286 后复测。

## 第五十一轮（2026-12-05）

**范围**：[独立审阅后的设计](../superpowers/specs/2026-12-05-issuemd-286-close-attempt-design.md) / [实施计划](../superpowers/plans/2026-12-05-issuemd-286-close-attempt.md)。TypeScript、无 `.idx`、无格式变化、不发包、不写测试者台账。仅本轮获准在完整验证后合入并普通推送；授权不延续。

- **写尝试**：`EditPlan` 接受替换行或已物化候选，普通/归档入口绑定原稿。开放项 note 令牌仍使用指针改写前的已终止字节，保留正文 v3 校验仍使用指针改写后的未终止视图，只有字节相等时才复用最终解析。逐帧守恒证明保留；close-note 第二种填充按需构造。批量按顺序执行并保留最终原稿闸门，继承最后一次成功闸门的 `{content, parsed}`，原稿 warnings、逐步诊断和最终原稿诊断各自归属明确。`reopen` 仍先证明复原，再提升判据。`compact` 既有锁内复核、归档发布/fsync/回读、失败恢复和最多三次的 v3 发布前重规划未迁入通用执行器。已关闭项专门的 close 子模式还未迁移。
- **工作量**：生成夹具 `close` 的完整解析为 keep-body 5→3、drop-body 4→3、含 note 备份 6→5、no-criteria 四 ID 批量 6→5；默认备份 4→4，原稿、令牌/记录前视图、最终候选与守恒证明计作不同工作。普通 `close`、`reopen`、实际移动证据帧的 `compact` 成功预演检查次数 3→2。两 ID 批量检查次数由 6 降至 4；逐项与最终闸门均保留。
- **密集 `find`（只测量，不改算法）**：冻结第五十轮构建、Node 24.22.3、暖文件系统、独立进程，三对交替中位数。未插桩墙钟/TTFB 245.1/194.1 ms，插桩 251.1/203.3 ms。写出前约 133.3 ms：读取/解析 0.22/9.29，结构诊断 55.3，归档验证扫描 28.1，主台账匹配 3.2，归档匹配合计 27.7（**包含**载荷回读/解码/切行 6.33 与核哈希 11.29），scope 1.33、输出预算 1.37。渲染约 23.95、快管道写入与回调 19.51 ms。各段中位数与嵌套项不可直接相加；25 帧、25,000 命中/列数组、50,000 列号，未测分配字节和 GC 归因。六个 stdout 均为 11,239,355 B 且哈希一致。脚本和隔离构建保存在 `.superpowers/sdd/round51-find-R51a7c/`，原夹具 `refactor-probe-ILC8uT`；丢失时用 `5mb-archive-find-dense` 重建同规格夹具。优先调查结构诊断的重复扫描，以及二次归档读取是否能在不削弱验证、重复帧语义与异常回退的前提下退出，而非先优化约 1 ms 的 scope。
- **终验与集成**：最后增量通过定向 11 项及 TypeScript 独立审阅。类型检查、构建、`TZ=UTC npm test` 3,030 通过（243 文件）、历史与切片前两套 parity 各 209 项、包根可达声明 15 份逐字节一致。离线安装验证 bin、23 个根 ESM 导出和 TypeScript 消费。三份真实台账只读 `check --json` 均 0 error、SHA 不变，报告与切片前基线一致，W278 为 137 / 66 / 73。本地 `main` 已快进合入；远端状态以 Git 为准。
- **下一步**：优先把已迁移的工作流从 `cli.ts` 分离调用上下文、接缝和渲染，同时退出旧规则；迁其余写动词与旧 `ParseIndex` 调用方后才删旧缓存。然后验证密集搜索、大归档写放大、局部 diff、冷启动的实测候选。契约测试只有等价替代及反向验证才退役，补 Linux / Windows 发行矩阵。不把减半或 100× 作通用承诺。#277 独立可信基线待 owner 裁定；其他产品问题等 #286 后复测。

## 第五十轮（2026-12-05）

**范围**：承接[总路线图](../superpowers/specs/2026-12-05-issuemd-286-architecture-roadmap-design.md)，完成[共享读索引 Task 2–4](../superpowers/plans/2026-12-05-issuemd-286-parse-index.md)，再完成两份独立审阅设计的首批[编辑计划](../superpowers/plans/2026-12-05-issuemd-286-cell-edit-plan.md)及 [W201 预留证明](../superpowers/plans/2026-12-05-issuemd-286-w201-reservations.md)。保持 TypeScript、无 `.idx`、无文件格式变化、公开声明不变；不发包，不写测试者台账。owner 的本轮整合授权不延续；实际远端分歧现查 Git。

### 本轮实施与复核

- **读索引**：`LedgerDocument.index()` 惰性共享原始解析。首次目标行仍用原顺序查法；多 ID 才建精确表与可二分范围表，先到范围可遮住后到精确行，重复键/范围重叠退回旧规则，不展开。`list --with-body` 与 `show` 仅复用所选正文的原始局部遮罩，诊断仍检查全册；无围栏的 list 不留局部遮罩，`counts` 不为渲染建索引，通用 Markdown / stdin `read` 走原扫描。整册/局部/带遮罩/W270/归档载荷仍分别判定。无围栏 5k 夹具在旧扫描进入完整状态机 9,984 次，候选完整状态机与 `endsInFence` 各 ≤100；轻量前置判定的请求单列，不计为状态机。high-water/skipped/expunged/limits 遮罩只扫首个 H2 前的范围；旧共享缓存尚有调用方，不提前删除。
- **替换行写计划**：一次尝试绑定 `Loaded`、原解析和有序替换，物化不改原稿；仍走既有终止、验证、锁和提交。单条及批量 `status` / `priority` 共用行选择和拒绝逻辑，普通批量检查 3 → 2 次，同一索引只建立一次。`rename` 保留同摘要修正文及保留归档漂移、回执和 W205 顺序。保留双 BOM / CRLF、聚合拒绝和全跳过文本与 JSON 的差异。该切片 `cli.ts` −89、运行时代码 −33；未迁移复杂写事务。
- **W201**：独立 `withArchiveManifest` 仍完整验证所读归档，仅对 evidence/section/criteria 取所需载荷；body 不取，close-note 只保留键。保留各侧引用上限、预留类别和首出处，候选帧只追加到后侧。活动建议的工作计数为 4 次 opens、整份材料化读取 1 → 0；不复用主扫描，也不跳过后续可写性探测。foreign、坏头、读取失败或旧伪台账无法投影时走材料化回退。实际写入仍走原读归档/警告和提交规则。没有宣称异常回退也恒定内存。
- **契约收敛**：只退役了一个重复的解析身份用例，已映射到快照隔离测试；隔离副本去掉解析 memo 后替代测试 RED。历史格式、管道、并发和故障契约保留。本轮运行时代码 **28,501 → 28,726** 行（45 → 48 文件），`cli.ts` **10,616 → 10,549**。测试 **40,977 → 41,360** 行（240 → 242 文件）；144 个 `round*` 尚未批量收敛。不能将搬文件当减量。

### 可复跑测量

Node v24.22.3、macOS arm64，五轮交替中位数。读路径对第四十九轮，批量及 W201 各对切片父提交。W201 夹具额外放入有用的 evidence 引用帧，验证 W201、compaction、size 都触发且输出 1,000 B 逐字一致；不要与上一轮 677 B 夹具直接比绝对值。

| e2e 负载 | 墙钟 ms 旧 → 新 | TTFB ms 旧 → 新 |
|---|---:|---:|
| 5k `list --with-body` | 237.6 → 214.4 | 227.8 → 204.8 |
| 5k `show` | 221.9 → 173.6 | 204.7 → 162.8 |
| 小台账 `show` | 107.7 → 108.1 | 93.6 → 104.4 |
| 550 行 `priority` 批量预演 | 240.4 → 207.2 | 236.5 → 202.7 |
| 100 MB 活动 W201 `check` | 1,470.0 → 1,243.3 | 1,457.0 → 1,233.5 |

| 进程内 bench 负载 | CPU ms 旧 → 新 | RSS KiB 旧 → 新 |
|---|---:|---:|
| 5k `list --with-body` | 324.8 → 286.4 | 94,032 → 92,624 |
| 5k `show` | 298.0 → 261.5 | 91,104 → 81,552 |
| 小台账 `show` | 100.2 → 96.6 | 70,160 → 69,808 |
| 550 行 `priority` 批量预演 | 428.6 → 367.6 | 99,328 → 100,400 |
| 100 MB 活动 W201 `check` | 1,870.4 → 1,635.7 | 537,152 → 248,960 |

**密集 `find` 分段**：用第四十九轮 bin 的隔离构建插桩，25,000 命中 / 11,239,355 B，快慢消费者的输出哈希均相同。快管道：写出前 158.1 ms（不含启动）、迭代渲染 31.7 ms、UTF-8 写入及等待写回调 25.4 ms，端到端 309.6 ms、TTFB 232.0 ms；每个数据事件延迟约 4 ms 的慢消费者：169.3 / 33.0 / 763.7 ms，端到端 1,063.6 ms、TTFB 245.6 ms。下一步先细分写出前的结构诊断、归档验证、匹配与命中集分配；慢管道排空是独立成本。没有改搜索算法、输出或完整命中集。插桩复跑脚本在忽略目录 `.superpowers/sdd/round50-fOFRXS/profile-find.mjs`，参数为第四十九轮构建与已生成密集夹具目录；缺失时按 bin 的 `runForBin`、批迭代、write 回调三处复做。快慢数据不混作基线/候选，也不作 p95 保证。

复跑：`ISSUEMD_PROBE_CASE=<场景> node scripts/refactor-probe.mjs BASE CANDIDATE e2e|bench`。Round 49、读路径、首批写计划及最终构建保存在忽略的 `.superpowers/sdd/round50-fOFRXS/`，缺失时从相应 Git 对象重建。`parity` 用历史与父提交；`declarations` 对当前切片前的构建，从包根递归比较声明（不要把更早历史的内部声明变动当本轮回归）。

### 验证与下一步

- `npm run typecheck`，`TZ=UTC npm test` 3,019 通过、0 失败（242 文件），基准脚本测试 6 项，两个基线各 182 项 parity。含双向预演令牌、实际落盘、外来/损坏/缺失归档、500 个确定性损坏归档的投影对照。两次全量中，12,800 项成对正文次 ID 的单次 CPU 增长比分别碰到 3.49× 和 3.09×。隔离交替三次时，基线 1.49–1.64×、候选 1.56–1.65×，同负载大端 CPU 440–477 → 355–365 ms。闸门只在超过 3× 时追加两次大小配对、交替次序后取三个比例中位数；每次 3,000 ms 及中位 3× 的阈值不变。隔离验证一次异常可重测、持续异常仍失败。另一次旧管道测试在 Bun 子进程上 exit 1；对冻结基线复现 Bun 的 ENOTCONN（20 次 1 次），现以受支持的真实 Node 执行同一关管道契约，旧/新各 5 次通过。没有改变 bin 的生产 EPIPE 处理。
- 整合审阅发现 W201 内部导出泄漏至 `ledger-check.d.ts` 传递依赖 `ledger-search.d.ts`，已补可复跑 RED→GREEN 的 `declarations` 门禁；比对包根可达 15 份声明。保留所有公开 API，离线安装后验证 bin、根 ESM、包内声明和类型消费。独立审阅和基准任务不重建同一 `.dist-test`。
- 三份真实台账只读 `check --json`：0 error，诊断逐字一致，SHA 不变；W278 为 137 / 66 / 73，代表本机归档缺失，不是现场归档验收。
- **继续 #286**：先把 `close` 单条/批量迁到明确的一次尝试规划，再迁 `reopen` / `compact`，以实际命令退出旧候选和重复闸门。锁内身份/字节复核、归档原子发布/fsync/回读顺序及 `compact` v3 的发布前重规划重试边界保持。再按工作流拆 CLI 适配、每调用上下文和渲染，量实际删掉的规则。`list` 带围栏时选择/渲染还有重复的正文归属查询；只在测得代价后进一步合并。大归档写放大、局部 diff、密集命中集和冷启动继续按测量排序。
- 测试按用户契约归并，每条退役有替代和反向验证；不要按文件数量删除。macOS 已验，Linux/Windows 的发行与故障覆盖仍需完成。#277 独立可信基线仍待 owner 裁定，其他产品问题在 #286 后复测，未关闭任何 issue。

## 第四十九轮（2026-12-05）

**范围**：继续已独立审阅的[第四十八轮设计](../superpowers/specs/2026-12-05-round48-command-slices-design.md)及其计划的 Task 3/4；新增已独立审阅的[总体路线图](../superpowers/specs/2026-12-05-issuemd-286-architecture-roadmap-design.md)及[共享读索引实施计划](../superpowers/plans/2026-12-05-issuemd-286-parse-index.md)。在 `refactor/286-round49` 工作，合入与推送状态现查 Git。#286 继续开放；无 `.idx`、无格式变化，不发包，不写测试者台账。本轮 owner 允许完成后向 `origin main` 普通推送；#277 独立可信基线仍待裁定。

### 本轮实施与复核

- **元数据探测**：`prepareArchive` 与 `probeArchive` 共用定位、设备／硬链接／权限和内容拒绝判定。探测在同一 no-follow fd 上验证文件后按需取帧身份，文件级拒绝先于载荷解码。写准备保留整份原稿、摘要、选择快照；锁、原子发布、fsync 与磁盘回读未替换。`archiveWriteBlocked` 和 W201 的可写性检查使用探测，压缩与 size 共用成功或拒绝的同一结果。W201 另有独立的 ID 保留证明读取，未和可写性快照合并。
- **修正普通路径的真实热点**：第四十八轮的 `frameDiagnostics` 仍把全部帧 `source.load` 一次。现在只保留 W279/W288 的非 body/非 criteria 候选载荷，备份逐帧短借，body 与 criteria 按各自诊断需要再读。每帧同一保留载荷保持同一数组实例；短借只作为匹配输入。独立审阅发现探测曾先解码再拒绝硬链接，已用不依赖巨大文件的工作计数回归修复。
- **find 扫描与渲染**：流式回调直接取当前帧，不再每帧 `manifest.frames.find`；材料化与流式共用归档命中遍历。`run()` 仍返回字符串；bin 用同一 `FindOutput` 渲染器输出，批量 JSON 交给原生序列化器在最终缩进层编码，每批约 32K 码元、每次 UTF-8 写入 ≤48 KiB，等待回调并处理慢消费者和 EPIPE。超大结果先检查字符串上限预算，预算不足走原整体序列化，避免半截 JSON。独立审阅发现 stdout 背压会扣住结构诊断，现在提交首个写请求后立即发送 stderr，不等待 stdout 回调；回归在真实 Node 管道中延迟首回调验证。
- **运行时依赖**：共享读索引计划的 Task 1 已实施。`hash-scan` 从内部 `markdown-comments` 消费原有注释范围规则；`ledger-edit` 从 `round-stamp-syntax` 消费不依赖标签的低层 stamp 语法。`round-stamps` 保留已有入口和标签相关规则，消除两条闭环。发射 JS 图测试从三条回环证据 RED 到 GREEN；另检查 44 个发射的 `src` 模块，无静态运行时循环。未改标签规则，保留 `scan.ts` 及 `scan.d.ts` 原样。
- **覆盖补齐**：新增活动建议夹具 `100mb-archive-check-advice`，显式断言 W201、compaction、size 三支。find 回归覆盖 JSON／位置文本、含转义与 emoji 的长行、慢读者、关闭管道、结构诊断等待和超预算回退。测量脚本增加密集 find 的完整 stdout/stderr 字节对照，不只数输出长度。
- **基线与验证**：冻结 `.superpowers/sdd/round49-KE9k5I/round48-dist/`，另保留 Round 45 历史构建。开工前 2,993 测试通过；本轮最终全套、跨构建 parity、基准、真实台账、包安装结果见下节。三份本机台账只读：0 error、报告逐字节相同，W278 为 137 / 66 / 73，源 SHA 不变。根声明及其七个直接重导出声明文件逐字节相同。

### 可复跑测量

Node v24.22.3、macOS arm64，与冻结的 Round 48 构建每端交替五次取中位数。`e2e` 是实际进程，`bench` 是进程内 CPU/RSS。以下不是与历史 Round 45 构建对比，不能与上轮的绝对值混作同一实验。

| 负载 | e2e 墙钟 / TTFB，旧 → 新 | bench CPU / RSS KiB，旧 → 新 | 字节 |
|---|---|---|---|
| 100 MB 普通 `check --json` | 462.2 / 448.7 → 355.8 / 347.6 ms | 649.0 ms / 293728 → 531.5 ms / 130736 | 2,897 B |
| 100 MB 三支活动建议 `check` | 2609.9 / 2591.4 → 1576.9 / 1560.4 ms | 2713.7 ms / 928688 → 1686.8 ms / 528560 | 677 B |
| 5 MB 密集 `find`，25,000 命中 | 302.0 / 289.0 → 277.5 / 228.0 ms | 487.1 ms / 210112 → 463.3 ms / 213776 | 11,239,355 B，全文逐字节核对 |

普通 check 在最终参考重测达到 400 ms / 256 MiB 探索预算，但先前一组 e2e 约 534 ms，不承诺平台无关或 p95。活动建议仍有 W201 ID 保留证明的整份读取，以及主扫描、独立探测的 CPU。不能把旧普通夹具的耗时归因于建议。密集 find 本组 TTFB 占墙钟约 82%，未达 50% 探索目标；`bench` 的 RSS 约增 3.6 MiB，该指标来自程序化 `run`，不能当作实进程 bin 峰值。中间逐条 JSON 编码版本被原生批量编码替换。上表是性能切片完成时的结果；随后仅移动 stamp 规则和 import，未把该机械拆环单独计为提速。

复跑：`ISSUEMD_PROBE_CASE=<场景> node scripts/refactor-probe.mjs BASE CANDIDATE e2e|bench`；历史对照用 `parity`。基线目录在忽略的 scratch 内，非持久依赖，缺失时从 Git 和锁定工具链重建。

### 尚未完成与下一步

1. **继续 #286 主线**：从[共享读索引计划 Task 2](../superpowers/plans/2026-12-05-issuemd-286-parse-index.md#task-2-快照内按需索引)接手。`LedgerDocument` 按扫描语义共享围栏／正文／close-note 事实；已拆已知运行时环。不要只加一层新缓存而保留旧派生路径。
2. **写入统一**：共享 `EditPlan`，先 status/rename/priority，再 close/batch/compact，保留批量顺序、令牌、锁内复查、归档发布回读和 v3 重试边界。之后拆命令适配器与渲染器，删除旧实现；本轮尚未开始代码量收敛。
3. **剩余性能**：活动建议的 ID 保留证明需要可独立验证的引用事实投影，再消除其整份读取；剖析普通 check 的主扫描／解码 CPU。密集 find 命中集紧凑表示和长行算法另按测量决定。大归档写放大、局部 diff、冷启动和跨平台故障／发行矩阵仍待处理。
4. **代码与测试债**：本轮运行时 28,315 → 28,501 行（42 → 45 文件），`cli.ts` 10,600 → 10,616；测试 40,674 → 40,977 行（237 → 240 文件），`round*` 仍 144 文件 / 26,287 行。没有宣称减半，新增的故障覆盖先保留。测试按契约归并必须附旧用例→替代覆盖→反向验证映射。
5. **待 owner 的事项**：#277 独立可信基线未动。其他 dogfooding 问题仍等重构完成后复测。本轮推送结果以本节更新时的 Git 远端记录为准，不把历史 TLS 故障沿用成当前状态。

### 最终验证记录

- **最终闸门**：`npm run typecheck`；`TZ=UTC npm test`（`ISSUEMD_BUILD_DIR` 指向独占构建）3,004 通过、0 失败，240 文件；基准脚本测试 5 通过。历史与本轮父提交两个构建的 `parity` 各 127 项。离线 tarball 安装后 CLI、根 ESM 导出和 `--types node` 的 TypeScript 消费者通过；包根与七个直接重导出声明文件逐字节一致。只读真实台账对照及 SHA 如上。
- **并行复核的构建隔离**：拆环期间一次全量测试与审阅重建 `.dist-test` 竞争，31 项报 `MODULE_NOT_FOUND`（缺 `.dist-test/bin/issuemd.js`）。首次隔离构建的 bin 只有 owner 可执行，只有执行位断言失败；按正式构建设为 `0755` 后，最终整套重跑通过。独立审阅只读或使用独占构建，不和全量测试重建同一输出目录。

## 第四十八轮（2026-12-05）

**范围**：[设计增量与独立审阅裁定](../superpowers/specs/2026-12-05-round48-command-slices-design.md) / [实施计划](../superpowers/plans/2026-12-05-round48-command-slices.md)。#286 继续开放；无 `.idx`、无归档格式变化、不发包，不写测试者台账。本轮经 owner 授权在完成后推送 `origin main`；已快进合入本地 `main`，但推送时本机到 github.com:443 的 TLS 握手持续失败（`SSL_ERROR_SYSCALL`，解析到 198.18.x.x，疑似本地代理/网络拦截），多次重试未成功。**本地领先 origin/main 13 个提交，需 owner 在网络恢复后手动 `git push origin main`**；不强推。

- **流式 check（#292）**：`withArchiveFacts` 在 `withArchiveManifest` 上折叠每帧 claims、解码字节数（`Buffer.byteLength(payload.join("\n"))` 基准，非法 UTF-8 下不等于原始偏移差）与 section heading；载荷经同一 fd 按需读取，每帧每回调一个数组实例。`checkParsedLedger` 新增内部 `archiveSource` 选项，close-note 富化、framed citations、evidence 可达性与 W277/W278/W279/W288 全部经它消费；`checkLedger`/`ArchiveRead` 公开形状不变（声明文件与导出面逐字一致）。不可用归档（foreign/坏头）仍从 manifest 报 W277。独立审阅的 8 条裁定已折入 spec §10。
- **流式 find**：`findLedgerTextOf` 逐帧加载、搜索、丢弃归档载荷；台账命中顺序与 Unicode 列号不变。5 MB 密集夹具输出逐字一致（11,239,355 B）。分块 bin 输出与背压未做，TTFB 仍≈总耗时。
- **写路径结构化候选（#294 部分）**：`structuralView(lines, finalNewline)` 与 `parseLedger` 的行 extent 完全一致（含末尾空行差异，round-22  reclaim 回归由此修复）。`planOpenClose`、`planEvidenceCandidate`、compact 中间台账、reopen 的移除/指针/索引/正文定位、closed-criteria 重写都改用它；note 路径的候选解析在指针重写无变化时复用为闸门候选。5k 夹具：`close --dry-run` **8 → 4** 次解析（`--no-criteria` 2 次），批量 **16 → 8**，compact **5 → 3**；status/rename/priority 保持 2。新增 `parse-ledger` 测试 stage 使计数可观测。
- **可复跑测量**（Node 24.22.3、macOS arm64，基线为第四十五轮冻结构建，交替执行取中位数；`e2e` 与 `bench` 分开）：
  - `100mb-archive-check`：e2e **847 → 494 ms**（另一次 5 轮 701 → 465），CPU **862 → 656 ms**，RSS **597,760 → 295,968 KiB**；输出 2,897 B 逐字一致。仍未达 400 ms / 256 MiB 探索目标，差距主要在建议探测仍整份打开归档。
  - `100mb-archive-siblings`：wall **553 → 332 ms**，CPU **741 → 500 ms**，RSS **457,504 → 100,064 KiB**；输出 3,863 B。
  - `100mb-archive-find`：wall **575 → 416 ms**，RSS **592,848 → 148,784 KiB**；输出 655 B。
  - `100mb-archive-close-patch`：wall **1,285 → 1,042 ms**，RSS **1,333,616 → 743,504 KiB**；输出 2,128 B。
  - `68k-similar-frame-check`：wall **29,367 → 1,792 ms**（约 16×），CPU **29,876 → 2,405 ms**；输出 6,872,026 B。RSS 略增（577,760 → 587,440 KiB），因为流式路径仍保留全部帧元数据与诊断。
  - `5mb-archive-find-dense`：输出 11,239,355 B 逐字一致；RSS **225,040 → 211,040 KiB**；e2e 无确定提速（253 → 264 ms，噪声带内）。
  - `5k-close-preview` e2e **373 → 322 ms**；`5k-check` 194 → 194 ms；`5k-list` 176 → 171 ms。
  - 复跑：`ISSUEMD_PROBE_CASE=<场景> node scripts/refactor-probe.mjs BASE CANDIDATE e2e|bench|parity`。
- **验证与集成**：`npm run typecheck`；`TZ=UTC npm test` **2,993 通过、0 失败**（237 文件）；基准脚本测试 5 通过；跨构建 `parity` **127 项**；500 个确定性损坏归档的流式/缓冲差分一致。三份本机台账只读 `check --json`：0 error、SHA 不变（dogfood / cafe / orca 存档副本）。离线 tarball 安装后 CLI 与根 ESM 导出通过；skill 导航与阅读预算测试通过。公开声明文件与导出面与基线逐字一致。
- **未完成（下一轮）**：① 建议探测元数据化（`probeArchive`）并在 `cmdCheck` 内串接压缩/size 一次探测，W201 保留独立重读——这是 100 MB check 达到 400 ms/256 MiB 的主要剩余工作。② 密集 `find` 的分块输出与背压。③ `LedgerDocument` 的共享 `ParseIndex`（围栏/close-note/正文可见性一次派生）。④ 提取共享 `EditPlan` 类型并把 status/rename/priority/close/compact 的预演与应用统一到它；`cli.ts` 适配器拆分与运行时循环依赖（hash-scan → round-stamps → ledger-edit）消除。⑤ 测试按契约归并（每条退役有映射）。⑥ #277 独立可信基线需 owner 裁定，本轮不做。
- **代码量**：运行时 27,789 → 28,315 行（+526，主要是 facts 模块与流式生产者）；`cli.ts` 10,551 → 10,600 行。本轮是性能切片，代码收敛尚未开始；测试 40,674 行不变。

## 第四十七轮（2026-12-04）

**范围**：[独立审阅的设计增量](../superpowers/specs/2026-12-04-round47-archive-reader-design.md) / [实施计划](../superpowers/plans/2026-12-04-round47-archive-reader.md)。#286 继续开放；无 `.idx`、无归档格式变化、不发包，不写测试者台账。

- **归档试点**：`parseArchive(Buffer)` 和文件清单共用帧规则及有序损坏重同步。`read --archived` 在同一 no-follow fd 上校验全归档，只按需取目标帧；保留短哈希歧义、同帧去重、原始诊断和内容哈希。保留现有 `ArchiveRead`/`checkLedger` 兼容入口。缺主归档时，`check` 和写入准备的提示逐份扫描旁系，只保留帧身份；`find` 不再扫描它不用的旁系。发布、锁内复查、`fsync` 与磁盘回读不删不换。独立代码审阅发现缓冲模式可能因不可能的坏帧计数退化为平方级：加 RED→GREEN，恢复按行算出的尾界提前验证；分开处理 owner 查找与读盘错误。终审另核对旁系、诊断复用和区段索引，未报阻断项。
- **读写及测试**：区段归属查询从线性扫前缀改为有序边界二分，保留唯一可见附录的 H3 规则；剪断扫描和状态定义上的两条反向依赖，未完成全模块拆解。`status`、`rename`、`priority` 原稿同解析身份时复用完整诊断，三种预演的完整检查各 **3 → 2 次**，完整解析仍各 2 次。`EditPlan` 目前只承载已验证候选和无变化判定，不是完整的事务／归档发布计划。五个测试套件共用 scratch 夹具，保留 46 个原用例与 176 次断言，夹具改动净少 40 行；本轮总运行时代码净增 249 行，`cli.ts` 净增 16 行（未完成代码量收敛），测试源码含新故障覆盖净增 229 行；未做所有 skill 示例的自动执行。
- **可复跑测量**（Node 24.22.3、macOS arm64，基线与候选每端五次交替，中位数）：`e2e` 端到端/首字节，`bench` CPU/RSS，不能混报。`100mb-archive-read` **460 → 260 ms**、TTFB **450 → 256 ms**，CPU **480 → 304 ms**，RSS **377 → 87 MiB**；输出 21 B。缺主归档、四份旁系共 100 MB 的 `100mb-archive-siblings` **583 → 364 ms**，CPU **765 → 531 ms**，RSS **334 → 98 MiB**；输出 3,863 B，确认四份都提供恢复线索。
- **性能边界**：`100mb-archive-check` **816 → 793 ms / RSS 392 → 393 MiB**，不报确定提速、仍未达 400 ms / 256 MiB 探索目标；`5mb-archive-find-dense` **349 → 356 ms / RSS 214 → 212 MiB**，25,000 命中、列号验证、两端 stdout 均 11,239,355 B。定向试点的内存仍随最大物理行、清单、诊断及选中载荷增长，损坏重叠可以重读；未测磁盘字节、并发、多平台。复跑：`ISSUEMD_PROBE_CASE=<场景> node scripts/refactor-probe.mjs BASE CANDIDATE e2e`，另跑 `bench`；`parity` 专测行为和落盘。
- **验证与集成**：`npm run typecheck`、隔离构建及全套 `TZ=UTC npm test` **2,984 通过、0 失败**（236 文件）；基准脚本测试 **5 通过**，跨构建 `parity` **127 项**，含双向应用原预演令牌、读错误和落盘字节。还对比了 5,000 个缓冲解析与其中 625 个真实 fd 的确定性损坏变体。三份本机台账仅只读 `check --json`，与基线字节一致、0 error、SHA 不变；W278 分别为 137 / 66 / 73，不把缺归档当现场验证。离线 tarball 安装、CLI、根 ESM 导出和 skill 导航通过。完整重构尚未交付，本轮不推送；现查 Git 分歧，不沿用上轮状态。
- **下一步**：① 给主归档 `check` 做整命令流式切片，涵盖 W279/W288 的精确跨数据集（不跨帧）匹配、W289、关闭记录、压缩建议和 W201 的独立重读；不把仅流式入口当完成。② 密集 `find` 先保证验证完成再输出，保留顺序、Unicode 列和 `run` 结果形状，再测背压与首字节；归档临时发布和回读另测写放大。③ 继续按范围和语义收敛 `ParseIndex` 与 CLI，迁移单条/批量 `close` 和 `compact` 共享写计划，保留逐项判定、内容守恒及原重试边界；归并契约并完成发行矩阵。④ 非重构 dogfooding 重构后再测，#277 只有需要检测两份文件同时外部回滚时，才需 owner 裁定独立可信基线。

## 第四十六轮（2026-12-04）

**范围**：[实施计划](../superpowers/plans/2026-12-04-round46-architecture.md)，沿用上一轮独立审阅的 #286 总方案。本轮只改 issuemd 仓库与生成夹具，不改测试者台账或全局 skill，不发包。

- **读命令（#288–#290）**：`LedgerDocument` 内部区分原始字节、解码原文与规范化写视图，读命令每份快照复用原解析。`check` 使用结构化检查入口，`list`/`show` 共用按范围加载归档的诊断用例；未完成 CLI 适配器全拆分和围栏/正文的完整 `ParseIndex`。保留 stdin、BOM、CRLF、非法 UTF-8 及 `limits --id` 的原始字节摘要语义。
- **关闭与归档（#291/#292/#294）**：同字节串才共享序列化原稿、候选解析；标准归档 `close --dry-run` 的 BOM+LF 和 BOM+CRLF 夹具各 **10 → 8** 次整本解析；纯 LF 夹具上逆序 `close 3 2` **19 → 16**，`--keep-body` 保持 10 次、`--drop-body` 保持 8 次。批量按原顺序判定，只保留累计影响，不保留每阶段的台账解析。预演只构造待追加后缀，完整补丁不再解码旧归档以数行。在不变的验证范围内建立帧分组，保留短哈希歧义与原顺序；独立终审发现将索引挂到可变 `ParsedArchive` 会取到旧帧，复现后改为局部索引，直接查找仍读取实时数组。旁系提示的载荷留存优化暂缓：公开 `checkLedger` 的选项仍接受既有 `ArchiveRead.siblings` 形状，应在流式读取试点中引入兼容边界。未更改锁内字节/身份验证、发布、持久化和磁盘回读，未引入 `.idx`。大归档本身仍全量读取。
- **实测与复跑**：Node 24.22.3、macOS arm64，交替执行，每端五次。`node scripts/refactor-probe.mjs BASE CANDIDATE e2e` 测实际 CLI 首字节、输出字节、总耗时；`bench` 单独采 CPU、峰值 RSS。`ISSUEMD_PROBE_CASE=100mb-archive-close-patch` 等可选。100 MB 完整关闭预演补丁：中位端到端 **1,312 → 1,079 ms**，CPU **1,634 → 1,398 ms**，峰值 RSS **1,303,680 → 743,600 KiB**，两端 stdout 均 2,128 B。100 MB `check`：**766 → 688 ms**、RSS **595,408 → 402,800 KiB**，仍未达到 400 ms / 256 MiB 探索目标。68k 相似帧整命令 **1,295 → 1,278 ms**，此前一组测量方向相反，不报确定提速。这是固定夹具的测量，不是整体 100×；未完成多平台、磁盘字节或协作并发性能矩阵。
- **测试及 skill（#295/#296）**：四套历史契约共享隔离夹具，净少 7 行，不删独有断言。运行时代码净增约 104 行，`cli.ts` 少 12 行；本轮建立接缝和可测门槛，未完成代码量收敛。skill 增加按命令、诊断码定位的索引和自动注册表／锚点检查；部分示例仍由既有测试执行，未覆盖全部示例。其他测试继续按具名契约渐进归并，不按数量删。
- **跨版本与真实数据**：`npm run typecheck` 和隔离 `.dist-test` 构建通过，`TZ=UTC npm test` **2,967 通过、0 失败**（235 文件），独立 Node 基准脚本测试 5 通过。用本轮起点 `main` 的独立构建比较候选，运行 110 项脚本对照（含双向预演令牌／落盘、未建归档和已有归档三种文件尾的完整补丁）。本地三本台账只读 `check --json` 与基线逐字一致、0 error、SHA 不变；W278 分别为 137 / 66 / 73，缺失归档不当作有归档的验证。离线 tarball 临时安装通过 CLI、根 ESM 导出、skill 索引检查。
- **下一步**：① 给完整 CLI/读视图与 `EditPlan` 分阶段实现，继续保留批量关闭的顺序判定、复杂候选的守恒、`compact` 限域重规划与回读；② 无 `.idx` 的流式归档清单及定向读取试点，测缺归档/多旁系、密集命中 `find`、多数大帧和写放大，保证损坏重同步和读回等价；③ 继续测试归并及端到端包装、发行平台验证，重构结束再复测旧问题。#286 不关闭；#277 仍需独立可信基线裁定。按文首命令核对 git 状态，不把本文写死到 HEAD。

## 第四十五轮（2026-12-04）

**范围**：[架构总方案及独立审阅裁定](../superpowers/specs/2026-12-04-architecture-performance-design.md) / [首批实施计划](../superpowers/plans/2026-12-04-round45-architecture.md)。继续 TypeScript；保留所有现有功能、文件格式和 CLI/库契约，不以代码减半或 100× 作为强制门槛。总方案尚未全部落地，#286 不要标已完成。

- **已完成**：`gateCandidate` 复用同一原稿／候选解析，批量关闭仍按原顺序逐项校验；小夹具 `status`/`rename` 各 3 → 2 次解析，`check` 本来就是 1 次。关闭复核清点按同一解析复用；带归档的清点单独算。没有复核帧示例时不按正文逐段查末尾围栏。W279/W288 对较多候选走精确行序列 Aho–Corasick，状态数有上限，不跨备份帧匹配；小批与超预算仍有精确回退。没有 `.idx`，也没有流式读盘。
- **审阅与验证**：先独立审阅总设计，再独立终审源码。终审发现残留 CR 导致错误复用、共享前缀导致内存预算误触发慢路径；补用例确认 RED→GREEN。`npm run typecheck`；`TZ=UTC npm test` **2952 pass / 0 fail**（232 文件）。[双版本对照](../../scripts/refactor-probe.mjs) 共 98 项通过，含 BOM/CRLF、非法 UTF-8、W279/W288、双向应用原令牌及实际落盘、compact v3 应用时的计划外变更。测试者台账、Cafe、Orca **本机存档副本**只读 `check` JSON 与基线逐字一致、均 0 error、SHA 未变。缺归档的 W278 分别为 137 / 66 / 73；不能当成现场归档通过。
- **实测**：Node 24.22.3、macOS，5 轮逐次交替执行，中位墙钟：约 5k 行 `check` 199.6 → 194.8 ms，`list --with-body` 175.9 → 170.1 ms，`close --dry-run` 358.7 → 348.0 ms。8,000 个共享首行帧的 `check --json` 4,247 → 406 ms（10.5×）；CPU 4,228 → 698 ms，峰值 RSS 中位 194,176 → 197,840 KiB（略增），输出均 812,018 B。这不是整体 100× 或归档 RSS 实现。重跑：`node scripts/refactor-probe.mjs BASELINE_BUILD CANDIDATE_BUILD parity`，把 `parity` 换成 `bench` 测性能。原发布前构建的本机备份在 `.superpowers/sdd/2026-12-04-round45-architecture/baseline-dist/`（忽略目录，不是持久依赖）。
- **接手顺序**：① #288/#289 从 `check`、`list`、`show` 的内部 `LedgerDocument` 接缝开始，区别 raw bytes / original text / normalized write text；逐命令做对照，不能另造平行解析器。② #294 将独立写用例迁到共享 `EditPlan`、减少不同中间候选，保留批次逐项决定和原锁内检查；收敛 `validateEvidenceMove` 的预留号证明与发布归档快照绑定。③ #292 先做无索引流式读取试点，用 100 MB 实测全命令 RSS（含 compaction 建议、siblings 和大量搜索结果），再决定 `.idx`。#295/#296 尚未实施完整的测试归并和 skill 导航。以上无需等待 owner 才能开始。
- **延期分诊**：旧 handoff 的“本地领先两个提交”已过时，开始时本地和 `origin/main` 一致。dogfood 索引已关闭 #155/#234/#241/#271/#279/#281/#284。重构后先复测 #300/#251（裸 `S` 仍可更换目标，完整 token 拒绝）、#301/#302/#303（expunge 取证遗漏、搜索范围、W289 假阳性）、#297/#306（日期与轮次证据冲突、stop 保护）；本轮未修这些产品问题。#304 的 `missingIds` 两套诊断不一致已实测，#277 仍需独立可信基线的产品裁定。
- **集成**：本轮的提交、快进合入及一次普通推送已由 owner 授权，授权不跨轮延续。核对实际远端状态用文首命令；禁止强推。

## 第四十四轮（2026-12-04）

**本轮状态**：判据候选保护、关闭预演和四项提示改动已实现。见[独立审阅后的设计 §F](../superpowers/specs/2026-12-04-round44-criteria-and-copy-design.md#f-独立设计审阅后的裁定本节优先于上文)与[执行计划](../superpowers/plans/2026-12-04-round44-criteria-and-copy.md)。测试者台账仍只读，由测试者复测和更新状态；第八十九轮测的是第四十二轮，不是当前版本。

- **#124/#155/#241**：新增非 advisory W290。已有判据列表后，普通散文或短注意类标签后的可见换型／重启列表，若未被现有诊断覆盖，则按候选行号报告；不擅自扩大 `criteriaItems`。从正文取判据的单条／批量关闭 exit 2、零写入，`--keep-body` 也不放行；先修正文或用明确审阅过的 `--criteria` / `--no-criteria`。`show`、`list --with-body` 与 `check` 显示同一候选诊断。明确的独立节、盖章复核及不可见示例不报。不能推断任意 Markdown 的作者意图；未识别的自定义标签仍是边界。
- **#124 独立文案**：尾部围栏的 W268 提醒审阅围栏内容，不再断言正文读取已排除它；解析和 `--keep-body` 的旧判据投影不变。
- **#284**：单条、批量 `close` 正文备份的预演默认只在台账 diff 显示正文，归档新增显示帧摘要。`--archive-patch` 恢复组合 diff；两种展示的令牌、`nextCommand`、JSON `archive` 元数据及落盘内容一致。`prune --to-archive` 本轮不改展示。仓库 canonical 夹具实测：单条 1880 → 1513 B，双条 2983 → 2265 B（完整补丁 → 默认摘要）。
- **#193/#256/#260/#234**：W272 指出关闭表与归档行、合并行先预演 `split`，对重叠、过宽、未登记引用等明显阻碍给原因；`new` 在成功后不再建议用跳过编号重复创建；同名拒绝给 `show` 和 `existingId`／`existingIds`、`existingSummary`。`--before` 候选不把未盖章句子当可用锚点，重复句子保留有效 occurrence 序号。重复关闭备注回执给 `noteKey`，连续去重、A-B-A 与 plan 重放语义不变。
- **#277 需单独裁定**：维持「所有写者走 CLI」及原契约，本轮不加状态、不承诺检测外部整份回滚。台账与归档一起被替回旧版时，同一组磁盘字节既可能是合法旧快照，也可能是回滚，W288 无法区分。建议先把协作目录的版本控制/备份和对账作为使用约束；只有实际需求要针对事后回滚提供机械证据时，再 spec 一个**可选、独立于台账目录回滚范围**的可信对账基线。需要 owner 定跨设备同步、合法恢复时重设基线的流程，以及只告警还是禁写；不使用文件 mtime 或内嵌代际假装解决问题。
- **待测试者复测**：优先 #124/#155/#241、#284、#193/#256/#260/#234 和有真实归档的 #279/#281；#271 原 38 连空可只预演收拢。#258 的副本归档改名入口、#261 的逐 ID note 是独立后续需求。旧第八十九轮多数转绿项无需重做；#280 W287 仍 advisory。
- **验证**：分支终审后与快进合入 `main` 后，`TZ=UTC npm test` 均为 2938 pass / 0 fail（229 文件）。独立代码审阅发现 HTML 遮罩、旧诊断重叠、插入隐匿候选、提示可执行性等问题；修复后定向复审通过（112 项）。已快进合入 `main`，合入后 `npm run typecheck`、`npm run build` 和全局 CLI 的三本台账只读复测通过：SHA 均不变、0 error、0 W290。真实归档仍不在本机，W278 分别为 127 / 62 / 609，不能当作现场归档测试；`compact --dry-run` 的写入准备仍 exit 3。短参考 1857 B，与 `SKILL.md` 合计 8162 B，阅读预算测试通过。
- **推送**：本轮已合入本地 `main`，尚未推送。远端在一次 HTTPS 错误后恢复可达；自动权限模式因单次推送授权位于粘贴块而拒绝操作。由 owner 手动推送，或在普通消息明确授权后再推。文首命令可核对分歧；不强推，授权不延续。

## 第四十三轮（2026-12-04）

**目标**：#277/#281 的未认领归档帧可见、并可按内容安全复用；#279 的 `compact` 只应用审阅过的搬移意图，不因无关 issue 写入作废。没有持久写日志、编号倒退检测或外部整份写回保护；台账与归档都被替回合法旧版时，工具没有独立证据。附录清理与通用预演操作绑定各走独立小计划，避免与 compact 的 v3 契约混淆。

- [本轮 spec](../superpowers/specs/2026-12-03-round43-multi-agent-design.md) / [四个任务的 plan](../superpowers/plans/2026-12-03-round43-multi-agent.md)。本轮接手复审明确同一归档快照贯穿守恒与发布、锁外做规划/守恒、仅未发布前的 E130 可自动重试、证据块按标签出现次数报变化。按 W288 → 帧复用 → v3 codec → 限定重规划次序。
- **开始前重现**：计划外 #4 的追加让 #3 的 compact v2 退出 4；`ledger-write` 故障后有单帧、`check` 0/0，同 id 追加再重试则上一轮证据重复两份且有 W279。外部回滚夹具中重用 #21，`check` 0/0；不得把 W288 描述为能检测任意外部回滚。
- **可观察中间态（#277/#281）**：`check` 的 W288 与 `archive.unclaimedFrames` 只报告载荷仍在台账、尚无活指针认领的帧。恢复/重开也可留下这种状态，不证明有崩溃或外部覆盖；不计入 `--strict`。同号唯一开放正文要逐字匹配；criteria 排除。W279 仍表示原文已不在台账或备份里、无活指针的孤儿帧。
- **复用（#281）**：可安全认领的 evidence 完整块、section 可归属的前缀只补差异。多个候选选最长非重叠，超集、边界歧义、短哈希歧义、重复活指针不复用；验证失败试旧整段（仍须解析校验）或不写。正常路径的台账和归档字节与基线逐字一致。
- **限域重规划（#279）**：compact 新预演默认 v3，应用只在原选择器重规划。已审阅的文字、原始判据单元格或指针变化退出 4 并点名；计划外新候选留在台账。最多三次总尝试，只在归档发布前可自动重试。v3 仅接受今/昨、帧日期沿预演；超过 16 KiB 时明示退回绑定整表的 v2，已有 v1/v2 验证规则保留。
- **补遗 #271**：原 38 连空夹在两个有效的关闭复核帧之间，现 W286 可见且可预演收拢；列表/普通 H3/缩进/字面块的旧保护不放宽。仅 ledger-only 的有效帧清单参与。见 [spec](../superpowers/specs/2026-12-04-appendix-note-seams-design.md) / [plan](../superpowers/plans/2026-12-04-appendix-note-seams.md)。
- **补遗 #251**：预演的 `S-<identity16><inputs16><operation16>` 绑定动词、目标、参数（含内联判据），`expunge --to` 同时绑定规范目标与父目录身份，应用后端再复核。旧完整预演令牌 exit 4 需重新预演，裸 S 仍是内容基线，`--if-plan` 不变。预演产出的 `nextCommand` 可直接执行；完整令牌不可叠加 `--if-plan` 或 `adopt --report` 写出额外报告。见 [spec](../superpowers/specs/2026-12-04-preview-operation-binding-design.md) / [plan](../superpowers/plans/2026-12-04-preview-operation-binding.md)。
- **基线与对照**：`TZ=UTC npm test` 初始 2838 pass，整合前 2908 pass / 0 fail（227 files）。607,020 B 夹具在预演后先保证计划外追加：v2 0/20，v3 20/20；追加 v2 24/24，v3 20/20，双方 0 exit 4，每轮 `check` 0 error。v3 最长一次完整应用 395 ms，是持锁时间上界，不是直接测时。源码三本台账只读 SHA 未变、`check` 均 0 error；本机对应归档缺失，W278 正常，W288 计数无法验证，不是「归档中没有未认领帧」。
- **下一轮优先**：#124/#155/#241 的判据保护。隔离夹具 `**验收判据**` 下 `1. A`、`2. B`，接普通散文或 `**注意**`，再接 `- C` 或重启编号 `1. C`。当前 `show` 只读 A/B，`check --strict` 0，`close --criteria-from-body --drop-body` 0 后 C 永久不在产物里。建议先保护正文来源的关闭路径，对无明确复核标签的歧义列表点名并要求审阅，保留正常带明确复核标签的独立列表作负对照。未修前避免对这种正文使用 `--drop-body`；用显式复核过的判据并保留备份。围栏提示与 `criteriaItems` 意义不同是另一尾巴，不混修。
- **次级待办**：#193 W272 在合并行提示不可执行的直接 prune，应该提示 split；#256 `new` 成功后再建议同标题 `--id` 会撞重名；#260 重名应给既有 id/`show` 而非鼓励重复创建；#234 幂等已有 note key 仍仅在散文里。#215 允许显式移除最新轮次但无持久记录、#111 的字面反斜杠新模式、#158 legacy 批转换及语义无改动识别先不扩大契约。#134/#146/#227/#231/#238/#244/#273 是复测/操作记录，不代表独立待实现需求。
- **全分支终审**：发现两处归档边界（只复用时回读同字节却换 inode、完全同名同载荷的节在整段去重阶段误认领）；各有 RED/GREEN 回归，回读补身份比较，歧义整段直接拒绝；定向复审通过。
- **验证**：终审修复后 `TZ=UTC npm test` 2910 pass / 0 fail（227 files）。已快进 `main`，`npm run typecheck` 与 `npm run build` 成功；全局 `issuemd` 仍链接本仓库。合入后对 dogfooding / Cafe / Orca 只读复测，三个 SHA 前后不变且均 0 error。W286 分别 5 / 3 / 18 段（46 / 6 / 36 空行），dogfooding 原 L6626–L6663 的 38 连空预演有出口，未应用。三份归档文件本机不存在，因此 `compact --dry-run` 写入准备仍 exit 3（W278）；W288 使用有归档的隔离夹具验证，不把真实台账的未观测值记成 0。
- **任务逐项对账**：D3→T1（W288 与契约）；D1→T2（未认领帧复用、实际指针证明和归档竞争）；D2→T3/T4（严格 codec、限域重规划、重试边界和回兼容）。#271、#251 补遗有独立 spec、plan、RED/GREEN 与任务审阅。`--strict` advisory 清单、CLI help、spec 与 skill reference 都随行为更新。
- **第四十二轮复测候选**：#213、#267、#268、#269、#270、#272、#274、#275、#276、#282、#283；#278 按单章号小夹具验收，原可搬量不一致未复现。#280 的 W287 按第四十二轮 spec 是 advisory，与测试者「`--strict` 失败」不同，建议沿用以避免目标真丢失时没有退出路径。本轮未改变测试者台账状态。

## 第四十二轮（2026-12-04）

依据：
- `issuemd_dogfooding/issue-20261124.md` 第八十四轮复测（#273，HEAD `5fdb675`）与测试者新立的 #267–#283；#283/#275/#272/#213/#271/#282 亲手复现，#274/#278 由读代码确认。
- owner 裁定（2026-12-03，会话中）：A+B+C 三组为本轮；#280 并入；推翻四处旧裁定（#283 必须先预览、#213 令牌绑文件身份、#278 改单章号方向规则、#280 记录 expunge 去向）；#251 并入统一 exit 4 信封；D 组（#277/#279/#281）另立第四十三轮 spec，其中 #277 只加 warning 与契约、不加状态文件、不查编号倒退。owner 睡前授权：全部做完、按推荐执行、合入 `main` 并 push `origin main`。

文档：spec `docs/superpowers/specs/2026-12-03-round42-contracts-and-hygiene-design.md`（一次独立审阅 2 Critical + 8 Important 全部折入）；plan `docs/superpowers/plans/2026-12-03-round42-contracts-and-hygiene.md`（17 任务）；第四十三轮 spec/plan 同批落地但未实现。

### 本轮做了什么

删除与数据安全：
- **#283（A1）**：`body --drop-block` 必须先预览（与 `section --drop` 同一闸，exit 2 + 可照抄命令）。证据入口保护**不在删除时做链接解析**（两次审阅共查出 8 个误判形状后的裁定），改为 `check` 的 **W289**：每个 `issuemd-evidence-*` 锚点若在全台账无任何字面提及 → 报出并让 `--strict` 失败（非 advisory）。
- **#276（A2）**：`expunge` 在规划时用 W210 同一判定拒绝会让「并入 #N」悬空的删除；补救按来源行形态给可执行命令（普通号 `add`，区间/逗号行 `split`，后缀或超宽行给手工提示）。
- **#275（A3）**：区间行的 close note 归属改为整行覆盖匹配；`closeNotes` 每项新增 `id`；损坏时 `closeNotesComplete:false` 必附解释性诊断；`movedOut` 同一修正。顺带消除 `list --with-body` 的平方级过滤与 `ledger-check → ledger-read` 运行时循环。
- **#271（A4）**：附录空行——写入侧不再在帧组之间产生 2 连空；新增 **W286（advisory）**、`check --json.size.blankRunLines` 与 `sync --blank-lines`。**注意**：Task 4 在批次派发中被跳过、终审才发现，补齐时改为失败安全判定（只在两侧都是纯正文时才动空行），代价是列表项下的空行会漏报。
- **#274（A5）**：`size.openBodies` 与 W201 共用 `bodyBytesOf`（不含标题行），两者数字一致。
- **#280（A6）**：`expunge` 写 `<!-- issuemd:expunged-to: … -->` 记录去向（相对台账目录、百分号编码）；`show`/`new --id`/`reopen`/二次 expunge 带 `(moved to PATH)`；新增 **W287（advisory）** 与 `check --json.expunged`。

脚本契约：
- **统一 exit 4 信封（B1，含 #282/#251/#279 判据 4）**：`retry(message, reason, detail)`，`reason` 为 `ledger-changed | plan-changed | wrong-file | inputs-changed | lock-held | lock-lost | input-unstable`；`--json` 带 `reason`、当前 `snapshot`、按需 `inputs`/`lock`/`changed`；文本模式（锁类除外）加 `snapshot: S (current; re-run the preview)`。锁内 `readRaw` 的 E130、manifest 捕获竞争都归入 4。
- **#272（B2）**：读命令 `--json` 失败统一 `{ok:false,code,command,error}`；解析失败按命令声明的 `json` 选项判断；`list` 与 `show` 的旧信封逐字节不变；`list` 的错误 usage 也保持原样（仅 `--help` 宣传 `--ids-only`）。
- **#213（B3）**：预览令牌改为 `S-<identity16><inputs16>`；应用顺序 身份 → 输入 → 内容；旧 16+16 令牌 exit 4 提示重新预演；裸 `S` 仍只比内容。**这是对外可见的变化**：所有钉死裸 `S` 的脚本需改用预览给的令牌。
- **#268（B4）**：应用成功回执加 `snapshotBefore`；`snapshot` 语义不变；`--help`/spec/concurrency 明确「应用预演用 S-I，不要用裸 snapshot」。
- **#269（B5）**：`list --json --ids-only`；`references/reading.md` 加两种取法对照表，示例由测试真实执行。
- **#253 判据 2（B6）**：`adopt`/`unlock` 补 `receipt`；逐动词预演回执测试扩到 7 个动词。

精简可用性：
- **#278（C1）**：只剩一个章号时，无章块凭自身证据（轮次号 < 最小有章轮、日期 < 最早章日期，两者都有须都成立，冲突或无法证明则保留）可被 `--keep-latest` 搬走；无效日历日期不作证据。真实台账：Orca 新增 33,577 B 可搬（原 16,806），dogfood/cafe 不变。
- **#270（C2）**：`--all-open --to-archive` 文本与 `--json.batch` 给批次汇总，位置在逐项明细之后、`next:` 之前（保住「stderr 末行是 next:」协议）；`compaction.md` 补 `items[]` 字段与可执行 jq 示例。
- **#267（C3）**：`limits FILE --id ID` 走只读派发，给 `bodyBytes`/`bodyLines`/`limits`/`remaining`；越限写入与预演给 `after/limit/over` 与 `wouldExceed`，下一步只在确有可搬轮次且能通过真实闸门时给出归档命令，否则给 `REVIEWED.md` 审阅副本命令（`check` 与写入用同一句）。

### 有意行为变化（需知会消费者）

- 预览令牌 `S-<identity16><inputs16>`；round-41 的 16+16 令牌被拒（exit 4，「older build」）。
- 所有写动词 exit 4 的 `--json` 信封新增 `reason`/`snapshot`；文本多一行 `snapshot:`（锁类除外）。
- 读命令 `--json` 失败现在有信封（此前 0 字节）；写命令 help/version + 未知选项仍给信封，读命令不给。
- 应用成功回执新增 `snapshotBefore`；`adopt`/`unlock` 新增 `receipt`。
- `body --drop-block` 不再能裸调用；`check` 新增 W286（advisory）、W287（advisory）、W289（**非** advisory，`--strict` 会失败）。
- `list --json` 新增 `--ids-only`；`list --all` 文本表头沿用第四十一轮；`--with-body` 的 close note 新增 `id` 字段。
- `--keep-latest` 在单章号下会多搬严格更旧的轮次（Orca +16,771 B）。
- `sync --blank-lines` 新增；`check --json.size.blankRunLines` 新增。
- manifest 捕获竞争由 exit 2 改为 exit 4（`input-unstable`/`ledger-changed`）。
- `sync --criteria-items --drop-record` 在记录已不存在且带 `--dry-run --confirm` 时回执 `dryRun:true`（原 `false`）。

### 验证

- `npm run typecheck`；`TZ=UTC npm test` 合入 `main` 后 **2838 pass / 0 fail**（222 files，15,444 asserts）；`npm run build`。
- 审阅：spec 独立审阅 1 次；17 个任务各有任务审阅（T1 五轮、T2 两轮、T3/T5 一轮、T6 四轮、T7 一轮、T8 一轮、T9 两轮、T10/T12 两轮、T14 一轮、T15/16/17 两轮）；全分支终审 7 Important + 1 Minor，一个修复波次 + 两轮定向复审。
- 三份真实台账只读复测：SHA 前后不变、0 error；按码计数除新增诊断外与 main 基线相同。`check.compaction.bytes` 与隔离副本上的 `--all-open` 预演搬移字节完全相等（6,274 / 46,908 / 34,720）。Orca 的 1 条 W289 经核实是真阳性（`<a id="issuemd-evidence-516">` 无任何链接）。
- 测试者台账的 `<stem>.archive.md` 本机仍缺失（W278 属正常，owner 2026-12-02）。

### 测试者可复测或关闭

1. 先复测 #283（裸 `--drop-block` 应 exit 2）、#276、#275、#274（`size` 与 W201 一致）、#280。
2. 契约类：#282/#251（exit 4 信封带 reason/snapshot）、#272（读命令失败有信封）、#213（副本应 exit 4）、#268（`snapshotBefore`）、#269（`--ids-only`）。
3. 精简类：#278（Orca 可搬量增加）、#270（`batch:` 行）、#267（`limits --id` 与越限提示）。
4. 需注意的判据变化：W289 让 `--strict` 失败（测试者 #283 判据 3 允许非 advisory 诊断）；#271 的 W286 在列表项下的空行会漏报（已记入偏离）。

### 未做 / 下一轮

- 第四十三轮（#277/#279/#281）在本轮交接之上续做，见本文最新轮次小节；当时只有 spec 与 plan 合入 `main`。
- 延后的 minor：W289 在散文提及 `#anchor` 时会漏报、附录诊断无 `id`；`--keep-latest` 的时间窗边界；`sync --blank-lines` 在列表项/缩进行的空行漏报；`check` 的 W201 归档探测最多 3 次（超出给审阅副本命令）；round22/round25 的既有边界。
- 第四十二轮的一个流程教训：Task 13 被并进 Task 4 后，批次派发直接跳过，唯一发现者是全分支终审——下一位接手者请以「spec 每节都有对应任务且任务台账逐项打勾」作为收口检查。

## 第四十一轮（2026-12-03）

依据：
- `issuemd_dogfooding/issue-20261124.md` 61 条开放项在第四十轮 HEAD 上逐条复现（4 个只读子代理，影响大的亲手复现）；会话中途测试者提交了第八十一轮复测（台账 `e1d5a96`，在 `55bcbad` 上测，新立 #266），又做了一次只读分诊（新旧两个构建逐条复现）补进本轮。
- owner 在会话中的裁定（2026-12-03）：第四十轮报审全部同意；第一批范围同意；瘦身提示、归档丢失出口、#262 按建议做；#251 维持第三十九轮裁定只补文档；#234 A-B-A、#230 `--if-unchanged` 外移用应用日、#235 删最新帧静默、归档只增不减 维持原裁定；后缀号跳号按整数部分记录；SKILL.md 由实现方评估精简；同意加第三批（round17 基准、第四十轮小尾巴、测试者零碎、盖章文档）。
- owner 离开前授权：全部做完、遇问题按推荐执行、最后报审、合入后 push `origin main`。

文档：
- spec：`docs/superpowers/specs/2026-12-03-round41-dogfood-triage-design.md`（A–J；**§E 优先于 §A–§D，§G 优先于 §F，§I 优先于 §H，§J 为实现中裁定**）。四次独立审阅（A–D、F、H 各一次，另有终审）全部折入。
- plan：`docs/superpowers/plans/2026-12-03-round41-dogfood-triage.md`（16 个任务）；只读复测：`docs/superpowers/plans/2026-12-03-round41-rehearsal.md`。

### 本轮做了什么

阻塞与数据安全：
- **#266（A1/E1）**：被 fence/注释/raw HTML 遮住的 `## 附录` 只在遮挡块未闭合（会吞掉真附录）时才拒绝；正文里闭合围栏的示例不再让整本台账 close 失败。两处 close 守卫、`--keep-body` 守卫、`move-evidence` 共用 `hiddenAppendixHeadings`；`check` 用同一判定报 W266（hidden）。台账没有可见附录时仍一律拒绝（安全方向）。
- **W281（A2）**：去掉会剪判据的「or renumber it」。**W268+W281（A12）**：拒绝里只在「does not help」处出现一次 `--keep-body`，W264 嵌入文本同样处理。
- **#262（B1/E2）**：带轮次章的标签行在 `criteriaBoundaryHints` 的向后扫描里与复核类标签同等对待；追加闸门在盖章之后判定。`**现场**：…` + 列表等合法追加不再被拒；手写（无章）句形标签 + 换型列表仍报 W268（#155 契约不变）。三份真实台账 W268 计数不变。
- **W285（H1/I，新码，advisory）**：开放正文最后一处非空 `**关闭时判据**` 规整后与 `**验收判据**` 不同 → W285；从正文关闭（默认、`--criteria-from-body`、`--keep-body`、批量）exit 2，`--criteria TEXT`/`--no-criteria` 放行；reopen 就地更新已有的单行 `**关闭时判据**`；`body --drop-block 关闭时判据` 现在允许。

出口与提示：
- **复核标签同日重复（A3）**：`body --append`（含 `--before`）首个标签是 `复核|复测|复跑记录（日期）` 且重复时自动改名为 `… 2`/`… 3`，`--json relabeled`。
- **锁（A4）**：同主机死 pid、锁龄不足 60 s 时提示「约 K 秒后自动回收」，不再引向手删；未来的 `started` 改用 mtime 计龄、下限 0。
- **限定名判据（A6）**：`**验收判据**（全局）` 的 W261、`new`/`body` 回执、`sync --criteria-labels` 都给同一条 `body --relabel` 命令。
- **manifest 缺文件（A7）**：exit 2（原为「可重试」的 4）。
- **无变化预演（A13）**：`snapshot: S (no changes to apply)`，不给 `next:`。**`--fix-hashes`（A5）**：按列判断是否在注释里，带章标签行上的 hash 可修。
- **编号（A8/A9/A14/E4）**：W282 文案加「误删先从 git 恢复」；外删且被正文引用的号可由 `sync --expunged` 登记（close-note 占用的号、后缀兄弟号除外）；`new --id 24a` 按整数部分记录跳号。W282 单缺号时带 `id`。
- **W284（A10）**：报整段区间的行数（含有字行数）与字节，等于 `section --drop` 实际删除量。
- **W206（H3b）**：文案末尾 `; read as one list of N items`。`--keep-body` 关闭两段判据时单元格按读视图重编号（A11），`new`/`body` 文本模式打出新引入的 W206。
- **第四十轮小尾巴（F2/G）**：`find` 命中已 expunge 号的归档帧标 `table: "expunged"`；manifest 只差末尾空行视为无变化；无写入的提前返回也校验 `S-I`（`expunge` 写前校验）；`new --id` 因外移帧占号被拒时给「先 `--from-archive`」出路（所属行开放时）。
- **测试者零碎（F3/G）**：`list --all` 文本加 `## 索引`/`## 已关闭` 表头；单号 W250 带 `(closed row L<n>)`；W278 复制提示写明前两行。

新功能：
- **`sync FILE --archive-lost (--dry-run | --if-unchanged S)`（B3/E3/J）**：归档文件**不存在**时，把指向它的指针/marker 改写为可见的丢失记录行 `> 外移内容已丢失：kind=… key=… sha256=…（… 缺失，日期 由 issuemd sync --archive-lost 记录）`，判据单元格后缀改为 `（全文已丢失）`；之后的归档写入新建归档。kept-body 内的 marker 不改（提示先 reopen）；丢失记录行结束标签块；兜底：任何开放项的判据条目、边界提示或判据类诊断（W206/W261/W264/W268/W281/W285）会变就 exit 3 不写。不可逆。`reopen` 丢失正文 → 骨架；`（全文已丢失）` 行 reopen 须 `--criteria`；`show --json criteriaLost`；`expunge` 连丢失记录一起搬。
- **瘦身提示（B2）**：`check --json.size.openBodies {bytes, share, largest}`；台账 ≥ 128 KiB 且开放正文 ≥ 50% 时文本多一行 `size: open bodies hold … largest #… ; closing a finished issue moves its body to <归档名> (issuemd close '<file>' ID --dry-run)`，归档被阻塞时改为指向 compaction 行。

其他：
- round17 三条基准改为 CPU 时间 ≤ 3 s + 12800/6400 规模比 < 3（变异测试：平方实现 11.8 s、比值 3.8 失败）；多进程测试显式 30 s 超时。全量测试在高负载下不再偶发失败。
- 逐动词预演回执测试（H2）。SKILL.md 6590 → 6268 B（规则 3 改为「执行预演末行 `next:`」，规则 4 加 `--archive-lost`，advisory 清单加 W285）；`concurrency.md` 写明脚本取 `nextCommand`/`ifUnchanged`，`.snapshot` 不覆盖输入文件（#251）。

### 有意行为变化（需知会消费者）

- 新码 W285（advisory）；W266 新增 hidden 形态；新选项 `sync --archive-lost`；`check --json.size.openBodies`；`find` 的 `table` 可为 `expunged`；`--json relabeled`。
- 文案变化：W281、W268（有 W281 时）、W261（限定名）、W282、W271 第二类、W284（整段计数）、W250、W278 复制提示与缺归档出口、W206 后缀、锁提示、无变化预演的 snapshot 行。
- `close` 在正文 `**关闭时判据**` 与 `**验收判据**` 不一致时 exit 2（含 `--keep-body`）；manifest 文件不存在 exit 2；无写入路径给伪造 `S-I` 现在 exit 4。
- `body --append` 重复的复核族日期标签自动改名（原为 exit 2）；`new --id Na` 写 skipped marker；`sync --expunged` 可登记被正文引用的外删号。
- `list --all` 文本多了表头行；`--keep-body` 多段判据单元格重编号。

### 验证

- `npm run typecheck`；`TZ=UTC npm test` **2554 pass / 0 fail**（合入后的 main）；`npm run build`。
- 审阅：spec 四次独立审阅；16 个任务各有独立任务审阅（T7、T9、T10、T12、T13 各一轮修复 + 定向复审）；全分支终审 1 Critical（C1：`--archive-lost` 把紧跟判据的外移指针读成判据项）+ 若干 minor，修复波次 + 定向复审又发现 W281 消失的漏洞，按裁定补了兜底。
- 三份真实台账只读复测：SHA 前后不变；按码计数与 base 构建逐码相同；#266 在真实 dogfood 台账上已解；`--archive-lost` 在三份副本上 68/49/265 条全部记为丢失、应用后判据逐项不变。详见 rehearsal。

### 测试者可复测或关闭

- 给测试者的完整复测清单见下方「给测试者的复测清单（第四十一轮）」。

### 未做 / 下一轮

- #251 E132 补 `expected/actual`：与 owner「维持第三十九轮裁定」冲突，未做。
- 延后的 minor（不影响正确性）：手贴的丢失记录行（仅本工具台账引用输出时可能）会结束判据块；W285 在正文没有 `**验收判据**` 时文案仍说「would use 验收判据」；多行手写 `**关闭时判据**` 会被追加第二处（W275）；`adopt --report` 在伪造 `S-I` 时先写报告文件；`inCommentSpan` 对行内代码里的 `-->` 偏保守；W206 去重缺专门测试；`docs/spec.md` 没有行长守卫（多行 > 1000 字符）。
- #111 可逆编码、expunged marker 记录去向仍延后。

### 给测试者的复测清单（第四十一轮）

可以直接转发：

1. **先复测 #266**：`close` 在 dogfood 台账上已能走到正常分支。之后可按第八十一轮结论关闭：#104 #111 #160 #164 #212 #223 #229 #232 #233 #236 #239 #241 #243 #247 #250 #255 #248 #209 #227 #238 #146（复测汇总类）。
2. **第四十一轮修好、请复测后关闭**：#266、#262、#241（W281 文案）、#265（同日重复复核标签自动改名）、#222（锁提示；无 `lock` 动词按旧裁定）、#239（限定名判据给 `--relabel`）、#123（`--keep-body` 单元格重编号、W206 写明合并条数）、#124（文案矛盾）、#237（判据 4：W285 + close 拒绝）、#245（W282 带 id 与恢复提示）、#250（外删被引用号可登记）、#247（W284 整段计数）、#253（逐动词回执测试）、#258（W278 写明前两行）、#263（`--all` 表头）、#193（W250 表格行号）、#256、#246、#235、#249。
3. **判据需对齐（工具行为按 owner 裁定，不再改）**：#27（W202 至少一位数字）、#111（反斜杠明示而非拒绝）、#124 判据 4、#155、#199、#214 判据 4 / #159（只外移到 `<stem>.archive.md`）、#215 判据 1/2（`allowRemove`；W280 只在写入时报）、#217、#222 判据 1、#228 判据 3（E101）、#229/#230（`--if-unchanged` 外移用应用日）、#234、#235 判据 2、#242 判据 3、#246 判据 2–4、#249 判据 2、#251 判据 1、#257、#258 判据 4、#259 判据 2、#261 判据 2、#264 判据 3（`supersededBy`）、#265 判据 3。
4. **测试者第八十一轮误判（附证据见本轮分诊）**：#123 判据 1（读视图已是 1–4 编号）、#209 判据 4、#214 判据 2、#215 判据 4、#222 判据 4、#246 判据 2 后半、#253 判据 2 的 null、#261 判据 3。
5. **台账上要人处理的**：orca L7955 附录引言移回 `## 附录` 正下方（W284）；cafe 257 个缺号是否 `sync --expunged` 登记由测试者决定。dogfood 的游离正文测试者已清理。若某台账的归档文件确实找不回，可用 `issuemd sync FILE --archive-lost --dry-run` 预览后登记丢失（不可逆，先确认 git 与副本里都没有）。

## 第四十轮（2026-12-03）

依据：
- `issuemd_dogfooding/issue-20261124.md` 新增 #259–#265（测试者在 `ae96b6f` 上测），按当前 HEAD 逐条复现后只做仍成立的部分；第三档 #235 #245 #246 #247 #249 #250 #256 #216 按第四十轮草案实现。
- owner 在会话中的裁定（2026-12-03）：第三十九轮报审全部同意（含草案 §9 四点：W282 advisory、expunge 目标纯 Markdown 不读回、不把归档帧再搬到别的文件、close-note 外移 `keep-latest` 必填）；#265 选 (a)；#264 选「只追加 + `--supersedes`」；#261 选位置参数多 id + 共用选项。
- owner 离开前授权：全部做完、遇问题按推荐执行、最后报审、本轮结束后 push `origin main`。
- 环境：owner 改用 node 24（nvm 默认）；本轮在 node 24.22.3 下 `npm ci` + `npm run build` + `npm link` 重装了全局 `issuemd`（仍是指向本仓库的 link）。

文档：
- A+B spec：`docs/superpowers/specs/2026-12-03-round40-close-workflow-design.md`（独立审阅 1 blocker + 10 should-fix 折入 **§12，§12 优先于 §3–§11**）；plan：`docs/superpowers/plans/2026-12-03-round40-close-workflow.md`。
- C spec：`docs/superpowers/specs/2026-12-02-round39-history-hygiene-design.md`（§11 优先）；plan：`docs/superpowers/plans/2026-12-03-round40-history-hygiene.md`。
- 只读复测：`docs/superpowers/plans/2026-12-03-round40-rehearsal.md`。

### 本轮做了什么

A+B（关闭工作流，#259–#265）：
- **#265**：开放项上 `close --note` 不带 `--status` → exit 2，给两条可直接粘贴的命令（重放原命令加 `--status 已修`；`printf … | issuemd body FILE ID --append --body-file -` 只追加记录）。重开项的旧关闭记录不报警，`show` 标「重开前」，`show --json closeNotes[].beforeReopen`。
- **#259**：所有 `--if-plan` token（`close --note` 两条路径、`compact`、`close --criteria-manifest`、`body --from-manifest`）绑定台账身份 `ledgerIdentity` = realpath + 父目录 dev:ino；符号链接与目标视为同一文件；不匹配的 exit 4 文案点名「token 绑定预演时的文件与内容」。`--if-unchanged` 仍不绑路径。
- **#261**：`close FILE ID ID… [共用选项] (--dry-run | --if-unchanged S[-I])`：开放行逐个在内存里规划（与单 id 共用 `planOpenClose`），全部通过才一次写（归档帧一次追加、台账一次替换）；被拒 id 全部列出、`nothing written (k of n refused)`；`--json` 用 `ids`；批量与逐个关闭的字节完全一致（7 种夹具锁住）。
- **#264**：`close … --note … --supersedes KEY`（只追加）：新帧标记 `supersedes=ID.N`，`show` 双向标注「取代 / 已被…取代」，非法关系（悬空、跨 id、指向更晚、被取代两次）报 W273 且不显示为事实。
- **#263**：`list --all` 一次解析两表、单一 snapshot；只给关闭类 `--status` 自动读已关闭表；开放+关闭混合要 `--all`；`--json` 失败（exit ≥ 2）一律错误信封，exit 1（无匹配）保持原形状。
- **#260 #262**：`--before` 未命中列表带行号、重复次数与 `--occurrence`、判据标签标 `(criteria)`；append 被拒文案给出「以标签行开头」与 `--before 验收判据` 两条出路（句子形粗体单独说明）；预演也打 W281；`close --criteria-file` 多行文案先推荐 `--criteria-from-body`。
- docs/spec.md §9 现在逐行镜像 `--help`（有守护测试）。

C（已关闭历史清理与守恒）：
- **expunged / skipped marker**：`<!-- issuemd:expunged: 3,5-9 -->`、`<!-- issuemd:skipped: … -->`（前言、高水位之后）；格式错 E133；expunged 号永不再分配，`show N` exit 1、`reopen N`/`new --id N` exit 2 点名 expunged；W265 把 expunged 视为仍在。
- **#246 `expunge FILE ID… --to PATH`**：已关闭单号行连同其台账内附属物（body/criteria/evidence 指针、附录 close-note 帧与外移指针块、判据条目记录、附录 kept-body）逐字搬进纯 Markdown 目标文件（表格 + 每 id 一个 `## Attachments of #ID` 围栏段），归档文件不动；W279 不再报 expunged 号的帧；expunged 号还有表行 → W265；崩溃重跑不重复；目标的保护同归档文件。
- **#245 W282**（advisory）：`1..上界` 中不在任何表行、不在 expunged/skipped、不被 W225/W271/归档轮次表格/close-note 占用的号，每台账一条；`sync FILE --expunged (--dry-run | --if-unchanged S)` 一次登记；上界 > 100,000 时跳过并打 note。
- **#235 close-note 帧外移**：`close FILE ID --notes-to-archive --keep-latest N`、`compact --close-notes keep-latest=N`；原位留 `**外移记录**` 指针块；`show` 读回与外移前一致（多 `archived` 标记）；note key 续号跨外移；W283（advisory）报 key 断号；归档读不到时 `--supersedes` exit 3；`check` 对外移帧也校验 supersedes。
- **#249**：已外移判据的已关闭行 `close --criteria` → exit 2；`--replace-archived-criteria` 显式替换并立刻报 W279；再外移时条目相同则认领旧帧不写新帧；W279 只看每 id 最新判据帧。
- **#247 W284**（非 advisory）：附录受管块之后、下一个标题之前的游离正文；出口 `issuemd section FILE "### TITLE" --drop/--to-archive`，或移回 `## 附录` 正下方（若是附录引言）。受管块插入点改到附录引言之后。
- **#250 #256**：W271 分三类口径（expunged 不报 / skipped / 「已登记但行被删」）；`new` 因前向引用或 `--id N` 跳过的号写进 skipped marker，`--json skipped`。
- **#216 `body FILE ID --relabel OLD --to NEW [--occurrence K]`**：只改一行标签名，冒号后文字与章不动；W275 文案改为指向它。

### 有意行为变化（需知会消费者）

- 开放项 `close --note` 无 `--status` exit 2。
- 旧的 v1/v2 plan token（本轮之前预演的）一律不再匹配（exit 4，重新预演即可）；token 跨文件（含同内容副本）exit 4。
- `close` 接受多个 id（必须有门禁）；新选项 `--supersedes`、`--notes-to-archive`、`--keep-latest`、`--replace-archived-criteria`；`compact --close-notes`；新动词 `expunge`；`sync --expunged`；`body --relabel/--to`；`list --all`。
- `list --status <关闭类>` 不再 exit 1 报错而是读已关闭表；`list --status 开放类 --closed` 由 exit 1 改为 exit 2。
- 新码：E133（marker 格式错，error）、W282（advisory）、W283（advisory）、W284（**非** advisory，会让 `--strict` 失败）。
- `show --json closeNotes[]` 新增 `beforeReopen`、`supersedes`、`supersededBy`、`archived`；`check --json` 新增 `notes`、`size.strayAppendixBytes` 与按 kind 的帧计数；W271 文案三分。
- 写入 close-note 帧、判据条目记录、归档指针时，若 `## 附录` 下有引言文字，块插在引言之后（以前插在 `## 附录` 正下方）。
- 第四十轮之前的 issuemd 读到 `kind=close-note` 的归档帧会静默接受（不报 W277），只有本版起才报未知 kind。

### 验证

- `npm run typecheck`；`TZ=UTC npm test` **2455 pass / 0 fail**（合入后的 main）；`npm run build`。
- 审阅：A+B spec 独立审阅 1 次；两份 plan 共 14 个任务，每个都有独立任务审阅（A+B Task 6、C Task 2/3/4/6 各有一轮修复 + 定向复审）；两次全分支终审（各 2–3 个 Important），各一个修复波次 + 定向复审。
- 三份真实台账只读复测：SHA 前后不变；按码计数只多了预期的 W282（三份各 1）与 W284（dogfood、orca 各 1，均为真阳性）；`check` 耗时 +7% / +9%。详见 rehearsal 记录。

### 测试者可复测或关闭

- **可关**：#259 #260 #261 #262 #263 #264 #265；#235 #245 #246 #247 #249 #250 #256 #216。第三十九轮列出的可关项不变（测试者尚未在第三十九轮之后的代码上复测）。
- **判据需对齐（主动拒绝或等价实现）**：#259 判据 2「stderr 点名两个路径」拒绝（token 只含哈希）；#260 判据 2 的分组以 `(criteria)` 标注 + 行号实现，判据 5 `alternatives` 字段拒绝；#261 判据 2 逐条 note 暂不做（共用 note）；#264 用 `supersededBy` 代替 `retracted`、`date` 代替 `createdAt`；#265 判据 2 由 `body --append` 等价满足；#245 判据 2 用 marker + 一次登记代替快照；#246 判据 3 拒绝；#235 判据 2 只报中间断号；#249 判据 3 旧孤儿按「只看最新帧」成为历史、不逐条列出；#256 字段名 `skipped`。
- **测试者台账上要人处理的（我们不写）**：dogfood L5186–L5248 的 20 行游离正文（W284，即 #247 本身）；orca L7955 的附录引言 blockquote（W284，移回 `## 附录` 正下方即可）；cafe 的 257 个缺号可用 `issuemd sync FILE --expunged --dry-run` 预览后决定是否登记。

### 未做 / 下一轮

- 后缀 id 跳号：`new --id 24a` 不记录被跳过的 21–23（W282 仍会报它们，`sync --expunged` 会把它们永久作废）——与 §7 扩展一起等 owner 定。
- 批量关闭每个 id 都跑完整门禁：24 个 id 在 464 KB 台账上预演约 6.6 s CPU，可接受，未优化。
- `SKILL.md` + `new-and-close.md` 已到 8189 / 8192 B（#224 阅读预算），以后加内容须先删。
- 已外移的 close-note 没有搬回动词（历史只读）；已外移判据在已关闭行上没有原地恢复动词（走 reopen）。
- 延后的 minor 见本轮 SDD 台账（`.superpowers/sdd/2026-12-03-round40-*/progress.md`，git 忽略，仅本机）：T1 哨兵式拒绝标记、T4 手拆指针块的标签计数、T5 recorded-claim 无测试、`find` 把 expunged 号的归档命中标成 closed 等。
- #111 可逆编码仍延后。

## 第三十九轮（2026-12-02）

依据：
- `issuemd_dogfooding/issue-20261124.md` 62 条开放项按第三十八轮代码分诊：4 个只读子代理逐条复现，#241 与 #237 亲手复现。第三十八轮之后新增 #229–#258 共 30 条；有争议的老条目 15 条按用户视角重判。
- owner 在会话中的裁定：
  - 第三十八轮报审四项：归档文件在测试者机器上，不用关心（只关心 issue 文件）；锁的残余风险要优化（本轮做了 pid 命名空间）；不做一次性补盖章，同意；注入标签带日期，同意。
  - 与旧裁定冲突的 5 点「按建议走」：裸 `sync --criteria-items` 当预览（推翻 #212 旧裁定）；W202 至少含一位数字（推翻 #27 旧裁定）；#111 可逆编码延后；#155 只动寻址不动边界；两个头都有轮次号时按轮次号比较（改第三十七轮 compaction 规则）。
  - owner 离开前授权：全部做完、遇问题按推荐执行、最后报审、本轮结束后 push `origin main`。

文档：
- spec：`docs/superpowers/specs/2026-12-02-round39-triage-design.md`（builder check 7 问全部按推荐裁定，写在 §12；**§12 优先于 §4–§7**）。
- plan：`docs/superpowers/plans/2026-12-02-round39-triage.md`；只读复测：`docs/superpowers/plans/2026-12-02-round39-rehearsal.md`。
- 第四十轮设计草案：`docs/superpowers/specs/2026-12-02-round39-history-hygiene-design.md`（第三档：`expunge` 关闭行退役、缺号检查、close-note 帧外移、判据指针不再静默丢、附录游离正文、占号口径、`--relabel`）。独立审阅 3 blocker + 6 should-fix 已折入 §11；§9 有 4 个待 owner 裁定点。

### 本轮做了什么

- **#241 W281**（非 advisory）：判据列表在另一个非判据标签下续编号（`3.` 接在 `1. 2.` 后）时报出；`close` 拒绝（含 `--keep-body`）；W268 后面还有续编号时改为建议「移动散文」而不是「加标签」。
- **#237 reopen 回写判据**：已关闭项用 `close --criteria` 改过判据时，`reopen` 把表格判据写成正文的 `**验收判据**`，旧判据块（含别名块）整体改名为 `**重开前的验收条件**` 保留；只对 `已修` 行；先校验恢复字节再改写，改写后自检不过就退回第三十八轮行为；`--json` 带 `criteriaPromoted`。
- **#251 复合快照 `S-I`**：读入 `--body-file`/`--criteria-file`/`--note-file`（含 stdin）的写动词，预演给 `--if-unchanged S-I`；输入变了 → **E132** exit 4（E131 已被占用）。只给 `S` 仍可写，打 note。输入按参数名排序后哈希，交换参数顺序不影响。plan 动词（manifest、compact）仍用 `--if-plan`。
- **#248**：开放项外移轮次里的自由表格编号在归档 evidence 帧中继续占号，移动不再「释放」编号；`check` 的 W271 与 `show` 的「cited at」也看得到帧里的引用；close 的 note 改说 `#N was at Ln`。
- **#240 复核头**：无序复核头只认标签名 `复核|复测|复跑`（可带 `记录`、可带编号）；它们永远保留、不计入 N、不作 riding；旧 `narrow` 写的 `**复核记录**：YYYY-MM-DD` 当作日期证据；两个无章头都有轮次号时按轮次号比较，章仍优先。
- **#239**：整行 `**X**（…）` 无冒号也是标签，名字与带冒号形态相同；判据块内部的这种行仍是内容；W261 在 check、写入回执、close 拒绝三处给同一行号和同一提示（`missingCriteriaHint`）。`**验收判据**（全局）` 与带冒号形态一样是限定标签，不是 canonical 判据（W261 点名并给改名提示）。
- **#229/#230 v2 plan token**：`v2:YYYY-MM-DD:HASH`，日期一并哈希；跨零点应用用预览日写帧；v1 仍接受。`--if-unchanged` 路径（注入标签、章日期）仍用写入当天。
- **预览契约**：裸 `sync --criteria-items`/`--drop-record` 等同 `--dry-run`（exit 0、`ok:true`）；预演回执前缀 `preview: `；每个预演给 `nextCommand`（`--json`）与末行 `next: …`（插在 `--` 之前、`=`/`~` 等起首的词加引号，已用 sh/zsh/bash 真机回放）；`(no changes)` 的预演不给。
- **小项**：同一 note 在已关闭项上重放 → `(no changes)`、`duplicate:true`（只比最新一帧，日期不参与）；manifest `items[].recordLines` 用原台账行号；`show --json` 按 id 未命中给错误信封；`body --append` 缺 `--body-file` 点名。
- **#124 尾巴判为不是缺陷**：第三十八轮里 `show --json .criteriaItems` 与关闭单元格本就一致（都含围栏行），默认 close 也已拒绝。本轮试过「截掉围栏」，审阅发现会吞掉围栏后的判据，已撤回。
- **锁**：锁文件多一行 `pidns=`（Linux `/proc/self/ns/pid`）；自动回收（含 sentinel）要求命名空间相同或双方都读不到；锁里没有、本进程有 → 不自动回收，`unlock` 可清（标为旧版 issuemd）。
- **#155**：句子形粗体从 `show`/`list --with-body` 的 `labels`/`labelBlocks` 键里拿掉，内容并入上一个**非判据**块（判据块后面保留自己的键）；`--before` 指向句子 exit 2；`--label`/`--block` 仍可锚定；带章的句子标签照常是标签。共用层不变（compaction、盖章、W206/W275、W280、`--drop-block` 都照旧）。
- **#252**：`复核记录（日期） 2` 不再判成句子。**#27**：W202 与 close 时的 hash 包裹都要求至少一位数字。**#123**：读视图的扁平 `.criteria` 按条目重新编号（关闭单元格不变）。重复标签：`new`/`body --body-file` 引入时 `--json.warnings` 带 W206/W275（原已如此，补了回归测试）。
- **文档与文案**：help 与 `reading.md` 对齐真实 JSON 键和开放状态（#232）；`check-codes.md` 定义汇总四个桶（#254）；`--body-file` 拒绝文案给三条出路、`--drop-criteria` 回执合并（#257）；区间行 prune 指向 `split`（#193）；缺归档时文本 W278 合并为一行、提示复制/改名台账怎么做，同目录有帧对得上的 `*.archive.md` 时直接点名（#258，≤16 个、>64 MiB 跳过，只读一次）。

### 有意行为变化（需知会消费者）

- 新码 W281（`--strict` 失败）；新错误 E132（exit 4）。
- `--if-unchanged` 可接受 `S-I`；预演提示与 `--json` 多 `inputs`/`ifUnchanged`/`nextCommand`，文本末行 `next: …`。
- plan token 改为 v2（v1 仍可用）。
- 预演 `receipt` 以 `preview: ` 开头。
- 裸 `sync --criteria-items`/`--drop-record` exit 0。
- `reopen` 可能改写正文判据（见上），`--json` 带 `criteriaPromoted`。
- `show --json` 的 `labels`/`labelBlocks` 不再含未盖章的句子键（判据块后除外）；`--before` 指向句子 exit 2。
- 无冒号 `**X**（…）` 成为标签：`narrow --note` 第 2 行起有这种行 exit 2；`body --append` 输入里带判据名的这种行 exit 2。
- 全字母 hex（如 `deadbeef`）不再报 W202、也不再被 close 包进反引号；UUID 片段也不再被包。
- compaction：裸 `**复核记录**` 等无序复核头保留并列入 `unordered`（可与 `candidates` 同时出现）；表格编号不再阻止外移。
- `show --json` 按 id 未命中：stdout 有错误信封。
- 锁文件多一行 `pidns=`。
- 文本 `check` 缺归档时 W278 只一行。

### 验证

- `npm run typecheck`；`TZ=UTC npm test` **2258 pass / 0 fail**（终审修复后）；`npm run build`。机器高负载时 round17 计时基准仍可能偶发失败（本轮最后几次未出现）。
- 审阅：spec builder check 一次；第四十轮草案独立审阅一次；13 个任务每个都有独立任务审阅（多数一轮修复，Task 5 的复核头分类曾被审出会把最新一轮搬走，已收窄）；全分支终审 1 important（reopen 晋升把 hash 包进反引号）+ 8 minor，修复波次后再审。
- 三份真实台账只读复测：SHA 前后不变；error/warning 按码计数与第三十八轮完全相同；`check` 耗时持平（+3% 以内）。详见 rehearsal 记录。

### 测试者可复测或关闭

- **可关**：#229 #230 #232 #233 #234 #236 #237 #239 #240 #241 #242 #243 #248 #251 #252 #253 #254 #255 #258；#212（裸 sync 信封）；#155（句子标签不再是键，P1 建议降 P3）；#27（W202 数字规则）；#123（读视图编号）；第三十八轮小节已列的可关项不变。
- **已修但测试者判据需对齐**：
  - #239 判据 3：`**验收判据**（全局）` 走「W261 点名行号」这一支，不是读成 2 条；
  - #257：采用方案 A（补文案），不采用方案 B（自动留空判据标签）；
  - #124 判据 4 尾巴：判为不是缺陷（单元格与读视图一致）。
- **老条目重判结论**：#120 #158 #177 #184 #201 #208 #211 已修可关；#213 不是缺陷；#193 已修（区间行提示本轮补）；#111 延后（可逆编码）；#216 剩 `--relabel`（第四十轮草案）。
- **#231 #238 #244 #227**：复测/记录汇总，子项已逐条处理，建议关闭。

### 未做 / 下一轮

- **第三档（第四十轮）**：#235 #245 #246 #247 #249 #250 #256 #216 —— 设计草案已写并审过，§9 四个裁定点等 owner（见「等待用户决策」第 0 项）。
- 延后的 minor（不影响正确性）：W281 只从第一个 canonical 判据块开始、bullet 判据不触发；无变化的 no-op 路径收到伪造 `S-I` 时 exit 0（不写任何东西）；第四轮外移帧引用的 `new --id` 拒绝没有给「先 `--from-archive` 再改表头」的路径；跨零点崩溃重试没有专门测试；note 去重不看日期（按 spec）。
- #111 可逆编码（M），owner 同意延后。

## 第三十八轮（2026-12-02）

依据：
- `issuemd_dogfooding/issue-20261124.md` 全部 48 条开放项的**当前代码复测**：三个只读子代理逐条核对，影响大的问题亲手复现。
- owner 在会话中的裁定：
  - 轮次排序改为写入时由工具盖章；方案选 **A**（每次 `body --append` 自动盖章）**+ 甲**（旧块按证据推断，冲突或无证据就跳过并点名）。
  - 第三部分建议按「整体最优、技术债最小、尽量不要人干预」重新给出，owner 未提异议，均已执行。
  - 删除 14 个旧 SDD 工作区（已删）。
  - owner 离开前授权：全部做完、遇问题按推荐执行、最后报审、本轮结束后 push `origin main`。

文档：
- spec：`docs/superpowers/specs/2026-12-02-round38-round-stamps-design.md`。经 builder check 与两轮独立审阅（一审 3 blocker + 12 should-fix，二审 2 blocker + 5 should-fix），全部折入。**§9 优先于 §8，§8 优先于 §4–§7**。附录是批次 1/2 的口径。
- plan：`docs/superpowers/plans/2026-12-02-round38-round-stamps.md`。
- 兼容性与真实台账演练：`docs/superpowers/plans/2026-12-02-round38-rehearsal.md`。

### 批次 1/2：dogfood 复测问题

- **#124 判据 4**：判据列表后紧跟围栏时报 W268，`close --criteria-from-body` 拒绝（exit 2）；读视图与写入单元格一致。
- **#123**：`sync --merge-nearby` 合并别名块（如 `**追加判据**`）时接续编号，不再留双空行。
- **`close --keep-body`** 也写判据条目记录，关完不再立刻出 W274；reopen 会回收空的 auto 附录（含 `--drop-body` 情形）。
- **#214**：裸标题同时命中 H2 与附录 H3 时 exit 2，列出两处行号，要求写 `"## T"` / `"### T"`；W203 提示改为实算。
- **#228 边角**：正文或附录有未闭合围栏、且围栏起点在写入位置之前时，`body` 的追加、替换、新建和 manifest 一律 exit 3。原 #228 主症状在第三十六轮已修。
- **第三十七轮遗留**：section 同内容二次外移跳过（`identical to the run already moved`），不再写重复指针。
- **#199**：有 did-you-mean 时只输出 ≤3 行，没有建议时才列候选；短名的建议阈值收紧；`show --json` 指引里的路径做 shell 转义。
- **#215 → 新码 W280**（写入时专用，`check` 永不报，与 W276 同类）：替换和 manifest 都把块的 `removed`/`emptied`/`shrunk` 写进 `warnings[]`，含标签、行数（**计标签行**）与字节前后值；前言用 `(preamble)` 表示。
  - 不加门禁；manifest 原有的删除闸门不变。
  - 重复标签改名按「内容关联」配对，内容不相关就算删除。
- **#222 锁自动回收**（推翻第三十六轮 Q4）：写入等锁时，若锁可证明已失效（同主机、pid 已死、锁龄 ≥ 60 s、删前字节未变），自动回收并打 note。
  - 跨主机锁与只记 pid 的旧锁仍走 `unlock`。
  - 用 `.<name>.issuemd-lock.reclaim` sentinel 串行化回收。sentinel 无主且 ≥ 10 s 时可清；清不掉时报错会点名它的路径、持有者与年龄。
  - 写入方在发布归档帧前和改名台账前都复核自己的锁，丢锁就 exit 4，不写任何东西。
- **#224**：新增 `skills/issuemd/references/new-and-close.md`（约 1.5 KB），「新建 + 关闭」任务只需读约 8 KB。
- **#195**：现状已满足，reopen 后旧关闭复核列为历史，再关闭时编号接续 1.2；补了文档和回归测试。

### 批次 3：轮次章（spec §9 为准）

- **章的格式**：在标签行行尾追加 ` <!-- issuemd:seq N YYYY-MM-DD -->`。它是新 marker 种类，但不受外移标记守卫管，也不算 managed 内容。
- **谁盖章**：
  - 盖：`body --append`（含 `--before`、用追加新建正文）与 `narrow --note`。只盖第一个非 stop 标签；同一次追加中的其余 round 类标签用同一个号，按一个轮次计。
  - 不盖：首个非 stop 标签是续接类（`本轮/补充/同轮`）的追加；`new`。
  - 传入文本里自带的章一律剥掉，工具独占章。
  - 章号 = 1 + max（开放正文、附录 evidence 帧、有指针时的归档帧）。归档存在但读不了就不盖章，打一行 note；章号上限 999999999。
- **注入标签带日期**：工具自动注入 `**复测记录（YYYY-MM-DD）**`，`narrow --note` 写 `**复核记录（YYYY-MM-DD）**`。
- **替换与 manifest**：同一个章的出现次数不超过旧正文里的次数（按章文本计）；标签名在新旧正文里都唯一时可按名补回；多出来的和外来的章剥掉。结果写进 `--json` 的 `stamps:{restored,dropped,stripped}`，另有一行 stderr，不进 `warnings[]`。`new --body-file` 也剥章。
- **排序**（`rankRoundBlocks`）：
  - 有章块按标签行上的章排序，续接行上的章不参与。
  - 无章块要想被搬，必须同时满足两条：方向门（它在所有有章块的「旧侧」）和证据门（日期早于最早的章、或轮次号更小、或无章块之间的证据同向）。
  - 日期不早于章、或轮次号高于所有有章块的，一律保留为 `may be newer`，不计入 N。
  - 没有章时沿用第三十七轮的规则，并新增 inferred（document / reverse document order）。
  - 预演每条 issue 打一行 `#ID order: …`，`--json` 带 `order`/`orderReason`。
- **批量**：`--all-open`/`compact` 遇到「搬走会释放被引用编号」的 id 时跳过并点名（`skip:{reason,ids}`），单 id 仍 exit 3。
- **`check --json.compaction`**：`{keepLatest:1, candidates, unordered, skipped, blocked?, bytes}`，与 `--all-open` 共用同一个规划器。文本 `check` 至多多一行；归档文件缺失时写明 blocked，不推荐会失败的命令。
  - 耗时：orca 副本上 `check` 比第三十七轮慢 +7–8%，在 ≤10% 的上限内。快速证明 `movesFreeNothing` 判断不了时退回完整比较。
- **旧客户端**：第三十六、三十七轮构建读带章的台账正常；`--drop-block` 遇带章块 exit 3；第三十七轮的 `--keep-latest` 会把带章块当 managed 跳过（安全方向）。

### 有意行为变化（需知会消费者）

- 标签行尾可能出现章，`show`/`--body-only`/`--json`/`list --with-body` 原样输出。
- 注入的标签带日期；`narrow --note` 的日期从正文移到标签里。
- `body --body-file`、`--from-manifest`、`new --body-file` 不再总是逐字节写入：会补回、丢弃或剥掉章，新增 `stamps` 字段。
- `--keep-latest` 的排序与选块变了，可规划的 id 变多（dogfood 15 → 26）；新增 `order:` 行和 `[may be newer]`。
- `--all-open`/`compact` 遇到会释放被引用编号的 id 时跳过，不再整批失败。
- `check --json` 新增 `compaction` 字段，文本 `check` 可能多一行。
- 新增 W280，进写入回执的 `warnings[]`。
- `body` 写入在未闭合围栏处 exit 3。
- 锁：自动回收并打 note；新增 sentinel 文件；丢锁 exit 4；`unlock` 在 sentinel 被占用时 exit 4。
- 其他：
  - `section` 裸标题有歧义时 exit 2；
  - 标签未命中的输出 ≤3 行；
  - 判据后紧跟围栏报 W268；
  - `--keep-body` 写条目记录；
  - merge-nearby 重新编号；
  - section 同内容二次外移跳过；
  - `--drop-block`/`--block` 可以作用于带章的块。

### 验证

- `npm run typecheck`、`TZ=UTC npm test` **2112 pass / 0 fail**、`npm run build`。round17 计时基准在机器高负载（load 100–200）时仍偶发失败，空闲时全绿。
- 审阅：
  - spec 一次 builder check 加两轮独立审阅；
  - 批次 1/2 合并后整体审一次（2 important + 8 minor，全修）；
  - 批次 3 每个任务都有独立审阅，后续修复各自折入；
  - 全分支终审 1 important（`check` 变慢）+ 8 minor，全修；
  - 对终审修复复审，又发现 `movesFreeNothing` 的一个漏判（HTML 标签与反引号交错），已修并加测试。
- 三份真实台账只读复测，SHA 前后不变：
  - dogfood：0 error，5 warning（W274、W278、W202×3），与第三十七轮构建相同；
  - cafe：0 error，22 warning（W278×21、W202），与第三十七轮构建相同；
  - orca：0 error，23 warning，比第三十七轮多 1 条 W268（#489 L944「判据列表后的围栏」），是 #124 新规则的真阳性。
  - 三份的 `--strict` 都失败：dogfood 与 cafe 因 W278（缺归档文件），orca 因 2 条 W268。

### 测试者可复测或关闭

- **可关**：#104 #115 #120 #127 #159 #160 #161 #164 #206 #207 #209 #210 #217 #218 #219 #221 #223 #226 #146；本轮修的 #123（别名合并部分）、#124（判据 4）、#195、#199、#214、#215、#222（自动回收可代替 `lock` 动词，判据 1 请改写）、#224、#228。
- **需要改判据**：
  - #27：8 位字母开头短 id 仍报 W202，属 owner 裁定；
  - #111：奇数反斜杠 `\|` 是 spec 规定；
  - #134、#146：过时的汇总；
  - #155：维持标签语法，建议降为 P3；
  - #177、#188（维持 exit 2）；
  - #190：按逐字节写入口径；
  - #211、#212：按 spec 的信封形状；
  - #213：快照不绑定路径；
  - #225：W276 由 `check` 报不出来；
  - #158 判据 1：真实台账已无 legacy 归档，建议删掉；判据 4 按「较旧轮次候选」理解，`check --json.compaction` 已提供。

### 未做 / 下一轮

- **测试者台账的归档文件缺失（需要人处理）**：
  - `cafe_dogfooding/issue-20261119.archive.md` 不存在，但台账里有 21 个备份指针；`issuemd_dogfooding/issue-20261124.archive.md` 也不存在，有 1 个 evidence 指针。
  - `check` 已经用 W278 逐条报出，`--all-open` 会整批 exit 3，`check --json.compaction.blocked` 也写明了原因。
  - 需要测试者从 git 或其它位置找回归档文件，否则这些已关闭条目的备份正文读不回来。工具不会替人新建一个空归档文件。
- **dogfood #224 的推断存疑**：最后一块标着 HEAD `6ffc1d9`，按位置被推断为最新，会把第六十六轮的结论外移。真正外移前请看预演，必要时用 `--keep`。
- 一次追加里多个 round 头共用一个号时按一个轮次计；`narrow --note` 插在判据前会让有章块的方向变得混杂，在它被外移之前，无章块一律保留（安全方向，已写进文档）。
- manifest 某项只差末尾空行时，会同时打 `(no changes)` 和「replaced」回执（旧问题，未改）。
- #120/#123 的扁平判据格式、#161 写路径增量、#111 往返，维持原状。


依据：
- `issuemd_dogfooding/issue-20261124.md` 全部 46 条开放项的**当前代码复测**：三个只读子代理逐条核对，关键结论亲手复现；
- owner 在会话中的裁定：
  - 范围同意；
  - B1–B5 按建议走；
  - C（精简）选甲（只用 `<stem>.archive.md`）；
  - 选块用「只留最新 N 轮为主、按标签点名兜底」；
  - 判据外移选甲；
  - 实现用「方案一」：通用原语挂三个入口，再包一层 `compact`；
- owner 离开前「全部做完、按推荐执行、最后报审、本轮结束后 push」的授权。

三条分支依次 ff 合入 `main`：
- `fix/round37-read-hints`（X）
- `fix/round37-criteria-labels`（Y）
- `docs/round37-skill-split`（B5）
- `feat/round37-compaction`（C）

文档：
- spec：`docs/superpowers/specs/2026-12-02-round37-compaction-design.md`。两轮独立审阅：一审 4 blocker + 7 should-fix，二审 2 blocker + 6 should-fix，全部折入 §14/§15，**§15 优先**。
- plan：`docs/superpowers/plans/2026-12-02-round37-compaction.md`。
- 真实台账演练记录：`docs/superpowers/plans/2026-12-02-round37-rehearsal.md`。

### X/Y：第三十六轮遗留与小修

- **A1：默认 close 后读不到备份正文。** 这是第三十六轮引入的回归，影响此后每一次默认 close。
  - 现在 `show`（文本、`--body-only`、`--json`、`--label`、`--archived`）与 `list --with-body` 都顺着附录指针读归档帧，sha 校验与 reopen 同口径。
  - JSON 带 `body.source:"archive-file"`、`frameLine`/`payloadLine`/`payloadEnd`；这种情况下**不再给** `line`/`end`，避免消费者拿归档行号切台账。
  - 帧缺失时给 `bodyUnavailable` 并提示去看 W277/W278。
- **W276 误报**：只改措辞、条数不变时，不再报「removed 1 of 1」。
  - 改写的条目按 bigram 相似度 ≥ 0.3 配对，记为 `criteriaChanged`/note。
  - 只有真正没有对应项的条目才报 W276。
- **#220**：`criteria`/`narrow` 收到可证明的扁平串（`1. 甲；2. 乙；3. 丙`）时，写回为多条列表，并给 note。
- **#211**：新增 `sync --criteria-items --drop-record ID`（预览 → `--confirm --if-unchanged`，可重放）。存在旧切分器写下的错误记录时，`--confirm` exit 2 并点名。W274 指向该命令。
- **#222**：新增 `unlock --confirm --legacy`，用于只记 pid 的旧锁。条件是本机 pid 已死、锁龄 ≥ 10 分钟、删前字节未变。不带 `--legacy` 时拒绝文案会说明旧锁不记主机名的风险。
- **#155**：标签语法不变。`show --json`/`list --with-body` 新增 `sentenceLabels`；对句子形锚点使用 `--before`/`--label` 时给 note。
- **#201/#216**：统一用 `--occurrence N` 选重复标签或重复标题，适用于：
  - `show --label`
  - `--before`
  - `--drop-block`
  - `--move-evidence`
  - `section`
- **#123**：`sync --merge-nearby` 可以合并重复的 `验收判据` 块，前提是纯列表且标记同型；标记不同时跳过并说明。
- **#192**：`show --label --json` 失败时输出错误信封，并给 did-you-mean。这推翻了第十四轮「stdout 为空」的口径。
- **#193/#115**：W272 列出最大的几块及其字节，提示 `prune --to-archive`，在 check 汇总里计入 `artifacts`。
- **其他**：
  - #188/#195 等提示语按新的 close 默认改写；
  - dry-run 改用将来时；
  - 锁提示的引号修正；
  - manifest 报错说明原因；
  - `--drop-block` 未命中改为 exit 2；
  - #104 提示改写；
  - #111 `criteria` 写入含 `\|` 的条目时提前警告；
  - #161 SKILL 写入耗时改为实测值（约为 check 的 2 倍，~850 KiB 台账按 1 s 估）。

### B5：SKILL 拆分（#224）

- `skills/issuemd/SKILL.md` 从 74 KB 拆为约 6 KB 的核心文件，加上 `references/` 下 6 个文件：
  - `reading`
  - `writing`
  - `check-codes`
  - `compaction`
  - `concurrency`
  - `format-and-adopt`
- 测试守护：核心 ≤ 8,000 B；无超过 1,000 字符的行；索引与文件一致；SKILL 里写到的命令都存在。
- `package.json` 的 `files` 改为整个 `skills/issuemd` 目录。
- #224 判据 2（新建 + 关闭任务只读 ≤ 8 KB）只部分满足：核心本身覆盖这两个命令，但 `references/writing.md` 有 25 KB。

### C：台账精简（#158/#159/#214 的「外移」）

- **新命令**：
  - `body FILE ID --to-archive (--keep-latest N [--keep L…] | --block L…)`
  - `body FILE --all-open --to-archive --keep-latest N`
  - `body FILE ID --from-archive`
  - `section FILE "TITLE" --to-archive | --from-archive [--occurrence N]`
  - `read FILE "TITLE" --archived`
  - `close FILE ID --criteria-to-archive [--summary TEXT|auto]`
  - `close FILE --criteria-manifest m.json`
  - `compact FILE [--bodies keep-latest=N] [--keep L…] [--section T…] [--criteria-manifest m.json]`
- **门禁**：一律要求 `--dry-run`，或 `--if-unchanged`（manifest 和 `compact` 用 `--if-plan`）。
- **帧与指针**：
  - 归档文件新增三种帧：`evidence`、`section`、`criteria`。帧头不加字段，第三十六轮客户端仍能解析。
  - 指针分四种 kind。body/criteria 放在附录指针块；evidence/section 就地留两行：`**外移记录[ k]**：…` 加机器标记。
  - 每个连续区间一帧一指针，换回即逐字节守恒。锁内用 `beforePublish` 重算守恒。
- **轮次分类与排序**：
  - 轮次块的识别：序号（第 N 轮或日期）加复核词；停止标签族（骨架、判据、结论/裁定、外置指针、`现状|答案`）；续接规则（`本轮|补充|同轮`）。
  - 按「日期 → 轮次数」排序；不可比的 id 记为 unordered，单 id 时 exit 3，`--all-open` 时跳过。
  - 预演逐块给出摘录和随行标签，可用 `--keep` 排除。
- **安全**：
  - 共享闸门对 evidence/section 标记做多重集比对，按 owner 记分；标记丢失、丢了标签行、搬到别的正文都 exit 2。显式出口：`--allow-archived-drop`、manifest `allowRemove:["(archived)"]`、`close --drop-body`（给 warning）。
  - 外移内容里引用的 `#N` 继续占号（读归档帧）。
  - 帧缺失或歧义时 exit 3。
- **check**：
  - W278 扩展：位置非法、帧缺失、缺标签行、「全文已外移」单元格没有指针、开放 id 上的 criteria 指针。
  - 新增 **W279** 孤儿帧，每台账一条汇总，advisory。
  - `size.archivedOut`；`check --json.archive.orphanFrames`。
- **判据单一来源**：`closedCriteriaSource`。外移前后 `criteriaItems` 相同，reopen 用原文。合并行、`并入` 行、记录过期或未证明切分的行拒绝外移。
- **故障矩阵**：新增 12 个场景，覆盖 `body --to-archive`、`--all-open`、`compact` 的多帧写入在各阶段被 SIGKILL。重跑后字节与一次成功运行相同，且无重复帧。
- **真实台账演练**（副本）：
  - cafe/dogfood/orca 的 `--keep-latest 1` 分别外移 8/5/22 KB（测试者早已用脚本精简过）。
  - `check` 与 `criteriaItems` 不变；全部 `--from-archive` 之后逐字节复原。
  - orca 组合 `compact`（判据 10 条 + 一节 + 正文）一次写入 35 帧。
- **ADR-0006** 增补：归档文件现在承载这三种帧。

### 有意行为变化（需知会消费者）

- 默认 close 之后，`show`/`list` 会读出备份正文，并带 `body.source`。
- W276 只报真正丢失的条目，改写另报。
- 新增 `--occurrence`。旧的 `section --line` 已不存在（本轮先引入、后被替换）。
- `show --label --json` 失败时输出错误信封。
- W272 计入 `artifacts`。
- `--drop-block` 未命中改为 exit 2。
- SKILL 拆分，`package.json` 的 `files` 随之变化。
- 新命令与选项见上；新增 W279；W278 的范围扩大。
- 普通 `prune` 遇到 kept-body 里含外移标记时拒绝，请改用 `--to-archive`。
- 改写、替换正文时丢掉外移指针会被拒绝。

### 验证

- `npm run typecheck`、`TZ=UTC npm test` **1956 pass / 0 fail**、`npm run build`。
- round17 计时基准与 `close-note-cli` 的并发用例在机器高负载（load 50–250）时偶发失败，base 上同样如此；空闲时全绿。
- 三份真实台账只读复测：0 error，warning 与上轮相同，SHA 前后不变。orca 的 `--strict` 仍只因那 1 条既有 W268 失败。
- 审阅：
  - spec 两轮；
  - 11 个任务每个都经独立 spec+质量审阅，多数有一轮修复；
  - 整分支终审 3 important + 5 minor，全部修复，复审通过。

### 测试者可复测或关闭

- **第三十六轮修复（#206–#226）**，子代理按判据复跑：
  - FIXED 12 条：#206–#210、#212、#216–#219、#221、#223、#226；
  - 本轮补完：#211、#214、#215（单条丢块已有结构化 warning）、#220、#222、#224（部分）、#225；
  - 按裁定改判：#213。
- **本轮新做**：#158/#159 判据 1/2（外移动词）、#155（`sentenceLabels`，建议降 P3）、#127（默认 close 后可读）、#192、#193、#201、#123、#104、#111（写时警告）。
- **只需改判据或已达标**：#27、#120、#134、#146、#160、#164、#177、#184、#188（判据改为 rc=2）、#190、#195、#199。

### 未做 / 下一轮

- section 路径的「同内容二次外移」会写出重复标记，`--strict` 报 W278。终审复审时发现，罕见，没有数据丢失，本轮停放。修法与 evidence 相同：planner 跳过与已有指针同 sha 的区间。
- 指针可见行 `本节 N 行` 在 k ≥ 2 时只计本次区间，措辞待定。
- `--summary auto` 对单条长判据只生成「1 条判据」，信息量低，SKILL 已建议自写。
- 只读的 `ArchiveInventory` 类型；adopt 孤儿正文的提示措辞。
- #161 写路径增量、#158 判据 4（无改动轮次候选）、#111 往返、#27、#123 扁平串口径。

## 第三十六轮（2026-12-01）

依据：`issuemd_dogfooding/issue-20261124.md` 第三十五轮之后新增的 #206–#226（三个只读子代理在 HEAD `444ec32` 上逐条复现，结论见下）；owner 在会话中对分歧点与第三十五轮报审 Q1–Q5 的裁定（#213 非缺陷、#218 降级、#220 收窄只警告、#225 走写时 warning、#215 用 `allowRemove`、#211 严格切分、Q3/Q5 选方案 A「外置归档文件」）；以及 owner 离开前「按推荐执行，结束后报审」的授权。

分两批推进：

- 批次 1：分支 `fix/round36-batch1`，ff 合入 `main`。
- 方案 A：分支 `feat/round36-archive-file`，ff 合入 `main`。
  - spec：`docs/superpowers/specs/2026-12-01-round36-archive-file-design.md`。经两轮独立审阅：首轮 2 blocker + 18 should-fix，全部采纳；二审无新 blocker，补充项见 §17。
  - plan：`docs/superpowers/plans/2026-12-01-round36-archive-file.md`（含二审修订）。

### 批次 1（dogfood #206–#226）

- **#211 判据单元格切分（P1）**：只在单元格以列表标记开头、且各段续同一列表时才切分。「续同一列表」指全是 bullet，或编号逐一递增且分隔符相同。行内代码里的 `；` 不算边界。
  - 其余情况一律算一条（`criteriaJoined`），`sync --criteria-items` 跳过。
  - 旧切分器写下的错误记录，由逐条 W274「matches an unproven split」报出。
  - 三份真实台账切分结果与 main 完全一致。
- **W276（写时判据丢失，`check` 不报）**：`body --body-file`、`body --from-manifest`、`criteria`、`narrow` 共用 `criteriaLoss`。
  - 部分丢失写入，并在 `--json warnings` 给结构化记录 `{code:"W276", id, removed[], from, to}`。
  - 全部清空需显式放行（`--drop-criteria` 或 manifest 条目 `"dropCriteria": true`），放行后仍记一条 W276。
  - `criteria`/`narrow` 不拒绝收窄，`--dry-run` 显示 `criteria items: A → B`。
- **#215/#217/#218 批量路径**：
  - manifest 条目新增 `allowRemove`：删除或清空非空块必须列出，无标签前言记作 `(preamble)`；否则整批 exit 2。
  - `--json` 带 `items[]`。
  - manifest 模式拒绝 `--if-unchanged`，改用 `--if-plan`。
  - 单条 `body --body-file` 的同类丢失只给 warning。
- **#216 重复标签**：
  - `show --label` 在 stderr 点明返回的是第几处，`--json` 带 `labelOccurrences`。
  - W275、`--drop-block`、`--move-evidence`、`--before` 的拒绝文案改为可执行的往返步骤：`show --body-only > b.md` → 改名 → `body --body-file b.md`。
  - `--body-file` 写出重复标签时给 warning。
- **#206**：正文围栏内的关闭备注示例行可以写入，但仅限围栏在该正文内闭合、且附录可见的情形；未闭合围栏后的真坏帧仍报 W273。
- **#221**：已关闭项 `close --note` 也有 plan token，重放或过期 exit 4，不会写出第二条。
- **#219**：`find` 检索关闭备注帧（`where:"close-note"`）和移出的证据帧（`where:"evidence"`），scope 新增 `frames`/`framesSkipped`。
- **#214**：`section FILE "### T" --drop` 可删 `## 附录` 下的 H3 小节；工具管理的帧拒绝。
- **#212**：`sync --criteria-items --json` 的预览带 `snapshot`/`nextCommand`；dry-run 的 `stdout` 不再重复 `diff`。
- **#209/#208/#226**：
  - manifest 报错只出现一次前缀，点名条目文件；正文中间出现 `### Issue N:` 时拒绝。
  - `find F -file` 给出完整的恢复命令。
  - 用了 `--body`（或在命令末尾直接写正文）时给明确出口 `--body-file -`。
- **#222 锁**：
  - 锁文件记录 pid/host/started/token；写超时时报出持有者，以及该 pid 是否仍在本机运行。
  - 新命令 `issuemd unlock FILE (--dry-run | --confirm)`，删锁需同时满足：同主机、pid 已死、锁龄 ≥ 60 s、删除前一刻字节未变。删除方式是先改名移开、核对后再删，绝不误删期间新建的锁。
  - 检查不通过 exit 3；台账路径不存在 exit 1；写者仍从不删锁。
- **#223**：`list --json --with-body` 默认只给 `body.content` 与 `criteriaItems`，其他视图用 `--fields` 打开。orca 台账输出从 3.1 MB 降到 0.87 MB。
- **#207/#224**：
  - `check --help` 的 advisory 列表由 `STRICT_EXEMPT_WARNINGS` 生成，SKILL 列表有一致性测试。
  - SKILL 无超过 1000 字符的行（有测试），Quick reference 改为「任务 → 命令」表。
- **#213**：snapshot 只代表「内容未变」，有意不绑定路径（文档说明）。
- **独立审阅（批次 1）**：2 important + 8 minor，全部修复并补回归测试。important 两条：
  - 未闭合围栏后的坏帧被当成示例放过；
  - manifest 静默删除前言。

### 方案 A：外置归档文件（Q3 + Q5）

- **close 新默认**：正文有散文时，先把正文作为帧写入同目录的 `<stem>.archive.md`，落盘并回读校验后，再从台账删除正文，附录顶部留一行指针注释。
  - 帧按 `(kind, key, sha256)` 内容寻址，相同的帧不写第二份。
  - 回执点名归档文件；首次新建时提醒「与台账一起提交」。`--json` 带 `archive{}`。
  - `--keep-body` 与 `--drop-body` 语义不变；所有关闭路径都会先删掉该 id 已有的陈旧指针。
  - 归档文件不可用时 exit 2/3 并给出两个出口，绝不静默删除；锁内发生竞争时 exit 4，只提示重试。
- **reopen**：恢复顺序为 kept-body → 指针所指的帧；两者并存 exit 3；都没有则用骨架。`reopen --skeleton` 只用于帧确实丢失的情形。
- **`prune ID --to-archive`**：把附录里的 kept-body 归档迁入归档文件，门禁沿用现有的 prune。对只有指针的 id 跑普通 `prune` exit 2。
- **`check`**：W277（归档文件有问题）、W278（指针有问题），两者都使 `--strict` 失败；`size.archiveFile`。**`find`**：`where:"archive-file"`。
- **写入协议**：
  - `withLedgerLock` 内按字节重读台账与归档文件，确认未被改动；
  - 新建归档文件走 tmp → link，追加走整文件原子替换，复用已有帧时也执行 fsync；
  - 支持 `nlink=2` 恢复；
  - 回读校验通过后才替换台账，最后 fsync 目录。
  - 中途被杀后，重跑同一条命令即续做：SIGKILL 故障矩阵覆盖 16 个 close 阶段与 3 个 prune 阶段，另有并发与跨天用例。
  - 测试钩子全部受 `ISSUEMD_TEST_HOOKS=1` 门控。
- **guide/TEMPLATE/adopt** 的关闭行改回 `--criteria-from-body`：`adopt` 输出与第三十四轮构建逐字节一致（13 个 cafe 历史版本），第三十五轮 Q4 的差异随之消失。
- **ADR**：ADR-0003 再修订（默认先备份后删除）；ADR-0006 增补「归档文件是台账的附属件，不是通用多文件能力」。
- **顺带修复**（第三十五轮以前就存在）：reopen 追加 `**关闭时判据**` 时，空行位置错误导致下一个 `### Issue` 标题紧贴在上一行之后。
- **独立审阅（方案 A）**：3 important + 7 minor，除 #10 外全部修复。important 三条：
  - exit 4 竞争时错误地给出 `--drop-body` 出口；
  - 台账改名后提示有误，并补了改名流程文档；
  - 重跑 `--criteria-from-body` 的 no-op 收窄为「有指针时」。

### 有意行为变化（需知会消费者）

- close 默认会写第二个文件 `<stem>.archive.md`，必须与台账一起提交。
- `list --with-body` 的默认字段变少。
- manifest 删除或清空块需要 `allowRemove`；manifest 拒绝 `--if-unchanged`。
- 写命令 `--json warnings` 可能出现 W276。
- `unlock` 新命令；锁文件格式改变（第一行仍是 pid）。
- `find` 新增 `where` 值与 scope 字段。
- W277/W278 使 `--strict` 失败。
- `reopen --skeleton`、`prune --to-archive`、`list --fields` 是新选项。
- 判据单元格不再在引号、代码、散文里切分。
- guide 关闭行改回 `--criteria-from-body`。
- dry-run 的 `--json` 不再重复 `stdout`。

### 验证

- `npm run typecheck`、`TZ=UTC npm test` **1703 pass / 0 fail**、`npm run build`。
- 三份真实台账只读复测：0 error，warning 计数与 main 相同，SHA 前后不变。
- 方案 A 在三份台账副本上演练：各取 5 条散文开放项默认 close，再全部 reopen。共 12 条成功备份；3 条被既有判据守卫（W264/W268/`\|`）按设计拒绝；恢复的正文逐行相同，`check` 计数复原。
- 真实台账里已经没有 kept-body 归档（测试者已精简），所以 `prune --to-archive` 只由 v3/v2/legacy 单测覆盖。

### 测试者可直接复测或关闭

#206–#212、#214–#226。#213 建议按 owner 裁定改判为「不是缺陷」。#188 仍需改判据。

### 未做 / 下一轮

- `section --move-to-archive`（含 H3）、`body --move-evidence --to-archive`、`show --body-only` 从归档文件读取、多 id prune。
- 方案 A 审阅 #10：改写指针块会把附录顶部的连续空行合并，正文之外的字节有变化，未修。
- 指针块位置是装饰性问题：不写指针的 close 会把新的判据记录插到指针块之上，下一次备份 close 会归位。
- 只读且归属头不符的归档文件，退出码优先报 2 而不是 3。
- #155 句子不可寻址的拆分、#158 legacy 升级、#161 写路径增量、#111、#27。
- round17 的 `--with-body` 计时基准在高负载下偶发超时（main 同样，load average 50+ 时）。

## 第三十五轮（2026-12-01）

依据 `issuemd_dogfooding/issue-20261124.md` 全部开放项的**当前代码复跑**（三个只读子代理按判据逐条核对，关键结论亲手复现）与 owner 会话裁定（D1–D5 采纳推荐；本轮执行中因证据修订 D2，见下）。工作分支 `fix/round35-batch1`，绿后 ff 合入 `main`。Spec：`docs/superpowers/specs/2026-12-01-round35-close-labels-design.md`（§7 为审阅修订，优先于前文）、`docs/superpowers/specs/2026-12-01-round35-compaction-batch-design.md`（审阅后收窄为同文件删除）；plan：`docs/superpowers/plans/2026-12-01-round35.md`。

- **#202 坏关闭备注锁死整本台账（真实 cafe 台账复现）**：一行手写、无 marker 的 `### 关闭复核记录 #191` 被判 W273 后，旧守卫要求「附录从标题到 EOF 逐字节不变」，于是所有会写附录的动词（默认 close、`--keep-body`、`--note`、`--move-evidence`、prune）都 exit 3。守卫收窄为「坏帧之前最近的完整边界 → EOF」：允许在该边界前插入一个块、或在区间末尾追加一个块；区间内任何改动仍拒绝。通过时回执 `note: existing W273 left unchanged (Lx)`；拒绝时按**源文件**行号点名并给手修指引。cafe 副本上三种 close 路径恢复可用；该节之后归档的 prune 仍按设计拒绝（需先手修那一行）。
- **D1 `close` 不再默认丢散文（#191 P0、#183）**：会删正文的 close 在正文含散文（空骨架与被提升判据之外的任何非空原始行，含围栏、注释）时 exit 2、字节不变，要求 `--keep-body`（常规）或新增 `--drop-body`（有意删除）；纯骨架 + 判据照旧直接关。`--drop-body` 对已关闭行是 no-op；与 `--keep-body` 互斥；`--json` 拒绝带 `prose:{lines,bytes,labels}`。guide 受控块 / TEMPLATE / `adopt` / `sync --guide` 的关闭行改为 `--criteria-from-body --keep-body`。ADR-0003 增补修订。约 245 处既有测试显式加了 `--drop-body`（只能移除 D1 拒绝，原断言意图不变）。
- **D2′ #155（与会话推荐不同，证据驱动）**：三份真实台账 1,154 个不同标签中大量合法自定义标签（`影响`×54、`结论先行`×53、`建议`×37…），词表/声明方案会全部误伤；冻结 spec 的 24 字阈值连自己的首例都拦不住；独立审阅还证明「句子不再是标签」会让紧贴列表的句子粗体不再截断判据块、**绕过 W268**。故本轮不改标签语法，只把 W206 收窄为「判据类标签重复」（`--strict` 失败），其余标签重复改报 **W275**（advisory）。cafe `--strict` 因此只剩真实的 W273。冻结 spec `2026-11-30-label-boundary-design.md` 被取代。
- **D3 关闭备注按时间顺序（#204-2）**：同 id 新备注插在其最后一个备注帧之后（插入点前有 W273 时退回附录顶部），key 取 max+1；`closeNotes` 按 key 升序（旧文件新→旧也正序读出）。
- **D4（#200）**：`counts/check --json.counts.byPriority` 改为 `{open:{…}, closed:{…}}`；`list --priority ""` 单独使用表示「未设」（以前被忽略、返回全部）；列表含空元素 exit 2。
- **#198 批量**：`priority FILE ID [ID…] VALUE`、`status FILE ID [ID…] STATUS` 一次写、一个 snapshot，任一 id 失败整批不写并逐条点名；信封恒用 `ids`；逗号写法与 `rename` 多 id 给出明确出口。
- **#159/#196 删除动词**：新命令 `section FILE "TITLE" --drop (--dry-run | --if-unchanged S)`（ADR-0006 增补：它不是通用 rm）与 `body FILE ID --drop-block LABEL`；共享 `src/drop.ts` 的区间、拼接不变量、受管数据/链接/占号保护。跨文件外移（`--move-to`、`--archive-to`）因审阅 4 个 blocker 推迟，清单在 spec B §7；导出用 `issuemd read FILE "TITLE"`。
- **第一批机械修复**：manifest 与单条 body 字节不一致（缺分隔空行，第三十四轮引入）；#204 `--json` report 重复、未知选项无信封、`reopen` 无 `id`；#205 usage/help 与 `--json` 同步（有单测守护）；#195 已关闭项 `body` 拒绝文案点名 `close --note`；#194 `--keep-body --note` 回执行号、`--move-evidence` 接受星号并列候选、不再虚报 `W201 cleared`；#199 溢出提示改指 `show --json`；#201 文件行号；#176 空 canonical + `判据（不变）` 列表可合并、句子不再被建议改名；#104 同义词（验收标准/完成标准/判定标准/必须满足）可 `sync --criteria-labels`、无围栏时不再说围栏；#171 W271 的「登记」可执行：`new --id N` 对仅被散文保留的编号直接登记并说明；#115 `check` 汇总新增 `strict N` 组与 `--strict fails on:` 行；#124 W268 截断在文本 `show`/`list --json --with-body` 给 note；#127 `find FILE 91` 命中该编号的行；`check --json.references`（#154/#166）；`body --json.blocks`（#196）。
- **有意行为变化（需知会消费者）**：close 有散文需显式 flag；guide/`adopt` 输出的关闭行变化；W206 → W206/W275；`byPriority` 形状；`list --priority ""` 语义；`new --id` 可登记散文保留号；W271 文案；`check` 汇总分组与 `--strict` 原因行；`find --json` 新 `where:"id"`；新命令 `section`、新选项 `--drop-body`/`--drop-block`/`--drop`；`priority`/`status` 多 id；`--json` 新字段 `ids`/`prose`/`blocks`/`section`/`references`。
- **验证**：`npm run typecheck`、`TZ=UTC npm test` **1512 pass / 0 fail**、`npm run build`。三份真实台账只读复测 0 error、SHA 前后不变：dogfood 5 warning（`--strict` 0）；cafe 32 warning，`--strict` 仅因真实 W273 失败（W206 假重复已转 W275）；orca 7 warning，`--strict` 因 1 条 W268 失败。
- **整分支独立复审**：2 important + 4 minor，全部修复并加回归。important：① D1 散文判定把整个 `验收判据` 标签块都扣除，块内/块后的注释会被不问即删 → 只扣除会进入单元格的可见行；② `section --drop` 遇节内未闭合围栏/注释会一路吞到 EOF（含 `## 附录`）→ 区间内出现被遮的标题或以未闭合容器收尾时 exit 3。minor：SKILL W271 旧文案、spec `--json` 命令表漏 `section`、拒绝文案的 `preamble`/`--no-criteria` 措辞、`--drop-block` 未命中后缀位置。
- **测试者可直接关闭**（复跑判据已绿或仅剩判据措辞）：#120、#134、#146、#150、#160、#188、#189、#190、#197、#199、#200，以及本轮修复的 #195、#202、#204、#205；其余按各条判据复测。
- **未做 / 下一轮**：跨文件外移（spec B §7 清单）；#155「句子不可寻址但仍是块边界」的解析拆分（需先证明三份台账判据不变）；#158 legacy→v3 升级与「纯无改动轮次」候选；#161 写路径增量（批量已有 manifest）；#134 附带观察（短标签 + `- ` 列表不报 W268，D1 后已不会静默删）；#111 奇数反斜杠（已提示，未拒绝）；#27 thread id 形状提示。

## 第三十四轮（2026-12-01）

依据 `issuemd_dogfooding/issue-20261124.md` 第五十五轮后开放项与 owner 会话裁定（范围 = A + B + `body --from-manifest`；#191 走 A；#188 维持 rc=2；#200 并集）。工作分支 `fix/write-safety-read-consistency`，绿后 ff 合入 `main`。Spec：`docs/superpowers/specs/2026-12-01-write-safety-and-read-consistency-design.md`；plan：`docs/superpowers/plans/2026-12-01-write-safety-and-read-consistency.md`。设计经独立 subagent 两轮审阅（1 blocker + 8 should-fix 全部折入：C1 token 绑定与守恒证明、A1 去掉 W276、A3 新标签不误伤、B5 多值口径）。

- **#189 `check --json.diagnostics`**：顶层新增 `diagnostics: {errors, warnings}`，与 `list`/`show`/`counts` 同形；旧 `errors`/`warnings` 保留。新增跨视图回归。
- **#190 TEMPLATE 尾换行**：`TEMPLATE.md` 以单个 `\n` 结尾，新台账从此 POSIX。写路径不变（既有文件尾字节逐字节保留）；改了两处依赖「TEMPLATE 无尾换行」的测试输入。
- **#194 `show --label` 星号 + 顺序 + close 归档行号**：`--label '**根因**'` 与裸名等价；`show` 把关闭复核记录排在判据之后、正文之前；`close --keep-body` 回执带 `at L<n>`。
- **#199/#192 标签未命中**：`--before` 给 `did you mean`、≤6 条候选、`--before` 语义；`show --label` 未命中逐行带 `**` 输出，可直接复制。
- **#200 list 多值与 counts.byPriority**：`list` 的 `--priority`/`--status` 接受重复 flag 与逗号，取并集（单值输出不变）；`counts --json.counts` 新增 `byPriority`（golden json 已更新）。
- **#197 find `-` 模式**：错误文案重建完整可执行命令 `issuemd find FILE -- '-x'`；help 与 SKILL 各一例。
- **#193 prune/W250 三类文案**：开放项说「只有已关闭项才有归档」，合并行点名 `split`，区间 id 点名用法；W250 在合并行提示先 split。
- **#160 W203 advisory**：加入 `STRICT_EXEMPT_WARNINGS`；`--strict` 不再因删/改节名变红；SKILL 补「删节后手改引用」。
- **#196 body --body-file 块级回执**：整篇替换报告 `body blocks: +a -b (标签…)`，删除非空块另起 warning；`--dry-run`/`--json` 一致。
- **#201 append 重复标签闸门**：`after > max(1, before)` 即 exit 2（Q/A 豁免，`复测记录 N` 不受影响）；写入端与 `--before` 共用唯一性规则。
- **#191 reopen 无归档提示**：合成骨架时 stderr 明说「本次正文是骨架…原自由正文不在库里」，给 `git log -p`、`--keep-body`、`--note` 出路；**未加 W276**（开放表行无判据列，纯骨架与新建项不可区分）。
- **`body --from-manifest` 接线（#159/#161 批量面）**：复用 `body-manifest.ts` 捕获与 `manifestPlanToken`；每 id 必须唯一开放单号 + 唯一归属正文；候选守恒证明（剔除替换区间后逐字节相同）+ 链接引用不重定向 + 归档不变；预演给整批 diff 与 `plan: v1:…`，`--if-plan` 重算比对，不一致 exit 4，全批 no-op 在 token 核对之后。
- **有意行为变化（需知会消费者）**：`check --json` 多 `diagnostics`；`counts --json` 多 `byPriority`；`list` 多值/逗号；`show --label` 接受星号、关闭记录改到正文前；`--before`/`show --label` 未命中文案改写；`prune`/W250 文案改写；`reopen` 多一行骨架提示；`close --keep-body` 回执多 `at L<n>`；W203 不再使 `--strict` 失败；TEMPLATE 以换行结尾。
- **验证**：`npm run typecheck`、`TZ=UTC npm test` **1436 pass / 0 fail**、`npm run build`。三份真实台账只读复测 0 error、SHA 前后不变：dogfood（W202×2 真实短 commit、W271×1、W274×1，`--strict` exit 0）、cafe（730.7 KiB，28 warning，`--strict` exit 0）、orca（819.2 KiB，7 warning，`--strict` exit 0）。
- **未做 / 下一轮**：`section --move-to/--drop`（#159 整节）、`body --archive-to` / 轮次块候选 / legacy→v3（#158）、`priority/status` 批量与 manifest 扩展（#198）、W271 占号一族（#150/#154/#166）、写路径增量（#161 性能）、#155 标签边界实现（spec 已冻结，需 owner 确认 24 字符阈值与 W275）。
- **必须等人**：#155 阈值与兼容窗口；#188 测试者判据需从 rc=0 改为 rc=2（owner 已裁定维持拒绝）。

## 第三十三轮（2026-12-01）

依据 `issuemd_dogfooding/issue-20261124.md` 第四十九轮复测与 owner 会话裁定：A 组（写安全与回执）+ B 组（读视图真相）+ #164；#155 只出 spec。工作分支 `fix/write-safety-read-truth`，绿后 ff 合入 `main`。Spec：`docs/superpowers/specs/2026-11-30-write-safety-and-read-truth-design.md`；#155 spec：`docs/superpowers/specs/2026-11-30-label-boundary-design.md`；plan：`docs/superpowers/plans/2026-11-30-write-safety-and-read-truth.md`。

- **#27 W202 元数据豁免**：`check` 的 W202 不再扫描工具自己写入的受控注释行（`<!-- issuemd:criteria-items:v1 … cell=<16hex> … -->`、`close-note:v1`、`kept-body:*`、`high-water`、`limits`）。判据是「整行是纯元数据注释」；行内夹带可见文本仍报。此前关闭一条多判据项就会因记录帧的 `cell=` 指纹多出一条 W202；真实 dogfood 台账 W202 10→0。裸 8 位十六进制（thread id 形状）的歧义**未改**。#202 判据 1 的「thread id 不报」仍是 owner 保留的已知歧义。
- **#183 关闭回执 + 已关闭项 note**：`close` 在 stderr（以及 `--json.report`）点名删除/保留的正文行数与字节，并提示 `--keep-body`；`reopen → body --append → close` 不再无提示丢证据。已关闭行可直接 `close FILE ID --note TEXT | --note-file` 追加一个新序号的关闭复核帧（不动表格行与判据），不必再 reopen；不同 `--status` 或与 criteria 类选项组合仍 exit 2；带 `--if-plan` 保持过期 token 的 exit 4，绝不二次追加。同一文本重复追加得到新 key（owner 裁定：不做内容去重）。
- **#187 正文围栏内 close-note 示例**：整帧（标题 + marker/end 都在正文代码围栏内、且不在附录）视为引用的示例，可写入；注释/raw HTML/附录内的帧仍报 W273。拒绝文案改为逐条列出 problems 行号。
- **#184/#185/#188**：`narrow --note` 的内层标签/标题/注释报错带 `input Lx` 与片段（标题与注释对每行都拒，内层标签只从第 2 行起）；裸写 `验收判据`/`判据`/`现象`/`根因`/`期望`（独占一行、下一非空行是列表）由 `new`/`body` 写入提示、W261、`close` 缺判据失败共用并带行号；开放项 `close --criteria` 的拒绝文案首句给出可执行的 `--status S`。
- **#180 preamble**：`show --json` 与 `list --json --with-body` 新增 `preamble` / `preambleLines`（首个标签前的正文，不含标题、保留内部空行）；开放正文与 keep-body 归档都输出（归档不再丢第一行）；为空时不出现字段。`paragraph`/`paragraphLines` 仍只在 `--label` 下。
- **#181 find 扫描范围**：`find --json` 新增 `scope: {summaries, criteria, bodies, archives, archivesSkipped, complete}`；文本零命中打印 `(no matches; scanned N rows, N bodies, N archives, skipped N)`，退出码仍 0。`complete` 语义是「find 打算搜的区域都搜了」，核心表未解析或存在隐藏归档时 false。
- **#171 跳号提示**：`new` 默认分配跳过 prose 保留的编号时在 stderr（`--dry-run` 与真写都有）给一行 `note: skipped #N (reserved by a prose reference at Lx); filed #M`；显式 `--id` 被拒的文案改为引用候选中的行号与原文。表占号/跨大区间只给一行汇总。
- **#176 空 canonical 合并**：`sync --merge-nearby` 能把非空补充列表折进**唯一空的** `验收判据`；两个空 canonical 拒绝（不猜目的地）；散文补充仍 skip 并点名。W261/close 的提示指向该命令。
- **#164 写命令 `--json`**：14 个写命令接受 `--json`，stdout 一行 `{ok, code, command, id?, dryRun, snapshot, receipt?, report?, plan?, diff?, warnings[], stdout?, noChanges?, error?}`。`snapshot` 是下一条 `--if-unchanged` 要用的值；`warnings` 只含本次新增；`--dry-run --json` 带 `diff`；`close --note --dry-run --json` 带 `plan`；失败时（含 exit 1 与解析后 usage 错误）仍输出信封、stderr 保留原文。文本模式逐字节不变。
- **有意行为变化（需知会消费者）**：写命令 `--json` 从 exit 2 变为支持；`close` 成功 stderr 多一行正文删除/保留统计；已关闭项 `close --note` 从 exit 2 变为追加；正文围栏内 close-note 示例可写入；`new` 跳号多一行 note、显式拒绝文案改写；`show/list --json` 多 `preamble`；`find --json` 多 `scope`、文本零命中文案变化（退出码不变）；`sync --merge-nearby` 对「空 canonical + 纯列表补充」从报错变为可合并。
- **验证**：`npm run typecheck`、`TZ=UTC npm test` **1391 pass / 0 fail**、`npm run build`。默认时区下 `npm test` 有 1–2 条与本轮无关的失败，见下条「等待/已知问题」。三份真实台账只读复测 0 errors、SHA 前后不变：dogfood（W274×1、W271×1，W202 由 10 降到 0）、cafe（W202×27 为正文里真实短 commit、W274×1）、orca（W274×1、W264×2、W268×1、W206×1、W271×2）。
- **整分支独立复审**：7 Important + 4 Minor。Important 全部修复并加回归（`src/review-fixes.test.ts`，13 例）：`new --id` 自引用崩溃、`--json` 元数据在 keep-body/dry-run 路径丢失、解析后 usage 错误缺信封、已关闭 note 的归属与字面 `## 附录`、两个空 canonical 猜测、`find` 虚报覆盖、归档 preamble 丢首行。Minor 中「`--no-criteria` 回执措辞」已修；其余两条（`introducedWarnings` 行移误判、W202 元数据正则也匹配任意 `issuemd:` 名）按 Minor 记录、未改。
- **已知问题（非本轮引入）**：`close-note-cli` 的 `two processes cannot both commit the same preview plan` 在默认时区下 `[4,4]`，同一测试在 `main` 的基线 commit 上同样失败、`TZ=UTC` 下通过；**默认时区跑全量请用 `TZ=UTC npm test`**；`round17` 的 12,800 行 `--expand --with-body` 基准在本机超 1 s（基线 2.2 s，本分支 1.2 s，仍超标）。两者都在本轮改动之前即存在，未在 src 中定位。若下一轮处理，建议分别查 plan token 的日期/时区依赖与 `indexWithBody` 的展开复杂度。
- **未做 / 下一轮**：`body --from-manifest` 接线、整节外置 `section --move-to`、#158 `--archive-to`、#161 批量/增量、#155 标签边界实现（spec 已冻结：句子形粗体移出 `labelBlocks`/`--label`/`--before`，配 W275 兼容窗口）、#150/#154/#166 的 `references.ceiling` 字段。
- **必须等人**：无。#155 的实现需要 owner 确认 spec 中的 24 字符阈值与 W275 兼容窗口；`--json` 属新增公开能力，发布前应提醒消费者。

## 第三十二轮（2026-11-30）

依据 `issuemd_dogfooding/issue-20261124.md` 的开放项，按用户会话裁定取三组：**C** #179；**A** #182/#174/#168/#169/#173；**B** #178/#172/#170/#177/#163-判据3/#175。#155（句子形粗体成为标签）只保留 W268 守卫，另立 spec。`body --from-manifest` / `section --move-to` 未动。工作分支 `fix/criteria-write-safety`，绿后 ff 合入 `main`。Spec / plan：`docs/superpowers/specs/2026-11-30-criteria-write-safety-design.md`、`docs/superpowers/plans/2026-11-30-criteria-write-safety.md`。

- **#179 哈希修复不拆标识符**：`hashRepairSkipReason()` 增加「更长标识符的一部分」判定（左右邻接 `[A-Za-z0-9_\-/:]`，或连接字母数字的 `.`），整段 skip 并报 `part of a longer identifier: <token>`；`--require-complete` 因此 exit 3。`hashSpans()` 未动，W202 计数不变。具体原因（bare URL 等）优先于该判定。
- **#168/#174 判据文本输入**：新增 `--criteria-file PATH|-`（`criteria`、`narrow`、`close`）。`--criteria` 一律单行，换行（含 U+2028/U+2029）在三个动词报同一句并指向 `--criteria-file`；`close --criteria` 不再把换行折成空格，单元格只能存一行，多行文件同样拒绝。正文写入口（`criteria`/`narrow`）接受列表块：标签行独立、一行一条，写后按条目逐条校验读回。
- **#169/#173 关闭条目边界（记录方案）**：默认 `close --criteria-from-body` 在 `## 附录` 写「关闭判据记录」（`### 关闭判据记录 #ID（日期）` + `<!-- issuemd:criteria-items:v1 id=… cell=<单元格指纹前16位> lines=N -->` + 计数围栏帧）。`show --json.criteriaItems` 与 `reopen` 优先用记录；单元格被 `close --criteria` 改过时指纹不符即失效。`reopen` 回收该记录。`--keep-body` 不写（归档已保全）。**兼容回退**：无记录的单元格走启发式（`；` 后紧跟列表标记才切分），记录功能发布两个版本后移除。`criteriaJoined` 语义收窄为「含 `；` 且无法证明条目边界」。**已知歧义**：某条判据文本自身以「`；`+列表标记」开头时，旧单元格无法与多条区分——启发式/升级动词拒绝而不猜。
- **旧数据升级**：`sync --criteria-items` **只预览**可机械切分的已关闭单元格与过期记录的替换；真实写入必须 `--confirm --if-unchanged <预览快照>`。无法证明的逐条 skip 并点名，绝不用启发式猜测当记录。
- **#182 正文替换闸门**：`body --body-file` 比较写前/写后的 canonical 条目多重集（去列表标记、折叠空白）。N>0 → 0 时 exit 2、字节不变，点名条数与首行，要求 `--drop-criteria`；部分删除写入但 stderr 点名删掉的条目；重排不算删除；`--append` 不触发。`show --json` 对**开放项**恒输出 `criteria:""` 与 `criteriaItems:[]`（关闭项省略字段的旧口径不变）。
- **#178 写侧提示同源**：`criteriaAliasWriteHint` 改用 `criteriaOccurrences` + `alreadyCovered` 与 `check` 同源，逐字相同/纯指针块两侧都静默；既有 canonical 时不再推荐 `sync --criteria-labels`，改报 `manual`。W261 分支带行号。
- **#172/#177 append 注入**：追加段首行是粗体标题时折进注入标签（`**复测记录**：<原标题>`），不再留空父标签；纯散文仍注入 `**复测记录**：`。SKILL 的 “attaches to the previous block” 已改为实际规则。
- **#170/#163-判据3 note 规则**：`narrow --note` 首行可为复核类标签（原样保留、重名改 `复核记录 N`、已写日期不重复补）；判据类标签仍拒绝；`close --note` 与 `body --append` 对同一文本同结论。
- **#175 优先级**：`priority --help`、SKILL、spec 明写「issuemd 只存值、不定义档位」，附一段标注为约定的参考映射。
- **check 新诊断**：畸形记录帧 E131（error）；过期记录（per-row）与无记录的压平单元格（**每台账一条汇总**）为 W274（advisory）。
- **有意行为变化（需知会消费者）**：`--criteria` 含换行由「静默折空格」变为 exit 2；默认 `close --criteria-from-body` 多一条附录记录；`criteriaItems` 对压平单元格可能返回多条；开放项无判据时 `criteria` 为 `""` 而非缺键；`body --body-file` 清空判据需 `--drop-criteria`。
- **验证**：`npm run typecheck`、`npm test` 1324 pass / 0 fail、`npm run build`；真实台账只读复测 dogfood `51fcebd5…`（0 error，W274×1、W271×1）、cafe `8446fbb3…`（0 error，W202×27、W274×1），SHA-256 前后不变。
- **未做 / 下一轮**：`body --from-manifest` 接线；`section --move-to`；#158 `--archive-to` / legacy 升级；#161 批量/增量；#180 preamble 块；#181 `find` 扫描范围信封；#166 `references.ceiling`；#171 跳号死号；#176 空 canonical + 补充块；#155 标签边界（需独立 spec）；#164 写命令 `--json`。
- **实现后独立复审**（`fix/criteria-record-integrity`）：7 条全部处理——reopen 只删定位到的记录帧、相邻用户文字保留；单条判据也记录；记录与 `--note` 同时写入时两帧分别校验；更正单元格即删除失效记录（A→B→A 不复活）；`sync --criteria-items` 预览+确认并替换过期记录；`--criteria-file` 拒绝内部空行、单行列表保持列表；reopen 不按启发式重建多行。同一轮补：W274 文案改为「预览+确认」，spec 同步。
- **复审第二轮（`fix/record-review-round2`）**：记录上限超限改为 exit 3、不再抛异常；`reopen` 对重复/畸形记录 exit 3 且不改文件；记录帧连同前后各一个工具空行回收，close→reopen→close 逐字节相同；`sync --criteria-items` 预览逐条列出拟记录条目；校正后无法切分的过期记录给出可执行出路（手动删除记录）。`--criteria-file` 的首尾空行按分隔符丢弃、内部空行拒绝，已有测试固定口径。
- **必须等人**：无。

## 第三十一轮（2026-11-30）

依据 `issuemd_dogfooding/issue-20261124.md` 的最新开放项（#103–#167），按「先保数据、再补可用性」处理；每项设计经独立 subagent 审阅，实现后再复审，发现的可复现数据问题均先写失败回归。工作分支 `feat/dogfood-round31`，绿后合入 `main`。

- **#167 / #104 指针合并保全**：`sync --merge-nearby` 接受换行写的纯指针（`**判据（不变）**` + 下一行 `同上。`）；带编号指针、标签括注条件、注释/围栏/缩进代码、无法证明同形的重复列表一律 skip 并点名；矛盾列表报出实际新增条目；canonical 之前的指针不再删除；合并只搬运原始列表行，不丢尾随空格/空行。`docs/superpowers/specs/2026-11-30-pointer-merge-design.md`。
- **#124/#155 判据换型关闭保护**：句子形粗体后存在可见列表时，即使列表换型/重编号也报 W268；跨普通说明段、HTML 伪标签、注释内伪列表、缩进子列表、未闭合围栏与 raw-text HTML 的字面围栏都按可见性处理；复核/边界/实测类标题（含带日期的「第二十四轮复核：…」句子）不误报。默认 close 与 `--criteria-from-body` 拒绝删正文、字节不变；`--keep-body`、审阅后 `--criteria`、`--no-criteria` 仍可用。cafe 真实台账复测 W268 回到 0。
- **写锁与报告安全**：`lockedWrite` 不再按 PID/年龄接管或删除任何现存锁（含 FIFO/目录/悬空链接），等待 2 秒后 exit 4，提示先停写者并确认持有者退出；释放锁失败时成功回执保留并附残锁警告；锁初始化错误不再被误判为竞争。`adopt --report` 改为只允许独占创建新文件（已有文件、软链、锁保留名一律拒绝），不再覆盖旧报告。`docs/superpowers/specs/2026-11-30-lock-safety-design.md`。
- **#160 W203 残留提示**：`sync --guide`（含 `--dry-run`、真实 no-op）在成功后从最终候选收集全部 W203，按候选行号在 stderr 列出并给手改/恢复小节指引；写锁失败等非 0 结果不输出成功提示。
- **#158 分节字节统计**：`check --json` 的 `size` 新增 `rawBytes`、`preambleBytes`、`unsectionedBytes`、`unattributedBytes`、`sectionsComplete`、`sections[]`；从原始 Buffer 计字节，BOM 归前言，未闭合围栏/显式 HTML 终止符令 `sectionsComplete:false`，分区加总恒等于 `rawBytes`。旧 `bytes`（解码字符串）与 snapshot 语义不变；三份真实台账分区加总等于文件大小。`docs/superpowers/specs/2026-11-30-ledger-size-design.md`。
- **#165 / #127 find 位置与闭表判据**：`find --json` 每项新增 `column`/`columns`（源行 1-based Unicode code point，全部非重叠命中），表格转义映射回原始单元格；默认文本保持原格式，`--positions` 追加 `C列,列`；关闭表判据新增 `where:"criteria"` 可搜索；默认文本不分配全量列号，普通解析不再构建偏移数组。`docs/superpowers/specs/2026-11-30-search-positions-design.md`。
- **#163 关闭复核记录**：`close FILE ID --note TEXT | --note-file PATH|-` 在同一次原子写中把带日期、带键的独立记录写入 `## 附录` 开头（`### 关闭复核记录 #ID（日期）` + v1 计数围栏帧）；不进判据列、不替代判据，可与 `--keep-body` 组合。`show --json` 提供 `closeNotes` 与 `closeNotesComplete`；`check` 新增 **W273**（畸形/隐藏/重复/边界歧义记录，核心节 E120 时也报）。备注 owner 参与默认与显式取号；无 owner 的 W273 阻断 `new`。共享 `commit` 与独立 `adopt` 比较备注库存：可证明无关时允许写入，歧义时拒绝；含备注签名且源有 error 时 `adopt` 拒绝；有 W273 时 `fix-hashes` 拒绝；备注区间不参与 W271/占号。`--if-plan TOKEN` 可绑定预演（快照、选项、备注摘要、日期、键、最终候选），不符 exit 4。`docs/superpowers/specs/2026-11-30-close-review-note-design.md` 与同名 plan。
- **#159 批量入口（第一阶段）**：新增 `src/body-manifest.ts` 安全输入捕获（严格 JSON 去重键、UTF-8、拒绝软链/FIFO/别名/不可逆 Unicode 路径、目录身份与稳定读取、内容绑定 plan token）及其测试；**CLI 尚未接线**（`body --from-manifest` 是下一轮工作，设计已冻结）。`docs/superpowers/specs/2026-11-30-body-manifest-design.md`。
- **文档**：`docs/spec.md` 更新 W203/W268/W271/W273、`find`、`size`、`close --note`、`adopt --report`、锁语义；`skills/issuemd/SKILL.md` 同步，并补精简流程说明（`--move-evidence` 不减少总量、`limits` 只改阈值）。
- **有意行为变化（需知会消费者）**：`adopt --report` 不再覆盖旧报告（用新路径）；`close` 拒绝写入解码后含裸 CR 的台账/候选；W271 仍为 advisory（不使 `--strict` 失败，与第三十轮一致）；现存锁不再自动清理。
- **验证**：`npm run typecheck`、`npm test` 1266 pass / 0 fail、`npm run build`；三份真实台账只读复测 0 error，dogfood W271×1、cafe W202×23、Orca 与第三十轮同组告警，SHA-256 前后不变。
- **整分支复审修复**：补充判据粗体内括注（`**补充判据（仅在启用缓存时）**`）不再被合并删除；W268 的复核豁免收窄为“像小节标题”的标签，`**重启后必须保留窗口宽度。**（Windows）：…` 也按句子边界处理；备注载荷中的字面 `## 附录` 不再触发后续关闭的隐藏附录误报；`adopt` 只按库存记录判定备注历史（普通散文提及不拦）；合法 `--if-plan` 在台账变化后统一 exit 4；锁保留名判断改为大小写折叠的前后缀。
- **未做 / 下一轮**：`body --from-manifest` CLI 接线与候选保护；`section FILE --move-to` 整节外移（设计门槛见 `2026-11-30-ledger-compaction-design.md`）；#158 判据 4「纯无改动轮次候选」；legacy→v3 升级（安全 legacy 已可 prune）；#164 写命令 `--json` 回执；#161 写路径增量；#123 闭表字面分号；#111 奇数反斜杠；#27 哈希识别。测试者复测后可在外部台账关闭对应条目。
- **等后续裁定**：锁崩溃后不再自动恢复，需要用户明确同意后人工清残锁；这在多 agent 无人值守场景可能阻塞，若需要自动恢复需引入平台原生 OS 锁（另行设计）。W273 对损坏历史的写拒绝是保守策略，是否放宽取决于真实误报反馈。

- **判据静默丢失守卫（第三十轮，#155）**：句子形状的粗体行（`**根因 A 已验证…**：…`、粗体 >12 字符、或冒号后内联文字以 `。！？` 结尾）若截断判据列表，报 W268 且 `close` 拒绝写；标签语法本身未改。
- **prune 空行（#162）**：删除区间含块前分隔空行与块尾空行，保留恰好一个；连续 prune 不再在 `## 附录`/EOF 堆空行。
- **close 幂等（#156）**：目标状态与判据都已是现值时 `(no changes)` exit 0（无论带不带 `--status`）。
- **已关闭 `--label`（#157）**：`--label 验收判据` 默认读表格判据（权威），`--archived` 读归档正文并在 stderr 标注；其他标签读归档并提示。
- **W271（#153/#154）**：ASCII 专有名词 + `的`（`Orca 的 #446`）与同段声明继承都算外部来源；**W271 移入 advisory 集合**；`new --id` 的上限取自写入前台账（本次正文不能自我占号）。dogfood 台账 W271 13 → 1（仅 `#149` 真本地），`--strict` exit 0；Orca 真悬空 `#454`/`#455` 仍报。
- **`sync --merge-nearby`（#104）**：把补充判据块并入 `**验收判据**`；指针/重复块只删，散文/矛盾块逐条 skip 点名。
- `--strict` 的 advisory 集合现为 W201、W202、W250、W264、W271、W272、W274；W261/W265/W268/W269/W270 仍失败。
- **读视图字节契约收口（第二十九轮）**：归档态 `show --body-only` 与开放态逐字节相同；`body.content` 两态归一化、无尾换行；`body.text` 保留原始 payload 供 `reopen`。新增 **W272**；`prune` 可安全删除 legacy 归档。详见「第二十九轮」。
- 新增 `criteriaItems`（JSON 读视图）、`narrow`、`body --append --before`、`counts --markdown`、`--version` 构建路径、`sync --criteria-labels --force`。
- W264 识别纯指针（`判据（不变）` + 无变化断言）；判据块在「列表后空行 + 普通叙述」处结束，除非同一列表续接。
- 判据与归档保全覆盖 #103、#124、#131、#133、#138、#141、#142、#145。使用 `find FILE PATTERN --json` 搜索历史，W270 定位未闭合围栏，W271 显示尚未登记的引用号。
- `sync --fix-hashes` 提供汇总和 `--require-complete`。W260 与标题同步共用进展词匹配规则。详见「第二十五轮」。

## 第三十轮（2026-11-29）

本轮按用户会话内裁定处理 dogfooding 台账的开放项：**A 写安全与读视图真相 + B W271 识别与占号 + D 字符串与死胡同小修**；C（精简工具箱 #158/#159）下一轮单独立 spec。用户三项裁定：范围取 A+B+D；**W271 移出 `--strict` 失败集**（与 W264 同级）；粗体标签边界**只加守卫、不改语法**。

设计经独立 subagent 复审（首轮 approved-with-changes：3 blocker B1–B3、6 条 should-fix S1–S6、5 条 nit N1–N5，全部折入 spec/plan 后实施；实现完成后再派一次独立复审）。Spec / plan：`docs/superpowers/specs/2026-11-29-silent-loss-and-reference-scope-design.md`、`docs/superpowers/plans/2026-11-29-silent-loss-and-reference-scope.md`。

- **#155 / #124 句子粗体截断判据**：`criteriaBoundaryHints()` 现在也把「`**标签**：正文`」形状的边界当可疑：粗体原文句末带 `。！？.!?`、或超过 12 字符（`SENTENCE_LABEL_CHARS`）、或冒号后内联文字以 `。！？` 结尾，且边界之后仍有接续判据列表项 → W268，`close --criteria-from-body` exit 2、字节不变。判据别名与复核类标签不报；`parseLabelLine` 未改。原始 bug：`**根因 A 已验证是「纯环境」**：…` 之后的 `2. 乙条。` 在 close 后 grep 为 0。
- **#162 prune 空行**：`prunableArchive()` 的 `target` 增 `deleteStart`（块前分隔空行）与 `deleteEnd`（`section.line_end`，已证明其后全空）；`cmdPrune` 删除整段、上下都是非空行时补回恰好一个空行；去掉两处误传的 `preserveTrailingBlanks: true`（该参数只用于 reopen/criteria/close-EOF）。三处代码经复审确认，仅 prune 是误用。
- **#156 close 幂等**：已关闭分支先判「目标状态与判据都已是现值」→ `(no changes)`；不同判据 + `--status` 仍 exit 2，不同状态仍 exit 2。既有测试「closing twice exits 2」改为「closing twice is a no-op」。
- **#157 已关闭 `--label`**：`--label 验收判据` 在已关闭行读表格判据（== `.criteria`），新增 `--archived` 读归档正文并在 stderr 标注；其他标签读归档并提示「表格判据才权威」。`--archived` 只配 `--label`、不与 `--body-only` 同用。
- **#154 `new` 自我占号**：`validateCandidate` 的 prose 分支改为 `reservedProseReferences(candidate, referenceCeiling(ledger))`——上限取自**写入前**台账。`new --body-file <含「本条 #1」>` 现在成功；`new --id 900` 配 `Orca 的 #900` 成功；`--id` 配正文显式本地自指仍拒。W225 表占号分支保留（复审 S2：W225 只是 warning，commit 的 error 门禁不拦）。
- **#153 W271 来源作用域**：新增 `nearestMention` / `mentionInScope` / `fileMentionTokens` / `possessiveMentions`。规则：① ASCII 专有名词 + `的`（`Orca 的 #446`）算外部来源，汉字名（`本台账的`/`上一轮的`/`已关闭表的`）退回裸写规则（复审 S1：判成 external 会静默丢占号）；② 来源声明在同一段内延续到下一行，**空行结束**（复审 B1：否则 Orca `#454`/`#455` 会被 L10107 的 `.md` 一路继承而漏报）；③ 句号结束**本地**同句声明（复审 B2：`本台账已关闭。见 #999` 仍按外部历史号）。`LEDGER_FILE`/`possessive` 改为线性 token 扫描（旧正则对 20 KiB 单 token 行二次回溯，`check` 会卡死——本轮实测发现并修复）。
- **W271 advisory**：`STRICT_EXEMPT_WARNINGS` 增 `W271`；文案给出「加来源前缀或登记编号」的下一步；`--strict` 帮助、`docs/spec.md`、SKILL 同步。`strict-tiers.test.ts` 的「W271 still fails --strict」改为「W271 stays advisory」。
- **#104 `sync --merge-nearby`**：把 `**验收判据**` 之后的补充判据块并入 canonical——纯指针（无列表、无内联条件）与条目完全相同的块只删；含新列表项的块把列表项追加到 canonical（合并后重新 `extractCriteria` 自检必须包含全部条目，否则不写）；散文形状、以及「标注不变但条目不在 canonical 中」的矛盾块逐条 skip 并点名（不阻断其他条目、不丢文本）。Orca 台账 dry-run 实测：3 条可合并、5 条 skip（其中 `#523` 是「判据（不变）+ 新列表」矛盾块，`#520`/`#547`/`#551` 是散文判据，`#485` 是带条件的内联指针）。W264 文案点名该命令。
- **#160 W203**：文案区分「受控块内（`sync --guide` 可修 / 受控块缺失只能手改）」与「受控块外（手改）」。
- **W250 文案**：去掉 `verified v2/v3 archives only`（`src/cli.ts`、`src/ledger-check.ts`、SKILL），与第二十九轮放开的安全 legacy prune 一致。
- **复核结论（不改代码，留给测试者复测关闭）**：#107（`--version` 带 build 路径）、#118（`limits` 可配置 + W201 报实测值/维度 + 密度对照）、#121 判据 4、#127（`find` 命中归档）、#138（纯指针/同文块不报 W264）、#152（`见本台账 #N` 仍占号）——均以当前构建实测达标。
- **实现后独立复审**（第二轮，37db54c..eb70201+）：1 blocker + 8 should-fix，全部修复并加回归——① W271 来源声明只在**可见散文**里生效（标题/表格/围栏/注释/行内代码不再跨行继承，否则会静默丢失占号）；② `--merge-nearby` 按「去掉列表标记后的文本」去重（重复补丁不再追加两次），并在删除上方块后重算 canonical 行号；③ 已关闭 `--label` 输出一行单元格（label 行以外逐字节等于 `.criteria`），并接受 `判据` 别名；④ close no-op 重试保留 W205 管道提示；⑤ `另外本台账` 仍占号、`这个 bug 的 #21`/`W271 的 #21` 不再当外部来源；⑥ W203 受控块内/外文案真正不同；⑦ 用真实「end marker 后有尾注则拒绝」替换空转的 prune 用例；⑧ 为每条补回归。见提交 `a567015`。
- **验证**：`npm run typecheck`、`npm test` 1136 pass / 0 fail、`npm run build` 成功（`dist/bin/issuemd.js` 755、版本 0.1.0）。只读复测三份台账 SHA-256 前后不变：dogfood `2f60ce99…`（W271×1，`--strict` exit 0）、cafe `3c0ced26…`（W250×16、W272×1）、Orca `3b4bf98a…`（W264×9、W268×2、W271×2、W250×12、W272×1、W201×2，`--strict` 仍 exit 3，原因是两条 W268 真阳性 #486/#489）。
- **集成**：10 个阶段提交在 `feat/round30-silent-loss-reference-scope`，fast-forward 合入 `main`、build、按用户本轮临时授权 push。已合并分支删除。
- **等待后续裁定 / 测试者复测**：
  - W271 advisory 是用户裁定，若测试者认为仍需 strict 阻塞，需要新裁定。
  - `X 的 #N` 只认 ASCII 名；`Orca 的` 是启发式，`本台账` 类汉字指代有意不判外部（代价：`otherledger 的 #N` 这类 ASCII 名会被当外部）。
  - `sync --merge-nearby` 的散文判据块不会自动转列表，需人改写；Orca `#520`/`#547`/`#551`/`#485` 会被 skip。
  - 测试者可复测关闭：#103/#104/#106/#107/#118/#120/#121/#124/#127/#138/#150/#152/#153/#154/#155/#156/#157/#160/#162（多数已修，部分需测试者复测）。
  - 未做：#158/#159 精简工具箱（下一轮立 spec）、#161 写路径增量、#123 闭表字面分号编码、#107 git sha 粒度。

## 第二十九轮（2026-11-29）

本轮先把 dogfooding 台账的开放项逐条对**当前代码**只读复核：台账里过半「未决/部分解决」项实际已修好（#103、#104、#106、#107、#118、#120、#124、#127、#138、#140、#150、#152 实测达标，待测试者复测关闭）。本仓库只读外部台账，不写。随后处理仍真开着的四项，设计经独立 subagent 两轮复审（首轮 3 blocker + 5 should-fix + 3 nit，全部纳入；复审二轮确认无 blocker、可实施）。Spec / plan：`docs/superpowers/specs/2026-11-29-read-contract-archive-prune-design.md`、`docs/superpowers/plans/2026-11-29-read-contract-archive-prune.md`。

- **#144 / #108 读视图字节契约**：`ledger-read.ts` 新增 `bodyContentLines`（去首尾空行）/ `bodyContentText`（`join("\n")`，无尾换行）。`show --body-only` 开放态与归档态都走「裁剪 + 恰好一个 EOL」，**取消旧的 EOF 不补尾换行例外**；归档态不再直接输出 `view.body.text`。`archivePayload().content` 改为归一化，`.text` **保留原始 payload**（含框架前后空行，`reopen`/`body.text` 依赖）。结果：归档态 `--body-only` == 开放态（逐字节）；`body.content` 两态一致；`body.content + EOL == --body-only`（LF 台账）。用户拍板「`body.content` 保持无尾换行、改判据」而非给 `body.content` 加尾换行。
- **#115 判据 2 归档体积诊断**：新增 **W272**（advisory，加入 `STRICT_EXEMPT_WARNINGS`）。`archivedLines >= 500` 或 `archivedLines * 5 > 总行数`（>20%）任一成立即报，文案指向 `issuemd prune FILE ID` 或外移证据。只统计可见归档；只有隐藏归档时不报。
- **#114 legacy 归档安全删除**：`prunableArchive` 的 legacy 分支从「一律 rc=2」改为「可删 + 三道门禁」：①载荷区（`[range.start, range.end]`，有 end marker 时 `end=marker-1`）不含任何 `<!-- issuemd:kept-body:` 标记；②候选区间不与 `hiddenArchives` 重叠；③候选区间内任何被 fence/注释/raw HTML 遮住的行若匹配 `ARCHIVE_HEADING` 也拒绝。保留既有「end marker 后有尾随文字拒绝」。沿用 v2/v3 双快照守卫（排除目标 id）。理由：无信封 legacy 删除会吞掉后继归档的信封（根因 C），门禁 ②③ 尤其覆盖「markerless、被围栏遮住的隐藏后继」——比 `reopen` 更保守。
- **#121 判据 6 措辞**：`docs/spec.md` 已写「同构建、写命令前后，`issues`/计数/行号不变（`snapshot`/`size` 除外）」；本轮确认一致，不改代码。
- **文档**：`docs/spec.md` 的「纯正文」段（归档态归一化、`body.content`/`text` 分工）、W250/W269/§7.8 prune（legacy 可安全删除）、新增 W272 表行；`skills/issuemd/SKILL.md` 的 `--body-only`、`prune`、`--strict` 豁免清单。
- **验证**：`npm run typecheck`、`npm test` 1086 pass / 0 fail、`npm run build` 全绿。只读复测三份台账 SHA-256 前后不变：dogfood `75bb00da…`（W201×1、W271×1，无 W272）；cafe `3c0ced26…`（W250×16，**新增 W272×1**，归档 2160 行）；orca `d626b45f…`（W201×11、W271×2、W268×3、W264×23、W250×16，**新增 W272×1**，归档 2144 行）。真实 orca `#457` 归档验证：`body.content` 无前导空行、无尾换行，`body.text` 保留原始 payload，`--body-only == content + "\n"`；`reopen` 往返正文完整。
- **既有测试迁移**：多处 v3/legacy 用例原断言归档 `body.content == 原始 payload`，改为 `.text` 保原始、`.content` 断言归一化（`review-regression`、`round21`、`ledger-search`）；`#97` 与 `round19`/`round21` 的「EOF 无尾换行」用例按新契约改为「恒补一个 EOL」；`round25` 旧的「legacy 一律拒绝」改为「安全 markerless legacy 可删」。
- **集成**：逐阶段 6 个提交 + 复审修订 1 个，`npm run build` 后按用户本轮临时授权 push 到 `origin main`（`f683dde..6be0885`）。已合并分支删除。从干净 `main` 开始下一轮。
- **等待后续裁定 / 测试者复测**：
  - W272 会在 cafe（16.5%）和 orca（13.1%）各新增 1 条，尽管占比均 <20%——触发的是「≥500 行」臂。这是 #115 要的「体积可见」，advisory 不阻塞 strict；若测试者认为 500 行阈值太敏感，需一条新的 owner 裁定调整（语义为 OR，分母为文件总行数）。
  - 测试者可复测关闭：#103/#104/#106/#107/#118/#120/#124/#127/#138/#140/#150/#152（多数已被此前轮次修好）。
  - 未做：#107 更细的构建身份（git sha）、#114 的 legacy「格式升级」路径（本轮只做安全删除）、#115 判据 3 的 `--strict` 失败原因分组。
  - **实现后独立复审**（`fix/criteria-record-integrity`）：7 条全部处理——reopen 只删定位到的记录帧、相邻用户文字保留；单条判据也记录；记录与 `--note` 同时写入时两帧分别校验；更正单元格即删除失效记录（A→B→A 不复活）；`sync --criteria-items` 预览+确认并替换过期记录；`--criteria-file` 拒绝内部空行、单行列表保持列表；reopen 不按启发式重建多行。同一轮补：W274 文案改为「预览+确认」，spec 同步。
- **复审第二轮（`fix/record-review-round2`）**：记录上限超限改为 exit 3、不再抛异常；`reopen` 对重复/畸形记录 exit 3 且不改文件；记录帧连同前后各一个工具空行回收，close→reopen→close 逐字节相同；`sync --criteria-items` 预览逐条列出拟记录条目；校正后无法切分的过期记录给出可执行出路（手动删除记录）。`--criteria-file` 的首尾空行按分隔符丢弃、内部空行拒绝，已有测试固定口径。
- **必须等人**：无。

## 第二十八轮（2026-11-28）

本轮按用户对四个口径的拍板执行，并处理 dogfooding #103/#104/#106/#107/#114/#115/#120/#123/#138/#140/#150/#151/#152。设计经独立 subagent 复审（1 blocker + 11 should-fix 全部纳入）后实施；实现完成后又派了一次独立复审。Spec / plan：`docs/superpowers/specs/2026-11-28-strictness-references-and-verbs-design.md`、`docs/superpowers/plans/2026-11-28-strictness-references-and-verbs.md`。

- **#152 / #150**：`ProseReference` 增 `local`；`selfLedgerName()` 按**字符**剥引用前缀（`见本`、`参考本`、`列入本`、`载于本`、`登记在本`、`the current`），词表遗漏不会再把自指翻成 external；`日本台账` 仍判 external。新增 `referenceCeiling()`（`max(maxIssueId, highWater) + 1`，过滤畸形 high-water）与 `reservedProseReferences()`；裸写只在 ≤ ceiling 时占号，显式本地引用不受上限限制。`cmdNew` 的两个占号入口（分配与写入前复核）都走同一函数。dogfood W271 22 → 1（剩 `#149`，在 high-water 内且确属 cafe 引用，需测试者加前缀）。
- **#106 / #138**：`STRICT_EXEMPT_WARNINGS = {W201, W202, W250, W264}`。W264 指针块要求「标签为 `判据（不变）` 类 + 无列表项 + 文本整段为无变化断言」；`同上，但还需离线通过。` 仍报。W264 文案点明改名会产生重复标签并给出 `--keep-body` / `--criteria` 出路。
- **#103**：`labelBlock()` 的空行 lookahead 改为「同一列表续接」：有序编号递增或同为无序才续接；类型不同或 `1.` 重启即新节。围栏定界行不产生 `ambiguousProse`（保持 round23 的 W268 计数）。真实台账逐条比较 `criteria`：dogfood 0 diffs、cafe 0 diffs；`criteriaBlocks` 保留原文。
- **#120/#123**：`criteriaItems` 只读字段（`show --json` 与 `list --json --with-body`），按原始列表项切分，分号留在条目内；关闭表无法还原时 `[criteria]` + `criteriaJoined: true`，有唯一归档且文本一致时用归档恢复。cafe 83 个开放项、143 个已关闭项均带字段（100 条 joined）。
- **#140**：新增 `narrow FILE ID --criteria TEXT [--status S] [--note TEXT | --note-file PATH]`（判据 + 开放状态 + 带日期复核记录，一次原子写；每步重新解析，拒绝闭合状态/竞争判据/含标签的 note）；新增 `body --append --before LABEL`（唯一可见标签前插入，比较 criteria 文本与歧义提示的多重集合而非绝对行号）。
- **#104**：`sync --criteria-labels` 默认只改带列表项的候选，否则 `skipped … pass --force`；`--force` 放行。「指针已覆盖」的块不进入候选；`new`/`body` 的 W261 提示不受列表项门禁影响。
- **#151**：`close` 的新旧判据回显按 UTF-8 字节截断到 ~120 B 并附 `(N chars)`；`(no changes)` 不打印 override 行。
- **#107**：`--version` 输出 `0.1.0 (build: <dir>)`；`counts --markdown` 输出一条可直接粘进头注的 bullet。
- **#114**：close 缺判据文案写明 `--no-criteria` 文件变小、`--keep-body` 文件变大且之后可 prune。
- **文档**：`docs/spec.md` 的 W201/W264/W268/W271 行、读视图 `criteriaItems`、`skills/issuemd/SKILL.md` 的 strict 说明与命令示例、`README.md` 的命令表均已同步。
- **验证**：`npm run typecheck`、`npm test` 1074 pass / 0 fail、`npm run build` 成功。只读复测：dogfood 0 errors / 2 warnings（W201×1、W271×1），`--strict` exit 3（仅剩 W271）；cafe 0/10（W250×8、W264×2），`--strict` exit 0；两份 `criteria` 与 `main` 构建逐条相同，SHA-256 未变（dogfood `75bb00da…`、cafe `17cbcb54…`）。Orca 台账原路径仍不存在，未复测。
- **等待后续裁定 / 测试者复测**：
  - 裸写 `#149`（cafe 引用）仍在 high-water 内，按设计继续报 W271；测试者若要清零可加 `cafe 台账` 前缀。
  - #103 的「列表续接」规则会缩短部分 `criteria`（只去掉被误吞的叙述）；若测试者认为某条真实判据被截断，需带样本反馈。
  - 仍未做：#115 的归档占比 warning、#138 的 `criteria --drop-block/--merge` 机械出口、#108/#144 的归档归一化视图（契约已写死，需测试者改判据）、#140 的通用 review 动词、#107 的 git sha 粒度。
  - **实现后独立复审**（`fix/criteria-record-integrity`）：7 条全部处理——reopen 只删定位到的记录帧、相邻用户文字保留；单条判据也记录；记录与 `--note` 同时写入时两帧分别校验；更正单元格即删除失效记录（A→B→A 不复活）；`sync --criteria-items` 预览+确认并替换过期记录；`--criteria-file` 拒绝内部空行、单行列表保持列表；reopen 不按启发式重建多行。同一轮补：W274 文案改为「预览+确认」，spec 同步。
- **复审第二轮（`fix/record-review-round2`）**：记录上限超限改为 exit 3、不再抛异常；`reopen` 对重复/畸形记录 exit 3 且不改文件；记录帧连同前后各一个工具空行回收，close→reopen→close 逐字节相同；`sync --criteria-items` 预览逐条列出拟记录条目；校正后无法切分的过期记录给出可执行出路（手动删除记录）。`--criteria-file` 的首尾空行按分隔符丢弃、内部空行拒绝，已有测试固定口径。
- **必须等人**：无。若测试者复测后认为 `--strict` 的 advisory 集合需要扩/缩，或 `high-water + 1` 上限要与「高水位防复用」再权衡，需要一条新的 owner 裁定。
- **实现后独立复审（第二轮）**：无 blocker；4 条 should-fix 与 4 条 nit 已全部修复并加回归：嵌套子列表不再截断外层判据（只有最外层 marker 决定续接）、`criteriaItems` 不再把裸 marker 当条目且块内只有散文时退回 `[block.text]`、指针块永不作改名候选、W261 写入提示对单行块给 `--criteria-labels --force`、`narrow` 按 code 计数比较新增 warning、`counts --markdown` 不再依赖固定三空格、`narrow` 回执报判据行而非标题行。
- **集成**：本轮改动逐阶段提交在 `feat/round28-strictness-refs-verbs`，全部完成后 fast-forward 合入本地 `main`、build，并按用户本轮临时授权 push 到 `origin main`（共 17 个提交，含复审修复）。已合并分支删除。下一轮从干净 `main` 开始；用 `git status --short --branch` 与 `git rev-list --left-right --count origin/main...main` 现查。

## 第二十七轮（2026-11-28）

本轮按 dogfooding #103/#111/#114/#124/#145/#148/#150 与 #115/#118/#128 当前状态，优先修复 W268 误报、隐藏归档信封 fail-open、prune 中间/末尾块拒绝、close 判据的转义提示，以及可安全归属的跨台账引用。Spec / plan：`docs/superpowers/specs/2026-11-28-diagnostics-boundaries-and-archives-design.md`、`docs/superpowers/plans/2026-11-28-diagnostics-boundaries-and-archives.md`。

- **#148 / W268**：新增复核/边界类小节白名单和列表延续判定；本台账 W268 7→0，Cafe 20→0。缩进的 `**非目标**` + 后续编号列表仍报，round23 的 `**必须离线通过。**` 真阳性仍报；延续比较跳过 fence 内的示例编号，列表序号用 BigInt 精确比较，含「判据」字样的冒号标签不被白名单吞掉。`ambiguousProse` 口径未改。
- **#145**：H3 可见、v2/v3 envelope marker 被 fence、HTML comment 或 raw HTML 遮挡时，`check` 报 W269；`show --body-only` / `prune` / `reopen` 均拒绝，reopen 前后字节不变。只扫描标题后的 envelope 短区间，不扫描 legacy payload；markerless legacy 正文中的 marker-shaped 字面行仍可读。
- **#150**：同一行上明确的 `Orca 台账 #N`、`cafe 台账 #N`、`ledger #N`，以及外部台账文件路径后紧接的 `#N`，不再报 W271/占号；`find` 仍标为 `reference`。`本台账 #N` / `this ledger #N` 仍本地占用；裸 `#N` 与带说明文字后才出现的编号不猜来源。本台账 dogfood 的 W271 27→24，剩余 24 条大多在跨行/上下文陈述（例如 #106 的 Orca 体积清单 #446–#515 与 #127 的 #449/#480）；不应自动豁免，测试者若需要消除可在每个引用前加显式台账前缀。
- **#114**：`prune` 改用 payload + framing 双快照校验，三块 v3 的中间、末尾、首块均可安全删除；每次确认前需重新预览。legacy 继续拒绝（其末尾用户文字边界无法验证），文案解释原因。W250 指向 `issuemd prune FILE ID`，并注明只支持 verified v2/v3。
- **#111**：`close --criteria` 保留既有 W205，并在输入会被单元格解转义时显示实际存储值；open/closed 两条路径一致。help/SKILL/spec 说明 `criteria --criteria` 是正文原文，`close --criteria` 是单元格文本约定。
- **#124**：`**注意：…句末标点。**` / `**提醒：…**` 作为强调句，不再切断父块。白名单限定在 `注意/提醒/重要提示/警告：`，复核标题 `**第二十六轮复核（…）：仍未修。**` 保持为标签边界。`**必须离线通过。**` 仍由 W268 阻止关闭。
- **#115/#118/#128**：`check` 文本摘要按 format/artifacts/other 分组，JSON schema 不变；W270 文案点明 close/reopen 后果；spec/SKILL 补英文约 34 B/行、中文约 113 B/行的密度对照及归档读视图字节契约。
- **只读复测**：`npm run typecheck` 通过，`npm test` 974 pass / 0 fail，`npm run build` 成功。Dogfood：0 errors / 20 warnings（W271）；Cafe：0 errors / 10 warnings（W264×2、W250×8）。W268 两份均为 0；Cafe 显式跨台账引用 W271 1→0，dogfood 27→20。SHA-256 前后相同：dogfood `fafccc02351d27de`、Cafe `17cbcb54de4eaa8b`。对两份台账逐个 open id 比较当前与 `main` 构建的 `criteria/labels/criteriaBlocks`，均 0 diffs（dogfood 26 条、Cafe 83 条）。Orca 当前测试台账原路径不存在，未能复测。
- **集成**：本轮改动已 fast-forward 合入本地 `main`，合并后 `npm run build` 成功，并按用户本轮临时授权 push 到 `origin main`（两个提交：实现 + 文档）。已合并分支已删除。下一轮从干净 `main` 开始；用 `git status --short --branch` 与 `git rev-list --left-right --count origin/main...main` 现查是否还有待推送提交。包版本仍为 `0.1.0`。
- **等待后续裁定**：#103 的“普通叙述后又出现另一组列表”边界；#106 的 W201 是否参与 `--strict`；#108/#144 规范化读视图 vs 原始 payload；#120/#123 的 `criteriaItems` 切分；#140 的 `narrow`、`--append --before`、`counts --markdown`。#27 保持已知歧义。

## 第二十六轮（2026-11-28）

- **#147** 新增 `issuemd criteria FILE ID --criteria TEXT`。输入一行 Markdown，编辑唯一开放项正文的 `**验收判据**`，支持 `--dry-run` 与 `--if-unchanged`。缺块时可插入。多重判据、补充判据和边界不明的证据要求人工复核。开放项执行 `close --criteria` 需要显式 `--status S`，显式覆盖不同判据时在预演和写入回执列出新旧值。已关闭项仍用 `close --criteria` 修正单元格。见 `docs/superpowers/specs/2026-11-28-open-criteria-edit-design.md` 及同名实现计划。
- **W268** 把空行后、顶格的 `**非目标**` 视为独立小节。缩进在列表项内的同名标签和其他有歧义的边界仍受关闭保护。三份相同快照的 W268 合计从 54 降到 35。
- **W271/W264**：28 个 dogfood 命中为跨台账引用，Cafe 还有一个历史探针，Orca 有两个本地历史号。W271 文案已明确警告的范围是本台账，保留精确编号占用及 strict 行为。W264 复核确认有新增、替换及要求实际不同的复述，继续保留原文相同的豁免和自动关闭保护。
- **#108/#144**：开放项的 `show --json` 和 `list --json --with-body` 已提供可回灌的 `body.content`。误传带标题的 `body.text` 时，错误现在给出这两个提取途径，回灌验证文件字节一致。JSON 字符串和 CLI 输出在末尾换行、EOL、归档边缘空白有契约差异。后续建议新增统一规范化读视图，保留原始归档 payload 供可逆重开。
- **验证**：typecheck 和 946 项测试通过。新构建只读复测 dogfood 0 errors / 38 warnings（W264 ×2、W268 ×8、W271 ×28），Cafe 0/31（W250 ×8、W264 ×2、W268 ×20、W271 ×1），Orca 0/58（W201 ×11、W250 ×16、W264 ×22、W268 ×7、W271 ×2）。三份 `--strict` 均 exit 3，SHA-256 前后相同。
- **后续设计**：#120/#123 的新版闭表编码须区分历史扁平文本和有条目边界的新数据，保留读取兼容，并与 #111 的转义限制一起评估。#140 已有保护性复核追加和单块判据编辑，仍缺多行 Markdown 判据、原子状态联动与头注契约。`counts` 是状态计数来源。跨台账作用域须有明确的引用目标，再考虑改变 W271 和分配器。继续由测试者维护外部台账状态。
- **集成定位**：检查 `git status --short --branch` 和 `git rev-list --left-right --count origin/main...main`。推送等用户直接确认，包版本保持 `0.1.0`。

## 第二十五轮（2026-11-28）

- **#141/#145**：W264 覆盖 `补充判据` 等正式判据后的非空候选块。W269 识别可见附录中被 fence、HTML 注释或 raw HTML 遮住的 v2/v3 标题和相邻信封前缀。重开、裁剪和再归档拒绝隐藏目标。旧格式归档与隐藏目标重叠时拒绝移动。多号行的 `show --body-only` 会指出被遮挡的目标。整节附录被遮挡、无标记的隐藏归档仍需人工复核。
- **#103/#124/#131/#133/#138/#142**：W268 从判据解析复用边界，指出可能连接两个判据条目的粗体分隔或列表间散文。保留有歧义的读视图，自动关闭前须审阅。显式括注复核标签可明确结束判据块。`body --append` 拒绝可见判据标签，验证候选判据和 W268，并在需要时插入独立复测记录标签。原文与提升结果都相同的补充判据保留在 `criteriaBlocks`，免报 W264。
- **#127/#121/#128**：`find FILE PATTERN [--json]` 按行检索两张表的摘要、开放正文和可验证归档，返回 `id/table/line/where/text`。W271 保护可见 `#N`/`#Na` 引用，分配器只跳过碰到的精确编号。W270 指向正文或可见附录末尾未闭合围栏的起始行。两个 warning 都参与 `--strict`。
- **#106**：`body FILE ID --move-evidence LABEL` 将一个开放单号项的唯一证据块逐行移入同文件附录，正文留链接。支持快照预演及应用，保护判据、编号引用、旧归档及已有证据链接，写入后提示活动正文是否仍有 W201。设计见 `2026-11-28-move-evidence-design.md`。
- **集成**：本轮改动已快进合入本地 `main`，合并后复跑 typecheck、923 项测试与 build 均通过。用户临时授权了本轮 push，但会话的自动审批拒绝 `git push origin main`，理由是向公开 GitHub 仓库发布内容。推送仍待用户在终端执行。用 `git rev-list --left-right --count origin/main...main` 确认当前差异。
- **验证**：`npm run typecheck && npm test` 为 923 pass / 0 fail，`npm run build` 成功。包版本 `0.1.0`。
- **#139/#143**：W260 与 `sync --titles` 共用进展词识别，定位表格摘要中的匹配文本。`sync --fix-hashes` 输出候选的 wrapped/skipped/remaining，`--require-complete` 在候选仍有 W202 时以 exit 3 拒绝写入。
- **已复核的旧项**：#113、#126、#135 已达成主要判据。#114 的 `prune --dry-run` 与快照确认可用。归档 v2/v3/legacy 兼容策略沿用第二十四轮。
- **只读复测**：dogfood 0 errors / 34 warnings（W268 ×10、W271 ×24）；cafe 0/31（W250 ×8、W264 ×2、W268 ×20、W271 ×1）；Orca archive 0/75（W201 ×11、W250 ×16、W264 ×22、W268 ×24、W271 ×2）。三份在各自验证前后的 SHA-256 一致，`--strict` 均 exit 3。Orca archive 对 `includeStateOf` 返回 1 条摘要和 2 条归档正文命中。
- **设计入口**：`docs/superpowers/specs/` 下的 `2026-11-28-hidden-content-fail-closed-design.md`、`2026-11-28-criteria-boundaries-and-append-design.md` 和 `2026-11-28-ledger-search-and-diagnostics-design.md`。对应计划在 `docs/superpowers/plans/`。

### 待审核与后续

- **Q1（推荐保持）**：W268 对列表间散文、W271 对未登记的 `#N` 保守报警。某些跨台账引用会命中 W271。等测试者复测后再判断是否需要显式跨台账引用语法。
- **Q2（格式决策）**：#108/#144 的读视图空白差异涉及归档原始 payload 契约。#120 的字面分号需要可逆的闭表格式。建议另起兼容设计。
- **Q3（产品决策）**：#140 的开放项判据缩窄与头注同步仍需定义编辑契约。当前可用受保护的 append、正文替换和实时 `counts`。#107 的构建身份、#115/#118 的体积说明与 #125 的批量 JSON 完整性仍可后续安排。

## 第二十四轮（2026-11-28）

本轮承接第二十三轮未提交的 `fix/dogfooding-feedback` 分支：先修复对该 diff 的独立审查发现，再把 kept-body archive 升级为 **v3 计数信封**，并完成共享 archive inventory、reopen/prune/W201 一致化，以及 hash/Markdown 边界修复。v3 设计与计划：`docs/superpowers/specs/2026-11-28-archive-envelope-v3-design.md`、`docs/superpowers/plans/2026-11-28-integrity-followups.md`；设计经独立 subagent 多轮 review 后批准，实施按 TDD 分任务推进。外部台账仍只读；用户在会话中途允许阶段性 commit，本轮实现已提交。

接手基线：`main` 工作树干净，本轮提交已在 `main` 且已 push；没有遗留的暂存区或未提交实现。`git log --oneline` 现查本轮提交即可，不要依赖本文档写死的 HEAD。

- **#136 / #137**：v3 用 `<!-- issuemd:kept-body:v3 -->` + `<!-- issuemd:kept-body:lines:N -->` 声明精确 payload 行数；N 条记录后必须有一个独立空 frame，再是 end marker。空行、空白行和 marker-shaped payload 文本都能无损保存；`close --keep-body` 与 `adopt` 在写前验证序列化候选。W201 只按 N 条 LF-join payload 计字节，排除 frame/metadata。旧 v2 的 exact marker 语法与 pre-commit positional separator 兼容；v2 marker 保留既有 trim 容错。malformed v2/v3 报 W269，show/list 隐去 payload，reopen/prune fail closed。
- **#103 / #133 / #124 的剩余边界**：共享 archive inventory 用 fence/comment/raw-HTML masks 过滤伪 `## 附录` 与伪 archive H3；`read FILE 附录` 仍沿用原始 H2 扫描（既有行为）。hash 修复新增 link/reference/email/HTML attribute/multiline code 的保护与测试；`body --append` 的剩余“判据在最后”风险仍待独立处理（本轮没有改变 append 的行为）。
- **#114 / #113 / #127 的读取面**：`show`、`show --body-only`、closed `list --json --with-body`、W201/W202 和 `prune` 共用 v3/v2/legacy locator；archive JSON 增 `body.lineCount`。`prune` 只删除唯一 closed singleton 的 verified v2/v3 archive，保留 closed row、判据和其他附录字节；end marker 后的非空尾注使 prune 拒绝。旧 legacy 仍可 read/reopen，prune 需人工处理。
- **#104 / #117 / #120 / #123**：保留第二十三轮的 criteria 边界守卫和 `criteriaBlocks`；W206 列出所有重复 canonical 行；`sync --criteria-labels` 只对唯一非空安全别名自动改名。闭表判据中的字面 `；` 仍无法从旧格式反推条目边界。
- **W202 / Markdown 扫描**：`sync --fix-hashes` 对 bare URL、Markdown link destination/title、reference definition、email autolink、raw HTML block/attribute、跨行 inline code 和 literal marker 均跳过并报告原因；`check` 的 W202 仍报告可见 raw HTML 中的 hash 供人工处理。新增 escaped backtick、multiline span、list/heading 边界和 performance 回归。
- **验证**：本轮最后一次为 `npm run typecheck && npm test` **857 pass / 0 fail**，`npm run build` 成功，`dist/bin/issuemd.js` 权限 755、版本 0.1.0。外部只读检查均 0 errors：dogfood 0 warnings（snapshot `862c39435e6cfde7`），cafe 12 warnings（W250 ×6、W268 ×6，snapshot `0dcc7db8d40a7b6f`），Orca archive 42 warnings（W201 ×10、W250 ×16、W264 ×16，snapshot `14b5fc09c6958452`）。dogfood/Orca SHA-256 与本轮起点一致；cafe 在本轮中途被外部修改（`7328211d…` → `0dcc7db8…`，兄弟 repo `git status` 显示 M），我们未写该文件。
- **提交与交接**：实现、测试与 handoff 已提交到 `fix/dogfooding-feedback`，fast-forward 合入 `main` 并由用户 push；已合并分支已清理。下一轮从 `main` 新开分支即可，不需要恢复工作树或暂存区（当前工作树干净）。
- **最终独立复审与修复**：补测并修复了 reopen 后隐藏其他归档、CDATA 伪归档、raw-text 中注释遮蔽真实归档、v3 version 行丢失被降级为 legacy、shortcut/collapsed reference label 被改写；最终全量 857 pass。
- **当轮遗留**（当前状态见「第二十五轮」）：当时待处理 #131/#133 的追加安全、#127 搜索、#128 围栏诊断、#106 正文体积治理、#121 引用号保护和 #124/#103 判据边界。#135 的多号行归档读取已在本轮代码中处理，后续补独立回归。


## 第二十三轮（2026-11-28）

本轮针对 dogfooding 反馈先只读复核当前实现，再处理会让判据被静默截断或关闭时丢失的边界；同时补齐 W202 的逐处诊断和安全批量修复。criteria 设计和计划：`docs/superpowers/specs/2026-11-27-criteria-integrity-design.md`、`docs/superpowers/plans/2026-11-27-criteria-integrity.md`。W202 设计和计划：`docs/superpowers/specs/2026-11-28-w202-occurrence-actions-design.md`、`docs/superpowers/plans/2026-11-28-w202-occurrence-actions.md`；两个 spec 都经独立 subagent review 后修正边界。工作在 `fix/dogfooding-feedback` 分支；未提交、未 push、未写外部台账。

- **#124**：保留现有 standalone bold 标签语法；新增 W268，定位句末标点的独立粗体边界。若 close 将因此自动删正文，默认与 `--criteria-from-body` 均 exit 2、不写；提供 `--criteria TEXT`、`--no-criteria` 或 `--keep-body` 作为显式选择。合法自定义标签位于判据列表之后也可能触发 W268，这是保守守卫的代价。HTML 注释中的标签不再切块；raw body 仍保留注释原文。
- **#104**：`new` / `body` 在近邻标签会导致 W261/W264 时提供候选标签行号与修复建议；只有单个非空别名、且无 canonical 标签时才建议 `sync --criteria-labels`，其他情况说明需要人工合并/修改。sync 预演与写入回执均补绝对行号。文档解释闭表 `判据` 列对应正文 `**验收判据**`。
- **#117/#123**：W264 对 canonical 之后每个非空判据别名分别报行号；W206 消息列出重复 canonical 标签全部行号。若关闭会删除正文，多个非空 canonical 块、后续非空判据别名或 W268 均阻止自动提升。`--keep-body` 保留正文归档；显式 `--criteria` 可提交审阅后的合并值。
- **#120**：新增 `criteriaBlocks` 到 `show --json` 与 `list --json --with-body`，保留 canonical 块和后续非空别名的原始行、类型、绝对行号；空/重复 canonical 块不去重。唯一归档的读取视图使用 payload 与归档 owner；未展开闭区间仅在找到唯一归档时提供。旧的扁平 `criteria` 与闭表格式兼容保留，历史闭表中单条判据包含字面 `；` 时无法恢复条目边界，仍是单独的数据格式决策。
- **#103**：反馈中的「判据列表后空行+普通状态段落」与追加复测污染在第二十一轮已修；本轮保持该行为，相关 round21 测试继续覆盖。
- **#126**：`read FILE 附录` 遇到重复附录标题时的报错补 W266 与所有候选行号，避免与 `check` / archive write 的诊断口径不一致。
- **W201 limits parser**：修复 marker-like comment 被前言 raw HTML block（如 `<div>…</div>`）包住时仍被当成生效配置、可能被 `limits --clear` 删除的问题。只识别可见且独立成行的有效前言 marker；`<div>` 示例保持 user text。
- **#114 / prune**：新增两步式 `issuemd prune FILE ID --dry-run` → `--confirm --if-unchanged SNAPSHOT`，只删除唯一的、可验证 v2 归档。已关闭表行、判据、`## 附录` 标题、相邻文字和其他归档保持不变；重复附录、重复/legacy/坏 v2 归档、fence/raw HTML/多行注释里的伪标题、开放区间或不可读行占用同一 id 都拒绝。删除前复核既有 error 多重集合与其他归档 payload 不变；有尾换行保留空行，无尾换行 EOF 只去掉变成末尾的空行。spec / plan：`docs/superpowers/specs/2026-11-28-archive-prune-design.md`、`docs/superpowers/plans/2026-11-28-archive-prune.md`。
- **写入读取一致性**：`loadWritable` 现在用一次稳定的 `readRaw()` 同时完成 UTF-8 / EOL 校验、解析、snapshot 与预期 stat。此前校验和解析是两次读取，CRLF↔混合行尾的竞态可能让预览 snapshot 仍匹配却重写未审阅的字节。所有写命令共享此保证。
- **#113 / W202**：每个命中位置各报一条，附绝对行号、列号和开放正文 id；text `check` 不再截断 W202 清单。`sync FILE --fix-hashes [--dry-run]` 一次处理开放正文与普通附录文本中的安全位置。table cells、fences、链接目标、raw HTML 属性、不完整 inline-code 行、标题、归档正文均不自动改；会报告跳过原因。只有唯一有效 v2 payload 不触发 W202；duplicate-end/malformed v2 payload 保留 W202，整个归档 H3 子树只读。`--verify-commits` 仍验证归档里的 hash，W240 去重与首个 pinned anchor 规则保持。包装 hash 会增加文件体积，修复后应复查 W201/size。
- **验证**：`npm run typecheck && npm test` 为 800 pass / 0 fail；`npm run build` 成功，`dist/bin/issuemd.js` 为 755、版本 0.1.0。三份外部台账只读检查均为 0 errors，文件修改前后 SHA-256 相同：dogfood 0 warnings（snapshot `8c804812408296c8`）；cafe 8 warnings（W268 ×6、W264 ×2，snapshot `48cc2306eca0cb0d`）；Orca archive 38 warnings（W201 ×10、W250 ×12、W264 ×16，snapshot `bda916ce01be1c57`）。
- **独立整分支复审**：无 Critical。Important（重复 v2 end marker 仍被当作有效归档，导致 W202 漏报且 `--fix-hashes` 可改后续文本）已修：`archivePayloadRange` 要求恰好一个可见 end marker；重复时整个 H3 子树保留 W202 并禁止修复，新增 round24 回归。Minor（只有注释/空的重复 canonical criteria 块也会拒绝 close）已修：close 只对多个**非空** canonical 块报歧义，新增 round25 回归。最终全量 800 pass。
- **尚待后续评估**：#27 的裸 8 位十六进制与 thread ID 歧义（维持真实短 commit 的默认检查）；#115 W202 格式化带来的总体积变化提示；#120 闭表中可逆保存字面分号的编码；#127 全文 `find` 命令。#125 批量 JSON 的所有标签重复 occurrence / closed `labelBlocks` parity 尚未完整覆盖。prune 目前只支持 v2 归档；legacy 归档仍需手工处理。外部 dogfooding ledger 状态继续留给测试者。

## 第二十二轮（2026-11-27）

本轮按用户选定的范围处理 W201、写入诊断和附录。设计和计划保存在 `docs/superpowers/specs/2026-11-27-w201-exit-and-write-diagnostics-design.md` 与 `docs/superpowers/plans/2026-11-27-w201-exit-and-write-diagnostics.md`。

- **#106/#118/#119/#115**：`issuemd limits FILE --body-bytes N --body-lines N` 把阈值写在首个 H2 之前，`--clear` 恢复默认 20,480 UTF-8 字节或 300 行，可预演并使用 `--if-unchanged`。W267 报无效或重复标记。混有其他文本的标记拒绝写入，避免丢原文。`check --json` 给出 `limits` 与 `size`。W201 报实测及超限维度，覆盖归档 payload，排除归档后的手写附录正文。`body` 首次超限时提示，`close --keep-body` 每次归档超限时提示，预演也显示。整理长正文可留摘要和判据，将大段证据转到链接文件。自动拆分或移动证据尚未实现。
- **#105/#111/#122**：写入失败保留 errno，区分权限拒绝、只读挂载和路径消失。显式 `close --criteria` 提示 W205，沿用既有竖线输入规则。写成功在 stderr 给出 `wrote … (snapshot S)`，预演和无操作无写入回执。可用写后 snapshot 串联后续条件写入。
- **#114/#116/#126**：close 文案说明三种收尾方式的正文去向。重复附录各报 W266，`--strict` 失败，涉及归档的 close 和从已关闭表 reopen 会退出 2。按号只读、校验和 rename 仍扫描全部附录。`close --keep-body` 可创建缺失的附录，`reopen` 只回收带 `appendix:auto` 标记且已无其他内容的节。既有空附录、手写文字和 HTML 注释均保留。
- **独立复审**：复现并修正了 `limits` 误识别部分 HTML 原文和多行注释、`adopt` 迁移时丢失 H1 上方阈值、报告写入失败时漏掉已落盘的回执等问题，均有回归测试。
- **复测**：全量 765 pass，指定 round19–22 与 adopt 共 175 pass。`npm run build` 成功，`dist/bin/issuemd.js` 为 755，版本 0.1.0。另用 BOM + CRLF + 无尾换行台账验证 limits 的预演 diff 可直接应用，写后快照可串联清除操作，清除后字节与原样本相同。三份外部台账前后 SHA-256 一致。dogfood 0/0，snapshot `8c804812408296c8`。cafe 0/2（W264 ×2）。Orca archive 0/33（W201 ×10、W250 ×12、W264 ×11），snapshot `e114ff5dac30dc2a`。cafe 和 Orca 的 strict exit 3，dogfood strict exit 0。
- **Q1（已决定）**：归档 prune 留下一轮，先明确预演、显式删除范围和证据保留规则。
- **Q2（待讨论）**：#124 整行都是粗体的句子仍可能被认成标签，最小样本能使后续判据在 close 时丢失。建议下一轮先补保守的关闭守卫，再决定标签文法。#104 写入时的近似标签提示、#117 判据合并、#120/#123 结构化判据、#27/#113 的 W202 诊断和 #127 `find` 也待处理。

## 第二十一轮（2026-11-27）

输入：dogfooding 台账当前更新至 #127。按当前代码逐项复核，不写外部台账，也不改测试者维护的状态。第二十一轮开 `fix/dogfooding-p1-integrity` 分支，按 TDD 先复现后修复。

- **#103 / #124 判据边界**：行首粗体散文不再自动成为标签；正式判据已有列表后，空行后的普通段落结束判据块，但按列表 marker 的内容列缩进的续行仍属于列表项，fence 内列表样式文字不会更新续行状态。`body --append` 若无显式标签且落在最后的 `**验收判据**` 块后，会加到 `**复测记录**` 下；空判据骨架的 W261 不会因此消失。
- **#104 / #117 防止判据丢失**：`sync --criteria-labels` 仅自动改一个非空且无正式判据时的安全近似标签（`判据`、`验收判据…`、`追加判据…`、`修复判据…`、`…的判据`）；`关闭时判据` 等历史标签不会被改写。正式判据之后另有安全判据别名时报告 W264，普通复核文字只提到「判据」不触发；close 会拒绝移除未计入的块，除非显式提供已审阅的完整 `--criteria`、保留正文或先合并标签。正式判据之前的描述性块仍允许存在（见 round15 回归）。
- **#112 / #110 写入安全**：空文件或空白内容替换正文是 `(no changes)`；对已关闭项执行 `close FILE ID --criteria TEXT` 只更新判据格，表格紧凑行中以反斜杠结尾的值也可正确读回。
- **#121 编号历史**：`new` 原子更新前言 `<!-- issuemd:high-water: N -->`；取号以表格编号和持久化高水位最大者为准。W265 提示标记异常或高水位高于现存表格编号。首次写入标记前已删除的历史无法回溯；手工删除标记本身也不可能由当前文件发现。
- **#127 / #108 / #125 只读视图**：唯一 keep-body 归档可通过 `show`、`show --body-only`、closed `list --json --with-body` 读取。v2 严格要求版本标记与固定 start/end；legacy 保留标题后全部 payload、provenance note、字面 end marker 和 EOF 换行状态，不猜 note 边界；H1 标题或前言中的 H3 示例不会被当作归档，重复归档不选赢家。open JSON 新增 `body.content`（可回灌）、`labelBlocks` / `paragraphLines` 保留 Markdown 行；旧的扁平字段兼容保留。CLI 对 `--body-only` 逐字写出，不再强制补换行。
- **#107 / #109 CLI**：`issuemd --version` 显示安装包版本；未知命令带 `--help` 仍 exit 2。
- **验证与审查**：合入 main 后 `npm run typecheck && npm test` 为 724 项、0 fail；`npm run build` 成功，`dist/bin/issuemd.js` 权限 755；`bun test src/round19.test.ts src/round20.test.ts src/adopt.test.ts` 为 100 pass；`bun test src/round20.test.ts src/adopt.test.ts` 为 75 pass。独立复审最终批准，无未解决的 Critical/High blocker。dogfood 当前 0/0、snapshot `8c804812408296c8`；orca archive 0 errors。外部文件始终只读。
- **尚未处理、供下一轮按优先级评估**：#105 errno 诊断；#106/#118/#119 W201 出口、可配置阈值与归档体积治理；#111 W205 的 `--criteria` 输入提示（无法表示奇数反斜杠紧邻管道符仍是格式限制）；#113 W202 修复动词（自动加反引号会把证据格式化掉，需谨慎）；#114 archive prune；#115 W202 格式化规避；#116 reopen 后空 `## 附录`（不能猜它是否由 close 创建，需有来源标记）；#120 criteria 数组/分段 API；#122 成功写入回执；#123 判据列表重复编号检测；#126 与当前“多个附录作为一个归档区”契约冲突，暂维持允许，`read FILE 附录` 的重名歧义可另作设计；#127 的全文 `find` 动词仍未实现，当前只补齐按 id 读取归档。

## 第二十轮（2026-11-27）

输入：dogfooding 台账更新后的完整只读复核。台账仍到 #101；逐项对照当前代码、spec、手册和历史复测，发现 #23 的补充复测尚未落到实现：重复 `## 附录` 时，check 与 rename 只管理第一节，reopen 的归档识别又与共享解析规则不同；close 的重复归档防护则误扫整个文件。

- **#23 追加缺口**：多个 `## 附录` 继续允许存在，并作为同一个逻辑归档区处理。check 遍历全部附录，W250/W251/W252/W253 不遗漏后续节；rename 同步所有附录里的同号归档；reopen 只认附录内、共享 `ARCHIVE_HEADING` 规则识别出的唯一归档，出现多个时 exit 3、列出原始行号且不写入。标题只接受 Markdown scanner 认可的 ASCII 空格/制表符；合法 ATX 结尾 `#` 同样识别，NBSP 不会被误认为分隔符。
- **close 防护**：`close --keep-body` 在原始快照上检查所有附录的归档，忽略附录外的相似示例；拒绝时引用原文件行号。写入仍放在第一个附录。
- **归档格式与回归覆盖**：新 `close --keep-body` / `adopt` 归档带 `KEPT_BODY_VERSION`（`kept-body:v2`），并用 `KEPT_BODY_START`、`KEPT_BODY_END` 精确框住正文 payload；只有 version 标记存在时才按新格式解析，legacy archive 不会因正文里的字面 start/end 标记被误截断。新归档不把 provenance note 混进 payload，正文不能在 fence 外包含任一保留标记。legacy archive 保留 H3 到 end marker/H3 边界之间的全部内容，包括正文里的字面标记和旧 provenance note。round20 覆盖多附录 check/rename/reopen、tab/ATX/NBSP/U+2028 archive headings、U+2028 body title + H4 adoption、fence info separator 与 list-nested fence marker、close/adopt 对 unclosed body/appendix fence 和 marker collision 的拒绝、legacy marker/note 字面行与 H3 EOF、final/newline EOF、正文节后 H1 定位；adopt 的 no-op/open/closed body marker protection 也有用例。无 final newline 文件的多余空白按 `terminate` 既有契约规范为一个分隔空行。
- **旧 P1 复核**：#18 的 exit 4、写锁、snapshot 与 `--if-unchanged` 已覆盖可重试冲突及复核后写入；额外写命令 JSON 仍无必要。#22 现行 spec 与实现一致：裸 `close` 自动提升非空判据，缺判据须显式选择，`--keep-body` 保留正文；已关闭空判据 warning 会把大量合法历史行变成 strict 噪声，不加。#46 的主要丢失/复制风险由 adopt 的内容与编号守恒门禁拦截；通用重复散文 warning 噪声高，独立 `adopt --verify` 暂不做。上述三项经当前代码与问题现场重新评估，维持实现。
- `round17.test.ts` 的大台账性能门槛改为测 CPU 时间；本轮 12,800 条实测 CPU 259 ms。无 final newline 文件的多余空白按 `terminate` 既有规则规范成一个分隔空行。
- `npm run typecheck && npm test` 通过，690 项；dogfooding 台账只读检查 0 errors、6 条 W261、0 条 W262，快照未变。外部台账未修改，issue 状态留给测试者维护。
- 后续仍由测试者复测 #97–#100；用户手动 push，发布时机自定，建议版本仍为 `0.2.0`。

## 第十九轮（2026-11-26）

输入为测试者新增 #97–#100 与复测记录 #101。在上一轮构建上重现了新建撞号、注释结束符释放编号、缺少追加和纯正文选项，以及 `rename` 静默覆盖旧标题。外部台账只读使用。

- **#98 / #91 残项**。`new` 落盘前用候选台账复核所选编号。正文引用表保留该编号时，默认取号和显式 `--id` 均返回 exit 2，stderr 点名候选行号与编号范围。预览和真实写入均遵守此规则。已登记的 issue 可以出现在引用表中，因此 `check` 仍接受已有 issue 与引用表重叠的文件。
- **#100**。围栏、管道行、同一行的配对反引号里使用字面分隔符不影响占号。多行注释以 `-->` 开头的可见文本行收尾。H1/H2、受管理的 issue 标题和归档起止限制注释范围，结构标题中的原始分隔符不会开启注释。范围内正确闭合的注释仍隐藏示例表。未闭合的注释保留引用编号并报 W262。真实 dogfood 台账上的 W262 已消失。
- **#97**。`body FILE ID --append --body-file PATH|-` 在原文末尾追加，沿用原子写、校验与快照机制。`show FILE ID --body-only` 只输出本号正文内容。长正文、LF、BOM/CRLF、无尾换行和分隔空行的往返已有用例。按标签编辑留待出现具体需求时再讨论。
- **#99 / #86 的改名对照**。改名成功或预览时在 stderr 逐处报告表格摘要、正文标题和归档标题的旧值与新值。被拒绝的写入无成功报告，原有 stdout 约定保留。
- **#101**。#89 的稀疏展开性能回归由 `src/round17.test.ts` 覆盖，本轮完整测试中 12,800 项约 114 ms。#90 的同摘要场景由 `src/round18.test.ts` 覆盖。本轮在 `src/round19.test.ts` 补上缺正文和不同正文标题两种场景，断言拆分前后 E102 或 E106 保持。
- **#22 的裁定建议维持现状**。实测裸 `close` 会自动提升已有判据。缺判据时拒绝裸 `close`，显式 `--no-criteria` 仍可成功，关闭归档中的判据作为历史快照。以 `docs/spec.md` §7.2 为准。

验证通过 646 项。模板和 canonical fixture 为 0/0，两份旧格式 fixture 保留 1 和 13 个既有错误。真实台账检查与 `adopt --dry-run` 的结果见开头。本地 tarball 已验证 manifest、755 执行位、离线安装、正文追加与回灌、库入口和严格校验。用户择时发布，建议下次发布 `0.2.0`。

## 第十八轮（2026-11-26）

输入：外部 dogfooding 台账更新至 #96。只读分析确认 #86–#96 的现存行为；#81/#82 仍已修，#84 的可见表格占号规则会被未闭合 HTML 注释绕过。台账由测试者维护，本轮没有写入它。

- **编号与注释（#91/#93）**：非围栏、非管道表格行的 HTML 注释由共享 parser 扫描；表格单元格/issue 标题里的 raw 注释分隔符不再打开编号过滤。未闭合注释报 W262；其范围内的正文/附录 issue 形表仍进 `citedRows`、保留编号，跨 H2 也不释放。`new` / `rename` 拒绝 raw `<!--` 与 `-->` 标题，避免它们影响生成的 Markdown heading。
- **写入守恒（#86/#90/#96）**：`close` 若会让任何既有 error 消失就拒绝，唯一例外是该编号自己的 E102；`sync --titles` 摘要不一致时必须选择保留哪边，body 优先另需 `--move-progress` 或 `--drop-progress`，dry-run/写入都在 stderr 报告更新；`split` 若新增 W212 则成功并用短提示列出编号、建议 `rename`，不把大范围诊断全部倾倒到 stderr。
- **重开语义（#87）**：无归档时只有 `已修` 的表格判据回填到 `**验收判据**`，其他关闭状态写为 `**关闭理由**`；空判据可以重开，但 stderr 提醒补判据且 W261 保留。存在 keep-body 归档时原正文判据优先，冲突的表格值另存为 `**关闭时判据**`。导入的 commit hash 会保留其字符，并在必要时用行内代码保护；W202 不再警告行内代码 hash，`--verify-commits` 仍会验证。
- **读视图（#88/#94/#95）**：`list` / `counts` / `show --json` 固定带 `diagnostics.errors` 与 `diagnostics.warnings` 数组；`check` / `counts --json` 也暴露与 `list` 同口径的可选 `citedRows`。跨表 priority 给切表提示；过滤已出现的未声明状态会提示 W220；check/counts 文本汇总列出所有开放表状态。
- **Git 验证（#89 后半）**：非 Git worktree 的 `check --verify-commits` 报 W263 并跳过；普通模式可成功，`--strict` 失败。Git worktree 内的缺失 commit 仍报 W240。
- 独立复审提出两项遗漏：归档正文普通文字含判据子串时仍要保留表格判据；同步被门禁拒绝时不应打印成功更新行。两项都补了失败用例并修复；复审未留重要或低优先级未解决项。

验证：`npm run typecheck && npm test` 通过，621 项；`npm run build` 在合入本地 main 后成功，`dist/bin/issuemd.js` 权限 755。canonical/TEMPLATE 0 error / 0 warning；cafe-shaped 1 error、orca-shaped 13 errors（既有旧格式 fixture）。当前只读真实台账结果：dogfood 0/6（W261 5 + W262 1），cafe 0/6，orca archive 0/39；三份 `adopt --dry-run` 均 `(no changes)`。旧 handoff 的 warning 数已过期，见上方说明。外部台账未被修改。

推送、发版和测试者在 dogfooding 台账中的状态更新均留给用户/测试者；npm 发布仍建议由用户择时从 0.1.0 升至 0.2.0。

## 第十七轮（2026-11-26）

输入为外部台账新增 #81–#84。#84 按用户确认的推荐方向处理：`正文`/`附录` 仍自由格式，满足引用表规则的可见行只进入 `cited`，不报 W225、不进入 issue 行解析。外部台账状态由测试者维护，我们不写。

- #81：修复 `rename FILE ID 当前摘要` 的早退回归。若表格摘要已正确、正文 H3 或同号归档标题漂移，候选写入仍会修复副本；只有候选字节确实一致时才输出 `(no changes)`。同摘要仍跳过重复摘要检查；已经一致的转义标题不重写。
- #84：`正文`/`附录` 的可见、非注释、带宽度匹配分隔行的 issue 形表，其编号通过 `citedRows` 暴露；`show` miss 会说明引用位置，`new --id` 拒绝重用、默认取号跳过。内联 HTML 注释和 `怎么用`/`状态口径` 受控小节不占号。代价：正文或附录中用于举例的、符合 issue 表形状的可见行也会占号。
- #82：`list --json --with-body` 构建一次查找索引，只覆盖当前视图请求的编号；区间内部号用压缩区间查找，回退正文按行缓存，显式同号行索引阻止错误借正文。保留单次解析、exact 优先、逗号行/区间兄弟号回退及原始行优先级。

用例在 `src/round17.test.ts`（16 条）。初始基准暴露：12,800 单号行约 5.39 秒，稀疏展开范围约 1.9 秒；优化后基准：12,800 单号 219 ms，6,400 单号 87 ms，6,400 对号首/次号挂正文 48/55 ms，12,800 对号首/次号挂正文 107/140 ms，12,800 稀疏展开范围 99 ms。范围索引只覆盖当前视图请求的编号，保持原始行优先级，不展开大区间。

独立复审发现 5 个重要问题，均已补失败用例并修复：紧凑范围 map 膨胀与重叠优先级、稀疏展开重复回退扫描、内联注释/错宽分隔行的误占号、rename 改写附录外的示例标题、转义归档标题的 W251 误报。低优先级遗留：完全 no-op 的 pipe 标题 rename 仍可能追加 W205 提示。

`npm run typecheck && npm test` 通过，580 项。当前构建的真实台账验证：dogfood 0 error / 8 warning，cafe 0/89，orca 0/165；三份 `adopt --dry-run` 均 `(no changes)`。canonical fixture 0/0；cafe-shaped / orca-shaped 的既有 E120/E121 输出仍符合其旧格式用途。推送、发布时机留给用户。

## 第十五轮（2026-11-26）

输入为测试台账 #75–#80。#80 记录的是对第十三轮的复测。W261 按用户确认继续参与 `--strict`。发版暂缓。

- #75：复现制表符缩进导致判据消失。正文标签和判据使用同一套围栏规则：独立缩进代码不打开围栏，列表内按列表内容列判断。W206 也跳过列表围栏里的标签。覆盖 1–4 空格、制表符和列表中内容比围栏缩进少的情况。文档标题扫描仍按 0–3 列识别独立围栏。
- #76：`split` 缺 1–3 个正文时逐号提示，更多时显示总数、首尾和省略数。完整编号仍可从 `check --json` 的 E102 取得。
- #77：`list`、`counts`、`show` 各只解析一次，验证报告与同一解析结果共用数据。验证报告中的诊断对象独立复制。用例验证了调用次数和 E106 的输出。
- #78：W261 和 `close` 失败时指出首个含「判据」的近似标签及其行号。判据仍只提升 `**验收判据**` 标签的内容。
- #79：外来表含编号列和 `状态` 列时，使用已知台账状态词的可见行占用编号。`list --json` 的 `citedRows` 给出来源，默认取号跳过它，显式 `new --id` 会拒绝。此规则不产生 W225。外来行视为引用，同一个号可在多张外来表中出现，既有编号也可被引用。回归用例覆盖 `路线图`、`变更记录` 中的下一可用号，以及 HTML 注释里的表。

验证：`npm run typecheck && npm test` 通过，564 项。三份真实台账 `check` 分别为 0 error / 8、80、165 warning，`adopt --dry-run` 均为 `(no changes)`。外部测试台账由测试者更新。

## 第十四轮（2026-11-26）

输入：台账无新条目（仍到 #74；#61–#74 已在第十三轮处理）。按第九轮做法派了三个黑盒 subagent（A 写命令、B 读命令、C check/adopt），只看 CLI 表面、不读 `src/`、在 `/tmp` 造台账；所有发现先在本会话复现再修（A 的 `close` 丢反斜杠用原脚本复现成功）。用例在 `src/round14.test.ts`（23 条），另更新 2 条旧用例到新契约（见下）。

| 来源 | 问题 | 处理 |
|---|---|---|
| A1 | `close` 晋升 fence 判据 `echo a \| b` 后，文件写的是 `\|`，但 `show --json`/`reopen` 读回 `echo a | b`：单元格的转义模型只能表示「字面竖线」，无法表示「奇数个反斜杠紧邻竖线」 | 写入前做往返检查 `unescapeCell(escapeCell(criteria)) !== criteria` → **exit 2 不写**，提示 `--criteria` 或 `--keep-body --no-criteria`；`--criteria` 输入按标题约定先 `unescapeCell`（`\|` = 字面竖线）。不再静默改判据 |
| A2 | `reopen` 对已开放项 exit 2（与无操作契约冲突） | 不带 `--status` 或目标状态与本行相同 → `(no changes)`、exit 0（dry-run 同样并给 `snapshot`）；只有**显式** `--status` 给另一个开放状态才按 `status` 更新单元格，不做重复摘要检查（本行已是开放项，不会新增第二个开放行；复审(17) 7 补：不带 `--status` 不动 `观察`） |
| A4 | 已用 `--allow-duplicate-title` 放行的重复摘要项，`rename` 到自己当前摘要仍 exit 2 | 目标与当前摘要逐字相同 → 跳过重复检查，commit 出 `(no changes)` |
| A5 | `adopt` 无改动时真运行只打报告，`--dry-run` 却先打 `(no changes)` | 真运行也先打一行 `(no changes)` 再打报告，两个模式一致 |
| B1 | 错误全在不可读行（E108/E109/E124）时 `show` 完全不提示；混合时 note 的 N 只数非坏行 | `structureNote` 的 N = `check` 的全部 error 数，且不再整体抑制；`known` 只用于挑「first」（同一行的逐条说明仍在 `unreadableNote` / `diagnostics`） |
| B2 | 区间行 `5–7` 的正文挂在内部号 `6`：`show 5`/`show 7` 说「(无正文块)」，与 `list --with-body`（`bodyFrom: 6`）矛盾 | `viewIssue` 的回退改用与 `withBody` 相同的 `covers`（区间覆盖的 id 也算）；`body.id`/`inherited`/`criteriaFrom` 照旧标明 |
| B3 | `list --closed --json --with-body` 的 closed 项有 `criteria` 却缺 `criteriaSource` | closed 项补 `criteriaSource: "table"`（与 `show --json` 一致） |
| B7 | `show --json --label` 缺/空 label 时把人类文案写进 stdout | `--json` 时 stdout 为空，提示走 stderr（与「查无此号」同规则） |
| C1 | BOM 台账的 `adopt --dry-run` diff 首行不带 BOM，`patch(1)` 无法应用 | `unifiedDiff(…, bom)` 新增参数，首行两侧带 `\uFEFF`；commit 与 adopt 两个调用点传入 `loaded.doc.bom` |
| C2 | `## 已关闭（1894）`/`（3）` 只报 E120，不报 E121（标题计数检查在 E120 门禁内） | 计数检查移出 E120 门禁、总是运行；`（2025）` 仍只报 E120 |
| C3 | 仅正文标题带计数时 adopt 报告只写「去掉标题里的（N）计数：1 处」，不点名 issue 与新旧值 | 逐处点名加 `#N`（`### Issue N:` 标题）与新旧标题 |
| C4 | `check --json` 的 E124 缺 `id` | E124 诊断带该行首号 `id`（区间写成 `7–9`） |
| C5 | 只含一条 HTML 注释的验收块通过 `--strict`，`close --criteria-from-body` 也接受 | `extractCriteria` 把「整块只有一条 HTML 注释」视为空（W261、close、`show --json` 同口径） |

**判为「不是缺陷」的 4 项**（按现有契约接受，见「仍然接受的已知项」）：`close` 同传两个判据选项 exit 2（签名互斥）；`list --expand` 保持表格行序（文档只承诺「一个 id 一行」）；snapshot 是原始字节的 SHA-256 前 16 位（跨编码不同，同文件内一致）；`--with-body` 在缺判据/缺正文时省略键（与 `show --json` 同口径）。

验证：`npm run typecheck && npm test` 全绿（本轮末 545）；三份真实台账 check 计数不变——dogfood 0 error / 8 warning（W261 5 + W202 3）、cafe 0/71（W202 66 + W260 2 + W221 1 + W201 1 + W261 1）、`../orca_archived_files/issue-20261023.md` 0/158（W202 132 + W261 16 + W201 4 + W250 4 + W206 2），`adopt --dry-run` 均 `(no changes)`；BOM 台账（含 BOM+CRLF+无尾换行）的 dry-run diff 经 `patch(1)` 应用后与真实写入逐字节相同；A 组原脚本现在 `close exit=2`、判据原样保留；`dist/` 已重新 build。

**更新到新契约的旧用例**：`src/round13.test.ts`「an unreadable row is reported once…」改为「逐行说明一次 + check 计数照常出现」；`src/cli-write.test.ts`「reopen a range/an open id/unknown」改为「已开放项是无操作」。

### 复审(17)（合入后独立复审本轮 diff，7 条发现全部处理）

复审在 `/tmp/review14` 的副本上复现（只读，不改仓库）；每条都先写失败用例（`src/round14.test.ts` 的 `review 14` 组，6 条）。

| # | 发现 | 处理 |
|---|---|---|
| 1 | 高：BOM 随首行移动（首行是「BOM + 空行」，adopt 删掉后 H1 成为新首行）时，diff 把 BOM 加在「只有一侧是首行」的上下文行上，`patch` 失败 | `unifiedDiff` 遇到上下文行「只有一侧是首行」（`oldText !== newText`）时，与换行差异一样拆成 `-`/`+`，BOM 只落在该侧的首行 |
| 2 | 高：注释判定在压平文本上贪婪匹配，`<!-- x --> 正文 <!-- y -->` 被当空块；fence 里的字面注释也被当空 | `blockHasVisibleContent(found.lines)` 按行判断：注释外的可见文字算内容、fence 里的字面内容一律算；跨行注释仍能识别为空 |
| 3 | 中：`rename` 的 no-op 只跳过重复检查，仍走写路径——把 `### Issue 1: a \| b` 重写成 `a | b`（字节变化、stdout 空） | 规范化后的目标摘要与当前摘要相同时**直接返回** `(no changes)`（dry-run 带 snapshot），不再触碰字节 |
| 4 | 中：坏台账里区间行与独立行编号重叠（E103）时，`show 5` 把独立行 #6 的正文/判据当「同行」借出（`list --with-body` 同样） | `mayBorrow`：某个 id 若有**别的行**自己登记，区间/逗号行不借；`viewIssue` 与 `withBody` 同口径 |
| 5 | 低：合法的多行 `--criteria`（`甲\n乙`）触发假的「反斜杠紧邻竖线」诊断 | `--criteria` 输入先按 `escapeCell` 同规则折叠换行，再做往返检查（读回 `甲 乙`） |
| 6 | 低：adopt 的计数改名明细只列前 5 处，而本轮文档写「逐处点名」 | 文档改为「最多列前 5 处，其余以 `…` 省略」，代码不变 |
| 7 | 低：SKILL 的 reopen 行没说「必须显式 `--status`」；adopt 实际转换的 stdout 说明有歧义 | 实现按「只有显式 `--status` 不同才改」修正；SKILL 三处措辞修正（reopen、注释判据、adopt 的 `(no changes)`） |

复审验证：BOM 首行移动（LF/CRLF、有无尾换行）的 dry-run diff 经 `patch` 后与真实写入逐字节相同；6 个 repro 修后全部符合预期（注释+正文保留、fence 注释算内容、`rename` 字节不变、重叠区间不借正文、多行 `--criteria` 读回 `甲 乙`、`reopen` 不带 `--status` 不动 `观察`）。

## 第十三轮（2026-11-25）

输入：台账新增 #59（复测记录）、#61–#74（#68/#74 是复测记录；#72/#73 是第十四轮复测时新立的两条）。用户 2026-11-25 的指示：站在用户角度重看这些条目，不必拘泥旧裁定；四个会改契约的抉择在会话中由用户选定（见「等待用户决策」Q1–Q4）；其余按推荐执行。用例在 `src/round13.test.ts`（按台账编号分组，38 条）。

| 来源 | 问题 | 处理 |
|---|---|---|
| #63 | `check` exit 3 的台账，`list`/`counts`/`show` 仍 exit 0 且 stderr 为空、JSON 无信号 | 三个读命令在 `check` 有 error 时 stderr 写 `note: 'issuemd check' reports N error(s)`（退出码不变）；`--json` 顶层加 `diagnostics.errors`（含 E106 的 expected/actual），无 error 时不出现 |
| #69 | `show 4` 在多号行上把 #3 的正文当自己的打印，exit 0 无提示 | `viewIssue` 仍沿用「首号共用正文」的历史回退，但 `body.id` 写明归属、`body.inherited: true`、`criteriaFrom`；文本模式 stderr 加 note、stdout 加「正文属于 #N」；`check` 的 E102 不变 |
| #61 | 空格标签 + fence 内 `**验收判据**：示例` 被当成判据 | `labelBlock` 收集正文时跳过 fence 内形似标签的行；fence 里的普通内容（`npm test`）仍算判据，与 `close` 文案一致 |
| #65 | 摘要中间多一个空格就绕过 `new` 查重，W212 也看不见 | `summaryKey` 在 NFKC+小写后**删除所有空白**；`new`/`rename`/`reopen` 的硬拒绝与 W212 共用 |
| #66 | `status`/`priority`/`rename` 无事可做时 exit 0 零输出，`--dry-run` 却打 `(no changes)` | `commit()` 与 `sync --titles` 在字节不变时 stdout 打 `(no changes)`、exit 0；有改动时 stdout 仍为空 |
| #57/#56 判据5 | 有 W225 表时 adopt 仍打「已是规范台账（check 0 error），无需转换」 | 早退文案改为「结构合法（check 0 error）；另有 N 张表按 W225 原样保留、不迁移，无需转换」；无 W225 时措辞不变 |
| #72 | adopt 把剥了计数的外来小节仍报成「原样移入附录」；H2 在附录里保持同级 | 报告点名改名（`L…「原名」→「新名」`）；`## 外来小节` 加「以原级别 H2 并入附录」的说明。**不降级**：降成 H3 会让里面的表脱离 W225 视野、编号不再保留（实测会破坏 #56/#57 的编号占用） |
| #73 | adopt 先剥开放项摘要的计数再判冲突，`甲（3）` vs `甲` 被静默合并，两侧计数不同也照合并 | 两侧同计数 → 静默剥；单侧带计数 → 新决定 `summary-count-stripped`（带 id、旧→新）；两侧计数不同 → `open-title-conflict`；不带计数的真实漂移行为不变 |
| #62 | 开放项的空骨架、缺判据都能过 `check --strict` | 新增 **W261**（开放项正文没有非空 `**验收判据**`）；空骨架自然命中；已关闭项不判。`new` 骨架现在立刻可见 |
| #64 | `split` 给每个缺正文的号补骨架，把 E102 洗成 W212 | `split` 不再补骨架：只把行拆开，已有正文原样保留；缺正文的号保留 E102，stderr 点名并提示 `issuemd body`。写入门禁为 split 开一个**只**容忍「原行覆盖的 id 的 E102」的口子（区间行原本只报第一个缺失号，拆开后会逐号报） |
| #70 | `split` 每个号都重新解析整份台账：2 MB/1000 号 5.6 s | 补骨架的循环整个删掉（不再需要新解析）；2 MB/500 号从 2.06 s 降到 0.14 s（同时刻 `check` 0.07 s） |
| #67 | `list --json` 不带正文标签，批量分析要起 61 个进程且快照不一致 | 新选项 `list --json --with-body`：每项加 `labels` 与开放项 `criteria`/`criteriaSource`，来自同一次解析；兄弟号正文附 `bodyFrom`；必须配 `--json`（否则 exit 2） |
| #71 | `list` 的 `id`（`30, 31`）不能回灌给 `show`，报错只说「not an issue id」 | 选「只改报错与文档」：多号形状的 id 报错点名 `30、31` 并指向 `--expand`；SKILL 写明用 `ids[]` 或 `--expand`。`show 30` / `show 7–20` 行为不变 |
| #68/#74 | 复测记录 | 无代码动作；#74 列出的「#56/#57 判据5、#62–#71 仍未修」已在本轮处理 |

验证：`npm run typecheck && npm test` 全绿（本轮末 516，新增 47 条：38 条本轮功能 + 9 条复审(16)）；三份真实台账 `check` 仍 0 error（dogfood 8 warnings：W202 3 + W261 5；cafe 71：W202 66 + W260 2 + W221 1 + W201 1 + W261 1；orca 184：W202 154 + W261 20 + W201 4 + W250 4 + W206 2）；`../cafe_dogfooding` 的 4 个历史版本真实 adopt 输出**逐字节相同**，报告差异只有新加的「以原级别 H2 并入附录」；2 MB/500 号 split 0.14 s vs check 0.07 s；`list --json --with-body` 在 500 条 236 KB 台账上 0.14 s（不带它 0.08 s），72 条真实台账一次调用取回全部 labels（0 条缺失，单一 snapshot）；acceptance 命令（fixtures/TEMPLATE 0/0、`issueCount 17`、`close --help` 不含 `--json`、`list --title` exit 2、bin 755、`npm pack --dry-run` 含 TEMPLATE/SKILL/dist 且不含 scripts/.dist-test）全部通过。

### 复审(16)（合入后独立复审本轮 diff，11 条 finding 全部处理）

复审在临时副本上复现；下面每条都有新用例（`src/round13.test.ts` 的 `review 13` 组）或文档修正。

| # | 发现 | 处理 |
|---|---|---|
| 1 | 计数只在正文标题上时，adopt 仍报「去掉开放项摘要里的计数」并出假 `summary-count-stripped`（`表: 甲 文: 甲`） | 该分支只在**摘要**一侧有计数时进入；标题侧的计数由 `stripCounts` 自己报告。R1 现在只有「去掉标题里的（N）计数」 |
| 2 | `甲（3）` vs `甲(3)` / `甲（３）` / `甲 （3）` 被当成「计数不同」报冲突 | 计数比较改为 NFKC + 去空白后的**值**比较；同值静默，只有真不同（`（3）` vs `（4）`）才冲突 |
| 3 | 报告里被改名的标题行号是中间坐标，不是输出文件行 | changes 与 foreign-section 消息统一标成 `源 L…`（与决策的 `源 L` 回退同一约定）；决策自身的 `L` 仍是输出坐标 |
| 4 | `labelBlock` 丢弃 fence 内**所有**以粗体开头的行（Gherkin `**Given**` 被判据吞掉） | 只跳过 `labelName` **等于当前标签**的行；其他 fence 内容照旧是判据，新增 Gherkin 用例 |
| 5 | 列表项里缩进 4+ 的 fence 不被识别，示例标签行仍进判据 | `fencedLines(lines, maxIndent)` 新增参数，默认 3；`labelBlock` 的块内与 `labelsIn` 用 `Infinity`，缩进的 fence 也按示例处理。`scan` 的标题扫描保持 0–3，见已知项 |
| 6 | `list --json --with-body` 对 2000 条超线性（9.3 s）：每个标签都对整份 `lines` 重算 `fencedLines` | `withBody` / `viewIssue` 改为按正文块切片后调用 `labelsIn`/`labelBlock`/`extractCriteria`；500 条 0.14 s，线性 |
| 7 | 区间行（`5–7`）的正文挂在内部号（`6`）时 `--with-body` 取不到 | 回退改为「任一行内 span 覆盖该正文 id」，附 `bodyFrom: "6"` |
| 8 | 不可读行同时触发新 note 与 `unreadableNote`，同一行报两遍 | `structureNote` 接收已知不可读行号并过滤；全被覆盖时不出 note（JSON 的 `diagnostics` 仍是全量） |
| 9 | `show` 查无此号时（在坏台账上）不提示 check error | miss 分支也拼 `structureNote`（stderr） |
| 10 | `badIdText` 断言「这一行存在」，且对写命令给了 `--expand` 这种不解决问题的建议 | 改为「looks like one row holding N ids」；写命令提示 `issuemd split FILE <第一个号>`，`show` 提示 `--expand` |
| 11 | SKILL 说区间格子（`7–20`）回灌会 exit 2，实际 `show "7–20"` exit 0 | SKILL 改为「comma 格子不行；纯区间格子 `show` 接受并渲染整行」 |

## 第十二轮（2026-11-25）

输入：台账无新条目（仍到 #58）；用户对第十一轮报审回复「按你的建议走」。做了 Q3、Q4，之后派黑盒 subagent（probe12）与两次独立复审（复审(14) 看 Q3/Q4，复审(15) 看黑盒修复）。用例在 `src/dogfood.test.ts` 末尾的 `round 12 …` 组。

| 来源 | 问题 | 处理 |
|---|---|---|
| Q3 | 标题里的年份 `（2025）` 被当成计数：E121、`new --title "版本（2026）"` 被拒、adopt 剥掉 | `ledger.ts` 的 `countSuffix` 是唯一规则（4 位 19xx/20xx 不算），E121（ledger-check）、`titleProblem`（cli）、`stripCounts`（adopt）共用 |
| Q4 | `list --json` 不暴露 W225 占用的编号 | 顶层 `citedRows: [{line, reason, ids}]`（没有时省略；开放与 `--closed` 都带） |
| 复审(14) 1 | `## 旧记录（3） ##`：check 去掉 ATX 结尾 `#` 后判 E121，adopt 对整行判、不剥 → adopt 自拒（旧问题） | `stripCounts` 先分出结尾 `#` |
| 复审(14) 4 | 全角数字 `（２）` 不算计数，而摘要查重用 NFKC（旧问题） | `[0-9０-９]`，年份判定前 NFKC |
| 黑盒 D1 | `甲（2）（3）` adopt 只剥一层 → 自拒 | `stripCountSuffixes` 反复剥到没有 |
| 黑盒 D2 | 标题只有 `（3）` 时 adopt 剥成空标题（`new`/`rename` 禁止空标题） | 只有括号数字的标题不算计数；`Issue N:` 标题只看冒号后；`reopen` 遇空摘要 exit 2 提示 rename |
| 黑盒 M1 | 表与标题都带 `（3）`：adopt 只剥标题，报假的 `open-title-conflict` | 开放行摘要同规则去计数（`changes` 里计数） |
| 黑盒 D3 | 正文标题 `c \| d` 对单元格 `c \| d`（都渲染成 `c | d`）报 E106；adopt 报冲突后自拒 | E106 与 adopt 的冲突比较先 `unescapeCell(title)`；复审(15) 2：`sync --titles` 同口径 |
| 黑盒 D4 | 外来小节里的 `####` 被降级成粗体，报告却写「原样移入附录」 | 只在正文块里降级：从 `Issue` 标题（H1–H3）到下一个同级或更高级标题。旧 cafe 形状（`## Issue N:` + `### 期望` + `####`）仍降级——先错修成「下一个 H1–H3 即结束」，用 cafe 历史版本对比发现后改正 |
| 黑盒 M2 | 守恒拒绝时 `source L36:` 后引的是转换后的 `**小节**` | 引原文 |
| 黑盒 Q3 | `--if-unchanged` 拒绝大写十六进制 | 先转小写 |
| 复审(15) 1 | D4 的修法只认行首无缩进的 `### Issue`：缩进 1–3 空格的正文里的 H4 不再降级 → adopt 自拒（回归）；缩进或 `##\t` 的计数标题本来就不剥（旧问题） | 降级、剥计数都按 CommonMark 认 0–3 空格缩进与制表符；缩进的 `####` 也降级 |
| 黑盒其余 | sync 拒绝写计数 exit 3（rename/new 是 2）；W225 表里超安全整数的编号不进 `citedRows`、不报 E109；附录里 kept-row 的行首 `|` 被转义；`⑵` 不算计数 | 未改，记入已知项 |

验证：`npm run typecheck && npm test` 全绿（本轮末 469）；4 个 fixture、TEMPLATE、三份真实台账（只读副本：cafe 0/60→98、dogfood 0/3→59、orca 0/139→480）、4 个 cafe 历史版本（`../cafe_dogfooding` 的 git 旧版）在本轮前后 build 下 adopt 输出与退出码逐字节相同；黑盒确认本轮写命令与 adopt 的 dry-run diff 在 CRLF / 无尾换行变体下仍能被 `patch` 应用。

## 第十一轮（2026-11-25）

输入：台账新条目 #56（P1）、#57（P1）、#58（复测记录，第九轮 main 上测的）。先用当前 main 重跑 #56 的矩阵（`待处理`/`变更记录` × 7 种表形状）：第十轮已修好台账表小节下的宽度 2 表（#57 的主要现象），剩下「数据行写在分隔行之上」「非台账小节只认 `摘要/标题` 表头」「adopt 早退不说明保留了哪些表」三处。用户裁定 D1 按推荐（W225 编号占用、宽度 2 表也报 W225、三列以上无摘要列的表不报），D2 按推荐（#27 字母开头 8 位短 id 仍报 W202，不改）。之后派一个独立复审（复审(12)）与一个黑盒 subagent，再对后两个提交派了复审(13)。用例在 `src/dogfood.test.ts` 末尾的 `#56/#57`、`review12:`、`probe11:` 组。

| 来源 | 问题 | 处理 |
|---|---|---|
| #56/#57 | 「什么是表头」check 与 adopt 各一套；`\| 7 \| 未决 \| 甲 \|` + 分隔行在 `待处理` 下 check 不报、adopt 早退 | `ledger.ts` 的 `tableHeader` 是唯一表头规则（check 的 `strayRows` 与 adopt 的 `pipeBlocks` 都用）；规则见架构要点 |
| #56 D1 | 非台账小节只有 `摘要/标题` 表头报 W225，`# \| 说明`、`编号 \| 说明`、`# \| 判据` 不报；W225 编号不占用 | W225 覆盖「id 列 + 摘要/标题」或「只有两列」或表头位置是 issue 行（须有真实分隔行）；编号进 `parseLedger().cited`：取号逐个跳过、`new --id` exit 2、`show` 提示 |
| #57 | adopt 早退只说「已是规范台账」 | `cmdAdopt` 对输出跑 check，每个 W225 写一条 `cited-table`（早退与真正转换都有） |
| #56 | 无表头三列 `\| 7 \| 未决 \| 甲 \|` 被读成 `# \| 摘要 \| 判据`（摘要 = 未决） | adopt 逐行：第二格恰好是状态词的行按 `# \| 状态 \| 摘要`（复审(12) 后要求精确状态词，黑盒后改为逐行） |
| #58 §5 | SKILL「a fenced example does not count」与实现不一致 | 改为：标签下的 fence 内容算判据；fence 里的 `**验收判据**` 行不开启新块 |
| 自查 | `tests/bin.test.ts`「parallel writers」单跑约 1/4 失败：读入时恰被别的写者替换，io 抛「E130 changed while being read」，CLI 报 exit 2 | `openFailure`：这类 E130 → exit 4（可重试）。加压 4×240 次只出现 0/4。io.ts 未改 |
| 复审(12) 1 | `\| 2026 \| 开放 \| 关闭 \|` 统计表在 `总览` 下报 E124、取号跳到 2027（adopt 原本就误读） | 真实分隔行上的首行默认是表头，只有明显的 issue 行才是数据；adopt 自己补的分隔行（`fixSeparators`）走旧规则（`synthetic`） |
| 复审(12) 2 | 错误码表 `\| 编号 \| 说明 \|`（404/500）把默认取号推到 501 | 取号从 max+1 起逐个跳过被引用编号 |
| 复审(12) 3 | 没有分隔行的管道行也报 W225 | W225 要求真实分隔行 |
| 复审(12) 4 | 单行 `\| 7 \| 观察（等上游） \| … \|` 被状态猜测改写 | 精确状态词（`isStatusWord`，只去 `**`） |
| 黑盒 3 | 复审(12) 的修法让 `待处理` 下 `\| 7 \| 甲 \| 乙 \|`+分隔行+`\| 8 \| 丙 \| 丁 \|` 全静默（回归） | issue 行判定加「下面每行都是 id + 文字」；纯数字行（统计表）仍是表头 |
| 黑盒 4 | `\| 7 \| 已修 \| 甲 \|` + `\| 8 \| 乙 \| 丙 \|`：整表按 orca 形状读，已修项变开放、摘要「已修」 | 逐行状态猜测（`Block.rowStatus`） |
| 黑盒 1/2 | `## 索引（旧）`、`## 已关闭（2025）`、第二个 `## 索引` 下的表完全不可见，`new --id 7` 造出同号；adopt 合并时旧摘要只进报告 | `strayRows` 只跳过台账真正读的那一节（第一个、标题精确相等）；其余照常 E124、编号占用 |
| 黑盒 6 | `list --expand` 遇 `3–900000000` 内存耗尽崩溃（exit 134） | `expandIssues` 先算区间大小再展开，超 10 万 exit 2 |
| 黑盒 7 | 无尾换行文件的 dry-run diff 不能喂给 `patch`（TEMPLATE 本身无尾换行） | `unifiedDiff(…, finalNewline)` 输出 `\ No newline at end of file`；只在一侧是末行的上下文行拆成 -/+ |
| 黑盒 | H3 分组报告说「记为未分类」，实际记为未决 | 文案改为「开放表里记为未决、已关闭表里记为未分类」 |
| 黑盒 5 | `7a` 占用时 `new --id 7` 可写、默认取号到 8 | **不是缺陷**：`7` ≠ `7a`（踩过的决定 4），默认取号按数字最大值，与规范行一致 |
| 复审(13) 1 | 黑盒 3 的修法要求「下面每行都是 id 行」，多一行占位 `\| 9 \|  \|  \|` 或 `\| 说明 \| 无 \| 无 \|` 就让整张表静默（回归） | 改为「下面至少有一行是 id 行」 |
| 复审(13) 2 | W225 表引用 `1–900000000` 时 `new` 逐个跳号卡死（回归） | 命中被引用区间时一次跳到区间末尾 + 1 |
| 复审(13) 3/4 | 关闭位于文件末尾、无尾换行的正文时 diff 里新增行与标记在删除行之前，`patch` 报 malformed；CRLF 台账的 diff 全部不能应用（旧问题） | 同一处改动先删后增；CRLF 内容行保留 `\r`。16 种文件变体（LF/BOM/CRLF × 有无尾换行 × 有无附录）× 8 个写命令全部 `patch` 后与真实写入逐字节相同 |
| 复审(13) 5 | 无分隔行的 `\| 负责人2 \| … \|` 上接 `\| 7 \| … \|`：check 报 E124，adopt 却把首行当表头、7 进附录（旧问题，编号丢失） | 无分隔行的块按 adopt 补分隔行后的读法判表头，两边一致（都当表头、不是 issue 表） |
| 复审(13) 6 | 被迁移的表里没有编号的行（`\| 备注 \| a \| b \|`）被当成表头静默丢掉（旧问题，守恒守卫没拦住） | `Block.header` 只让真正的表头行算 layout；这类行按原文进附录并写 `kept-row`（引用原行） |
| 复审(13) 7 | `## 总览` 下的错误码表、`## 状态总览` 下的 `\| 1 \| 开放 \| 3 \|` 统计表报 E124（旧问题：`isTableSection` 正则宽） | 未改，记入已知项与 Q2 |
| #58 其余 | #54 闭环（第十轮已修）、#18/#22/#46/#48 裁定不做、#27 残留 | 无代码改动；台账标注留给测试者 |

验证：`npm run typecheck && npm test` 全绿（本轮末 450）；三份真实台账（只读副本）check 计数、下一个编号均不变（orca 0/139→480、cafe 0/58→96、dogfood 0/3→59），无 W225、无 cited-table；4 个 fixture 与 5 个历史版本台账（orca/cafe 的 git 旧版，复审(12) 取出）在新旧 build 下 adopt 输出逐字节相同、二次 adopt 不变；dry-run diff 的 `patch` 矩阵见复审(13) 行；并发加压见上表。仍会拒绝的 adopt（无尾换行矩阵外的 4 例：无表头又无分隔行的 `负责人2` 块、开放大区间无正文、带括注的 `## 正文（旧）`）都是旧行为。

## 第十轮（2026-11-25）

输入：台账新条目 #54（P1）、#55（复测记录）；第九轮复审列出的 4 个 adopt 缺口；之后派了黑盒 subagent（多步骤 agent 工作流）与两次独立复审（复审(10) 看前两个提交，复审(11) 看写锁与黑盒修复）。所有发现都先复现、先写失败用例（`src/dogfood.test.ts` 末尾的 `review9:`/`review10`/`probe10`/`review11` 组，`tests/bin.test.ts` 的并发与锁用例）。

用户裁定：**#54 选 B**——非台账表小节（`复核记录`/`变更记录`…）里形如 issue 表的表报 **W225** warning、原样保留，不再报 E124；这改动了第八轮「规范表以外一律 E124」的裁定。

| 来源 | 问题 | 处理 |
|---|---|---|
| #54 | `## 变更记录` 下 `\| # \| 摘要 \|` 表：check 报 E124 让跑 adopt，adopt 搬进附录后自己的输出又被 E124 拒，死循环 | E124 只在 adopt 迁移表行的小节（`isTableSection`）报；其余小节同形表报 W225（每表一次、`--strict` 失败、文案给人工修法与「把 `#` 列改名」消除法）；编号不占用 |
| 复审(9) 1/4 | 无 H1 时首个 H2 前的正文、已关闭多号行在 H1 下的正文：E123 自拒或两份 | `topBodyLines`：adopt 采用的那份搬走，说明/前言副本跳过；前言进附录时也 `neutralizePreserved` |
| 复审(9) 2 | 输入 `## 附录` 里已有 `### Issue N:`：E123 自拒；且同号时附录那份会覆盖正文那份（Map 后者胜） | 附录里的正文块不参与挂载，原地改标题为 `### #N 摘要（附录里原有的正文）` + `orphan-body` 决定 |
| 复审(9) 3 | `### Issue 3–5:` 区间正文：守恒自拒 | 正文里非单号的 Issue 标题按外来 H3 转义进附录（`foreign-section`） |
| 自查 | `reopen` 不查重复摘要（第九轮已知项） | 与 new/rename 一致：exit 2 点名，`reopen --allow-duplicate-title` 放行 |
| 黑盒 1 | **并发写 exit 0 却丢失**（6 路并行 `priority`：29 次成功写丢 7 次；并行 `new` 打出的编号不在文件里）。根因：`io.ts` 的最终复核与 rename 之间，两个写者都能通过复核 | CLI 层 `lockedWrite`：`.<文件名>.issuemd-lock`（O_EXCL，内容 pid）包住 `writeAtomically`，等最多 2 s，否则 exit 4；持有者已死或锁 >30 s 视为残留接管。**io.ts 未改** |
| 复审(10) 1/4 | adopt 真正转换时仍把任意小节的 `\| # \| 摘要 \|` 表迁进索引（与 W225 矛盾）；`## 待处理` 下 `\| # \| P \| 说明 \|` adopt 会迁、E124 不报 | `mappingFor` 移到 `ledger.ts` 成为唯一定义：E124 = 台账表小节 + `mappingFor` 接受；adopt 只从台账表小节读表行 |
| 复审(10) 2/3 | 首个 H2 前与正文同号的第二份正文、区间标题：第一次修法后 adopt 拒写（回归） | 只搬 `bodyById` 选中的那份，其余留原处转义 |
| 黑盒 2 | `sync --titles` 对「表格摘要 = 正文标题 + 进展」（任意措辞）静默丢掉多出的文字；`--move-progress` 也没搬 | 摘要包含正文标题且更长 → 按进展处理：不给 `--move/--drop-progress` exit 3 |
| 黑盒 4 | `**验收判据：**`（冒号在粗体内）不认，close 时才报「没有判据」 | `labelName` 归一（labelBlock / labelsIn / W206） |
| 黑盒 5 | 列表项以 `；` 结尾时判据变 `；；` | `joinClauses`：前段已以 `；`/`;` 结尾不再加（`。` 照旧加，已有用例） |
| 黑盒 6 | `--body-file` 以 `### Issue N:` 开头（把 `show --json` body.text 原样回写）只报 E105/E106 | exit 2，点名那一行、提示删掉 |
| 黑盒 7 | `show --json` 查无此号在 stdout 打文本 | `--json` 时 stdout 为空，提示走 stderr |
| 黑盒 3 | 「判据取自标签下的 fence」 | **不是缺陷**（#29 设计：标签下 fence 内容属于判据）；只把 close 文案改清楚「fence 里的**标签行**不算」 |
| 复审(11) 1 | 锁路径是目录/悬空链接/权限 000 时 `lockedWrite` 死循环（100% CPU） | 读不了的锁不接管、按 deadline exit 4；悬空链接用 `lstat` 区分「已释放」；释放时只删 pid 仍是自己的锁；写 pid 失败时删掉自己的空锁 |
| 复审(11) 2 | `carriesExtra` 让 `sync --titles --prefer table` 拒绝正常的「表格措辞更长」（回归） | 只在 `--prefer body`（会丢表格文字）时按进展处理；拒绝文案提示 `--prefer table` |
| 复审(11) 3 | 表头含数字（`负责人2`、`Q3`）时 check 认表头、adopt 不认 → E124 后 adopt 自拒（旧行为） | adopt：后接分隔行且没有以数字开头的单元格 → 也算表头（`fixSeparators` 会在无表头表的首个数据行后补分隔行，所以要排除 id 行） |
| 复审(11) 4/5 | 新增的第二条 W206 正则把 `**Q：** 为什么` 当标签（`--strict` 回归）；`show --label "验收判据："` 不认 | 删掉那条正则（`**X：**` 只在独占一行时算标签）；`--label` 参数也过 `labelName` |
| #55 | W212 只报第二条（判据 2）；「验证用 npm test、部署用 npm run build」 | 前者维持（message 已点名第一条）；后者 README 第 66 行已写，不进 SKILL（SKILL 面向使用者） |

验证：`npm run typecheck && npm test` 全绿（数量以 `npm test` 末行为准，本轮末 415）；并发用例（`tests/bin.test.ts`「parallel writers」，12 轮 × 6 路）修前单跑 3/3 失败、修后 3/3 通过；三份真实台账（只读副本）check 计数不变（orca 0/139、cafe 0/47、dogfood 0/3），`adopt --dry-run` 均「已是规范台账」，无 W225；复审(10) 的 10 个 repro 全部 adopt exit 0、check 0 error、二次 adopt 字节不变；锁路径为目录 / 悬空链接 / 000 时 2 秒后 exit 4；发版冒烟（`npm pack` → 临时目录安装 → `new`/`check`/`import()`）正常，包内无 `.cafe`/`scripts/`/`.dist-test`。

## 第九轮（2026-11-25）

用户裁定（均按推荐）：Q1 `rename` 也拒绝重复摘要 → 已做；Q2 收紧 E124 的无表头判定 → 暂不做（真实台账没出现误报）；Q3 新功能先写设计再做、缺陷直接 TDD → 本轮只有两项小的输出约定变更（`new` 打编号、`rename --allow-duplicate-title`），没写独立设计文档。

台账无新条目，改为自测：两个黑盒 subagent（A：写命令与 CLI 表层；B：adopt/check/读命令），所有发现先复现再修，每条先写失败用例（`src/dogfood.test.ts` 末尾的 `probe:` 用例）。

| 来源 | 问题 | 处理 |
|---|---|---|
| 自查 | `new` 成功不输出编号，agent 只能 `list` 猜（并发下会猜错） | `new` 成功时 stdout 只有编号一行；dry-run 仍只有 diff |
| Q1 | `rename` 能把开放项改成另一开放项的摘要 | 拒绝（exit 2，点名），`--allow-duplicate-title` 放行；已关闭项不拦 |
| 自查 | README/SKILL 仍写「未发布」、动词列表缺 body/priority/split | 改为 `npm install -g @blrbiran/issuemd` 等 |
| B1 | adopt 合并同号多行：仍开放的 issue 取了已关闭表的摘要；同表两行时第二个摘要无声丢失，报告还写「多张表」 | 摘要跟随最终所在表；未采用的摘要逐字写进 `duplicate-row`；同表写「同一张表里有 N 行」 |
| B4 | 开放行无正文时附加列（负责人）进了骨架 `**验收判据**`，之后 `close` 会把它当判据提升 | `Row.extras` 与 `criteria` 分开；开放项进 `**原表格判据**` + `extra-columns`；已关闭行判据格「判据；附加列」。顺带修了骨架后多一个空行 |
| B2 | 开放多号行 `2, 3` 无法 adopt（正文被当孤儿、E102 自拒） | 逐号挂已有正文或补骨架，全体按编号排序；不同标题写成 `**原正文标题**`；>1000 号的开放区间不展开 |
| B3 | `✅ 已修`、`已修（v2）`、`**未决**` 不认，关闭项被重开；未知状态词只留在可选报告里 | `plainStatus` 去格式后认词表；未知词/带括注的原格以 `原状态：X` 写进输出 |
| B5 | 首格解析不出编号的行、比表头宽的行被静默处理 | 各出一条 `id-range` / `extra-columns` 决定 |
| B6 | H1 下或外来小节里的 `### Issue N:` 被搬进正文的同时原处还留一份 | `movedBodyLines`：搬走的正文从逐字副本里去掉 |
| B7 | `show` 查到的编号同时在 E124 游离行里，无任何提示 | stderr 点名那一行（exit 0 不变） |
| A1 | `reopen` 把空优先级写成 P2（orca 25/26 开放项无 P），keep-body 往返不再逐字节 | 空就是空 |
| A3 | `close --criteria ""`（变量没设）等于静默 `--no-criteria` | exit 2，提示 `--no-criteria` |
| A4 | 正文重复 `**验收判据**` 时只提升第一块 | `extractCriteria` 合并所有非空块（`；`），`show --json criteria` 同口径 |
| A7/A9 | `--keep-body`：附录末尾未闭合 fence 会吞掉归档；附录已有同号归档时 reopen 恢复错的那份；无正文时报错让你「传 --keep-body」 | 前两者 exit 3 拒绝；报错改为点名「没有正文」 |
| A2 | 正文 fence 里的 `<!-- issuemd:kept-body:end -->` / 归档说明行在 reopen 时被删；fence 外的标记会截断归档 | reopen 只剥归档自己的标记与说明行；`new`/`body`/`close --keep-body` 拒绝 fence 外的标记 |
| A6 | SKILL 推荐的「`show --json` body.text 去标题再 `body` 回写」每次多一个空行 | `--body-file` 开头空行剥掉；三份真实台账全部开放项回写验证为 no-op（dogfood 两处手写空行被规范化，非内容） |
| A5 | 0444 只读台账照写（原子替换只需目录可写） | 真写 exit 2，dry-run 照常（`readOnlyRefusal`，在 CLI 层，没改 io.ts） |
| A-CLI | 写命令「no such issue」进 stdout 混入 diff；多处 usage 过时；`sync --guide --prefer` 静默接受；`--prefer table` 把进展词抄进正文标题；无改动的 `sync --titles --dry-run` 什么都不打 | stderr + exit 1；usage 一律取 `COMMANDS`；选项组合校验；`--prefer table` 命中 W260 exit 3；`(no changes)` + snapshot |
| A9 | `a \\| b`（字面反斜杠后跟竖线）被当已转义，写入被门禁拒 | `escapeCell`/`unescapeCell` 按反斜杠奇偶，与 `splitCells` 一致 |
| A9 | 旧已关闭摘要以 ` #` 或 `（2）` 结尾时 reopen 只报 E106/E121 | `titleProblem` 提前拒绝并给 `issuemd rename …`；`new`/`rename` 也拒带计数的标题 |
| B-minor | `show FILE 4-x` exit 1 | 格式非法的 id 一律 exit 2（`badIdText`） |
| 复审 | `plainStatus` 剥掉所有非字母字符，`❌ 已修`、`已修？` 被当成已修并关闭，原格丢失 | 只剥强调符、开头勾号、结尾括注；剥掉的不止强调符时写 `原状态：…`；否定/存疑写法按未知词 |

验证：`npm run typecheck && npm test` 全绿；`npm run build` 后对三份真实台账（只读副本）跑 check（0 error）、`adopt --dry-run`（均「已是规范台账」）、每个单号开放项 `close --keep-body` → `reopen` → `body` 配方 → `check`，0 失败；不逐字节的只有「台账没有 `## 附录`」（已知项）与「原文正文前缺空行、reopen 规范化」两类。发版冒烟：`npm pack` → 临时目录安装 → `new/check/show --json` + `import()` 正常，包内无 `.cafe`/`scripts/`/`.dist-test`。

## 第八轮裁定（用户 2026-11-24，均按推荐）

| 条目 | 之前 | 第八轮 | 落地 |
|---|---|---|---|
| #52 | — | 规范表以外的 issue 表报 **E124**（error），编号按不可读行处理 | `src/ledger.ts` `strayRows` |
| #18 | 第六/七轮：dry-run 不锁快照，不做 | 加 **`--if-unchanged S`**：dry-run 在 stderr 打 `snapshot: S`，`--json` 读视图带 `snapshot`，写命令读入时不是 S 就 exit 4、不动文件 | `src/cli.ts` `snapshotOf` / `loadWritable(file, expected)` |
| #34 | 只打 W212 warning（重复项已经写进去了） | `new` 默认**拒绝**与开放项同名的摘要（exit 2，点名已有编号）；`--allow-duplicate-title` 放行，之后由 `check` 的 W212 持续报出 | `cmdNew` |
| #21 | 原子换入 `dist/`，判据已达标 | `npm test` 编译到 **`.dist-test/`**，完全不碰 `dist/`；只有 `npm run build` / `prepack` 写 `dist/` | `scripts/build.mjs --out`、`tests/built.ts` |

保持不做（重新审视后仍同意，理由见下表「第七轮裁定」）：#22 判据 3、#46 判据 2/3、#48 判据 4、写命令 `--json` 输出（#18 的 json 部分）。

## 第七轮裁定（用户 2026-11-24：Q1–Q4 按推荐，均不做；Q2 的 dry-run 部分第八轮已用 `--if-unchanged` 另行解决）

| Q | 问题 | 推荐与理由 |
|---|---|---|
| Q1 | #22 判据 3：check 对「已关闭行判据为空」报 warning | 不做。close 已拒绝产生空判据；迁移来的旧已关闭行大量合法为空，warning 会让 `--strict` 不可用。可选替代：只读的 `list --closed` 空判据过滤 |
| Q2 | #18：写命令 `--json` 冲突输出；dry-run 校验快照 | `--json` 仍不做（exit 4 已可机器识别）。dry-run 快照：第八轮改为 `--if-unchanged`（不是 dry-run 加锁，而是真正写入时比对） |
| Q3 | #46 判据 2/3：`adopt --verify=原文件`；check 报「200 字以上段落重复」 | 不做。改为 W253（按 id 精确）+ 报告守恒行；泛段落去重在真实台账里误报多 |
| Q4 | #48 判据 4：check 报「`### Issue` 前无空行」 | 不做。CommonMark 不要求空行，解析正确；写命令已不再产生 |

## 第六轮裁定（用户 2026-11-24「按推荐」）

| Q | 裁定 | 落地 |
|---|---|---|
| Q1 close 不给判据参数 | 正文有非空 `验收判据` → 自动提升；没有 → exit 2，要求 `--criteria` / `--keep-body` / `--no-criteria` | `cmdClose` |
| Q2 新命令 | 先写设计再实现，用户复核后合入 | 已合入（`body`/`priority`/`split`/`reopen --status`） |
| Q3 E130 | 单独退出码 **4**（可重试）；dry-run 只是当下预览、不锁快照（第八轮补了 `--if-unchanged`） | `commit()`/`cmdAdopt`、spec §7/§9 |
| Q4 W202 | 已关闭表「判据」列与 UUID 不报；正文照报；`--verify-commits` 仍查判据里的 hash | `checkHashes` |
| Q5 优先级 | `P0`–`P3` 或空；`new` 越界 exit 2；`check` 报 W221 | `PRIORITIES` |
| Q6 符号链接 | 解析到目标文件写入（不改 io.ts），链接保留；硬链接写后 warning | `loadWritable` |
| Q7 keep-body 判据两份 | 接受：附录归档 = 冻结的历史快照，不算第二份判据 | spec §7.2 |

## dogfooding 53 条的处理结果

| 条目 | 结果 |
|---|---|
| #1–#7（skill 文档） | SKILL.md 已改：安装路径、check 退出码、E120、四个 per-id 命令 + 区间、裸调用/status 修词/--strict/show --json/W202·W240、`--body-file` 不含标题、`--title="-…"` |
| #8/#22/#29 判据丢失 | 修：标签块读到下一个标签/标题为止（空行+列表都算）；close 规则见第六轮 Q1；`--criteria-from-body` 空则拒绝；`show --label` 空标签 exit 1 |
| #9/#33 取值校验 | 修：优先级词表 + W221；`list --status/--priority` 未知值 exit 2，跨表提示 `--closed` |
| #10 reopen 状态 | `reopen --status` |
| #11 list --closed 判据 | 修：文本输出带「判据:」 |
| #12 adopt 已合规 | 修：check 0 error 且无 W220 → 原样不动；空模板不再「不是台账」；空 `## 附录` 不删 |
| #13/#14 选项 | 修：每命令选项白名单，越界 exit 2；`issuemd <cmd> --help` |
| #15 sync 跳过 | 修：stderr 列出跳过的多号行 |
| #16/#24 编辑正文 | `body` 命令 |
| #17 adopt 报告 | 修：三段（机械改动 / 原样保留 / 已按默认处理请复核），dry-run 措辞「将」 |
| #18 并发 | E130 → exit 4；SKILL「Several agents, one ledger」；第八轮加 `--if-unchanged` + `snapshot`。未做锁文件、未做写命令 `--json` |
| #19 链接 | 修：符号链接写穿、硬链接 warning |
| #20/#21 build 打断全局命令 | 修：build 走 staging + rename、bin 755、类型错误时旧 dist 保留；第八轮起 `npm test` 只编译到 `.dist-test/` |
| #23 reopen 回收归档 | 修；W252（归档对应 id 已开放） |
| #25/#41/#49 adopt 丢内容 | 修：H1 下说明原位保留；受控块外文字保留；表格小节里的说明/叙述 H3/映射不了的表进附录；带括注的规范标题按规范节处理 |
| #26 diff 粒度 | 修：Myers 多 hunk；用 `patch(1)` 随机 2000 例验证 |
| #27 W202 | 修：见第六轮 Q4 |
| #28/#45 adopt 坐标 | 修：拒绝时报 `source L…`；决策定位不到时报 `源 L…`；E108 文案提示未转义 `\|` |
| #31 list 粒度 | 修：`ids`/`count`/`rowCount`/`issueCount`、`--expand`、文本 `(N ids)` |
| #32 show --json | 修：`labels`、开放项 `criteria` + `criteriaSource` |
| #34 重复标题 | W212（check）；第八轮起 `new` 默认拒绝同名开放项，`--allow-duplicate-title` 放行 |
| #35 --report 覆盖台账 | 修：拒绝台账本身与无关的已有文件；dry-run 仍写报告，台账不动 |
| #36 坏行 | 修：`parseLedger().unreadable`；读命令 stderr 提示、`list --json` 附 `unreadableRows`、`show` exit 3、取号与撞号算上坏行 |
| #37/#38 门禁 | 修（计数比对、`--body-file` 标题） |
| #39 编号溢出 | 修：默认 max+1 越界 exit 2 |
| #40 归档标题 | 修：close/adopt 同一归档格式；rename 同步归档标题；W251 |
| #42/#43 adopt 表映射 | 修：宽度 2、表头「裁决/说明…」当判据、多余列进判据；判据格开头状态词 → 状态；未知已关闭状态 → `未分类` |
| #44 split | `split` 命令；所有 per-id 拒绝文案统一（`perIdRefusal`）并指向它 |
| #46 迁移守恒 | 修：adopt 内置守恒自检（逐行文本 + 编号集合），否则拒写；报告写守恒行 |
| #47 `'''` | 修 |
| #48 追加空行 | 修：`insertBlock` |
| #50 adopt 正文双份 | 修：表格小节内的 `### Issue N:` 只走一条路；W253 |
| #51 复测（第六轮） | 已处理，见第七轮 |
| #52 规范表以外的 issue 表 | 第八轮修：E124 + 编号保留（见下「架构要点」）；adopt 对混合文件照常转换，且不再把规范表的空表头当说明文字复制进附录 |
| #53 复测（第七轮） | 只是记录，无新缺陷；其中「#34 缺 `--allow-duplicate-title`」与「#21 `npm test` 仍写 `dist/`」已在第八轮处理 |

真实台账试跑（只读副本，在 scratch 目录；**不进测试**）：第八轮对 dogfooding / cafe / orca 三份已迁移台账跑 `check`，都没有 E124；`show --json` 的 `snapshot` 与 dry-run 打印的一致，`--if-unchanged` 写入 exit 0，旧 token 再写 exit 4。

## 第八轮复审

本轮末尾派了一个独立 subagent 复审第八轮全部 diff（只读，在临时副本上复现）。处理如下，修复都先写失败用例：

| # | 发现 | 处理 |
|---|---|---|
| 1 | E124 把外来小节里的 `\| ID \| 状态 \| 说明 \|`（路线图）当 issue 表；adopt 原样保留这类表，于是自己的输出过不了校验，带路线图的旧台账变得无法 adopt（回归） | 修：无摘要列的表头只在台账表小节名下才算，与 adopt 迁移规则一致（`src/dogfood.test.ts` 的 `review: a foreign table…` / `review: a legacy file…`） |
| 2 | `scripts/build.mjs --out src` 会把源码目录 rename 走再删掉 | 修：`--out` 只接受 `dist` 与 `.dist-…`（`tests/bin.test.ts` 在临时副本里跑脚本验证） |
| 3 | 游离行首格解析不出编号（`\| x \| …`）时不报 E124；`new` 的重复摘要检查不看游离行 | 接受（见「仍然接受的已知项」） |
| 4 | E124 无 id、文案含小节名：门禁按计数比对，已有 E124 的台账上 `new` 仍可写 | 无问题，符合「只拒新 error」 |

复审确认无问题的：读写两条路径的 snapshot 在 LF / CRLF / BOM / 无尾换行下与 `shasum -a 256` 前 16 位一致；`--if-unchanged` 覆盖全部写命令（含三种 `sync` 与 `adopt`），且在任何改动前比对；重复摘要对 `\|` 转义、大小写、尾空白都能识别。

## 第九轮复审

本轮末尾派独立 subagent 复审 `origin/main..main`（把 origin/main 另行 build 做基线对比）。唯一回归是 `plainStatus` 过宽（见第九轮表最后一行），已先写失败用例再修。复审确认成立的：多号/区间展开与全局排序、`extras` 不进骨架判据、`movedBodyLines` 只输出一份且守恒守卫通过、坏编号行、adopt 自身输出再 adopt 逐字节不变、只读拒绝、转义奇偶与 `splitCells` 一致、keep-body 往返（含 fence 里的标记与说明行）、`--criteria ""`、exit 1/2 划分、`sync` 选项、`rename` 查重。

复审顺带指出、与 origin/main 行为相同（不是回归）、第九轮未修的缺口（**第十轮已全部修复**，见「第十轮」）：

1. 没有 H1 时，第一个 H2 之前的 `### Issue N:` 被 preamble 路径原样拷进附录 → adopt 以 E123 自拒。
2. 输入的 `## 附录` 里已有 `### Issue N:` → 原样拷贝 → E123 自拒（应转义或当正文处理）。
3. `### Issue 3–5:` 这种区间正文标题 → adopt 守恒自拒（lost-content）。
4. 已关闭多号行的正文在 H1 下时，会同时留在 H1 说明（已转义）与附录孤儿里。
5. `rename` 已关闭项到以 `（2）` 结尾的标题现在被拒（与 reopen 的 `titleProblem` 一致，属有意）。


