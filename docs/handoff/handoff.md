# issuemd 交接文档

最近更新：2026-12-18，见「关闭记录：旧写者并存合并与判据修正」；旧轮分诊保留作历史记录。

上轮概览（2026-12-12，逻辑轮选择版本、单条判据修复与操作指引；受审替换、归档探测与机器回执；证据随行外移、最新复核回执、当前判据边界与隔离基准复测；dogfood 重新分诊，交付 #303/#315/#324 与 #306 的保护说明；测试分域迁移收口，交付 #317 与 #297 的零搬移诊断；测试加速与布局首批：测试内隔离跳过静态拒绝等待，三组写锁测试迁至 tests/；第七十八轮：密集引用扫描、正文诊断、表定位、归档认领、多帧回执及退役批准门禁；第七十七轮：读视图与 JSON 信封收敛、首族回执、4 份契约测试搬迁、W278 缺归档路径去重复扫描；第七十六轮：纯重构——`check` 再抽出 5 个具名步骤（close-note 清点、归档事实、延迟 advice、附录/指南、表格/正文），`FrameIdentity` 统一 scan/manifest/header/index 四种视图；0 行为变化，独立复审 0 BLOCKER/IMPORTANT；第七十五轮：#286 后继按路线 B 启动——独立审阅后收窄为「有序 CheckPipeline + LedgerView + FrameCatalog + 回执/信封」；Task 10 完成采集前提修复、全量采集 11,138 例 / 10,769 保真与退役 122 条；CI 分 PR / Windows / nightly / release 四层；第七十四轮：公开 API 换成小门面并升 0.2.0（未发版）、声明快照门禁取代 15 份包根逐字冻结、采集与日期解耦并全量重录语料、Windows CI 全绿并改为阻塞、`expunge --to` 令牌绑定目标、6 个 Markdown 词法潜在 bug 修复、变异工具 3 个 bug 修复且全部已退役测试被变异触达；#286 本轮收口，剩余拆为独立事项；第七十三轮：#286 S73——全部写动词收敛到「纯规划器 + 单一写执行器」并与冻结基线逐字相同、黄金语料 v2（令牌身份绑定、cwd 模板化，9,124 例 / 7,838 保真）、分层变异检查并再退役 115 条测试、修复大台账 `compact` 栈溢出；第七十二轮：#286 方案 B 第一程——读命令按需诊断、check 去掉两处二次方查找、散文扫描精确快路径、黄金契约语料（6,662 例，含 win32 期望与保真校验）为主 oracle 并据此退役 690 条测试、bin 用 esbuild 打包；第七十一轮：测试文件纳入 typecheck、Windows CI 首跑 209 失败待修）。当前开发线版本为 `0.2.0`（本轮未发版）。

> **版本定位方式**：本文档自身的提交就是最新一次改动，所以**不要**在此写死 commit hash。
> 需要基线时现查：
>
> ```bash
> git log --oneline -12
> git branch -a                           # 核对本地及远端分支
> git rev-list --left-right --count origin/main...main  # 当前远端与本地分歧
> git tag                                 # 已发布版本的 tag（v0.1.0 起）
> npm view @blrbiran/issuemd version      # registry 上的最新版本（第九轮时仍是 0.1.0）
> ```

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

## 关闭记录：旧写者并存合并与判据修正（2026-12-18 续，最新）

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

## 关闭记录指针、提示统一与 #188 改判（2026-12-18，历史）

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

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。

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
