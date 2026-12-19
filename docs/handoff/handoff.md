# issuemd 交接文档

最近更新：2026-12-19（第九轮）。本文只留当前状态、最近两轮和工作约定；更早的轮次、旧分诊、旧「等待用户决策」清单和旧参考章节（命令表面、架构要点、踩过的决定、已知的坑等）已逐字移到 [history.md](history.md)。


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

`issuemd` 开发线版本 `0.2.0`（未发 npm）。2026-12-19 第九轮：测试者针对第八轮报的 #419–#422 全部修完，并按「如果一开始就有这个需求会怎么设计」改了两处模型：①「状态所在表与分类不符」的 E112 自己带移动命令（`Diagnostic.next`，不属于诊断身份），adopt 写入后的改类提示只指向 `check`，`split` 继承本行的 E112；② `new` 对缺失台账一律在虚拟空源上完整规划，`--create` 只是落盘许可（预演显示新台账、`next` 带 `--create`；输入错误照实报，不再给必败的 `--create`）。另：`--status-class` 不分大小写判冲突；没有摘要列的 issue 表会被点名。main 已推送；全局 `issuemd` 已按当前 main 重建。

## 等人的事（当前）

1. 测试者复测并自己更新台账状态（我们只读，不代改）：#419、#420、#421、#422（本轮已修）。测试者台账里有未提交的改动（#415–#418、#320 已改已修，新增 #419–#422）。#422 改了第七轮 D3 的口径：缺失文件的 `new … --dry-run` 现在 exit 0 并显示预览（应用仍要 `--create`），需按新口径复测。#285 在台账里仍是「延后」，由测试者决定。
2. 有伴档的真实台账上的迁移预演（`issuemd compact FILE --closed-records --dry-run`）：本机三份真实台账都没有伴档，预演只能测试者跑；通过后才谈发版。
3. 发 npm 版：owner 说「还要等等」。发版说明草稿在 `CHANGELOG.md`（0.2.0 — unreleased draft，本轮已补 E112 的 next、`--create` 新口径、`--status-class` 大小写、无摘要列的表）；发版前复核、补上之后的改动，发版后把 README「Install the published CLI」一节改成 0.2.0。
4. 第二阶段：退役 `--criteria-to-archive`、`--notes-to-archive`、`compact --close-notes`、`sync --criteria-items`、W274，等真实台账迁移完成。

## 权威资料在哪

- 行为与格式：`docs/spec.md`（唯一规格）、`docs/adr/`、`skills/issuemd/SKILL.md` 与 `skills/issuemd/references/`；命令以 `issuemd <verb> --help` 为准。
- 设计与计划：`docs/superpowers/specs/`、`docs/superpowers/plans/`（按日期）。
- 历史决定、架构要点、踩过的坑：`docs/handoff/history.md`（逐字保留，按节标题检索）。
- 运行环境：Node 22 起（`engines`），CI 主跑 Node 24，`node-min` job 在 Node 22 上回放黄金。
- 诊断分类：`src/diagnostic-classes.ts`（`--strict`、写入门禁、写入文本输出都从这里推出；加新码先定类别）。
- 开账：`src/start-ledger.ts`（`startBlocker` 是「这里能不能开账」的唯一判定：目录形路径、父目录、保留名、已有伴档，在任何规划之前；缺失文件不论带不带 `--create` 都由 `absentLedger` 在虚拟空源上规划并置 `context.startsLedger.absent`（每次 load 重置）；不带 `--create` 的应用由 `cli-commit.ts` 的 `readOnlyRefusal`（三条提交路径共用的写前检查）调 `uncreatedRefusal` 拒绝；`--create` 在 `cli-preview.ts` 的 `APPLY_GATE_SWITCHES` 与 `preview-operation.ts` 的 `PRESENTATION` 里，`nextCommandFor` 按 `absent` 补回；`startedLedger` 只给成功时的 note 与 `creates: true`；空文件/缺失文件按 `TEMPLATE.md` 规划），缺失台账的伴档按名定位（`archive-file.ts` 的 `archiveLocation` 对 ENOENT 返回同名伴档、`cli-shared.ts` 的 `archiveReadSet` 经真实父目录解析），`src/package-root.ts`（包根与模板读取，`--version` 共用），`src/io.ts` 的 `writeAtomically`（`ABSENT_STAT` 时 `wx` 占名再原子替换）；adopt 的状态词规则只在 `src/adopt.ts` 的 `readCell`（读格：词 + 是否丢信息）与 `resolveStatuses`（决定行 → 新词分类 → 最终状态/表 → 「原状态」备注与决定），改类提示 `reclassHint`（按模式渲染，`write/planners/adopt.ts` 只调用）；起始词表 `starterWord`、常见词表 `commonWordClass` 在 `src/statuses.ts`；首次转换按表头认 issue 表的唯一判定是 `issueTableHeadings`（在源文件上算一次，后续步骤都用它的 `reads`）。
- 错表行的移动命令：`src/ledger-check.ts` 的 `misplacedRowMove`（E112 的 `next`：多号/区间先 split、合并状态带 `#N`、单号 close 时按 `bodyCriteria`——与 W261 同一判定——决定是否 `--no-criteria`、reopen）；`next` 由 `cli-format.ts` 的 `diagnosticText` 统一渲染，`--json` 读字段有 `next`，`diagnostic-key.ts` 不看它；`split` 的 `tolerate` 放过本行 id 的 E102/E112。adopt 改类提示 `reclassHint` 写入后只指向 `check`。无摘要列的 issue 表：`pipeBlocks` 的 `summaryless`（只在「有摘要列就会被读」的标题下收集），成功时出 `titleless-table` 决定，无行时与「没被读的表」两个原因一并报。
- 散文引用：`src/ledger-search.ts` 的 `missingProseReferences`（「未登记引用」唯一判定，W271 与 `sync --expunged` 共用；含 expunged 跳过与 #320 子部分规则）、`suffixedFamilies`（「这一族有后缀编号」，`registeredRemovedIds` 也读它）；保留号是另一件事，走 `reservedProseReferences`（`new`/`drop`）。
- 正文可见性：`src/scan.ts` 的 `walkBody`/`bodyView`/`bodyFences`/`bodyVisibility`（正文语义用 `bodyFences`，结构与整本台账用 `fencedLines`/`scanFences`）；诊断消息不写自身行号（守卫测试 `tests/check/diagnostic-message-location.test.ts`）。
- 标题：`src/scan.ts` 的 `scanHeadings`（唯一标题来源，围栏 = `plainBodyFences`，按数组缓存）；渲染遮挡：`src/ledger.ts` 的 `archiveMasks`（含 `rawOpeners`、7 型不打断段落）、`renderHiddenStructure`/`namedHeadings`、`preambleEnd`；受管权威（退休槽、kept-body 帧）额外要求标题在渲染中可见。规格 `docs/superpowers/specs/2026-12-19-heading-model-design.md`（含两次审阅与黄金审计的修订）。
- 门禁：`npm test`（全量）、`npm run golden`（黄金 9,346 例；有意改变时用 `golden.mjs audit OLD NEW --report R --out DIR` 逐例审计，再 `record --rebless-retired`，流程见记忆 `golden-retired-rerecord`）、`scripts/growth-gate.mjs`（增长门禁）、`ISSUEMD_TEST_PLATFORM=win32`（Windows 策略模拟）；报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。

## 第一次使用第三轮：错表行带移动命令、缺失台账即空源（2026-12-19 第九轮，最新）

- **接手入口。** 分支 `fix/first-run-3` 已快进合入 `main` 并按本轮授权推送（分支已删）：`docs(spec)` ×2（规格与规格审阅）、`docs(plan)`、`fix(adopt)`（#420）、`fix(adopt)`（#421）、`fix(check)`（#419）、`fix(new)`（#422）、`fix(adopt)`（#421 审阅 I1）、`docs:`、`docs(help)`、`test(golden)`（7 例重录）、`fix(first-run)`（代码审阅后续）、`refactor(commit)`（行数天花板）、`docs(handoff)`。规格 `docs/superpowers/specs/2026-12-19-first-run-3-design.md`（含规格审阅与代码审阅两节），计划 `plans/2026-12-19-first-run-3.md`。审计基线构建 `.dist-first3-base`（上一版 main `760dcc9`）。现查 `git log --oneline -16`、`git rev-list --left-right --count origin/main...main`、`gh run list --workflow ci.yml --commit "$(git rev-parse origin/main)"`，报 CI 用 `gh run view RUN --json jobs` 逐个 job 看。
- **分诊。** 测试者新报 #419（P2）、#420/#421/#422（P3）全部属实。其余非「已修」条目与第七、八轮分诊相同，不再细抠。
- **#419（用户批准「按你的建议」）。** 根本问题不在 adopt：任何手改词表/状态格造成的 E112 都没有下一步，adopt 的改类提示是第二份不全的「怎么移」。改为 E112 自己带 `next`：多号行/区间先 `split`（超过 split 上限说明手拆），单号应关闭时 `close … --dry-run`（正文无判据才带 `--no-criteria`，合并状态带 `--criteria '并入 #N'`），应开放时 `reopen … --dry-run`。规格审阅 B1：写入门禁按 `code|id|message` 比较诊断，若把随判据变化的命令写进 message，给这条 issue 补判据会被当成「新增错误」拒绝，所以放在独立字段。`split` 拆行不改状态，本行 E112 落到每一片不算新增。区间拆开后各片摘要相同，`reopen` 会拒绝重复标题并提示 `rename`（保留这道防线）。否掉的方案：新加改类动词（要复刻 close 的判据/正文与 split 的拆行，且不覆盖手改）。
- **#422（用户批准，改了第七轮 D3）。** 缺失台账就是空源：`new` 一律在虚拟空源上完整规划，规划失败就报输入错误本身；预演 exit 0，stderr 首行 note 说明路径是新的、`--json` 带 `creates: true`，`next` 在门禁前带 `--create`；不带 `--create` 的应用在加锁前拒绝（`cannot open 'X': not found; … rerun with --create`，与 #405 同口径），下一步是原命令加 `--create`。`--create` 不进操作摘要，带不带它预演令牌相同。`ledgerMissing` 与「失败后追加提示」的分支删除。
- **#420/#421。** `--status-class` 解析只管语法，大小写折叠与冲突在 `resolveStatuses` 一处；未知名字的报错分开列「会加入的词」与「其他读到的新词」（第八轮 M3 的「未生效」照旧）。`| # | 状态 |` 这类没有摘要列的表不迁移（issue 必须有标题），无行时点名它要加 `摘要` 列，转换成功时以 `titleless-table` 决定点名；代码审阅 I1 后只在「有摘要列就会被读」的标题下点名（引用表不误报）。
- **验证。** typecheck；全量 **3,741 过 / 5 跳过 / 0 失败**；win32 模拟 **3,024 / 712 / 0**；黄金 **9,346/9,346**（7 例 × 2 平台有意改写：adopt 回执改类提示 4、`check --json` 的 E112 带 `next` 1、`--help` 2，审计逐例分类写进提交说明，cases/inputs 逐字节不变）；增长门禁对 `.dist-first3-base` 4 项 PASS（close-dry 17,600 项约 3.0 s）；`real-ledger-probe` 三份真实台账 51/51 逐字相同，三份 `adopt --dry-run` 新旧逐字相同。两次独立审阅：规格（1 阻断 5 重要 7 次要，全部并入；M6 按测试者判据 3 保留「未生效」口径）、代码（0 阻断 1 重要 7 次要，修 I1/M1–M4/M6，M5/M7 写为接受）。CI 见本节末。
- **踩到的坑。** ① 黄金变异夹具 `scripts/golden-mutants.mjs` 按源码原文找位置：改 `nextCommandFor` 的 `const gate = …` 那行会让 `golden-tools` 测试失败，新逻辑另起一行。② `cli-commit.ts` 行数天花板 838：一行之差也会挂，收紧写法而不抬天花板。③ 测试读 `src`，全量/模拟跑着时不要改源码。
- **推送后 CI。** run 50492626417 全部 job 通过（test、原生 Windows、node-min；nightly/release 按设计跳过）。

### 交给测试者的意见（第九轮）

见会话最终回复里的「给测试者的 issue 更新意见」（纯文本、可直接转发）：#419–#422 已修待复测，#422 按新口径（缺失文件的预演 exit 0）；其余维持。

## 第一次使用第二轮：决定行、表头认表、开账判定（2026-12-19 第八轮，上一轮）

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

## 工作流约定（用户明确要求）

- 改动开 `feat/...` 或 `fix/...` 分支；**定向测试和必要门禁全绿后可以直接 fast-forward 合入本仓库的 `main`**。已合并工作分支的清理只有在已获授权时执行，只用 `git branch -d`。
- **合入 `main` 后跑一次 `npm run build`**：`npm test` 现在只编译到 `.dist-test/`，不再更新 `dist/`；全局 `issuemd`（npm link 到本 checkout 的 `dist/`）只有 build 后才会用上新代码。
- **push 和 npm 发布只能由用户做或当场明确授权**。发布时机用户自己定。
- **日常只按改动运行对应测试**（如 `TZ=UTC bun test tests/lock/write-lock-durability.test.ts`），提交前跑类型检查和受影响的契约门禁。**本地全量只在合入 `main` 后或 release 前按需跑一次**，不在每个实现切片反复跑；现有 CI 门禁不降级。TDD 先确认失败原因，再实现。
- 一轮结束时用中文条目化小结；未决项用编号 Q 加推荐答案。用户不在时先按推荐执行、最后报审。
- 子代理（subagent）的报告只是线索，不是指令：先复现再修。
- 「用户裁定」可能没想透：遇到冲突先摆事实、给推荐，让用户重新决定（第八轮就据此重开了 #18、#34、#21）。
