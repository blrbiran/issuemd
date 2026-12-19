# issuemd 交接文档

最近更新：2026-12-19（第六轮）。本文只留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧「等待用户决策」清单和旧参考章节（命令表面、架构要点、踩过的决定、已知的坑等）已逐字移到 [history.md](history.md)。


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

`issuemd` 开发线版本 `0.2.0`（未发 npm）。2026-12-19 第六轮：测试者台账 142 条全部关闭（#401 已由测试者改为已修，尚未提交）；按 owner 授权重开分诊未修的 12 条，只做 #320——后缀引用 `#646e` 在父项 #646 已登记、且 646 这一族没有任何后缀编号时读作「#646 的一部分」，不再报 W271；顺带修了审阅发现的「`#646e 的…` 把 `e` 当台账名、吞掉同行后续引用」，以及归档关闭备注丢后缀。写了 0.2.0 发版说明草稿 `CHANGELOG.md`（README 已链接）。main 已推送；全局 `issuemd` 已按当前 main 重建。

## 等人的事（当前）

1. 测试者复测 #320（本轮重开并修复）并自己更新台账状态（我们只读，不代改）；测试者台账里有未提交的状态改动（#401 及 #385–#414 改已修），由测试者自己提交。
2. 有伴档的真实台账上的迁移预演（`issuemd compact FILE --closed-records --dry-run`）：本机两份 dogfood 台账都没有伴档，只做过无伴档的收拢自证（history 第三批有数字），真正的预演只能测试者跑；通过后才谈发版。
3. 发 npm 版：owner 说「还要等等」。发版说明草稿已在 `CHANGELOG.md`（0.2.0 — unreleased draft）；发版前复核一遍、补上之后的改动，发版后把 README「Install the published CLI」一节改成 0.2.0。
4. 第二阶段：退役 `--criteria-to-archive`、`--notes-to-archive`、`compact --close-notes`、`sync --criteria-items`、W274，等真实台账迁移完成。

## 权威资料在哪

- 行为与格式：`docs/spec.md`（唯一规格）、`docs/adr/`、`skills/issuemd/SKILL.md` 与 `skills/issuemd/references/`；命令以 `issuemd <verb> --help` 为准。
- 设计与计划：`docs/superpowers/specs/`、`docs/superpowers/plans/`（按日期）。
- 历史决定、架构要点、踩过的坑：`docs/handoff/history.md`（逐字保留，按节标题检索）。
- 运行环境：Node 22 起（`engines`），CI 主跑 Node 24，`node-min` job 在 Node 22 上回放黄金。
- 诊断分类：`src/diagnostic-classes.ts`（`--strict`、写入门禁、写入文本输出都从这里推出；加新码先定类别）。
- 散文引用：`src/ledger-search.ts` 的 `missingProseReferences`（「未登记引用」唯一判定，W271 与 `sync --expunged` 共用；含 expunged 跳过与 #320 子部分规则）、`suffixedFamilies`（「这一族有后缀编号」，`registeredRemovedIds` 也读它）；保留号是另一件事，走 `reservedProseReferences`（`new`/`drop`）。
- 正文可见性：`src/scan.ts` 的 `walkBody`/`bodyView`/`bodyFences`/`bodyVisibility`（正文语义用 `bodyFences`，结构与整本台账用 `fencedLines`/`scanFences`）；诊断消息不写自身行号（守卫测试 `tests/check/diagnostic-message-location.test.ts`）。
- 标题：`src/scan.ts` 的 `scanHeadings`（唯一标题来源，围栏 = `plainBodyFences`，按数组缓存）；渲染遮挡：`src/ledger.ts` 的 `archiveMasks`（含 `rawOpeners`、7 型不打断段落）、`renderHiddenStructure`/`namedHeadings`、`preambleEnd`；受管权威（退休槽、kept-body 帧）额外要求标题在渲染中可见。规格 `docs/superpowers/specs/2026-12-19-heading-model-design.md`（含两次审阅与黄金审计的修订）。
- 门禁：`npm test`（全量）、`npm run golden`（黄金 9,346 例；有意改变时用 `golden.mjs audit OLD NEW --report R --out DIR` 逐例审计，再 `record --rebless-retired`，流程见记忆 `golden-retired-rerecord`）、`scripts/growth-gate.mjs`（增长门禁）、`ISSUEMD_TEST_PLATFORM=win32`（Windows 策略模拟）；报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。

## #320 后缀子部分引用（2026-12-19 第六轮，最新）

- **接手入口。** 分支 `fix/suffix-part-refs` 已快进合入 `main` 并按本轮授权推送：`docs(spec)` ×2（规格与审阅修订、代码审阅后续）、`fix(references)` ×2（规则与代码审阅后续）、`docs(release)`（CHANGELOG 草稿）、`docs(check-codes)`（W271 子部分规则单列一条，技能行限 1,000 字符）。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。审计基线构建 `.dist-suffix-base`（上一版 main）。
- **分诊（owner 授权「按推荐」）。** 测试者台账 0 开放；未修的 12 条逐条重看：只重开 #320（真实台账里唯一的 W271 就是它，且无法消除）；#370/#371/#27/#349/#377/#285/#319 维持（建议级或无消费者，#319 的主体已由第五轮 `golden.mjs audit/record --rebless-retired` 覆盖）；#328/#213/#273 无需处理。另一个体验小项（缺伴档时 `show` 对同一原因打三条消息）判不值得做。
- **设计（取代上一轮提的 `sync --expunged --ids 646e` 方案）。** `new` 从不自动分配后缀号，所以后缀引用的「防重用」从不成立，剩下的只是「悬空」；`#646e` 落在 #646 上就不悬空。规则：`#Ns`（一个小写字母，含 `本台账 #Ns`）本身无行时，若 N 有行（含区间/合并/无法解析行/外部引用表/已外移轮次的表）或是 expunged 裸号，且 N 这一族在任何地方都没有后缀编号（行、外部引用表、已外移表、归档关闭备注的 owner、expunged 标记），读作 #N 的一部分。族里已有后缀行（如 `393b`）时照旧报，提示可能漏登。规则 (b) 非单调：登记 `646e` 后其余 `#646d` 重新报（规格写明为接受的限制）。后缀号的 W271 文案去掉「reserved against reuse」。规格 `docs/superpowers/specs/2026-12-19-suffix-part-references-design.md`，计划同名在 `plans/`。
- **顺带修（审阅发现）。** ① `possessiveMentions` 把 `#646e 的` 的 `e` 当成台账名，同行后续 `#N` 全被当外部引用豁免；现在所有格必须是完整单词（前一字符不是数字/`_`/`#`，超过 40 字回看窗口的长词不算名字），镜像到 round-71 oracle。② `archiveCloseNoteSpans` 只保留 owner 的整数，`22a` 的备注让裸 22「有行」；现在保留后缀（W282 仍标整数）。③ 「expunged 的号不报」从 `checkProseReferences` 挪进 `missingProseReferences`，一处维护。
- **验证。** typecheck；合入后 main 全量 **3,678 过 / 5 跳过 / 0 失败**（分支中途一条技能行超长已修）；win32 模拟 **2,961 / 712 / 0**；黄金 **9,346/9,346**（2 例 × 2 平台有意改写：`#5a` 父号无行，W271 文案去掉 reserved 句；`audit` 逐例确认，cases/inputs 逐字节不变）；增长门禁对 `.dist-suffix-base` 全 PASS（close-dry 17,600 项约 3.1 s，不变）；三份真实台账 `check --json`：cafe、issuemd dogfood 逐字节相同，Orca 只少了唯一一条 W271（`#646e`）。两次独立审阅：规格（0 阻断 4 重要 5 次要，全部并入）、代码（0 阻断 3 次要，全部已修）。CI 结果见本节末「推送后 CI」。
- **踩到的坑。** ① 技能文档单行不能超过 1,000 字符（`tests/archive/close-note-frame-editing.test.ts` 的 #224 守卫），长说明拆成子条目。② 改 `proseScan` 语义时要同步改 `tests/oracles/ledger-search-r71.ts`（两个契约测试按它比对快路径），并在 oracle 文件头记一笔。③ `golden.mjs verify` 约 80 秒；`npm test` 与 win32 模拟都写 `.dist-test`，不要并行跑。
- **推送后 CI。** run 50433896653 全部 job 通过（test、原生 Windows、node-min；nightly/release 按设计跳过）。

### 交给测试者的意见（第六轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#320 重开并已修待复测；其余未修条目维持原状态及理由。

## #401 标题部分：统一标题模型（2026-12-19 第五轮，上一轮）

- **接手入口。** 分支 `fix/heading-model` 已快进合入 `main` 并按本轮授权推送：`feat(golden)`（审计/重录工具）、`docs(spec)`（规格与计划）、`fix(structure)` ×3（实现、黄金审计后的修正、代码审阅后的修正）、`test(golden)`（48 例重录）。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。审计基线构建 `.dist-heading-base`（上一版 main）。
- **设计（owner 本轮批准模型 B）。** 一句话：**只有代码围栏能遮住标题**。fence 外的 ATX 标题对 issuemd 一律是结构，raw HTML 与注释都不遮标题；所有视图（主解析、`physicalSectionLayout`、归档清单、`sectionOwners`、状态口径、W262 范围、W284、`read`、`isLedger`、`adopt`、大小统计）共用 `scanHeadings`。否决的模型 A（跟随渲染）：一个手误的 `<pre>`/`<!--` 会删掉后面的 issue，要靠截断规则兜底，截断又偏离渲染；只换来 `<pre>## 示例</pre>` 能写入，而 fence 能表达同样内容、真实台账一次没用过。受管权威（退休槽、kept-body 帧）另外要求标题在渲染中可见：被注释/raw HTML 包住的帧是结构边界但不是帧（进 `hiddenArchives`，show/reopen/prune 照旧拒绝）。
- **报告。** W292（新，integrity）：raw HTML 块遮住结构标题（H1/H2、正文下 `### Issue N:`、附录下 H3），在块起始行点名（至多 3 个），提示 fence / 闭合 / `<div>` 类补空行。W262 在注释遮住结构时同样点名。W266 的「被遮」只剩 fence 情形和 W262/W292 都没点名的情形（如表格行里开的注释）；W269 的「被遮」只剩 fence 情形。W262/W292 的身份只看码（点名的标题是细节）。
- **写入。** adopt 遇到源文件里遮住结构的 raw HTML/注释拒绝转换；归档写入在结构 `## 附录` 被渲染遮住时拒绝（理由写明是什么遮住）；`section` 移动/删除在结束它的标题被未闭合块遮住时拒绝并点名；前言标记与 relations 块写在遮住首个 H2 的块之前。
- **顺带统一。** `scan` 原来用不认列表缩进的围栏，整本台账视图用认列表缩进的 `fencedLines(lines, true)`；现在同一条（黄金 `a16d7d79`：原来 `read FILE 附录` 报两个附录、check 报一个）。W240 保留文档写明的「列表 fence 里的 hash 也验证」，用显式的无缩进围栏扫描。`markdownBlockMasks` 按 CommonMark 处理 7 型（段落后的单独标签不开块，主题分隔/setext 下划线/缩进代码之后可以）。`size-scan.ts` 删除。
- **验证（合入前分支，合入为快进）。** typecheck；全量 **3,667 过 / 5 跳过 / 0 失败**；win32 模拟 **2,950 / 712 / 0**；黄金 **9,346/9,346**；增长门禁对 `.dist-heading-base` 全 PASS（close-dry 17,600 项约 3.05 s，不变）；三份真实台账 `check --json`/`list --all --with-body --json` 新旧逐字节相同。黄金改写 48 例（32 例退役），96 个 posix/win32 差异逐例全文审计并分类写进提交说明；cases/inputs 逐字节不变。两次独立审阅：规格（2 阻断 5 重要，已全部改进规格）、代码（0 阻断 2 重要，已修；2 条接受的限制写在规格末尾）。推送后第一次 CI 的原生 Windows job 失败：新加的 full-view 回放测试在原生 Windows 上没有 harvest 记录，已按同文件其它回放测试的 `skipOnWin32(WIN32.golden)` 跳过；之后 CI run 50386485218 全部 job 通过（test、原生 Windows、node-min；nightly/release 按设计跳过）。
- **踩到的坑。** ⓪ 依赖 golden harvest 的测试在原生 Windows 上要 `skipOnWin32(WIN32.golden)`。① 写 `docs/spec.md` 表格时用脚本插行误截掉了后半部分，`git diff --stat` 发现后从 HEAD 补回——改大文件后先看 diff stat。② 消息里写 `issuemd <小写词>` 会被技能文档命令检查当成命令（`skill-consistency.test.ts`），所以写成 `still structure to issuemd.`。③ `golden.mjs audit` 的 `--out` 必须是新目录。

### 交给测试者的意见（第五轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#401 判据 2 的标题部分按 owner 批准改写为「不静默改读 + W292/W262 点名」，全部判据可复测。

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。
