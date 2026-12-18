# issuemd 交接文档

最近更新：2026-12-19（第五轮）。本文只留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧「等待用户决策」清单和旧参考章节（命令表面、架构要点、踩过的决定、已知的坑等）已逐字移到 [history.md](history.md)。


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

`issuemd` 开发线版本 `0.2.0`（未发 npm）。2026-12-19 第五轮：#401 的标题部分按「统一标题模型」做完——只有代码围栏能遮住标题，所有视图共用一个标题来源（`scanHeadings`，与整本台账同一条列表感知的围栏规则）；渲染与 issuemd 读法不一致时由 W292（raw HTML，新）/W262（注释，点名被遮标题）报告。黄金审计/重录收进 `scripts/golden.mjs`（`audit`、`record --rebless-retired`）。外部 PR #1 以合并提交合入，GitHub 已标为 Merged，无需再关。main 已推送；全局 `issuemd`（node 24 下 npm link 到本仓库 `dist/`）已按当前 main 重建。

## 等人的事（当前）

1. 测试者复测 #401（判据 2 已按 owner 批准改写，见下节「交给测试者的意见」），并自己更新台账状态（我们只读，不代改）。测试者台账里另有未提交的状态改动（#385–#414 改已修），由测试者自己提交。
2. 有伴档的真实台账上的迁移预演（`issuemd compact FILE --closed-records --dry-run`）：本机两份 dogfood 台账都没有伴档，只做过无伴档的收拢自证（history 第三批有数字），真正的预演只能测试者跑；通过后才谈发版。
3. 发 npm 版：owner 说「还要等等」。发版说明要写 Node 22 下限、写入门禁、「目标不存在」统一 exit 1、诊断消息不再带自身行号、正文 raw HTML 的新读法、标题模型（只有 fence 遮标题、W292、adopt 遇遮住结构的块拒绝）。
4. 第二阶段：退役 `--criteria-to-archive`、`--notes-to-archive`、`compact --close-notes`、`sync --criteria-items`、W274，等真实台账迁移完成。

## 权威资料在哪

- 行为与格式：`docs/spec.md`（唯一规格）、`docs/adr/`、`skills/issuemd/SKILL.md` 与 `skills/issuemd/references/`；命令以 `issuemd <verb> --help` 为准。
- 设计与计划：`docs/superpowers/specs/`、`docs/superpowers/plans/`（按日期）。
- 历史决定、架构要点、踩过的坑：`docs/handoff/history.md`（逐字保留，按节标题检索）。
- 运行环境：Node 22 起（`engines`），CI 主跑 Node 24，`node-min` job 在 Node 22 上回放黄金。
- 诊断分类：`src/diagnostic-classes.ts`（`--strict`、写入门禁、写入文本输出都从这里推出；加新码先定类别）。
- 正文可见性：`src/scan.ts` 的 `walkBody`/`bodyView`/`bodyFences`/`bodyVisibility`（正文语义用 `bodyFences`，结构与整本台账用 `fencedLines`/`scanFences`）；诊断消息不写自身行号（守卫测试 `tests/check/diagnostic-message-location.test.ts`）。
- 标题：`src/scan.ts` 的 `scanHeadings`（唯一标题来源，围栏 = `plainBodyFences`，按数组缓存）；渲染遮挡：`src/ledger.ts` 的 `archiveMasks`（含 `rawOpeners`、7 型不打断段落）、`renderHiddenStructure`/`namedHeadings`、`preambleEnd`；受管权威（退休槽、kept-body 帧）额外要求标题在渲染中可见。规格 `docs/superpowers/specs/2026-12-19-heading-model-design.md`（含两次审阅与黄金审计的修订）。
- 门禁：`npm test`（全量）、`npm run golden`（黄金 9,346 例；有意改变时用 `golden.mjs audit OLD NEW --report R --out DIR` 逐例审计，再 `record --rebless-retired`，流程见记忆 `golden-retired-rerecord`）、`scripts/growth-gate.mjs`（增长门禁）、`ISSUEMD_TEST_PLATFORM=win32`（Windows 策略模拟）；报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。

## #401 标题部分：统一标题模型（2026-12-19 第五轮，最新）

- **接手入口。** 分支 `fix/heading-model` 已快进合入 `main` 并按本轮授权推送：`feat(golden)`（审计/重录工具）、`docs(spec)`（规格与计划）、`fix(structure)` ×3（实现、黄金审计后的修正、代码审阅后的修正）、`test(golden)`（48 例重录）。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。审计基线构建 `.dist-heading-base`（上一版 main）。
- **设计（owner 本轮批准模型 B）。** 一句话：**只有代码围栏能遮住标题**。fence 外的 ATX 标题对 issuemd 一律是结构，raw HTML 与注释都不遮标题；所有视图（主解析、`physicalSectionLayout`、归档清单、`sectionOwners`、状态口径、W262 范围、W284、`read`、`isLedger`、`adopt`、大小统计）共用 `scanHeadings`。否决的模型 A（跟随渲染）：一个手误的 `<pre>`/`<!--` 会删掉后面的 issue，要靠截断规则兜底，截断又偏离渲染；只换来 `<pre>## 示例</pre>` 能写入，而 fence 能表达同样内容、真实台账一次没用过。受管权威（退休槽、kept-body 帧）另外要求标题在渲染中可见：被注释/raw HTML 包住的帧是结构边界但不是帧（进 `hiddenArchives`，show/reopen/prune 照旧拒绝）。
- **报告。** W292（新，integrity）：raw HTML 块遮住结构标题（H1/H2、正文下 `### Issue N:`、附录下 H3），在块起始行点名（至多 3 个），提示 fence / 闭合 / `<div>` 类补空行。W262 在注释遮住结构时同样点名。W266 的「被遮」只剩 fence 情形和 W262/W292 都没点名的情形（如表格行里开的注释）；W269 的「被遮」只剩 fence 情形。W262/W292 的身份只看码（点名的标题是细节）。
- **写入。** adopt 遇到源文件里遮住结构的 raw HTML/注释拒绝转换；归档写入在结构 `## 附录` 被渲染遮住时拒绝（理由写明是什么遮住）；`section` 移动/删除在结束它的标题被未闭合块遮住时拒绝并点名；前言标记与 relations 块写在遮住首个 H2 的块之前。
- **顺带统一。** `scan` 原来用不认列表缩进的围栏，整本台账视图用认列表缩进的 `fencedLines(lines, true)`；现在同一条（黄金 `a16d7d79`：原来 `read FILE 附录` 报两个附录、check 报一个）。W240 保留文档写明的「列表 fence 里的 hash 也验证」，用显式的无缩进围栏扫描。`markdownBlockMasks` 按 CommonMark 处理 7 型（段落后的单独标签不开块，主题分隔/setext 下划线/缩进代码之后可以）。`size-scan.ts` 删除。
- **验证（合入前分支，合入为快进）。** typecheck；全量 **3,667 过 / 5 跳过 / 0 失败**；win32 模拟 **2,950 / 712 / 0**；黄金 **9,346/9,346**；增长门禁对 `.dist-heading-base` 全 PASS（close-dry 17,600 项约 3.05 s，不变）；三份真实台账 `check --json`/`list --all --with-body --json` 新旧逐字节相同。黄金改写 48 例（32 例退役），96 个 posix/win32 差异逐例全文审计并分类写进提交说明；cases/inputs 逐字节不变。两次独立审阅：规格（2 阻断 5 重要，已全部改进规格）、代码（0 阻断 2 重要，已修；2 条接受的限制写在规格末尾）。推送后第一次 CI 的原生 Windows job 失败：新加的 full-view 回放测试在原生 Windows 上没有 harvest 记录，已按同文件其它回放测试的 `skipOnWin32(WIN32.golden)` 跳过；之后 CI run 50386485218 全部 job 通过（test、原生 Windows、node-min；nightly/release 按设计跳过）。
- **踩到的坑。** ⓪ 依赖 golden harvest 的测试在原生 Windows 上要 `skipOnWin32(WIN32.golden)`。① 写 `docs/spec.md` 表格时用脚本插行误截掉了后半部分，`git diff --stat` 发现后从 HEAD 补回——改大文件后先看 diff stat。② 消息里写 `issuemd <小写词>` 会被技能文档命令检查当成命令（`skill-consistency.test.ts`），所以写成 `still structure to issuemd.`。③ `golden.mjs audit` 的 `--out` 必须是新目录。

### 交给测试者的意见（第五轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#401 判据 2 的标题部分按 owner 批准改写为「不静默改读 + W292/W262 点名」，全部判据可复测。

## #401 正文部分与诊断行号（2026-12-19 第四轮，上一轮）

- **接手入口。** 四个提交已快进合入 `main` 并按本轮授权推送：`fix(diagnostics)`（消息不重复自身行号）、`docs(spec)`（规格与计划）、`test:`（两条断言跟随新文案）、`fix(body)`（#401 正文视图）。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。审计基线构建 `.dist-visibility-base-20261219`（上一版 main）。
- **设计取舍（owner 本轮同意 C′，执行中按两次独立审阅收窄）。** 原方案「一个分类器管正文、标题、围栏」经审阅发现标题由更多视图决定（`computeArchiveInventory`/`sectionOwners`/`hiddenArchives` 用 `markdownBlockMasks`，`read FILE TITLE`/`isLedger`/`adopt` 用只认围栏的 `scan()`），只改其中两处会制造新分歧，所以本轮只做正文视图。与 owner Q3′（「标题扫描也统一」）的差异：标题部分推迟；注释是否隐藏标题已量过（`7fb98326`：标题里一个 `<!--` 配上任意标记的 `-->` 会吞掉整节），下一轮设计时一并定。规格 `docs/superpowers/specs/2026-12-19-raw-html-visibility-design.md`（顶部写了两次审阅的修订与「§ Next」清单），计划同名在 `plans/`。
- **正文视图（#401 正文部分）。** `walkBody` 一遍按 CommonMark 顺序走围栏 / raw HTML 块 / 注释：1、3–7 型，独立标签（7 型）不打断段落；`<script>/<style>/<textarea>` 里的 `<!--` 是字面文字，其他块里未闭合的 `<!--` 延续到块外；注释规则一条没改。`BodyVisibility` 多了 `html`：raw HTML 行隐藏（不是标签、条目、状态行、判据文字），但像一段散文一样结束列表（`labelBlockAt` 的 `endsAtParagraph`：后面续接同一列表报 W268，否则判据到块前为止）。诊断专用视图、8 轮不动点、「complex HTML」提示删除，W268/W290/criteria-repair 读同一视图；E107 跳过 raw HTML；W289 仍认 raw HTML 里的锚点；正文输入里 raw HTML/注释中的标题照旧拒绝，但提示改用 fence。
- **结构与语义分开（审阅后定的边界）。** `fencedLines`/`scanFences` 保持只认围栏的结构扫描（整本台账、归档掩码、标记、W266/W270、输入门禁、写入器都用它）；只有正文语义（`ledger-edit` 的默认参数、`fencesOf`、`checkBodies`、`show` 的判据）用 `bodyFences`。曾经让 `fencedLines(lines, true)` 直接变成 HTML 感知，结果 `<pre>` 里的 ```` ``` ```` 吞掉 `## 附录` 时 W266 消失——黄金审计抓到后改回。两视图只在「raw HTML 里有围栏定界符」时不同：此时哪个视图的围栏没闭合都报 W270（不会静默），输入门禁本来就拒绝这种输入。`bodyView` 只缓存围栏和「有没有 raw HTML」；可见性每次重算（`reopen` 会在分析后原地改数组，缓存可见性曾导致崩溃，黄金审计抓到）。没有 raw HTML 的正文走原来的两遍，三份真实台账 `check --json`/`list --with-body --json` 新旧构建逐字节相同。
- **诊断行号。** W268/W285/W261 提示/W264/W281/W266/W271/W284 的消息不再写自己的行号（渲染层负责）；嵌入诊断或提示的地方自己补 `L<n>:`（`close` 拒绝里列出的判据诊断现在每条都带行号，W261 写入回执的 `also` 部分）。W284 文案改为 `N line(s) (T with text) through L<末>, …`。旧版对照测试用 `legacyOwnLine` 投影。
- **验证（合入后 main）。** typecheck；全量 **3,649 过 / 5 跳过 / 0 失败**；win32 模拟 **2,933 / 711 / 0**；黄金 **9,346/9,346**；增长门禁对 `.dist-visibility-base-20261219` 全 PASS（close-dry 17,600 项约 3.0 s，不变）。推送后 CI run 50357743193 全部 job 通过（test、原生 Windows、node-min；nightly/release 按设计跳过）。黄金改写：诊断行号 462 例、正文视图 26 例，均做「上一版构建 vs 新构建」逐例全文审计（posix 与 win32），分类写在提交说明里；cases/inputs 逐字节不变，退役用例按记忆 `golden-retired-rerecord` 标记。
- **踩到的坑。** ① 审计脚本在会话 scratchpad（`golden-audit/audit.mjs` 全文对照、`residual*.mjs` 分组、`layout.mjs` 把语料用例摊到目录里复现、`bless-retired.mjs`），scratchpad 会被清，下次照记忆重建。② `--report` 的 id 带 ` (win32)` 后缀，去掉再 `record --only`。③ 工作树里并行跑全量会被别的编辑影响：提交后在 `git worktree add --detach` 的副本里跑（`node_modules` 软链过去），主树继续开发。
- **下一步（§ Next：统一标题模型）。** 先写设计再动手：一个「结构标题」判定，供 `ledgerSections`/`scan`、`physicalSectionLayout`、`computeArchiveInventory`、`sectionOwners`、`hiddenArchives`、`read FILE TITLE`、`isLedger`、`adopt`、`normaliseBodyText`、`visible` 行集共用；`markdownBlockMasks` 的未闭合块要有界（用「下一个终止符位置」的备忘，O(n)）；注释是否隐藏标题要定（推荐：不隐藏，理由见上）；raw HTML 遮住标题时给出点名开标签的诊断。做完后正文视图与台账扫描在「raw HTML 里的围栏」上也会一致。

### 交给测试者的意见（第四轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#401 正文部分已修待复测，标题部分（`<pre>` 里的 `## 示例` / `### Issue 9`）延后到统一标题模型；诊断消息行号去重是顺手修的体验问题。

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。
