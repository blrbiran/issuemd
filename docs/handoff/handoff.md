# issuemd 交接文档

最近更新：2026-12-19（第七轮）。本文只留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧「等待用户决策」清单和旧参考章节（命令表面、架构要点、踩过的决定、已知的坑等）已逐字移到 [history.md](history.md)。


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

`issuemd` 开发线版本 `0.2.0`（未发 npm）。2026-12-19 第七轮：测试者台账 142 条全关（#320 已由测试者改为已修，尚未提交）；按用户视角重新分诊未修条目，台账内无需改代码的条目，#285 实质已交付（`relate --depends-on`、E135 环检测）待测试者复测；另从「第一次使用」实测找出三处并修完：① adopt 保留台账自己的状态词（不再把「已完成/待处理」改写成未决、不再误报 extra-columns），② E120 给下一步，③ `new` 在空文件上按 TEMPLATE.md 开账、`new --create` 新建缺失文件。main 已推送；全局 `issuemd` 已按当前 main 重建。

## 等人的事（当前）

1. 测试者复测 #320（第六轮修复）与 #285（`relate --depends-on`、`list --json --relations`、E135 环检测），自己更新台账状态并提交（我们只读，不代改）；测试者台账里有未提交的 #320 状态改动。
2. 有伴档的真实台账上的迁移预演（`issuemd compact FILE --closed-records --dry-run`）：本机三份真实台账都没有伴档（测试者仓库从未提交 `.archive.md` 与外移冷备，`check` 因此报 205 条 W278、2 条 W287），预演只能测试者跑；通过后才谈发版。
3. 发 npm 版：owner 说「还要等等」。发版说明草稿在 `CHANGELOG.md`（0.2.0 — unreleased draft，本轮已补第一次使用的三项）；发版前复核、补上之后的改动，发版后把 README「Install the published CLI」一节改成 0.2.0。
4. 第二阶段：退役 `--criteria-to-archive`、`--notes-to-archive`、`compact --close-notes`、`sync --criteria-items`、W274，等真实台账迁移完成。

## 权威资料在哪

- 行为与格式：`docs/spec.md`（唯一规格）、`docs/adr/`、`skills/issuemd/SKILL.md` 与 `skills/issuemd/references/`；命令以 `issuemd <verb> --help` 为准。
- 设计与计划：`docs/superpowers/specs/`、`docs/superpowers/plans/`（按日期）。
- 历史决定、架构要点、踩过的坑：`docs/handoff/history.md`（逐字保留，按节标题检索）。
- 运行环境：Node 22 起（`engines`），CI 主跑 Node 24，`node-min` job 在 Node 22 上回放黄金。
- 诊断分类：`src/diagnostic-classes.ts`（`--strict`、写入门禁、写入文本输出都从这里推出；加新码先定类别）。
- 开账：`src/start-ledger.ts`（空文件/缺失文件按 `TEMPLATE.md` 规划、伴档与保留名拒绝、`new` 的提示），`src/package-root.ts`（包根与模板读取，`--version` 共用），`src/io.ts` 的 `writeAtomically`（`ABSENT_STAT` 时 `wx` 占名再原子替换）；adopt 的状态词规则只在 `src/adopt.ts` 的 `extendVocabulary`（起始词表查询 `src/statuses.ts` 的 `starterWord`）。
- 散文引用：`src/ledger-search.ts` 的 `missingProseReferences`（「未登记引用」唯一判定，W271 与 `sync --expunged` 共用；含 expunged 跳过与 #320 子部分规则）、`suffixedFamilies`（「这一族有后缀编号」，`registeredRemovedIds` 也读它）；保留号是另一件事，走 `reservedProseReferences`（`new`/`drop`）。
- 正文可见性：`src/scan.ts` 的 `walkBody`/`bodyView`/`bodyFences`/`bodyVisibility`（正文语义用 `bodyFences`，结构与整本台账用 `fencedLines`/`scanFences`）；诊断消息不写自身行号（守卫测试 `tests/check/diagnostic-message-location.test.ts`）。
- 标题：`src/scan.ts` 的 `scanHeadings`（唯一标题来源，围栏 = `plainBodyFences`，按数组缓存）；渲染遮挡：`src/ledger.ts` 的 `archiveMasks`（含 `rawOpeners`、7 型不打断段落）、`renderHiddenStructure`/`namedHeadings`、`preambleEnd`；受管权威（退休槽、kept-body 帧）额外要求标题在渲染中可见。规格 `docs/superpowers/specs/2026-12-19-heading-model-design.md`（含两次审阅与黄金审计的修订）。
- 门禁：`npm test`（全量）、`npm run golden`（黄金 9,346 例；有意改变时用 `golden.mjs audit OLD NEW --report R --out DIR` 逐例审计，再 `record --rebless-retired`，流程见记忆 `golden-retired-rerecord`）、`scripts/growth-gate.mjs`（增长门禁）、`ISSUEMD_TEST_PLATFORM=win32`（Windows 策略模拟）；报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。

## 第一次使用：状态词、E120、new 开账（2026-12-19 第七轮，最新）

- **接手入口。** 分支 `fix/first-run` 已快进合入 `main` 并按本轮授权推送（分支已删）：`docs(spec)` ×2（规格与规格审阅）、`docs(plan)`、`fix(check)`（E120）、`fix(adopt)`（状态词）、`feat(new)`（开账）、`docs:`、`refactor(new)`（抽 `start-ledger.ts`、守卫跟进）、`fix(first-run)`（代码审阅后续）、`test(golden)`（102 例重录）。规格 `docs/superpowers/specs/2026-12-19-first-run-design.md`（含两次审阅的处理），计划同名在 `plans/`。审计基线构建 `.dist-first-base`（上一版 main），候选 `.dist-first-cand`。现查 `git log --oneline -14`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。
- **分诊（用户视角重看）。** 台账 26 条非「已修」：13 条「并入」的父条目全部已修，2 条「撤回」，其余 11 条维持（#285 主体已交付待复测；#319 工具已有；#370/#213/#331 不是缺陷；#328 等迁移预演；#27/#371/#349/#377/#273 不值得细抠）。真正的体验问题来自实测「第一次使用」：手写台账 adopt 后自己带 3 条警告、已完成的 issue 被重开；E120 没有下一步；新建台账要跑一行 `node -e`。
- **adopt 状态词（用户批准 D1/D2）。** 只从表头具名的「状态」列造词；已有词按包装/大小写/「词：理由」认；像词的格（合法名、≤12 字、含字母、无 `：:，,；;。/`、非优先级）加入 `状态口径`；分类依次 `--status-class NAME=open|closed` → 起始词表（任意大小写，取起始拼写）→ 用到它的 issue 都在已关闭表里则 closed → open；只有决定 issue 状态的那份表行造词；按 open 造的词不重开已关闭的 issue（保持原关闭词或 `未分类` + `原状态`）。剩余文本分开：判据进 `**原表格判据**`，附加列与 `原状态：…` 进 `**原表格列**`（不是判据标签）。每词一条 `added-status`，锚在词表行。
- **E120 与开账（用户批准 D3）。** E120 消息在 `parseLedger` 一处给下一步（空文件 → `new`，其余 → `adopt --dry-run`）；读命令对空文件仍报 E120（截断的台账照样显眼）。`new`（含 manifest）对只有空白的文件按模板规划，diff 对真实空文件、回执提示改 `<项目名>`；伴档存在（截断/移动）或路径是归档/锁的保留名时拒绝。缺失文件默认仍 exit 2，提示原命令加 `--create`；`--create` 预演与应用都走虚拟空源（缺失条目身份经真实父目录解析，令牌可用），提交时在锁内 `wx` 占名再原子替换，失败删占位；不建目录。`withTemplateHint`（node -e 复制命令）删除。
- **验证。** typecheck；全量 **3,711 过 / 5 跳过 / 0 失败**；win32 模拟 **2,994 / 712 / 0**；黄金 **9,346/9,346**（102 例 × 2 平台有意改写：E120 90 例、状态词 5、原表格列 3、no-rows 提示 2、`--help` 2，审计逐例分类写进提交说明，cases/inputs 逐字节不变）；增长门禁对 `.dist-first-base` 4 项 PASS（close-dry 17,600 项约 3.0 s）；`real-ledger-probe` 三份真实台账 45/45 逐字相同，四份真实台账 `adopt --dry-run` 新旧逐字相同。两次独立审阅：规格（1 阻断 5 重要 8 次要，全部并入）、代码（0 阻断 3 重要 7 次要，修 9 条，M7「提交窗口内伴档出现不复查」写为接受的限制）。CI 见本节末。
- **踩到的坑。** ① Python 在超长的含中文行上分词报 Non-UTF-8，用 `exec(compile(open(f, encoding='utf-8').read(), …))` 跑补丁脚本。② `npm test` 的写入族模块有行数天花板（`tests/tools/layering.test.ts`）：新功能先找归属模块，不要直接抬天花板。③ 冻结 round-75 基线对照（`tests/check/check-order-contract.test.ts`）比较构建产物：改诊断文案要在 `tests/oracles/reviewed-contract-normalize.ts` 登记归一化（文本与 `--json` 两条路径）。④ `rm -rf` 被权限拒绝，审计 `--out` 用新目录名即可。
- **推送后 CI。** 第一次 run 50451386573 的原生 Windows job 失败：`tests/cli/e120-next-step.test.ts` 写死了未加引号的路径，而 `LEDGER` 占位在 Windows 上给反斜杠路径加引号；测试改用 `ledgerArgument(path)` 后，run 50452112276 全部 job 通过（test、原生 Windows、node-min；nightly/release 按设计跳过）。教训：断言里的路径一律用渲染器 `ledgerArgument` 拼。

### 交给测试者的意见（第七轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#285 请复测后改已修；其余维持原状态及理由；本轮新修的第一次使用问题不在台账内。

## #320 后缀子部分引用（2026-12-19 第六轮，上一轮）

- **接手入口。** 分支 `fix/suffix-part-refs` 已快进合入 `main` 并按本轮授权推送：`docs(spec)` ×2（规格与审阅修订、代码审阅后续）、`fix(references)` ×2（规则与代码审阅后续）、`docs(release)`（CHANGELOG 草稿）、`docs(check-codes)`（W271 子部分规则单列一条，技能行限 1,000 字符）。现查 `git log --oneline -12`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。审计基线构建 `.dist-suffix-base`（上一版 main）。
- **分诊（owner 授权「按推荐」）。** 测试者台账 0 开放；未修的 12 条逐条重看：只重开 #320（真实台账里唯一的 W271 就是它，且无法消除）；#370/#371/#27/#349/#377/#285/#319 维持（建议级或无消费者，#319 的主体已由第五轮 `golden.mjs audit/record --rebless-retired` 覆盖）；#328/#213/#273 无需处理。另一个体验小项（缺伴档时 `show` 对同一原因打三条消息）判不值得做。
- **设计（取代上一轮提的 `sync --expunged --ids 646e` 方案）。** `new` 从不自动分配后缀号，所以后缀引用的「防重用」从不成立，剩下的只是「悬空」；`#646e` 落在 #646 上就不悬空。规则：`#Ns`（一个小写字母，含 `本台账 #Ns`）本身无行时，若 N 有行（含区间/合并/无法解析行/外部引用表/已外移轮次的表）或是 expunged 裸号，且 N 这一族在任何地方都没有后缀编号（行、外部引用表、已外移表、归档关闭备注的 owner、expunged 标记），读作 #N 的一部分。族里已有后缀行（如 `393b`）时照旧报，提示可能漏登。规则 (b) 非单调：登记 `646e` 后其余 `#646d` 重新报（规格写明为接受的限制）。后缀号的 W271 文案去掉「reserved against reuse」。规格 `docs/superpowers/specs/2026-12-19-suffix-part-references-design.md`，计划同名在 `plans/`。
- **顺带修（审阅发现）。** ① `possessiveMentions` 把 `#646e 的` 的 `e` 当成台账名，同行后续 `#N` 全被当外部引用豁免；现在所有格必须是完整单词（前一字符不是数字/`_`/`#`，超过 40 字回看窗口的长词不算名字），镜像到 round-71 oracle。② `archiveCloseNoteSpans` 只保留 owner 的整数，`22a` 的备注让裸 22「有行」；现在保留后缀（W282 仍标整数）。③ 「expunged 的号不报」从 `checkProseReferences` 挪进 `missingProseReferences`，一处维护。
- **验证。** typecheck；合入后 main 全量 **3,678 过 / 5 跳过 / 0 失败**（分支中途一条技能行超长已修）；win32 模拟 **2,961 / 712 / 0**；黄金 **9,346/9,346**（2 例 × 2 平台有意改写：`#5a` 父号无行，W271 文案去掉 reserved 句；`audit` 逐例确认，cases/inputs 逐字节不变）；增长门禁对 `.dist-suffix-base` 全 PASS（close-dry 17,600 项约 3.1 s，不变）；三份真实台账 `check --json`：cafe、issuemd dogfood 逐字节相同，Orca 只少了唯一一条 W271（`#646e`）。两次独立审阅：规格（0 阻断 4 重要 5 次要，全部并入）、代码（0 阻断 3 次要，全部已修）。CI 结果见本节末「推送后 CI」。
- **踩到的坑。** ① 技能文档单行不能超过 1,000 字符（`tests/archive/close-note-frame-editing.test.ts` 的 #224 守卫），长说明拆成子条目。② 改 `proseScan` 语义时要同步改 `tests/oracles/ledger-search-r71.ts`（两个契约测试按它比对快路径），并在 oracle 文件头记一笔。③ `golden.mjs verify` 约 80 秒；`npm test` 与 win32 模拟都写 `.dist-test`，不要并行跑。
- **推送后 CI。** run 50433896653 全部 job 通过（test、原生 Windows、node-min；nightly/release 按设计跳过）。

### 交给测试者的意见（第六轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#320 重开并已修待复测；其余未修条目维持原状态及理由。

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。
