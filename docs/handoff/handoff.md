# issuemd 交接文档

最近更新：2026-12-19（第八轮）。本文只留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧「等待用户决策」清单和旧参考章节（命令表面、架构要点、踩过的决定、已知的坑等）已逐字移到 [history.md](history.md)。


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

`issuemd` 开发线版本 `0.2.0`（未发 npm）。2026-12-19 第八轮：测试者针对第七轮报的 #415–#418 全部修完，另修了自己实测发现的 N1（表格放在不认识的标题下 adopt 认不出）。adopt 的状态词换成「决定行」模型（每个 issue 由一行决定状态；新词分类看它决定的 issue；常见词表；大小写与强调符是中性写法），改类提示按模式给且落盘后能走通（`close` 可消掉自己这条 issue 的 E112），首次转换按表头认 issue 表，`new` 只在真能开账时提示 `--create`、`--from-manifest` 也支持 `--create`。main 已推送；全局 `issuemd` 已按当前 main 重建。

## 等人的事（当前）

1. 测试者复测并自己更新台账状态（我们只读，不代改）：#415、#416、#417、#418（本轮已修）；#285（第七轮已交付）。测试者台账里有未提交的改动（#320 改已修、新增 #415–#418）。#418 判据 2 要求 `**进行中**` 等「逐字不变」，本轮按批准的方案让只差强调符/大小写的格不再报「需人工确认」，需要测试者按新口径复测。
2. 有伴档的真实台账上的迁移预演（`issuemd compact FILE --closed-records --dry-run`）：本机三份真实台账都没有伴档，预演只能测试者跑；通过后才谈发版。
3. 发 npm 版：owner 说「还要等等」。发版说明草稿在 `CHANGELOG.md`（0.2.0 — unreleased draft，本轮已补状态词/表格识别/`--create`）；发版前复核、补上之后的改动，发版后把 README「Install the published CLI」一节改成 0.2.0。
4. 第二阶段：退役 `--criteria-to-archive`、`--notes-to-archive`、`compact --close-notes`、`sync --criteria-items`、W274，等真实台账迁移完成。

## 权威资料在哪

- 行为与格式：`docs/spec.md`（唯一规格）、`docs/adr/`、`skills/issuemd/SKILL.md` 与 `skills/issuemd/references/`；命令以 `issuemd <verb> --help` 为准。
- 设计与计划：`docs/superpowers/specs/`、`docs/superpowers/plans/`（按日期）。
- 历史决定、架构要点、踩过的坑：`docs/handoff/history.md`（逐字保留，按节标题检索）。
- 运行环境：Node 22 起（`engines`），CI 主跑 Node 24，`node-min` job 在 Node 22 上回放黄金。
- 诊断分类：`src/diagnostic-classes.ts`（`--strict`、写入门禁、写入文本输出都从这里推出；加新码先定类别）。
- 开账：`src/start-ledger.ts`（`startBlocker` 是「这里能不能开账」的唯一判定：目录形路径、父目录、保留名、已有伴档；`freshLedger`/`absentLedger` 拒绝与 `startedLedger` 的 `--create` 提示共用；空文件/缺失文件按 `TEMPLATE.md` 规划），缺失台账的伴档按名定位（`archive-file.ts` 的 `archiveLocation` 对 ENOENT 返回同名伴档、`cli-shared.ts` 的 `archiveReadSet` 经真实父目录解析），`src/package-root.ts`（包根与模板读取，`--version` 共用），`src/io.ts` 的 `writeAtomically`（`ABSENT_STAT` 时 `wx` 占名再原子替换）；adopt 的状态词规则只在 `src/adopt.ts` 的 `readCell`（读格：词 + 是否丢信息）与 `resolveStatuses`（决定行 → 新词分类 → 最终状态/表 → 「原状态」备注与决定），改类提示 `reclassHint`（按模式渲染，`write/planners/adopt.ts` 只调用）；起始词表 `starterWord`、常见词表 `commonWordClass` 在 `src/statuses.ts`；首次转换按表头认 issue 表的唯一判定是 `issueTableHeadings`（在源文件上算一次，后续步骤都用它的 `reads`）。
- 散文引用：`src/ledger-search.ts` 的 `missingProseReferences`（「未登记引用」唯一判定，W271 与 `sync --expunged` 共用；含 expunged 跳过与 #320 子部分规则）、`suffixedFamilies`（「这一族有后缀编号」，`registeredRemovedIds` 也读它）；保留号是另一件事，走 `reservedProseReferences`（`new`/`drop`）。
- 正文可见性：`src/scan.ts` 的 `walkBody`/`bodyView`/`bodyFences`/`bodyVisibility`（正文语义用 `bodyFences`，结构与整本台账用 `fencedLines`/`scanFences`）；诊断消息不写自身行号（守卫测试 `tests/check/diagnostic-message-location.test.ts`）。
- 标题：`src/scan.ts` 的 `scanHeadings`（唯一标题来源，围栏 = `plainBodyFences`，按数组缓存）；渲染遮挡：`src/ledger.ts` 的 `archiveMasks`（含 `rawOpeners`、7 型不打断段落）、`renderHiddenStructure`/`namedHeadings`、`preambleEnd`；受管权威（退休槽、kept-body 帧）额外要求标题在渲染中可见。规格 `docs/superpowers/specs/2026-12-19-heading-model-design.md`（含两次审阅与黄金审计的修订）。
- 门禁：`npm test`（全量）、`npm run golden`（黄金 9,346 例；有意改变时用 `golden.mjs audit OLD NEW --report R --out DIR` 逐例审计，再 `record --rebless-retired`，流程见记忆 `golden-retired-rerecord`）、`scripts/growth-gate.mjs`（增长门禁）、`ISSUEMD_TEST_PLATFORM=win32`（Windows 策略模拟）；报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。

## 第一次使用第二轮：决定行、表头认表、开账判定（2026-12-19 第八轮，最新）

- **接手入口。** 分支 `fix/first-run-2` 已快进合入 `main` 并按本轮授权推送（分支已删）：`docs(spec)` ×2（规格与规格审阅）、`docs(plan)`、`fix(new)`（#417）、`docs(spec)`（用法行）、`fix(adopt)`（决定行，#415/#418/#416）、`fix(close)`（#416 的 E112）、`fix(adopt)`（N1）、`test(golden)`（11 例重录）、`fix(adopt)`（代码审阅后续）、`docs(handoff)`。规格 `docs/superpowers/specs/2026-12-19-first-run-2-design.md`（含规格审阅与代码审阅两节），计划同名在 `plans/`。审计基线构建 `.dist-first2-base`（上一版 main）。现查 `git log --oneline -14`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。
- **分诊。** 测试者新报 #415（P2）、#416/#417/#418（P3）都针对第七轮的改动，全部属实；另实测发现 N1：表格在 `## 问题列表`/`## Bugs`/H1 下时 adopt 报「没有带 # 列的表」（这句本身就是错的）。其余 23 条非「已修」条目与第七轮分诊相同。
- **状态词（用户批准「按你的建议」）。** 规格初稿用「词自己的证据」定分类，规格审阅指出 cafe 形状（索引带自定义关闭词、已关闭表无状态列）会退化，改为**决定行**：有已关闭副本的 issue 取第一份读得出词的已关闭副本，否则取第一份读得出词的其他副本（cafe）；其他 issue 取第一行读得出词的行。只有决定行造词，且只加成为某 issue 最终状态的词。新词分类：`--status-class`（任意大小写）→ 起始词 → 常见词表（整词、任意大小写，只定分类）→ 它决定的 issue 都有已关闭副本则 closed → open。有已关闭副本而决定词是 open：开放词就写在已关闭副本里且分类已知 → 移回索引并出决定；否则保持关闭为 `未分类` 并出决定。读格：只差强调符/大小写是中性（不备注、不出决定），勾号/括注/理由算丢信息（备注 + 决定）；每份读不成最终状态中性写法的行都写 `原状态：…`（落败副本的词因此不再丢）。行为变化：索引 `未决` + 已关闭 `已修` 过去重开，现在保持关闭（黄金 2 例）。
- **改类（#416）。** 猜出的分类（常见词或按表推断）的 `added-status` 带结构化 `reclass`，报告按模式渲染：预演给 `--status-class`；已写入给「改 `## 状态口径` 那一行 → `issuemd close FILE ID… --status 词 --no-criteria --dry-run`」（改 open 时逐条 `reopen`；多号行用首号；超过 20 条指向 `list --all --status`）。`close`（单条与批量）的 `allowLost` 允许消掉所关闭 id 自己的 E112（带 id 的 E112 只有错表这一种）。
- **表头认表（N1）。** 首次转换（无规范 `## 索引`/`## 已关闭`）时，表头同时有编号列和 `状态` 列的表在任何标题下（或无标题）都读，`正文/附录/状态口径/怎么用` 下除外；`### Issue N:` 正文里的表一律不当 issue 行（代码审阅 I1，原先在关键词标题下也会误读）。报告点名按表头识别的标题；无行时报错只列没被读、且有 issue 编号的表。已有规范索引的文件仍只按小节名读（接受的限制，见规格 M3/M5）。
- **开账（#417）。** `startBlocker` 一处判定；不能开账时提示改为点名原因、无 `nextCommand`；`new --from-manifest --create` 可用。
- **验证。** typecheck；全量 **3,731 过 / 5 跳过 / 0 失败**；win32 模拟 **3,014 / 712 / 0**；黄金 **9,346/9,346**（11 例 × 2 平台有意改写，审计逐例分类写进提交说明，cases/inputs 逐字节不变）；增长门禁对 `.dist-first2-base` 4 项 PASS（close-dry 17,600 项约 3.1 s）；2 万行旧表 `adopt --dry-run` 新旧耗时相同（约 7.9 s）；`real-ledger-probe` 三份真实台账 51/51 逐字相同，三份 `adopt --dry-run` 新旧逐字相同。两次独立审阅：规格（1 阻断 4 重要 4 次要，全部并入）、代码（0 阻断 2 重要 7 次要，修 6 条，M3/M5 写为接受的限制，M7 补测试）。CI 见本节末。
- **踩到的坑。** ① 全量测试期间并行跑真实台账比对，`write-planner-purity` 因 CPU 争用超时（单跑 3.2 s）：全量测试期间别并行跑重活。② `write/planners/adopt.ts` 行数天花板 182：改类提示放回 `src/adopt.ts`（猜分类的地方），不抬天花板。③ zsh 不按空格拆分变量，多个路径用数组 `"${L[@]}"`。④ 基线构建：`git worktree add` 到 scratchpad、软链 `node_modules`、`build.mjs --out .dist-x`（只接受 `.dist-…` 相对名），再拷回仓库。
- **推送后 CI。** run 50479453509 全部 job 通过（test、原生 Windows、node-min；nightly/release 按设计跳过）。

### 交给测试者的意见（第八轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#415–#418 已修待复测，#418 判据 2 按新口径；N1 不在台账内；其余维持。

## 第一次使用：状态词、E120、new 开账（2026-12-19 第七轮，上一轮）

- **接手入口。** 分支 `fix/first-run` 已快进合入 `main` 并按本轮授权推送（分支已删）：`docs(spec)` ×2（规格与规格审阅）、`docs(plan)`、`fix(check)`（E120）、`fix(adopt)`（状态词）、`feat(new)`（开账）、`docs:`、`refactor(new)`（抽 `start-ledger.ts`、守卫跟进）、`fix(first-run)`（代码审阅后续）、`test(golden)`（102 例重录）。规格 `docs/superpowers/specs/2026-12-19-first-run-design.md`（含两次审阅的处理），计划同名在 `plans/`。审计基线构建 `.dist-first-base`（上一版 main），候选 `.dist-first-cand`。现查 `git log --oneline -14`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。
- **分诊（用户视角重看）。** 台账 26 条非「已修」：13 条「并入」的父条目全部已修，2 条「撤回」，其余 11 条维持（#285 主体已交付待复测；#319 工具已有；#370/#213/#331 不是缺陷；#328 等迁移预演；#27/#371/#349/#377/#273 不值得细抠）。真正的体验问题来自实测「第一次使用」：手写台账 adopt 后自己带 3 条警告、已完成的 issue 被重开；E120 没有下一步；新建台账要跑一行 `node -e`。
- **adopt 状态词（用户批准 D1/D2）。** 只从表头具名的「状态」列造词；已有词按包装/大小写/「词：理由」认；像词的格（合法名、≤12 字、含字母、无 `：:，,；;。/`、非优先级）加入 `状态口径`；分类依次 `--status-class NAME=open|closed` → 起始词表（任意大小写，取起始拼写）→ 用到它的 issue 都在已关闭表里则 closed → open；只有决定 issue 状态的那份表行造词；按 open 造的词不重开已关闭的 issue（保持原关闭词或 `未分类` + `原状态`）。剩余文本分开：判据进 `**原表格判据**`，附加列与 `原状态：…` 进 `**原表格列**`（不是判据标签）。每词一条 `added-status`，锚在词表行。
- **E120 与开账（用户批准 D3）。** E120 消息在 `parseLedger` 一处给下一步（空文件 → `new`，其余 → `adopt --dry-run`）；读命令对空文件仍报 E120（截断的台账照样显眼）。`new`（含 manifest）对只有空白的文件按模板规划，diff 对真实空文件、回执提示改 `<项目名>`；伴档存在（截断/移动）或路径是归档/锁的保留名时拒绝。缺失文件默认仍 exit 2，提示原命令加 `--create`；`--create` 预演与应用都走虚拟空源（缺失条目身份经真实父目录解析，令牌可用），提交时在锁内 `wx` 占名再原子替换，失败删占位；不建目录。`withTemplateHint`（node -e 复制命令）删除。
- **验证。** typecheck；全量 **3,711 过 / 5 跳过 / 0 失败**；win32 模拟 **2,994 / 712 / 0**；黄金 **9,346/9,346**（102 例 × 2 平台有意改写：E120 90 例、状态词 5、原表格列 3、no-rows 提示 2、`--help` 2，审计逐例分类写进提交说明，cases/inputs 逐字节不变）；增长门禁对 `.dist-first-base` 4 项 PASS（close-dry 17,600 项约 3.0 s）；`real-ledger-probe` 三份真实台账 45/45 逐字相同，四份真实台账 `adopt --dry-run` 新旧逐字相同。两次独立审阅：规格（1 阻断 5 重要 8 次要，全部并入）、代码（0 阻断 3 重要 7 次要，修 9 条，M7「提交窗口内伴档出现不复查」写为接受的限制）。CI 见本节末。
- **踩到的坑。** ① Python 在超长的含中文行上分词报 Non-UTF-8，用 `exec(compile(open(f, encoding='utf-8').read(), …))` 跑补丁脚本。② `npm test` 的写入族模块有行数天花板（`tests/tools/layering.test.ts`）：新功能先找归属模块，不要直接抬天花板。③ 冻结 round-75 基线对照（`tests/check/check-order-contract.test.ts`）比较构建产物：改诊断文案要在 `tests/oracles/reviewed-contract-normalize.ts` 登记归一化（文本与 `--json` 两条路径）。④ `rm -rf` 被权限拒绝，审计 `--out` 用新目录名即可。
- **推送后 CI。** 第一次 run 50451386573 的原生 Windows job 失败：`tests/cli/e120-next-step.test.ts` 写死了未加引号的路径，而 `LEDGER` 占位在 Windows 上给反斜杠路径加引号；测试改用 `ledgerArgument(path)` 后，run 50452112276 全部 job 通过（test、原生 Windows、node-min；nightly/release 按设计跳过）。教训：断言里的路径一律用渲染器 `ledgerArgument` 拼。

### 交给测试者的意见（第七轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#285 请复测后改已修；其余维持原状态及理由；本轮新修的第一次使用问题不在台账内。

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。
