# issuemd 交接文档

最近更新：2026-12-19（第四轮）。本文只留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧「等待用户决策」清单和旧参考章节（命令表面、架构要点、踩过的决定、已知的坑等）已逐字移到 [history.md](history.md)。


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

`issuemd` 开发线版本 `0.2.0`（未发 npm）。2026-12-19 第四轮：#401 的正文部分做完（正文里 raw HTML 块按渲染读，读取与诊断共用一个正文视图，删掉了诊断专用视图和 8 轮不动点）；诊断消息不再重复自己的行号。#401 的标题部分（raw HTML 里的 `##`/`### Issue N:`）是下一步，需要先写「统一标题模型」的设计。main 已推送；全局 `issuemd` 是 node 24 下 npm link 到本仓库 `dist/`，已按当前 main 重建。

## 等人的事（当前）

1. 测试者复测 #401（见下节「交给测试者的意见」），并自己更新台账状态（我们只读，不代改）。测试者已把 #385–#414 复测后改为已修（他们仓库里尚未提交）。
2. 有伴档的真实台账上的迁移预演（`issuemd compact FILE --closed-records --dry-run`）：owner 2026-12-19 也不确定是否跑过，需要问测试者；通过后才谈发版。
3. 发 npm 版：等第 2 条后由 owner 决定（发版说明要写 Node 22 下限、写入门禁、「目标不存在」统一 exit 1、诊断消息不再带自身行号、正文 raw HTML 的新读法）。
4. 第二阶段：退役 `--criteria-to-archive`、`--notes-to-archive`、`compact --close-notes`、`sync --criteria-items`、W274，等真实台账迁移完成。
5. 开放 PR #1（外部贡献者，只改主页文档）：原生 Windows 失败源于它基于修复前的 main，rebase 即可。

## 权威资料在哪

- 行为与格式：`docs/spec.md`（唯一规格）、`docs/adr/`、`skills/issuemd/SKILL.md` 与 `skills/issuemd/references/`；命令以 `issuemd <verb> --help` 为准。
- 设计与计划：`docs/superpowers/specs/`、`docs/superpowers/plans/`（按日期）。
- 历史决定、架构要点、踩过的坑：`docs/handoff/history.md`（逐字保留，按节标题检索）。
- 运行环境：Node 22 起（`engines`），CI 主跑 Node 24，`node-min` job 在 Node 22 上回放黄金。
- 诊断分类：`src/diagnostic-classes.ts`（`--strict`、写入门禁、写入文本输出都从这里推出；加新码先定类别）。
- 正文可见性：`src/scan.ts` 的 `walkBody`/`bodyView`/`bodyFences`/`bodyVisibility`（正文语义用 `bodyFences`，结构与整本台账用 `fencedLines`/`scanFences`）；诊断消息不写自身行号（守卫测试 `tests/check/diagnostic-message-location.test.ts`）。
- 门禁：`npm test`（全量）、`npm run golden`（黄金 9,346 例）、`scripts/growth-gate.mjs`（增长门禁）、`ISSUEMD_TEST_PLATFORM=win32`（Windows 策略模拟）；报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。

## #401 正文部分与诊断行号（2026-12-19 第四轮，最新）

- **接手入口。** 四个提交已快进合入 `main` 并按本轮授权推送：`fix(diagnostics)`（消息不重复自身行号）、`docs(spec)`（规格与计划）、`test:`（两条断言跟随新文案）、`fix(body)`（#401 正文视图）。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。审计基线构建 `.dist-visibility-base-20261219`（上一版 main）。
- **设计取舍（owner 本轮同意 C′，执行中按两次独立审阅收窄）。** 原方案「一个分类器管正文、标题、围栏」经审阅发现标题由更多视图决定（`computeArchiveInventory`/`sectionOwners`/`hiddenArchives` 用 `markdownBlockMasks`，`read FILE TITLE`/`isLedger`/`adopt` 用只认围栏的 `scan()`），只改其中两处会制造新分歧，所以本轮只做正文视图。与 owner Q3′（「标题扫描也统一」）的差异：标题部分推迟；注释是否隐藏标题已量过（`7fb98326`：标题里一个 `<!--` 配上任意标记的 `-->` 会吞掉整节），下一轮设计时一并定。规格 `docs/superpowers/specs/2026-12-19-raw-html-visibility-design.md`（顶部写了两次审阅的修订与「§ Next」清单），计划同名在 `plans/`。
- **正文视图（#401 正文部分）。** `walkBody` 一遍按 CommonMark 顺序走围栏 / raw HTML 块 / 注释：1、3–7 型，独立标签（7 型）不打断段落；`<script>/<style>/<textarea>` 里的 `<!--` 是字面文字，其他块里未闭合的 `<!--` 延续到块外；注释规则一条没改。`BodyVisibility` 多了 `html`：raw HTML 行隐藏（不是标签、条目、状态行、判据文字），但像一段散文一样结束列表（`labelBlockAt` 的 `endsAtParagraph`：后面续接同一列表报 W268，否则判据到块前为止）。诊断专用视图、8 轮不动点、「complex HTML」提示删除，W268/W290/criteria-repair 读同一视图；E107 跳过 raw HTML；W289 仍认 raw HTML 里的锚点；正文输入里 raw HTML/注释中的标题照旧拒绝，但提示改用 fence。
- **结构与语义分开（审阅后定的边界）。** `fencedLines`/`scanFences` 保持只认围栏的结构扫描（整本台账、归档掩码、标记、W266/W270、输入门禁、写入器都用它）；只有正文语义（`ledger-edit` 的默认参数、`fencesOf`、`checkBodies`、`show` 的判据）用 `bodyFences`。曾经让 `fencedLines(lines, true)` 直接变成 HTML 感知，结果 `<pre>` 里的 ```` ``` ```` 吞掉 `## 附录` 时 W266 消失——黄金审计抓到后改回。两视图只在「raw HTML 里有围栏定界符」时不同：此时哪个视图的围栏没闭合都报 W270（不会静默），输入门禁本来就拒绝这种输入。`bodyView` 只缓存围栏和「有没有 raw HTML」；可见性每次重算（`reopen` 会在分析后原地改数组，缓存可见性曾导致崩溃，黄金审计抓到）。没有 raw HTML 的正文走原来的两遍，三份真实台账 `check --json`/`list --with-body --json` 新旧构建逐字节相同。
- **诊断行号。** W268/W285/W261 提示/W264/W281/W266/W271/W284 的消息不再写自己的行号（渲染层负责）；嵌入诊断或提示的地方自己补 `L<n>:`（`close` 拒绝里列出的判据诊断现在每条都带行号，W261 写入回执的 `also` 部分）。W284 文案改为 `N line(s) (T with text) through L<末>, …`。旧版对照测试用 `legacyOwnLine` 投影。
- **验证（合入后 main）。** typecheck；全量 **3,649 过 / 5 跳过 / 0 失败**；win32 模拟 **2,933 / 711 / 0**；黄金 **9,346/9,346**；增长门禁对 `.dist-visibility-base-20261219` 全 PASS（close-dry 17,600 项约 3.0 s，不变）。推送后 CI run 50357743193 全部 job 通过（test、原生 Windows、node-min；nightly/release 按设计跳过）。黄金改写：诊断行号 462 例、正文视图 26 例，均做「上一版构建 vs 新构建」逐例全文审计（posix 与 win32），分类写在提交说明里；cases/inputs 逐字节不变，退役用例按记忆 `golden-retired-rerecord` 标记。
- **踩到的坑。** ① 审计脚本在会话 scratchpad（`golden-audit/audit.mjs` 全文对照、`residual*.mjs` 分组、`layout.mjs` 把语料用例摊到目录里复现、`bless-retired.mjs`），scratchpad 会被清，下次照记忆重建。② `--report` 的 id 带 ` (win32)` 后缀，去掉再 `record --only`。③ 工作树里并行跑全量会被别的编辑影响：提交后在 `git worktree add --detach` 的副本里跑（`node_modules` 软链过去），主树继续开发。
- **下一步（§ Next：统一标题模型）。** 先写设计再动手：一个「结构标题」判定，供 `ledgerSections`/`scan`、`physicalSectionLayout`、`computeArchiveInventory`、`sectionOwners`、`hiddenArchives`、`read FILE TITLE`、`isLedger`、`adopt`、`normaliseBodyText`、`visible` 行集共用；`markdownBlockMasks` 的未闭合块要有界（用「下一个终止符位置」的备忘，O(n)）；注释是否隐藏标题要定（推荐：不隐藏，理由见上）；raw HTML 遮住标题时给出点名开标签的诊断。做完后正文视图与台账扫描在「raw HTML 里的围栏」上也会一致。

### 交给测试者的意见（本轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#401 正文部分已修待复测，标题部分（`<pre>` 里的 `## 示例` / `### Issue 9`）延后到统一标题模型；诊断消息行号去重是顺手修的体验问题。

## 测试者反馈 #393–#414 处理（2026-12-18 第三轮，上一轮）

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

### 交给测试者的意见（第三轮）

见第三轮会话最终回复；要点：#385 可在复测 #406/#408/#410/#411/#414 后关闭；#393–#400、#402–#414 已修待复测；#401 部分处理（输入侧未闭合块由 #400 覆盖），raw HTML 假判据/假标题延后。

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。
