# issuemd 交接文档

更新于 2026-12-08（第七十二轮：#286 方案 B 第一程——读命令按需诊断、check 去掉两处二次方查找、散文扫描精确快路径、黄金契约语料（6,662 例，含 win32 期望与保真校验）为主 oracle 并据此退役 690 条测试、bin 用 esbuild 打包；第七十一轮：测试文件纳入 typecheck、Windows CI 首跑 209 失败待修）。当前开发线版本仍为 `0.1.0`。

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

`issuemd` P0–P5 已完成，包版本 `0.1.0`（未发版）。第三十七轮修了第三十六轮留下的读路径回归（默认 close 后 `show` 读不到备份），按 owner 裁定处理了 #155/#211/#220/#222/#224 等，并实现台账精简：开放项旧轮次、整节、已关闭项长判据都能用工具搬进同目录 `<stem>.archive.md`，原位留指针，`show`/`read`/`find` 可读回，`--from-archive`/reopen 可逐字节搬回，`compact` 一次预演一次提交。第三十八轮解决「只留最新 N 轮」靠猜标签排序的问题：工具在写入时给复核轮次盖章，旧数据按证据推断，拿不准就保留；并修了 dogfood 台账复测出的一批问题。第三十九轮按测试者 62 条开放项的分诊修了「静默写错数据 / 写入未审阅内容」与「预览→应用契约」两档问题。第四十轮修了测试者 #259–#265 的关闭工作流问题，并把第三档（已关闭历史的清理与守恒）全部落地。第四十一轮按测试者实际遇到的问题逐条复现后修复（含测试者 2026-12-03 第八十一轮复测新数据），并给归档真丢失的台账加了显式出口。第四十二轮按测试者第八十四轮复测与 #267–#283 逐条修复，补齐了脚本契约（统一 exit 4 信封、读失败信封、令牌绑定文件身份）与精简出口；第四十三轮实现了 compact 多写者条件下的意图级应用、崩溃后的帧复用和 W288，补了 #251 的操作/目标绑定、#271 的帧间空行清理。外部台账仍由测试者维护，本轮只读核对；测试者台账的 `<stem>.archive.md` 在测试者机器上，本机缺失属正常（owner 2026-12-02）。

第四十五轮承接 #286：首批已完成写入解析复用、关闭复核清点的扫描优化与归档载荷精确批量匹配。后续处理原始读视图、完整编辑计划及大归档 I/O；其他 dogfooding 问题按 owner 要求等重构后再测、再修。

第四十六轮继续 #286，已建立读快照和结构化检查入口，减少普通关闭重复解析及大归档预演的整份复制。第四十七轮交付无持久索引的定向归档读取及旁系提示，减少区段归属查找和简单写入诊断的重复工作。

第四十八轮把主归档 `check` 与 `find` 的归档扫描改为流式：一次验证扫描折叠 claims 与解码字节数，载荷按需读取；`check` 的 W277/W278/W279/W288/W289/W273 全部经 `CheckFrameSource` 消费，materialized 兼容入口保留。写路径用 `structuralView`（一次标题扫描 + 表行，不做完整解析）定位附录/行/指针，close、compact、reopen 的中间候选不再整本重解析；最终候选仍过完整写闸门。100 MB `check` 峰值 RSS 降到约 296 MiB、端到端约 465 ms；68k 相似帧 `check` 从约 29 s 降到约 1.8 s。完整 `EditPlan` 类型提取、`ParseIndex`、CLI 适配器拆分、建议探测的元数据化、密集 `find` 的分块输出仍未交付。非重构的 dogfooding 问题继续延期；#277 独立可信基线仍待 owner 裁定（本轮明确留到下一轮）。

第四十九轮完成了 `check` 共享探测、实际按需取载荷及 `find` 分块输出，并解除盖章语法与台账编辑的运行时循环。普通 100 MB `check` 的最终参考中位数约 356 ms / 128 MiB；活动建议仍有独立的 ID 保留证明整读。`ParseIndex` 迁移、`EditPlan`、CLI 大拆分和契约测试退役仍待交付。

第五十轮交付 `ParseIndex` 读消费者、`status` / `priority` / `rename` 的替换行 `EditPlan`、W201 的独立流式预留号证明；测清密集 `find` 的验证、渲染和管道成本。复杂写计划、完整 CLI 拆分和大范围测试收敛仍待实施，#286 保持开放。

第五十一轮迁移开放项 `close` 单条/批量、`reopen` 和 `compact` 的写尝试，并对密集 `find` 分段。验证与 Git 集成状态见本节。CLI 拆分、旧缓存退役、搜索和大归档优化、契约测试收敛与跨平台发行仍待处理；#286 保持开放。

第五十三轮移除 CLI 调用级全局状态，抽出 `reopen` 的闭表规划以及 `close --criteria-manifest`、`section` 与 `compact` 共用的归档候选和守恒证明。证据帧无表格时跳过引用解析，小改动补丁只分配必要的共同上下文。#286 继续开放。

第五十四轮将开放项 `close` 单条与批量规划接到同一个工作流模块，抽出 `compact` 尝试及逆序证明，去掉序列化原稿的 WeakMap。常规大归档关闭在证明无 ID 解除保留时省去提示读取，写入复核和新 fd 实际回读采用分块。#286 继续开放。

第五十五轮让 `body`、`compact` 和检查建议直接复用证据规划，退役规范化写原稿的 WeakMap。选帧证明在干净前缀上只解析新增尾部，并从精确相等的已选快照复用写准备的解析与摘要。#286 保持开放。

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

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**测试全绿后可以直接 fast-forward 合入本仓库的 `main`，合并后删除已合并的分支**（2026-11-24 用户授权；只用 `git branch -d`）。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- 提交前跑 `npm run typecheck && npm test`。用 TDD：先写失败用例并确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。

## 等待用户决策 / 动作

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
npm run typecheck && npm test           # 必须全绿；npm test 只写 .dist-test/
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

