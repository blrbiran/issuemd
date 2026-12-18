# issuemd 交接文档

最近更新：2026-12-18（第三轮）。本文只留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧「等待用户决策」清单和旧参考章节（命令表面、架构要点、踩过的决定、已知的坑等）已逐字移到 [history.md](history.md)。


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

`issuemd` 开发线版本 `0.2.0`（未发 npm）。本轮按测试者反馈（台账 #385、#393–#414）做了四个阶段：关闭记录生命周期补全、命令契约统一、诊断分类与写入门禁、前言标记插入点；#401（raw HTML 内的假判据/假标题）经独立审阅后延后，原因与下一步写在 `docs/superpowers/specs/2026-12-18-line-visibility-design.md` 顶部。全局 `issuemd` 是 node 24 下 npm link 到本仓库 `dist/`，已按当前 main 重建。

## 等人的事（当前）

1. 测试者复测本轮各条（见下节「交给测试者的意见」），并自己更新台账状态（我们只读，不代改）。
2. 测试者在有伴档的真实台账上跑 `issuemd compact FILE --closed-records --dry-run`（#406 修好后 W274 与 `sync --criteria-items` 不应再报已记录的 id），确认后应用；迁移前先把所有写者升级到新版。
3. 发 npm 版：等第 2 条通过后由 owner 决定（发版说明要写 Node 22 下限、写入门禁新行为、「目标不存在」统一 exit 1 等破坏性变化）。
4. 第二阶段：退役 `--criteria-to-archive`、`--notes-to-archive`、`compact --close-notes`、`sync --criteria-items`（注意本轮它刚学会在记录里补/删条目记录）、W274，等真实台账迁移完成。
5. 开放 PR #1（外部贡献者，只改主页文档）：原生 Windows 失败源于它基于修复前的 main，rebase 即可。

## 权威资料在哪

- 行为与格式：`docs/spec.md`（唯一规格）、`docs/adr/`、`skills/issuemd/SKILL.md` 与 `skills/issuemd/references/`；命令以 `issuemd <verb> --help` 为准。
- 设计与计划：`docs/superpowers/specs/`、`docs/superpowers/plans/`（按日期）。
- 历史决定、架构要点、踩过的坑：`docs/handoff/history.md`（逐字保留，按节标题检索）。
- 运行环境：Node 22 起（`engines`），CI 主跑 Node 24，`node-min` job 在 Node 22 上回放黄金。
- 诊断分类：`src/diagnostic-classes.ts`（`--strict`、写入门禁、写入文本输出都从这里推出；加新码先定类别）。
- 门禁：`npm test`（全量）、`npm run golden`（黄金 9,346 例）、`scripts/growth-gate.mjs`（增长门禁）、`ISSUEMD_TEST_PLATFORM=win32`（Windows 策略模拟）；报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。

## 测试者反馈 #393–#414 处理（2026-12-18 第三轮，最新）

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

### 交给测试者的意见（本轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）；要点：#385 可在复测 #406/#408/#410/#411/#414 后关闭；#393–#400、#402–#414 已修待复测；#401 部分处理（输入侧未闭合块由 #400 覆盖），raw HTML 假判据/假标题延后。

## 关闭记录：旧写者并存合并与判据修正（2026-12-18 续，上一轮）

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

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。
